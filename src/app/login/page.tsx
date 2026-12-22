"use client";
import { useState } from "react";

export default function Login() {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const r = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw }) });
    if (r.ok) {
      const next = new URLSearchParams(location.search).get("next") ?? "/";
      location.href = next.startsWith("/") && !next.startsWith("//") ? next : "/";
    } else {
      setErr((await r.json().catch(() => null))?.error ?? "Couldn't sign in.");
      setBusy(false);
    }
  }

  return (
    <section className="panel" style={{ maxWidth: 380, margin: "40px auto" }}>
      <h2>Sign in</h2>
      <form onSubmit={submit} style={{ display: "grid", gap: 10 }}>
        <label htmlFor="pw" className="meta">Password</label>
        <input id="pw" type="password" autoComplete="current-password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} />
        <button className="primary" type="submit" disabled={busy || !pw}>{busy ? "Checking…" : "Sign in"}</button>
        {err && <p className="err" style={{ margin: 0 }}>{err}</p>}
      </form>
    </section>
  );
}
