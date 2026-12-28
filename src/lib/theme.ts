"use client";
import { useLayoutEffect, useSyncExternalStore } from "react";
import { THEME_KEY } from "./themeScript";

export type Theme = "light" | "dark";

const root = () => document.documentElement;
const parse = (v: string | null): Theme => (v === "dark" ? "dark" : "light");
const current = () => parse(root().getAttribute("data-theme"));
const listeners = new Set<() => void>();

function apply(theme: Theme) {
  root().setAttribute("data-theme", theme);
  listeners.forEach((l) => l());
}

export function setTheme(theme: Theme) {
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage blocked: the choice lasts until reload */ }
  apply(theme);
}

function subscribe(listener: () => void) {
  // Keep other open tabs in step. A null key means storage was cleared.
  const onStorage = (e: StorageEvent) => { if (e.key === THEME_KEY || e.key === null) apply(parse(e.newValue)); };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(listener); window.removeEventListener("storage", onStorage); };
}

/** The theme on <html>, which the inline script in the layout sets before first paint. Null until hydrated. */
export function useTheme(): Theme | null {
  // React's development remount resets <html> to its JSX attributes, so put the saved theme back. No-op in production.
  useLayoutEffect(() => {
    try { root().setAttribute("data-theme", parse(localStorage.getItem(THEME_KEY))); } catch { /* storage blocked */ }
  }, []);
  return useSyncExternalStore(subscribe, current, () => null);
}
