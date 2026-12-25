// Claude Code has no command that lists its models, but it names them when a program starts a stream-json session.
// Asking costs no tokens, because no message is sent.
import { type ChildProcess, execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { PROVIDERS, type ModelInfo, type Provider } from 'cli-funnel';

const TIMEOUT_MS = 20_000;
const ARGS = ['--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];
const REQUEST = `${JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } })}\n`;

interface ListedModel { value?: string; resolvedModel?: string; displayName?: string; supportedEffortLevels?: string[]; supportsFastMode?: boolean }

/** The models in Claude Code's answer, by full id: an alias such as "opus" would change its model with a later update. */
export function parseClaudeModels(stdout: string): ModelInfo[] {
  const out = new Map<string, ModelInfo>();
  for (const line of stdout.split('\n')) {
    let listed: ListedModel[] | undefined;
    try {
      const msg = JSON.parse(line);
      if (msg?.type === 'control_response') listed = msg.response?.response?.models;
    } catch {
      continue; // Not a message.
    }
    if (!Array.isArray(listed)) continue;
    for (const m of listed) {
      // "default" repeats one of the other entries under the name "Default (recommended)".
      if (!m.resolvedModel || m.value === 'default' || out.has(m.resolvedModel)) continue;
      out.set(m.resolvedModel, {
        id: m.resolvedModel,
        name: m.displayName ? `Claude ${m.displayName}` : m.resolvedModel,
        provider: 'claude',
        efforts: (m.supportedEffortLevels ?? []).map((id) => ({ id, label: id })),
        contextWindows: [],
        fast: m.supportsFastMode === true,
        source: 'cli',
      });
    }
  }
  return [...out.values()];
}

/** What Claude Code at `bin` lists. Empty when it does not answer, as an old version may not. */
export function readClaudeModels(bin: string, timeoutMs = TIMEOUT_MS): Promise<ModelInfo[]> {
  return new Promise((done) => {
    let child: ChildProcess;
    // The timeout ends with this process, so a service that stops takes the question with it.
    const stop = () => void child.kill();
    try {
      child = execFile(bin, ARGS, { cwd: tmpdir(), timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (_err, stdout) => {
        process.off('exit', stop);
        try {
          done(parseClaudeModels(stdout));
        } catch {
          done([]); // Entries of another shape, from a version this code does not know.
        }
      });
    } catch {
      // shortcut: Node refuses to start npm's claude.cmd on Windows, so that install gets the bundled list; use cli-funnel's launcher once it exports it.
      return done([]);
    }
    process.once('exit', stop);
    child.stdin?.on('error', () => undefined); // It exited before reading; the callback above answers.
    child.stdin?.end(REQUEST);
  });
}

/** cli-funnel's Claude provider with the live list. The list bundled in cli-funnel, which ages, is only for when there is none. */
export const claudeProvider: Provider = {
  ...PROVIDERS.claude,
  async models(ctx) {
    const { path } = await PROVIDERS.claude.detect();
    const live = path ? await readClaudeModels(path) : [];
    return live.length ? live : PROVIDERS.claude.models(ctx);
  },
};
