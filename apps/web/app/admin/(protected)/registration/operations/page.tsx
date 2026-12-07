import Link from "next/link";
import { getAdminList } from "@/lib/admin/page-data";
import { ChevronLeft } from "lucide-react";
import { RegistrationStaffTools, type RegistrationStaffAccess } from "@/components/admin/registration-staff-tools";
import styles from "@/components/admin/registration-workspace.module.css";

export default async function RegistrationOperationsPage() {
  const access = await getAdminList<RegistrationStaffAccess>("/api/admin/registration/tools");
  return <div className={`registration-workspace ${styles.workspace}`}>
    <Link className={styles.back} href="/admin/registration"><ChevronLeft size={19} aria-hidden="true" />Back to registration</Link>
    <header><p className={styles.eyebrow}>El1te staff</p><h1>Member tools</h1></header>
    <RegistrationStaffTools initial={access} />
  </div>;
}
