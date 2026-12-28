import "server-only";
import type { z } from "zod";
import { claudeKeyLooksValid, claudeResearch, type Source } from "./claude";
import { COMPAT, COMPAT_IDS, compatResearch, type CompatId } from "./openrouter";

export type { Source };
export type Provider = "claude" | CompatId;

/**
 * Which AI answers research questions. AI_PROVIDER in .env wins (claude, openrouter, gemini,
 * groq, deepseek, cerebras, mistral); otherwise Claude when a valid Anthropic key is set, else
 * the first provider whose key is in .env.
 */
export function provider(): Provider {
  const p = (process.env.AI_PROVIDER ?? "").toLowerCase();
  if (p === "claude" || (COMPAT_IDS as string[]).includes(p)) return p as Provider;
  if (claudeKeyLooksValid()) return "claude";
  return COMPAT_IDS.find((id) => process.env[COMPAT[id].keyEnv]) ?? "claude";
}

/** Claude searches the web itself; the other providers only see the data we put in the prompt. */
export const canSearchWeb = () => provider() === "claude";

export async function research<S extends z.ZodType>(schema: S, prompt: string, opts: { maxSearches?: number } = {}): Promise<{ data: z.infer<S>; sources: Source[]; by: string }> {
  const p = provider();
  if (p !== "claude") {
    // Free tiers are often busy, so if the first provider fails, try the others that have a key.
    const order = [p, ...COMPAT_IDS.filter((id) => id !== p && process.env[COMPAT[id].keyEnv])];
    let first: unknown;
    for (const id of order) {
      try {
        const r = await compatResearch(id, schema, prompt);
        return { data: r.data, sources: [], by: `${COMPAT[id].name} · ${r.model} · no web search` };
      } catch (e) {
        first ??= e;
        console.warn(`[paper-desk] ${COMPAT[id].name} failed:`, e instanceof Error ? e.message : e);
      }
    }
    throw first;
  }
  const r = await claudeResearch(schema, prompt, opts);
  return { ...r, by: `Claude · ${process.env.CLAUDE_MODEL || "claude-opus-5-5"} · web search` };
}
