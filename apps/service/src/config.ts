import { homedir, platform } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

export interface Config {
  dataDir: string;
  host: string;
  port: number;
  /** LAN mode: bind to all interfaces and require the access token cookie. */
  lan: boolean;
  dev: boolean;
  webDist: string;
  version: string;
}

/** The Node versions jsdom supports, as in the root package.json's engines: ^22.22.2, ^24.15.0 or 26 and newer. */
export function supportedNode(version: string): boolean {
  const [major, minor, patch] = version.split('.').map(Number);
  if (major === 22) return minor > 22 || (minor === 22 && patch >= 2);
  if (major === 24) return minor >= 15;
  return major >= 26;
}

export function defaultDataDir(): string {
  if (process.env.SMARTBUILDER_DATA_DIR) return resolve(process.env.SMARTBUILDER_DATA_DIR);
  return platformDataDir();
}

/** The platform's data folder, which the app uses when SMARTBUILDER_DATA_DIR is not set. */
export function platformDataDir(): string {
  const home = homedir();
  switch (platform()) {
    case 'darwin':
      return join(home, 'Library', 'Application Support', 'PoliTost Smart Builder');
    case 'win32':
      return join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'PoliTost Smart Builder');
    default:
      return join(process.env.XDG_DATA_HOME ?? join(home, '.local', 'share'), 'politost-smart-builder');
  }
}

export function parseArgs(argv: string[]): Config {
  const flag = (name: string) => argv.includes(`--${name}`);
  const value = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const lan = flag('lan');
  const dataDir = value('data-dir') ? resolve(value('data-dir')!) : defaultDataDir();
  mkdirSync(dataDir, { recursive: true });
  return {
    dataDir,
    lan,
    host: value('host') ?? (lan ? '0.0.0.0' : '127.0.0.1'),
    port: Number(value('port') ?? process.env.PORT ?? 5300),
    dev: flag('dev'),
    webDist: resolve(import.meta.dirname, '../../web/dist'),
    version: '0.8.0-alpha',
  };
}

/** Per-project file layout inside the data directory. */
export const paths = {
  db: (c: Config) => join(c.dataDir, 'smartbuilder.sqlite'),
  project: (c: Config, projectId: string) => join(c.dataDir, 'projects', projectId),
  resources: (c: Config, projectId: string) => join(c.dataDir, 'projects', projectId, 'resources'),
  pageCache: (c: Config, projectId: string, resourceId: string) => join(c.dataDir, 'projects', projectId, 'pages', resourceId),
  assets: (c: Config, projectId: string) => join(c.dataDir, 'projects', projectId, 'assets'),
  exports: (c: Config, projectId: string) => join(c.dataDir, 'projects', projectId, 'exports'),
  tmp: (c: Config) => join(c.dataDir, 'tmp'),
  /** Empty folder used as cwd for model CLIs. */
  scratch: (c: Config) => join(c.dataDir, 'scratch'),
  /** The service's own Codex home: the real login, without the owner's AGENTS.md and skills. See llm/homes.ts. */
  codexHome: (c: Config) => join(c.dataDir, 'codex-home'),
  /** Same for Claude Code web calls. */
  claudeHome: (c: Config) => join(c.dataDir, 'claude-home'),
  lanToken: (c: Config) => join(c.dataDir, 'lan-token'),
  /** The key of the MCP endpoint. Separate from the access token, because it opens less: see mcp/index.ts. */
  mcpKey: (c: Config) => join(c.dataDir, 'mcp-key'),
  /** PID of the service using the data directory. */
  lock: (c: Pick<Config, 'dataDir'>) => join(c.dataDir, 'service.pid'),
};

/** The tables and columns that store a file path, relative to the data folder unless the file is outside it. */
export const PATH_COLUMNS: [table: string, column: string][] = [['resources', 'path'], ['assets', 'path'], ['exports', 'path']];

/**
 * Paths stored in the database (resources.path, assets.path, exports.path) are relative to the data directory,
 * with forward slashes, so a restored backup works in any folder.
 */
export function toDataPath(c: Pick<Config, 'dataDir'>, abs: string): string {
  if (!isAbsolute(abs)) return abs;
  const root = resolve(c.dataDir);
  const full = resolve(abs);
  if (full !== root && !full.startsWith(root + sep)) return abs;
  return relative(root, full).split(sep).join('/');
}

/** Absolute file path of a stored path. Absolute values (rows from before relative paths, or outside the data dir) pass through. */
export function resolveDataPath(c: Pick<Config, 'dataDir'>, stored: string): string {
  return isAbsolute(stored) || /^[a-zA-Z]:[\\/]/.test(stored) ? stored : resolve(c.dataDir, stored);
}

/**
 * Claims the data directory for this process, so a second service on the same folder cannot run the same tasks.
 * Returns the release function, or the PID of the service that holds the folder. A lock left by a dead process is taken over.
 */
export function lockDataDir(c: Pick<Config, 'dataDir'>, pid = process.pid): { release: () => void } | { heldBy: number } {
  const file = paths.lock(c);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, String(pid), { flag: 'wx' });
      return { release: () => { if (readPid(file) === pid) rmSync(file, { force: true }); } };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const holder = readPid(file);
      if (holder && holder !== pid && isAlive(holder)) return { heldBy: holder };
      rmSync(file, { force: true });
    }
  }
  return { heldBy: readPid(file) ?? 0 };
}

function readPid(file: string): number | null {
  try {
    const n = Number(readFileSync(file, 'utf8').trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}
