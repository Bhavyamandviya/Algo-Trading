"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { dayInfo } from "@/lib/dates";
import { fmt, tone } from "@/lib/format";
import { useClient } from "@/lib/useClient";

const TABS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/", label: "Analyse" },
  { href: "/positions", label: "Positions" },
  { href: "/review", label: "Weekly review" },
  { href: "/prep", label: "Sunday prep" },
];

interface Idx { symbol: string; name: string; price: number | null; changePct: number | null }

export default function Header() {
  const path = usePathname();
  const day = useClient(() => { const d = dayInfo(); return `${d.name} · ${d.msg} (IST)`; });
  const [idx, setIdx] = useState<Idx[]>([]);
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
