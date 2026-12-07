"use client";

import { createContext, useContext, useEffect } from "react";
import type { Dispatch, SetStateAction } from "react";

export type AdminBackAction = { label: string; onBack: () => void; disabled?: boolean };
export const AdminBackContext = createContext<Dispatch<SetStateAction<AdminBackAction | null>> | null>(null);

export function useAdminBackAction(action: AdminBackAction | null) {
  const setAction = useContext(AdminBackContext);
  useEffect(() => {
    if (!setAction || !action) return;
    setAction(action);
    return () => setAction(current => current === action ? null : current);
  }, [action, setAction]);
  return Boolean(setAction);
}
