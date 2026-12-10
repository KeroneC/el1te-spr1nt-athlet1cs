"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Field, FormNotice, TextArea } from "./form-controls";

export type ClubAnnouncement = { id: string; boosterRevision: string; subject: string; body: string; seasonYear: number;
  approvedAtUtc: string | null; queuedAtUtc: string | null; boosterSubmitted: boolean; returnNote: string | null;
  previewRecipientCount: number; accepted: number; needsReview: number; skipped: number };
export type ClubWorkspace = { year: number | null; count: number; booster: boolean; approver: boolean;
  enabled: boolean; announcements: ClubAnnouncement[] };
export type ClubRoster = { year: number | null; seasons: {year:number; title:string}[];
  total:number; recipientCount:number; athletes: {id:string; athleteFirstName:string; athleteLastName?:string | null;
    kind:"Application" | "Returning"; receiptReference:string; reason:string; primary:string; secondary:string}[] };
export type ClubApprover = {id:string; name:string; boosterApprover:boolean};
const card = "space-y-3 rounded-2xl border border-slate-200 bg-white p-4";
const primary = "min-h-11 rounded-xl bg-track-red px-4 py-2 font-semibold text-white disabled:opacity-50";
const secondary = "min-h-11 rounded-xl bg-slate-100 px-4 py-2 font-semibold text-track-ink disabled:opacity-50";

async function write<T>(path: string, method: "PUT" | "POST", body: unknown): Promise<T> {
  const response = await fetch("/api/admin/club/" + path, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store"
  });
  const value = await response.json();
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
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const submit = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "submit";
    await run(async () => {
      await write("announcement-draft", "PUT", {id:edit?.id, revision:edit?.boosterRevision, subject:form.get("subject"), body:form.get("body"), submit});
      setCompose(false); setEdit(null);
    }, submit ? "Submitted for staff approval." : "Draft saved.");
  }
  function act(row: ClubAnnouncement, action: "approve" | "send" | "return", note?: FormDataEntryValue | null) {
    void run(async () => { await write("announcement-action", "PUT", { id:row.id, revision:row.boosterRevision, action, note }); },
      action === "send" ? "Announcement queued for delivery." : action === "approve" ? "Announcement approved." : "Returned to the author.");
  }
  return <div className="space-y-4">
    <p>{data.year ? `${data.year} season · ${data.count} confirmed guardian email addresses` : "No active season."}</p>
    {!data.enabled && <p>Sending is paused. Drafts and approvals do not send email.</p>}
    {notice}
    {data.booster && data.year && (!compose ? <button className={primary} onClick={() => { setEdit(null); setCompose(true); }}>New announcement</button> :
      <form key={edit?.id ?? "new"} onSubmit={save} className={card}>
        <h2 className="font-bold">{edit ? "Edit announcement" : "Draft an announcement"}</h2>
        <p>Subject prefix: [El1te Boosters]. Staff must approve the message and audience before you can send.</p>
        <Field name="subject" label="Subject" defaultValue={edit?.subject} required maxLength={120} />
        <TextArea name="body" label="Message" defaultValue={edit?.body} required maxLength={3000} />
        <div className="flex flex-wrap gap-2"><button className={secondary} type="submit" value="draft" disabled={pending}>Save draft</button>
          <button className={primary} type="submit" value="submit" disabled={pending || !data.count}>Submit for approval</button>
          <button className={secondary} type="button" disabled={pending} onClick={() => setCompose(false)}>Cancel</button></div>
      </form>)}
    {data.announcements.map(row => <article key={row.id} className={card}>
      <h2 className="break-words font-bold">[El1te Boosters] {row.subject}</h2>
      <p>{row.queuedAtUtc ? "Queued" : row.approvedAtUtc ? "Approved" : row.boosterSubmitted ? "Awaiting approval" : row.returnNote ? "Changes requested" : "Draft"} · {row.previewRecipientCount} recipients · {row.seasonYear}</p>
      <p className="whitespace-pre-wrap break-words">{row.body}</p>
      {row.returnNote && <p>Staff note: {row.returnNote}</p>}
      {row.queuedAtUtc ? <p>{row.accepted} accepted by sender · {row.needsReview} need review · {row.skipped} skipped</p> :
        row.seasonYear === data.year && <div className="space-y-2">
          {data.booster && <button className={secondary} disabled={pending} onClick={() => { setEdit(row); setCompose(true); }}>Edit or refresh preview</button>}
          {data.booster && row.approvedAtUtc && <form className="space-y-2" onSubmit={event => { event.preventDefault(); act(row, "send"); }}>
            <label className="flex gap-2"><input type="checkbox" required /> Confirm sending to the approved guardian audience</label>
            <button className={primary} disabled={pending || !data.enabled}>Send approved announcement</button>
          </form>}
          {data.approver && row.boosterSubmitted && <>
            {!row.approvedAtUtc && <button className={primary} disabled={pending} onClick={() => act(row, "approve")}>Approve message and audience</button>}
            <form className="space-y-2" onSubmit={event => { event.preventDefault(); act(row, "return", new FormData(event.currentTarget).get("note")); }}>
              <Field id={`note-${row.id}`} name="note" label="Note to author" maxLength={500} required />
              <button className={secondary} disabled={pending}>Return to author</button>
            </form>
          </>}
        </div>}
    </article>)}
    {!data.announcements.length && <p>No Booster announcements yet.</p>}
  </div>;
}

export function ClubRosterWorkspace({ data, approvers }: {data:ClubRoster; approvers?:ClubApprover[]}) {
  const {pending, notice, run} = useClubAction();
  return <div className="space-y-4">{notice}
    {approvers && <section className={card}><h2 className="font-bold">Booster approvers</h2>
      <p>Enable access only for the designated approvers.</p>
      {approvers.map(a => <button type="button" key={a.id} className={secondary} aria-pressed={a.boosterApprover} disabled={pending}
        onClick={() => void run(async () => { await write("approvers", "PUT", {id:a.id, enabled:!a.boosterApprover}); }, "Approval access updated.")}>
        {a.name}: {a.boosterApprover ? "Enabled" : "Off"}</button>)}
    </section>}
    <section className={card}><h2 className="font-bold">Season roster · {data.year ?? "No season"}</h2>
      <p>Built from registration. New athletes qualify when enrolled or added to GameChanger; returning athletes qualify when enrolled.</p>
      <nav aria-label="View season roster" className="flex flex-wrap gap-3">
        {data.seasons.map(season => <a key={season.year} href={`/admin/club-roster?year=${season.year}`}
          className="underline" aria-current={season.year === data.year ? "page" : undefined}>{season.year}</a>)}
      </nav>
      <p>{data.total} athletes · {data.recipientCount} unique guardian addresses</p>
      <p><a href="/admin/registration" className="underline">Open Registration</a> to update an athlete or their guardian contact.</p>
      {data.total > data.athletes.length && <p>Showing the first {data.athletes.length} athletes.</p>}
      {!data.total && <p>No athletes qualify for this season yet.</p>}
      <ul>{data.athletes.map(athlete => <li key={athlete.id} className="space-y-1 border-t py-3">
        <p className="break-words font-semibold">{athlete.athleteFirstName} {athlete.athleteLastName}</p>
        <p>{athlete.reason} · {athlete.kind === "Returning" ? "Returning check-in" : "New application"} · {athlete.receiptReference}</p>
        <p className="text-sm text-slate-600">Primary: {athlete.primary} · Second guardian: {athlete.secondary}</p>
      </li>)}</ul>
    </section>
  </div>;
}
