// Measures the check of function plots against their text (pipeline/plotCheck.ts) on the plots labelled in labels.json.
//
//   npm run eval:plots -- --before <smartbuilder.sqlite> [--after <smartbuilder.sqlite>] --out <folder>
//                         [--stage compare|full] [--half 0|1] [--only <text in the file name>] [--parallel 6] [--run <name>]
//
// `--before` is a database with the plots as the model made them, and `--after` one with the plots corrected by hand: the
// corrected ones must pass. The first is copied into <out>, so nothing is written to it. "compare" is the first call only,
// "full" adds the confirmation and the correction. Every answer is kept in <out>/<run>.jsonl, and a plot that has one is not
// asked again. The models are the ones the copied settings name for the roles checker and verifier.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { splitBlocks, type PlotSpec } from '@smartbuilder/content';
import { createContext } from '../../context.ts';
import { checkPlot, comparePlot, textAround, type Plot } from '../../pipeline/plotCheck.ts';
import { findSection, loadOutline, loadProject } from '../../pipeline/util.ts';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const [before, after, out] = [arg('before'), arg('after'), arg('out')];
if (!before || !out) { console.error('Usage: npm run eval:plots -- --before <sqlite> [--after <sqlite>] --out <folder> [--stage compare|full] [--half 0|1]'); process.exit(2); }
const stage = arg('stage') ?? 'compare';
const half = arg('half');
const only = arg('only');
const parallel = Number(arg('parallel') ?? 6);

interface Case { id: string; file: string; expected: 'wrong' | 'right'; note: string; plot: Plot; nodeId: string; projectId: string }
interface Answer { id: string; status: string; problems: string[]; plot?: Plot }

const dataDir = join(out, 'data');
mkdirSync(dataDir, { recursive: true });
const copy = join(dataDir, 'smartbuilder.sqlite');
if (!existsSync(copy)) copyFileSync(before, copy);
const ctx = createContext({ dataDir, host: '127.0.0.1', port: 0, lan: false, dev: false, webDist: '', version: 'eval' });
ctx.saveSettings({ concurrency: { ...ctx.settings().concurrency, claude: Math.min(parallel, 8) } });

const labels = JSON.parse(readFileSync(new URL('./labels.json', import.meta.url), 'utf8')) as { wrong: Record<string, string>; right: string[] };
type Row = { spec: string; caption: string; alt: string; node_id: string; project_id: string };
const SELECT = `SELECT spec, caption, alt, node_id, project_id FROM assets WHERE filename = ? AND origin = 'plot'`;
const plotOf = (r: Row): Plot => ({ spec: JSON.parse(r.spec) as PlotSpec, caption: r.caption, alt: r.alt });
/** The two halves of the set, the same in every run: prompts are tuned on one and measured on the other. */
const halfOf = (file: string) => String([...file].reduce((s, c) => s + c.charCodeAt(0), 0) % 2);
const later = after ? new DatabaseSync(after, { readOnly: true }) : null;
/** A change gives a figure a new file name ("x-r1a2b3c.svg" for "x.svg"), so the corrected plot is the one of that base name its section shows now. */
const base = (file: string) => file.replace(/\.svg$/, '').replace(/-r[0-9a-z]{6}(?:-\d+)?$/, '');
function correctedRow(nodeId: string, file: string): Row | undefined {
  const head = later?.prepare(`SELECT markdown FROM content_revisions WHERE node_id = ? AND status = 'current'`).get(nodeId) as { markdown: string } | undefined;
  const now = [...(head?.markdown ?? '').matchAll(/src="assets\/([^"]+)"/g)].map((m) => m[1]).find((f) => base(f) === base(file));
  return now && now !== file ? later!.prepare(SELECT).get(now) as Row | undefined : undefined;
}
const cases: Case[] = [];
for (const file of [...Object.keys(labels.wrong), ...labels.right]) {
  if ((half && halfOf(file) !== half) || (only && !file.includes(only))) continue;
  const row = ctx.db.get<Row>(SELECT, file);
  if (!row) { console.warn(`not in this database: ${file}`); continue; }
  const common = { file, nodeId: row.node_id, projectId: row.project_id };
  const note = labels.wrong[file];
  cases.push({ ...common, id: file, expected: note ? 'wrong' : 'right', note: note ?? '', plot: plotOf(row) });
  const fixed = note && !note.endsWith('missed by hand.') ? correctedRow(row.node_id, file) : undefined;
  if (fixed) cases.push({ ...common, id: `${file} (corrected)`, expected: 'right', note: '', plot: plotOf(fixed) });
}

const log = join(out, `${arg('run') ?? stage}.jsonl`);
const answers = new Map<string, Answer>(existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Answer).map((a) => [a.id, a]) : []);
const todo = cases.filter((c) => !answers.has(c.id));
console.log(`${cases.length} plots, ${todo.length} to ask.`);
const started = Date.now();
await Promise.all(Array.from({ length: parallel }, async () => {
  for (let c = todo.shift(); c; c = todo.shift()) {
    const markdown = ctx.db.get<{ markdown: string }>(`SELECT markdown FROM content_revisions WHERE node_id = ? AND status = 'current'`, c.nodeId)!.markdown;
    const blocks = splitBlocks(markdown);
    const at = blocks.findIndex((b) => b.text.includes(`assets/${c.file}"`));
    const text = (from: number, to: number) => blocks.slice(from, to).filter((b) => b.kind !== 'image').map((b) => b.text);
    const outline = loadOutline(ctx, c.projectId);
    const place = { projectId: c.projectId, language: loadProject(ctx, c.projectId).language, title: (outline && findSection(outline.outline, c.nodeId)?.section.title) ?? '', text: textAround(text(0, blocks.length), text(0, at).length) };
    try {
      let answer: Answer;
      if (stage === 'compare') {
        const problems = await comparePlot(ctx, place, c.plot);
        answer = { id: c.id, status: problems.length ? 'wrong' : 'ok', problems };
      } else {
        const v = await checkPlot(ctx, place, c.plot);
        answer = { id: c.id, status: v.status, problems: v.status === 'ok' ? [] : v.problems, ...(v.status === 'corrected' ? { plot: v.plot } : {}) };
      }
      answers.set(c.id, answer);
      appendFileSync(log, `${JSON.stringify(answer)}\n`);
    } catch (err) { console.warn(`${c.id}: ${err instanceof Error ? err.message : String(err)}`); }
  }
}));

const said = (c: Case) => { const a = answers.get(c.id); return a ? a.status !== 'ok' : null; };
const count = (list: Case[], flagged: boolean) => list.filter((c) => said(c) === flagged).length;
const wrong = cases.filter((c) => c.expected === 'wrong');
const right = cases.filter((c) => c.expected === 'right' && !c.id.endsWith('(corrected)'));
const fixed = cases.filter((c) => c.id.endsWith('(corrected)'));
console.log(`\n${Math.round((Date.now() - started) / 1000)} s\nwrong plots found:            ${count(wrong, true)}/${wrong.length}\nright plots reported:         ${count(right, true)}/${right.length}\nhand-corrected ones reported: ${count(fixed, true)}/${fixed.length}`);
if (stage === 'full') console.log(`corrected and compared again: ${wrong.filter((c) => answers.get(c.id)?.status === 'corrected').length} of the ${count(wrong, true)} wrong plots found`);
for (const c of wrong.filter((x) => said(x) === false)) console.log(`\nMISSED ${c.file}\n  ${c.note}`);
for (const c of [...right, ...fixed].filter((x) => said(x))) console.log(`\nREPORTED ${c.id}\n  ${answers.get(c.id)!.problems.join('\n  ')}`);
ctx.db.close();
