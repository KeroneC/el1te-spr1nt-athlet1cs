import Link from "next/link";
import { ClubRosterWorkspace, type ClubApprover, type ClubRoster } from "@/components/admin/club-communications";
import { handleAdminPageError, requireAdminUser } from "@/lib/admin/auth";
import { adminApiFetch } from "@/lib/admin/server-api";

export default async function ClubRosterPage({ searchParams }: {searchParams: Promise<{ year?: string }>}) {
  const user = await requireAdminUser();
  const {year} = await searchParams;
  const [data, approvers] = await Promise.all([
    adminApiFetch<ClubRoster>("/api/admin/club/roster" + (year && /^\d{4}$/.test(year) ? "?year=" + year : "")),
    user.role === "SuperAdmin" ? adminApiFetch<ClubApprover[]>("/api/admin/club/approvers") : undefined
  ]).catch(handleAdminPageError);
  return <section className="space-y-4">
    <h1 className="text-3xl font-bold">Club roster</h1>
    <Link href="/admin/boosters" className="underline">Booster announcements</Link>
    <ClubRosterWorkspace key={data.year} data={data} approvers={approvers} />
  </section>;
}
