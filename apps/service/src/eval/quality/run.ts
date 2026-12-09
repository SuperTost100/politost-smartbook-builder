// The quality round's evaluation: runs what is missing from the cache, then writes Q/report-<split>.md and .json.
//   npm run eval:quality -- --split test|dev [--arms new,current,human-it,textbook] [--judges gpt,gemini,qwen,claude]
//     [--layers jury,novice,metrics] [--items id,id] [--dry-run] [--report-only] [--q <dir>]
// --report-only writes the report from the cached answers without calling any model.
// The first arm is the candidate; the jury compares it with each of the others. The novice layer uses the families of
// --judges that have a novice model (gemini, qwen, grok). Grok is off by default. Only items whose arm files exist are run.
// The local model (qwen) needs our Ollama on 127.0.0.1:11435: ~/.local/ollama/start.sh, then stop.sh.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ARMS, DEFAULT_Q, TEXTBOOK_PARTIAL, armSource, loadContexts, loadManifest, normalisedPath, type Arm, type Item } from './items.ts';
import { CRITERION_KEYS, JURY_PROMPT_VERSION, VerdictSchema, juryPrompt, type Verdict } from './jury.ts';
import { textMetrics, type TextMetrics } from './metrics.ts';
import { JUDGES, NOVICES, PARALLEL, QuotaError, askCached, funnelCaller, hashKey, readCache, runLimited, type Caller, type Family, type ModelSpec } from './models.ts';
import { writeNormalised } from './normalise.ts';
import { NOVICE_PROMPT_VERSION, NOVICE_RUNS, StuckSchema, novicePrompt, quoteMatchRate, type StuckAnswer } from './novice.ts';
import { POOLED, compare, metricsByArm, noviceByArm, passBar, studentComparisons, studentLead, type ComparisonResult, type JuryRecord, type NoviceRecord } from './report.ts';

const LAYERS = ['jury', 'novice', 'metrics'] as const;
type Layer = (typeof LAYERS)[number];
const FAMILIES: Family[] = ['gpt', 'gemini', 'qwen', 'grok', 'claude'];
const DEFAULT_JUDGES: Family[] = ['gpt', 'gemini', 'qwen', 'claude'];

export interface Options { q: string; split: 'dev' | 'test'; arms: Arm[]; judges: Family[]; layers: Layer[]; items: string[] | null; dryRun: boolean; reportOnly: boolean }

export function parseOptions(argv: string[]): Options {
  const value = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const list = <T extends string>(name: string, allowed: readonly T[], fallback: readonly T[]): T[] => {
    const raw = value(name);
    if (!raw) return [...fallback];
    const xs = raw.split(',').map((s) => s.trim()).filter(Boolean);
    const bad = xs.filter((x) => !allowed.includes(x as T));
    if (bad.length) throw new Error(`--${name}: unknown ${bad.join(', ')} (allowed: ${allowed.join(', ')}).`);
    return xs as T[];
  };
  const split = value('split');
  if (split !== 'dev' && split !== 'test') throw new Error('--split dev|test is required.');
  const arms = list('arms', ARMS, ARMS);
  if (arms.length < 1) throw new Error('--arms needs at least one arm.');
  return { q: value('q') ?? DEFAULT_Q, split, arms, judges: list('judges', FAMILIES, DEFAULT_JUDGES), layers: list('layers', LAYERS, LAYERS), items: value('items')?.split(',') ?? null, dryRun: argv.includes('--dry-run'), reportOnly: argv.includes('--report-only') };
}

interface Job<T> { layer: 'jury' | 'novice'; spec: ModelSpec; dir: string; key: string; prompt: string; label: string; meta: Record<string, unknown>; schema: import('zod').ZodType<T> }

function buildJobs(o: Options, items: Item[], texts: Map<string, Map<Arm, string>>, contexts: ReturnType<typeof loadContexts>, assumeNew: boolean) {
  const jobs: Job<unknown>[] = [];
  const [candidate, ...others] = o.arms;
  // The plan for a split counts the `new` arm as present; the baselines count only where their files exist.
  const text = (item: Item, arm: Arm) => texts.get(item.id)?.get(arm) ?? (assumeNew && arm === 'new' ? '(new arm to come)' : undefined);
  for (const item of items) {
    const ctx = contexts.items[item.id];
    if (!ctx) continue;
    if (o.layers.includes('jury')) {
      for (const other of others) {
        const a = text(item, candidate);
        const b = text(item, other);
        if (a === undefined || b === undefined) continue;
        for (const family of o.judges) {
          const spec = JUDGES[family];
          for (const candidateIsA of [true, false]) {
            const prompt = candidateIsA ? juryPrompt(item, ctx, a, b) : juryPrompt(item, ctx, b, a);
            jobs.push({ layer: 'jury', spec, dir: join(o.q, 'jury'), key: hashKey([family, spec.model, spec.effort, JURY_PROMPT_VERSION, prompt]), prompt, label: `jury ${family} ${item.id} ${candidate}${candidateIsA ? '>' : '<'}${other}`, meta: { item: item.id, candidate, other, candidateIsA }, schema: VerdictSchema });
          }
        }
      }
    }
    if (o.layers.includes('novice')) {
      for (const arm of o.arms) {
        const t = text(item, arm);
        if (t === undefined) continue;
        for (const family of o.judges) {
          const spec = NOVICES[family];
          if (!spec) continue;
          const prompt = novicePrompt(item, ctx, t);
          for (let run = 1; run <= NOVICE_RUNS; run++) {
            jobs.push({ layer: 'novice', spec, dir: join(o.q, 'novice'), key: hashKey([family, spec.model, spec.effort, NOVICE_PROMPT_VERSION, prompt, run]), prompt, label: `novice ${family} ${item.id} ${arm} #${run}`, meta: { item: item.id, arm, run }, schema: StuckSchema });
          }
        }
      }
    }
  }
  return jobs;
}

function countByModel(jobs: Job<unknown>[]): string[] {
  const counts = new Map<string, number>();
  for (const j of jobs) counts.set(`${j.layer} ${j.spec.provider}/${j.spec.model} (${j.spec.effort})`, (counts.get(`${j.layer} ${j.spec.provider}/${j.spec.model} (${j.spec.effort})`) ?? 0) + 1);
  return [...counts.entries()].map(([k, n]) => `  ${k}: ${n}`);
}

export async function run(o: Options, call: Caller | null = null) {
  const all = loadManifest(o.q);
  const norm = writeNormalised(o.q, all);
  const contexts = loadContexts(o.q);
  const items = all.filter((i) => i.split === o.split && (!o.items || o.items.includes(i.id)));
  const texts = new Map<string, Map<Arm, string>>();
  for (const item of items) {
    const m = new Map<Arm, string>();
    for (const arm of ARMS) if (armSource(o.q, arm, item)) m.set(arm, readFileSync(normalisedPath(o.q, arm, item), 'utf8'));
    texts.set(item.id, m);
  }
  const jobs = buildJobs(o, items, texts, contexts, false);
  const missing = jobs.filter((j) => !readCache(j.dir, j.key));
  console.log(`${o.split}: ${items.length} items; normalised files ${norm.written} written, ${norm.unchanged} unchanged; ${jobs.length} model answers needed, ${missing.length} not cached.`);
  if (o.dryRun) {
    console.log('Calls to make now (arm files present, not cached):');
    console.log(countByModel(missing).join('\n') || '  none');
    console.log(`Calls for the whole ${o.split} split once the new arm exists (baselines as they are, cache ignored):`);
    console.log(countByModel(buildJobs(o, items, texts, contexts, true)).join('\n') || '  none');
    return null;
  }
  const errors: string[] = [];
  if (missing.length && !o.reportOnly) {
    const caller = call ?? funnelCaller();
    const blocked = new Set<string>();
    let done = 0;
    const results = await runLimited(missing.map((j) => ({
      key: j.spec.provider,
      run: async () => {
        if (blocked.has(j.spec.provider)) throw new QuotaError(`${j.spec.provider} reported its usage limit earlier; skipped`);
        const started = Date.now();
        try {
          await askCached({ call: caller, dir: j.dir, key: j.key, spec: j.spec, prompt: j.prompt, schema: j.schema, meta: j.meta });
          console.log(`[${++done}/${missing.length}] ${j.label} ok (${Math.round((Date.now() - started) / 1000)} s)`);
        } catch (err) {
          if (err instanceof QuotaError) blocked.add(j.spec.provider);
          console.log(`[${++done}/${missing.length}] ${j.label} FAILED: ${err instanceof Error ? err.message : String(err)}`);
          throw err;
        }
      },
    })), PARALLEL);
    results.forEach((r, i) => {
      if (r.status === 'rejected') errors.push(`${missing[i].label}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
    });
  }
  const report = buildReport(o, items, texts, contexts.booksCommit, jobs, errors);
  writeFileSync(join(o.q, `report-${o.split}.json`), `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(join(o.q, `report-${o.split}.md`), renderMarkdown(report));
  console.log(`Wrote ${join(o.q, `report-${o.split}.md`)} and .json.${errors.length ? ` ${errors.length} calls failed.` : ''}`);
  return report;
}

type Report = ReturnType<typeof buildReport>;

function buildReport(o: Options, items: Item[], texts: Map<string, Map<Arm, string>>, booksCommit: string, jobs: Job<unknown>[], errors: string[]) {
  const [candidate, ...others] = o.arms;
  const metrics = new Map<string, Map<Arm, TextMetrics>>();
  for (const [id, m] of texts) metrics.set(id, new Map([...m.entries()].map(([arm, t]) => [arm, textMetrics(t)])));
  const words = (item: string, arm: Arm) => metrics.get(item)!.get(arm)!.words;

  const juryRecords: JuryRecord[] = [];
  const noviceRecords: NoviceRecord[] = [];
  for (const j of jobs) {
    const hit = readCache<unknown>(j.dir, j.key);
    if (!hit) continue;
    if (j.layer === 'jury') {
      juryRecords.push({ item: j.meta.item as string, other: j.meta.other as Arm, family: j.spec.family, candidateIsA: j.meta.candidateIsA as boolean, verdict: hit.value as Verdict });
    } else {
      const answer = hit.value as StuckAnswer;
      const kinds: Record<string, number> = {};
      for (const s of answer.stuck) kinds[s.kind] = (kinds[s.kind] ?? 0) + 1;
      const text = texts.get(j.meta.item as string)!.get(j.meta.arm as Arm)!;
      noviceRecords.push({ item: j.meta.item as string, arm: j.meta.arm as Arm, family: j.spec.family, run: j.meta.run as number, stuck: answer.stuck.length, quoteMatch: quoteMatchRate(answer, text), kinds });
    }
  }
  const unanswered = jobs.filter((j) => !readCache(j.dir, j.key)).length;

  const comparisons: ComparisonResult[] = o.layers.includes('jury') ? others.map((other) => compare(candidate, other, juryRecords, words, o.judges)) : [];
  const textbookFull = o.layers.includes('jury') && others.includes('textbook')
    ? compare(candidate, 'textbook', juryRecords.filter((r) => !TEXTBOOK_PARTIAL.has(r.item)), words, o.judges)
    : null;
  const novice = o.layers.includes('novice') ? noviceByArm(noviceRecords, words) : [];
  const metricRows = o.layers.includes('metrics') ? metricsByArm(metrics, o.arms) : [];

  // Pass-bar numbers on the items both arms have.
  const commonItems = (other: Arm, has: (item: string, arm: Arm) => boolean) => new Set(items.map((i) => i.id).filter((id) => has(id, candidate) && has(id, other)));
  const pairOf = <T extends { arm: Arm }>(rows: T[], f: (r: T) => number) => {
    const c = rows.find((r) => r.arm === candidate);
    return (other: Arm) => {
      const r = rows.find((x) => x.arm === other);
      return c && r ? { cand: f(c), other: f(r) } : null;
    };
  };
  const noviceCommon = new Map<Arm, { cand: number; other: number } | null>();
  const gulpCommon = new Map<Arm, { cand: number; other: number } | null>();
  const studentsCommon = new Map<Arm, number | null>();
  const studentsPath = join(o.q, 'students/scores.json');
  const students: unknown = existsSync(studentsPath) ? JSON.parse(readFileSync(studentsPath, 'utf8')) : null;
  for (const other of others) {
    if (o.layers.includes('novice')) {
      const common = commonItems(other, (id, arm) => noviceRecords.some((r) => r.item === id && r.arm === arm));
      noviceCommon.set(other, common.size ? pairOf(noviceByArm(noviceRecords, words, common), (r) => r.per1000)(other) : null);
    }
    if (o.layers.includes('metrics')) {
      const common = commonItems(other, (id, arm) => texts.get(id)?.has(arm) ?? false);
      gulpCommon.set(other, common.size ? pairOf(metricsByArm(metrics, [candidate, other], common), (r) => r.gulpease)(other) : null);
    }
    studentsCommon.set(other, studentLead(students, candidate, other));
  }
  const bar = passBar({ candidate, families: o.judges.filter((f) => f !== 'claude'), comparisons, textbookFull, novice: noviceCommon, gulpease: gulpCommon, students: studentsCommon });

  return {
    split: o.split,
    at: new Date().toISOString(),
    booksCommit,
    candidate,
    arms: o.arms,
    judges: o.judges.map((f) => JUDGES[f]),
    novices: o.judges.flatMap((f) => (NOVICES[f] ? [NOVICES[f]] : [])),
    promptVersions: { jury: JURY_PROMPT_VERSION, novice: NOVICE_PROMPT_VERSION },
    items: items.map((i) => ({ id: i.id, arms: [...(texts.get(i.id)?.keys() ?? [])] })),
    unanswered,
    errors,
    jury: comparisons,
    textbookFull,
    novice,
    metrics: metricRows,
    metricsPerItem: Object.fromEntries([...metrics.entries()].map(([id, m]) => [id, Object.fromEntries(m)])),
    students: students ? studentComparisons(students) : null,
    passBar: bar,
  };
}

const pct = (x: number) => (Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : '–');
const f1 = (x: number | null) => (x !== null && Number.isFinite(x) ? x.toFixed(1) : '–');

function renderMarkdown(r: Report): string {
  const out: string[] = [];
  out.push(`# Quality round: ${r.split} split`, '');
  if (r.split === 'dev') out.push('The dev split is a smoke test of the harness, never evidence (PROTOCOL.md).', '');
  out.push(`Generated ${r.at}. Current arm from politost-books ${r.booksCommit}. Candidate arm: \`${r.candidate}\`, against ${r.arms.slice(1).map((a) => `\`${a}\``).join(', ') || 'nothing'}. Prompts: ${r.promptVersions.jury}, ${r.promptVersions.novice}.`, '');
  out.push(`Items: ${r.items.length}. ${r.items.map((i) => `${i.id} (${i.arms.join(', ') || 'no arms'})`).join('; ')}.`, '');
  if (r.unanswered) out.push(`${r.unanswered} model answers are still missing (failed or not run); the numbers below use what is cached.`, '');

  out.push('## Layer 1: jury', '');
  out.push(`Judges: ${r.judges.map((j) => `${j.family} = ${j.provider}/${j.model} (${j.effort})`).join(', ')}. Win rate counts a tie as half; both orders of a pair are averaged, so a verdict that flips with the order counts as a tie. Interval: 95% bootstrap over items (10,000 resamples, fixed seed). "Pooled" is every judge but Claude (${r.judges.filter((j) => j.family !== 'claude').map((j) => j.family).join(', ')}); Claude is reported apart and never pooled. Length-controlled: logistic regression of the score on the log word-count ratio, read at ratio 1.`, '');
  for (const c of r.jury) {
    out.push(`### \`${c.candidate}\` against \`${c.other}\``, '');
    if (!c.rows.length) {
      out.push('No verdicts.', '');
      continue;
    }
    out.push('| Judge | Items | Win rate | 95% interval | Order flips | Length ratio | Length-controlled |', '|---|---|---|---|---|---|---|');
    for (const x of c.rows) out.push(`| ${x.family === POOLED ? '**pooled**' : x.family} | ${x.items} | ${pct(x.winRate)} | ${pct(x.lo)} – ${pct(x.hi)} | ${pct(x.flipRate)} | ${x.lengthRatio.toFixed(2)} | ${pct(x.lengthControlled)} |`);
    out.push('', `| Judge | ${CRITERION_KEYS.join(' | ')} |`, `|---|${CRITERION_KEYS.map(() => '---').join('|')}|`);
    for (const x of c.rows) out.push(`| ${x.family === POOLED ? '**pooled**' : x.family} | ${CRITERION_KEYS.map((k) => pct(x.criteria[k])).join(' | ')} |`);
    out.push('');
  }
  if (r.textbookFull?.rows.length) {
    out.push('### `' + r.candidate + '` against `textbook`, items whose textbook match is not partial (sensitivity)', '');
    out.push('| Judge | Items | Win rate | 95% interval | Order flips | Length ratio | Length-controlled |', '|---|---|---|---|---|---|---|');
    for (const x of r.textbookFull.rows) out.push(`| ${x.family === POOLED ? '**pooled**' : x.family} | ${x.items} | ${pct(x.winRate)} | ${pct(x.lo)} – ${pct(x.hi)} | ${pct(x.flipRate)} | ${x.lengthRatio.toFixed(2)} | ${pct(x.lengthControlled)} |`);
    out.push('');
  }
  if (!r.jury.length) out.push('Not run.', '');

  out.push('## Layer 2: novice reader', '');
  out.push(`Readers: ${r.novices.map((n) => `${n.family} = ${n.provider}/${n.model} (${n.effort})`).join(', ') || 'none'}, two runs each. Words: prose words plus one per formula. "Quotes found" is the share of stuck points whose quote is in the text.`, '');
  if (r.novice.length) {
    out.push('| Arm | Items | Stuck per 1,000 words | Stuck per section | By reader (per 1,000 words) | Quotes found |', '|---|---|---|---|---|---|');
    for (const n of r.novice) out.push(`| ${n.arm} | ${n.items} | ${f1(n.per1000)} | ${f1(n.perSection)} | ${Object.entries(n.byFamily).map(([f, v]) => `${f} ${f1(v ?? null)}`).join(', ')} | ${n.quoteMatch === null ? '–' : pct(n.quoteMatch)} |`);
    out.push('', '| Arm | ' + ['undefined-term', 'skipped-step', 'unmotivated', 'ambiguous', 'dense', 'notation'].join(' | ') + ' |', '|---|---|---|---|---|---|---|');
    for (const n of r.novice) out.push(`| ${n.arm} | ${['undefined-term', 'skipped-step', 'unmotivated', 'ambiguous', 'dense', 'notation'].map((k) => f1(n.kinds[k] ?? 0)).join(' | ')} |`);
    out.push('', 'The kind table gives the mean stuck points of each kind per reading.', '');
  } else out.push('Not run.', '');

  out.push('## Layer 3: small students', '');
  if (r.students?.length) {
    out.push('From `students/scores.json`: points of the first arm above the second on the counted questions (100 × accuracy difference).', '', '| Pair | Pooled | By student |', '|---|---|---|');
    for (const c of r.students) out.push(`| ${c.pair} | ${f1(c.pooled)} | ${Object.entries(c.byModel).map(([m, v]) => `${m} ${f1(v)}`).join(', ')} |`);
    out.push('');
  } else out.push('No comparisons in `students/scores.json` yet.', '');

  out.push('## Layer 4: metrics', '');
  if (r.metrics.length) {
    out.push('Means over the items each arm has. Gulpease on the prose with maths, code and labels removed.', '', '| Arm | Items | Words | Gulpease | Sentences over 40 words | Worked examples |', '|---|---|---|---|---|---|');
    for (const m of r.metrics) out.push(`| ${m.arm} | ${m.items} | ${Math.round(m.words)} | ${f1(m.gulpease)} | ${pct(m.longSentences)} | ${f1(m.examples)} |`);
    out.push('');
  } else out.push('Not run.', '');

  out.push('## Pass bar', '');
  if (r.candidate !== 'new') out.push(`The candidate here is \`${r.candidate}\`, not \`new\`: these lines only exercise the harness.`, '');
  out.push('| Bar | Result | Numbers |', '|---|---|---|');
  for (const l of r.passBar) out.push(`| ${l.bar} | ${l.status} | ${l.detail} |`);
  out.push('', 'Novice and Gulpease lines compare the two arms on the items both have.', '');
  if (r.errors.length) out.push('## Failed calls', '', ...r.errors.map((e) => `- ${e}`), '');
  return `${out.join('\n').trim()}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  run(parseOptions(process.argv.slice(2))).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
