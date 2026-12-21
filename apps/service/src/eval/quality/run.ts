// The quality round's evaluation: runs what is missing from the cache, then writes Q/report-<split>.md and .json.
//   npm run eval:quality -- --split test|dev [--arms new,new-r2,new-r3,current,human-it,textbook] [--candidate <arm>] [--judges gpt,gemini,qwen,claude]
//     [--readers gpt,qwen,haiku] [--layers jury,novice,metrics] [--prompt standard|open|register] [--control] [--items id,id] [--dry-run] [--report-only] [--q <dir>]
// --report-only writes the report from the cached answers without calling any model.
// The pipeline's arms in --arms are the candidates, one per round (`new` round 1, `new-r2` round 2); the jury compares
// each with every other arm, and `new-r2` with `new` as information. With no pipeline arm the first arm is the
// candidate. The report puts the rounds side by side. The novice layer reads with --readers
// (gpt, gemini, qwen, grok, haiku; default gpt,qwen,haiku). Haiku is the writer's family and is reported apart. Grok is
// off by default; Gemini's weekly quota is out. Only items whose arm files exist are run.
// --prompt open runs the open jury prompt instead (jury only). --control runs the negative control instead: `current`
// against `human-it` and `textbook` with the standard prompt. Both default to the judges gpt and claude.
// --prompt register runs the register prompt of amendment 5 (jury only, cached apart in Q/jury-register).
// --candidate <arm> makes that arm the only candidate and every other arm in --arms a baseline, so `new-r3` meets round 1
// (`new`) like any baseline; the report then goes to Q/report-<split>-<arm>.md. A register round (`new-r3`) gets the
// pass bar of amendment 5, a length round (`new-r4`) the pass bar of amendment 6. --arms defaults to the arms of rounds 1 and 2.
// The report always shows every cached verdict of every variant, whichever of them this run called.
// The local model (qwen) needs our Ollama on 127.0.0.1:11435: ~/.local/ollama/start.sh, then stop.sh.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { budgetLimit, budgetWords, BUDGET_SLACK, overBudget } from '@smartbuilder/content';
import { ARMS, BUILT_FROM, CANDIDATE_ARMS, DEFAULT_ARMS, DEFAULT_Q, LENGTH_ROUNDS, REGISTER_ROUNDS, TEXTBOOK_PARTIAL, TIGHTEN_ROUNDS, armSource, loadContexts, loadManifest, normalisedPath, type Arm, type Item } from './items.ts';
import { JURY_PROMPT_VERSION, OPEN_PROMPT_VERSION, OpenVerdictSchema, REGISTER_PROMPT_VERSION, RegisterVerdictSchema, VerdictSchema, juryPrompt, openJuryPrompt, registerJuryPrompt, type OpenVerdict, type Winner } from './jury.ts';
import { boxLabelShorts, textMetrics, type TextMetrics } from './metrics.ts';
import { JUDGES, NOVICES, PARALLEL, QuotaError, WRITER_FAMILY_READERS, askCached, funnelCaller, hashKey, readCache, runLimited, type Caller, type Family, type ModelSpec, type Reader } from './models.ts';
import { writeNormalised } from './normalise.ts';
import { NOVICE_PROMPT_VERSION, NOVICE_RUNS, StuckSchema, foundQuotes, novicePrompt, quoteMatchRate, type StuckAnswer } from './novice.ts';
import { POOLED, SIMILAR_LENGTH, compare, correctnessFromRecord, correctnessRow, criterionKeys, matchedNovice, metricsByArm, noviceByArm, passBar, passBarLength, passBarRegister, passBarTighten, readerReadings, studentComparisons, studentLead, studentsSplit, type ComparisonResult, type BudgetSection, type CorrectnessRow, type NewFinding, type TightenedSection, type JuryRecord, type NovicePair, type NoviceRecord, type ReaderPair, type PromptVariant } from './report.ts';

const LAYERS = ['jury', 'novice', 'metrics'] as const;
type Layer = (typeof LAYERS)[number];
const FAMILIES: Family[] = ['gpt', 'gemini', 'qwen', 'grok', 'claude'];
const DEFAULT_JUDGES: Family[] = ['gpt', 'gemini', 'qwen', 'claude'];
const SIDE_JUDGES: Family[] = ['gpt', 'claude'];
const READERS: Reader[] = ['gpt', 'gemini', 'qwen', 'grok', 'haiku'];
const DEFAULT_READERS: Reader[] = ['gpt', 'qwen', 'haiku'];
const PROMPTS: PromptVariant[] = ['standard', 'open', 'register'];
/** Per prompt: what makes its cache key, how it is written, how its answer is checked, and where its answers are cached. */
const PROMPT_SPECS = {
  standard: { version: JURY_PROMPT_VERSION, write: juryPrompt, schema: VerdictSchema, dir: 'jury' },
  open: { version: OPEN_PROMPT_VERSION, write: openJuryPrompt, schema: OpenVerdictSchema, dir: 'jury' },
  register: { version: REGISTER_PROMPT_VERSION, write: registerJuryPrompt, schema: RegisterVerdictSchema, dir: 'jury-register' },
} as const;
/** The negative control: a builder text against the human baselines, to show the jury does not favour any builder text. */
const CONTROL = { candidate: 'current' as Arm, pairs: [['current', 'human-it'], ['current', 'textbook']] as [Arm, Arm][] };

/**
 * The rounds in --arms: each pipeline arm (`new`, `new-r2`, `new-r3`) is a candidate and meets every other arm; with no
 * pipeline arm the first arm is the candidate. `new-r2` against `new` is judged too, as information (amendment 3). A
 * `candidate` given with --candidate is the only one, and every other arm, pipeline arms included, is a baseline.
 */
export function roundsOf(arms: Arm[], candidate: Arm | null = null) {
  const candidates = candidate ? [candidate] : arms.filter((a) => CANDIDATE_ARMS.includes(a));
  if (!candidates.length) candidates.push(arms[0]);
  const baselines = arms.filter((a) => !candidates.includes(a));
  const between: [Arm, Arm] | null = candidates.includes('new') && candidates.includes('new-r2') ? ['new-r2', 'new'] : null;
  const pairs: [Arm, Arm][] = [...candidates.flatMap((c) => baselines.map((b): [Arm, Arm] => [c, b])), ...(between ? [between] : [])];
  return { candidates, baselines, between, pairs };
}

export interface Options { q: string; split: 'dev' | 'test'; arms: Arm[]; candidate: Arm | null; judges: Family[]; readers: Reader[]; layers: Layer[]; prompt: PromptVariant; control: boolean; items: string[] | null; dryRun: boolean; reportOnly: boolean }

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
  const arms = list('arms', ARMS, DEFAULT_ARMS);
  if (arms.length < 1) throw new Error('--arms needs at least one arm.');
  const candidate = (value('candidate') ?? null) as Arm | null;
  if (candidate !== null && !arms.includes(candidate)) throw new Error(`--candidate ${candidate} is not one of --arms (${arms.join(', ')}).`);
  const prompt = (value('prompt') ?? 'standard') as PromptVariant;
  if (!PROMPTS.includes(prompt)) throw new Error(`--prompt ${PROMPTS.join('|')}.`);
  const control = argv.includes('--control');
  const side = control || prompt !== 'standard';
  return { q: value('q') ?? DEFAULT_Q, split, arms, candidate, judges: list('judges', FAMILIES, side ? SIDE_JUDGES : DEFAULT_JUDGES), readers: list('readers', READERS, DEFAULT_READERS), layers: list('layers', LAYERS, LAYERS), prompt, control, items: value('items')?.split(',') ?? null, dryRun: argv.includes('--dry-run'), reportOnly: argv.includes('--report-only') };
}

interface Job<T> {
  layer: 'jury' | 'novice'; spec: ModelSpec; dir: string; key: string; prompt: string; label: string; meta: Record<string, unknown>; schema: import('zod').ZodType<T>;
  /** The job whose answer this one is, when its arm's text is the text of the arm it was built from (BUILT_FROM). */
  sameAs?: Record<string, unknown>;
}

/** One set of model answers: the jury on some (candidate, other) pairs with one prompt, and the novice readings. */
interface Plan { pairs: [Arm, Arm][]; prompt: PromptVariant; juryFamilies: Family[]; noviceFamilies: Reader[]; noviceArms: Arm[] }

/** What makes an answer a job's own. Two jobs share a prompt when two arms have the same text, or the two orders of the same text. */
const IDENTITY: Record<Job<unknown>['layer'], string[]> = { jury: ['item', 'candidate', 'other', 'candidateIsA'], novice: ['item', 'arm', 'run'] };

function buildJobs(q: string, items: Item[], texts: Map<string, Map<Arm, string>>, contexts: ReturnType<typeof loadContexts>, assumeNew: boolean, plan: Plan) {
  const jobs: Job<unknown>[] = [];
  // The key stays the hash of the prompt, so every cached answer still counts. A job whose key another job owns (in this
  // plan, or by the meta of the cached answer) gets a key of its own, so one answer is never counted for two jobs.
  const owners = new Map<string, string>();
  const push = (job: Job<unknown>) => {
    const identity = (meta: Record<string, unknown> | undefined) => JSON.stringify(IDENTITY[job.layer].map((k) => meta?.[k]));
    const mine = identity(job.sameAs ?? job.meta);
    const owner = owners.get(job.key) ?? (() => {
      const hit = readCache(job.dir, job.key);
      return hit ? identity(hit.meta) : undefined;
    })();
    if (owner !== undefined && owner !== mine) job.key = hashKey([job.key, mine]);
    owners.set(job.key, mine);
    jobs.push(job);
  };
  // The plan for a split counts the pipeline's arms as present; the baselines count only where their files exist.
  const text = (item: Item, arm: Arm) => texts.get(item.id)?.get(arm) ?? (assumeNew && CANDIDATE_ARMS.includes(arm) ? '(new arm to come)' : undefined);
  // An arm built from another (BUILT_FROM) answers as that arm where the two texts are the same.
  const sourceOf = (item: Item, arm: Arm) => {
    const from = BUILT_FROM[arm];
    const t = text(item, arm);
    return from && t !== undefined && t === texts.get(item.id)?.get(from) ? from : null;
  };
  const variant = PROMPT_SPECS[plan.prompt];
  const tag = plan.prompt === 'standard' ? '' : `-${plan.prompt}`;
  for (const item of items) {
    const ctx = contexts.items[item.id];
    if (!ctx) continue;
    for (const [candidate, other] of plan.pairs) {
      const a = text(item, candidate);
      const b = text(item, other);
      if (a === undefined || b === undefined) continue;
      // An arm is never judged against the arm it was built from where the two have the same text.
      if (a === b && (BUILT_FROM[candidate] === other || BUILT_FROM[other] === candidate)) continue;
      const from = sourceOf(item, candidate);
      for (const family of plan.juryFamilies) {
        const spec = JUDGES[family];
        for (const candidateIsA of [true, false]) {
          const [x, y] = candidateIsA ? [a, b] : [b, a];
          const prompt = variant.write(item, ctx, x, y);
          // The standard key is unchanged from the first runs, so their cached verdicts still count.
          const key = hashKey([family, spec.model, spec.effort, variant.version, prompt]);
          const meta = { item: item.id, candidate, other, candidateIsA, prompt: plan.prompt };
          push({ layer: 'jury', spec, dir: join(q, variant.dir), key, prompt, label: `jury${tag} ${family} ${item.id} ${candidate}${candidateIsA ? '>' : '<'}${other}`, meta, schema: variant.schema, ...(from ? { sameAs: { ...meta, candidate: from } } : {}) });
        }
      }
    }
    for (const arm of plan.noviceArms) {
      const t = text(item, arm);
      if (t === undefined) continue;
      const from = sourceOf(item, arm);
      for (const family of plan.noviceFamilies) {
        const spec = NOVICES[family];
        if (!spec) continue;
        const prompt = novicePrompt(item, ctx, t);
        for (let run = 1; run <= NOVICE_RUNS; run++) {
          const meta = { item: item.id, arm, run };
          push({ layer: 'novice', spec, dir: join(q, 'novice'), key: hashKey([family, spec.model, spec.effort, NOVICE_PROMPT_VERSION, prompt, run]), prompt, label: `novice ${family} ${item.id} ${arm} #${run}`, meta, schema: StuckSchema, ...(from ? { sameAs: { ...meta, arm: from } } : {}) });
        }
      }
    }
  }
  return jobs;
}

/** What this run calls. */
function runPlan(o: Options): Plan {
  const jury = o.layers.includes('jury') ? o.judges : [];
  if (o.control) return { pairs: CONTROL.pairs, prompt: 'standard', juryFamilies: jury, noviceFamilies: [], noviceArms: [] };
  const novice = o.prompt === 'standard' && o.layers.includes('novice') ? o.readers : [];
  return { pairs: roundsOf(o.arms, o.candidate).pairs, prompt: o.prompt, juryFamilies: jury, noviceFamilies: novice, noviceArms: o.arms };
}

/** What the report reads from the cache: every family, every variant. `expected` are the families whose missing answers it counts. */
function reportPlans(o: Options) {
  const { pairs, candidates } = roundsOf(o.arms, o.candidate);
  // The register plan only where it is asked for, so a report of rounds 1 and 2 reads as before.
  const withRegister = o.prompt === 'register' || candidates.some((c) => REGISTER_ROUNDS.includes(c) || LENGTH_ROUNDS.includes(c) || TIGHTEN_ROUNDS.includes(c));
  const standardRun = !o.control && o.prompt === 'standard';
  const none = { noviceFamilies: [] as Reader[], noviceArms: [] as Arm[] };
  const expect = (jury: Family[], novice: Reader[] = []) => ({ jury, novice, all: [...jury, ...novice.filter((r) => !(jury as string[]).includes(r))] });
  return {
    main: { plan: { pairs, prompt: 'standard', juryFamilies: FAMILIES, noviceFamilies: READERS, noviceArms: o.arms } as Plan, expected: expect(standardRun ? o.judges : DEFAULT_JUDGES, standardRun ? o.readers : DEFAULT_READERS) },
    open: { plan: { pairs, prompt: 'open', juryFamilies: FAMILIES, ...none } as Plan, expected: expect(!o.control && o.prompt === 'open' ? o.judges : SIDE_JUDGES) },
    control: { plan: { pairs: CONTROL.pairs, prompt: 'standard', juryFamilies: FAMILIES, ...none } as Plan, expected: expect(o.control ? o.judges : SIDE_JUDGES) },
    ...(withRegister ? { register: { plan: { pairs, prompt: 'register', juryFamilies: FAMILIES, ...none } as Plan, expected: expect(!o.control && o.prompt === 'register' ? o.judges : SIDE_JUDGES) } } : {}),
  };
}

function countByModel(jobs: Job<unknown>[]): string[] {
  const counts = new Map<string, number>();
  for (const j of jobs) {
    const variant = /^jury-(\w+)/.exec(j.label)?.[1];
    const k = `${j.layer}${variant ? ` (${variant} prompt)` : ''} ${j.spec.provider}/${j.spec.model} (${j.spec.effort})`;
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
  // Two jobs share a key only when they are the same answer (an arm and the arm it was built from): one call for both.
  const missing = [...new Map(jobs.filter((j) => !readCache(j.dir, j.key)).map((j) => [`${j.dir}\u0000${j.key}`, j])).values()];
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
  const name = reportName(o);
  writeFileSync(join(o.q, `report-${name}.json`), `${JSON.stringify(report, null, 1)}\n`);
  writeFileSync(join(o.q, `report-${name}.md`), renderMarkdown(report));
  console.log(`Wrote ${join(o.q, `report-${name}.md`)} and .json.${errors.length ? ` ${errors.length} calls failed.` : ''}`);
  return report;
}

/** `dev` or `test`, with the arm of --candidate after it, so a report of one round never overwrites the report of the others. */
export const reportName = (o: Pick<Options, 'split' | 'candidate'>) => (o.candidate ? `${o.split}-${o.candidate}` : o.split);

type Report = ReturnType<typeof buildReport>;

function juryRecord(j: Job<unknown>, value: unknown): JuryRecord {
  const base = { item: j.meta.item as string, candidate: j.meta.candidate as Arm, other: j.meta.other as Arm, family: j.spec.family as Family, candidateIsA: j.meta.candidateIsA as boolean, prompt: j.meta.prompt as PromptVariant };
  if (base.prompt === 'open') {
    const v = value as OpenVerdict;
    return { ...base, overall: v.winner, criteria: {}, reason: v.reason };
  }
  const v = value as { overall: Winner; criteria: Record<string, { winner: Winner }>; reason?: string };
  return { ...base, overall: v.overall, criteria: Object.fromEntries(criterionKeys(base.prompt).map((k) => [k, v.criteria[k].winner])), reason: v.reason ?? null };
}

function buildReport(o: Options, manifest: Item[], items: Item[], texts: Map<string, Map<Arm, string>>, contexts: ReturnType<typeof loadContexts>, errors: string[]) {
  const { candidates, baselines } = roundsOf(o.arms, o.candidate);
  // A round whose arm has no text on this split is left out, unless it is the only one.
  const present = candidates.filter((c) => items.some((i) => texts.get(i.id)?.has(c)));
  const rounds = present.length ? present : candidates.slice(0, 1);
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
  const families = (prompt: PromptVariant, cands: Arm[]) => FAMILIES.filter((f) => juryRecords.some((r) => r.family === f && r.prompt === prompt && cands.includes(r.candidate)));

  const control = CONTROL.pairs.map(([cand, other]) => compare(cand, other, juryRecords, words, FAMILIES, 'standard')).filter((c) => c.rows.length);
  // The writer's own family reads apart: its numbers are shown and never counted.
  const apart = (r: NoviceRecord) => WRITER_FAMILY_READERS.includes(r.family);
  const novice = noviceByArm(noviceRecords.filter((r) => !apart(r)), words);
  const noviceWriter = noviceByArm(noviceRecords.filter(apart), words);
  const metricRows = metricsByArm(metrics, o.arms);

  const studentsPath = join(o.q, 'students/scores.json');
  const students: unknown = existsSync(studentsPath) ? JSON.parse(readFileSync(studentsPath, 'utf8')) : null;
  const splitOf = new Map(manifest.map((i) => [i.id, i.split]));
  const studentsFrom = students ? studentsSplit(students, (id) => splitOf.get(id)) : null;
  // The leads in scores.json are pooled over its whole split, so a report narrowed with --items cannot use them.
  const studentsUsable = studentsFrom === o.split && !o.items;
  const json = (p: string): unknown => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null);

  /** Bar 5: round 1 from Q/correctness/<id>.json; a later round from the reviews in its own pipeline record. */
  const correctnessOf = (candidate: Arm): CorrectnessRow[] => {
    if (!CANDIDATE_ARMS.includes(candidate)) return [];
    return items.flatMap((i) => {
      const file = json(join(o.q, 'correctness', `${i.id}.json`));
      if (candidate === 'new') {
        const row = file ? correctnessRow(file) : null;
        return row ? [row] : [];
      }
      const md = armSource(o.q, candidate, i);
      const record = md ? json(md.replace(/\.md$/, '.json')) : null;
      const row = record && file ? correctnessFromRecord(i.id, record, file) : null;
      return row ? [row] : [];
    });
  };

  /**
   * Amendment 8: what the one tightening call did to each section of a tightening round (its record beside the text), the
   * blocker and major findings of a tightened section's review that the review of its round-3 text (reviewBeforeFix) did not
   * have, and the box labels among the short sentences.
   */
  const tighteningOf = (candidate: Arm, own: Set<string>) => {
    type Issue = { severity?: string; quote?: string; message?: string };
    type Rec = { tightening?: { before?: number; after?: number; ran?: boolean; kept?: boolean; note?: string }; reviewBeforeFix?: { issues?: Issue[] }; reviewAfterFix?: { issues?: Issue[] } };
    const flat = (x: string | undefined) => (x ?? '').replace(/\s+/g, ' ').trim();
    const sections: TightenedSection[] = [];
    let newFindings: NewFinding[] | null = [];
    for (const i of items.filter((x) => own.has(x.id))) {
      const path = armSource(o.q, candidate, i)!;
      const rec = (json(path.replace(/\.md$/, '.json')) ?? {}) as Rec;
      const t = rec.tightening;
      const words = budgetWords(readFileSync(path, 'utf8'));
      sections.push({ item: i.id, depth: i.depth ?? null, before: t?.before ?? words, after: t?.kept ? t.after ?? words : t?.before ?? words, ran: !!t?.ran, kept: !!t?.kept, note: t?.note ?? null });
      if (!t?.kept) continue;
      const after = rec.reviewAfterFix?.issues;
      const before = rec.reviewBeforeFix?.issues;
      if (!after || !before || !newFindings) { newFindings = null; continue; }
      const source = BUILT_FROM[candidate] ? armSource(o.q, BUILT_FROM[candidate]!, i) : null;
      const original = source ? flat(readFileSync(source, 'utf8')) : '';
      const quotes = before.map((x) => flat(x.quote)).filter(Boolean);
      for (const f of after.filter((x) => x.severity === 'blocker' || x.severity === 'major')) {
        const q = flat(f.quote);
        // The same finding when round 3's review quoted the same passage (one quote inside the other).
        if (q && quotes.some((b) => b.includes(q) || q.includes(b))) continue;
        newFindings.push({ item: i.id, severity: f.severity!, quote: q, message: flat(f.message), quoteInOriginal: !!q && original.includes(q) });
      }
    }
    const shapes = [...own].map((id) => boxLabelShorts(texts.get(id)!.get(candidate)!));
    const shortLabels = shapes.length ? { short: shapes.reduce((a, x) => a + x.short, 0), labels: shapes.reduce((a, x) => a + x.labels, 0) } : null;
    return { sections, newFindings, shortLabels };
  };

  const roundOf = (candidate: Arm) => {
    const comparisons: ComparisonResult[] = baselines.map((other) => compare(candidate, other, juryRecords, words, FAMILIES, 'standard'));
    const textbookFull = baselines.includes('textbook') ? compare(candidate, 'textbook', juryRecords.filter((r) => !TEXTBOOK_PARTIAL.has(r.item)), words, FAMILIES) : null;
    const open = baselines.map((other) => compare(candidate, other, juryRecords, words, FAMILIES, 'open')).filter((c) => c.rows.length);
    const register = baselines.map((other) => compare(candidate, other, juryRecords, words, FAMILIES, 'register')).filter((c) => c.rows.length);
    const correctness = correctnessOf(candidate);

    // Pass-bar numbers on the items both arms have.
    const has = (id: string, arm: Arm) => texts.get(id)?.has(arm) ?? false;
    const pairOf = <T extends { arm: Arm }>(rows: T[], f: (r: T) => number) => {
      const c = rows.find((r) => r.arm === candidate);
      return (other: Arm) => {
        const r = rows.find((x) => x.arm === other);
        return c && r ? { cand: f(c), other: f(r) } : null;
      };
    };
    const novicePair = (rs: NoviceRecord[], other: Arm): NovicePair | null => {
      const matched = matchedNovice(rs, candidate, other);
      if (!matched.length) return null;
      const rows = noviceByArm(matched, words);
      const [verified, raw, perSection] = [pairOf(rows, (r) => r.verifiedPer1000)(other), pairOf(rows, (r) => r.per1000)(other), pairOf(rows, (r) => r.verifiedPerSection)(other)];
      return verified && raw && perSection ? { verified, raw, perSection } : null;
    };
    const noviceCommon = new Map<Arm, NovicePair | null>();
    const noviceOriginal = new Map<Arm, NovicePair | null>();
    const noviceByReader = new Map<Reader, Map<Arm, ReaderPair>>();
    const gulpCommon = new Map<Arm, { cand: number; other: number } | null>();
    const studentsCommon = new Map<Arm, number | null>();
    for (const other of baselines) {
      // Amendment 3: bar 2 pools the readers outside Claude that have every reading of both arms on the items with
      // both texts; a reader with a reading missing is shown on its own line.
      const both = items.filter((i) => contexts.items[i.id] && has(i.id, candidate) && has(i.id, other)).map((i) => i.id);
      const readings = new Map(READERS.map((reader) => [reader, readerReadings(noviceRecords, reader, candidate, other, both, NOVICE_RUNS)]));
      const complete = READERS.filter((reader) => !WRITER_FAMILY_READERS.includes(reader) && readings.get(reader)!.of > 0 && readings.get(reader)!.have === readings.get(reader)!.of);
      const pooled = novicePair(noviceRecords.filter((r) => complete.includes(r.family)), other);
      noviceCommon.set(other, pooled && { ...pooled, readers: complete });
      const counted = noviceRecords.filter((r) => !apart(r));
      const original = novicePair(counted, other);
      // The readers whose readings the original rates use: those with at least one reading paired across the two arms.
      const paired = matchedNovice(counted, candidate, other);
      const originalReaders = READERS.filter((reader) => paired.some((r) => r.family === reader));
      noviceOriginal.set(other, original && { ...original, readers: originalReaders });
      for (const reader of READERS) {
        // A reader with readings keeps its line even when none of them pairs up, so its count still shows.
        const n = readings.get(reader)!;
        if (!n.have) continue;
        if (!noviceByReader.has(reader)) noviceByReader.set(reader, new Map());
        noviceByReader.get(reader)!.set(other, { pair: novicePair(noviceRecords.filter((r) => r.family === reader), other), readings: n });
      }
      // Only the items with a Gulpease score on both sides: a text with no prose has none.
      const gulp = (id: string, arm: Arm) => metrics.get(id)?.get(arm)?.gulpease ?? null;
      const gc = new Set(items.map((i) => i.id).filter((id) => gulp(id, candidate) !== null && gulp(id, other) !== null));
      gulpCommon.set(other, gc.size ? pairOf(metricsByArm(metrics, [candidate, other], gc), (r) => r.gulpease)(other) : null);
      studentsCommon.set(other, studentsUsable ? studentLead(students, candidate, other) : null);
    }
    const inputs = {
      candidate,
      families: plans.main.expected.jury.filter((f) => f !== 'claude'),
      comparisons,
      textbookFull,
      novice: noviceCommon,
      noviceOriginal,
      noviceNote: 'no reader outside Claude has every reading of both arms',
      noviceByReader,
      gulpease: gulpCommon,
      students: studentsCommon,
      studentsNote: !students || studentsUsable ? null : studentsFrom !== o.split ? `scores.json holds the ${studentsFrom ?? 'no'} split, not ${o.split}` : 'scores.json is pooled over the whole split, not the items chosen with --items',
      correctness: correctness.length ? correctness : null,
    };
    // Amendment 5: a register round is judged on its own bars, its metrics taken on the items it has.
    const own = new Set(items.filter((i) => has(i.id, candidate)).map((i) => i.id));
    // Amendment 6: the length of each section of a length round, by the builder's own count on its source text.
    const budget: BudgetSection[] = LENGTH_ROUNDS.includes(candidate) || TIGHTEN_ROUNDS.includes(candidate)
      ? items.filter((i) => own.has(i.id)).map((i) => ({ item: i.id, depth: i.depth ?? null, words: budgetWords(readFileSync(armSource(o.q, candidate, i)!, 'utf8')) }))
      : [];
    const withCurrent = [...own].filter((id) => has(id, 'current'));
    const meanOf = (arm: Arm) => withCurrent.reduce((a, id) => a + words(id, arm), 0) / withCurrent.length;
    const registerInputs = { ...inputs, register, metrics: metricsByArm(metrics, [candidate, ...baselines], own) };
    const tightening = TIGHTEN_ROUNDS.includes(candidate) ? tighteningOf(candidate, own) : null;
    const meanWords = withCurrent.length ? { cand: meanOf(candidate), other: meanOf('current'), items: withCurrent.length } : null;
    const bar = tightening
      ? passBarTighten({ ...registerInputs, budget, total: items.length, meanWords, ...tightening })
      : LENGTH_ROUNDS.includes(candidate)
      ? passBarLength({ ...registerInputs, budget, total: items.length, meanWords: withCurrent.length ? { cand: meanOf(candidate), other: meanOf('current'), items: withCurrent.length } : null })
      : REGISTER_ROUNDS.includes(candidate)
        ? passBarRegister(registerInputs)
        : passBar(inputs);
    // Only a length round has the key, so the JSON of the earlier rounds stays as it was.
    return { candidate, jury: comparisons, textbookFull, open, register, correctness, ...(budget.length ? { budget } : {}), ...(tightening ? { tightening } : {}), passBar: bar };
  };
  const roundResults = rounds.map(roundOf);
  const between = rounds.includes('new') && rounds.includes('new-r2')
    ? { standard: compare('new-r2', 'new', juryRecords, words, FAMILIES, 'standard'), open: compare('new-r2', 'new', juryRecords, words, FAMILIES, 'open') }
    : null;

  return {
    split: o.split,
    at: new Date().toISOString(),
    booksCommit: contexts.booksCommit,
    candidates: rounds,
    baselines,
    arms: o.arms,
    judges: families('standard', rounds).map((f) => JUDGES[f]),
    openJudges: families('open', rounds).map((f) => JUDGES[f]),
    controlJudges: families('standard', [CONTROL.candidate]).map((f) => JUDGES[f]),
    novices: READERS.filter((f) => noviceRecords.some((r) => r.family === f)).map((f) => NOVICES[f]),
    registerJudges: families('register', rounds).map((f) => JUDGES[f]),
    promptVersions: { jury: JURY_PROMPT_VERSION, open: OPEN_PROMPT_VERSION, register: REGISTER_PROMPT_VERSION, novice: NOVICE_PROMPT_VERSION },
    items: items.map((i) => ({ id: i.id, arms: [...(texts.get(i.id)?.keys() ?? [])] })),
    noContext: items.filter((i) => !contexts.items[i.id]).map((i) => i.id),
    missing,
    errors,
    rounds: roundResults,
    between,
    control,
    novice,
    noviceWriter,
    metrics: metricRows,
    metricsPerItem: Object.fromEntries([...metrics.entries()].map(([id, m]) => [id, Object.fromEntries(m)])),
    /** Q/report-note-<split>.md, printed under the header: what the protocol's amendments say about this split. */
    note: existsSync(join(o.q, `report-note-${reportName(o)}.md`)) ? readFileSync(join(o.q, `report-note-${reportName(o)}.md`), 'utf8').trim() : null,
    studentsSplit: studentsFrom,
    students: students ? studentComparisons(students) : null,
  };
}

const pct = (x: number | null) => (x !== null && Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : '–');
const f1 = (x: number | null) => (x !== null && Number.isFinite(x) ? x.toFixed(1) : '–');
const judgeName = (f: string) => (f === POOLED ? '**pooled**' : f);

function winTable(out: string[], c: ComparisonResult, withCriteria: boolean) {
  out.push('| Judge | Items | Win rate | 95% interval | Order flips | Length ratio | Length-controlled |', '|---|---|---|---|---|---|---|');
  for (const x of c.rows) out.push(`| ${judgeName(x.family)} | ${x.items} | ${pct(x.winRate)} | ${pct(x.lo)} – ${pct(x.hi)} | ${pct(x.flipRate)} | ${x.lengthRatio.toFixed(2)} | ${pct(x.lengthControlled)} |`);
  const keys = criterionKeys(c.prompt);
  if (withCriteria && keys.length) {
    out.push('', `| Judge | ${keys.join(' | ')} |`, `|---|${keys.map(() => '---').join('|')}|`);
    for (const x of c.rows) out.push(`| ${judgeName(x.family)} | ${keys.map((k) => pct(x.criteria[k] ?? null)).join(' | ')} |`);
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
  if (!cs.some((c) => c.rows.length)) {
    out.push('No pairs judged.', '');
    return;
  }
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

/** "round 1" for `new`, "round 2" for `new-r2`, "round 3" for `new-r3`, nothing for an arm that is not the pipeline's. */
const roundName = (arm: Arm) => (CANDIDATE_ARMS.includes(arm) ? `round ${CANDIDATE_ARMS.indexOf(arm) + 1}` : '');
const roundLabel = (arm: Arm) => `\`${arm}\`${roundName(arm) ? ` (${roundName(arm)})` : ''}`;

/** Amendments 3 and 4: what happened to round 2, said on the test split, whose numbers are all round 1. */
function passBarTable(out: string[], rounds: Report['rounds']) {
  if (rounds.length === 1) {
    out.push('| Bar | Result | Numbers |', '|---|---|---|');
    for (const l of rounds[0].passBar) out.push(`| ${l.bar} | ${l.status} | ${l.detail} |`);
    return;
  }
  // One row per bar, one column per round; a line only one round has (a reader that read only one arm) shows – in the other.
  const labels = [...new Set(rounds.flatMap((r) => r.passBar.map((l) => l.bar)))];
  out.push(`| Bar | ${rounds.map((r) => roundLabel(r.candidate)).join(' | ')} |`, `|---|${rounds.map(() => '---').join('|')}|`);
  for (const bar of labels) {
    out.push(`| ${bar} | ${rounds.map((r) => {
      const l = r.passBar.find((x) => x.bar === bar);
      return l ? `${l.status}: ${l.detail}` : '–';
    }).join(' | ')} |`);
  }
}

function renderMarkdown(r: Report): string {
  const out: string[] = [];
  const famList = (js: ModelSpec[]) => js.map((j) => `${j.family} = ${j.provider}/${j.model} (${j.effort})`).join(', ') || 'none';
  const two = r.rounds.length > 1;
  const heading = (c: ComparisonResult, suffix = '') => `### ${two ? `${roundName(c.candidate)}: ` : ''}\`${c.candidate}\` against \`${c.other}\`${suffix}`;
  out.push(`# Quality round: ${r.split} split`, '');
  if (r.split === 'dev') out.push('The dev split is a smoke test of the harness, never evidence (PROTOCOL.md).', '');
  out.push(`Generated ${r.at}. Current arm from politost-books ${r.booksCommit}. Candidate ${two ? 'arms' : 'arm'}: ${r.candidates.map(roundLabel).join(', ')}, against ${r.baselines.map((a) => `\`${a}\``).join(', ') || 'nothing'}. Prompts: ${r.promptVersions.jury}, ${r.promptVersions.open}, ${r.promptVersions.novice}.`, '');
  if (r.note) out.push(r.note, '');
  out.push(`Items: ${r.items.length}. ${r.items.map((i) => `${i.id} (${i.arms.join(', ') || 'no arms'})`).join('; ')}.`, '');
  if (r.noContext.length) out.push(`No context in \`context.json\` for ${r.noContext.join(', ')}: no model answers for them; their metrics still count.`, '');
  const m = r.missing;
  out.push(`Answers still missing (failed or not run): standard jury and novice ${m.main.missing} of ${m.main.of} (${m.main.families.join(', ')}); open prompt ${m.open.missing} of ${m.open.of} (${m.open.families.join(', ')}); ${m.register ? `register prompt ${m.register.missing} of ${m.register.of} (${m.register.families.join(', ')}); ` : ''}negative control ${m.control.missing} of ${m.control.of} (${m.control.families.join(', ')}). The numbers below use what is cached.`, '');

  out.push('## Layer 1: jury', '');
  out.push(`Judges with verdicts: ${famList(r.judges)}. Win rate counts a tie as half; both orders of a pair are averaged, so a verdict that flips with the order counts as a tie. Interval: 95% bootstrap over items (10,000 resamples, fixed seed). "Pooled" is every judge but Claude; Claude is reported apart and never pooled. Length-controlled: logistic regression of the score on the log word-count ratio, read at ratio 1. When every pair has the same score the regression has nothing to fit: the table shows – and the length table below is the check.`, '');
  for (const round of r.rounds) {
    for (const c of round.jury) {
      out.push(heading(c), '');
      if (c.rows.length) winTable(out, c, true);
      else out.push('No verdicts.', '');
    }
    if (round.textbookFull?.rows.length) {
      out.push(heading(round.textbookFull, ', items whose textbook match is not partial (sensitivity)'), '');
      winTable(out, round.textbookFull, false);
    }
  }
  if (r.between) {
    out.push('### `new-r2` against `new` (information, no bar)', '');
    if (r.between.standard.rows.length) winTable(out, r.between.standard, true);
    else out.push('No verdicts.', '');
  }
  for (const round of r.rounds) {
    out.push(`### Length${two ? `, ${roundLabel(round.candidate)}` : ''}`, '');
    lengthTable(out, round.jury);
    out.push(`### Pairs not won${two ? `, ${roundLabel(round.candidate)}` : ''}`, '');
    notWonList(out, round.jury);
  }

  out.push('## Layer 1, open prompt', '');
  out.push(`No criteria, no rubric, no word about length or objectives: "Which one should the student study from to understand the topic and pass the exam?" (${r.promptVersions.open}). It checks that the standard win does not come from a rubric that mirrors how the pipeline writes. Judges with verdicts: ${famList(r.openJudges)}.`, '');
  if (r.rounds.some((x) => x.open.length) || r.between?.open.rows.length) {
    for (const round of r.rounds) {
      for (const c of round.open) {
        out.push(heading(c, ', open prompt'), '');
        winTable(out, c, false);
      }
    }
    if (r.between?.open.rows.length) {
      out.push('### `new-r2` against `new`, open prompt (information, no bar)', '');
      winTable(out, r.between.open, false);
    }
    for (const round of r.rounds.filter((x) => x.open.length)) {
      out.push(`### Length, open prompt${two ? `, ${roundLabel(round.candidate)}` : ''}`, '');
      lengthTable(out, round.open);
      out.push(`### Pairs not won, open prompt${two ? `, ${roundLabel(round.candidate)}` : ''}`, '');
      notWonList(out, round.open);
    }
  } else out.push('Not run.', '');

  if (r.missing.register) {
    out.push('## Layer 1, register prompt', '');
    out.push(`Amendment 5: a professor choosing the textbook of a first-year engineering course compares the register of a university text, the precision of terms, the full hypotheses of statements, the rigour of proofs and derivations, and whether a serious student can still learn from the text (${r.promptVersions.register}). Both orders, quotes required, Claude apart. Judges with verdicts: ${famList(r.registerJudges)}.`, '');
    const shown = r.rounds.filter((x) => x.register.length);
    if (!shown.length) out.push('Not run.', '');
    for (const round of shown) {
      for (const c of round.register) {
        out.push(heading(c, ', register prompt'), '');
        winTable(out, c, true);
      }
      out.push(`### Length, register prompt${two ? `, ${roundLabel(round.candidate)}` : ''}`, '');
      lengthTable(out, round.register);
      out.push(`### Pairs not won, register prompt${two ? `, ${roundLabel(round.candidate)}` : ''}`, '');
      notWonList(out, round.register);
    }
  }

  out.push('## Negative control', '');
  out.push(`\`current\` (the published builder text) against the human baselines, standard prompt. If the jury handed every builder text a win, \`current\` would win these too. Judges with verdicts: ${famList(r.controlJudges)}.`, '');
  if (r.control.length) {
    for (const c of r.control) {
      out.push(`### \`${c.candidate}\` against \`${c.other}\``, '');
      winTable(out, c, false);
    }
  } else out.push('Not run.', '');

  out.push('## Layer 2: novice reader', '');
  out.push(`Readers with answers: ${famList(r.novices)}, two runs each. Words: prose words plus one per formula. "Quotes found" is the share of stuck points whose quote is in the text; "verified" counts only those. Bar 2 is decided on verified stuck points per 1,000 words. The amended rule (amendment 3) pools the readers outside Claude that have every reading of both arms compared; a reader with a reading missing has its own line in the pass bar and is left out of that pool. The original rule, in force when round 1 was measured, pools every reader outside Claude on the readings that have a partner in the other arm. These tables use every reading. The kind table gives the mean stuck points of each kind per reading, unverified.`, '');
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
    out.push('Means over the items each arm has. Gulpease on the prose with maths, code and labels removed. Words per sentence and sentences under 10 words (amendment 5, bar 3): maths removed, sentences split after a full stop, sentences of at least 3 words, pooled over the items.', '', '| Arm | Items | Words | Gulpease | Sentences over 40 words | Words per sentence | Sentences under 10 words | Worked examples |', '|---|---|---|---|---|---|---|---|');
    for (const x of r.metrics) out.push(`| ${x.arm} | ${x.items} | ${Math.round(x.words)} | ${f1(x.gulpease)} | ${pct(x.longSentences)} | ${f1(x.sentenceWords)} | ${pct(x.shortSentences)} | ${f1(x.examples)} |`);
    out.push('');
  } else out.push('Not run.', '');

  for (const round of r.rounds.filter((x) => x.budget?.length)) {
    out.push(`## Length budget${two ? `, ${roundLabel(round.candidate)}` : ''}`, '');
    out.push(`Amendment 6, bar 1. Budget words: the builder's count (\`budgetWords\`: prose words of the source text, no maths, no ::: lines, no markers). Limit: the upper figure of the depth plus ${Math.round(BUDGET_SLACK * 100)}%. Harness words: the count of the other tables (one per formula). The other arms are shown for comparison and have no limit.`, '');
    const others = r.baselines.filter((a) => a === 'new-r3' || a === 'current');
    const row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
    const head = ['Item', 'Depth', 'Limit', `${round.candidate} budget words`, `${round.candidate} harness words`, ...others.map((a) => `${a} harness words`)];
    out.push(row(head), row(head.map(() => '---')));
    for (const b of round.budget!) {
      const per = r.metricsPerItem[b.item] ?? {};
      const limit = b.depth ? Math.round(budgetLimit(b.depth) * (1 + BUDGET_SLACK)) : null;
      out.push(row([b.item, b.depth ?? '–', limit ?? '–', `${b.words}${b.depth && overBudget(b.words, b.depth) ? ' (over)' : ''}`, per[round.candidate]?.words ?? '–', ...others.map((a) => per[a]?.words ?? '–')]));
    }
    out.push('');
  }

  for (const round of r.rounds.filter((x) => x.tightening)) {
    const t = round.tightening!;
    out.push(`## Tightening${two ? `, ${roundLabel(round.candidate)}` : ''}`, '');
    out.push(`Amendment 8. \`${round.candidate}\` is the round-3 text of each section, with the one tightening call applied to each section more than ${Math.round(BUDGET_SLACK * 100)}% over the limit of its depth. Budget words before and after the call; a refused answer leaves the round-3 text. The register line against round 3, the teaching jury against round 3 and the second correctness line count only the tightened sections.`, '');
    const row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
    out.push(row(['Item', 'Depth', 'Limit', 'Before', 'After', 'Call', 'Still over']), row(['---', '---', '---', '---', '---', '---', '---']));
    for (const x of t.sections) {
      const limit = x.depth ? budgetLimit(x.depth) : null;
      const call = !x.ran ? 'not needed' : x.kept ? 'kept' : `refused: ${x.note ?? 'no reason recorded'}`;
      out.push(row([x.item, x.depth ?? '–', limit ?? '–', x.before, x.after, call, x.depth && overBudget(x.after, x.depth) ? 'yes' : 'no']));
    }
    out.push('');
    if (t.newFindings?.length) {
      out.push('Blocker and major findings on the tightened sections that the review of the round-3 text did not have:', '');
      for (const f of t.newFindings) out.push(`- ${f.item} (${f.severity}${f.quoteInOriginal ? ', the quoted text is in round 3 too' : ''}): "${f.quote}" ${f.message}`);
      out.push('');
    }
  }

  out.push('## Correctness (bar 5)', '');
  const withRows = r.rounds.filter((x) => x.correctness.length);
  if (withRows.length) {
    out.push('Blocker + major findings of one full-mode reviewer call on the published section (`current`, from `correctness/<id>.json`) and on the final section of each round. Round 1 comes from `correctness/<id>.json`, round 2 from the final review in its own pipeline record (`arms/new-r2/<id>.json`). "Earlier call" is the same reviewer on the section before its last fix.', '');
    for (const round of withRows) {
      const cand = round.candidate;
      const rows = round.correctness;
      const sum = (f: (c: CorrectnessRow) => number | null) => rows.reduce((a, c) => a + (f(c) ?? 0), 0);
      const same = rows.filter((c) => c.sameRevision);
      const disagree = same.filter((c) => c.newBeforeFix !== null && c.newBeforeFix !== c.new);
      if (two) out.push(`### ${roundLabel(cand)}`, '');
      out.push(`| Item | current | ${cand} | ${cand}, earlier call | Same ${cand} revision |`, '|---|---|---|---|---|');
      for (const c of rows) out.push(`| ${c.item} | ${c.current} | ${c.new} | ${c.newBeforeFix ?? '–'} | ${c.sameRevision ? 'yes' : 'no'} |`);
      out.push(`| **total** | ${sum((c) => c.current)} | ${sum((c) => c.new)} | ${sum((c) => c.newBeforeFix)} | ${same.length} |`, '');
      out.push(`Reviewer repeatability: on the ${same.length} items where both calls saw the same ${cand} revision, the two counts differ on ${disagree.length}${disagree.length ? ` (${disagree.map((c) => `${c.item} ${c.newBeforeFix} vs ${c.new}`).join(', ')})` : ''}.`, '');
    }
  } else out.push('No review findings for this split.', '');

  out.push('## Pass bar', '');
  if (!r.candidates.some((c) => CANDIDATE_ARMS.includes(c))) out.push(`The candidate here is \`${r.candidates[0]}\`, not a pipeline arm: these lines only exercise the harness.`, '');
  const registerRound = r.rounds.some((x) => REGISTER_ROUNDS.includes(x.candidate));
  if (two) out.push(registerRound ? `${r.rounds.map((x) => roundLabel(x.candidate)).join(' and ')} side by side, each against the same baselines.` : 'Round 1 and round 2 side by side, each against the same baselines.', '');
  if (registerRound) out.push('A round of the academic register (amendment 5) has the bars of amendment 5: the register jury, the teaching jury, the sentence shape, the novice reader, the small students and correctness. Gulpease and long sentences are information and decide nothing.', '');
  if (r.rounds.some((x) => TIGHTEN_ROUNDS.includes(x.candidate))) out.push('A tightening round (amendment 8) is round 3\'s text with each section over its budget tightened once. Its bars: length, the register jury (against round 3 on the tightened sections only), the teaching jury, the novice reader, the small students, correctness (and no new finding on the tightened sections) and the sentence shape. The mean length, Gulpease and the teaching jury against round 3 are information and decide nothing.', '');
  if (r.rounds.some((x) => LENGTH_ROUNDS.includes(x.candidate))) out.push('A length round (amendment 6) has the bars of amendment 6 as amended by 7: length, the register jury (against round 3 too), the teaching jury, the novice reader, the small students, correctness and the sentence shape. Amendment 7 raises the cap on the mean length to 1.35 times current; the register line against round 3 is reported as measured. Gulpease and the teaching jury against round 3 are information and decide nothing.', '');
  passBarTable(out, r.rounds);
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
