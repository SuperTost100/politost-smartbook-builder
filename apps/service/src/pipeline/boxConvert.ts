// Converting a book written before boxes existed: each bold-label statement of its sections becomes a box block.
// Finding the labels, writing the boxes and checking the result are code (packages/content/src/boxConvert.ts). Where a
// statement ends is decided by code when it can, otherwise by two model calls that see only numbered blocks and answer
// with a number, and by a stronger model when the two disagree. No model writes text of the book.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  chapterProblems, codeEnd, compileChapter, dropUnusedNumbers, findStatements, splitRepeatedIds, labelNormalForm, lintSection, parseLabel, splitBlocks, unwriteBoxes, writeBoxes,
  type FoundStatement, type FoundStatements, type SkippedLabel,
} from '@smartbuilder/content';
import type { ContentRevision, Outline, Route } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { runRole } from '../llm/index.ts';
import { currentHead, currentHeads, getProject, insertIssue, rewriteHead } from '../repo/index.ts';
import { bookContext, chapterInput, knownFormulaKeys, relint } from '../routes/views.ts';
import { boxEndPrompt, boxEndSchema, exampleNextPrompt, exampleNextSchema } from './prompts.ts';
import { loadOutline } from './util.ts';

/** Bump when the question or the rules of the decision change, so cached decisions are not reused. */
export const BOX_END_VERSION = 3;

/** The routes of the decision: two independent samples, and the stronger model that settles a disagreement. */
export interface BoxEndRoutes { samples: [Route, Route]; third: Route }

/**
 * Chosen on the labelled set of 147 statements (src/eval/box-ends.json, scored by src/eval/score-box-ends.ts): two Sonnet
 * samples left 2 wrong ends unmarked and 3 of 147 uncertain, and with the check of worked examples (the first sample's
 * route) none unmarked and 7 uncertain. Two GPT-6-Luna samples left 10 and 13 unmarked with the two earlier versions of
 * the question, and one sample of each left 1 unmarked but 22 uncertain.
 */
export const BOX_END_ROUTES: BoxEndRoutes = {
  samples: [{ provider: 'claude', model: 'claude-sonnet-5-5', effort: 'low' }, { provider: 'claude', model: 'claude-sonnet-5-5', effort: 'low' }],
  third: { provider: 'codex', model: 'gpt-6.1-sol', effort: 'medium' },
};

/** What a third reading says the block after a worked example's agreed end is (see checkExampleEnd). */
export type ExampleNext = 'continuation' | 'variant' | 'new';

/** Where a statement ends, and how that was decided. `end` is a block index of the section. */
export interface EndDecision {
  end: number;
  how: 'code' | 'agreement' | 'third';
  /** The two samples, as block indices of the section. */
  answers?: [number, number];
  /** For a worked example whose agreed end leaves room for a longer one: what the check read the next block as. */
  next?: ExampleNext;
  /** The two samples disagreed, or the check of an example did not confirm its end: the owner checks this box. */
  uncertain: boolean;
}

/** Answers already paid for, by key (see decisionKey and checkKey). */
export interface DecisionCache {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

/** A cache in a JSON file, written after every answer so an interrupted run keeps what it paid for. */
export function fileCache(path: string): DecisionCache {
  const data: Record<string, unknown> = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  return {
    get: (key) => data[key],
    set: (key, value) => {
      data[key] = value;
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(`${path}.tmp`, JSON.stringify(data));
      renameSync(`${path}.tmp`, path);
    },
  };
}

const MAX_CONTEXT = 600;

/** The question as the model sees it: the blocks from the label to the limit, the block after them, and the first possible answer. */
export function boxEndQuestion(language: string, found: FoundStatements, s: FoundStatement) {
  const blocks = found.blocks.slice(s.block, s.limit + 1).map((b) => b.text);
  const next = found.blocks[s.limit + 1]?.text;
  const after = { reason: s.limitReason, text: next && (next.length > MAX_CONTEXT ? `${next.slice(0, MAX_CONTEXT)} …` : next) };
  return { language, kind: s.to.kind ?? s.to.box, blocks, first: s.minEnd - s.block + 1, after };
}
export type BoxEndQuestion = ReturnType<typeof boxEndQuestion>;

/** The key of a decision: the section revision, the blocks the model reads, the routes and the version of the question. */
export function decisionKey(revisionId: string, q: BoxEndQuestion, routes: BoxEndRoutes): string {
  return createHash('sha256').update(JSON.stringify({ v: BOX_END_VERSION, revisionId, q, routes })).digest('hex');
}

export interface DecideCall { projectId: string; signal?: AbortSignal }

/** One answer: the number (1 = the label's block) of the statement's last block. `candidates` are two answers that disagree. */
export async function askEnd(ctx: AppContext, call: DecideCall, q: BoxEndQuestion, route: Route, role: 'bulk' | 'reviewer', candidates?: [number, number]): Promise<number> {
  const r = await runRole(ctx, { role, route, ...boxEndPrompt({ ...q, ...(candidates ? { candidates } : {}) }), schema: boxEndSchema(q.first, q.blocks.length), projectId: call.projectId, signal: call.signal });
  return r.data.last;
}

/** Two samples that agree decide; otherwise the third answer decides and the statement is uncertain. Answers count from 1. */
export async function settle(x: number, y: number, third: (candidates: [number, number]) => Promise<number>): Promise<{ last: number; how: 'agreement' | 'third'; uncertain: boolean }> {
  if (x === y) return { last: x, how: 'agreement', uncertain: false };
  return { last: await third([x, y]), how: 'third', uncertain: true };
}

/** The version of the example check, kept apart from BOX_END_VERSION so adding the check reuses the decisions already made. */
export const EXAMPLE_CHECK_VERSION = 2;

/**
 * Whether a worked example's end gets the check: two samples agreed on it and a longer end was possible. The two misses of the
 * labelled set were such examples, ended before a paragraph that continued them with a variant.
 */
export const needsExampleCheck = (q: BoxEndQuestion, last: number, uncertain: boolean) => q.kind === 'example' && !uncertain && last < q.blocks.length;

/** The check's question: the example up to its end (answers count from 1) and the block after it. */
export const exampleCheckQuestion = (q: BoxEndQuestion, last: number) => ({ language: q.language, example: q.blocks.slice(0, last), next: q.blocks[last] });

export function checkKey(revisionId: string, q: ReturnType<typeof exampleCheckQuestion>, route: Route): string {
  return createHash('sha256').update(JSON.stringify({ check: EXAMPLE_CHECK_VERSION, revisionId, q, route })).digest('hex');
}

/** One reading of the block after an example's end, by a sample of a different question. */
export async function askExampleNext(ctx: AppContext, call: DecideCall, q: ReturnType<typeof exampleCheckQuestion>, route: Route): Promise<ExampleNext> {
  const r = await runRole(ctx, { role: 'bulk', route, ...exampleNextPrompt(q), schema: exampleNextSchema, projectId: call.projectId, signal: call.signal });
  return r.data.next;
}

/**
 * Where one statement ends: by code, by two samples that agree, or by the third route when they do not (then uncertain). A
 * worked example whose agreed end leaves room for a longer one is then checked by one more sample that reads the block after
 * the end; unless that block is "new" text, the box is uncertain.
 */
export async function decideEnd(
  ctx: AppContext, call: DecideCall,
  a: { language: string; revisionId: string; found: FoundStatements; statement: FoundStatement; routes?: BoxEndRoutes; cache?: DecisionCache },
): Promise<EndDecision> {
  const { found, statement: s } = a;
  const byCode = codeEnd(found, s);
  if (byCode !== null) return { end: byCode, how: 'code', uncertain: false };
  const routes = a.routes ?? BOX_END_ROUTES;
  const q = boxEndQuestion(a.language, found, s);
  const key = decisionKey(a.revisionId, q, routes);
  // Two identical statements of a section ask the same question. The first one decided owns the key; for the other, whose
  // blocks the stored ends do not fit, the key also holds its position, so neither overwrites the other's decision.
  const twinKey = createHash('sha256').update(`${key}|${s.block}`).digest('hex');
  const owner = (k: string) => { const v = a.cache?.get(k); return v === undefined || validDecision(v, s) !== undefined || !isDecision(v); };
  let decision = validDecision(a.cache?.get(key), s) ?? validDecision(a.cache?.get(twinKey), s);
  if (!decision) {
    const [x, y] = await Promise.all(routes.samples.map((route) => askEnd(ctx, call, q, route, 'bulk')));
    const r = await settle(x, y, (c) => askEnd(ctx, call, q, routes.third, 'reviewer', c));
    const at = (n: number) => s.block + n - 1;
    decision = { end: at(r.last), how: r.how, answers: [at(x), at(y)], uncertain: r.uncertain };
    a.cache?.set(owner(key) ? key : twinKey, decision);
  }
  const last = decision.end - s.block + 1;
  if (!needsExampleCheck(q, last, decision.uncertain)) return decision;
  const cq = exampleCheckQuestion(q, last);
  const ckey = checkKey(a.revisionId, cq, routes.samples[0]);
  const stored = a.cache?.get(ckey);
  let next: ExampleNext | undefined = stored === 'continuation' || stored === 'variant' || stored === 'new' ? stored : undefined;
  if (!next) {
    next = await askExampleNext(ctx, call, cq, routes.samples[0]);
    a.cache?.set(ckey, next);
  }
  return { ...decision, next, uncertain: next !== 'new' };
}

/**
 * A cached decision when it fits the statement, else undefined, so the decision is made again. The key holds the blocks the
 * model read but not where they sit, so the twin of a statement elsewhere in the same section shares it; its ends lie outside
 * this statement's blocks, because statements do not overlap.
 */
/** A stored decision of any statement: the shape of EndDecision with whole-number ends. */
function isDecision(v: unknown): boolean {
  const d = v as Partial<EndDecision> | null;
  return typeof d === 'object' && d !== null && Number.isInteger(d.end) && (d.how === 'agreement' || d.how === 'third') && typeof d.uncertain === 'boolean'
    && Array.isArray(d.answers) && d.answers.length === 2 && d.answers.every((n) => Number.isInteger(n));
}

function validDecision(v: unknown, s: FoundStatement): EndDecision | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const d = v as Partial<EndDecision>;
  const inRange = (n: unknown) => Number.isInteger(n) && (n as number) >= s.minEnd && (n as number) <= s.limit;
  if (!inRange(d.end) || (d.how !== 'agreement' && d.how !== 'third') || typeof d.uncertain !== 'boolean') return undefined;
  if (!Array.isArray(d.answers) || d.answers.length !== 2 || !d.answers.every(inRange)) return undefined;
  return { end: d.end!, how: d.how, answers: [d.answers[0], d.answers[1]], uncertain: d.uncertain };
}

/** A statement of a section and what was decided for it. */
export interface PlannedStatement { statement: FoundStatement; decision: EndDecision }

/** One section of the plan: what would be written, or why it is left as it is. */
export interface SectionPlan {
  nodeId: string;
  title: string;
  chapter: number;
  revisionId: string;
  /** The revision of every text of the chapter when the plan was made: which old numbers are referenced depends on them. */
  chapterRevisions: Record<string, string | null>;
  skipped: SkippedLabel[];
  statements: PlannedStatement[];
  /** The converted text; null when there is nothing to convert or the guard refused it. */
  converted: string | null;
  /** Why the guard refused the conversion; empty when it passed. */
  refused: string[];
  /** The citations of the converted text, by block index. */
  citations: Record<string, string[]>;
}

/** The block index each block of the original text has in the converted one. */
function blockTargets(found: FoundStatements, planned: PlannedStatement[]): number[] {
  const markBlock = (p: PlannedStatement) => found.blocks.findIndex((b) => b.start === p.statement.mark!.line);
  const marks = new Map(planned.filter((p) => p.statement.mark).map((p) => [markBlock(p), p]));
  const target: number[] = [];
  const boxOf = new Map<PlannedStatement, number>();
  let next = 0;
  for (let i = 0; i < found.blocks.length; ) {
    if (marks.has(i)) { i++; continue; }
    const p = planned.find((x) => x.statement.block === i);
    if (p) {
      boxOf.set(p, next);
      for (let k = i; k <= p.decision.end; k++) target[k] = next;
      next++;
      i = p.decision.end + 1;
    } else target[i++] = next++;
  }
  for (const [i, p] of marks) target[i] = boxOf.get(p)!;
  return target;
}

/** How many blocks the converted text has: each box is one block, and an exam mark joins its proof's box. */
export const blocksAfter = (found: FoundStatements, planned: PlannedStatement[]) => new Set(blockTargets(found, planned)).size;

/**
 * The citations of the converted text. Blocks outside the boxes keep theirs; a box gets those of every block it holds, and
 * a removed exam mark gives its own to the proof that takes it.
 */
export function boxCitations(found: FoundStatements, planned: PlannedStatement[], old: Record<string, string[]>): Record<string, string[]> {
  const target = blockTargets(found, planned);
  const out: Record<string, string[]> = {};
  for (const [from, ids] of Object.entries(old)) {
    const to = target[Number(from)];
    if (to === undefined || !ids.length) continue;
    out[String(to)] = [...new Set([...(out[String(to)] ?? []), ...ids])];
  }
  return out;
}

const key = (f: { rule: string; message: string }) => `${f.rule}|${f.message}`;
const count = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
/** The items of `after` that `before` does not have as many times. */
function added(before: string[], after: string[]): string[] {
  const b = count(before);
  const out: string[] = [];
  for (const [x, n] of count(after)) for (let k = b.get(x) ?? 0; k < n; k++) out.push(x);
  return out;
}

/**
 * Why a converted section must not be written, or an empty list. Undoing the boxes must give the original text back byte for
 * byte, up to the label normal form (labelNormalForm); the section must have no box lint finding and no finding of another
 * rule that it did not have before; its blocks must be the ones the citations were mapped to; and the chapter, compiled with
 * it, must not get a content-core error or warning it did not have.
 */
export function guardSection(a: {
  original: string; converted: string; language: string; found: FoundStatements; planned: PlannedStatement[]; sectionId: string;
  knownFormulaKeys: Set<string>; compileWith: (markdown: string) => { markdown: string; number: number };
}): string[] {
  const out: string[] = [];
  const statements = a.planned.map((p) => p.statement);
  const back = unwriteBoxes(a.converted, a.language);
  const normal = unwriteBoxes(labelNormalForm(a.original, a.language, statements), a.language);
  if (back !== normal) {
    const at = [...back.split('\n').keys()].find((i) => back.split('\n')[i] !== normal.split('\n')[i]) ?? 0;
    out.push(`undoing the boxes does not give the text back (first difference at line ${at + 1})`);
  }
  const lintOpts = { sectionId: a.sectionId, language: a.language, knownFormulaKeys: a.knownFormulaKeys };
  const before = lintSection(a.original, lintOpts);
  const after = lintSection(a.converted, lintOpts);
  for (const f of after.filter((x) => x.rule === 'box')) out.push(`box lint: ${f.message}`);
  for (const f of added(before.filter((x) => x.rule !== 'box').map(key), after.filter((x) => x.rule !== 'box').map(key))) out.push(`new lint finding: ${f}`);
  const expected = blocksAfter(a.found, a.planned);
  if (splitBlocks(a.converted).length !== expected) out.push(`the converted text has ${splitBlocks(a.converted).length} blocks, ${expected} expected`);
  try {
    const problems = (markdown: string) => { const c = a.compileWith(markdown); return chapterProblems(c.markdown, c.number); };
    for (const p of added(problems(a.original), problems(a.converted))) out.push(`chapter validation: ${p}`);
  } catch (err) {
    out.push(`the chapter does not compile: ${err instanceof Error ? err.message : err}`);
  }
  return out;
}

export interface ConvertOptions {
  /** Only this chapter (1-based). */
  chapter?: number;
  routes?: BoxEndRoutes;
  cache?: DecisionCache;
  signal?: AbortSignal;
  /** Statements decided at the same time. */
  concurrency?: number;
  onProgress?: (message: string) => void;
  /** Replaces decideEnd, for tests. */
  decide?: typeof decideEnd;
}

/** Runs `fn` over `items` with at most `n` at a time, keeping the order of the results. */
async function pool<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  let failed = false;
  // After a failure no new item starts, so a run that stops on a usage limit makes no more calls; running ones finish.
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i]); } catch (err) { failed = true; throw err; }
    }
  }));
  return out;
}

/**
 * What the conversion would write, section by section: the statements found and where each ends, the labels left alone and
 * why, and the converted text or the reasons the guard refused it. Model calls are made here (cached); nothing is written.
 * The closing section of a chapter that guides to the exam is left alone, and its labels are listed as skipped.
 */
export async function planConversion(ctx: AppContext, projectId: string, opts: ConvertOptions = {}): Promise<SectionPlan[]> {
  const language = getProject(ctx, projectId).language;
  const outline: Outline | undefined = loadOutline(ctx, projectId, true)?.outline;
  if (!outline) return [];
  const heads = currentHeads(ctx, projectId);
  const { known, opts: compileOpts } = bookContext(ctx, projectId, outline, heads);
  const formulaKeys = knownFormulaKeys(ctx, projectId);
  const plans: SectionPlan[] = [];
  for (const [ci, chapter] of outline.chapters.entries()) {
    if (opts.chapter !== undefined && opts.chapter !== ci + 1) continue;
    const chapterNodes = [chapter.id, ...chapter.sections.map((s) => s.id)];
    const chapterTexts = chapterNodes.map((id) => heads.get(id)?.markdown ?? '');
    const chapterRevisions = Object.fromEntries(chapterNodes.map((id) => [id, heads.get(id)?.id ?? null]));
    const nodes = [{ id: chapter.id, title: `Introduction of ${chapter.title}`, guide: false }, ...chapter.sections.map((s) => ({ id: s.id, title: s.title, guide: s.role === 'exam-guide' }))];
    for (const node of nodes) {
      const head = heads.get(node.id);
      if (!head) continue;
      const f = findStatements(head.markdown, language);
      dropUnusedNumbers(f.statements, chapterTexts, language);
      f.statements = splitRepeatedIds(f, head.markdown.split('\n'));
      const plan: SectionPlan = { nodeId: node.id, title: node.title, chapter: ci + 1, revisionId: head.id, chapterRevisions, skipped: f.skipped, statements: [], converted: null, refused: [], citations: {} };
      plans.push(plan);
      if (node.guide) {
        plan.skipped = [...f.statements.map((s) => ({ line: s.line, text: head.markdown.split('\n')[s.line].slice(0, 70), reason: 'in the exam guide section' })), ...f.skipped.map((s) => ({ ...s, reason: 'in the exam guide section' }))].sort((x, y) => x.line - y.line);
        continue;
      }
      if (!f.statements.length) continue;
      opts.onProgress?.(`Chapter ${ci + 1}: ${node.title} (${f.statements.length} statements)`);
      const decide = opts.decide ?? decideEnd;
      const decisions = await pool(f.statements, opts.concurrency ?? 4, (statement) =>
        decide(ctx, { projectId, signal: opts.signal }, { language, revisionId: head.id, found: f, statement, routes: opts.routes, cache: opts.cache }));
      plan.statements = f.statements.map((statement, i) => ({ statement, decision: decisions[i] }));
      const converted = writeBoxes(head.markdown, language, f, plan.statements.map((p) => ({ statement: p.statement, end: p.decision.end })));
      const compileWith = (markdown: string) => {
        const input = chapterInput(outline, ci, new Map([...heads, [node.id, { ...head, markdown }]]));
        return { markdown: compileChapter(input, known, compileOpts).markdown, number: ci + 1 };
      };
      plan.refused = guardSection({ original: head.markdown, converted, language, found: f, planned: plan.statements, sectionId: node.id, knownFormulaKeys: formulaKeys, compileWith });
      if (!plan.refused.length) {
        plan.converted = converted;
        plan.citations = boxCitations(f, plan.statements, head.citations);
      }
    }
    // Each section was checked with the rest of the chapter as it is; the chapter with all its boxes is checked once more.
    const mine = plans.filter((p) => p.chapter === ci + 1 && p.converted);
    if (mine.length > 1) {
      const all = new Map(heads);
      for (const p of mine) all.set(p.nodeId, { ...heads.get(p.nodeId)!, markdown: p.converted! });
      const problems = (h: Map<string, { markdown: string }>) => chapterProblems(compileChapter(chapterInput(outline, ci, h), known, compileOpts).markdown, ci + 1);
      const fresh = added(problems(heads), problems(all));
      if (fresh.length) for (const p of mine) { p.refused = fresh.map((x) => `chapter validation with every box of the chapter: ${x}`); p.converted = null; }
    }
  }
  return plans;
}

export interface WriteResult {
  /** Sections written as a new revision. */
  written: string[];
  /** Sections whose text changed after the plan was made: left alone, a new run converts them. */
  stale: string[];
  /** Issues opened for statements whose end the samples disagreed on. */
  issues: number;
}

/** The issue that asks the owner to check where an uncertain box ends. */
function uncertainIssue(found: FoundStatements, p: PlannedStatement, language: string): { quote: string; message: string; suggestion: string } {
  const start = (i: number) => {
    const line = found.blocks[i].text.split('\n').find((l) => l.trim()) ?? '';
    return line.length > 60 ? `${line.slice(0, 60)}…` : line;
  };
  const [a, b] = p.decision.answers!;
  // The quote is the first line of the box's body, which the converted text still has: the label is gone.
  const s = p.statement;
  const labelLine = found.blocks[s.block].text.split('\n')[s.line - found.blocks[s.block].start];
  const rest = labelLine.slice(parseLabel(labelLine, language)?.end ?? 0).trim();
  // A label alone on its line: the body starts on the next line of its block, or in the next block.
  const after = found.blocks[s.block].text.split('\n').slice(s.line - found.blocks[s.block].start + 1).find((l) => l.trim());
  const body = rest || after || (found.blocks[s.block + 1]?.text.split('\n').find((l) => l.trim()) ?? '');
  const other = a === p.decision.end ? b : a;
  const quote = body.length > 120 ? body.slice(0, 120) : body;
  if (p.decision.next && p.decision.next !== 'new') {
    const next = p.decision.end + 1;
    return {
      quote,
      message: `The end of this worked example was uncertain. Two readings end it with the block that starts «${start(p.decision.end)}», but a third reading takes the paragraph after it, «${start(next)}», for ${p.decision.next === 'variant' ? 'a variant' : 'a continuation'} of the same example.`,
      suggestion: 'Read the box in the editor. If that paragraph belongs to the example, move the closing ::: line after it. Then dismiss this issue.',
    };
  }
  return {
    quote,
    message: `The end of this box was uncertain. One reading ends it with the block that starts «${start(a)}», the other with the block that starts «${start(b)}». The box now ends with «${start(p.decision.end)}».`,
    suggestion: `Read the box in the editor. If it should end with «${start(other)}», move its closing ::: line there. Then dismiss this issue.`,
  };
}

/**
 * Writes the planned sections that passed the guard: each as a new current revision made by code (origin repair, shown in
 * History), only if the section is still the revision the plan read, with the citations mapped to the boxes, then linted
 * again. An uncertain statement opens a minor issue on the section that names both candidate ends.
 */
export function writeConversion(ctx: AppContext, projectId: string, plans: SectionPlan[]): WriteResult {
  const language = getProject(ctx, projectId).language;
  const out: WriteResult = { written: [], stale: [], issues: 0 };
  /** The revision each section written by this run got. */
  const wrote = new Map<string, string>();
  for (const plan of plans) {
    if (!plan.converted) continue;
    const converted = plan.converted;
    let revision: ContentRevision | null = null;
    try {
      revision = ctx.db.tx(() => {
        // Another text of the chapter may now cite an old number the plan dropped: the section waits for a new plan. A section
        // this run converted counts as unchanged, because a conversion changes no reference.
        for (const [node, rev] of Object.entries(plan.chapterRevisions)) {
          if ((currentHead(ctx, projectId, node)?.id ?? null) !== (wrote.get(node) ?? rev)) throw Object.assign(new Error('The chapter changed.'), { status: 409 });
        }
        const rev = rewriteHead(ctx, projectId, plan.nodeId, () => converted, { expectedHeadId: plan.revisionId, citations: () => plan.citations });
        if (!rev) return null;
        const found = findStatements(ctx.db.get<{ markdown: string }>('SELECT markdown FROM content_revisions WHERE id = ?', plan.revisionId)!.markdown, language);
        for (const p of plan.statements.filter((x) => x.decision.uncertain)) {
          insertIssue(ctx, { projectId, nodeId: plan.nodeId, revId: rev.id, source: 'verification', severity: 'minor', category: 'box-end', ...uncertainIssue(found, p, language) });
          out.issues++;
        }
        return rev;
      });
    } catch (err) {
      if ((err as { status?: number }).status === 409) { out.stale.push(plan.nodeId); continue; }
      throw err;
    }
    if (!revision) continue;
    wrote.set(plan.nodeId, revision.id);
    relint(ctx, projectId, plan.nodeId);
    out.written.push(plan.nodeId);
  }
  return out;
}
