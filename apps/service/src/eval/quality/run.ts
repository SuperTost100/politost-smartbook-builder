// The quality round's evaluation: runs what is missing from the cache, then writes Q/report-<split>.md and .json.
//   npm run eval:quality -- --split test|dev [--arms new,current,human-it,textbook] [--judges gpt,gemini,qwen,claude]
//     [--readers gpt,qwen,haiku] [--layers jury,novice,metrics] [--prompt standard|open] [--control] [--items id,id] [--dry-run] [--report-only] [--q <dir>]
// --report-only writes the report from the cached answers without calling any model.
// The first arm is the candidate; the jury compares it with each of the others. The novice layer reads with --readers
// (gpt, gemini, qwen, grok, haiku; default gpt,qwen,haiku). Haiku is the writer's family and is reported apart. Grok is
// off by default; Gemini's weekly quota is out. Only items whose arm files exist are run.
// --prompt open runs the open jury prompt instead (jury only). --control runs the negative control instead: `current`
// against `human-it` and `textbook` with the standard prompt. Both default to the judges gpt and claude.
// The report always shows every cached verdict of every variant, whichever of them this run called.
// The local model (qwen) needs our Ollama on 127.0.0.1:11435: ~/.local/ollama/start.sh, then stop.sh.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ARMS, CANDIDATE_ARMS, DEFAULT_Q, TEXTBOOK_PARTIAL, armSource, loadContexts, loadManifest, normalisedPath, type Arm, type Item } from './items.ts';
import { CRITERION_KEYS, JURY_PROMPT_VERSION, OPEN_PROMPT_VERSION, OpenVerdictSchema, VerdictSchema, juryPrompt, openJuryPrompt, type Criterion, type OpenVerdict, type Verdict, type Winner } from './jury.ts';
import { textMetrics, type TextMetrics } from './metrics.ts';
import { JUDGES, NOVICES, PARALLEL, QuotaError, WRITER_FAMILY_READERS, askCached, funnelCaller, hashKey, readCache, runLimited, type Caller, type Family, type ModelSpec, type Reader } from './models.ts';
import { writeNormalised } from './normalise.ts';
import { NOVICE_PROMPT_VERSION, NOVICE_RUNS, StuckSchema, foundQuotes, novicePrompt, quoteMatchRate, type StuckAnswer } from './novice.ts';
import { POOLED, SIMILAR_LENGTH, compare, correctnessRow, metricsByArm, noviceByArm, passBar, studentComparisons, studentLead, studentsSplit, matchedNovice, type ComparisonResult, type CorrectnessRow, type JuryRecord, type NovicePair, type NoviceRecord, type PromptVariant } from './report.ts';

const LAYERS = ['jury', 'novice', 'metrics'] as const;
type Layer = (typeof LAYERS)[number];
const FAMILIES: Family[] = ['gpt', 'gemini', 'qwen', 'grok', 'claude'];
const DEFAULT_JUDGES: Family[] = ['gpt', 'gemini', 'qwen', 'claude'];
const SIDE_JUDGES: Family[] = ['gpt', 'claude'];
const READERS: Reader[] = ['gpt', 'gemini', 'qwen', 'grok', 'haiku'];
const DEFAULT_READERS: Reader[] = ['gpt', 'qwen', 'haiku'];
const PROMPTS: PromptVariant[] = ['standard', 'open'];
/** The negative control: a builder text against the human baselines, to show the jury does not favour any builder text. */
const CONTROL = { candidate: 'current' as Arm, others: ['human-it', 'textbook'] as Arm[] };

export interface Options { q: string; split: 'dev' | 'test'; arms: Arm[]; judges: Family[]; readers: Reader[]; layers: Layer[]; prompt: PromptVariant; control: boolean; items: string[] | null; dryRun: boolean; reportOnly: boolean }

export function parseOptions(argv: string[]): Options {
  const value = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    if (i < 0) return undefined;
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--')) throw new Error(`--${name} needs a value.`);
    return v;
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
  const arms = list('arms', ARMS, ['new', 'current', 'human-it', 'textbook']);
  if (arms.length < 1) throw new Error('--arms needs at least one arm.');
  const prompt = (value('prompt') ?? 'standard') as PromptVariant;
  if (!PROMPTS.includes(prompt)) throw new Error('--prompt standard|open.');
  const control = argv.includes('--control');
  const side = control || prompt === 'open';
  return { q: value('q') ?? DEFAULT_Q, split, arms, judges: list('judges', FAMILIES, side ? SIDE_JUDGES : DEFAULT_JUDGES), readers: list('readers', READERS, DEFAULT_READERS), layers: list('layers', LAYERS, LAYERS), prompt, control, items: value('items')?.split(',') ?? null, dryRun: argv.includes('--dry-run'), reportOnly: argv.includes('--report-only') };
}

interface Job<T> { layer: 'jury' | 'novice'; spec: ModelSpec; dir: string; key: string; prompt: string; label: string; meta: Record<string, unknown>; schema: import('zod').ZodType<T> }

/** One set of model answers: the jury of a candidate against other arms with one prompt, and the novice readings. */
interface Plan { candidate: Arm; others: Arm[]; prompt: PromptVariant; juryFamilies: Family[]; noviceFamilies: Reader[]; noviceArms: Arm[] }

function buildJobs(q: string, items: Item[], texts: Map<string, Map<Arm, string>>, contexts: ReturnType<typeof loadContexts>, assumeNew: boolean, plan: Plan) {
  const jobs: Job<unknown>[] = [];
  // The plan for a split counts the pipeline's arms as present; the baselines count only where their files exist.
  const text = (item: Item, arm: Arm) => texts.get(item.id)?.get(arm) ?? (assumeNew && CANDIDATE_ARMS.includes(arm) ? '(new arm to come)' : undefined);
  const open = plan.prompt === 'open';
  for (const item of items) {
    const ctx = contexts.items[item.id];
    if (!ctx) continue;
    for (const other of plan.others) {
      const a = text(item, plan.candidate);
      const b = text(item, other);
      if (a === undefined || b === undefined) continue;
      for (const family of plan.juryFamilies) {
        const spec = JUDGES[family];
        for (const candidateIsA of [true, false]) {
          const [x, y] = candidateIsA ? [a, b] : [b, a];
          const prompt = open ? openJuryPrompt(item, ctx, x, y) : juryPrompt(item, ctx, x, y);
          // The standard key is unchanged from the first runs, so their cached verdicts still count.
          const key = hashKey([family, spec.model, spec.effort, open ? OPEN_PROMPT_VERSION : JURY_PROMPT_VERSION, prompt]);
          jobs.push({ layer: 'jury', spec, dir: join(q, 'jury'), key, prompt, label: `jury${open ? '-open' : ''} ${family} ${item.id} ${plan.candidate}${candidateIsA ? '>' : '<'}${other}`, meta: { item: item.id, candidate: plan.candidate, other, candidateIsA, prompt: plan.prompt }, schema: open ? OpenVerdictSchema : VerdictSchema });
        }
      }
    }
    for (const arm of plan.noviceArms) {
      const t = text(item, arm);
      if (t === undefined) continue;
      for (const family of plan.noviceFamilies) {
        const spec = NOVICES[family];
        if (!spec) continue;
        const prompt = novicePrompt(item, ctx, t);
        for (let run = 1; run <= NOVICE_RUNS; run++) {
          jobs.push({ layer: 'novice', spec, dir: join(q, 'novice'), key: hashKey([family, spec.model, spec.effort, NOVICE_PROMPT_VERSION, prompt, run]), prompt, label: `novice ${family} ${item.id} ${arm} #${run}`, meta: { item: item.id, arm, run }, schema: StuckSchema });
        }
      }
    }
  }
  return jobs;
}

/** What this run calls. */
function runPlan(o: Options): Plan {
  const jury = o.layers.includes('jury') ? o.judges : [];
  if (o.control) return { ...CONTROL, prompt: 'standard', juryFamilies: jury, noviceFamilies: [], noviceArms: [] };
  const [candidate, ...others] = o.arms;
  const novice = o.prompt === 'standard' && o.layers.includes('novice') ? o.readers : [];
  return { candidate, others, prompt: o.prompt, juryFamilies: jury, noviceFamilies: novice, noviceArms: o.arms };
}

/** What the report reads from the cache: every family, every variant. `expected` are the families whose missing answers it counts. */
function reportPlans(o: Options) {
  const [candidate, ...others] = o.arms;
  const standardRun = !o.control && o.prompt === 'standard';
  const none = { noviceFamilies: [] as Reader[], noviceArms: [] as Arm[] };
  const expect = (jury: Family[], novice: Reader[] = []) => ({ jury, novice, all: [...jury, ...novice.filter((r) => !(jury as string[]).includes(r))] });
  return {
    main: { plan: { candidate, others, prompt: 'standard', juryFamilies: FAMILIES, noviceFamilies: READERS, noviceArms: o.arms } as Plan, expected: expect(standardRun ? o.judges : DEFAULT_JUDGES, standardRun ? o.readers : DEFAULT_READERS) },
    open: { plan: { candidate, others, prompt: 'open', juryFamilies: FAMILIES, ...none } as Plan, expected: expect(!o.control && o.prompt === 'open' ? o.judges : SIDE_JUDGES) },
    control: { plan: { ...CONTROL, prompt: 'standard', juryFamilies: FAMILIES, ...none } as Plan, expected: expect(o.control ? o.judges : SIDE_JUDGES) },
  };
}

function countByModel(jobs: Job<unknown>[]): string[] {
  const counts = new Map<string, number>();
  for (const j of jobs) {
    const k = `${j.layer}${j.label.startsWith('jury-open') ? ' (open prompt)' : ''} ${j.spec.provider}/${j.spec.model} (${j.spec.effort})`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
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
  const noContext = items.filter((i) => !contexts.items[i.id]).map((i) => i.id);
  if (noContext.length) console.warn(`No context in context.json for ${noContext.join(', ')}: no model calls for them (rerun eval:quality:current).`);
  const plan = runPlan(o);
  const jobs = buildJobs(o.q, items, texts, contexts, false, plan);
  const missing = jobs.filter((j) => !readCache(j.dir, j.key));
  console.log(`${o.split}: ${items.length} items; normalised files ${norm.written} written, ${norm.unchanged} unchanged; ${jobs.length} model answers needed, ${missing.length} not cached.`);
  if (o.dryRun) {
    console.log('Calls to make now (arm files present, not cached):');
    console.log(countByModel(missing).join('\n') || '  none');
    console.log(`Calls for the whole ${o.split} split once the new arm exists (baselines as they are, cache ignored):`);
    console.log(countByModel(buildJobs(o.q, items, texts, contexts, true, plan)).join('\n') || '  none');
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
  const report = buildReport(o, all, items, texts, contexts, errors);
  writeFileSync(join(o.q, `report-${o.split}.json`), `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(join(o.q, `report-${o.split}.md`), renderMarkdown(report));
  console.log(`Wrote ${join(o.q, `report-${o.split}.md`)} and .json.${errors.length ? ` ${errors.length} calls failed.` : ''}`);
  return report;
}

type Report = ReturnType<typeof buildReport>;

function juryRecord(j: Job<unknown>, value: unknown): JuryRecord {
  const base = { item: j.meta.item as string, candidate: j.meta.candidate as Arm, other: j.meta.other as Arm, family: j.spec.family as Family, candidateIsA: j.meta.candidateIsA as boolean, prompt: j.meta.prompt as PromptVariant };
  if (base.prompt === 'open') {
    const v = value as OpenVerdict;
    return { ...base, overall: v.winner, criteria: {}, reason: v.reason };
  }
  const v = value as Verdict;
  return { ...base, overall: v.overall, criteria: Object.fromEntries(CRITERION_KEYS.map((k) => [k, v.criteria[k].winner])) as Record<Criterion, Winner>, reason: v.reason ?? null };
}

function buildReport(o: Options, manifest: Item[], items: Item[], texts: Map<string, Map<Arm, string>>, contexts: ReturnType<typeof loadContexts>, errors: string[]) {
  const [candidate, ...others] = o.arms;
  const metrics = new Map<string, Map<Arm, TextMetrics>>();
  for (const [id, m] of texts) metrics.set(id, new Map([...m.entries()].map(([arm, t]) => [arm, textMetrics(t)])));
  const words = (item: string, arm: Arm) => metrics.get(item)!.get(arm)!.words;

  const plans = reportPlans(o);
  const juryRecords: JuryRecord[] = [];
  const noviceRecords: NoviceRecord[] = [];
  const missing: Record<string, { missing: number; of: number; families: string[] }> = {};
  for (const [name, { plan, expected }] of Object.entries(plans)) {
    const jobs = buildJobs(o.q, items, texts, contexts, false, plan);
    const counted = jobs.filter((j) => (j.layer === 'jury' ? (expected.jury as string[]) : (expected.novice as string[])).includes(j.spec.family));
    missing[name] = { missing: counted.filter((j) => !readCache(j.dir, j.key)).length, of: counted.length, families: expected.all };
    for (const j of jobs) {
      const hit = readCache<unknown>(j.dir, j.key);
      if (!hit) continue;
      if (j.layer === 'jury') {
        juryRecords.push(juryRecord(j, hit.value));
        continue;
      }
      const answer = hit.value as StuckAnswer;
      const kinds: Record<string, number> = {};
      for (const s of answer.stuck) kinds[s.kind] = (kinds[s.kind] ?? 0) + 1;
      const text = texts.get(j.meta.item as string)!.get(j.meta.arm as Arm)!;
      noviceRecords.push({ item: j.meta.item as string, arm: j.meta.arm as Arm, family: j.spec.family as Reader, run: j.meta.run as number, stuck: answer.stuck.length, verified: foundQuotes(answer, text), quoteMatch: quoteMatchRate(answer, text), kinds });
    }
  }
  const families = (prompt: PromptVariant, cand: Arm) => FAMILIES.filter((f) => juryRecords.some((r) => r.family === f && r.prompt === prompt && r.candidate === cand));

  const comparisons: ComparisonResult[] = others.map((other) => compare(candidate, other, juryRecords, words, FAMILIES, 'standard'));
  const textbookFull = others.includes('textbook') ? compare(candidate, 'textbook', juryRecords.filter((r) => !TEXTBOOK_PARTIAL.has(r.item)), words, FAMILIES) : null;
  const open = others.map((other) => compare(candidate, other, juryRecords, words, FAMILIES, 'open')).filter((c) => c.rows.length);
  const control = CONTROL.others.map((other) => compare(CONTROL.candidate, other, juryRecords, words, FAMILIES, 'standard')).filter((c) => c.rows.length);
  // The writer's own family reads apart: its numbers are shown and never counted.
  const apart = (r: NoviceRecord) => WRITER_FAMILY_READERS.includes(r.family);
  const novice = noviceByArm(noviceRecords.filter((r) => !apart(r)), words);
  const noviceWriter = noviceByArm(noviceRecords.filter(apart), words);
  const metricRows = metricsByArm(metrics, o.arms);

  const correctness = items.flatMap((i) => {
    const p = join(o.q, 'correctness', `${i.id}.json`);
    const row = existsSync(p) ? correctnessRow(JSON.parse(readFileSync(p, 'utf8'))) : null;
    return row ? [row] : [];
  });

  const studentsPath = join(o.q, 'students/scores.json');
  const students: unknown = existsSync(studentsPath) ? JSON.parse(readFileSync(studentsPath, 'utf8')) : null;
  const splitOf = new Map(manifest.map((i) => [i.id, i.split]));
  const studentsFrom = students ? studentsSplit(students, (id) => splitOf.get(id)) : null;
  const studentsUsable = studentsFrom === o.split;

  // Pass-bar numbers on the items both arms have.
  const commonItems = (other: Arm, has: (item: string, arm: Arm) => boolean) => new Set(items.map((i) => i.id).filter((id) => has(id, candidate) && has(id, other)));
  const pairOf = <T extends { arm: Arm }>(rows: T[], f: (r: T) => number) => {
    const c = rows.find((r) => r.arm === candidate);
    return (other: Arm) => {
      const r = rows.find((x) => x.arm === other);
      return c && r ? { cand: f(c), other: f(r) } : null;
    };
  };
  const noviceCommon = new Map<Arm, NovicePair | null>();
  const noviceByReader = new Map<Reader, Map<Arm, NovicePair | null>>();
  const novicePair = (rs: NoviceRecord[], other: Arm): NovicePair | null => {
    const matched = matchedNovice(rs, candidate, other);
    if (!matched.length) return null;
    const rows = noviceByArm(matched, words);
    const [verified, raw] = [pairOf(rows, (r) => r.verifiedPer1000)(other), pairOf(rows, (r) => r.per1000)(other)];
    return verified && raw ? { verified, raw } : null;
  };
  const gulpCommon = new Map<Arm, { cand: number; other: number } | null>();
  const studentsCommon = new Map<Arm, number | null>();
  for (const other of others) {
    noviceCommon.set(other, novicePair(noviceRecords.filter((r) => !apart(r)), other));
    for (const reader of READERS) {
      const rs = noviceRecords.filter((r) => r.family === reader);
      if (!rs.length) continue;
      if (!noviceByReader.has(reader)) noviceByReader.set(reader, new Map());
      noviceByReader.get(reader)!.set(other, novicePair(rs, other));
    }
    const gc = commonItems(other, (id, arm) => texts.get(id)?.has(arm) ?? false);
    gulpCommon.set(other, gc.size ? pairOf(metricsByArm(metrics, [candidate, other], gc), (r) => r.gulpease)(other) : null);
    studentsCommon.set(other, studentsUsable ? studentLead(students, candidate, other) : null);
  }
  const bar = passBar({
    candidate,
    families: plans.main.expected.jury.filter((f) => f !== 'claude'),
    comparisons,
    textbookFull,
    novice: noviceCommon,
    noviceByReader,
    gulpease: gulpCommon,
    students: studentsCommon,
    studentsNote: students && !studentsUsable ? `scores.json holds the ${studentsFrom ?? 'no'} split, not ${o.split}` : null,
    correctness: correctness.length ? correctness : null,
  });

  return {
    split: o.split,
    at: new Date().toISOString(),
    booksCommit: contexts.booksCommit,
    candidate,
    arms: o.arms,
    judges: families('standard', candidate).map((f) => JUDGES[f]),
    openJudges: families('open', candidate).map((f) => JUDGES[f]),
    controlJudges: families('standard', CONTROL.candidate).map((f) => JUDGES[f]),
    novices: READERS.filter((f) => noviceRecords.some((r) => r.family === f)).map((f) => NOVICES[f]),
    promptVersions: { jury: JURY_PROMPT_VERSION, open: OPEN_PROMPT_VERSION, novice: NOVICE_PROMPT_VERSION },
    items: items.map((i) => ({ id: i.id, arms: [...(texts.get(i.id)?.keys() ?? [])] })),
    noContext: items.filter((i) => !contexts.items[i.id]).map((i) => i.id),
    missing,
    errors,
    jury: comparisons,
    textbookFull,
    open,
    control,
    novice,
    noviceWriter,
    metrics: metricRows,
    metricsPerItem: Object.fromEntries([...metrics.entries()].map(([id, m]) => [id, Object.fromEntries(m)])),
    studentsSplit: studentsFrom,
    students: students ? studentComparisons(students) : null,
    correctness,
    passBar: bar,
  };
}

const pct = (x: number | null) => (x !== null && Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : '–');
const f1 = (x: number | null) => (x !== null && Number.isFinite(x) ? x.toFixed(1) : '–');
const judgeName = (f: string) => (f === POOLED ? '**pooled**' : f);

function winTable(out: string[], c: ComparisonResult, withCriteria: boolean) {
  out.push('| Judge | Items | Win rate | 95% interval | Order flips | Length ratio | Length-controlled |', '|---|---|---|---|---|---|---|');
  for (const x of c.rows) out.push(`| ${judgeName(x.family)} | ${x.items} | ${pct(x.winRate)} | ${pct(x.lo)} – ${pct(x.hi)} | ${pct(x.flipRate)} | ${x.lengthRatio.toFixed(2)} | ${pct(x.lengthControlled)} |`);
  if (withCriteria) {
    out.push('', `| Judge | ${CRITERION_KEYS.join(' | ')} |`, `|---|${CRITERION_KEYS.map(() => '---').join('|')}|`);
    for (const x of c.rows) out.push(`| ${judgeName(x.family)} | ${CRITERION_KEYS.map((k) => pct(x.criteria[k] ?? null)).join(' | ')} |`);
  }
  out.push('');
}

/** The plain length table: win rate where the candidate is the shorter text, and where the two are of similar length. */
function lengthTable(out: string[], cs: ComparisonResult[]) {
  if (!cs.some((c) => c.rows.length)) return;
  out.push(`Win rate on the pairs where \`${cs[0].candidate}\` is the shorter text, and where it is within ±${Math.round(SIMILAR_LENGTH * 100)}% of the other's length (words). A pair is one item judged by one judge in both orders; plain mean, no interval.`, '');
  out.push('| Against | Judge | Shorter: pairs (items) | Shorter: win rate | Within ±15%: pairs (items) | Within ±15%: win rate | All pairs |', '|---|---|---|---|---|---|---|');
  for (const c of cs) for (const x of c.rows) out.push(`| ${c.other} | ${judgeName(x.family)} | ${x.shorter.pairs} (${x.shorter.items}) | ${pct(x.shorter.winRate)} | ${x.similar.pairs} (${x.similar.items}) | ${pct(x.similar.winRate)} | ${x.pairs} |`);
  out.push('');
}

function notWonList(out: string[], cs: ComparisonResult[]) {
  const all = cs.flatMap((c) => c.notWon.map((n) => ({ ...n, other: c.other })));
  const cand = cs[0]?.candidate ?? 'new';
  if (!all.length) {
    out.push(`No pair where \`${cand}\` lost or tied.`, '');
    return;
  }
  out.push(`Pairs where \`${cand}\` lost or tied (score 0 = lost in both orders, 0.5 = tie or a flip). Order 1 has \`${cand}\` as text A, order 2 as text B.`, '');
  for (const n of all) {
    out.push(`- ${n.item}, ${n.family}, against ${n.other}: score ${n.score}${n.flip ? ' (flip)' : ''}, verdicts ${n.winners[0]} then ${n.winners[1]}, length ratio ${n.lengthRatio.toFixed(2)}.`);
    n.reasons.forEach((r, i) => r && out.push(`  - Order ${i + 1}: ${r.replace(/\s+/g, ' ').trim()}`));
  }
  out.push('');
}

function renderMarkdown(r: Report): string {
  const out: string[] = [];
  const famList = (js: ModelSpec[]) => js.map((j) => `${j.family} = ${j.provider}/${j.model} (${j.effort})`).join(', ') || 'none';
  out.push(`# Quality round: ${r.split} split`, '');
  if (r.split === 'dev') out.push('The dev split is a smoke test of the harness, never evidence (PROTOCOL.md).', '');
  out.push(`Generated ${r.at}. Current arm from politost-books ${r.booksCommit}. Candidate arm: \`${r.candidate}\`, against ${r.arms.slice(1).map((a) => `\`${a}\``).join(', ') || 'nothing'}. Prompts: ${r.promptVersions.jury}, ${r.promptVersions.open}, ${r.promptVersions.novice}.`, '');
  out.push(`Items: ${r.items.length}. ${r.items.map((i) => `${i.id} (${i.arms.join(', ') || 'no arms'})`).join('; ')}.`, '');
  if (r.noContext.length) out.push(`No context in \`context.json\` for ${r.noContext.join(', ')}: no model answers for them; their metrics still count.`, '');
  const m = r.missing;
  out.push(`Answers still missing (failed or not run): standard jury and novice ${m.main.missing} of ${m.main.of} (${m.main.families.join(', ')}); open prompt ${m.open.missing} of ${m.open.of} (${m.open.families.join(', ')}); negative control ${m.control.missing} of ${m.control.of} (${m.control.families.join(', ')}). The numbers below use what is cached.`, '');

  out.push('## Layer 1: jury', '');
  out.push(`Judges with verdicts: ${famList(r.judges)}. Win rate counts a tie as half; both orders of a pair are averaged, so a verdict that flips with the order counts as a tie. Interval: 95% bootstrap over items (10,000 resamples, fixed seed). "Pooled" is every judge but Claude; Claude is reported apart and never pooled. Length-controlled: logistic regression of the score on the log word-count ratio, read at ratio 1. When every pair has the same score the regression has nothing to fit: the table shows – and the length table below is the check.`, '');
  for (const c of r.jury) {
    out.push(`### \`${c.candidate}\` against \`${c.other}\``, '');
    if (c.rows.length) winTable(out, c, true);
    else out.push('No verdicts.', '');
  }
  if (r.textbookFull?.rows.length) {
    out.push('### `' + r.candidate + '` against `textbook`, items whose textbook match is not partial (sensitivity)', '');
    winTable(out, r.textbookFull, false);
  }
  out.push('### Length', '');
  lengthTable(out, r.jury);
  out.push('### Pairs not won', '');
  notWonList(out, r.jury);

  out.push('## Layer 1, open prompt', '');
  out.push(`No criteria, no rubric, no word about length or objectives: "Which one should the student study from to understand the topic and pass the exam?" (${r.promptVersions.open}). It checks that the standard win does not come from a rubric that mirrors how the pipeline writes. Judges with verdicts: ${famList(r.openJudges)}.`, '');
  if (r.open.length) {
    for (const c of r.open) {
      out.push(`### \`${c.candidate}\` against \`${c.other}\`, open prompt`, '');
      winTable(out, c, false);
    }
    out.push('### Length, open prompt', '');
    lengthTable(out, r.open);
    out.push('### Pairs not won, open prompt', '');
    notWonList(out, r.open);
  } else out.push('Not run.', '');

  out.push('## Negative control', '');
  out.push(`\`current\` (the published builder text) against the human baselines, standard prompt. If the jury handed every builder text a win, \`current\` would win these too. Judges with verdicts: ${famList(r.controlJudges)}.`, '');
  if (r.control.length) {
    for (const c of r.control) {
      out.push(`### \`${c.candidate}\` against \`${c.other}\``, '');
      winTable(out, c, false);
    }
  } else out.push('Not run.', '');

  out.push('## Layer 2: novice reader', '');
  out.push(`Readers with answers: ${famList(r.novices)}, two runs each. Words: prose words plus one per formula. "Quotes found" is the share of stuck points whose quote is in the text; "verified" counts only those, and bar 2 is decided on them. The kind table gives the mean stuck points of each kind per reading, unverified.`, '');
  const kinds = ['undefined-term', 'skipped-step', 'unmotivated', 'ambiguous', 'dense', 'notation'];
  const noviceTables = (rows: typeof r.novice) => {
    out.push('| Arm | Items | Verified per 1,000 words | Verified per section | Raw per 1,000 words | Raw per section | By reader per 1,000 words (verified / raw) | Quotes found |', '|---|---|---|---|---|---|---|---|');
    for (const n of rows) out.push(`| ${n.arm} | ${n.items} | ${f1(n.verifiedPer1000)} | ${f1(n.verifiedPerSection)} | ${f1(n.per1000)} | ${f1(n.perSection)} | ${Object.entries(n.byFamily).map(([f, v]) => `${f} ${f1(v?.verifiedPer1000 ?? null)} / ${f1(v?.per1000 ?? null)}`).join(', ')} | ${n.quoteMatch === null ? '–' : pct(n.quoteMatch)} |`);
    out.push('', `| Arm | ${kinds.join(' | ')} |`, `|---|${kinds.map(() => '---').join('|')}|`);
    for (const n of rows) out.push(`| ${n.arm} | ${kinds.map((k) => f1(n.kinds[k] ?? 0)).join(' | ')} |`);
    out.push('');
  };
  out.push('### Readers outside the writer\'s family (these count)', '');
  if (r.novices.some((n) => n.family === 'gpt')) out.push("GPT reads from the family of the pipeline's own student pass (gpt-6-luna), so it may share that pass's blind spots.", '');
  if (r.novice.length) noviceTables(r.novice);
  else out.push('Not run.', '');
  out.push('### Haiku, the writer\'s family (shown apart, never counted)', '');
  out.push('Haiku is a Claude model, the family that writes the texts, so it may share their blind spots.', '');
  if (r.noviceWriter.length) noviceTables(r.noviceWriter);
  else out.push('Not run.', '');

  out.push('## Layer 3: small students', '');
  if (!r.students?.length) out.push('No comparisons in `students/scores.json` yet.', '');
  else if (r.studentsSplit !== r.split) out.push(`n/a: \`students/scores.json\` was scored on the ${r.studentsSplit ?? 'no'} split, not the ${r.split} split. Its numbers are left out here and from the pass bar.`, '');
  else {
    out.push(`From \`students/scores.json\`, scored on the ${r.studentsSplit} split: points of the first arm above the second on the counted questions (100 × accuracy difference).`, '', '| Pair | Pooled | By student |', '|---|---|---|');
    for (const c of r.students) out.push(`| ${c.pair} | ${f1(c.pooled)} | ${Object.entries(c.byModel).map(([mm, v]) => `${mm} ${f1(v)}`).join(', ')} |`);
    out.push('');
  }

  out.push('## Layer 4: metrics', '');
  if (r.metrics.length) {
    out.push('Means over the items each arm has. Gulpease on the prose with maths, code and labels removed.', '', '| Arm | Items | Words | Gulpease | Sentences over 40 words | Worked examples |', '|---|---|---|---|---|---|');
    for (const x of r.metrics) out.push(`| ${x.arm} | ${x.items} | ${Math.round(x.words)} | ${f1(x.gulpease)} | ${pct(x.longSentences)} | ${f1(x.examples)} |`);
    out.push('');
  } else out.push('Not run.', '');

  out.push('## Correctness (bar 5)', '');
  if (r.correctness.length) {
    const sum = (f: (c: CorrectnessRow) => number | null) => r.correctness.reduce((a, c) => a + (f(c) ?? 0), 0);
    const same = r.correctness.filter((c) => c.sameRevision);
    const disagree = same.filter((c) => c.newBeforeFix !== c.new);
    out.push('From `correctness/<id>.json`: blocker + major findings of one full-mode reviewer call on the published section (`current`) and on the final new section (`new`). "New, earlier call" is the same reviewer on the new section before its last fix.', '');
    out.push('| Item | current | new | new, earlier call | Same new revision |', '|---|---|---|---|---|');
    for (const c of r.correctness) out.push(`| ${c.item} | ${c.current} | ${c.new} | ${c.newBeforeFix ?? '–'} | ${c.sameRevision ? 'yes' : 'no'} |`);
    out.push(`| **total** | ${sum((c) => c.current)} | ${sum((c) => c.new)} | ${sum((c) => c.newBeforeFix)} | ${same.length} |`, '');
    out.push(`Reviewer repeatability: on the ${same.length} items where both calls saw the same new revision, the two counts differ on ${disagree.length}${disagree.length ? ` (${disagree.map((c) => `${c.item} ${c.newBeforeFix} vs ${c.new}`).join(', ')})` : ''}.`, '');
  } else out.push('No `correctness/<id>.json` files for this split.', '');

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
