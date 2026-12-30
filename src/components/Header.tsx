"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { dayInfo } from "@/lib/dates";
import { fmt, tone } from "@/lib/format";
import { setTheme, useTheme } from "@/lib/theme";
import { useClient } from "@/lib/useClient";

const TABS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/", label: "Analyse" },
  { href: "/research", label: "Research" },
  { href: "/positions", label: "Positions" },
  { href: "/fno", label: "F&O" },
  { href: "/watchlists", label: "Watchlists & alerts" },
  { href: "/backtest", label: "Backtest" },
  { href: "/review", label: "Weekly review" },
  { href: "/prep", label: "Sunday prep" },
];

interface Idx { symbol: string; name: string; price: number | null; changePct: number | null }

/** Both icons are always rendered and CSS shows the right one, so the icon is correct before hydration too. */
function ThemeToggle() {
  const dark = useTheme() === "dark";
  return (
    <button type="button" className="theme" role="switch" aria-checked={dark} aria-label="Dark mode" title="Dark mode" onClick={() => setTheme(dark ? "light" : "dark")}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path className="moon" d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" />
        <path className="sun" d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
    </button>
  );
}

export default function Header() {
  const path = usePathname();
  const day = useClient(() => { const d = dayInfo(); return `${d.name} · ${d.msg} (IST)`; });
  const [idx, setIdx] = useState<Idx[]>([]);
  const [unseen, setUnseen] = useState(0);
  const [live, setLive] = useState<boolean | null>(null);

  useEffect(() => {
    fetch("/api/groww").then((r) => r.json()).then((s) => setLive(!!s.connected)).catch(() => setLive(false));
  }, [path]);

  useEffect(() => {
    const load = () => fetch("/api/indices").then((r) => (r.ok ? r.json() : [])).then(setIdx).catch(() => {});
    load();
    const t = setInterval(load, 60e3);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const load = () => fetch("/api/alerts").then((r) => (r.ok ? r.json() : null)).then((r) => { if (r) setUnseen(r.unseen); }).catch(() => {});
    load();
    const t = setInterval(load, 60e3);
    window.addEventListener("pd-alerts", load);
    return () => { clearInterval(t); window.removeEventListener("pd-alerts", load); };
  }, [path]);

  return (
    <header className="top">
      <div className="wrap">
        <span className="brand">Paper Desk</span>
        <span className="day">{day}</span>
        {live !== null && (
          <Link href="/positions" className={`pill ${live ? "p-bull" : "p-neutral"}`} style={{ textDecoration: "none" }} title={live ? "Live NSE data from Groww" : "Connect Groww on the Positions page for live data"}>
            {live ? "Live: Groww" : "Delayed: Yahoo"}
          </Link>
        )}
        {unseen > 0 && <Link href="/watchlists" className="pill p-caution" style={{ textDecoration: "none" }}>{unseen} new alert{unseen === 1 ? "" : "s"}</Link>}
        <ThemeToggle />
        <div className="indices" aria-label="Market indices">
          {idx.map((i) => (
            <span key={i.symbol}>
              <b>{i.name}</b>{fmt(i.price)} <span className={tone(i.changePct)}>{i.changePct != null ? `${i.changePct >= 0 ? "+" : ""}${fmt(i.changePct)}%` : ""}</span>
            </span>
          ))}
        </div>
        <nav className="tabs" aria-label="Sections">
          {TABS.map((t) => (
            <Link key={t.href} href={t.href} aria-current={path === t.href ? "page" : undefined}>{t.label}</Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
