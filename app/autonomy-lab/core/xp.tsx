"use client";

/* XP store shared by every simulation. Saved in the browser (localStorage).
   Each award has a unique key so the same achievement only counts once. */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

const STORAGE_KEY = "atsn-autonomy-lab-xp-v1";

interface XpState {
  total: number;
  earned: Record<string, number>;
}

interface XpApi extends XpState {
  award(key: string, amount: number, label: string): boolean;
  has(key: string): boolean;
  toast: string | null;
  resetAll(): void;
}

const XpContext = createContext<XpApi | null>(null);

export function XpProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<XpState>({ total: 0, earned: {} });
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as XpState;
        if (parsed && typeof parsed.total === "number" && parsed.earned) setState(parsed);
      }
    } catch {
      /* ignore broken storage */
    }
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // Mirror of state for synchronous "already earned?" checks inside award().
  const stateRef = useRef(state);
  stateRef.current = state;

  const award = useCallback((key: string, amount: number, label: string) => {
    const prev = stateRef.current;
    if (prev.earned[key]) return false;
    const next = { total: prev.total + amount, earned: { ...prev.earned, [key]: amount } };
    stateRef.current = next;
    setState(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* storage full or blocked */
    }
    setToast(`+${amount} XP · ${label}`);
    return true;
  }, []);

  const resetAll = useCallback(() => {
    const blank = { total: 0, earned: {} };
    setState(blank);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(blank));
    } catch {
      /* ignore */
    }
  }, []);

  const api = useMemo<XpApi>(
    () => ({ ...state, award, has: (k: string) => !!state.earned[k], toast, resetAll }),
    [state, award, toast, resetAll],
  );

  return <XpContext.Provider value={api}>{children}</XpContext.Provider>;
}

export function useXp() {
  const ctx = useContext(XpContext);
  if (!ctx) throw new Error("useXp must be used inside XpProvider");
  return ctx;
}
