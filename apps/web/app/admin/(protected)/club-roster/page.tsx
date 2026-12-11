import { MailCheck } from "lucide-react";
import { ClubRosterWorkspace, type ClubRoster } from "@/components/admin/club-communications";
import { PageHeader } from "@/components/admin/page-header";
import { RegistrationNavigation } from "@/components/admin/registration-navigation";
import styles from "@/components/admin/registration-workspace.module.css";
import { handleAdminPageError, requireAdminUser } from "@/lib/admin/auth";
import { adminApiFetch } from "@/lib/admin/server-api";

export default async function ClubRosterPage({ searchParams }: {searchParams: Promise<{ year?: string }>}) {
  await requireAdminUser();
  const {year} = await searchParams;
  const data = await adminApiFetch<ClubRoster>("/api/admin/club/roster" + (year && /^\d{4}$/.test(year) ? "?year=" + year : "")).catch(handleAdminPageError);
  return <section className={`registration-workspace ${styles.workspace}`}>
    <PageHeader title="Club roster" description="Review season membership and guardian email coverage."
      action={{ href: "/admin/boosters", label: "Booster send history", icon: MailCheck }} />
    <RegistrationNavigation active="tools" />
    <ClubRosterWorkspace key={data.year} data={data} />
  </section>;
}
