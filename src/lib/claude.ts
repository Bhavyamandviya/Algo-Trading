import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

// Created on first use, so the app runs without an Anthropic key when OpenRouter is used.
let _client: Anthropic | null = null;
const client = () => (_client ??= new Anthropic());
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-5";
const EFFORT = (process.env.CLAUDE_EFFORT || "medium") as "low" | "medium" | "high" | "xhigh" | "max";

const SYSTEM = `You are a research assistant for a learner who paper-trades the Indian stock market (NSE/BSE) to practise analysis. Nothing you write is investment advice.
Use web search for anything time-sensitive (news, results dates, shareholding, FII/DII flows, market moves). Prefer primary and Indian sources: NSE/BSE announcements, company filings, Screener.in, Trendlyne, Moneycontrol, Economic Times, Business Standard, Livemint.
Price and indicator figures given to you in the prompt are computed from real daily data: treat them as correct and don't overwrite them with numbers from the web.
Be specific and concise. If you can't find something, use null or an empty list rather than guessing.
Your final message must be a single JSON object matching the requested shape, with no prose before or after it.`;

export class ClaudeError extends Error {}
export const claudeKeyLooksValid = () => /^sk-ant-/.test(process.env.ANTHROPIC_API_KEY ?? "");

export interface Source { title: string; url: string }

/**
 * Run one research request with web search and return validated JSON.
 * Handles pause_turn continuations and repairs malformed JSON with a structured-output call.
 */
export async function claudeResearch<S extends z.ZodType>(schema: S, prompt: string, opts: { maxSearches?: number } = {}): Promise<{ data: z.infer<S>; sources: Source[] }> {
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
  const sources = new Map<string, string>();
  let text = "";

  try {
    for (let turn = 0; turn < 6; turn++) {
      const stream = client().beta.messages.stream({
        model: MODEL,
        max_tokens: 32000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: EFFORT },
        system: SYSTEM,
        tools: [{
          type: "web_search_20260209",
          name: "web_search",
          max_uses: opts.maxSearches ?? 8,
          user_location: { type: "approximate", country: "IN", timezone: "Asia/Kolkata" },
        }],
        messages,
      });
      const msg = await stream.finalMessage();

      for (const b of msg.content) {
        if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
          for (const r of b.content) if (r.type === "web_search_result" && !sources.has(r.url)) sources.set(r.url, r.title);
        }
      }
      if (msg.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: msg.content });
        continue;
      }
      if (msg.stop_reason === "refusal") throw new ClaudeError("Claude declined this request. Try rephrasing the stock name.");
      text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      if (msg.stop_reason === "max_tokens") throw new ClaudeError("The answer was cut off. Try again.");
      break;
    }
  } catch (e) {
    throw toClaudeError(e);
  }

  const data = parseJson(schema, text) ?? (await repair(schema, text));
  return { data, sources: [...sources].map(([url, title]) => ({ url, title })) };
}

function parseJson<S extends z.ZodType>(schema: S, text: string): z.infer<S> | null {
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const r = schema.safeParse(JSON.parse(text.slice(start, end + 1)));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

/** Second chance: ask for the same content through structured outputs, which guarantees the shape. */
async function repair<S extends z.ZodType>(schema: S, text: string): Promise<z.infer<S>> {
  if (!text.trim()) throw new ClaudeError("Claude returned an empty answer. Try again.");
  try {
    const r = await client().messages.parse({
      model: MODEL,
      max_tokens: 16000,
      output_config: { effort: "low", format: zodOutputFormat(schema) },
      messages: [{ role: "user", content: `Convert this research into the required JSON shape. Keep every fact; use null or [] where something is missing.\n\n${text}` }],
    });
    if (r.parsed_output == null) throw new ClaudeError("Claude's answer couldn't be read. Try again.");
    return r.parsed_output as z.infer<S>;
  } catch (e) {
    throw toClaudeError(e);
  }
}

function toClaudeError(e: unknown): Error {
  if (e instanceof ClaudeError) return e;
  if (e instanceof Anthropic.AuthenticationError) return new ClaudeError("Claude API key is missing or invalid. Set ANTHROPIC_API_KEY in .env.local and restart the server.");
  if (e instanceof Anthropic.PermissionDeniedError) return new ClaudeError("Your Anthropic account can't use this model or web search. Check the Console settings.");
  if (e instanceof Anthropic.RateLimitError) return new ClaudeError("Claude rate limit reached. Wait a minute and try again.");
  if (e instanceof Anthropic.BadRequestError) return new ClaudeError(`Claude rejected the request: ${e.message}`);
  if (e instanceof Anthropic.APIConnectionError) return new ClaudeError("Couldn't reach the Claude API. Check your internet connection.");
  if (e instanceof Anthropic.APIError) return new ClaudeError(`Claude API error ${e.status}: ${e.message}`);
  // The SDK throws a plain Error before sending anything when it finds no credentials.
  if (e instanceof Error && /authentication method|api.?key/i.test(e.message))
    return new ClaudeError("No Claude API key found. Add ANTHROPIC_API_KEY to .env.local and restart the server.");
  return e instanceof Error ? e : new Error(String(e));
}
