"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Archive, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Mail, MessageSquare, Phone, Search, SlidersHorizontal } from "lucide-react";
import { RegistrationNavigation } from "./registration-navigation";
import { RegistrationReference } from "@/components/shared/registration-reference";
import { AdminApiError } from "@/lib/admin/api-error";
import { redirectForAdminResponse } from "@/lib/admin/client-response";
import { validSupportReference } from "@/lib/observability/support-reference";
import { registrationAgeLabel, registrationDate } from "@/lib/registration";
import { registration2027Copy, registration2027FirstPracticeDate } from "@/lib/registration-2027-copy.mjs";
import { Field, FormNotice, FormSection, SelectField, TextArea, fieldError } from "./form-controls";
import { applicationReviewName, RegistrationReviewDetails, RegistrationSigningCopy, type RegistrationReviewDetailsRecord } from "./registration-review-details";
import { useAdminBackAction } from "./admin-back-action";
import styles from "./registration-workspace.module.css";

const statusLabels = {
  New: "New", FollowUp: "Needs follow-up", Waitlisted: "Awaiting family", Offered: "Spot offered",
  PaperworkReceived: "Paperwork received", Enrolled: "Enrolled", Closed: "Archived", Interested: "Family interested", NotInterested: "Not this season"
} as const;
const transferLabels = { NeedsReview: "Needs transfer review", NotNeeded: "No transfer needed", Cleared: "Transfer cleared" } as const;
const consentLabels = { NotRecorded: "Not recorded", Granted: "Granted", Declined: "Declined" } as const;
type Status = keyof typeof statusLabels;
type Transfer = keyof typeof transferLabels;
type Consent = keyof typeof consentLabels;
type Kind = "Application" | "Returning";
type View = Kind | "Settings";
const buckets = {
  New: { label: "New", statuses: ["New"] },
  FollowUp: { label: "Needs follow-up", statuses: ["FollowUp"] },
  AwaitingFamily: { label: "Awaiting family", statuses: ["Waitlisted"] },
  Interested: { label: "Interested", statuses: ["Interested", "Offered", "PaperworkReceived"] },
  Enrolled: { label: "Enrolled", statuses: ["Enrolled"] },
  NotInterested: { label: "Not this season", statuses: ["NotInterested"] },
  Duplicates: { label: "Duplicates", statuses: [] },
  Closed: { label: "Archive", statuses: ["Closed"] }
} satisfies Record<string, { label: string; statuses: Status[] }>;
type Bucket = keyof typeof buckets;
type QueueView = Bucket | "AllActive";
const queueLabel = (view: QueueView) => view === "AllActive" ? "All active" : buckets[view].label;
const inboxViews: QueueView[] = ["AllActive", "New", "FollowUp", "AwaitingFamily", "Interested", "Enrolled", "NotInterested"];
const bucketFor = (status: Status): Bucket => {
  if (status === "Waitlisted") return "AwaitingFamily";
  if (status === "New" || status === "FollowUp") return status;
  if (status === "NotInterested" || status === "Enrolled" || status === "Closed") return status;
  return "Interested";
};
function ApplicationBadge({ status }: { status: Status }) {
  const key = bucketFor(status);
  return <span className={styles.badge} data-tone={key}>{key === "Closed" ? "Archived" : buckets[key].label}</span>;
}
function RecordBadges({ record }: { record: Row }) {
  return <span className={styles.badges}><ApplicationBadge status={record.status} />
    {record.addedToGameChanger && <span className={styles.badge} data-tone="GameChanger">Added to GameChanger</span>}</span>;
}
type Activity = { changedAtUtc: string; leftVoicemail?: boolean; firstView?: boolean; gameChangerChangedTo?: boolean | null };
const stepNote: Record<Status,string> = { New: "Not yet opened", FollowUp: "Club owes the next action", Interested: "Family interested",
  Waitlisted: "Waiting for the family to respond", Offered: "Spot offered", PaperworkReceived: "Paperwork received", Enrolled: "On the roster",
  NotInterested: "Family declined for this season", Closed: "Previously closed" };
function activityNote(row: Row, latest = row.lastReview) {
  const stamp = latest?.changedAtUtc ?? (row.status === "New" ? row.submittedAtUtc : null);
  return (latest?.leftVoicemail ? "Left voicemail" : stepNote[row.status]) + (stamp ? " · " + new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", timeZone: "America/New_York"
  }).format(new Date(stamp)) : "");
}

type Season = {
  year: number; revision: string; title: string; openingDate: string; endDate: string | null; firstPracticeDate: string | null;
  practiceLocation: string; practiceSchedule: string; fees: string; replyWindow: string; paperworkEmail: string;
  paperworkHandoff: string; reviewOwner: string; retentionOwner: string; isOpen: boolean; purgedAtUtc: string | null;
  availability: { publicState: "Open" | "Closed" | "Upcoming" | "Ended"; openingBlockedReason: string | null };
};
type Count = { seasonYear: number; channel: "Direct" | "Facebook" | "Instagram"; visits: number; applications: number; returning: number; enrolled: number };
export type RegistrationOverview = { seasons: Season[]; counts: Count[]; closeoutEligibleYears: number[]; canUseTools?: boolean };
type Row = { id: string; revision: string; receiptReference: string; athleteFirstName: string; status: Status; transfer: Transfer; competitionReady: boolean; submittedAtUtc: string; lastReview?: Activity | null; addedToGameChanger?: boolean; duplicateOfId?: string | null };
type Review = { status: Status; transfer: Transfer; photoConsent: Consent; competitionReady: boolean; addedToGameChanger?: boolean; confirmEnrollmentChange?: boolean };
type Detail = Row & Review & RegistrationReviewDetailsRecord & {
  seasonYear: number; revision: string;
  originalKind?: Kind | null;
  duplicateOfReference?: string | null;
  history: (Review & Activity & { reviewer: string | null; changedByUserId: string; correction?: string | null })[];
};
type Queue = { items: Row[]; page: number; totalPages: number; count: number; bucketCounts?: Record<QueueView, number> | null };
type QueueState = { state: "loading" } | { state: "ready"; data: Queue } | { state: "error"; notice: Notice };
type FilterValues = { search: string; status: string; transfer: string };
type Filters = FilterValues & { page: number };
type Area = "settings" | "opening" | "closeout" | "review" | "queue";
type Notice = { message: string; success?: boolean; referenceId?: string | null; errors?: Record<string, string[]> };

const emptyFilterValues: FilterValues = { search: "", status: "", transfer: "" };
const emptyFilters: Filters = { ...emptyFilterValues, page: 1 };
const baseButton = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-track-red focus-visible:ring-offset-2 disabled:opacity-60";
const primary = `${baseButton} bg-track-red text-white enabled:hover:bg-red-800`;
const secondary = `${baseButton} bg-slate-100 text-track-ink enabled:hover:bg-slate-200`;
const destructive = `${baseButton} border border-red-700 bg-white text-red-800 enabled:hover:bg-red-50`;
const panel = "min-w-0 space-y-4 rounded-2xl bg-white p-4 sm:p-5";
const date = (value: string) => new Date(value).toLocaleString();
const guardianPhone = (value?: string | null) => {
  const input = value?.trim() ?? "";
  if (!/^\+?[\d ().-]+$/.test(input)) return null;
  const digits = input.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 ? (input.startsWith("+") ? "+" : "") + digits : null;
};
const hasFilters = ({ search, status, transfer }: FilterValues) => Boolean(search.trim() || status || transfer);
const workflow: Status[] = ["New", "FollowUp", "Waitlisted", "Interested", "Offered", "PaperworkReceived", "Enrolled", "NotInterested", "Closed"];
const statusOptions = (statuses: readonly Status[], kind: Kind) => statuses.filter(status => kind !== "Returning" || status !== "PaperworkReceived")
  .map(status => [status, statusLabels[status]] as const);
const canQuickTriage = (status: Status) => status !== "Enrolled" && status !== "Closed";
const eligible = (review: Review) => review.status === "Enrolled" && review.transfer !== "NeedsReview";
const noticeFrom = (error: unknown, fallback: string): Notice => error instanceof AdminApiError
  ? { message: error.message, referenceId: error.referenceId, errors: error.fieldErrors }
  : { message: fallback };

async function call<T>(path: string, method: "GET" | "POST" | "PUT", body?: unknown, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(`/api/admin/registration/${path}`, {
    method, cache: "no-store", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } })
  });
  const result = await response.json().catch(() => null);
  if (redirectForAdminResponse(response)) throw new AdminApiError(response.status, "Sign in again to continue.");
  if (!response.ok) throw new AdminApiError(response.status, result?.message ?? "The request could not be completed.",
    result?.errors, validSupportReference(result?.referenceId));
  return result as T;
}

function Feedback({ notice }: { notice?: Notice }) {
  return <FormNotice message={notice?.message ?? null} success={notice?.success} referenceId={notice?.referenceId} />;
}

export function RegistrationWorkspace({ initial, canCloseout, startInSettings = false }: { initial: RegistrationOverview; canCloseout: boolean; startInSettings?: boolean }) {
  const [overview, setOverview] = useState(initial);
  const [year, setYear] = useState(initial.seasons[0]?.year ?? 0);
  const [view, setView] = useState<View>(!startInSettings && initial.seasons.length ? "Application" : "Settings");
  const switchView = useCallback((next: View) => {
    const url = new URL(window.location.href);
    if (next === "Settings") url.searchParams.set("view", "settings");
    else url.searchParams.delete("view");
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
    setView(next);
  }, []);
  const [bucket, setBucket] = useState<QueueView>("AllActive");
  const [bucketCounts, setBucketCounts] = useState<Queue["bucketCounts"]>(null);
  const [confirmTriage, setConfirmTriage] = useState<string | null>(null);
  const [rowActions, setRowActions] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draftFilters, setDraftFilters] = useState<FilterValues>(emptyFilterValues);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [queue, setQueue] = useState<QueueState>({ state: "loading" });
  const [detail, setDetail] = useState<Detail | null>(null);
  const [draft, setDraft] = useState<Review | null>(null);
  const [feedback, setFeedback] = useState<Partial<Record<Area, Notice>>>({});
  const [conflict, setConflict] = useState<"record" | "season" | null>(null);
  const [approvedRevision, setApprovedRevision] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const locked = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const focusRow = useRef<string | null>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const seasonForm = useRef<HTMLFormElement>(null);
  const reviewForm = useRef<HTMLFormElement>(null);
  const current = overview.seasons.find(season => season.year === year);
  const currentYear = current?.year;
  const nextYear = Math.max(2027, (overview.seasons[0]?.year ?? 2026) + 1);
  const initialLogistics = !current && nextYear === 2027 ? registration2027Copy : current;
  const is2027 = (currentYear ?? nextYear) === 2027;
  const publicDateHint = is2027
    ? `Published date for 2027: ${registrationDate(registration2027FirstPracticeDate, true)}. Keep the eligibility date in sync.`
    : "Staff only.";
  const otherOpenSeason = overview.seasons.find(season => season.isOpen && season.year !== year);
  const settingsLockedReason = current?.isOpen ? "Close the intake switch before editing this season." :
    current?.purgedAtUtc ? "Season details are read-only after closeout." :
      !current && otherOpenSeason ? "Close the current intake before adding a season." :
        conflict === "season" ? "Reload the season before making another change." : null;
  const openingReason = current?.availability?.openingBlockedReason ??
    (current && !current.firstPracticeDate ? "Set the first practice date before opening intake." : null);
  const publicState = current?.availability?.publicState ?? (current?.isOpen && !openingReason ? "Open" : "Closed");
  const launchApproved = !!current && approvedRevision === current.revision;

  useEffect(() => {
    if (view === "Settings" || !currentYear) return;
    const controller = new AbortController();
    void call<Queue>("queue", "POST", {
      ...filters, year: currentYear, kind: view, status: filters.status || null, transfer: filters.transfer || null,
      bucket
    }, controller.signal).then(data => {
      if (!controller.signal.aborted) {
        setQueue({ state: "ready", data });
        setBucketCounts(data.bucketCounts ?? null);
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setQueue({ state: "error", notice: noticeFrom(error, "Couldn’t load this queue. Try again.") });
    });
    return () => controller.abort();
  }, [currentYear, view, bucket, filters, refresh]);

  const detailId = detail?.id;
  useEffect(() => { if (detailId) heading.current?.focus(); }, [detailId]);
  useEffect(() => {
    if (detailId || !focusRow.current || queue.state === "loading" || pending) return;
    (rowButtons.current.get(focusRow.current) ?? queueHeading.current)?.focus();
    focusRow.current = null;
  }, [detailId, pending, queue]);
  useEffect(() => {
    if (pending) return;
    if (feedback.settings?.errors) seasonForm.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    if (feedback.review?.errors) reviewForm.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [feedback.settings, feedback.review, pending]);

  const tell = (area: Area, notice?: Notice) => setFeedback(previous => ({ ...previous, [area]: notice }));
  async function action(area: Area, key: string, run: () => Promise<void>, fallback: string) {
    if (locked.current) return;
    locked.current = true;
    setPending(key);
    tell(area);
    try { await run(); }
    catch (error) {
      const uncertainWrite = !(error instanceof AdminApiError) || error.status >= 500;
      const recordChanged = error instanceof AdminApiError && (error.status === 409 || error.status === 404);
      if (uncertainWrite || recordChanged) {
        if (key === "review") setConflict("record");
        if (key === "settings" || key === "open-intake" || key === "close-intake" || key === "closeout") setConflict("season");
      }
      tell(area, noticeFrom(error, fallback));
    } finally { locked.current = false; setPending(null); }
  }

  function retryQueue() {
    setQueue({ state: "loading" });
    tell("queue");
    setRefresh(value => value + 1);
  }
  const backToQueue = useCallback(() => {
    setDetail(null); setDraft(null); setConflict(null); setFeedback(previous => ({ ...previous, review: undefined }));
  }, []);
  const backId = detail ? "record" : view === "Settings" && current ? "settings" : null;
  const returnFromSettings = useCallback(() => switchView("Application"), [switchView]);
  const backAction = useMemo(() => backId ? { label: "Back to queue", onBack: backId === "record" ? backToQueue : returnFromSettings,
    disabled: Boolean(pending) } : null, [backId, backToQueue, returnFromSettings, pending]);
  const hasHeaderBack = useAdminBackAction(backAction);
  function navigate(nextView: View, nextYear = year) {
    if (nextView === view && nextYear === year) {
      if (detail) backToQueue();
      return;
    }
    switchView(nextView); setYear(nextYear); setDetail(null); setDraft(null); setConflict(null); setFeedback({});
    setBucket("AllActive"); setBucketCounts(null); setConfirmTriage(null);
    setRowActions(null); setFiltersOpen(false);
    setFilters(emptyFilters); setDraftFilters(emptyFilterValues); setQueue({ state: "loading" }); focusRow.current = null;
  }
  function showDetail(item: Detail) {
    setDetail(item);
    setDraft({ status: item.status, transfer: item.transfer, photoConsent: item.photoConsent, competitionReady: item.competitionReady, addedToGameChanger: item.addedToGameChanger ?? false });
  }
  function changeDraft(change: Partial<Review>) {
    setDraft(previous => {
      if (!previous) return previous;
      const next = { ...previous, ...change, ...(change.status && change.status !== previous.status ? { confirmEnrollmentChange: false } : {}) };
      return eligible(next) ? next : { ...next, competitionReady: false };
    });
  }
  async function openDetail(id: string) {
    await action("queue", id, async () => {
      let item = await call<Detail>("detail", "POST", { id });
      if (item.status === "New" && !item.duplicateOfId) {
        await call("first-view", "PUT", { id });
        retryQueue();
        item = await call<Detail>("detail", "POST", { id });
      }
      focusRow.current = id;
      setConflict(null);
      tell("review");
      showDetail(item);
    }, "Couldn’t open this record. Refresh the queue before trying again.");
  }
  async function correctRecord(event: FormEvent<HTMLFormElement>, correction: string) {
    event.preventDefault();
    if (!detail || conflict === "record") return;
    const form = new FormData(event.currentTarget);
    await action("review", "review", async () => {
      await call("correction", "PUT", {
        id: detail.id, revision: detail.revision, action: correction, confirmed: form.has("confirmed"),
        firstName: form.get("firstName") || undefined, lastName: form.get("lastName") || undefined,
        dateOfBirth: form.get("dateOfBirth") || undefined, keepReference: form.get("keepReference") || undefined,
        secondaryGuardianEmail: correction === "guardian" ? form.get("secondaryGuardianEmail") : undefined,
        targetKind: correction === "path" ? (detail.kind === "Application" ? "Returning" : "Application") : undefined
      });
      retryQueue();
      try {
        showDetail(await call<Detail>("detail", "POST", { id: detail.id }));
        tell("review", { message: "Correction saved. No email was sent.", success: true });
      } catch {
        setConflict("record");
        tell("review", { message: "Correction saved. Reload the record to see the update." });
      }
    }, "Couldn’t confirm the correction. Reload before trying again.");
  }
  function chooseBucket(next: QueueView) {
    if (next === bucket) return;
    setBucket(next); setConfirmTriage(null); setRowActions(null);
    setDraftFilters(previous => ({ ...previous, status: "" }));
    setFilters(previous => ({ ...previous, status: "", page: 1 }));
    retryQueue();
  }
  async function triage(item: Row, status: "Interested" | "NotInterested" | "FollowUp", leftVoicemail = false) {
    const area = detail ? "review" : "queue";
    await action(area, detail ? "review" : "triage", async () => {
      await call("triage", "PUT", { id: item.id, revision: item.revision, status, leftVoicemail });
      setConfirmTriage(null); setRowActions(null);
      focusRow.current = item.id;
      retryQueue();
      if (detail) {
        try { showDetail(await call<Detail>("detail", "POST", { id: item.id })); }
        catch { setConflict("record"); tell("review", { message: "Update saved. Reload the record before making another change." }); return; }
      }
      tell(area, { message: leftVoicemail ? "Voicemail logged. Still needs follow-up." : `Moved to ${buckets[bucketFor(status)].label}. No email was sent.`, success: true });
    }, "Couldn’t confirm the move. Refresh the queue before trying again.");
  }
  async function saveReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail || !draft || conflict === "record") return;
    await action("review", "review", async () => {
      await call("review", "PUT", { ...draft, id: detail.id, revision: detail.revision, competitionReady: eligible(draft) && draft.competitionReady });
      retryQueue();
      try {
        showDetail(await call<Detail>("detail", "POST", { id: detail.id }));
        tell("review", { message: "Review saved. No email was sent.", success: true });
      } catch (error) {
        setConflict("record");
        const notice = noticeFrom(error, "Couldn’t load the updated record.");
        tell("review", { message: "Review saved. No email was sent. Reload the record before editing again.", referenceId: notice.referenceId });
      }
    }, "Couldn’t confirm the review was saved. Reload the record before retrying.");
  }
  function updateSeason(saved: Season) {
    setOverview(previous => ({
      ...previous,
      seasons: [saved, ...previous.seasons.filter(season => season.year !== saved.year)].sort((a, b) => b.year - a.year),
      closeoutEligibleYears: saved.isOpen || !saved.endDate
        || saved.endDate !== previous.seasons.find(season => season.year === saved.year)?.endDate
        ? previous.closeoutEligibleYears.filter(value => value !== saved.year) : previous.closeoutEligibleYears
    }));
  }
  async function saveSeason(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (settingsLockedReason) return;
    const body = Object.fromEntries(new FormData(event.currentTarget));
    await action("settings", "settings", async () => {
      const saved = await call<Season>("season", "PUT", {
        ...body, year: Number(body.year), endDate: body.endDate || null, revision: current?.revision ?? null
      });
      updateSeason(saved); setYear(saved.year);
      tell("settings", { message: "Season saved. Intake is still closed.", success: true });
    }, "Couldn’t confirm the season was saved. Reload the season before retrying.");
  }
  async function reloadSeason(area: Area) {
    await action(area, "reload-season", async () => {
      setOverview(await call<RegistrationOverview>("seasons", "GET"));
      setConflict(null);
      tell(area, { message: "Season status reloaded.", success: true });
    }, "Couldn’t reload the season. Try again.");
  }
  async function changeOpening(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || conflict === "season") return;
    const open = !current.isOpen;
    if (open && (openingReason || !launchApproved)) return;
    await action("opening", open ? "open-intake" : "close-intake", async () => {
      const saved = await call<Season>("opening", "PUT", { year, revision: current.revision, open, launchChecksApproved: launchApproved });
      updateSeason(saved);
      tell("opening", { message: open ? "Intake opened." : "Intake closed.", success: true });
      try { setOverview(await call<RegistrationOverview>("seasons", "GET")); }
      catch (error) {
        const notice = noticeFrom(error, "Couldn’t update the season summary.");
        tell("opening", { message: `Intake ${open ? "opened" : "closed"}. Refresh season status and totals to see the latest summary.`, referenceId: notice.referenceId });
      }
    }, "Couldn’t confirm the intake change. Reload the season before retrying.");
  }

  const seasonError = (name: string) => fieldError(feedback.settings?.errors ?? {}, name);
  const reviewError = (name: string) => fieldError(feedback.review?.errors ?? {}, name);

  return <div className={`registration-workspace ${styles.workspace}`}>
    {!detail && <header className={styles.header}>
      <div><p className={styles.eyebrow}>El1te staff</p><h1>Registration</h1></div>
      <div className={styles.picker}>
        <label className="sr-only" htmlFor="registrationSeason">Season</label>
        <select id="registrationSeason" value={year} disabled={Boolean(pending)}
          onChange={event => navigate(event.target.value === "0" ? "Settings" : view, Number(event.target.value))}>
          <option value="0">Add a season</option>
          {overview.seasons.map(item => <option key={item.year} value={item.year} aria-label={`${item.year} — ${item.title}`}>{item.year} season</option>)}
        </select><ChevronDown size={15} aria-hidden="true" />
      </div>
    </header>}
    <RegistrationNavigation active={view === "Settings" ? "settings" : "inbox"}
      busy={Boolean(pending)} inboxDisabled={!current} onInbox={() => view === "Settings" ? navigate("Application") : backToQueue()}
      onSettings={() => navigate("Settings")} />
    {view !== "Settings" && !detail && <div className={styles.segments} role="group" aria-label="Registration workspace views">
      {([["Application", "New Applications", "Applications"], ["Returning", "Returning Check-Ins", "Returning"]] as const).map(([value, label, short]) =>
        <button type="button" key={value} aria-label={label} aria-pressed={view === value} disabled={Boolean(pending) || !current}
          onClick={() => navigate(value)}>{short}</button>)}
    </div>}

    {view === "Settings" ? <>
      {current && <section className={panel} aria-labelledby="registration-intake-status-title">
        <h2 id="registration-intake-status-title" className="text-lg font-black text-track-ink">Intake status</h2>
        <dl className="grid gap-3 sm:grid-cols-2">
          <div><dt className="text-sm font-bold text-slate-600">Public registration</dt><dd className="font-bold">{publicState}</dd></div>
          <div><dt className="text-sm font-bold text-slate-600">Manual intake switch</dt><dd className="font-bold">{current.isOpen ? "On" : "Off"}</dd></div>
          <div><dt className="text-sm font-bold text-slate-600">Season end date</dt><dd className="font-bold">{current.endDate ? registrationDate(current.endDate, true) : "TBD"}</dd></div>
        </dl>
        {!current.purgedAtUtc && <form method="post" className="space-y-3" onSubmit={changeOpening} key={current.revision}>
          {openingReason && (!current.isOpen || publicState !== "Open") && <p className="text-sm font-semibold text-slate-700" id="registration-opening-reason">{openingReason}</p>}
          {!current.isOpen && !openingReason && <label className="flex min-h-11 items-start gap-3 text-sm">
            <input type="checkbox" name="approved" className="mt-0.5 h-5 w-5 shrink-0 accent-track-red" required
              checked={launchApproved} onChange={event => setApprovedRevision(event.target.checked ? current.revision : null)}
              disabled={Boolean(pending) || conflict === "season"} />
            <span>The club approved season details, blank forms, the updated privacy notice, post-offer paperwork and handoff instructions, and review and retention owners. The public page and Admin queue have been checked.</span>
          </label>}
          <button type="submit" className={current.isOpen ? secondary : primary}
            disabled={Boolean(pending) || conflict === "season" || (!current.isOpen && (Boolean(openingReason) || !launchApproved))}
            aria-describedby={!current.isOpen && openingReason ? "registration-opening-reason" : undefined}>
            {pending === "open-intake" ? "Opening intake…" : pending === "close-intake" ? "Closing intake…" : current.isOpen ? "Close intake" : "Open intake"}
          </button>
        </form>}
        <Feedback notice={feedback.opening} />
      </section>}
      {conflict === "season" && <div className={panel}>
        <button type="button" className={secondary} disabled={Boolean(pending)} onClick={() => void reloadSeason("opening")}>
          {pending === "reload-season" ? "Reloading season…" : "Reload season"}
        </button>
        {!current && <Feedback notice={feedback.opening} />}
      </div>}
      <form method="post" className="space-y-3" onSubmit={saveSeason} key={current?.revision ?? "new"} ref={seasonForm}>
        <fieldset className="min-w-0 space-y-4" disabled={Boolean(pending) || Boolean(settingsLockedReason)}
          aria-describedby={settingsLockedReason ? "registration-settings-locked" : undefined}>
          <legend className="sr-only">Season settings</legend>
          {current ? <input type="hidden" name="year" value={current.year} /> : null}
          <FormSection title="Season details">
            {!current && <Field label="Season year" name="year" type="number" min={2026} max={2100} defaultValue={nextYear} required error={seasonError("year")} />}
            <Field label="Season title" name="title" maxLength={120} defaultValue={current?.title} required error={seasonError("title")} />
            <Field label="Opening date (Eastern)" name="openingDate" type="date" defaultValue={current?.openingDate ?? "2026-11-27"} required error={seasonError("openingDate")} />
            <Field label="First practice date (Eastern)" name="firstPracticeDate" type="date"
              defaultValue={current ? current.firstPracticeDate ?? "" : is2027 ? registration2027FirstPracticeDate : ""}
              error={seasonError("firstPracticeDate")} hint={`${publicDateHint} Required before opening. New athletes must be ${registrationAgeLabel.toLowerCase()} on this date.`} />
            <Field label="Season end date (Eastern)" name="endDate" type="date" defaultValue={current?.endDate ?? ""}
              hint="Leave blank if TBD. Staff must close intake manually, and records cannot be removed through season closeout until an end date is recorded."
              error={seasonError("endDate")} />
            <Field label="Practice location" name="practiceLocation" maxLength={250} defaultValue={initialLogistics?.practiceLocation} required error={seasonError("practiceLocation")} />
            <TextArea label="Practice schedule (shown to families)" name="practiceSchedule" maxLength={500} defaultValue={initialLogistics?.practiceSchedule} required error={seasonError("practiceSchedule")} />
            <Field label="Tuition" name="fees" maxLength={250} defaultValue={initialLogistics?.fees} required error={seasonError("fees")} />
            <Field label="Expected reply window (shown to families)" name="replyWindow" maxLength={250} defaultValue={current?.replyWindow} required error={seasonError("replyWindow")} />
          </FormSection>
          <FormSection title="Staff handoff and ownership" description="These details are for staff, not the public registration page.">
            <Field label="Designated club paperwork inbox (staff only)" name="paperworkEmail" type="email" maxLength={254} defaultValue={current?.paperworkEmail} required error={seasonError("paperworkEmail")} />
            <TextArea label="Post-offer paperwork instructions (staff only)" name="paperworkHandoff" maxLength={500} defaultValue={current?.paperworkHandoff} required error={seasonError("paperworkHandoff")} />
            <Field label="Review owner" name="reviewOwner" maxLength={120} defaultValue={current?.reviewOwner} required error={seasonError("reviewOwner")} />
            <Field label="Retention owner" name="retentionOwner" maxLength={120} defaultValue={current?.retentionOwner} required error={seasonError("retentionOwner")} />
          </FormSection>
          <button type="submit" className={primary}>{pending === "settings" ? "Saving season…" : "Save season details"}</button>
        </fieldset>
        {settingsLockedReason && <p id="registration-settings-locked" className="text-sm font-semibold text-slate-700">{settingsLockedReason}</p>}
        <Feedback notice={feedback.settings} />
      </form>
      {current && <section className={panel}>
        <h2 className="text-lg font-black text-track-ink">Season totals</h2><p className="text-sm text-slate-600">Aggregate page visits, not unique people. No ad-platform tracking.</p>
        <ul className="space-y-1 text-sm">{overview.counts.filter(count => count.seasonYear === year).map(count => <li key={count.channel}>
          {count.channel === "Direct" ? "Direct / other" : count.channel}: {count.visits} visits · {count.applications} applications · {count.returning} check-ins · {count.enrolled} enrolled
        </li>)}</ul>
        {current.purgedAtUtc && <p className="text-sm">Identifiable intake records removed on {date(current.purgedAtUtc)}.</p>}
        <button type="button" className={secondary} disabled={Boolean(pending)} onClick={() => void reloadSeason("opening")}>
          {pending === "reload-season" ? "Refreshing…" : "Refresh season status and totals"}
        </button>
      </section>}
      {current?.endDate && !current.purgedAtUtc && canCloseout && overview.closeoutEligibleYears.includes(current.year) && <form method="post"
        className={`${panel} border-red-200`} key={`closeout-${current.revision}`} onSubmit={event => {
          event.preventDefault();
          const confirmYear = new FormData(event.currentTarget).get("confirmYear");
          void action("closeout", "closeout", async () => {
            await call("closeout", "POST", { year, revision: current.revision, confirmYear });
            setOverview(previous => ({ ...previous, closeoutEligibleYears: previous.closeoutEligibleYears.filter(value => value !== year) }));
            tell("closeout", { message: "Identifiable submissions and their review history were removed. Aggregate counts were retained.", success: true });
            try { setOverview(await call<RegistrationOverview>("seasons", "GET")); }
            catch (error) {
              const notice = noticeFrom(error, "Couldn’t update the season summary.");
              tell("closeout", { message: "Closeout completed. Refresh season status and totals to see the updated summary.", referenceId: notice.referenceId });
            }
          }, "Couldn’t confirm closeout. Refresh the season before retrying.");
        }}>
        <h2 className="text-lg font-black text-track-ink">Season closeout</h2>
        <p className="text-sm">After 90 days, permanently remove this season’s applications, check-ins and review history. This does not delete paperwork in the club inbox.</p>
        <Field label="Type the season year to confirm" name="confirmYear" required pattern={String(year)} inputMode="numeric" disabled={Boolean(pending)} />
        <button type="submit" className={destructive} disabled={Boolean(pending) || conflict === "season"}>
          {pending === "closeout" ? "Removing records…" : "Remove identifiable intake records"}
        </button>
      </form>}
      <Feedback notice={feedback.closeout} />
    </> : detail && draft ? <section key={detail.id} className={`${panel} ${styles.appear}`}>
      {!hasHeaderBack && <button type="button" className={styles.back} disabled={Boolean(pending)} onClick={backToQueue}>
        <ChevronLeft size={19} aria-hidden="true" />Back to queue</button>}
      <div>
        <h2 ref={heading} tabIndex={-1} className={styles.reviewTitle}>{applicationReviewName(detail)}</h2>
        <div className={styles.reviewReference}><RegistrationReference key={detail.receiptReference} value={detail.receiptReference} /></div>
      </div>
      <div className={styles.activity}>
        {detail.duplicateOfId ? <strong>Duplicate · kept record: {detail.duplicateOfReference
          ? <RegistrationReference key={detail.duplicateOfReference} value={detail.duplicateOfReference} /> : "unavailable"}</strong> : <RecordBadges record={detail} />}
        <span>{activityNote(detail, detail.history[0])}</span>
      </div>
      <div className={styles.contact}>
        <div><p>Parent or guardian</p><strong>{detail.guardianName || "Primary contact"}</strong></div>
        <div className={styles.contactActions} role="group" aria-label="Contact parent or guardian">
          {guardianPhone(detail.guardianPhone) && <>
            <a className={secondary} href={`tel:${guardianPhone(detail.guardianPhone)}`}><Phone size={16} aria-hidden="true" />Call</a>
            <a className={secondary} href={`sms:${guardianPhone(detail.guardianPhone)}`}><MessageSquare size={16} aria-hidden="true" />Text</a>
          </>}
          <a className={secondary} href={`mailto:${encodeURIComponent(detail.guardianEmail)}`}><Mail size={16} aria-hidden="true" />Email</a>
        </div>
      </div>
      {!detail.duplicateOfId && detail.status === "FollowUp" && <fieldset className={styles.quickActions}
        disabled={Boolean(pending) || conflict === "record" || draft.status !== detail.status || draft.transfer !== detail.transfer ||
          draft.photoConsent !== detail.photoConsent || draft.competitionReady !== detail.competitionReady || draft.addedToGameChanger !== (detail.addedToGameChanger ?? false)}>
        <legend className="sr-only">Family follow-up</legend>
        <button type="button" className={secondary} onClick={() => void triage(detail, "FollowUp", true)}>Log voicemail</button>
        <button type="button" className={secondary} onClick={() => void triage(detail, "Interested")}>Mark interested</button>
      </fieldset>}
      {!detail.duplicateOfId && <form method="post" className={styles.reviewForm} ref={reviewForm} onSubmit={saveReview}>
        <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={Boolean(pending) || conflict === "record"}>
          <legend className="sr-only">Review update</legend>
          <SelectField label="Status" name="status"
            value={draft.status} options={statusOptions(workflow.filter(status => status !== "New" || detail.status === "New"), detail.kind)}
            onChange={event => changeDraft({ status: event.target.value as Status })} error={reviewError("status")} />
          {detail.kind === "Application" && <>
            <SelectField label="Transfer review" name="transfer" value={draft.transfer} options={Object.entries(transferLabels)}
              onChange={event => changeDraft({ transfer: event.target.value as Transfer })} error={reviewError("transfer")} />
            <SelectField label="Optional photo consent" name="photoConsent" value={draft.photoConsent} options={Object.entries(consentLabels)}
              onChange={event => changeDraft({ photoConsent: event.target.value as Consent })} error={reviewError("photoConsent")} />
          </>}
          {(detail.status === "Enrolled") !== (draft.status === "Enrolled") && <div className="sm:col-span-2">
            <label className="flex min-h-11 items-center gap-3 font-bold"><input type="checkbox" name="confirmEnrollmentChange" required
              checked={Boolean(draft.confirmEnrollmentChange)} onChange={event => changeDraft({ confirmEnrollmentChange: event.target.checked })} />
              {draft.status !== "Enrolled" ? "Confirm removal from the season roster" : detail.kind === "Application"
                ? "I verified required paperwork and applicable tuition" : "Confirm enrollment on the season roster"}</label>
            {reviewError("confirmEnrollmentChange") && <p className="text-sm text-red-700">{reviewError("confirmEnrollmentChange")}</p>}
          </div>}
          <label className="flex min-h-11 items-center gap-3 font-bold"><input type="checkbox" name="addedToGameChanger"
            className="h-5 w-5 shrink-0 accent-track-red" checked={Boolean(draft.addedToGameChanger)}
            onChange={event => changeDraft({ addedToGameChanger: event.target.checked })} />Added to GameChanger</label>
          <div>
            <label className="flex min-h-11 items-center gap-3 font-bold"><input type="checkbox" name="competitionReady"
              className="h-5 w-5 shrink-0 accent-track-red" checked={draft.competitionReady && eligible(draft)}
              disabled={!eligible(draft) || detail.status !== "Enrolled"} aria-describedby="competition-ready-help" aria-invalid={Boolean(reviewError("competitionReady"))}
              onChange={event => changeDraft({ competitionReady: event.target.checked })} />Competition-ready</label>
            <p id="competition-ready-help" className={`text-sm ${reviewError("competitionReady") ? "font-semibold text-red-700" : "text-slate-600"}`}>
              {reviewError("competitionReady") ?? (detail.status !== "Enrolled" || !eligible(draft) ? "Save enrollment and resolve any transfer review before marking competition-ready." : "Mark only when all applicable requirements are confirmed.")}</p>
          </div>
          <div className="sm:col-span-2"><button type="submit" className={`${primary} w-full sm:w-auto`}>{pending === "review" ? "Saving review…" : "Save review"}</button></div>
        </fieldset>
      </form>}
      <details className={styles.details} key={detail.revision}>
        <summary>Correct record<ChevronDown size={16} aria-hidden="true" /></summary>
        {(detail.duplicateOfId ? ["restore"] : ["name", "path", "duplicate"]).map(correction => <form key={correction} method="post"
          className="my-3 space-y-3" onSubmit={event => void correctRecord(event, correction)}>
          <fieldset className="space-y-2" disabled={Boolean(pending) || conflict === "record"}>
            <legend className="font-bold">{{name: "Edit athlete details", path: "Correct signup path", duplicate: "Mark duplicate", restore: "Restore duplicate"}[correction]}</legend>
            {correction === "name" && <>
              <Field id="correct-first" name="firstName" label="Athlete first name" defaultValue={detail.athleteFirstName} maxLength={80} required />
              <Field id="correct-last" name="lastName" label="Athlete legal last name" defaultValue={detail.athleteLastName ?? ""} maxLength={80} />
              {detail.kind === "Application" && detail.originalKind === "Returning" && !detail.dateOfBirth &&
                <Field id="correct-dob" name="dateOfBirth" type="date" label="Verified date of birth (if known)" />}
            </>}
            {correction === "path" && <p>Move to {detail.kind === "Application" ? "Returning Check-Ins" : "New Applications"} and mark Needs follow-up.
              {detail.status === "Enrolled" && " This removes the athlete from enrollment and clears competition readiness."}</p>}
            {correction === "duplicate" && <Field id="correct-reference" name="keepReference" label="Receipt reference of the record to keep" maxLength={20} required />}
            {correction === "restore" && <p>Restoring brings the record back with its previous status.</p>}
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" required name="confirmed" />
              {correction === "restore" ? "Confirm restore" : "I verified the athlete’s identity and this correction"}</label>
            <button type="submit" className={secondary}>{{name: "Save athlete details", path: "Move record", duplicate: "Move to Duplicates", restore: "Restore record"}[correction]}</button>
          </fieldset>
        </form>)}
      </details>
      {detail.kind === "Returning" && !detail.duplicateOfId && <details className={styles.details} key={`guardian-${detail.revision}`}>
        <summary>Add or edit second guardian email<ChevronDown size={16} aria-hidden="true" /></summary>
        <form method="post" className="my-3 space-y-3" onSubmit={event => void correctRecord(event, "guardian")}>
          <fieldset className="space-y-2" disabled={Boolean(pending) || conflict === "record"}>
            <legend className="sr-only">Second guardian contact</legend>
            <Field name="secondaryGuardianEmail" type="email" label="Second guardian email" maxLength={254}
              defaultValue={detail.secondaryGuardianEmail ?? ""} hint="Leave blank to remove the second address." />
            <label className="flex min-h-11 items-center gap-2"><input type="checkbox" required name="confirmed" />
              I confirmed this change with the submitting guardian.</label>
            <button type="submit" className={secondary}>Save second guardian email</button>
          </fieldset>
        </form>
      </details>}
      <Feedback notice={feedback.review} />
      {conflict === "record" && <button type="button" className={secondary} disabled={Boolean(pending)}
        onClick={() => void action("review", "reload-record", async () => {
          showDetail(await call<Detail>("detail", "POST", { id: detail.id }));
          setConflict(null); retryQueue();
          tell("review", { message: "Latest record loaded. Review the current values before saving.", success: true });
        }, "Couldn’t reload the record. Try again.")}>{pending === "reload-record" ? "Reloading record…" : "Reload record"}</button>}
      <details className={styles.details}>
        <summary>{detail.kind === "Application" ? "Application details" : "Check-in details"}<ChevronDown size={16} aria-hidden="true" /></summary>
        <RegistrationReviewDetails detail={detail} />
      </details>
      {detail.kind === "Application" && <p className="text-sm">Verify eligibility outside the app: <a className="underline" href="https://image.aausports.org/dnn/athletics/Club-Release-Form.pdf">AAU club release</a> · <a className="underline" href="https://www.usatf.org/home-normal/top-utility-nav-content/membership/affiliation-update-requests">USATF affiliation updates</a>.</p>}
      {detail.kind === "Application" && current && ["Offered", "PaperworkReceived", "Enrolled"].includes(detail.status) && <aside className="space-y-1 border border-slate-200 bg-slate-50 p-3 text-sm">
        <h3 className="font-bold">Paperwork follow-up for staff</h3>
        <p className="break-words">{current.paperworkHandoff}</p>
        <p className="break-words">Staff contact: {current.paperworkEmail} · Reference: <RegistrationReference value={detail.receiptReference} /></p>
        <p>Photo consent is optional and does not affect enrollment.</p>
        <button className={secondary} type="button" onClick={() => window.print()}>Print registration summary for signature</button>
        <RegistrationSigningCopy detail={detail} year={detail.seasonYear} />
      </aside>}
      <div><h3 className="font-bold">Review history</h3>{detail.history.length ? <ol className="space-y-2">{detail.history.map((entry, index) =>
        <li key={index} className="break-words text-sm"><time dateTime={entry.changedAtUtc}>{date(entry.changedAtUtc)}</time> · {entry.reviewer ?? entry.changedByUserId} · {entry.correction || (entry.leftVoicemail ? "Left voicemail" : entry.firstView ? "First opened · Needs follow-up" : statusLabels[entry.status])}{entry.gameChangerChangedTo === true ? " · Added to GameChanger" : entry.gameChangerChangedTo === false ? " · Cleared GameChanger badge" : ""}{detail.kind === "Application" ? ` · ${transferLabels[entry.transfer]} · Photo consent: ${consentLabels[entry.photoConsent]}` : ""}{entry.competitionReady ? " · Competition-ready" : ""}</li>)}</ol> : <p className="text-sm">No staff changes yet.</p>}</div>
    </section> : <>
      <h2 ref={queueHeading} tabIndex={-1} className="sr-only">{view === "Application" ? "New Applications" : "Returning Check-Ins"}</h2>
      <form method="post" className={styles.searchForm}
        onSubmit={event => { event.preventDefault(); setFilters({ ...draftFilters, page: 1 }); retryQueue(); }}>
        <div className={styles.searchRow}>
          <div className={styles.searchField}>
            <button type="submit" aria-label="Search applications" disabled={Boolean(pending) || queue.state === "loading"}><Search size={18} aria-hidden="true" /></button>
            <label className="sr-only" htmlFor="search">Search name, email, or reference</label>
            <input type="search" id="search" name="search" placeholder="Search applications" enterKeyHint="search"
              maxLength={120} value={draftFilters.search} onChange={event => setDraftFilters(previous => ({ ...previous, search: event.target.value }))} />
          </div>
          <button type="button" className={styles.filterButton} aria-label={filters.status || filters.transfer ? "Filters (active)" : "Filters"}
            aria-expanded={filtersOpen} aria-controls="registration-filter-options" onClick={() => setFiltersOpen(value => !value)}>
            <SlidersHorizontal size={18} aria-hidden="true" />
          </button>
        </div>
        <div id="registration-filter-options" className={styles.advanced} hidden={!filtersOpen}>
          <SelectField label="Status" name="queueStatus" value={draftFilters.status}
            options={[["", "All statuses"], ...statusOptions(bucket === "AllActive" ? workflow.filter(s => s !== "Closed") : buckets[bucket].statuses, view)]}
            onChange={event => setDraftFilters(previous => ({ ...previous, status: event.target.value }))} />
          {view === "Application" &&
            <SelectField label="Transfer review" name="queueTransfer" value={draftFilters.transfer}
              options={[["", "All transfers"], ...Object.entries(transferLabels)]}
              onChange={event => setDraftFilters(previous => ({ ...previous, transfer: event.target.value }))} />}
          <div className="col-span-full flex flex-wrap gap-2">
            <button type="submit" className={primary} disabled={Boolean(pending) || queue.state === "loading"}>Apply filters</button>
            <button type="button" className={secondary} disabled={Boolean(pending) || (!hasFilters(draftFilters) && !hasFilters(filters))}
              onClick={() => { setDraftFilters(emptyFilterValues); setFilters(emptyFilters); retryQueue(); }}>Clear filters</button>
          </div>
        </div>
      </form>
      <div className={styles.inboxLayout}>
      <nav className={styles.views} aria-label={view === "Application" ? "Application queue" : "Returning queue"}>
        {inboxViews.map(key => <button type="button" key={key} data-tone={key} aria-pressed={bucket === key}
          disabled={Boolean(pending)} onClick={() => chooseBucket(key)}>{queueLabel(key)} {bucketCounts && <small>{bucketCounts[key]}</small>}</button>)}
        <button type="button" className={styles.archive} aria-pressed={bucket === "Closed"} disabled={Boolean(pending)}
          onClick={() => chooseBucket("Closed")}><Archive size={15} aria-hidden="true" />Archive</button>
        <button type="button" className={styles.archive} aria-pressed={bucket === "Duplicates"} disabled={Boolean(pending)}
          onClick={() => chooseBucket("Duplicates")}>Duplicates {bucketCounts?.Duplicates ?? ""}</button>
      </nav>
      <div className={styles.queueBody}><div className={styles.queueHead}>
        <>
          <div className={`${styles.picker} ${styles.compactQueue}`}>
            <label className="sr-only" htmlFor="application-queue-view">{view === "Application" ? "Application queue" : "Returning queue"}</label>
            <select id="application-queue-view" value={bucket} disabled={Boolean(pending)}
              onChange={event => chooseBucket(event.target.value as QueueView)}>
              {inboxViews.map(key => <option key={key} value={key}>{queueLabel(key)}{bucketCounts ? ` (${bucketCounts[key]})` : ""}</option>)}
              <optgroup label="Previously closed"><option value="Closed">Archive</option></optgroup>
              <option value="Duplicates">Duplicates</option>
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </div>
          <strong className={styles.wideQueueTitle}>{queueLabel(bucket)}</strong>
        </>
        {queue.state === "ready" && queue.data.count > 0 && <span className={styles.queueCount}
          data-repeated={bucket !== "Closed" && bucket !== "Duplicates" && Boolean(bucketCounts) && !hasFilters(filters)} role="status">
          {queue.data.count} {queue.data.count === 1 ? "record" : "records"}{hasFilters(filters) ? " · filtered" : ""}
        </span>}
      </div>
      <Feedback notice={feedback.queue} />
      {queue.state === "loading" && <p role="status" className="text-sm">Loading records…</p>}
      {queue.state === "error" && <div className="space-y-3">
        <Feedback notice={queue.notice} />
        <button type="button" className={secondary} onClick={retryQueue}>Retry</button>
      </div>}
      {queue.state === "ready" && <>
        {queue.data.count === 0 && <p role="status" className={styles.empty}>{hasFilters(filters) ? "No matching records. Clear filters to see all records." : "Nothing in this queue yet."}</p>}
        {!!queue.data.items.length && <ul key={`${view}-${bucket}`} className={`${styles.records} ${styles.appear}`}>{queue.data.items.map(item => <li key={item.id} className={styles.record}>
          <div className={styles.recordLine}>
            <button type="button" className={styles.recordLink} aria-label={`Review ${item.athleteFirstName}`}
              aria-describedby={`row-status-${item.id} row-note-${item.id}`}
              ref={node => { if (node) rowButtons.current.set(item.id, node); else rowButtons.current.delete(item.id); }}
              disabled={Boolean(pending)} onClick={() => void openDetail(item.id)}>
              <span className={styles.initial} aria-hidden="true">{item.athleteFirstName.trim().slice(0, 1).toUpperCase()}</span>
              <span className={styles.recordText} data-unread={item.status === "New"}><strong>{item.athleteFirstName}</strong>
                <span id={`row-status-${item.id}`}>{item.duplicateOfId ? "Duplicate" : <RecordBadges record={item} />}</span>
                <span id={`row-note-${item.id}`}>{pending === item.id ? "Opening review…" : activityNote(item)}{item.transfer === "NeedsReview" ? " · Transfer review" : ""}</span>
              </span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            {!item.duplicateOfId && canQuickTriage(item.status) &&
              <button type="button" className={styles.more} aria-label={`Actions for ${item.athleteFirstName}`} aria-expanded={rowActions === item.id}
                aria-controls={rowActions === item.id ? `actions-${item.id}` : undefined} disabled={Boolean(pending)}
                onClick={() => { setRowActions(rowActions === item.id ? null : item.id); setConfirmTriage(null); }}><Ellipsis size={20} aria-hidden="true" /></button>}
          </div>
          {canQuickTriage(item.status) && rowActions === item.id && <div id={`actions-${item.id}`} className={styles.rowActions}>
            {item.status !== "Interested" && item.status !== "NotInterested" &&
              <button type="button" className={secondary} aria-label={`Mark ${item.athleteFirstName} interested`}
                disabled={Boolean(pending)} onClick={() => void triage(item, "Interested")}>Interested</button>}
            {(item.status === "New" || item.status === "FollowUp") && <button type="button" className={secondary} disabled={Boolean(pending)}
              onClick={() => void triage(item, "FollowUp", true)}>Log voicemail</button>}
            {confirmTriage === item.id ? <div className="space-y-2" role="group" aria-label="Confirm moving to Not this season">
              <p className="text-sm">Did the family say they won’t join this season? If they haven’t replied, keep them in Needs follow-up. No email will be sent.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={destructive} disabled={Boolean(pending)} onClick={() => void triage(item, "NotInterested")}>Confirm move</button>
                <button type="button" className={secondary} disabled={Boolean(pending)} onClick={() => setConfirmTriage(null)}>Cancel</button>
              </div>
            </div> : item.status !== "NotInterested" &&
              <button type="button" className={secondary} aria-label={`Mark ${item.athleteFirstName}: Not this season`}
                disabled={Boolean(pending)} onClick={() => setConfirmTriage(item.id)}>Not this season</button>}
            {item.status === "NotInterested" &&
              <button type="button" className={secondary} disabled={Boolean(pending)} onClick={() => void triage(item, "FollowUp")}>Reopen for follow-up</button>}
          </div>}
        </li>)}</ul>}
        {queue.data.totalPages > 1 && <nav className="flex flex-wrap items-center gap-3" aria-label="Registration queue pages">
          <button type="button" className={secondary} disabled={Boolean(pending) || queue.data.page <= 1}
            onClick={() => { setFilters({ ...filters, page: queue.data.page - 1 }); retryQueue(); }}>Previous</button>
          <span className="text-sm">Page {queue.data.page} of {queue.data.totalPages}</span>
          <button type="button" className={secondary} disabled={Boolean(pending) || queue.data.page >= queue.data.totalPages}
            onClick={() => { setFilters({ ...filters, page: queue.data.page + 1 }); retryQueue(); }}>Next</button>
        </nav>}
      </>}
      </div></div>
    </>}
  </div>;
}
