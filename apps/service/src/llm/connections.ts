// Connections screen: which CLIs are installed and signed in, which models they offer, and what they can do.
import { accessSync, constants } from 'node:fs';
import { delimiter, join } from 'node:path';
import type { ConnectionsResponse, ProviderStatus } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { lastNlmStatus, notebookStatus, NLM_LOGIN_COMMAND, type NotebookStatus } from '../evidence/nlm.ts';
import { stockKeys } from '../figures/stock.ts';
import type { RateLimits, UsageWindow } from 'cli-funnel';
import { accountUsage, forgetUsage, getFunnel, type FunnelLike } from './funnel.ts';

const CLI_PROVIDERS = ['claude', 'codex', 'agent', 'antigravity'];
const CACHE_MS = 60_000;

/** What the CLIs answered at one moment. Asking them all takes seconds, most of it NotebookLM and Antigravity. */
interface Snapshot { at: number; funnel: FunnelLike; providers: ProviderStatus[]; notebooklm: NotebookStatus }
let cache: Snapshot | null = null;
let running: { funnel: FunnelLike; fresh: boolean; value: Promise<Snapshot> } | null = null;

export function resetConnectionsCache() {
  cache = null;
  running = null;
}

/** Asks every CLI and keeps the answer. Callers share a check that is under way, except that a fresh one joins only another fresh one. */
function check(ctx: AppContext, fresh: boolean): Promise<Snapshot> {
  const funnel = getFunnel();
  if (running?.funnel === funnel && (running.fresh || !fresh)) return running.value;
  if (fresh) {
    funnel.refresh?.();
    forgetUsage();
  }
  const value = Promise.all([detectProviders(funnel, ctx), notebookStatus({ fresh })]).then(
    ([providers, notebooklm]) => {
      const snapshot: Snapshot = { at: Date.now(), funnel, providers, notebooklm };
      if (running?.value === value) [cache, running] = [snapshot, null];
      return snapshot;
    },
    (err) => {
      // Without the old answer the next request waits for its own check, and shows the error if that fails too.
      if (running?.value === value) [cache, running] = [null, null];
      throw err;
    },
  );
  running = { funnel, fresh, value };
  return value;
}

async function detectProviders(funnel: FunnelLike, ctx: AppContext): Promise<ProviderStatus[]> {
  const overview = await funnel.overview();
  const byId = new Map(overview.map((o) => [o.id as string, o]));
  return Promise.all(
    CLI_PROVIDERS.filter((id) => byId.has(id)).map(async (id): Promise<ProviderStatus> => {
      const o = byId.get(id)!;
      const caps = o.capabilities;
      const installed = o.installation.installed;
      let models: ProviderStatus['models'] = [];
      let error: string | null = null;
      let builtIn = false;
      if (installed) {
        try {
          const all = await funnel.models(id as never);
          // cli-funnel adds the models of its bundled list. When the CLI answered, the ones it did not name are gone.
          const live = all.filter((m) => m.source === 'cli');
          builtIn = all.length > 0 && live.length === 0;
          models = (builtIn ? all : live).map((m) => ({ id: m.id, label: m.name, efforts: m.efforts.map((e) => e.id) }));
        } catch (err) {
          error = `Could not list models: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
      if (!installed) error = o.installation.detail ?? `${o.displayName} is not installed.`;
      else if (o.auth && !o.auth.loggedIn && !error) error = o.auth.detail ?? 'Not signed in.';
      else if (builtIn && !error) error = 'It did not list its models, so the builder shows an older built-in list. Signing in again or updating it may fix this.';
      const usage = installed && o.auth?.loggedIn ? await accountUsage(id, ctx.config) : null;
      return {
        provider: id,
        label: o.displayName,
        installed,
        version: o.installation.version ?? null,
        signedIn: installed ? (o.auth ? o.auth.loggedIn : null) : false,
        models,
        capabilities: { images: caps.images, schema: caps.schema, system: caps.system !== undefined },
        error,
        usage: usage ? usageWindows(usage) : [],
        limit: usage?.limit?.detail ?? null,
      };
    }),
  );
}

/** "5 hours", "7 days": the length of a usage window, or which of the two it is when the CLI does not say. */
function windowLabel(w: UsageWindow, fallback: string): string {
  const m = w.windowMinutes;
  if (!m) return fallback;
  const [n, unit] = m % 1440 === 0 ? [m / 1440, 'day'] : m % 60 === 0 ? [m / 60, 'hour'] : [m, 'minute'];
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

function usageWindows(u: RateLimits): ProviderStatus['usage'] {
  const windows: [UsageWindow | undefined, string][] = [[u.primary, 'Short window'], [u.secondary, 'Long window']];
  return windows.flatMap(([w, name]) => (w ? [{ window: windowLabel(w, name), weekly: w.windowMinutes === 10_080, usedPercent: w.usedPercent, resetsAt: w.resetsAt ?? null }] : []));
}

export function findOnPath(names: string[], extra: string[] = []): string | null {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  const candidates = [...dirs.flatMap((d) => names.map((n) => join(d, n))), ...extra];
  for (const c of candidates) {
    try {
      accessSync(c, constants.X_OK);
      return c;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

/**
 * The last answer of the CLIs, at once. One older than a minute, or from before a NotebookLM call failed, comes with `refreshing` while a new check runs behind it.
 * Waits for the check only when there is no answer yet, or when `fresh` asks for a new one.
 */
export async function getConnections(ctx: AppContext, opts: { fresh?: boolean } = {}): Promise<ConnectionsResponse> {
  const kept = !opts.fresh && cache?.funnel === getFunnel() ? cache : null;
  const refreshing = kept !== null && (Date.now() - kept.at > CACHE_MS || !lastNlmStatus());
  if (refreshing) check(ctx, false).catch(() => undefined);
  const { providers, notebooklm } = kept ?? (await check(ctx, opts.fresh ?? false));
  const soffice = findOnPath(['soffice', 'libreoffice'], ['/Applications/LibreOffice.app/Contents/MacOS/soffice']);
  const keys = stockKeys(ctx);
  return {
    refreshing,
    providers,
    // A run may have checked NotebookLM since; its answer is newer than the kept one.
    notebooklm: { ...(lastNlmStatus() ?? notebooklm), loginCommand: NLM_LOGIN_COMMAND },
    libreoffice: { installed: soffice !== null, path: soffice },
    stock: { pixabay: !!keys.pixabay, pexels: !!keys.pexels },
    node: process.version,
    dataDir: ctx.config.dataDir,
  };
}
