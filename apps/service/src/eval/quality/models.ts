// The models of the quality round and one way to call them: through cli-funnel, text in and text out, no tools,
// a fresh session per call. Every answer is cached on disk by a hash of what decides it, so a rerun costs nothing.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createFunnel } from 'cli-funnel';
import type { z } from 'zod';
import { privateHome } from '../../llm/homes.ts';

export type Family = 'gpt' | 'gemini' | 'qwen' | 'grok' | 'claude';
/** Layer 2 readers. Haiku is Claude, the family that writes the texts: it is reported apart and never counts toward the pass. */
export type Reader = 'gpt' | 'gemini' | 'qwen' | 'grok' | 'haiku';
export const WRITER_FAMILY_READERS: Reader[] = ['haiku'];

export interface ModelSpec {
  family: Family | 'haiku';
  provider: 'codex' | 'antigravity' | 'agent' | 'claude' | 'ollama';
  model: string;
  effort: string;
}

/** The local open-weight model (PROTOCOL.md, amendment 2): our own Ollama on 11435, never the other project's on 11434. */
export const OLLAMA_URL = process.env.QUALITY_OLLAMA_URL ?? 'http://127.0.0.1:11435';
const QWEN: ModelSpec = { family: 'qwen', provider: 'ollama', model: 'qwen2.5:14b-instruct', effort: 'temperature 0' };

/** Layer 1. Claude is reported apart and never counts toward the pass. Grok is off by default (the Cursor login expired). */
export const JUDGES: Record<Family, ModelSpec> = {
  gpt: { family: 'gpt', provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
  gemini: { family: 'gemini', provider: 'antigravity', model: 'gemini-4-neon', effort: 'high' },
  qwen: QWEN,
  grok: { family: 'grok', provider: 'agent', model: 'grok-4.7', effort: 'medium' },
  claude: { family: 'claude', provider: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' },
};

/**
 * Layer 2. Gemini Carbon was the first reader; on 10 Dec 2026 its quota ran out for the week, so Haiku (the writer's
 * family, reported apart) and GPT were added. GPT is the family of the pipeline's own student pass (gpt-6-luna), so it
 * may share that pass's blind spots; it still counts.
 */
export const NOVICES: Record<Reader, ModelSpec> = {
  gpt: { family: 'gpt', provider: 'codex', model: 'gpt-6.2-sol', effort: 'low' },
  // gemini-3.8-flash is listed but Antigravity does not offer it to this account (9 Dec 2026): Carbon is the non-Neon Gemini it offers.
  gemini: { family: 'gemini', provider: 'antigravity', model: 'gemini-4-carbon', effort: 'medium' },
  qwen: QWEN,
  grok: { family: 'grok', provider: 'agent', model: 'grok-4.7', effort: 'medium' },
  haiku: { family: 'haiku', provider: 'claude', model: 'claude-haiku-5-5', effort: 'medium' },
};

/** Calls at once per CLI. An Antigravity call is a full agent run, so it gets the most room; the local model runs one at a time. */
export const PARALLEL: Record<ModelSpec['provider'], number> = { antigravity: 4, codex: 3, agent: 3, claude: 3, ollama: 1 };

export type Caller = (spec: ModelSpec, prompt: string) => Promise<string>;

export class QuotaError extends Error {}

const CALL_TIMEOUT_MS = 20 * 60_000;

/** The real caller. Codex runs in a private home without the owner's AGENTS.md and skills; Claude Code at access none loads none of the owner's setup. */
export function funnelCaller(): Caller {
  const funnel = createFunnel({ allowUnlistedModels: true });
  const cache = join(homedir(), '.cache/smartbuilder-eval');
  const work = join(cache, 'work');
  mkdirSync(work, { recursive: true });
  // Also run after each call: when Codex refreshed its token it replaced the link with a file, and this copies it back
  // to the owner's login before the old token there is used again.
  const codexHome = () => privateHome('CODEX_HOME', process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json', join(cache, 'codex-home'), 'Codex', console.warn);
  const once: Caller = async (spec, prompt) => {
    if (spec.provider === 'ollama') return ollamaCall(spec, prompt);
    const codex = spec.provider === 'codex';
    const env = codex ? codexHome() : undefined;
    // An answer made with the owner's AGENTS.md and skills would be cached like any other, so no call without the private home.
    if (codex && !env) throw new Error('codex: the private Codex home could not be set up; not calling Codex with the owner\'s instructions and skills.');
    const result = await funnel.run({
      selection: { provider: spec.provider, model: spec.model, effort: spec.effort, cwd: work, access: 'none' },
      prompt,
      ...(spec.provider === 'codex' || spec.provider === 'claude' ? { persist: false } : { workspaceName: 'smartbuilder-eval' }),
      ...(env ? { env } : {}),
      timeoutMs: CALL_TIMEOUT_MS,
    }).catch((err: unknown) => {
      // A run that fails on the provider's usage limit throws an error carrying it.
      const limit = (err as { limit?: { kind?: string; detail?: string } } | null)?.limit;
      throw limit?.kind === 'quota' ? new QuotaError(`${spec.provider}: ${limit.detail ?? 'usage limit'}`) : err;
    }).finally(() => {
      if (codex) codexHome();
    });
    if (result.limit?.kind === 'quota') throw new QuotaError(`${spec.provider}: ${result.limit.detail}`);
    const notice = quotaNotice(result.text);
    if (notice) throw new QuotaError(`${spec.provider}: ${notice}`);
    if (result.timeout) throw new Error(`${spec.provider}/${spec.model}: timed out after ${CALL_TIMEOUT_MS / 60_000} min.`);
    if (result.finishReason !== 'stop') throw new Error(`${spec.provider}/${spec.model}: stopped early (${result.finishReason}).`);
    if (result.toolCalls.length) throw new Error(`${spec.provider}/${spec.model}: the model used tools (${result.toolCalls.map((t) => t.name).join(', ')}).`);
    return result.text;
  };
  // A CLI that fails to start (two Codex runs creating the same fresh home, say) gets one more try after a pause.
  return async (spec, prompt) => {
    try {
      return await once(spec, prompt);
    } catch (err) {
      if (err instanceof QuotaError) throw err;
      console.warn(`${spec.provider}/${spec.model}: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}; trying once more.`);
      await new Promise((r) => setTimeout(r, 5_000));
      return once(spec, prompt);
    }
  };
}

/**
 * The context the local model needs for a prompt: the prompt (2.5 characters per token for these Italian texts with
 * LaTeX, measured on the dev split; 2.3 here for margin), plus room for the answer, in steps of 8,192 so the model is
 * reloaded rarely.
 * Null when it does not fit the model's 32,768-token window.
 */
export function ollamaContext(promptChars: number): number | null {
  const need = Math.ceil(promptChars / 2.3) + 3_000;
  const ctx = Math.ceil(need / 8_192) * 8_192;
  return ctx > 32_768 ? null : ctx;
}

/** A slow local answer (the model shares the GPU) can take far longer than a CLI call. */
const OLLAMA_TIMEOUT_MS = 90 * 60_000;

/** POST with node:http, because fetch gives up on a response whose headers take more than 5 minutes (Ollama sends them only at the end). */
function postJson(url: string, body: unknown, timeoutMs: number): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`no answer after ${timeoutMs / 60_000} min`)));
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

/** One call to the local Ollama: temperature 0, JSON output, no tools. A cut prompt or answer is an error, never an answer. */
async function ollamaCall(spec: ModelSpec, prompt: string): Promise<string> {
  const numCtx = ollamaContext(prompt.length);
  if (numCtx === null) throw new Error(`${spec.model}: the prompt (${prompt.length} characters) does not fit a 32,768-token context.`);
  const res = await postJson(`${OLLAMA_URL}/api/chat`, { model: spec.model, messages: [{ role: 'user', content: prompt }], stream: false, format: 'json', options: { temperature: 0, num_ctx: numCtx } }, OLLAMA_TIMEOUT_MS);
  if (res.status !== 200) throw new Error(`${spec.model}: Ollama answered ${res.status} ${res.text.slice(0, 200)}`);
  const body = JSON.parse(res.text) as { message?: { content?: string }; done_reason?: string; prompt_eval_count?: number; eval_count?: number; total_duration?: number };
  if ((body.prompt_eval_count ?? 0) >= numCtx - 1) throw new Error(`${spec.model}: the prompt filled the ${numCtx}-token context and was cut.`);
  if (body.done_reason === 'length') throw new Error(`${spec.model}: the answer hit the context limit and was cut.`);
  console.log(`  ${spec.model}: ${body.prompt_eval_count} prompt tokens, ${body.eval_count} answer tokens, num_ctx ${numCtx}, ${Math.round((body.total_duration ?? 0) / 1e9)} s`);
  return body.message?.content ?? '';
}

/** Antigravity reports a spent quota as the answer text ("⚠ Individual quota reached. … Resets in 4h17m."), not as a limit. */
export function quotaNotice(text: string): string | null {
  return !text.includes('{') && /quota reached|upgrade your subscription/i.test(text) ? text.trim().replace(/^⚠\s*/, '') : null;
}

/** The JSON object in a model's answer: the whole text, a fenced block, or the span from the first { to the last }. */
export function extractJson(text: string): unknown {
  const candidates = [text.trim(), /```(?:json)?\s*([\s\S]*?)```/.exec(text)?.[1]?.trim(), text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)];
  for (const c of candidates) {
    const parsed = c ? parseOrUndefined(c) : undefined;
    if (parsed !== undefined) return parsed;
  }
  // A quote copied with its LaTeX ("\vec{v}", "\mathrm{CO}") is not valid JSON: double the backslashes JSON rejects,
  // and those of a LaTeX command that starts like a JSON escape ("\frac", "\nabla", "\theta"), which would otherwise
  // turn into a control character. Only after the plain parse failed, so an answer that parses is never changed.
  for (const c of candidates) {
    const parsed = c ? parseOrUndefined(c.replace(/\\\\|\\(?!["\\/]|u[0-9a-fA-F]{4}|[bfnrt](?![A-Za-z]))/g, (m) => (m === '\\\\' ? m : '\\\\'))) : undefined;
    if (parsed !== undefined) return parsed;
  }
  throw new Error('no JSON object in the answer');
}

function parseOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // not JSON: the caller tries the next form
  }
}

export const hashKey = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);

export interface CachedAnswer<T> {
  key: string;
  family: ModelSpec['family'];
  model: string;
  effort: string;
  at: string;
  attempts: number;
  raw: string;
  value: T;
  meta: Record<string, unknown>;
}

export function readCache<T>(dir: string, key: string): CachedAnswer<T> | null {
  const path = join(dir, `${key}.json`);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as CachedAnswer<T>) : null;
}

function writeCache(dir: string, entry: CachedAnswer<unknown>) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${entry.key}.json`);
  writeFileSync(`${path}.tmp`, JSON.stringify(entry, null, 1));
  renameSync(`${path}.tmp`, path);
}

/**
 * One cached question: the cached answer when there is one, otherwise a call validated by `schema`, retried once
 * (in a new session) when the answer does not parse. Only valid answers are cached.
 */
export async function askCached<T>(opts: { call: Caller; dir: string; key: string; spec: ModelSpec; prompt: string; schema: z.ZodType<T>; meta: Record<string, unknown> }): Promise<CachedAnswer<T>> {
  const hit = readCache<T>(opts.dir, opts.key);
  if (hit) return hit;
  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const prompt = attempt === 1 ? opts.prompt : `${opts.prompt}\n\nReturn only the JSON object described above, with every field, and no other text.`;
    const raw = await opts.call(opts.spec, prompt);
    try {
      const value = opts.schema.parse(extractJson(raw));
      const entry: CachedAnswer<T> = { key: opts.key, family: opts.spec.family, model: opts.spec.model, effort: opts.spec.effort, at: new Date().toISOString(), attempts: attempt, raw, value, meta: opts.meta };
      writeCache(opts.dir, entry);
      return entry;
    } catch (err) {
      lastError = err instanceof Error ? err.message.slice(0, 300) : String(err);
      // Kept for a look at what went wrong; never read as an answer.
      mkdirSync(join(opts.dir, 'invalid'), { recursive: true });
      writeFileSync(join(opts.dir, 'invalid', `${opts.key}-${attempt}.txt`), raw);
      console.warn(`${opts.spec.model}: answer ${attempt} is not valid (${lastError.slice(0, 120)}); it began: ${JSON.stringify(raw.slice(0, 120))}`);
    }
  }
  throw new Error(`${opts.spec.model}: no valid JSON after two tries (${lastError}).`);
}

/** Runs tasks with at most `limit` at once per key. */
export async function runLimited<T>(tasks: { key: string; run: () => Promise<T> }[], limits: Record<string, number>): Promise<PromiseSettledResult<T>[]> {
  const queues = new Map<string, number[]>();
  tasks.forEach((t, i) => queues.set(t.key, [...(queues.get(t.key) ?? []), i]));
  const results = new Array<PromiseSettledResult<T>>(tasks.length);
  await Promise.all([...queues.entries()].flatMap(([key, idx]) => Array.from({ length: Math.min(limits[key] ?? 1, idx.length) }, async () => {
    for (let i = idx.shift(); i !== undefined; i = idx.shift()) {
      try {
        results[i] = { status: 'fulfilled', value: await tasks[i].run() };
      } catch (reason) {
        results[i] = { status: 'rejected', reason };
      }
    }
  })));
  return results;
}
