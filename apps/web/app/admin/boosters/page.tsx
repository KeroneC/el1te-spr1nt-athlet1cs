import Link from "next/link";
import { BoosterWorkspace, type ClubWorkspace } from "@/components/admin/club-communications";
import { handleAdminPageError } from "@/lib/admin/auth";
import { adminApiFetch } from "@/lib/admin/server-api";

export default async function BoostersPage() {
  const data = await adminApiFetch<ClubWorkspace>("/api/admin/club/announcements").catch(handleAdminPageError);
  return <main className="mx-auto min-h-screen max-w-3xl space-y-5 bg-slate-50 p-4 sm:p-8">
    <header className="space-y-2">
      <div className="flex items-center justify-between gap-4">
        <span className="font-semibold text-track-red">El1te Boosters</span>
        <Link href="/api/admin-session/logout" prefetch={false} className="underline">Sign out</Link>
      </div>
      <h1 className="text-3xl font-bold">Announcements</h1>
      {data.approver && <Link href="/admin/club-roster" className="underline">Club roster</Link>}
    </header>
    <BoosterWorkspace data={data} />
  </main>;
}
