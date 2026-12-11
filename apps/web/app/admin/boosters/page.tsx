import Link from "next/link";
import { ChevronLeft, LogOut } from "lucide-react";
import { BoosterWorkspace, type ClubWorkspace } from "@/components/admin/club-communications";
import { handleAdminPageError } from "@/lib/admin/auth";
import { adminApiFetch } from "@/lib/admin/server-api";

export default async function BoostersPage() {
  const data = await adminApiFetch<ClubWorkspace>("/api/admin/club/announcements").catch(handleAdminPageError);
  return <main className="mx-auto min-h-dvh max-w-3xl space-y-4 px-4 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-8">
    <header className="space-y-3 pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {data.approver ? <Link href="/admin/club-roster" className="staff-back-control" aria-label="Back to club roster">
          <ChevronLeft size={20} aria-hidden="true" />Roster</Link>
          : <span className="staff-kicker">El1te Boosters</span>}
        <form action="/api/admin-session/logout" method="post" className="ml-auto">
          <button className="inline-flex items-center gap-2 bg-white px-3 text-sm font-semibold" type="submit">
            <LogOut size={17} aria-hidden="true" />Sign out</button>
        </form>
      </div>
      <div className="staff-page-heading">
        {data.approver && <p className="staff-kicker">El1te staff</p>}
        <h1>Booster announcements</h1>
      </div>
    </header>
    <BoosterWorkspace data={data} />
  </main>;
}
