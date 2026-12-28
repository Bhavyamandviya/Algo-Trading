"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/ui";
import { niceDate } from "@/lib/dates";
import type { Lesson } from "@/lib/types";

const SOURCE: Record<Lesson["source"], string> = { record: "From your results", review: "Weekly review rule", you: "Your rule", book: "From the trading books (built in)" };

/** What the app has learned, and is applying to every new analysis and Sunday prep. */
export default function LessonsPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const [data, setData] = useState<{ record: Lesson[]; stored: Lesson[] } | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(() => api<{ record: Lesson[]; stored: Lesson[] }>("/api/lessons").then(setData).catch((e) => setErr((e as Error).message)), []);
  useEffect(() => { load(); }, [load, refreshKey]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    try { await api("/api/lessons", { method: "POST", json: { text } }); setText(""); load(); } catch (x) { setErr((x as Error).message); }
  }
  const patch = (id: string, change: { active?: boolean; remove?: boolean }) =>
    api("/api/lessons", { method: "PATCH", json: { id, ...change } }).then(load).catch((x) => setErr((x as Error).message));

  const rows = data ? [...data.record, ...data.stored] : [];
  const on = rows.filter((l) => l.active).length;

  return (
    <section className="panel">
      <h2>What the app has learned <span className="meta">{data ? `· ${on} lesson${on === 1 ? "" : "s"} applied to every new analysis and prep` : ""}</span></h2>
      {rows.length ? (
        <div className="tblwrap"><table><tbody>
          {rows.map((l) => (
            <tr key={l.id} style={{ opacity: l.active ? 1 : "var(--fade, 0.5)" }}>
              <td>{l.text}<div className="note">{SOURCE[l.source]}{l.week ? `, week of ${niceDate(l.week)}` : ""}{l.createdOn && l.source === "you" ? `, added ${niceDate(l.createdOn)}` : ""}</div></td>
              <td style={{ whiteSpace: "nowrap", width: "1%" }}>
                {l.source === "record" ? <span className="meta">Updates itself</span> : l.source === "book" ? <span className="meta">Built in</span> : (
                  <>
                    <button type="button" className="mini" onClick={() => patch(l.id, { active: !l.active })}>{l.active ? "Turn off" : "Turn on"}</button>{" "}
                    <button type="button" className="mini" onClick={() => patch(l.id, { remove: true })}>Delete</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody></table></div>
      ) : <p className="empty">Nothing learned yet. Lessons appear as trades close and after each weekly review.</p>}
      <form className="row" style={{ marginTop: 10 }} onSubmit={add}>
        <input id="newLesson" type="text" placeholder="Add your own rule, e.g. No new longs when Nifty is below its 20-day average" value={text} onChange={(e) => setText(e.target.value)} style={{ flex: "1 1 320px", minWidth: 0 }} aria-label="New rule" />
        <button type="submit" disabled={!text.trim()}>Add rule</button>
      </form>
      {err && <p className="err" style={{ margin: "8px 0 0" }}>{err}</p>}
      <p className="note">
        &quot;From your results&quot; lessons are worked out from your closed trades and unfilled orders and change as your record grows.
        Each weekly review replaces the previous review&apos;s rules. The AI checks every new setup against all active lessons and flags any it breaks.
      </p>
    </section>
  );
}
