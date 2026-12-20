// Prints what the builder can use on this computer and how to fix what is missing.
import { ensureFigurePackages, missingFigurePackages } from '../../../../scripts/fetch-figure-packages.mjs';
import { parseArgs, supportedNode } from '../config.ts';

const mark = (ok: boolean | null) => (ok ? 'ok ' : ok === null ? ' ? ' : 'no ');
const nodeOk = supportedNode(process.versions.node);
console.log(`[${mark(nodeOk)}] Node ${process.versions.node} (needs 24.15 or a newer 24, 22.22.2 or a newer 22, or 26 and up)`);
// The service modules load jsdom, which crashes on an older Node before it could say why, so they are imported only after the check.
if (!nodeOk) {
  console.log('Install a supported Node version (24 is pinned in .nvmrc) and run npm ci again.');
  process.exit(1);
}
const { createContext } = await import('../context.ts');
const { getConnections } = await import('../llm/index.ts');

const ctx = createContext(parseArgs(process.argv.slice(2)));
const c = await getConnections(ctx);
console.log(`[ok ] Data folder ${c.dataDir}`);
for (const p of c.providers) {
  const state = !p.installed ? 'not installed' : p.signedIn === false ? 'installed, not signed in' : `installed${p.version ? ` (${p.version})` : ''}, ${p.models.length} models`;
  console.log(`[${mark(p.installed && p.signedIn !== false)}] ${p.label}: ${state}${p.error ? ` — ${p.error}` : ''}`);
}
const nb = c.notebooklm;
console.log(`[${mark(nb.installed && nb.signedIn)}] NotebookLM: ${!nb.installed ? 'nlm is not installed (uv tool install notebooklm-mcp-cli)' : nb.signedIn ? `signed in as ${nb.account ?? 'unknown'}` : 'not signed in — see docs/SETUP.md'}`);
console.log(`[${mark(c.libreoffice.installed)}] LibreOffice: ${c.libreoffice.installed ? c.libreoffice.path : 'not found (only needed for Word and PowerPoint files)'}`);
// Drawn figures need the pinned Typst packages and Python wheels. Fetch them here when they are missing, like `npm start` does.
let figureProblem = '';
if (missingFigurePackages().length) {
  try {
    await ensureFigurePackages();
  } catch (e) {
    figureProblem = e instanceof Error ? e.message : String(e);
  }
}
const stillMissing = missingFigurePackages().length;
console.log(`[${mark(stillMissing === 0)}] Figure packages: ${stillMissing === 0 ? 'installed (.figure-packages)' : `${stillMissing} missing${figureProblem ? ` (${figureProblem})` : ''}. Run: npm run figure-packages`}`);
ctx.db.close();
