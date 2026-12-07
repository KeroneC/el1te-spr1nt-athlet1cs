"use client";

import { SlidersHorizontal } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

/** No duplicate fields: desktop and mobile submit the same native GET form. */
export function ListFilters({ active, children }: { active: boolean; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(active);
  return <div className="staff-filter-wrap">
    <button className="staff-filter-toggle" type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
      <SlidersHorizontal size={17} aria-hidden="true" />{active ? "Filters · active" : "Search & filters"}
    </button>
    <form id={id} className="staff-list-filters border border-slate-200 bg-white p-4">{children}</form>
  </div>;
}
