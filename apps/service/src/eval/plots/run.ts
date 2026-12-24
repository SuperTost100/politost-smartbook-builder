// Measures the check of function plots against their text (pipeline/plotCheck.ts) on the plots labelled in labels.json.
//
//   npm run eval:plots -- --before <smartbuilder.sqlite> [--after <smartbuilder.sqlite>] --out <folder>
//                         [--stage compare|full] [--half 0|1] [--only <texts in the file names, with commas>] [--parallel 6] [--run <name>]
//
// `--before` is a database with the plots as the model made them, and `--after` one with the plots corrected by hand: the
// corrected ones must pass. The first is copied into a folder of its own in <out>, so nothing is written to it. "compare" is
// the first call only, "full" adds the confirmation and the correction. Every answer is kept in that folder, in
// <run>.<stage>.jsonl, and a plot that has one is not asked again. The models are the ones the copied settings name for the roles checker and verifier.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { splitBlocks, type PlotSpec } from '@smartbuilder/content';
import { createContext } from '../../context.ts';
import { checkPlot, comparePlot, textAround, type Plot } from '../../pipeline/plotCheck.ts';
import { findSection, loadOutline, loadProject } from '../../pipeline/util.ts';

const fail = (why: string): never => { console.error(`${why}\nUsage: npm run eval:plots -- --before <sqlite> [--after <sqlite>] --out <folder> [--stage compare|full] [--half 0|1] [--only <text>] [--parallel <1 to 8>] [--run <name>]`); process.exit(2); };
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  const value = process.argv[i + 1];
  return i < 0 ? undefined : value && !value.startsWith('--') ? value : fail(`--${name} needs a value.`);
};
const [before, after, out] = [arg('before'), arg('after'), arg('out')];
if (!before || !out) throw fail('--before and --out are needed.');
for (const file of [before, after]) if (file && !existsSync(file)) fail(`There is no database at ${file}.`);
const stage = arg('stage') ?? 'compare';
const half = arg('half');
const only = arg('only');
const run = arg('run') ?? 'run';
const parallel = Number(arg('parallel') ?? 6);
if (stage !== 'compare' && stage !== 'full') fail(`--stage is compare or full, not ${stage}.`);
if (half !== undefined && half !== '0' && half !== '1') fail(`--half is 0 or 1, not ${half}.`);
if (!Number.isInteger(parallel) || parallel < 1 || parallel > 8) fail('--parallel is a whole number from 1 to 8.');

interface Case { id: string; file: string; expected: 'wrong' | 'right'; note: string; plot: Plot; nodeId: string; projectId: string }
interface Answer { id: string; asked: string; status: string; problems: string[]; plot?: Plot }

// A folder for each pair of databases, so the answers about one are never taken for answers about another.
// What a running service wrote last may be only in the write-ahead log beside the file, so that counts too.
const source = [before, `${before}-wal`].map((f) => statSync(f, { throwIfNoEntry: false })).map((s) => [s?.size, s?.mtimeMs]);
const work = join(out, createHash('sha256').update(JSON.stringify([realpathSync(before), source, after ? realpathSync(after) : ''])).digest('hex').slice(0, 8));
const dataDir = join(work, 'data');
mkdirSync(dataDir, { recursive: true });
const copy = join(dataDir, 'smartbuilder.sqlite');
if (!existsSync(copy)) {
  // A plain copy of the file would miss what a running service still has in its write-ahead log.
  const db = new DatabaseSync(before, { readOnly: true });
  try { db.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`); } finally { db.close(); }
}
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
  if ((half && halfOf(file) !== half) || (only && !only.split(',').some((part) => file.includes(part)))) continue;
  const row = ctx.db.get<Row>(SELECT, file);
  if (!row) { console.warn(`not in this database: ${file}`); continue; }
  const common = { file, nodeId: row.node_id, projectId: row.project_id };
  const note = labels.wrong[file];
  cases.push({ ...common, id: file, expected: note ? 'wrong' : 'right', note: note ?? '', plot: plotOf(row) });
  const fixed = note && !note.endsWith('missed by hand.') ? correctedRow(row.node_id, file) : undefined;
  if (fixed) cases.push({ ...common, id: `${file} (corrected)`, expected: 'right', note: '', plot: plotOf(fixed) });
}

const log = join(work, `${run}.${stage}.jsonl`);
const answers = new Map<string, Answer>(existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Answer).map((a) => [a.id, a]) : []);
// The plot itself is part of an answer's key: a corrected plot can change again in the same database.
const key = (c: Case) => createHash('sha256').update(JSON.stringify(c.plot)).digest('hex').slice(0, 12);
const answerOf = (c: Case) => { const a = answers.get(c.id); return a?.asked === key(c) ? a : undefined; };
const todo = cases.filter((c) => !answerOf(c));
console.log(`${cases.length} plots, ${todo.length} to ask. Answers in ${log}`);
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
        answer = { id: c.id, asked: key(c), status: problems.length ? 'wrong' : 'ok', problems };
      } else {
        const v = await checkPlot(ctx, place, c.plot);
        answer = { id: c.id, asked: key(c), status: v.status, problems: v.status === 'ok' ? [] : v.problems, ...(v.status === 'corrected' ? { plot: v.plot } : {}) };
      }
      answers.set(c.id, answer);
      appendFileSync(log, `${JSON.stringify(answer)}\n`);
    } catch (err) { console.warn(`${c.id}: ${err instanceof Error ? err.message : String(err)}`); }
  }
}));

const said = (c: Case) => { const a = answerOf(c); return a ? a.status !== 'ok' : null; };
const count = (list: Case[], flagged: boolean) => list.filter((c) => said(c) === flagged).length;
const answered = cases.filter(answerOf);
const missing = cases.length - answered.length;
const wrong = answered.filter((c) => c.expected === 'wrong');
const right = answered.filter((c) => c.expected === 'right' && !c.id.endsWith('(corrected)'));
const fixed = answered.filter((c) => c.id.endsWith('(corrected)'));
console.log(`\n${Math.round((Date.now() - started) / 1000)} s\nwrong plots found:            ${count(wrong, true)}/${wrong.length}\nright plots reported:         ${count(right, true)}/${right.length}\nhand-corrected ones reported: ${count(fixed, true)}/${fixed.length}`);
if (missing) { console.log(`INCOMPLETE: ${missing} of the ${cases.length} plots have no answer and are not counted. Run the command again to ask them.`); process.exitCode = 1; }
if (stage === 'full') console.log(`corrected and compared again: ${wrong.filter((c) => answers.get(c.id)?.status === 'corrected').length} of the ${count(wrong, true)} wrong plots found`);
for (const c of wrong.filter((x) => said(x) === false)) console.log(`\nMISSED ${c.file}\n  ${c.note}`);
for (const c of [...right, ...fixed].filter((x) => said(x))) console.log(`\nREPORTED ${c.id}\n  ${answers.get(c.id)!.problems.join('\n  ')}`);
ctx.db.close();
