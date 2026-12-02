// Scores where convert-boxes ends statements against a labelled set:
//   node --import tsx apps/service/src/eval/score-box-ends.ts --data-dir <copy of the data> [--set <json>]
//     [--samples claude/claude-sonnet-5-5/low,claude/claude-sonnet-5-5/low] [--third codex/gpt-6.1-sol/medium] [--answers <json>] [--rows <json>]
// The set (box-ends.json) names each statement by project, section, revision and label line, with the right end as a block
// number counted from the label's block (1), an optional second defensible end (alt) and the reason. Statements are read from
// the revision named, so the set keeps working after the books change. Each model answer is kept in the answers file by
// route, sample and prompt, so another combination of routes reuses the answers already paid for. Without --third the
// disagreements are not settled: they count as uncertain, which is all the score of wrong and unmarked ends needs.
// A worked example whose agreed end leaves room for a longer one gets the check of pipeline/boxConvert.ts (--no-check skips it).
// Use a copy of the data folder (npm run backup, then npm run restore): the calls are logged in its usage table.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { codeEnd, findStatements, settleEnd } from '@smartbuilder/content';
import type { Route } from '@smartbuilder/domain';
import { parseArgs, paths } from '../config.ts';
import { createContext } from '../context.ts';
import { askEnd, askExampleNext, BOX_END_ROUTES, boxEndQuestion, checkKey, combineReadings, decisionKey, exampleCheckQuestion, fileCache, needsExampleCheck, settle, type BoxEndQuestion, type ExampleNext } from '../pipeline/boxConvert.ts';
import { boxEndPrompt, exampleNextPrompt } from '../pipeline/prompts.ts';

export interface LabelledEnd {
  project: string;
  node: string;
  revision: string;
  /** Line of the label in the revision (0-based). */
  line: number;
  kind: string;
  label: string;
  /** The last block of the statement, counted from the label's block (1). */
  end: number;
  /** Another end a careful reader could defend. */
  alt?: number;
  reason: string;
  source: string;
}

export interface Scored {
  item: LabelledEnd;
  how: 'code' | 'agreement' | 'third' | 'unsettled';
  /** The end written, or null when the samples disagreed and no third route was given. */
  last: number | null;
  answers?: [number, number];
  /** The check of a worked example's agreed end: what it read the next block as. */
  next?: ExampleNext;
  uncertain: boolean;
  right: boolean;
}

const parseRoute = (s: string): Route => {
  const [provider, model, effort] = s.split('/');
  return { provider, model, ...(effort ? { effort } : {}) } as Route;
};
const routeName = (r: Route) => `${r.provider}/${r.model}${r.effort ? `/${r.effort}` : ''}`;

/** The score table: per kind, statements right (exactly or at the second end), wrong but marked uncertain, and wrong and unmarked. */
export function scoreTable(rows: Scored[]): string {
  const kinds = [...new Set(rows.map((r) => r.item.kind))].sort();
  const line = (name: string, rs: Scored[]) => {
    const exact = rs.filter((r) => r.last === r.item.end).length;
    const right = rs.filter((r) => r.right).length;
    const marked = rs.filter((r) => !r.right && r.uncertain).length;
    const unmarked = rs.filter((r) => !r.right && !r.uncertain).length;
    return `${name.padEnd(12)} ${String(rs.length).padStart(4)} ${String(rs.filter((r) => r.how === 'code').length).padStart(5)} ${String(exact).padStart(6)} ${String(right).padStart(6)} ${String(marked).padStart(7)} ${String(unmarked).padStart(9)} ${String(rs.filter((r) => r.uncertain).length).padStart(10)}`;
  };
  return [
    `${'kind'.padEnd(12)} ${'n'.padStart(4)} ${'code'.padStart(5)} ${'exact'.padStart(6)} ${'right'.padStart(6)} ${'marked'.padStart(7)} ${'unmarked'.padStart(9)} ${'uncertain'.padStart(10)}`,
    ...kinds.map((k) => line(k, rows.filter((r) => r.item.kind === k))),
    line('all', rows),
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const value = (name: string) => { const i = args.indexOf(`--${name}`); const v = i >= 0 ? args[i + 1] : undefined; return v && !v.startsWith('--') ? v : undefined; };
  const config = parseArgs(args);
  if (!existsSync(paths.db(config))) {
    console.error(`No database in ${config.dataDir}.`);
    process.exit(1);
  }
  const set: LabelledEnd[] = JSON.parse(readFileSync(value('set') ?? new URL('./box-ends.json', import.meta.url), 'utf8'));
  const samples = (value('samples') ?? 'claude/claude-sonnet-5-5/low,claude/claude-sonnet-5-5/low').split(',').map(parseRoute);
  if (samples.length !== 2) throw new Error('--samples takes two routes.');
  const third = value('third') ? parseRoute(value('third')!) : null;
  const shipped = JSON.stringify(samples) === JSON.stringify(BOX_END_ROUTES.samples) && !!third && JSON.stringify(third) === JSON.stringify(BOX_END_ROUTES.third);
  const answersPath = value('answers') ?? join(paths.scratch(config), 'box-ends-answers.json');
  const answers: Record<string, number | string> = existsSync(answersPath) ? JSON.parse(readFileSync(answersPath, 'utf8')) : {};
  const ctx = createContext(config);
  let calls = 0;
  /** An answer from the file, or a new call. The n-th sample of a route is its own answer, so two samples of one route are two calls. */
  const answer = async (projectId: string, q: BoxEndQuestion, route: Route, n: number, role: 'bulk' | 'reviewer', candidates?: [number, number]) => {
    const key = createHash('sha256').update(JSON.stringify({ prompt: boxEndPrompt({ ...q, ...(candidates ? { candidates } : {}) }), route: routeName(route), n })).digest('hex');
    if (answers[key] === undefined) {
      answers[key] = await askEnd(ctx, { projectId }, q, route, role, candidates);
      calls++;
      writeFileSync(answersPath, JSON.stringify(answers));
    }
    return answers[key] as number;
  };
  /** The check of a worked example's end, from the file or a new call. */
  const check = async (projectId: string, q: BoxEndQuestion, last: number, route: Route, n = 0): Promise<ExampleNext> => {
    const cq = exampleCheckQuestion(q, last);
    const key = createHash('sha256').update(JSON.stringify({ prompt: exampleNextPrompt(cq), route: routeName(route), ...(n ? { n } : {}) })).digest('hex');
    if (answers[key] === undefined) {
      answers[key] = await askExampleNext(ctx, { projectId }, cq, route);
      calls++;
      writeFileSync(answersPath, JSON.stringify(answers));
    }
    return answers[key] as ExampleNext;
  };
  const rows: Scored[] = new Array(set.length);
  let next = 0;
  try {
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < set.length) {
        const i = next++;
        const item = set[i];
        const rev = ctx.db.get<{ markdown: string }>('SELECT markdown FROM content_revisions WHERE id = ?', item.revision);
        if (!rev) throw new Error(`Revision ${item.revision} is not in this data folder.`);
        const language = ctx.db.get<{ language: string }>('SELECT language FROM projects WHERE id = ?', item.project)!.language;
        const found = findStatements(rev.markdown, language);
        const s = found.statements.find((x) => x.line === item.line);
        if (!s) throw new Error(`No statement at line ${item.line + 1} of revision ${item.revision} (${item.label}).`);
        const isRight = (last: number | null) => last === item.end || (item.alt !== undefined && last === item.alt);
        const byCode = codeEnd(found, s);
        if (byCode !== null) {
          const last = byCode - s.block + 1;
          rows[i] = { item, how: 'code', last, uncertain: false, right: isRight(last) };
          continue;
        }
        const { q, map } = boxEndQuestion(rev.markdown, language, found, s);
        // Answers count over the blocks of the question; the score counts over the section's blocks from the label (1).
        const label = (n: number) => settleEnd(found, s, map[n - 1]) - s.block + 1;
        const nth = (k: number) => samples.slice(0, k).filter((r) => routeName(r) === routeName(samples[k])).length;
        const [x, y] = await Promise.all(samples.map((route, k) => answer(item.project, q, route, nth(k), 'bulk')));
        if (x !== y && !third) {
          rows[i] = { item, how: 'unsettled', last: null, answers: [label(x), label(y)], uncertain: true, right: false };
          continue;
        }
        const r = await settle(x, y, (c) => answer(item.project, q, third!, 0, 'reviewer', c));
        // The check reads the block after the end the box gets, as decideEnd does.
        const settled = map.indexOf(settleEnd(found, s, map[r.last - 1])) + 1;
        const readings = needsExampleCheck(q, settled, r.uncertain) && !args.includes('--no-check') ? await Promise.all([0, 1].map((n) => check(item.project, q, settled, samples[0], n))) : undefined;
        const read: ExampleNext | undefined = readings && combineReadings(readings[0], readings[1]);
        // With the routes convert-boxes uses, the decision also goes into the book's decision cache, so the command reuses it.
        if (shipped && third) {
          const cache = fileCache(join(config.dataDir, 'convert-boxes', `${item.project}.json`));
          cache.set(decisionKey(q, BOX_END_ROUTES), { last: r.last, how: r.how, answers: [x, y], uncertain: r.uncertain });
          readings?.forEach((x, n) => cache.set(checkKey(exampleCheckQuestion(q, settled), BOX_END_ROUTES.samples[0], n), x));
        }
        const last = label(r.last);
        rows[i] = { item, how: r.how, last, answers: [label(x), label(y)], ...(read ? { next: read } : {}), uncertain: r.uncertain || (read !== undefined && read !== 'new'), right: isRight(last) };
      }
    }));
  } finally {
    ctx.db.close();
  }
  if (value('rows')) writeFileSync(value('rows')!, JSON.stringify(rows, null, 1));
  console.log(`Samples: ${samples.map(routeName).join(' + ')}${third ? `, third: ${routeName(third)}` : ', no third route'}. New calls: ${calls}.\n`);
  console.log(scoreTable(rows));
  const uncertain = rows.filter((r) => r.uncertain).length;
  console.log(`\nUncertain: ${uncertain} of ${rows.length} (${((100 * uncertain) / rows.length).toFixed(1)}%).`);
  const bad = rows.filter((r) => !r.right && !r.uncertain);
  if (bad.length) console.log('\nWrong and not marked uncertain:');
  for (const r of bad) console.log(`  ${r.item.kind.padEnd(11)} answered ${r.last}, labelled ${r.item.end}${r.item.alt ? ` (or ${r.item.alt})` : ''}: ${r.item.label.slice(0, 60)}\n${''.padEnd(14)}${r.item.reason}`);
  const marked = rows.filter((r) => r.uncertain);
  if (marked.length) console.log('\nUncertain:');
  for (const r of marked) console.log(`  ${r.item.kind.padEnd(11)} answers ${r.answers!.join(' and ')}${r.last !== null ? `, settled ${r.last}` : ''}${r.next ? `, next block read as ${r.next}` : ''}, labelled ${r.item.end}${r.item.alt ? ` (or ${r.item.alt})` : ''}: ${r.item.label.slice(0, 60)}`);
}
