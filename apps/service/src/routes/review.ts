// Issues, validation and exports.
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { placeQuote, readValidatorMessage, sameQuote, splitBlocks, type BookInput, type CompiledBook, type LintFinding } from '@smartbuilder/content';
import { GRAPH_NOTE_CATEGORIES, isGraphNote, plainMessage, type ExportRow, type ReportFile, type ValidationReport } from '@smartbuilder/domain';
import { effectiveOutline } from '../repo/outline.ts';
import { paths } from '../config.ts';
import type { AppContext } from '../context.ts';
import { HttpError } from '../server.ts';
import {
  changeText, countUnanswered, currentHead, exportContents, exportOverview, findingsLeftOut, getExport, getIssue, getProject, insertIssue, issuesBeingFixed, issuesChanged, listExports, listIssues, loadBookInput, insertExport, setStage, updateIssue,
  type ExportContents, type NewIssue,
} from '../repo/index.ts';
import { deps } from './deps.ts';
import { idParam, parse, projectOf } from './util.ts';
import { issueQuotes } from './views.ts';

export function buildReport(compiled: CompiledBook): ValidationReport {
  // The note about a stale graph names a command for the terminal, which the screen leaves out.
  const findings = compiled.findings.map((f) => (f.rule === 'graph-stale' ? { ...f, message: plainMessage(`compile:${f.rule}`, f.message) } : f));
  const blockers = findings.filter((f) => f.severity === 'blocker');
  return {
    ok: blockers.length === 0,
    errors: blockers.map((f) => ({ file: f.file, message: f.message })),
    warnings: findings.filter((f) => f.severity !== 'blocker').map((f) => ({ file: f.file, message: f.message })),
    lint: findings.map((f) => ({ file: f.file, rule: f.rule, message: f.message, ...(f.line !== undefined ? { line: f.line } : {}) })),
  };
}

/**
 * The file ids of a compiled book, resolved to the section, introduction or question they come from. Files that are not
 * written by anyone (the package, a chapter's generated exam page) have no target.
 */
function locateFiles(ctx: AppContext, projectId: string, files: string[]): Record<string, ReportFile> {
  // The outline the compiler used: the approved one, else the latest, so a book whose outline was saved again still names its sections.
  const chapters = effectiveOutline(ctx, projectId)?.revision.outline.chapters ?? [];
  const out: Record<string, ReportFile> = {};
  for (const file of new Set(files)) {
    if (file.startsWith('question:')) {
      const id = file.slice('question:'.length);
      const q = ctx.db.get<{ kind: string; number: string | null; chapter_id: string | null }>('SELECT kind, number, chapter_id FROM questions WHERE id = ? AND project_id = ?', id, projectId);
      if (!q) continue;
      const kind = q.kind === 'exam' ? 'exam' as const : 'exercise' as const;
      const chapter = chapters.find((c) => c.id === q.chapter_id);
      out[file] = { label: `${kind === 'exam' ? 'Exam question' : 'Exercise'}${q.number ? ` ${q.number}` : ''}${chapter ? ` · ${chapter.title}` : ''}`, target: { questionId: id, kind } };
      continue;
    }
    const chapter = chapters.find((c) => c.id === file);
    if (chapter) { out[file] = { label: `Introduction · ${chapter.title}`, target: { nodeId: file } }; continue; }
    const section = chapters.flatMap((c) => c.sections).find((s) => s.id === file);
    if (section) out[file] = { label: section.title, target: { nodeId: file } };
  }
  return out;
}

/** The report with the section, introduction or question each finding's file id stands for, so a screen can show titles. Not stored: titles change. */
function withFiles(ctx: AppContext, projectId: string, report: ValidationReport): ValidationReport {
  return { ...report, files: locateFiles(ctx, projectId, [...report.errors, ...report.warnings, ...report.lint].map((f) => f.file)) };
}

const GONE = 'The package check no longer finds this, so it was closed.';

/** How to fix validator findings whose message only names the rule. */
const FIX_HINTS: Record<string, string> = {
  'formula-ref-unknown': 'Point the reference at a numbered formula of the book that states the same result, or replace it with plain words.',
  'exercise-fence': 'Exercises cannot hold blocks such as figures. Describe what the block showed in one or two sentences of text and keep the sentence that introduced it consistent with that, or remove both.',
};

/**
 * Validate is the one place that compiles the whole book, so it also closes the `compile:<rule>` notes whose finding is gone,
 * for instance after a hand edit: such a note would otherwise hold back the final export although Validate reports no
 * error. A note is closed when the compile has no finding of its rule on its section or question (and, where both have a
 * quote, on the same passage). Findings of every severity count, because a minor one never has a note and a finding that only
 * got milder is still there. A note on text the compile did not read (a chapter with no text, an unplaced question) stays,
 * and so do rows with the bare category `compile`, which the chapter review owns. The review stores a finding it cannot place
 * in a section under its chapter, so a chapter's note also stays while its rule finds something in a file that is neither a
 * section nor a question (a generated file, an asset), whatever passage that finding quotes. Nothing is deleted. The notes of
 * graph findings are opened and closed here too (syncGraphNotes).
 */
export function closeGoneCompileNotes(ctx: AppContext, projectId: string, input: BookInput, findings: LintFinding[]): void {
  syncGraphNotes(ctx, projectId, input, findings);
  const gone = goneCompileNotes(ctx, projectId, input, findings).map((i) => i.id);
  if (!gone.length) return;
  ctx.db.tx(() => ctx.db.run(`UPDATE review_issues SET status = 'fixed', resolution = ? WHERE status = 'open' AND id IN (${gone.map(() => '?').join(',')})`, GONE, ...gone));
  issuesChanged(ctx, projectId, gone);
}

/** The last whole-book compile. A long book takes 1 to 3 seconds, and the service answers nothing else meanwhile. */
let last: { by: typeof deps.compileBook; key: string; compiled: CompiledBook } | null = null;

/** Compiles the book, or gives back the last compile when nothing in it changed. The result is shared: read it, don't change it. */
function compileOnce(input: BookInput): CompiledBook {
  const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
  const key = sha(JSON.stringify({ ...input, assets: input.assets.map((a) => ({ ...a, bytes: sha(a.bytes) })) }));
  if (last?.key !== key || last.by !== deps.compileBook) last = { by: deps.compileBook, key, compiled: deps.compileBook(input) };
  return last.compiled;
}

/** Compiles the whole book and brings the findings of Review in line with it. */
function checkPackage(ctx: AppContext, projectId: string): { compiled: CompiledBook; stored: { ids: string[]; noPlace: number; answered: number } } {
  const input = loadBookInput(ctx, projectId);
  const compiled = compileOnce(input);
  closeGoneCompileNotes(ctx, projectId, input, compiled.findings);
  return { compiled, stored: filePackageNotes(ctx, projectId, compiled.findings) };
}

/** The compile rules about a graph. Their findings are in grafici.json, which no section writes, so the chapter review never sees them. */
const GRAPH_RULES = GRAPH_NOTE_CATEGORIES.map((c) => c.slice('compile:'.length));

/**
 * Gives each graph finding of the whole-book compile a lint note on the section of the graph, with the message Validate shows,
 * so Review lists it as it lists other lint findings. The finding carries the graph's enrichment id, which is how the note
 * finds the section. A note is not made again while one with the same message is open, accepted or dismissed, and an
 * open one whose finding is gone is closed. The chapter review leaves these notes alone.
 */
function syncGraphNotes(ctx: AppContext, projectId: string, input: BookInput, findings: LintFinding[]): void {
  const plan = planGraphNotes(ctx, projectId, input, findings);
  const changed = ctx.db.tx(() => {
    const added = plan.add.map((n) => insertIssue(ctx, n).id);
    if (plan.gone.length) ctx.db.run(`UPDATE review_issues SET status = 'fixed', resolution = ? WHERE id IN (${plan.gone.map(() => '?').join(',')})`, GONE, ...plan.gone);
    return [...added, ...plan.gone];
  });
  issuesChanged(ctx, projectId, changed);
}

/** What syncGraphNotes adds and closes, read without writing. */
function planGraphNotes(ctx: AppContext, projectId: string, input: BookInput, findings: LintFinding[]): { add: NewIssue[]; gone: string[] } {
  const sections = new Set(input.chapters.flatMap((c) => c.sections.map((s) => s.id)));
  // The compile names the graph of each finding by its enrichment id, so two graphs with one title are told apart.
  const sectionOf = new Map(input.enrichments.filter((e) => e.kind === 'graph' && sections.has(e.nodeId)).map((e) => [e.id, e.nodeId]));
  const key = (n: { nodeId: string; category: string; message: string }) => `${n.nodeId}\u0000${n.category}\u0000${n.message}`;
  const wanted = new Map<string, { nodeId: string; category: string; message: string; severity: LintFinding['severity'] }>();
  for (const f of findings) {
    const nodeId = GRAPH_RULES.includes(f.rule) && f.enrichmentId ? sectionOf.get(f.enrichmentId) : undefined;
    if (!nodeId) continue;
    const note = { nodeId, category: `compile:${f.rule}`, message: f.message, severity: f.severity };
    wanted.set(key(note), note);
  }
  const rows = ctx.db.all<{ id: string; node_id: string; category: string; message: string; status: string }>(
    `SELECT id, node_id, category, message, status FROM review_issues WHERE project_id = ? AND source = 'lint' AND category IN (${GRAPH_NOTE_CATEGORIES.map(() => '?').join(',')})`,
    projectId, ...GRAPH_NOTE_CATEGORIES);
  const held = new Set(rows.filter((r) => r.status !== 'fixed').map((r) => key({ nodeId: r.node_id, category: r.category, message: r.message })));
  const out = findingsLeftOut(ctx, projectId);
  return {
    add: [...wanted].filter(([k]) => !held.has(k)).map(([, n]) => ({ projectId, nodeId: n.nodeId, revId: null, source: 'lint', severity: n.severity, category: n.category, message: n.message, quote: '' })),
    // A note on a section that left the outline waits for the section to come back.
    gone: rows.filter((r) => r.status === 'open' && !out.has(r.id) && !wanted.has(key({ nodeId: r.node_id, category: r.category, message: r.message }))).map((r) => r.id),
  };
}

/** The compile findings that sit in a section, an introduction or a question, with where. One in a generated file has no place in Review. */
function placedFindings(ctx: AppContext, projectId: string, findings: LintFinding[]): { f: LintFinding; nodeId: string | null; questionId: string | null }[] {
  const files = locateFiles(ctx, projectId, findings.map((f) => f.file));
  return findings.flatMap((f) => {
    const target = files[f.file]?.target;
    if (!target) return [];
    const questionId = 'questionId' in target ? target.questionId : null;
    const nodeId = questionId ? ctx.db.get<{ chapter_id: string | null }>('SELECT chapter_id FROM questions WHERE id = ?', questionId)?.chapter_id ?? null : (target as { nodeId: string }).nodeId;
    return [{ f, nodeId, questionId }];
  });
}

const compileNote = (projectId: string, { f, nodeId, questionId }: ReturnType<typeof placedFindings>[number]): NewIssue => ({
  projectId, nodeId, questionId, revId: null, source: 'lint', severity: f.severity, category: `compile:${f.rule}`, quote: f.quote ?? '', message: f.message, suggestion: FIX_HINTS[f.rule] ?? '',
});

/** A quote without the marks that only format it: citation markers, bold, math delimiters and line breaks. Everything else counts, because "3,5" and "3, 5" are different findings. */
const passageKey = (quote: string) => quote.replace(/\[\[[^\]]*\]\]/g, ' ').replace(/\*\*|\$/g, '').replace(/\s+/g, ' ').trim();

const STILL_FOUND = 'The package check still finds this error, and a final book cannot carry it.';

/**
 * How the findings of the package check stand in Review. `add` has an error or a serious warning with no finding yet, and
 * `reopen` an error that was accepted or dismissed: the final export stays closed for it whatever the answer was, so hiding
 * it would leave the author without a reason. A warning the author answered stays answered. `open` are the findings that
 * already wait there, `noPlace` counts what is in files that no section or question writes, and `answered` the warnings with
 * an answer. Reads only.
 */
function planPackageNotes(ctx: AppContext, projectId: string, all: LintFinding[]): { add: NewIssue[]; reopen: string[]; open: string[]; noPlace: number; answered: number } {
  // The notes about graphs are kept by syncGraphNotes.
  const findings = all.filter((f) => f.severity !== 'minor' && !GRAPH_RULES.includes(f.rule));
  const rows = ctx.db.all<{ id: string; node_id: string | null; question_id: string | null; category: string; quote: string; message: string; status: string }>(
    `SELECT id, node_id, question_id, category, quote, message, status FROM review_issues WHERE project_id = ? AND source = 'lint' AND status != 'fixed'`, projectId);
  const add = new Map<string, NewIssue>();
  const reopen = new Set<string>();
  const open = new Set<string>();
  let settled = 0;
  const placed = placedFindings(ctx, projectId, findings);
  for (const place of placed) {
    const { f, nodeId, questionId } = place;
    const same = rows.filter((r) => (questionId ? r.question_id === questionId : r.question_id === null && r.node_id === nodeId) && (r.category === f.rule || r.category === `compile:${f.rule}`));
    const passage = (r: { quote: string; message: string }) => (f.quote && r.quote ? sameQuote(r.quote, f.quote) : r.message === f.message);
    // The same passage, however it is formatted now. sameQuote is too loose for an answer: "13,5" contains "3,5".
    const answeredHere = (r: { quote: string; message: string }) => (f.quote || r.quote ? !!f.quote && passageKey(r.quote) === passageKey(f.quote) : r.message === f.message);
    // One finding that waits stands for every finding of its rule that names no passage. An answer counts only for what it was given to.
    const waiting = same.find((r) => (r.status === 'open' || r.status === 'proposed') && (!f.quote || passage(r)));
    const answered = same.find((r) => r.status !== 'open' && r.status !== 'proposed' && answeredHere(r));
    if (waiting) { if (waiting.status === 'open') open.add(waiting.id); }
    else if (!answered) add.set([questionId ?? nodeId, f.rule, f.quote || f.message].join('\u0000'), compileNote(projectId, place));
    else if (f.severity === 'blocker') reopen.add(answered.id);
    else settled++;
  }
  return { add: [...add.values()], reopen: [...reopen], open: [...open], noPlace: findings.length - placed.length, answered: settled };
}

/** Files what planPackageNotes found, so an export the check refuses leaves its findings in Review. `ids` are the open findings that stand for the check. */
function filePackageNotes(ctx: AppContext, projectId: string, findings: LintFinding[]): { ids: string[]; noPlace: number; answered: number } {
  const plan = planPackageNotes(ctx, projectId, findings);
  const changed = ctx.db.tx(() => {
    for (const id of plan.reopen) ctx.db.run(`UPDATE review_issues SET status = 'open', resolution = ? WHERE id = ?`, STILL_FOUND, id);
    return [...plan.reopen, ...plan.add.map((n) => insertIssue(ctx, n).id)];
  });
  issuesChanged(ctx, projectId, changed);
  return { ids: [...plan.open, ...changed], noPlace: plan.noPlace, answered: plan.answered };
}

/** The open `compile:<rule>` notes that closeGoneCompileNotes closes, read without writing. */
function goneCompileNotes(ctx: AppContext, projectId: string, input: BookInput, findings: LintFinding[]): { id: string; severity: string }[] {
  const sections = new Set(input.chapters.flatMap((c) => c.sections.map((s) => s.id)));
  const read = new Set([...input.chapters.map((c) => c.id), ...sections]);
  for (const q of input.questions) read.add(`question:${q.id}`);
  const placed = (file: string) => sections.has(file) || file.startsWith('question:');
  const open = ctx.db.all<{ id: string; node_id: string | null; question_id: string | null; category: string; quote: string; severity: string }>(
    `SELECT id, node_id, question_id, category, quote, severity FROM review_issues WHERE project_id = ? AND source = 'lint' AND status = 'open' AND category LIKE 'compile:%'`, projectId);
  return open.filter((i) => !isGraphNote(i.category)).filter((i) => {
    const file = i.question_id ? `question:${i.question_id}` : i.node_id;
    const rule = i.category.slice('compile:'.length);
    const chapterNote = !!file && !placed(file);
    // The passage is compared only on the note's own file: a chapter note about a generated file quotes an earlier finding, and the same problem there may now sit in another passage.
    return !!file && read.has(file) && !findings.some((f) => f.rule === rule
      && ((f.file === file && (!f.quote || !i.quote || sameQuote(i.quote, f.quote))) || (chapterNote && !placed(f.file))));
  }).map((i) => ({ id: i.id, severity: i.severity }));
}

const pad = (n: number) => String(n).padStart(2, '0');
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export interface PreparedExport {
  input: BookInput;
  compiled: CompiledBook;
  bytes: Uint8Array;
  report: ValidationReport;
  approved: boolean;
  /** What a final export holds, to list later what changed since it. Null for a draft. */
  contents: ExportContents | null;
  /** Why the export is refused: a finding without an answer or an error of the package check (final), or a file the reader cannot open. Null when it may be stored. */
  blocked: HttpError | null;
}

/**
 * Everything "Export the book" (or "Export a draft") does before it stores anything: compile, the approval gate, pack and
 * read back. It writes nothing. A final export waits until every finding has an answer: the gate counts the open and
 * proposed ones, less the notes this compile no longer finds (which storeExport closes), plus the ones it would file.
 * `npm run publish-book` runs it too, so a published book passes the same checks.
 */
export function prepareExport(ctx: AppContext, projectId: string, opts: { approved: boolean; version?: string }): PreparedExport {
  const { approved } = opts;
  const input = loadBookInput(ctx, projectId, { approvedOnly: approved, version: opts.version });
  const compiled = compileOnce(input);
  const contents = approved ? exportContents(ctx, projectId, input) : null;
  const report = buildReport(compiled);

  let blocked: HttpError | null = null;
  if (approved) {
    const gone = goneCompileNotes(ctx, projectId, input, compiled.findings).length;
    const graphs = planGraphNotes(ctx, projectId, input, compiled.findings);
    const fresh = planPackageNotes(ctx, projectId, compiled.findings);
    const unanswered = countUnanswered(ctx, projectId) - gone - graphs.gone.length + graphs.add.length + fresh.add.length + fresh.reopen.length;
    const errors = report.errors.length;
    if (errors || unanswered) {
      // An error in a section or a question is one of the findings. One in a file the builder generates is counted beside them.
      const outside = errors - placedFindings(ctx, projectId, compiled.findings.filter((f) => f.severity === 'blocker')).length;
      const found = (n: number) => `the package check found ${plural(n, 'error', 'errors')}`;
      blocked = new HttpError(
        409, 'export_blocked',
        unanswered ? `The final export waits for ${plural(unanswered, 'finding', 'findings')} without an answer${outside > 0 ? `, and ${found(outside)} outside the text` : ''}.` : `The final export waits: ${found(errors)}.`,
        unanswered ? 'Answer them in Review, or export a draft to look at the book as it is.' : 'Open "Package check" on the Export screen to see them, or export a draft to look at the book as it is.',
      );
    }
  }

  const config = compiled.files['smartbook.json'];
  const format = typeof config === 'string' ? (JSON.parse(config) as { specVersion?: string }).specVersion : undefined;
  if (format) report.format = format;
  const bytes = deps.packPtsb(compiled);
  const back = deps.readBackPtsb(bytes, compiled);
  // A book the approval already refuses keeps that refusal: its errors are usually why the package does not read back.
  if (!back.ok && !blocked) {
    // The reader's own check found what the compile already reports. Its message is in Italian and counts the lines of the
    // chapter file, so the refusal gives the finding, as Validate lists it.
    const first = back.errors.some((e) => e.startsWith('readPtsb failed:')) ? compiled.findings.find((f) => f.severity === 'blocker') : undefined;
    if (first) {
      const where = `${locateFiles(ctx, projectId, [first.file])[first.file]?.label ?? first.file}${first.line === undefined ? '' : `, line ${first.line}`}`;
      const others = report.errors.length - 1;
      blocked = new HttpError(
        409, 'export_invalid', `The draft was not exported, because the reader could not open it. ${where}: ${first.message}`,
        others ? `Review has it, with ${plural(others, 'more error', 'more errors')}. Fix them all, then export again.` : 'Review has it. Fix it, then export again.',
      );
    } else {
      throw new HttpError(500, 'export_unreadable', `The exported file did not pass the read-back check: ${back.errors.slice(0, 3).join('; ')}.`, 'Check the book file on the Export screen and fix the problems it lists, then export again.');
    }
  }
  // The reader's check is the one the compile ran, so its warnings are in the report already; only a new one is added.
  for (const w of back.warnings) {
    const seen = readValidatorMessage(w);
    if (!report.warnings.some((r) => r.file === seen.file && r.message === seen.message)) report.warnings.push({ file: 'package', message: w });
  }
  return { input, compiled, bytes, report, approved, contents, blocked };
}

/**
 * Stores a prepared export: closes the notes its compile no longer finds (also when the export is refused, as Validate
 * does), then writes the .ptsb and its row, or files what the check found in Review and throws the refusal.
 */
export function storeExport(ctx: AppContext, projectId: string, prepared: PreparedExport): ExportRow {
  closeGoneCompileNotes(ctx, projectId, prepared.input, prepared.compiled.findings);
  if (prepared.blocked) {
    filePackageNotes(ctx, projectId, prepared.compiled.findings);
    throw prepared.blocked;
  }
  const { approved, bytes, report, contents } = prepared;
  const dir = paths.exports(ctx.config, projectId);
  mkdirSync(dir, { recursive: true });
  const suffix = approved ? '' : '-draft';
  const base = `${getProject(ctx, projectId).slug}-${stamp()}`;
  let filename = `${base}${suffix}.ptsb`;
  for (let n = 2; existsSync(join(dir, filename)); n++) filename = `${base}-${n}${suffix}.ptsb`;
  const path = join(dir, filename);
  const tmp = `${path}.tmp`;
  try {
    writeFileSync(tmp, bytes);
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const row = insertExport(ctx, { projectId, filename, path, sha256, size: bytes.byteLength, approved, report, contents: contents ?? undefined });
  if (approved) setStage(ctx, projectId, 'export');
  ctx.events.emit('export.ready', { exportId: row.id, filename, approved }, { projectId });
  return row;
}

/** The export stored last. The same request right after it, as a double click sends, gets that file instead of a second one. */
let justStored: { projectId: string; approved: boolean; compiled: CompiledBook; row: ExportRow; at: number } | null = null;
const DOUBLE_CLICK_MS = 2000;

/** The categories a filed finding may have: the chapter review's own, so it is fixed as a review finding of that kind is. */
const FILED_CATEGORIES = ['correctness', 'missing-hypothesis', 'unsupported', 'coverage', 'notation', 'figure', 'language'] as const;

export function registerReviewRoutes(app: FastifyInstance, ctx: AppContext) {
  // ---------- issues ----------

  app.get('/api/projects/:id/issues', async (req) => {
    const q = parse(z.object({ status: z.enum(['open', 'proposed', 'fixed', 'accepted', 'dismissed']).optional(), nodeId: z.string().optional() }), req.query);
    return listIssues(ctx, projectOf(ctx, req), q);
  });

  app.get('/api/projects/:id/issues/quotes', async (req) => issueQuotes(ctx, projectOf(ctx, req)));

  // A finding filed from outside the builder (a review of the published book, a reader's report). It is an open issue like
  // any other: the list shows it, and "Fix selected issues" fixes it with the same checks. Its quote must be text of the
  // section as it is now, inside one block, because the fix finds the passage by it: text copied from the page is matched
  // without its markup too, the quote is stored as the source sentence (or run of sentences) that holds it, and text that
  // is in more than one place is refused.
  app.post('/api/projects/:id/issues', async (req, reply) => {
    const projectId = projectOf(ctx, req);
    const body = parse(z.object({
      nodeId: z.string().min(1),
      quote: z.string().trim().min(1).max(2000),
      message: z.string().trim().min(1).max(4000),
      suggestion: z.string().trim().max(4000).optional(),
      severity: z.enum(['blocker', 'major', 'minor']).optional(),
      category: z.enum(FILED_CATEGORIES).optional(),
    }), req.body);
    // The outline the Manuscript shows: saving the outline again drops its approval, and the sections are still there.
    const chapters = effectiveOutline(ctx, projectId)?.revision.outline.chapters ?? [];
    if (!chapters.some((c) => c.id === body.nodeId || c.sections.some((s) => s.id === body.nodeId))) {
      throw new HttpError(404, 'not_found', 'This section is not in this book.', 'Use the id of a section or chapter introduction of this book.', 'nodeId');
    }
    const head = currentHead(ctx, projectId, body.nodeId);
    // A sentence copied from the rendered page has no markup; it is stored as the source text it matched.
    const place = head ? placeQuote(splitBlocks(head.markdown).map((b) => b.text), body.quote) : { ok: false as const, reason: 'not-found' as const };
    if (!place.ok && place.reason === 'ambiguous') {
      throw new HttpError(422, 'quote_ambiguous', 'This text is in more than one place in the section.', 'Paste the whole sentence. If the same sentence is written twice in the section, paste it together with the sentence that follows it in the same paragraph, or change one of the two in the text first.', 'quote');
    }
    if (!head || !place.ok) {
      throw new HttpError(422, 'quote_not_found', 'The quote is not in the current text of this section.', 'Copy one sentence of the section from the builder, as it is now, without text from the paragraph before or after it.', 'quote');
    }
    const issue = insertIssue(ctx, {
      projectId, nodeId: body.nodeId, revId: head.id, source: 'filed', severity: body.severity ?? 'major', category: body.category ?? 'correctness',
      quote: place.quote, message: body.message, suggestion: body.suggestion ?? '',
    });
    ctx.events.emit('issue.created', { nodeId: body.nodeId, severity: issue.severity }, { projectId });
    return reply.code(201).send(issue);
  });

  app.patch('/api/issues/:iid', async (req) => {
    const patch = parse(z.object({ status: z.enum(['open', 'proposed', 'fixed', 'accepted', 'dismissed']), resolution: z.string().max(4000).optional() }), req.body);
    return updateIssue(ctx, getIssue(ctx, idParam(req, 'iid')).id, patch);
  });

  app.post('/api/projects/:id/issues/fix', async (req) => {
    const projectId = projectOf(ctx, req);
    const { issueIds } = parse(z.object({ issueIds: z.array(z.string().min(1)).min(1).max(500) }), req.body);
    for (const id of issueIds) {
      if (getIssue(ctx, id).projectId !== projectId) throw new HttpError(404, 'not_found', 'One of these issues does not belong to this project.', 'Reload the page.', id);
    }
    return deps.startRun(ctx, projectId, 'regenerate', { issueIds });
  });

  // ---------- validation ----------

  // What the check finds is a finding like any other, so it waits in Review for an answer (N15 of the redesign).
  app.post('/api/projects/:id/validate', async (req): Promise<ValidationReport> => {
    const projectId = projectOf(ctx, req);
    const { compiled, stored } = checkPackage(ctx, projectId);
    const held = issuesBeingFixed(ctx, projectId);
    const waiting = stored.ids.filter((id) => !held.has(id)).map((id) => getIssue(ctx, id));
    return { ...withFiles(ctx, projectId, buildReport(compiled)), review: { toAnswer: waiting.length, mustFix: waiting.filter((i) => i.severity === 'blocker').length, noPlace: stored.noPlace, answered: stored.answered } };
  });

  // The findings of the check, sent to the same AI fix as the ones of Review.
  app.post('/api/projects/:id/validate/fix', async (req) => {
    const projectId = projectOf(ctx, req);
    const { stored } = checkPackage(ctx, projectId);
    if (!stored.ids.length && stored.answered) throw new HttpError(409, 'nothing_to_fix', 'Every finding of the check that the AI could fix already has your answer.', 'To have one fixed after all, open it again under "Answered" in Review.');
    if (!stored.ids.length) throw new HttpError(409, 'nothing_to_fix', 'The check found nothing the AI can fix.', 'The remaining findings are in generated files; fix the section or question they come from.');
    return deps.startRun(ctx, projectId, 'regenerate', { issueIds: stored.ids });
  });

  // ---------- exports ----------

  app.get('/api/projects/:id/exports', async (req) => listExports(ctx, projectOf(ctx, req)));

  app.get('/api/projects/:id/export-overview', async (req) => exportOverview(ctx, projectOf(ctx, req)));

  app.get('/api/projects/:id/export-overview/:itemId', async (req) => changeText(ctx, projectOf(ctx, req), idParam(req, 'itemId')));

  app.post('/api/projects/:id/exports', async (req): Promise<ExportRow> => {
    const projectId = projectOf(ctx, req);
    const { approved } = parse(z.object({ approved: z.boolean() }), req.body);
    const prepared = prepareExport(ctx, projectId, { approved });
    const again = justStored?.compiled === prepared.compiled && justStored.projectId === projectId && justStored.approved === approved && Date.now() - justStored.at < DOUBLE_CLICK_MS;
    if (again && !prepared.blocked) return justStored!.row;
    const row = storeExport(ctx, projectId, prepared);
    const out = { ...row, report: withFiles(ctx, projectId, row.report) };
    justStored = { projectId, approved, compiled: prepared.compiled, row: out, at: Date.now() };
    return out;
  });

  app.get('/api/exports/:exportId/download', async (req, reply) => {
    const row = getExport(ctx, idParam(req, 'exportId'));
    if (!existsSync(row.path)) throw new HttpError(404, 'file_missing', 'The exported file is no longer on disk.', 'Export the book again.');
    reply.header('content-type', 'application/octet-stream');
    reply.header('content-length', statSync(row.path).size);
    reply.header('content-disposition', `attachment; filename="${row.filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
    return reply.send(createReadStream(row.path));
  });
}
