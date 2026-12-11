import Link from "next/link";
import { ChevronLeft, LogOut } from "lucide-react";
import { BoosterRosterWorkspace, BoosterWorkspace, type BoosterRoster, type ClubWorkspace } from "@/components/admin/club-communications";
import { handleAdminPageError } from "@/lib/admin/auth";
import { adminApiFetch } from "@/lib/admin/server-api";

export default async function BoostersPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const data = await adminApiFetch<ClubWorkspace>("/api/admin/club/announcements").catch(handleAdminPageError);
  const showRoster = data.booster && (await searchParams).view === "roster";
  const roster = showRoster ? await adminApiFetch<BoosterRoster>("/api/admin/club/booster-roster").catch(handleAdminPageError) : null;
  return <main className="mx-auto min-h-dvh max-w-3xl space-y-4 px-4 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8">
    <header className="space-y-3 pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!data.booster ? <Link href="/admin/club-roster" className="staff-back-control" aria-label="Back to club roster">
          <ChevronLeft size={20} aria-hidden="true" />Roster</Link>
          : <span className="staff-kicker">El1te Boosters</span>}
        <form action="/api/admin-session/logout" method="post" className="ml-auto">
          <button className="inline-flex items-center gap-2 bg-white px-3 text-sm font-semibold" type="submit">
            <LogOut size={17} aria-hidden="true" />Sign out</button>
        </form>
      </div>
      <div className="staff-page-heading">
        {!data.booster && <p className="staff-kicker">El1te staff</p>}
        <h1>{data.booster ? showRoster ? "Club roster" : "Email families" : "Booster send history"}</h1>
      </div>
    </header>
    {data.booster && <nav aria-label="Booster workspace" className="flex gap-2 rounded-xl bg-slate-100 p-1">
      <Link prefetch={false} href="/admin/boosters?view=roster" aria-current={showRoster ? "page" : undefined}
        className="inline-flex flex-1 items-center justify-center px-3 font-semibold aria-[current=page]:bg-white aria-[current=page]:text-red-800">Roster</Link>
      <Link prefetch={false} href="/admin/boosters" aria-current={!showRoster ? "page" : undefined}
        className="inline-flex flex-1 items-center justify-center px-3 font-semibold aria-[current=page]:bg-white aria-[current=page]:text-red-800">Email families</Link>
    </nav>}
    {roster ? <BoosterRosterWorkspace data={roster} /> : <BoosterWorkspace data={data} />}
  </main>;
}
