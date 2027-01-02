// The tools of the MCP endpoint. Reading and jobs go through the builder's own routes (`call`); only the edits have code of their own.
import type { McpServer } from '@modelcontextprotocol/server';
import { plainMessage, QUESTION_NEEDS, type BookPlace, type JobPiece, type RunSummary } from '@smartbuilder/domain';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { imageFilename, splitBlocks } from '@smartbuilder/content/blocks';
import { bookPlaces, currentHeads, decideChanges, getProject, getResource, listAssets, listQuestions } from '../repo/index.ts';
import { formatRules } from '../pipeline/prompts.ts';
import { HttpError } from '../server.ts';
import { editQuestion, editSection } from './edits.ts';
import type { Call } from './index.ts';

/** How many findings one call can send to the AI fix. A larger job is the author's to start. */
const MAX_FIX = 20;

const bookId = z.string().describe('Id of the book, from list_books.');
const nodeId = z.string().describe('Id of a section, or of a chapter for its introduction, from read_contents.');
const model = z.string().trim().min(2).max(60).describe('The name of the model you are, for example "Claude Opus 5.6". The author sees it next to the change.');
const findingIds = z.array(z.string()).max(50).optional().describe('Open findings about this text that the edit fixes. They close, and open again if the author undoes the edit.');
const offset = z.number().int().min(0).default(0);
const limit = z.number().int().min(1).max(100).default(25);
const oldText = z.string().max(100_000).describe('The exact source to replace, LaTeX and line breaks included. It must stand in one place only.');
const newText = z.string().max(100_000).describe('What takes its place. Empty removes it.');

const READ = { readOnlyHint: true, openWorldHint: false };
/** An edit keeps the old text and can be undone, so it is not destructive. */
const EDIT = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
/** A job sends text to the AI tools of the author. */
const JOB = { readOnlyHint: false, destructiveHint: false, openWorldHint: true };

type Part = string | object;
/** Data goes as JSON. Source text goes as its own part, as it is, so no backslash of its LaTeX is escaped. */
const answer = (...parts: Part[]) => ({ content: parts.map((p) => ({ type: 'text' as const, text: typeof p === 'string' ? p : JSON.stringify(p) })) });

/** The message of a refusal with what to do about it, which the error itself keeps apart. */
async function plain<T>(work: () => T | Promise<T>): Promise<T> {
  try { return await work(); } catch (err) {
    if (err instanceof HttpError) throw new Error([err.message, err.action].filter(Boolean).join(' '));
    throw err;
  }
}

const placeText = (p: BookPlace | null) => (p ? [{ section: 'Section', intro: 'Introduction of chapter', exercise: 'Exercise', exam: 'Exam question', book: 'Book' }[p.kind], p.number, p.title && `(${p.title})`].filter(Boolean).join(' ') : 'Not in the outline');
const job = (run: RunSummary) => ({ jobId: run.id, kind: run.kind, status: run.status, title: run.title });

export function registerTools(server: McpServer, ctx: AppContext, call: Call): void {
  // ---------- reading ----------

  server.registerTool('list_books', { description: 'The books of the builder, with how far each one is, its findings that wait for an answer and the job that runs in it.', annotations: READ }, async () => {
    const books = await call('GET /api/projects');
    return answer(books.map((b) => ({
      bookId: b.id, title: b.title, subject: b.subject, language: b.language, stage: b.stage, sections: b.counts.sections, written: b.counts.drafted, questions: b.counts.questions,
      findingsToAnswer: b.points?.toAnswer, textChanged: b.points?.textChanged?.at, lastFinalExport: b.points?.lastFinalExport, job: b.activeRun && job(b.activeRun),
    })));
  });

  server.registerTool('read_contents', {
    description: 'Chapters and sections of a book with their ids, and what each has open: findings, a rewrite that waits for the author, AI changes the author has not looked at, a job. No text.',
    inputSchema: z.object({ bookId }), annotations: READ,
  }, async (a) => {
    const { chapters } = await call('GET /api/projects/:id/contents', { params: { id: a.bookId } });
    return answer(chapters.map((c) => ({
      number: c.number, chapterId: c.chapterId, title: c.title, hasIntroduction: c.hasIntro, introduction: c.intro,
      sections: c.sections.map(({ sectionId, ...s }, i) => ({ number: `${c.number}.${i + 1}`, sectionId, ...s })),
    })));
  });

  server.registerTool('writing_rules', {
    description: 'The format and language rules for text of this book. Read them before you write or edit any.',
    inputSchema: z.object({ bookId, kind: z.enum(['section', 'question']).default('section') }), annotations: READ,
  }, (a) => plain(() => answer(formatRules(getProject(ctx, a.bookId).language, a.kind === 'question' ? 'exercise' : 'section'))));

  server.registerTool('read_section', {
    description: 'The source text of a section or of a chapter introduction, with the revId to edit it, its open findings, its figures and the jobs on it. The source is the last part of the answer.',
    inputSchema: z.object({ bookId, nodeId, withSources: z.boolean().default(false).describe('Also the quotes from the sources the text was written from.') }), annotations: READ,
  }, async (a) => {
    const params = { id: a.bookId, nodeId: a.nodeId };
    const v = await call('GET /api/projects/:id/sections/:nodeId', { params });
    const markdown = v.current?.markdown ?? '';
    const used = new Set(splitBlocks(markdown).flatMap((b) => imageFilename(b.text) ?? []));
    return answer({
      place: placeText(bookPlaces(ctx, a.bookId).node(a.nodeId)), nodeId: a.nodeId, revId: v.current?.id ?? null, lastChange: v.current && { at: v.current.createdAt, by: v.current.origin, model: v.current.model },
      findings: v.issues.filter((i) => !i.questionId).map((i) => ({ findingId: i.id, severity: i.severity, status: i.status, quote: i.quote, message: plainMessage(i.category, i.message), suggestion: i.suggestion || undefined })),
      rewriteWaitsForAuthor: !!v.proposal, jobs: v.jobs?.map((j) => ({ jobId: j.runId, state: j.state })),
      figures: listAssets(ctx, a.bookId).filter((f) => used.has(f.filename)).map((f) => ({ figureId: f.id, filename: f.filename, caption: f.caption, alt: f.alt, origin: f.origin })),
      ...(a.withSources ? { sources: v.evidence?.notes.map((n) => ({ quote: n.quote, claim: n.claim, file: n.resourceId && fileName(ctx, n.resourceId), page: n.page === null ? null : n.page + 1, url: n.url })) ?? [] } : {}),
    }, markdown || '(This section has no text yet.)');
  });

  server.registerTool('search_book', {
    description: 'Finds words in the source text of the sections and the questions of a book. Upper and lower case are the same. It matches the text as written, so try the symbol or a synonym when a word finds too little.',
    inputSchema: z.object({ bookId, text: z.string().trim().min(2).max(300), limit }), annotations: READ,
  }, (a) => plain(() => {
    getProject(ctx, a.bookId);
    const places = bookPlaces(ctx, a.bookId);
    const wanted = new RegExp(a.text.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'giu');
    const texts = [
      ...[...currentHeads(ctx, a.bookId)].filter(([id]) => places.node(id)).map(([id, r]) => ({ nodeId: id, questionId: null, part: undefined, text: r.markdown })),
      ...listQuestions(ctx, a.bookId).flatMap((q) => (['statement', 'hint', 'solution'] as const).map((part) => ({ nodeId: null, questionId: q.id, part, text: q[part] }))),
    ].map((t) => ({ ...t, order: places.order(t.nodeId, t.questionId) })).sort((x, y) => x.order - y.order);
    const hits = texts.flatMap((t) => [...t.text.matchAll(wanted)].map((m) => ({ t, at: m.index, end: m.index + m[0].length })));
    return answer({
      total: hits.length,
      hits: hits.slice(0, a.limit).map(({ t, at, end }) => ({
        place: placeText(t.questionId ? places.question(t.questionId) : places.node(t.nodeId!)), ...(t.questionId ? { questionId: t.questionId, part: t.part } : { nodeId: t.nodeId }),
        text: `${at > 80 ? '…' : ''}${t.text.slice(Math.max(0, at - 80), end + 80)}${end + 80 < t.text.length ? '…' : ''}`,
      })),
    });
  }));

  server.registerTool('list_questions', {
    description: 'Exercises or exam questions of a book, one line each. A question without a bookNumber is not in the exported book.',
    inputSchema: z.object({
      bookId, kind: z.enum(['exercise', 'exam']), chapterId: z.string().optional(), status: z.enum(['draft', 'verified', 'issue']).optional().describe('draft: not checked since its text last changed. issue: the check found a problem.'),
      need: z.enum(QUESTION_NEEDS).optional().describe('Only the questions with this problem.'), search: z.string().max(300).optional(), offset, limit,
    }), annotations: READ,
  }, async (a) => {
    const { total, items } = await call('GET /api/projects/:id/questions/list', { params: { id: a.bookId }, query: { kind: a.kind, chapter: a.chapterId, status: a.status, need: a.need, search: a.search, offset: a.offset, limit: a.limit } });
    return answer({ total, offset: a.offset, questions: items.map(({ id, bookId: bookNumber, ...q }) => ({ questionId: id, bookNumber, ...q })) });
  });

  server.registerTool('read_question', {
    description: 'One exercise or exam question in full, with the rev to edit it, its checks and its open findings. The statement, the hint and the solution are the last three parts of the answer.',
    inputSchema: z.object({ bookId, questionId: z.string() }), annotations: READ,
  }, async (a) => {
    const d = await call('GET /api/questions/:qid', { params: { qid: a.questionId }, query: { project: a.bookId } });
    const q = d.question;
    const issues = (await call('GET /api/projects/:id/issues', { params: { id: a.bookId }, query: { status: 'open' } })).filter((i) => i.questionId === q.id);
    return answer({
      questionId: q.id, rev: q.rev, place: placeText(bookPlaces(ctx, a.bookId).question(q.id)), kind: q.kind, origin: q.origin, inBook: d.inBook, status: q.status, difficulty: q.difficulty, exam: q.examGroup, number: q.number,
      source: d.source && { file: d.source.filename, pages: d.source.pages.map((p) => p.label) }, needs: d.needs, checks: q.checks, job: d.busy && { jobId: d.busy.runId, state: d.busy.state, doing: d.busy.doing },
      findings: issues.map((i) => ({ findingId: i.id, severity: i.severity, quote: i.quote, message: plainMessage(i.category, i.message), suggestion: i.suggestion || undefined })),
    }, `STATEMENT\n${q.statement}`, `HINT\n${q.hint}`, `SOLUTION\n${q.solution}`);
  });

  server.registerTool('list_findings', {
    description: 'Problems found in a book, in its order, with what is wrong and where. The default list holds those that wait for an answer.',
    inputSchema: z.object({ bookId, list: z.enum(['answer', 'fixing', 'answered', 'all']).default('answer').describe('answer: open. fixing: in the hands of a job.'), severity: z.enum(['blocker', 'major', 'minor']).optional(), offset, limit }), annotations: READ,
  }, async (a) => {
    const params = { id: a.bookId };
    const { total, items } = await call('GET /api/projects/:id/findings/list', { params, query: { tab: a.list, severity: a.severity, offset: a.offset, limit: a.limit } });
    const full = new Map((await call('GET /api/projects/:id/issues', { params })).map((i) => [i.id, i]));
    return answer({
      total, offset: a.offset,
      findings: items.map((f) => {
        const i = full.get(f.id);
        return { findingId: f.id, kind: f.label, severity: f.severity, status: f.status, place: placeText(f.place), nodeId: f.place.questionId ? undefined : f.place.nodeId, questionId: f.place.questionId ?? undefined, quote: i?.quote, message: i && plainMessage(i.category, i.message), suggestion: i?.suggestion || undefined, outcome: i?.resolution || undefined };
      }),
    });
  });

  server.registerTool('list_ai_changes', {
    description: 'What AI changed in a book and the author has not kept or undone, newest first, with the text before and after. Changes made through these tools have the reason "agent".',
    inputSchema: z.object({ bookId, nodeId: nodeId.optional(), questionId: z.string().optional(), offset, limit }), annotations: READ,
  }, async (a) => {
    const { total, items } = await call('GET /api/projects/:id/changes', { params: { id: a.bookId }, query: { nodeId: a.nodeId, questionId: a.questionId, offset: a.offset, limit: a.limit } });
    return answer({ total, offset: a.offset, changes: items.map((c) => ({ changeId: c.id, reason: c.reason, model: c.model, at: c.createdAt, nodeId: c.nodeId, questionId: c.questionId ?? undefined, part: c.field ?? undefined, before: c.before, after: c.after })) });
  });

  // ---------- writing ----------

  server.registerTool('report_finding', {
    description: 'Files a problem in a section or an introduction for the author to answer in Review. Use it when you are not sure of the correction, or when the author asked for a review and not for edits.',
    inputSchema: z.object({
      bookId, nodeId, quote: z.string().min(1).max(2000).describe('One sentence of the current text, inside one paragraph.'), message: z.string().min(1).max(3900).describe('What is wrong, and why.'),
      suggestion: z.string().max(4000).optional(), severity: z.enum(['blocker', 'major', 'minor']).default('major').describe('blocker: wrong mathematics or a passage the reader cannot use.'),
      category: z.enum(['correctness', 'missing-hypothesis', 'unsupported', 'coverage', 'notation', 'figure', 'language']).default('correctness'), model,
    }), annotations: EDIT,
  }, async (a) => {
    const i = await call('POST /api/projects/:id/issues', { params: { id: a.bookId }, body: { nodeId: a.nodeId, quote: a.quote, message: `${a.message} (Reported by ${a.model}, an agent.)`, suggestion: a.suggestion, severity: a.severity, category: a.category } });
    return answer({ findingId: i.id, quote: i.quote, severity: i.severity });
  });

  server.registerTool('edit_section', {
    description: 'Replaces passages in a section or an introduction. The edit is in the book at once and the author can undo it. All the edits apply, or none. The answer has the new revId, the changeIds for undo_changes and the findings now open in the section. The automatic checks run again after an edit, so use the finding ids of this answer and not older ones.',
    inputSchema: z.object({
      bookId, nodeId, revId: z.string().describe('The revId of the text you read.'), edits: z.array(z.object({ oldText: oldText.min(1), newText })).min(1).max(50), model, findingIds,
      allowRemoval: z.boolean().default(false).describe('Lets the edit remove a heading, a numbered formula, a figure or a box. Only when the author asked for it.'),
    }), annotations: EDIT,
  }, (a) => plain(async () => {
    const done = editSection(ctx, { projectId: getProject(ctx, a.bookId).id, ...a });
    const open = (await call('GET /api/projects/:id/issues', { params: { id: a.bookId }, query: { nodeId: a.nodeId, status: 'open' } })).filter((i) => !i.questionId);
    return answer({
      revId: done.revId, changeIds: done.changeIds, openFindings: open.map((i) => ({ findingId: i.id, severity: i.severity, quote: i.quote, message: plainMessage(i.category, i.message) })),
      ...(done.adjusted ? { note: 'The builder corrected a link or the key of a formula in the text. Read the section again before the next edit.' } : {}),
    });
  }));

  server.registerTool('edit_question', {
    description: 'Replaces passages in the statement, the hint or the solution of a question. The edit is in the book at once and the author can undo it. The question becomes a draft until it is checked again. The answer has the new rev, the changeIds for undo_changes and the problems of the new text. The statement of an exam question must stay what the exam paper says.',
    inputSchema: z.object({
      bookId, questionId: z.string(), rev: z.number().int().describe('The rev of the question you read.'),
      edits: z.array(z.object({ part: z.enum(['statement', 'hint', 'solution']), oldText: oldText.describe('The exact source to replace, in one place only. Empty when the part is empty.'), newText })).min(1).max(50), model, findingIds,
    }), annotations: EDIT,
  }, (a) => plain(() => answer(editQuestion(ctx, { projectId: getProject(ctx, a.bookId).id, ...a }))));

  server.registerTool('undo_changes', {
    description: 'Takes back edits made through these tools, by changeId from the answer of the edit or from list_ai_changes. The fixes and rewrites of the builder are for the author to undo.',
    inputSchema: z.object({ bookId, changeIds: z.array(z.string()).min(1).max(50), model }), annotations: EDIT,
  }, (a) => plain(() => {
    const other = a.changeIds.filter((id) => ctx.db.get<{ reason: string }>('SELECT reason FROM ai_changes WHERE id = ? AND project_id = ?', id, a.bookId)?.reason !== 'agent');
    if (other.length) throw new Error(`Not an agent's change in this book: ${other.join(', ')}. Nothing was undone.`);
    return answer(decideChanges(ctx, getProject(ctx, a.bookId).id, { action: 'undo', ids: a.changeIds, agent: a.model }));
  }));

  // ---------- small jobs ----------

  server.registerTool('fix_findings', {
    description: `Starts the builder's own AI fix for the findings you name, at most ${MAX_FIX}. It rewrites each passage or exercise and checks it. It uses the author's AI subscriptions.`,
    inputSchema: z.object({ bookId, findingIds: z.array(z.string()).min(1).max(MAX_FIX) }), annotations: JOB,
  }, async (a) => {
    const r = await call('POST /api/projects/:id/findings/answer', { params: { id: a.bookId }, body: { answer: 'fix', ids: a.findingIds } });
    return answer({ ...job(r.run!), findingIds: r.ids, joinedRunningJob: r.joined });
  });

  server.registerTool('recheck_question', {
    description: 'Starts the check of one question: it is solved again from its statement and compared with its solution. It uses the author\'s AI subscriptions.',
    inputSchema: z.object({ bookId, questionId: z.string() }), annotations: JOB,
  }, async (a) => {
    await call('GET /api/questions/:qid', { params: { qid: a.questionId }, query: { project: a.bookId } });
    return answer(job(await call('POST /api/questions/:qid/verify', { params: { qid: a.questionId } })));
  });

  server.registerTool('rewrite_section', {
    description: 'Asks the builder\'s writer to rewrite one section, or one passage of it, as you instruct. It uses the author\'s AI subscriptions, so for a correction you can make yourself use edit_section.',
    inputSchema: z.object({ bookId, nodeId, instruction: z.string().trim().min(5).max(4000), passage: z.string().max(20_000).optional().describe('The exact source of the passage. Without it the whole section is rewritten.') }), annotations: JOB,
  }, async (a) => answer(job(await call('POST /api/projects/:id/sections/:nodeId/regenerate', { params: { id: a.bookId, nodeId: a.nodeId }, body: { instruction: a.instruction, selection: a.passage } }))));

  server.registerTool('redraw_figure', {
    description: 'Asks the builder\'s illustrator to draw one figure again. It works for figures drawn from code, not for photos, uploaded pictures or plots. It uses the author\'s AI subscriptions.',
    inputSchema: z.object({ bookId, nodeId, figureId: z.string().describe('From read_section.'), revId: z.string().describe('The revId of the section you read.'), instruction: z.string().trim().min(5).max(2000) }), annotations: JOB,
  }, async (a) => answer(job(await call('POST /api/projects/:id/sections/:nodeId/figures/:assetId/redraw', { params: { id: a.bookId, nodeId: a.nodeId, assetId: a.figureId }, body: { baseRevId: a.revId, instruction: a.instruction } }))));

  server.registerTool('read_job', {
    description: 'How far a job is, and what failed or waits for the author. A job takes minutes: wait at least one between two calls.',
    inputSchema: z.object({ jobId: z.string() }), annotations: READ,
  }, async (a) => {
    const v = await call('GET /api/runs/:runId/job', { params: { runId: a.jobId } });
    const piece = (p: JobPiece) => ({ what: p.place ? placeText(p.place) : p.title, step: p.step, reason: p.reason ?? undefined, action: p.action ?? undefined, findings: p.findings.length ? p.findings.map((f) => ({ findingId: f.id, status: f.status })) : undefined });
    return answer({ ...job(v.run), title: v.title, progress: v.progress, minutesLeft: v.pace.left, warnings: v.run.warnings, waiting: v.waiting.map(piece), now: v.now.map(piece), failed: v.failed.map(piece), done: { total: v.done.total, latest: v.done.items.map(piece) } });
  });

  // ---------- the book file ----------

  server.registerTool('check_book', {
    description: 'Compiles the whole book and checks it as the reader will open it. No AI is used. What it finds is filed in Review.',
    inputSchema: z.object({ bookId }), annotations: EDIT,
  }, async (a) => answer(await call('POST /api/projects/:id/validate', { params: { id: a.bookId } })));

  server.registerTool('export_draft', {
    description: 'Writes a draft of the book file (.ptsb), for the author to download from the Export screen. The final export is the author\'s.',
    inputSchema: z.object({ bookId }), annotations: EDIT,
  }, async (a) => {
    const e = await call('POST /api/projects/:id/exports', { params: { id: a.bookId }, body: { approved: false } });
    return answer({ filename: e.filename, size: e.size, createdAt: e.createdAt, errors: e.report.errors.length, warnings: e.report.warnings.length });
  });
}

function fileName(ctx: AppContext, resourceId: string): string | null {
  try { return getResource(ctx, resourceId).filename; } catch { return null; }
}
