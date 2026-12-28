import "server-only";
import type { z } from "zod";

/**
 * OpenAI-compatible chat providers, several with free tiers: OpenRouter, Google Gemini, Groq,
 * DeepSeek, Cerebras and Mistral. They get no web search here, so callers pass in the free data
 * the app already collects (Yahoo prices and fundamentals, BSE results and corporate actions,
 * Google News / ET / Moneycontrol headlines).
 *
 * Pick one with AI_PROVIDER and its key in .env; AI_MODEL overrides the model.
 */
export const COMPAT = {
  openrouter: { name: "OpenRouter", base: "https://openrouter.ai/api/v1", keyEnv: "OPENROUTER_API_KEY", models: ["z-ai/glm-5.3:free", "google/gemma-4-31b-it:free", "google/gemma-4-26b-a4b-it:free"] },
  gemini: { name: "Google Gemini", base: "https://generativelanguage.googleapis.com/v1beta/openai", keyEnv: "GEMINI_API_KEY", models: ["gemini-3.5-flash", "gemini-flash-lite-latest", "gemini-3.1-flash-lite"] },
  groq: { name: "Groq", base: "https://api.groq.com/openai/v1", keyEnv: "GROQ_API_KEY", models: [] as string[] },
  deepseek: { name: "DeepSeek", base: "https://api.deepseek.com/v1", keyEnv: "DEEPSEEK_API_KEY", models: ["deepseek-chat"] },
  cerebras: { name: "Cerebras", base: "https://api.cerebras.ai/v1", keyEnv: "CEREBRAS_API_KEY", models: [] as string[] },
  mistral: { name: "Mistral", base: "https://api.mistral.ai/v1", keyEnv: "MISTRAL_API_KEY", models: [] as string[] },
} as const;
export type CompatId = keyof typeof COMPAT;
export const COMPAT_IDS = Object.keys(COMPAT) as CompatId[];

export class CompatError extends Error {}

/** When no model is configured, pick the most capable-looking chat model the account can use. */
const PREFER = [/gemini-[\d.]+-pro/, /gemini-[\d.]+-flash(?!-lite)/, /deepseek-(chat|v)/, /gpt-oss-120b/, /qwen.*(235|480|72)b/, /llama.*(405|70)b/, /mistral-(large|medium)/, /mistral-small/, /qwen/, /llama/];
const modelCache = new Map<CompatId, string[]>();

async function modelsFor(id: CompatId, key: string): Promise<string[]> {
  const own = (process.env.AI_MODEL ?? process.env.OPENROUTER_MODEL ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (own.length) return own;
  if (COMPAT[id].models.length) return [...COMPAT[id].models];
  if (modelCache.has(id)) return modelCache.get(id)!;
  const r = await fetch(`${COMPAT[id].base}/models`, { headers: { Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new CompatError(`${COMPAT[id].name} rejected the key while listing models (HTTP ${r.status}). Check ${COMPAT[id].keyEnv} in .env, or set AI_MODEL.`);
  const ids = (((await r.json()) as { data?: { id: string }[] }).data ?? []).map((m) => m.id.replace(/^models\//, ""))
    .filter((m) => !/embed|whisper|tts|audio|image|vision-only|guard|moderation|ocr/i.test(m));
  const pick = PREFER.map((re) => ids.find((m) => re.test(m))).find(Boolean) ?? ids[0];
  if (!pick) throw new CompatError(`${COMPAT[id].name} lists no chat models for this key. Set AI_MODEL in .env.`);
  modelCache.set(id, [pick]);
  return [pick];
}

export async function compatModel(id: CompatId) {
  const key = process.env[COMPAT[id].keyEnv];
  return key ? (await modelsFor(id, key).catch(() => ["(model unknown)"]))[0] : "(no key)";
}

const SYSTEM = `You are a research assistant for a learner who paper-trades the Indian stock market (NSE/BSE) to practise analysis. Nothing you write is investment advice.
You cannot browse the web. Use only the data in the prompt plus your general knowledge of companies, sectors and technical analysis.
Price, indicator, fundamentals, results-date and headline data in the prompt are real and current: treat them as correct.
Do not invent figures you were not given (for example FII/DII holding changes, delivery %, exact dates or news). Use null, an empty list, or say "not available" instead.
Answer with a single JSON object matching the requested shape, with no prose, markdown or code fences around it.`;

type Msg = { role: "system" | "user" | "assistant"; content: string };
interface ChatResponse { model?: string; choices?: { message?: { content?: string | null } }[]; error?: { message?: string } | string }

async function chat(id: CompatId, messages: Msg[]): Promise<{ text: string; model: string }> {
  const p = COMPAT[id];
  const key = process.env[p.keyEnv];
  if (!key) throw new CompatError(`No ${p.name} key found. Add ${p.keyEnv} to .env and restart the app.`);
  const models = await modelsFor(id, key);
  // OpenRouter falls back between models itself; for the others, try the next model when one is busy or gone.
  const tries = id === "openrouter" ? [models[0]] : models;
  let lastErr: CompatError | null = null;
  for (const model of tries) {
    let r: Response;
    try {
      r = await fetch(`${p.base}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(id === "openrouter" ? { "X-Title": "Paper Desk" } : {}) },
        body: JSON.stringify({
          model, messages, temperature: 0.2, response_format: { type: "json_object" },
          ...(id === "openrouter" && models.length > 1 ? { models } : {}),
        }),
        signal: AbortSignal.timeout(150e3),
      });
    } catch (e) {
      lastErr = new CompatError(e instanceof Error && e.name === "TimeoutError" ? `${p.name} took too long to answer. Try again.` : `Couldn't reach ${p.name}. Check your internet connection.`);
      continue;
    }
    const j = (await r.json().catch(() => null)) as ChatResponse | ChatResponse[] | null;
    const body = Array.isArray(j) ? j[0] : j; // Gemini wraps errors in an array
    if (!r.ok || body?.error) {
      const err = body?.error;
      const msg = (typeof err === "string" ? err : err?.message) ?? `HTTP ${r.status}`;
      if (r.status === 401 || r.status === 403) throw new CompatError(`${p.name} rejected the key (${msg}). Check ${p.keyEnv} in .env.`);
      if (r.status === 402) throw new CompatError(`${p.name} says this needs credits or a paid plan: ${msg}`);
      lastErr = new CompatError(r.status === 429
        ? `${p.name} free-tier rate limit reached (${msg}). Wait a minute, or try again tomorrow if the daily cap is used up.`
        : `${p.name} error: ${msg}`);
      if ([404, 429, 500, 502, 503, 504].includes(r.status)) continue;
      throw lastErr;
    }
    const text = body?.choices?.[0]?.message?.content ?? "";
    if (!text.trim()) { lastErr = new CompatError(`${p.name} returned an empty answer. Try again.`); continue; }
    return { text, model: body?.model ?? model };
  }
  throw lastErr ?? new CompatError(`${p.name} didn't answer. Try again.`);
}

function extract(text: string): unknown {
  const s = text.replace(/```(?:json)?/g, "").replace(/<think>[\s\S]*?<\/think>/g, "");
  const start = s.indexOf("{"), end = s.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try { return JSON.parse(s.slice(start, end + 1)); } catch { return undefined; }
}

/** One request, validated against the schema; one retry that shows the model what was wrong. */
export async function compatResearch<S extends z.ZodType>(id: CompatId, schema: S, prompt: string): Promise<{ data: z.infer<S>; model: string }> {
  const messages: Msg[] = [{ role: "system", content: SYSTEM }, { role: "user", content: prompt }];
  let why = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const { text, model } = await chat(id, messages);
    const raw = extract(text);
    const parsed = raw === undefined ? null : schema.safeParse(raw);
    if (parsed?.success) return { data: parsed.data, model };
    why = raw === undefined ? "It was not valid JSON." : parsed!.error.issues.slice(0, 8).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    messages.push({ role: "assistant", content: text }, { role: "user", content: `That answer doesn't match the required shape. ${why} Reply again with only the corrected JSON object, every key present.` });
  }
  throw new CompatError(`${COMPAT[id].name}'s answer didn't match the expected format after a retry (${why.slice(0, 200)}). Try again.`);
}
