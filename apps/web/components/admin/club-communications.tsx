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
  contacts: {id:string; athleteKey:string; athleteName:string; contactName:string; email:string; active:boolean; suppressed:boolean}[] };
export type ClubApprover = {id:string; name:string; boosterApprover:boolean};
type ImportPreview = { preview:string; additions:number; matches:number; issues:{row:number; message:string}[] };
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
  const [year, setYear] = useState(data.year ?? 0);
  const [rows, setRows] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const {pending, notice, run} = useClubAction();
  function importData(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const confirmed = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "confirm";
    void run(async () => {
      const contacts = rows.split(/\r?\n/).filter(line => line.trim()).map(line => {
        const fields = line.split("\t");
        if (fields.length !== 5) throw new Error("Each line needs five tab-separated columns; leave unused columns blank.");
        const [athleteKey, athleteName, contactName, email, registrationReference] = fields;
        return {athleteKey, athleteName, contactName, email, registrationReference};
      });
      if (confirmed) {
        await write("import-confirm", "POST", {year, contacts, confirmed:true, preview:preview?.preview});
        setRows(""); setPreview(null);
      } else setPreview(await write<ImportPreview>("import-preview", "POST", {year, contacts}));
    }, confirmed ? "Roster saved. No invitations or emails were sent." : undefined);
  }
  return <div className="space-y-4">{notice}
    {approvers && <section className={card}><h2 className="font-bold">Booster approvers</h2>
      <p>Enable access only for the designated approvers.</p>
      {approvers.map(a => <button type="button" key={a.id} className={secondary} aria-pressed={a.boosterApprover} disabled={pending}
        onClick={() => void run(async () => { await write("approvers", "PUT", {id:a.id, enabled:!a.boosterApprover}); }, "Approval access updated.")}>
        {a.name}: {a.boosterApprover ? "Enabled" : "Off"}</button>)}
    </section>}
    <form className={card} onSubmit={importData}>
      <h2 className="font-bold">Import the verified season roster</h2>
      <label className="block">Season <select value={year} onChange={event => { setYear(Number(event.target.value)); setPreview(null); }}>
        {data.seasons.map(season => <option key={season.year} value={season.year}>{season.title}</option>)}</select></label>
      <p>Paste rows without a header: athlete key, athlete name, contact name, email, registration receipt (optional). Separate columns with tabs.
        Use the same verified athlete key for each guardian. Leave athlete key, name and receipt blank on confirmed staff rows.</p>
      <TextArea name="rosterRows" label="Verified roster rows" value={rows} maxLength={100_000}
        onChange={event => { setRows(event.target.value); setPreview(null); }} required />
      <label className="flex gap-2"><input type="checkbox" required /> I verified that these are confirmed staff or guardians of confirmed athletes.</label>
      <div className="flex flex-wrap gap-2"><button className={secondary} value="preview" disabled={pending || !year}>Preview import</button>
        {preview && !preview.issues.length && <button className={primary} value="confirm" disabled={pending}>Import verified rows</button>}</div>
      {preview && <div aria-live="polite"><p>{preview.additions} new relationships · {preview.matches} existing matches</p>
        <ul>{preview.issues.map(issue => <li key={issue.row}>Row {issue.row}: {issue.message}</li>)}</ul></div>}
    </form>
    <section className={card}><h2 className="font-bold">Current roster · {data.year ?? "No season"}</h2>
      <nav aria-label="View season roster" className="flex flex-wrap gap-3">
        {data.seasons.map(season => <a key={season.year} href={`/admin/club-roster?year=${season.year}`}
          className="underline" aria-current={season.year === data.year ? "page" : undefined}>{season.year}</a>)}
      </nav>
      {data.contacts.map(contact => <div key={contact.id} className="flex flex-wrap items-center gap-2 border-t py-2">
        <span className="min-w-0 flex-1 break-words">{contact.contactName} · {contact.email} · {contact.athleteName || "Staff directory"}</span>
        <button type="button" className={secondary} disabled={pending}
          onClick={() => void run(async () => { await write("roster-contact", "PUT", {...contact, active:!contact.active}); }, "Roster eligibility updated.")}>
          {contact.active ? "Deactivate" : "Reactivate"}</button>
        {contact.athleteKey && <button type="button" className={secondary} disabled={pending}
          onClick={() => void run(async () => { await write("roster-contact", "PUT", {...contact, suppressed:!contact.suppressed}); }, "Email suppression updated.")}>
          {contact.suppressed ? "Remove suppression" : "Suppress email"}</button>}
      </div>)}
    </section>
  </div>;
}
