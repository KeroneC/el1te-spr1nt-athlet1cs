import Link from "next/link";
import { getAdminList } from "@/lib/admin/page-data";
import { PageHeader } from "@/components/admin/page-header";
import { RegistrationStaffTools, type RegistrationStaffAccess } from "@/components/admin/registration-staff-tools";

export default async function RegistrationOperationsPage() {
  const access = await getAdminList<RegistrationStaffAccess>("/api/admin/registration/tools");
  return <>
    <Link className="inline-flex min-h-11 items-center underline" href="/admin/registration">Back to registration</Link>
    <PageHeader title="Member email and AAU tools" description="Private tools for the current season’s registration team." />
    <RegistrationStaffTools initial={access} />
  </>;
}
