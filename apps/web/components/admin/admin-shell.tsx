"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Award, Bell, CalendarDays, ChevronLeft, ChevronRight, CircleHelp, FileImage, FileText, GalleryHorizontal, Handshake, Inbox, LayoutDashboard, LogOut, Menu, Settings, ShieldCheck, ShoppingBag, Trophy, Users, X } from "lucide-react";
import type { CurrentUser } from "@/lib/admin/types";
import { AdminBackContext, type AdminBackAction } from "./admin-back-action";
import { Boxes, ClipboardList, FolderTree, Package, Activity } from "lucide-react";

const workspaceIcons = { Overview: LayoutDashboard, Orders: ClipboardList, Catalog: Package, Stock: Boxes,
  Categories: FolderTree, Library: FileImage, Albums: GalleryHorizontal, People: Users, Activity };

const active = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/admin/announcements", label: "Announcements", icon: Bell, exact: false },
  { href: "/admin/events", label: "Events", icon: CalendarDays, exact: false },
  { href: "/admin/registration", label: "Registration", icon: FileText, exact: false },
  { href: "/admin/media", label: "Media", icon: FileImage, exact: false },
  { href: "/admin/gallery", label: "Gallery", icon: GalleryHorizontal, exact: false },
  { href: "/admin/coaches", label: "Coaches", icon: Users, exact: false },
  { href: "/admin/hall-of-fame", label: "Hall of Fame", icon: Trophy, exact: false },
  { href: "/admin/all-americans", label: "All-Americans", icon: Award, exact: false },
  { href: "/admin/sponsors", label: "Sponsors", icon: Handshake, exact: false },
  { href: "/admin/store", label: "Merchandise", icon: ShoppingBag, exact: false },
  { href: "/admin/faqs", label: "FAQs", icon: CircleHelp, exact: false },
  { href: "/admin/content", label: "Content", icon: FileText, exact: false },
  { href: "/admin/site-settings", label: "Site Settings", icon: Settings, exact: false },
  { href: "/admin/contact-submissions", label: "Contact Submissions", icon: Inbox, exact: false }
];

export function AdminShell({ user, children }: { user: CurrentUser; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const lastList = useRef<{ from: string; to: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [backAction, setBackAction] = useState<AdminBackAction | null>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) closeButton.current?.focus();
  }, [open]);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 640px)");
    const handleBreakpoint = () => { if (desktop.matches) setOpen(false); };
    desktop.addEventListener("change", handleBreakpoint);
    return () => desktop.removeEventListener("change", handleBreakpoint);
  }, []);
  function closeNavigation() {
    setOpen(false);
    window.requestAnimationFrame(() => openButton.current?.focus());
  }
  const navigation = user.role === "SuperAdmin" ? [...active, { href: "/admin/users", label: "Access control", icon: ShieldCheck, exact: false }] : active;
  const currentPath = pathname === "/admin/club-roster" ? "/admin/registration/operations" : pathname;
  const section = navigation.find(item => item.exact ? currentPath === item.href : currentPath === item.href || currentPath.startsWith(item.href + "/"))?.label ?? "Dashboard";
  const storeTabs = [
    ["Overview", "/admin/store"], ["Orders", "/admin/store/orders"], ["Catalog", "/admin/store/products"],
    ["Stock", "/admin/store/inventory"], ["Categories", "/admin/store/categories"]
  ] as const;
  const mediaTabs = [["Library", "/admin/media"], ["Albums", "/admin/gallery"]] as const;
  const accessTabs = [["People", "/admin/users"], ["Activity", "/admin/users/activity"]] as const;
  const tabs = section === "Merchandise" ? storeTabs : ["Media","Gallery"].includes(section) ? mediaTabs : section === "Access control" ? accessTabs : null;
  const closest = (links: readonly (readonly [string, string])[]) => [...links].sort((a,b) => b[1].length - a[1].length);
  const selectedTab = tabs && closest(tabs).find(([,href]) => pathname === href || pathname.startsWith(href + "/"));
  const parent = closest([...navigation.filter(item => !item.exact).map(item => [item.label, item.href] as const), ...storeTabs])
    .find(([,href]) => pathname.startsWith(href + "/"));
  const backLink = pathname === "/admin" ? null : pathname === "/admin/club-roster"
    ? { href: "/admin/registration/operations", label: "Back to member tools" }
    : { href: parent?.[1] ?? "/admin", label: parent ? `Back to ${parent[0].toLowerCase()}` : "Back to dashboard" };
  const contextualBack = pathname === "/admin/registration" ? backAction : null;
  return <div className="el1te-staff-shell min-h-screen bg-slate-100 lg:grid lg:grid-cols-[248px_1fr]" onKeyDown={event => {
    if (open && event.key === "Escape") { event.preventDefault(); closeNavigation(); }
  }}>
    {open && <div aria-hidden="true" className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={closeNavigation} />}
    <aside id="admin-navigation-panel" className={`fixed inset-y-0 left-0 z-40 flex w-[min(84vw,280px)] flex-col bg-track-ink text-white transition-transform motion-reduce:transition-none lg:sticky lg:top-0 lg:h-screen lg:w-auto ${open ? "visible translate-x-0" : "invisible -translate-x-full lg:visible lg:translate-x-0"}`}>
      <div className="staff-brand"><Link href="/admin" aria-label="El1te Admin dashboard" onClick={() => { if (open) closeNavigation(); }}><span aria-hidden="true">E<span>1</span></span><b>El1te Admin</b></Link><button ref={closeButton} type="button" onClick={closeNavigation} className="flex min-h-11 min-w-11 items-center justify-center lg:hidden" aria-label="Close navigation"><X size={20} aria-hidden="true" /></button></div>
      <nav className="flex-1 overflow-y-auto px-3 py-5" aria-label="Admin navigation">
        <p className="px-3 text-xs font-bold uppercase text-slate-400">Workspace</p>
        <ul className="mt-2 space-y-1">{navigation.map((item) => { const selected = item.exact ? currentPath === item.href : currentPath === item.href || currentPath.startsWith(item.href + "/"); const Icon = item.icon; return <li key={item.href}><Link href={item.href} aria-label={item.label} title={item.label} onClick={() => { if (open) closeNavigation(); }} aria-current={selected ? "page" : undefined} className="staff-nav-link"><Icon size={19} aria-hidden="true" /><span>{item.label}</span>{selected && <ChevronRight size={16} className="ml-auto" />}</Link></li>; })}</ul>
      </nav>
    </aside>
    <div className="min-w-0" inert={open}>
      <header className="sticky top-0 z-20 flex h-16 items-center gap-1 border-b border-slate-200 bg-white px-2 sm:gap-3 sm:px-6">
        {contextualBack ? <button type="button" className="staff-back-control" aria-label={contextualBack.label} title={contextualBack.label}
          disabled={contextualBack.disabled} onClick={contextualBack.onBack}><ChevronLeft size={23} aria-hidden="true" /><span>Back</span></button>
          : backLink && <Link className="staff-back-control" href={backLink.href} aria-label={backLink.label} title={backLink.label}
            onNavigate={event => { const last = lastList.current; if (last?.to === pathname && last.from === backLink.href) { event.preventDefault(); lastList.current = null; router.back(); } }}>
            <ChevronLeft size={23} aria-hidden="true" /><span>Back</span></Link>}
        <button ref={openButton} type="button" onClick={() => setOpen(true)} className="flex min-h-11 min-w-11 items-center justify-center text-track-ink lg:hidden"
          aria-label="Open navigation" aria-expanded={open} aria-controls="admin-navigation-panel"><Menu size={21} aria-hidden="true" /></button>
        <div className="hidden text-sm font-semibold capitalize text-slate-500 sm:block">Admin / {section}</div>
        <div className="ml-auto flex min-w-0 items-center gap-2 sm:gap-4"><div className="min-w-0 text-right"><p className="truncate text-sm font-bold text-track-ink">
          {user.displayName}</p><p className="text-xs text-slate-500">{user.role}</p></div>
          <form action="/api/admin-session/logout" method="post"><button type="submit"
            className="inline-flex h-11 w-11 items-center justify-center border border-slate-300 text-slate-600 hover:border-track-red hover:text-track-red"
            aria-label="Log out" title="Log out"><LogOut size={18} aria-hidden="true" /></button></form>
        </div>
      </header>
      <main className="staff-main mx-auto w-full max-w-[1440px] p-4 sm:p-6 lg:p-8" onClickCapture={event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
        if (link?.origin === window.location.origin && link.pathname !== pathname && !link.target) lastList.current = { from: pathname, to: link.pathname };
      }}><AdminBackContext.Provider value={setBackAction}>
        {tabs && <nav className="staff-section-nav" aria-label={section + " workspace"}>{tabs.map(([label,href]) => {
          const Icon = workspaceIcons[label];
          return <Link href={href} key={href} aria-current={selectedTab?.[1] === href ? "page" : undefined}>
            <Icon size={18} aria-hidden="true" />{label}</Link>;
        })}</nav>}
        {children}
      </AdminBackContext.Provider></main>
    </div>
  </div>;
}
