import Link from "next/link";
import type { LucideIcon } from "lucide-react";

export function PageHeader({ title, description, action }: { title: string; description?: string; action?: { href: string; label: string; icon: LucideIcon } }) {
  return <header className="staff-page-heading flex flex-col justify-between gap-3">
    <div><p className="staff-kicker">El1te staff</p><h1>{title}</h1>
      {description && <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">{description}</p>}
    </div>
    {action && <Link href={action.href} className="inline-flex min-h-11 items-center justify-center gap-2 bg-track-red px-4 text-sm font-bold text-white">
      <action.icon size={18} aria-hidden="true" />{action.label}</Link>}
  </header>;
}
