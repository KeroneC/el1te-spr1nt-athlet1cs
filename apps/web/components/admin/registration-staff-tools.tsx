"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight, Mail, Users } from "lucide-react";
import { redirectForAdminResponse } from "@/lib/admin/client-response";
import { RegistrationReference } from "@/components/shared/registration-reference";
import { Field, FormNotice, SelectField, TextArea } from "./form-controls";
import { RegistrationNavigation } from "./registration-navigation";

export type RegistrationStaffAccess = { allowed: boolean; canManage: boolean; emailEnabled: boolean; simulated?: boolean; exportEnabled: boolean; activeYear: number | null };
type TeamMember = { id: string; name: string; enabled: boolean };
type Preview = { id: string; subject: string; body: string; seasonYear: number; count: number; canOpenDraft: boolean };
type Update = { id: string; subject: string; sentBy: string | null; queuedAtUtc: string; queued: number; accepted: number; simulated: number; needsReview: number; skipped: number };
type ExportKind = "AauMembership" | "AthleticRoster";
type ExportRow = { id: string; name: string; receiptReference: string; missing: string[] };

const button = "inline-flex min-h-11 items-center justify-center rounded-xl bg-slate-100 px-4 py-2 text-sm font-semibold disabled:opacity-60";
const primary = "inline-flex min-h-11 items-center justify-center rounded-xl bg-track-red px-4 py-2 text-sm font-semibold text-white disabled:opacity-60";
const panel = "min-w-0 space-y-4 rounded-2xl bg-white p-4 sm:p-5";
const maxSelection = 100;

async function request<T>(action: string, method: "GET" | "PUT" | "POST" = "GET", body?: object): Promise<T> {
  const response = await fetch(`/api/admin/registration/${action}`, {
    method, cache: "no-store", signal: AbortSignal.timeout(15000),
    ...(body !== undefined && { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } })
  });
  if (response.status === 401) redirectForAdminResponse(response);
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.message ?? "Couldn’t complete this request. Refresh and try again.");
  return result as T;
}

export function RegistrationStaffTools({ initial }: { initial: RegistrationStaffAccess }) {
  const [access, setAccess] = useState(initial);
  const [team, setTeam] = useState<TeamMember[] | null>(null);
  const [updates, setUpdates] = useState<Update[] | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [draftLink, setDraftLink] = useState<string | null>(null);
  const [kind, setKind] = useState<ExportKind>("AauMembership");
  const [rows, setRows] = useState<ExportRow[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [authorized, setAuthorized] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; success?: boolean }>();
  const [sendNotice, setSendNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const draftHeading = useRef<HTMLHeadingElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => { if (preview) previewHeading.current?.focus(); }, [preview]);
  useEffect(() => { if (draftLink) draftHeading.current?.focus(); }, [draftLink]);
  useEffect(() => { if (sendNotice) historyHeading.current?.focus(); }, [sendNotice]);

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setPending(true); setFeedback(undefined);
    try { await action(); }
    catch (error) { setFeedback({ message: error instanceof Error ? error.message : "Couldn’t complete the request." }); }
    finally { lock.current = false; setPending(false); }
  }

  function resetExport() { setRows(null); setSelected([]); setAuthorized(false); }
  function resetPreview() { setPreview(null); setConfirm(false); setDraftLink(null); }
  async function refreshTeam() { setTeam(await request<TeamMember[]>("tools-team")); }
  async function refreshUpdates() { setUpdates(await request<Update[]>("updates")); }

  async function download() {
    const file = await request<{ filename: string; csv: string }>("export-download", "POST", {
      kind, selected, guardianAuthorizationVerified: authorized
    });
    const url = URL.createObjectURL(new Blob([file.csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = file.filename;
    document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setAuthorized(false);
    setFeedback({ message: "Download prepared. Keep the file in approved club storage and delete the local copy when done.", success: true });
  }

  return <><RegistrationNavigation active="tools" busy={pending} />
  <div className="space-y-4">
    <FormNotice message={feedback?.message ?? null} success={feedback?.success} />
    <Link href="/admin/club-roster" className="flex min-h-11 items-center gap-3 border border-slate-200 bg-white p-4 sm:p-5">
      <Users size={22} className="shrink-0 text-track-red" aria-hidden="true" />
      <span className="min-w-0 flex-1"><strong className="block">Club roster</strong>
        <span className="block text-sm text-slate-600">See which athletes and guardian contacts are included.</span></span>
      <ChevronRight size={20} className="shrink-0 text-slate-600" aria-hidden="true" />
    </Link>
    {!access.activeYear && <p>No current registration season is available for these tools.</p>}
    {access.activeYear && <>
      <section className={panel} aria-labelledby="registration-email-title">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 id="registration-email-title" className="text-lg font-black">Email roster families</h2>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{access.activeYear} season</span>
        </header>
        {!access.emailEnabled ? <p>Member email is paused until the club approves the rollout.</p> : <>
          {access.simulated && <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-950"><strong>Demo only</strong><span>No portal email is delivered. Drafts use fictional addresses.</span></p>}
          <p className="max-w-prose text-sm leading-relaxed text-slate-600">Each eligible guardian email gets one copy, including second guardians on the roster. Use this for club updates only, not athlete records, payment details, or promotions.</p>
          <div className="grid items-start gap-4 min-[900px]:grid-cols-2 xl:gap-6">
          <form method="post" className="space-y-3" onSubmit={event => {
            event.preventDefault();
            void run(async () => {
              resetPreview(); setSendNotice(null);
              setPreview(await request<Preview>("update-preview", "POST", { subject, body: message }));
            });
          }}>
            <Field label="Email subject" name="member-update-subject" value={subject} required disabled={pending} maxLength={140}
              onChange={event => { setSubject(event.target.value); resetPreview(); }} />
            <TextArea label="Club update" name="member-update-body" rows={6} value={message} required disabled={pending} maxLength={3000}
              onChange={event => { setMessage(event.target.value); resetPreview(); }} />
            <button className={`${button} w-full sm:w-auto`} disabled={pending} type="submit">Preview email and audience</button>
          </form>
          {preview ? <section className="min-w-0 space-y-3 rounded-2xl bg-slate-50 p-3 sm:p-4" aria-labelledby="roster-email-preview">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 id="roster-email-preview" ref={previewHeading} tabIndex={-1} className="scroll-mt-24 text-sm font-bold">Recipient preview</h3>
              <span className="rounded-full bg-slate-200/70 px-2.5 py-1 text-xs font-semibold text-slate-700">{preview.count} guardian {preview.count === 1 ? "address" : "addresses"}</span>
            </div>
            <article className="divide-y divide-slate-100 rounded-xl bg-white text-sm">
              <div className="px-3 py-2.5"><p className="text-xs font-semibold text-slate-600">Subject</p><h4 className="font-bold wrap-anywhere">{preview.subject}</h4></div>
              <p className="px-3 py-3 leading-relaxed whitespace-pre-wrap wrap-anywhere">{preview.body}</p>
            </article>
            {draftLink ? <div className="space-y-2 rounded-xl bg-sky-50 p-3 text-sky-950">
              <h4 ref={draftHeading} tabIndex={-1} className="scroll-mt-24 text-sm font-bold">Draft ready · not sent</h4>
              <p className="text-sm leading-relaxed">Choose the club mailbox and check that addresses are in BCC, with To and CC empty. {access.simulated ? "Do not send this demo draft." : "The portal can’t track sends from your email app."}</p>
              <div className="flex flex-wrap gap-2">
                <a href={draftLink} className={`${primary} w-full sm:w-auto`}>Open email draft</a>
                <button type="button" className={`${button} w-full bg-white sm:w-auto`} onClick={() => { setDraftLink(null); setConfirm(false); requestAnimationFrame(() => previewHeading.current?.focus()); }}>Cancel draft handoff</button>
              </div>
            </div> : <>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" className="size-5 shrink-0 accent-track-red" checked={confirm} disabled={pending}
                onChange={event => setConfirm(event.target.checked)} /> I checked the message and recipient count.</label>
              <div className="grid gap-2 sm:flex sm:flex-wrap">
                <button type="button" className={primary} disabled={pending || !confirm} onClick={() => void run(async () => {
                  await request("update-send", "POST", { id: preview.id });
                  resetPreview(); setSubject(""); setMessage("");
                  setSendNotice(access.simulated ? "Demo send recorded. No emails delivered." : "Update queued. Check the send status below.");
                  await refreshUpdates();
                })}>{access.simulated ? "Simulate send" : "Send from portal"}</button>
                {preview.canOpenDraft && <button type="button" className={button} disabled={pending || !confirm} onClick={() => void run(async () => {
                  const draft = await request<{mailto:string}>("update-email-draft", "POST", { id: preview.id });
                  if (!draft.mailto.startsWith("mailto:?bcc=")) throw new Error("The email app draft could not be prepared.");
                  setDraftLink(draft.mailto);
                })}>Prepare email draft</button>}
              </div>
              {!preview.canOpenDraft && <p className="text-xs leading-relaxed text-slate-600">This audience or message won’t fit safely into an email app draft. Use the portal instead.</p>}
            </>}
          </section> : <div className="hidden min-h-56 place-content-center justify-items-center gap-2 rounded-2xl bg-slate-50 p-6 text-center min-[900px]:grid">
            <Mail size={24} className="text-slate-500" aria-hidden="true" />
            <p className="text-sm font-semibold">Recipient preview</p>
            <p className="max-w-56 text-sm text-slate-600">Review how the email will look and who it will reach before sending.</p>
          </div>}
          </div>
        </>}
      </section>
      <section className={panel} aria-labelledby="roster-email-history">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="roster-email-history" ref={historyHeading} tabIndex={-1} className="scroll-mt-24 text-lg font-black">Send history</h2>
            <button className={button} type="button" disabled={pending} onClick={() => void run(refreshUpdates)}>{updates ? "Refresh send history" : "Load send history"}</button>
          </header>
          <FormNotice message={sendNotice} success />
          {updates && (updates.length ? <ul className="space-y-2">{updates.map(update => <li key={update.id} className="border-t border-slate-200 pt-2">
            <strong className="break-words">{update.subject}</strong>
            <p className="text-sm">{update.sentBy?.trim() || "Admin"} · <time dateTime={update.queuedAtUtc}>{new Intl.DateTimeFormat("en-US", {dateStyle:"medium", timeStyle:"short", timeZone:"America/New_York"}).format(new Date(update.queuedAtUtc))} ET</time></p>
            <p className="text-sm">{update.simulated ? `${update.simulated} simulated · No emails delivered` : `${update.queued} queued · ${update.accepted} accepted for delivery · ${update.needsReview} need review · ${update.skipped} skipped`}</p>
          </li>)}</ul> : <p>No updates have been sent this season.</p>)}
      </section>
      {access.allowed && <section className={panel} aria-labelledby="registration-export-title">
        <h2 id="registration-export-title" className="text-lg font-black">AAU athlete exports · {access.activeYear}</h2>
        {!access.exportEnabled ? <p>Exports are paused until the club approves privacy, guardian permission, and the field list.</p> : <>
          <p>Only enrolled new athletes appear here. The annual worksheet is for manual entry; the meet roster does not enter anyone in a meet.</p>
          <SelectField label="Export type" name="registration-export-type" value={kind} disabled={pending}
            options={[["AauMembership", "Annual AAU membership worksheet"], ["AthleticRoster", "Athletic.net meet roster"]]}
            onChange={event => { setKind(event.target.value as ExportKind); resetExport(); }} />
          {kind === "AthleticRoster" && <p className="text-sm">When adding these athletes in Athletic.net, choose <strong>Add to Roster</strong>, not Replace Current Roster.</p>}
          <button className={button} type="button" disabled={pending} onClick={() => void run(async () => {
            resetExport();
            const result = await request<{ rows: ExportRow[] }>("export-preview", "POST", { kind });
            setRows(result.rows);
          })}>Preview eligible and incomplete athletes</button>
          {rows && <>
            <p role="status">{rows.filter(row => row.missing.length === 0).length} ready · {rows.filter(row => row.missing.length > 0).length} need attention · {selected.length} selected</p>
            <ul className="space-y-2">{rows.map(row => <li key={row.id} className="border-t border-slate-200 pt-2">
              <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2">
              <label className="flex min-w-0 items-center gap-2">
                <input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={selected.includes(row.id)}
                  disabled={pending || Boolean(row.missing.length) || (!selected.includes(row.id) && selected.length >= maxSelection)}
                  onChange={event => {
                    const checked = event.target.checked; setAuthorized(false);
                    setSelected(previous => checked ? [...previous, row.id] : previous.filter(id => id !== row.id));
                  }} />
                <strong className="min-w-0 break-words">{row.name.trim()}</strong>
              </label>
                <RegistrationReference value={row.receiptReference} />
              </div>
              {!!row.missing.length && <p className="text-sm">Check: {row.missing.join(", ")}</p>}
            </li>)}</ul>
            {selected.length > 0 && <label className="flex min-h-11 items-start gap-2"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0"
              checked={authorized} disabled={pending} onChange={event => setAuthorized(event.target.checked)} />
              I verified permission to share each selected athlete’s information for this purpose.</label>}
            <button className={primary} disabled={pending || !authorized || !selected.length} type="button" onClick={() => void run(download)}>Download selected CSV</button>
          </>}
        </>}
      </section>}
    </>}
    {access.canManage && <section className={panel} aria-labelledby="registration-team-title">
      <h2 id="registration-team-title" className="text-lg font-black">AAU export access</h2>
      <p className="text-sm text-slate-600">Grant exports only to staff who need them. This does not affect member email or application review.</p>
      <button className={button} type="button" disabled={pending} onClick={() => void run(refreshTeam)}>{team ? "Refresh staff list" : "Show staff access"}</button>
      {team && <ul className="space-y-2">{team.map(person => <li key={person.id}
        className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2">
        <span className="min-w-0 break-words">{person.name}</span>
        <button className={button} type="button" disabled={pending} aria-label={`${person.enabled ? "Revoke" : "Grant"} AAU export access for ${person.name}`}
          onClick={() => void run(async () => {
            await request("tools-team", "PUT", { id: person.id, enabled: !person.enabled });
            const updatedAccess = await request<RegistrationStaffAccess>("tools");
            setAccess(updatedAccess); resetPreview(); resetExport(); setUpdates(null);
            await refreshTeam();
            setFeedback({ message: "AAU export access updated.", success: true });
          })}>{person.enabled ? "Revoke access" : "Grant access"}</button>
      </li>)}</ul>}
    </section>}
  </div></>;
}
