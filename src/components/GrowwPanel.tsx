"use client";
import { useEffect, useState } from "react";
import { Spinner, api } from "@/components/ui";

interface Status { connected: boolean; source: string | null; message: string }

const SOURCE: Record<string, string> = {
  pasted: "access token pasted here",
  "env-token": "GROWW_ACCESS_TOKEN in .env",
  "api-key": "API key and secret in .env",
  totp: "TOTP in .env",
};

export default function GrowwPanel() {
  const [st, setSt] = useState<Status | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    api<Status>("/api/groww").then(setSt).catch((e) => setErr((e as Error).message));
  }, []);

  async function connect() {
    setBusy(true);
    setErr("");
    try {
      setSt(await api<Status>("/api/groww", { method: "PUT", json: { token } }));
      setToken("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    try { setSt(await api<Status>("/api/groww", { method: "DELETE" })); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <section className="panel">
      <h2>Groww live data {st && <span className={`pill ${st.connected ? "p-bull" : "p-neutral"}`}>{st.connected ? "Connected" : "Not connected"}</span>}</h2>
      <p style={{ margin: "0 0 10px" }}>
        {!st ? <><Spinner />Checking connection…</> : st.connected ? `Connected using ${SOURCE[st.source ?? ""] ?? st.source}. ${st.message}` : st.message}
      </p>
      <div className="row">
        <input
          id="growwToken" type="password" autoComplete="off" placeholder="Paste today's Groww access token"
          style={{ flex: "1 1 280px", minWidth: 0 }} value={token} onChange={(e) => setToken(e.target.value)} aria-label="Groww access token"
        />
        <button className="primary" type="button" onClick={connect} disabled={busy || !token.trim()}>{busy ? "Checking…" : "Connect"}</button>
        {st?.source === "pasted" && <button type="button" onClick={disconnect} disabled={busy}>Disconnect</button>}
      </div>
      {err && <p className="err" style={{ margin: "8px 0 0" }}>{err}</p>}
      <p className="note">
        Read-only: the app uses Groww only for live prices, the order book and 5-minute candles. It has no code that places orders.
        Get a token from groww.in → Profile → Trading APIs → Generate access token. It expires every day at 6:00 AM, so paste a new one each morning,
        or put an API key and secret in .env to refresh it automatically (you still approve the key daily on Groww).
        The token is saved in data/groww.json on this computer only.
      </p>
    </section>
  );
}
