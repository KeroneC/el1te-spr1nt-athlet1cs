"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { redirectForAdminResponse } from "@/lib/admin/client-response";
import { useRouter } from "next/navigation";
import { RegistrationReference } from "@/components/shared/registration-reference";
import { Field, FormNotice, TextArea } from "./form-controls";

export type ClubAnnouncement = { id: string; boosterRevision: string; subject: string; body: string; seasonYear: number;
  recipientSubject?: string; recipientBody?: string;
  previewReady: boolean; queuedAtUtc: string | null; sentBy: string | null;
  previewRecipientCount: number; queued: number; accepted: number; simulated: number; needsReview: number; skipped: number };
export type ClubWorkspace = { year: number | null; count: number; booster: boolean;
  enabled: boolean; simulated: boolean; announcements: ClubAnnouncement[] };
type Guardian = { name: string | null; email: string | null; phone: string | null };
export type BoosterRoster = { year: number | null; total: number; athletes: {
  id: string; athleteFirstName: string; athleteLastName?: string | null; primary: Guardian; secondary: Guardian;
}[] };
export type ClubRoster = { year: number | null; seasons: {year:number; title:string}[];
  total:number; recipientCount:number; athletes: {id:string; athleteFirstName:string; athleteLastName?:string | null;
    kind:"Application" | "Returning"; receiptReference:string; reason:string; primary:string; secondary:string}[] };
const card = "space-y-3 rounded-2xl border border-slate-200 bg-white p-4";
const primary = "min-h-11 rounded-xl bg-track-red px-4 py-2 font-semibold text-white disabled:opacity-50";
const secondary = "min-h-11 rounded-xl bg-slate-100 px-4 py-2 font-semibold text-track-ink disabled:opacity-50";
const count = (total: number, one: string, many = one + "s") => `${total} ${total === 1 ? one : many}`;

async function write<T>(path: string, method: "PUT" | "POST", body: unknown): Promise<T> {
  const response = await fetch("/api/admin/club/" + path, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store"
  });
  if (response.status === 401) redirectForAdminResponse(response);
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new Error(value?.message ?? "The operation could not be completed.");
  return value as T;
}

function useClubAction() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{text:string; success:boolean} | null>(null);
  async function run(action: () => Promise<void>, success?: string) {
    if (pending) return;
    setMessage(null);
    setPending(true);
    try {
      await action();
      if (success) { setMessage({text:success, success:true}); router.refresh(); }
    } catch (e) { setMessage({text:e instanceof Error ? e.message : "The operation could not be completed.", success:false}); }
    finally { setPending(false); }
  }
  return {pending, run, notice:<FormNotice message={message?.text ?? null} success={message?.success} />};
}

export function BoosterWorkspace({ data }: {data:ClubWorkspace}) {
  const {pending, run, notice} = useClubAction();
  const [edit, setEdit] = useState<ClubAnnouncement | null>(null);
  const [compose, setCompose] = useState(false);
  const [focusPreviewId, setFocusPreviewId] = useState<string | null>(null);
  const composerHeading = useRef<HTMLHeadingElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (compose) composerHeading.current?.focus(); }, [compose, edit]);
  useEffect(() => { if (focusPreviewId) previewHeading.current?.focus(); }, [data, focusPreviewId]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const preview = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "preview";
    await run(async () => {
      const { id } = await write<{id:string}>("announcement-draft", "PUT", {id:edit?.id, revision:edit?.boosterRevision, subject:form.get("subject"), body:form.get("body"), preview});
      setFocusPreviewId(preview ? id : null);
      setCompose(false); setEdit(null);
    }, preview ? "Preview ready. Check the message and recipient count before sending." : "Draft saved.");
  }
  function send(row: ClubAnnouncement, confirmed: boolean) {
    void run(async () => { await write("announcement-action", "PUT", { id:row.id, revision:row.boosterRevision, action:"send", confirmed }); },
      data.simulated ? "Demo send recorded. No email was delivered." : "Announcement queued for delivery.");
  }
  return <div className="space-y-4">
    <div className={card}>
      <p className="font-semibold">{data.year ? `${data.year} season · ${count(data.count, "eligible guardian address", "eligible guardian addresses")}` : "No active season."}</p>
      {data.simulated ? <p className="text-sm text-slate-600">Demo only. Sending records a rehearsal; no email is delivered.</p>
        : !data.enabled && <p className="text-sm text-slate-600">Sending is paused. You can still draft and preview messages.</p>}
    </div>
    {notice}
    {data.booster && data.year && (!compose ? <button className={primary} onClick={() => { setEdit(null); setCompose(true); }}>New announcement</button> :
      <form key={edit?.id ?? "new"} method="post" onSubmit={save} className={card}>
        <h2 tabIndex={-1} ref={composerHeading} className="scroll-mt-16 text-lg font-bold">{edit ? "Edit announcement" : "Draft an announcement"}</h2>
        <p>Subject prefix: [El1te Boosters]. Send club updates only; leave individual family and athlete details out of the message.</p>
        <Field name="subject" label="Subject" defaultValue={edit?.subject} required maxLength={120} />
        <TextArea name="body" label="Message" defaultValue={edit?.body} required maxLength={3000} />
        <div className="flex flex-wrap gap-2"><button className={secondary} type="submit" value="draft" disabled={pending}>Save draft</button>
          <button className={primary} type="submit" value="preview" disabled={pending || !data.count}>Preview email and audience</button>
          <button className={secondary} type="button" disabled={pending} onClick={() => setCompose(false)}>Cancel</button></div>
      </form>)}
    {data.announcements.map(row => <article key={row.id} className={card}>
      <h2 ref={focusPreviewId === row.id && row.previewReady ? previewHeading : null} tabIndex={-1} className="break-words font-bold">{row.recipientSubject ?? `[El1te Boosters] ${row.subject}`}</h2>
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-track-ink">{row.queuedAtUtc ? row.simulated ? "Demo send recorded" : row.queued ? "Sending" : "Processed" : row.previewReady ? "Ready to send" : "Draft"}</span>
        <span>{count(row.previewRecipientCount, "recipient")} · {row.seasonYear}</span>
      </div>
      {row.previewReady && !row.queuedAtUtc && <p className="text-xs font-semibold text-slate-600">Recipient preview</p>}
      <p className="whitespace-pre-wrap break-words">{row.recipientBody ?? row.body}</p>
      {row.queuedAtUtc ? <div className="space-y-1 text-sm text-slate-600">
        <p>{row.sentBy?.trim() || "Booster"} · <time dateTime={row.queuedAtUtc}>{new Intl.DateTimeFormat("en-US", { dateStyle:"medium", timeStyle:"short", timeZone:"America/New_York" }).format(new Date(row.queuedAtUtc))} ET</time></p>
        <p>{row.simulated ? `${row.simulated} simulated · No emails delivered` : `${row.queued} pending · ${row.accepted} accepted for delivery · ${row.needsReview} need review · ${row.skipped} skipped`}</p>
      </div> :
        row.seasonYear === data.year && <div className="space-y-2">
          {data.booster && <button className={secondary} disabled={pending} onClick={() => { setEdit(row); setCompose(true); }}>Edit or refresh preview</button>}
          {data.booster && row.previewReady && <form key={row.boosterRevision} method="post" className="space-y-2" onSubmit={event => {
            event.preventDefault(); send(row, new FormData(event.currentTarget).get("confirmed") === "on");
          }}>
            <label className="flex min-h-11 items-center gap-3"><input name="confirmed" className="size-5 shrink-0 accent-track-red" type="checkbox" required /> I checked the message and recipient count</label>
            <button className={primary} disabled={pending || !data.enabled}>{data.simulated ? "Simulate send" : "Send to roster families"}</button>
          </form>}
        </div>}
    </article>)}
    {!data.announcements.length && <p className={card}>No Booster announcements yet.</p>}
  </div>;
}

export function BoosterRosterWorkspace({ data }: { data: BoosterRoster }) {
  return <section className={card}>
    <h2 className="text-lg font-bold">{data.year ? `${data.year} roster` : "No active season"}</h2>
    <p className="text-sm text-slate-600">Read-only guardian contact information. Use it for club communication only.</p>
    <p className="font-semibold">{count(data.total, "athlete")}</p>
    {!data.total && <p>No rostered athletes yet.</p>}
    {data.total > data.athletes.length && <p>Showing the first {data.athletes.length} athletes.</p>}
    <ul className="divide-y divide-slate-200">{data.athletes.map(athlete => <li key={athlete.id} className="space-y-2 py-3 wrap-anywhere">
      <h3 className="font-semibold">{athlete.athleteFirstName} {athlete.athleteLastName}</h3>
      <dl className="grid gap-3 sm:grid-cols-2">{[athlete.primary, athlete.secondary].map((guardian, index) => <div key={index} className="rounded-xl bg-slate-100 p-3">
        <dt className="text-sm font-semibold text-slate-600">{index ? "Second guardian" : "Primary guardian"}</dt>
        <dd className="text-sm">{[guardian.name, guardian.email, guardian.phone].filter(Boolean).map((value, key) => <span key={key} className="block">{value}</span>)}
          {!(guardian.name || guardian.email || guardian.phone) && "Not listed"}</dd>
      </div>)}</dl>
    </li>)}</ul>
  </section>;
}

export function ClubRosterWorkspace({ data }: {data:ClubRoster}) {
  return <div className="space-y-4">
    <section className={card}><h2 className="text-lg font-bold">{data.year ? `${data.year} season roster` : "Season roster"}</h2>
      <p className="text-sm text-slate-600">New athletes qualify when enrolled or added to GameChanger. Returning athletes qualify when enrolled.</p>
      {data.seasons.length > 1 && <nav aria-label="View season roster" className="flex flex-wrap gap-2">
        {data.seasons.map(season => <Link key={season.year} href={`/admin/club-roster?year=${season.year}`}
          className={`inline-flex items-center px-3 py-2 text-sm font-semibold ${season.year === data.year ? "bg-rose-50 text-red-800" : "bg-slate-100"}`}
          aria-current={season.year === data.year ? "page" : undefined} aria-label={`${season.year} · ${season.title}`}>{season.year}</Link>)}
      </nav>}
      <dl className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-3">
        <div className="flex flex-col justify-between gap-1"><dt className="text-sm text-slate-600">Athletes</dt><dd className="text-xl font-bold tabular-nums">{data.total}</dd></div>
        <div className="flex flex-col justify-between gap-1"><dt className="text-sm text-slate-600">Unique guardian emails</dt><dd className="text-xl font-bold tabular-nums">{data.recipientCount}</dd></div>
      </dl>
      {data.total > data.athletes.length && <p>Showing the first {data.athletes.length} athletes.</p>}
      {!data.total && <p>No athletes qualify for this season yet.</p>}
      <ul aria-label="Roster athletes">{data.athletes.map(athlete => <li key={athlete.id} className="space-y-1 border-t border-slate-200 py-3">
        <p className="break-words font-semibold">{athlete.athleteFirstName} {athlete.athleteLastName}</p>
        <p>{athlete.reason} · {athlete.kind === "Returning" ? "Returning check-in" : "New application"} · <RegistrationReference value={athlete.receiptReference} /></p>
        <p className="text-sm text-slate-600">Primary: {athlete.primary} · Second guardian: {athlete.secondary}</p>
      </li>)}</ul>
      <p className="text-sm"><Link href="/admin/registration" className="font-semibold underline underline-offset-2">Open registration</Link> to edit a record.</p>
    </section>
  </div>;
}
