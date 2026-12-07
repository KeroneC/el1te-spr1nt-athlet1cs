import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { RegistrationWorkspace, type RegistrationOverview } from "@/components/admin/registration-workspace";
import { requireAdminUser } from "@/lib/admin/auth";
import { getAdminList } from "@/lib/admin/page-data";

export default async function RegistrationAdminPage() {
  const [overview, user] = await Promise.all([
    getAdminList<RegistrationOverview>("/api/admin/registration/seasons"), requireAdminUser()
  ]);
  return <>
    <PageHeader title="Registration" description="Review applications and returning check-ins. Send family decisions separately from the club inbox." />
    {(overview.canUseTools || user.role === "SuperAdmin") && <Link href="/admin/registration/operations"
      className="mb-4 inline-flex min-h-11 items-center border border-slate-300 bg-white px-4 font-semibold text-track-ink">Member email and AAU tools</Link>}
    <RegistrationWorkspace initial={overview} canCloseout={user.role === "SuperAdmin"} />
  </>;
}
