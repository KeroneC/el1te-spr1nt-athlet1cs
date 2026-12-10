import { RegistrationWorkspace, type RegistrationOverview } from "@/components/admin/registration-workspace";
import { requireAdminUser } from "@/lib/admin/auth";
import { getAdminList } from "@/lib/admin/page-data";

export default async function RegistrationAdminPage({ searchParams }: { searchParams: Promise<{ view?: string | string[] }> }) {
  const [overview, user, query] = await Promise.all([
    getAdminList<RegistrationOverview>("/api/admin/registration/seasons"), requireAdminUser(), searchParams
  ]);
  return <><a href="/admin/club-roster" className="mb-3 inline-flex min-h-11 items-center underline">Club roster and announcements</a>
    <RegistrationWorkspace initial={overview} canCloseout={user.role === "SuperAdmin"} startInSettings={query.view === "settings"} /></>;
}
