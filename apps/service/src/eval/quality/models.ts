// The models of the quality round and one way to call them: through cli-funnel, text in and text out, no tools,
// a fresh session per call. Every answer is cached on disk by a hash of what decides it, so a rerun costs nothing.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createFunnel } from 'cli-funnel';
import type { z } from 'zod';
import { privateHome } from '../../llm/homes.ts';

export type Family = 'gpt' | 'gemini' | 'grok' | 'claude';

export interface ModelSpec {
  family: Family;
  provider: 'codex' | 'antigravity' | 'agent' | 'claude';
  model: string;
  effort: string;
}

/** Layer 1. Claude is reported apart and never counts toward the pass. */
export const JUDGES: Record<Family, ModelSpec> = {
  gpt: { family: 'gpt', provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
  gemini: { family: 'gemini', provider: 'antigravity', model: 'gemini-4-neon', effort: 'high' },
  grok: { family: 'grok', provider: 'agent', model: 'grok-4.7', effort: 'medium' },
  claude: { family: 'claude', provider: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' },
};

/** Layer 2: families the pipeline's own student pass (gpt-6-luna) does not use. */
export const NOVICES: Partial<Record<Family, ModelSpec>> = {
  // gemini-3.8-flash is listed but Antigravity does not offer it to this account (9 Dec 2026): Carbon is the non-Neon Gemini it offers.
  gemini: { family: 'gemini', provider: 'antigravity', model: 'gemini-4-carbon', effort: 'medium' },
  grok: { family: 'grok', provider: 'agent', model: 'grok-4.7', effort: 'medium' },
};

/** Calls at once per CLI. An Antigravity call is a full agent run, so it gets the most room. */
export const PARALLEL: Record<ModelSpec['provider'], number> = { antigravity: 4, codex: 3, agent: 3, claude: 3 };

export type Caller = (spec: ModelSpec, prompt: string) => Promise<string>;

export class QuotaError extends Error {}

const CALL_TIMEOUT_MS = 20 * 60_000;

/** The real caller. Codex runs in a private home without the owner's AGENTS.md and skills; Claude Code at access none loads none of the owner's setup. */
export function funnelCaller(): Caller {
  const funnel = createFunnel({ allowUnlistedModels: true });
  const cache = join(homedir(), '.cache/smartbuilder-eval');
  const work = join(cache, 'work');
  mkdirSync(work, { recursive: true });
  const once: Caller = async (spec, prompt) => {
    const env = spec.provider === 'codex'
      ? privateHome('CODEX_HOME', process.env.CODEX_HOME || join(homedir(), '.codex'), 'auth.json', join(cache, 'codex-home'), 'Codex', console.warn)
      : undefined;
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
  family: Family;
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
