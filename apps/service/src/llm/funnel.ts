// One cli-funnel instance per process, created on first use. Tests inject a fake.
import type { Config } from '../config.ts';
import { claudeProvider } from './claudeModels.ts';
import { codexEnv } from './homes.ts';
import { createFunnel, type Capabilities, type LiveSessionInfo, type ModelInfo, type ProcessOptions, type ProviderOverview, type RateLimits, type RunInput, type RunResult } from 'cli-funnel';

/** The slice of cli-funnel this app uses. The real Funnel satisfies it. */
export interface FunnelLike {
  run(input: RunInput): Promise<RunResult>;
  providers: Record<string, { displayName: string; capabilities: Capabilities }>;
  overview(): Promise<ProviderOverview[]>;
  models(id: never): Promise<ModelInfo[]>;
  /** Forgets the installations and model lists it keeps for a minute. */
  refresh?(): void;
  sessions(): LiveSessionInfo[];
  closeSession(sessionId: string, provider?: never): boolean;
  rateLimits(id: never, opts?: ProcessOptions): Promise<RateLimits>;
}

let instance: FunnelLike | null = null;
let usageCache = new Map<string, { at: number; value: Promise<RateLimits | null> }>();
const USAGE_CACHE_MS = 60_000;
/** Antigravity needs about 2.5 seconds. The Connections page waits for this answer the first time. */
const USAGE_TIMEOUT_MS = 15_000;

export function getFunnel(): FunnelLike {
  // A model list can lag behind its CLI; routes may name newer models.
  // Claude Code, Codex and Antigravity keep their process after a turn, so a repair turn in the same session skips the startup.
  // runRole closes each session when its route is done and openRole's handle when the caller closes it; idleMs only catches one that was left open.
  instance ??= createFunnel({ providers: { claude: claudeProvider }, allowUnlistedModels: true, sessions: { keepAlive: true, idleMs: 60_000 } }) as unknown as FunnelLike;
  return instance;
}

/** Replace the process-wide funnel (tests). Pass null to go back to the real one. */
export function setFunnel(fake: FunnelLike | null) {
  instance = fake;
  usageCache = new Map();
}

/** Makes the next accountUsage ask the CLIs again. */
export function forgetUsage() {
  usageCache.clear();
}

/** The account's usage windows, read at most once a minute. Null when the provider cannot report them or does not answer in time. Codex is asked through the same home as the calls. */
export function accountUsage(provider: string, config: Config): Promise<RateLimits | null> {
  const hit = usageCache.get(provider);
  if (hit && Date.now() - hit.at < USAGE_CACHE_MS) return hit.value;
  // The answer does not wait for the CLI to stop: a process it started can keep its output open after the signal.
  const stop = new AbortController();
  const late = new Promise<null>((resolve) => {
    setTimeout(() => { stop.abort(); resolve(null); }, USAGE_TIMEOUT_MS).unref();
  });
  const asked = getFunnel().rateLimits(provider as never, { signal: stop.signal, ...(provider === 'codex' ? { env: codexEnv(config) } : {}) }).catch(() => null);
  const value = Promise.race([asked, late]);
  usageCache.set(provider, { at: Date.now(), value });
  return value;
}
