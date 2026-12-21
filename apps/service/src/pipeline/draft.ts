// Draft: evidence per section, the section text with figures, then the chapter introduction.
import { addsCommentary, applyGuardedChanges, budgetLimit, budgetWords, dropUnpairedBold, formatModelText, formatterHandles, lintSection, lostStructure, overBudget, paragraphWords, repairSectionRefs, sanitizeModelCode, splitBlocks, tighteningLoss, unwrapFormulaKeys, type LintFinding } from '@smartbuilder/content';
import { GRAPH_NOTE_CATEGORIES, type EvidencePacket } from '@smartbuilder/domain';
import { rmSync } from 'node:fs';
import { resolveDataPath } from '../config.ts';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { bookFigureList, bookFigures, buildFigures, commitFigures, discardUnstored, rewriteImageRefs } from '../figures/materialize.ts';
import { photosAvailable } from '../figures/stock.ts';
import { gatherEvidence, transcribePage } from '../evidence/index.ts';
import { META_SEPARATOR } from '../llm/body.ts';
import { FollowUpError, runRole, SessionEndedError, withRole, type RoleConversation } from '../llm/index.ts';
import { carryCitations, currentHead, insertProposal } from '../repo/content.ts';
import { TaskError, type TaskContext } from '../queue/queue.ts';
import { readyProgram } from '../repo/program.ts';
import { chapterExamStats, examFrequency, examLabel, examSessionTotal, examSymbols, frequencyWord, MIN_GUIDE_QUESTIONS } from './exam.ts';
import { draftParser, draftPrompt, type DraftAnswer, examGuidePrompt, figureSetupOf, introPrompt, repairParser, repairPrompt, repairSchema, selfCheckPrompt, studentCheckPrompt, studentCheckSchema, studentPatchPrompt, tightenPrompt, type StudentStuckPoint } from './prompts.ts';
import { loadChapterPlan } from './plan.ts';
import { dropDecorative, figurePlaces } from './figureCheck.ts';
import { chapterPlanText, COUNTED_QUESTION_SQL, extractCitations, markBlock, findSection, formulaKeyLabels, headRevision, loadOutline, loadProject, loadTopics, outlineNodeIds, revisionForTask, truncate } from './util.ts';
import { inBookSql } from '../repo/util.ts';

const MAX_TRANSCRIBED_PAGES = 4;
/** The writer gets the clean text of at most this many cited pages. The quotes already carry the rest. */
const MAX_PAGE_TEXTS = 2;
const MAX_GUIDE_QUESTIONS = 80;

export async function sectionEvidence(ctx: AppContext, t: TaskContext) {
  const { projectId } = t.task;
  const nodeId = t.task.input.nodeId as string;
  const project = loadProject(ctx, projectId);
  const outline = loadOutline(ctx, projectId);
  const found = outline && findSection(outline.outline, nodeId);
  if (!found) return { skipped: 'section not in the approved outline' };
  const topics = loadTopics(ctx, projectId).filter((tp) => found.section.topicIds.includes(tp.id));
  const theory = ctx.db.all<{ id: string }>(`SELECT r.id FROM resources r WHERE r.project_id = ? AND ${inBookSql('r')} AND r.status = 'ready' AND r.role IN ('theory', 'mixed')`, projectId).map((r) => r.id);
  const it = project.language === 'it';
  const query = [
    it ? `Sezione del libro: "${found.section.title}" (capitolo "${found.chapter.title}").` : `Book section: "${found.section.title}" (chapter "${found.chapter.title}").`,
    it ? 'Obiettivi:' : 'Objectives:', ...found.section.objectives.map((o) => `- ${o}`),
    topics.length ? (it ? `Argomenti: ${topics.map((tp) => tp.name).join('; ')}.` : `Topics: ${topics.map((tp) => tp.name).join('; ')}.`) : '',
    it
      ? 'Riporta, citando testualmente le fonti, le definizioni, gli enunciati dei teoremi con tutte le ipotesi, le formule principali, gli esempi svolti e le osservazioni sugli errori tipici relativi a questa sezione.'
      : 'Quoting the sources verbatim, give the definitions, theorem statements with all hypotheses, main formulas, worked examples and remarks on typical mistakes for this section.',
  ].filter(Boolean).join('\n');

  const packet = await gatherEvidence(ctx, {
    projectId, nodeId, query, resourceIds: theory,
    pageHints: topics.flatMap((tp) => tp.sources).filter((s) => theory.includes(s.resourceId)),
    runId: t.task.runId, taskId: t.task.id, signal: t.signal,
  }, { force: !!t.task.input.force });

  // Clean math for the pages the writer will lean on most.
  const pages = topCitedPages(packet).slice(0, MAX_TRANSCRIBED_PAGES);
  for (const p of pages) {
    const q = ctx.db.get<{ quality: string; transcript: string | null }>('SELECT quality, transcript FROM pages WHERE resource_id = ? AND idx = ?', p.resourceId, p.idx);
    if (q && q.quality !== 'good' && !q.transcript) {
      t.progress(`Reading page ${p.idx + 1} with the vision model`);
      await transcribePage(ctx, p.resourceId, p.idx, { signal: t.signal, runId: t.task.runId, taskId: t.task.id });
    }
  }
  return { packetId: packet.id, notes: packet.notes.length, verified: packet.notes.filter((n) => n.verified).length, provider: packet.provider };
}

function topCitedPages(packet: EvidencePacket) {
  const count = new Map<string, { resourceId: string; idx: number; n: number }>();
  for (const n of packet.notes) {
    if (!n.verified || n.resourceId === null || n.page === null) continue;
    const k = `${n.resourceId}:${n.page}`;
    const e = count.get(k) ?? { resourceId: n.resourceId, idx: n.page, n: 0 };
    e.n++;
    count.set(k, e);
  }
  return [...count.values()].sort((a, b) => b.n - a.n);
}

function latestPacket(ctx: AppContext, projectId: string, nodeId: string): EvidencePacket | null {
  const r = ctx.db.get('SELECT * FROM evidence_packets WHERE project_id = ? AND node_id = ? ORDER BY created_at DESC LIMIT 1', projectId, nodeId);
  if (!r) return null;
  return { id: r.id as string, projectId, nodeId, provider: r.provider as EvidencePacket['provider'], query: r.query as string, answer: r.answer as string, notes: json(r.notes, []), createdAt: r.created_at as string };
}

export function evidenceText(ctx: AppContext, packet: EvidencePacket | null, maxChars = 24_000) {
  if (!packet) return { notes: '', pages: '', summary: '' };
  const sources = ctx.db.all<{ id: string; filename: string; included: number; created_at: string }>(`SELECT r.id, r.filename, ${inBookSql('r')} AS included, r.created_at FROM resources r WHERE r.project_id = ?`, packet.projectId);
  const files = new Map(sources.map((r) => [r.id, r.filename]));
  // The packet was stored when its sources were included. One the author excluded since stays out of every later call: its
  // quotes and pages are dropped here, where the writer and the reviewer both read the packet. A note from the web has no source.
  const excluded = sources.filter((r) => !r.included);
  const ids = new Set(excluded.map((r) => r.id));
  const out = (n: { resourceId: string | null }) => n.resourceId !== null && ids.has(n.resourceId);
  // The reader's answer is one text written from every source of the time, and nothing records which ones it read. So it is left
  // out while any source that may have been among them is excluded: one not known to be uploaded after the packet was written.
  const gathered = Date.parse(packet.createdAt);
  const tainted = excluded.some((r) => !(Date.parse(r.created_at) > gathered));
  packet = { ...packet, notes: packet.notes.filter((n) => !out(n)) };
  const notes = packet.notes.filter((n) => n.verified).map((n) => {
    const where = n.resourceId ? `${files.get(n.resourceId) ?? '?'}, p. ${n.page !== null ? n.page + 1 : '?'}` : n.url ?? 'source';
    return `[${n.id}] (${where}) "${truncate(n.quote.replace(/\s+/g, ' '), 700)}"${n.claim ? `\n    supports: ${truncate(n.claim, 300)}` : ''}`;
  }).join('\n');
  // The quotes come from these pages, so a page is sent whole only when the vision model transcribed it: its text layer was garbled and the clean formulas matter.
  const transcribed: string[] = [];
  for (const p of topCitedPages(packet)) {
    if (transcribed.length >= MAX_PAGE_TEXTS) break;
    const row = ctx.db.get<{ transcript: string | null; label: string }>('SELECT transcript, label FROM pages WHERE resource_id = ? AND idx = ?', p.resourceId, p.idx);
    if (row?.transcript) transcribed.push(`--- ${files.get(p.resourceId)}, page ${row.label} ---\n${truncate(row.transcript, 6000)}`);
  }
  const pageTexts = transcribed.join('\n\n');
  // The evidence reader's own answer often has the formulas in clean LaTeX, while quotes from the text layer do not.
  const summary = tainted ? '' : truncate(packet.answer.replace(/<!--[\s\S]*?-->/g, '').trim(), 10_000);
  return { notes: truncate(notes, maxChars), pages: truncate(pageTexts, maxChars), summary };
}

/**
 * Commit AI text: becomes current if nobody edited since baseRevId, otherwise (or with forceProposal) a proposal whose
 * parent is baseRevId. One implementation with the repo (older pending proposals of the node become 'superseded').
 * `taskId` is stored so a retried task returns its own committed revision instead of calling the model again.
 * The text is formatted on the way in (`formatModelText`) unless `format` is false, which is for text that is not all
 * model-written: the caller formats the model's part itself, so the author's own blocks are never rewritten. The result's
 * `markdown` is the text as stored, which is the text to lint.
 */
export function commitAiRevision(ctx: AppContext, p: { projectId: string; nodeId: string; kind: 'section' | 'chapter-intro'; markdown: string; baseRevId: string | null; model: string; origin?: 'ai' | 'repair'; citations?: Record<string, string[]>; forceProposal?: boolean; runId?: string; taskId?: string; format?: boolean }) {
  return ctx.db.tx(() => {
    // A formula key another section already defines is unwrapped; the formatter fixes the layout of model text for good
    // (human saves are never touched). Block citations follow. A section out of the outline counts: Put back brings its keys back.
    const taken = new Set(bookFormulaKeys(ctx, p.projectId, p.nodeId, null).map((k) => k.key));
    // Links to an id the model miscopied point at the node it meant, or lose the link.
    const nodes = (loadOutline(ctx, p.projectId)?.outline.chapters ?? []).flatMap((c) => [{ id: c.id, slug: c.slug }, ...c.sections.map((s) => ({ id: s.id }))]);
    const linked = nodes.length ? repairSectionRefs(p.markdown, nodes) : p.markdown;
    const markdown = p.format === false ? unwrapFormulaKeys(linked, taken) : formatModelText(linked, { takenFormulaKeys: taken });
    const citations = markdown === p.markdown ? p.citations ?? {} : carryCitations(p.markdown, markdown, p.citations ?? {});
    const { revision, applied } = insertProposal(ctx, p.projectId, p.nodeId, markdown, p.baseRevId, p.origin ?? 'ai', p.model, citations, { kind: p.kind, forceProposal: p.forceProposal, taskId: p.taskId });
    ctx.events.emit(applied ? 'content.saved' : 'proposal.created', { nodeId: p.nodeId, revId: revision.id, origin: p.origin ?? 'ai', status: revision.status }, { projectId: p.projectId, runId: p.runId ?? null });
    return { revId: revision.id, status: applied ? 'current' as const : 'proposal' as const, markdown };
  });
}

/** Replace a node's open lint issues with fresh findings. */
export function recordLintIssues(ctx: AppContext, projectId: string, nodeId: string, revId: string, findings: LintFinding[]) {
  ctx.db.tx(() => {
    // The notes of graph findings stay: Validate opens and closes them (syncGraphNotes).
    ctx.db.run(`DELETE FROM review_issues WHERE project_id = ? AND node_id = ? AND source = 'lint' AND status = 'open' AND category NOT IN (${GRAPH_NOTE_CATEGORIES.map(() => '?').join(',')})`, projectId, nodeId, ...GRAPH_NOTE_CATEGORIES);
    for (const f of findings) {
      ctx.db.insert('review_issues', {
        id: newId(), project_id: projectId, node_id: nodeId, question_id: null, rev_id: revId, source: 'lint', severity: f.severity,
        category: f.rule, quote: f.quote ?? '', message: f.message, suggestion: '', status: 'open', resolution: '', created_at: now(),
      });
    }
  });
}

/**
 * Formula keys of the book (current revisions), excluding one node. Only the chapters and sections of the outline count by
 * default: a section taken out of it keeps its text for Put back, but the book does not define its formulas. `only` names
 * the nodes instead, and null counts every current text.
 */
export function bookFormulaKeys(ctx: AppContext, projectId: string, excludeNode?: string, only: Set<string> | null = outlineNodeIds(ctx, projectId)) {
  const rows = ctx.db.all<{ node_id: string; markdown: string }>(`SELECT node_id, markdown FROM content_revisions WHERE project_id = ? AND status = 'current'`, projectId);
  return rows.filter((r) => r.node_id !== excludeNode && (!only || only.has(r.node_id))).flatMap((r) => formulaKeyLabels(r.markdown));
}

/** The summary a section's draft task recorded for the writers of later sections. */
function sectionSummary(ctx: AppContext, projectId: string, nodeId: string): string | undefined {
  const done = ctx.db.get<{ result: string }>(`SELECT result FROM tasks WHERE project_id = ? AND kind = 'section.draft' AND state = 'succeeded' AND json_extract(input, '$.nodeId') = ? ORDER BY finished_at DESC LIMIT 1`, projectId, nodeId);
  return done ? json<{ summary?: string }>(done.result, {}).summary : undefined;
}

export async function sectionDraft(ctx: AppContext, t: TaskContext) {
  const { projectId } = t.task;
  const nodeId = t.task.input.nodeId as string;
  // Checkpoint: this task already committed its text in an earlier attempt.
  const mine = revisionForTask(ctx, projectId, nodeId, t.task.id);
  if (mine) return { revId: mine.id, nodeId, status: mine.status, reused: true };
  const head = headRevision(ctx, projectId, nodeId);
  // Never overwrite existing text during a full generation run; regeneration uses section.revise.
  if (head && !t.task.input.force) return { revId: head.id, reused: true };
  // A rewrite asked for a given revision (the exam-guides route) writes over that one only: an edit saved since stays current
  // and the new text becomes a proposal.
  const baseRevId = 'baseRevId' in t.task.input ? (t.task.input.baseRevId as string | null) : head?.id ?? null;
  const project = loadProject(ctx, projectId);
  const outline = loadOutline(ctx, projectId);
  const found = outline && findSection(outline.outline, nodeId);
  if (!found) return { skipped: 'section not in the approved outline' };
  const { chapter, section } = found;
  const topics = loadTopics(ctx, projectId).filter((tp) => section.topicIds.includes(tp.id));
  const sessions = examSessionTotal(ctx, projectId);
  const ev = evidenceText(ctx, latestPacket(ctx, projectId, nodeId));

  // Continuity: summaries of earlier sections (recorded by their draft tasks) and outline titles.
  const earlier: string[] = [];
  for (const c of outline.outline.chapters) {
    for (const s of c.sections) {
      if (s.id === nodeId) break;
      const done = ctx.db.get<{ result: string }>(`SELECT result FROM tasks WHERE project_id = ? AND kind = 'section.draft' AND state = 'succeeded' AND json_extract(input, '$.nodeId') = ? ORDER BY finished_at DESC LIMIT 1`, projectId, s.id);
      const summary = done ? json<{ summary?: string }>(done.result, {}).summary : undefined;
      if (summary || c.id === chapter.id) earlier.push(`- ${s.title} [${s.id}]${summary ? `: ${summary}` : ''}`);
    }
    if (c.id === chapter.id) break;
  }
  const known = bookFormulaKeys(ctx, projectId, nodeId);
  const sectionIds = outline.outline.chapters.flatMap((c) => c.sections.map((s) => `${s.id}: ${s.title}`)).join('\n');

  const program = readyProgram(ctx, projectId);
  // The closing exam guide of a chapter is written from the chapter's exam questions, with no evidence and no figures.
  const guide = section.role === 'exam-guide';
  const storedPlan = !guide ? loadChapterPlan(ctx, projectId, chapter.id) : null;
  const sectionTeaching = storedPlan?.plan.sections.find((sp) => sp.sectionId === nodeId);
  const titleById = new Map(chapter.sections.map((s) => [s.id, s.title]));
  const chapterTeaching = storedPlan ? {
    thread: storedPlan.plan.thread,
    notation: storedPlan.plan.notation,
    // A plan kept after its replanning failed may name sections that have left the chapter: the writer must not defer to them.
    ownership: storedPlan.plan.sections.filter((sp) => titleById.has(sp.sectionId)).map((sp) => ({ sectionId: sp.sectionId, title: titleById.get(sp.sectionId)!, owns: sp.owns })),
  } : undefined;
  let examExample: { id: string; label: string; statement: string; solution: string } | undefined;
  if (sectionTeaching?.examExample) {
    // The plan may be older than the author's last change to the sources or the outline: the question must still count, as in
    // chapterExamStats, and still be on one of the section's topics, as normalizeChapterPlan requires.
    const q = ctx.db.get<{ id: string; exam_group: string | null; number: string | null; statement: string; solution: string; status: string; topic_ids: string }>(
      `SELECT id, exam_group, number, statement, solution, status, topic_ids FROM questions WHERE project_id = ? AND id = ? AND kind = 'exam' AND ${COUNTED_QUESTION_SQL}`,
      projectId, sectionTeaching.examExample);
    if (q && (!section.topicIds.length || json<string[]>(q.topic_ids, []).some((id) => section.topicIds.includes(id)))) {
      const base = q.exam_group ? examLabel(q.exam_group) : (project.language === 'it' ? 'Esame' : 'Exam');
      const num = q.number ? (project.language === 'it' ? `, esercizio ${q.number}` : `, exercise ${q.number}`) : '';
      // The prompt calls a stored solution the source of truth, so only a checked one is passed; otherwise the writer solves it.
      examExample = { id: q.id, label: `${base}${num}`, statement: q.statement, solution: q.status === 'verified' ? q.solution ?? '' : '' };
    }
  }
  const photos = project.options.figures && !guide && photosAvailable(ctx);
  const figures = project.options.figures && !guide ? figureSetupOf(project, photos) : null;
  let prompt: { system: string; prompt: string };
  let frequency = '';
  if (guide) {
    const stats = chapterExamStats(ctx, projectId, chapter);
    if (stats.questions.length < MIN_GUIDE_QUESTIONS) return { skipped: stats.questions.length ? 'only one exam question on the topics of this chapter' : 'no exam question on the topics of this chapter' };
    const topicName = new Map(loadTopics(ctx, projectId).map((tp) => [tp.id, tp.name]));
    prompt = examGuidePrompt({
      language: project.language, bookTitle: project.title, audience: project.audience, notation: outline.outline.notation,
      chapterTitle: chapter.title, chapterPlan: chapterPlanText(chapter, nodeId), section: { id: section.id, title: section.title },
      frequency: (frequency = frequencyWord(examFrequency(stats.asked, stats.total), project.language)), exam: program?.examFormat,
      questions: truncate(stats.questions.slice(0, MAX_GUIDE_QUESTIONS).map((q) => `${examLabel(q.examGroup)} | ${q.examDate ?? '-'} | n. ${q.number ?? '?'} | ${q.topicIds.map((id) => topicName.get(id)).filter(Boolean).join(', ') || '-'} | ${truncate(q.statement.replace(/\s+/g, ' ').trim(), 420)}`).join('\n'), 40_000),
      sectionSummaries: chapter.sections.filter((s) => s.id !== nodeId).map((s) => `- ${s.title} [${s.id}]: ${sectionSummary(ctx, projectId, s.id) ?? s.objectives.join('; ')}`).join('\n'),
      knownFormulas: known.map((k) => `${k.key}: ${k.label}`).join('\n'), sectionIds,
    });
  } else {
    prompt = draftPrompt({
      language: project.language, bookTitle: project.title, audience: project.audience, notation: outline.outline.notation,
      chapterTitle: chapter.title, chapterPlan: chapterPlanText(chapter),
      section: { id: section.id, title: section.title, objectives: section.objectives, depth: section.depth, subsections: section.subsections.map((s) => `${s.title} (${s.objectives.join('; ')})`).join(' | ') },
      topics: topics.map((tp) => `- ${tp.name}: ${tp.examSessions ? `asked ${frequencyWord(examFrequency(tp.examSessions, sessions), 'en')} at the exam` : 'not asked at the exam'}${tp.priority === 'high' ? ' (high priority)' : ''}`).join('\n') || '(none)',
      examSymbols: examSymbols(ctx, projectId, section.topicIds),
      earlier: earlier.join('\n'), knownFormulas: known.map((k) => `${k.key}: ${k.label}`).join('\n'), sectionIds,
      evidence: ev.notes, pages: ev.pages, summary: ev.summary, figures, outside: project.options.outsideMaterial,
      bookFigures: project.options.figures ? bookFigureList(bookFigures(ctx, projectId, nodeId)) : '',
      teaches: project.options.labLanguage === 'matlab' ? 'matlab' : undefined,
      program: program ? { items: section.programItems.map((k) => program.items.find((i) => i.key === k)).filter((i) => !!i), exam: program.examFormat } : undefined,
      chapterTeaching,
      sectionTeaching,
      examExample,
    });
  }
  t.progress(`Writing "${section.title}"`);
  // The writer checks its own draft and then handles any stuck points from the student reader in the same conversation.
  // Exam guides are built from exam questions and skip both turns.
  const parse = draftParser(figures);
  const lint = (md: string) => lintSection(md, { sectionId: nodeId, language: project.language });
  const { data, route, selfCheck, selfCheckNote, studentCheck, studentCheckNote, studentStuckPoints, tightening } = await withRole(ctx, { role: 'writer', ...prompt, parse, projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal }, async (talk) => {
    const { route } = talk.result;
    let current = talk.result.data;
    let selfCheck: SelfCheck = 'skipped';
    let selfCheckNote: string | undefined;
    if (!guide && project.options.selfCheck) {
      t.progress(`Checking "${section.title}"`);
      const checked = await checkOwnDraft(talk, parse, lint);
      current = checked.data;
      selfCheck = checked.selfCheck;
      selfCheckNote = checked.note;
    }
    let studentCheck: StudentCheck = 'skipped';
    let studentCheckNote: string | undefined;
    let studentStuckPoints: StudentStuckPoint[] | undefined;
    if (!guide && project.options.studentCheck) {
      t.progress(`Student reading "${section.title}"`);
      const student = await runStudentPass(ctx, t, talk, current, parse, lint, {
        projectId,
        language: project.language,
        sectionTitle: section.title,
        uses: sectionTeaching?.uses ?? [],
        earlier: earlier.join('\n'),
        selfCheckDiscarded: selfCheck === 'kept',
      });
      current = student.data;
      studentCheck = student.studentCheck;
      studentCheckNote = student.note;
      studentStuckPoints = student.stuckPoints;
    }
    // The length budget of the depth is enforced last, so the student patch cannot undo it.
    let tightening: Tightening | undefined;
    if (!guide) {
      const tight = await tightenToBudget(t, talk, current, parse, { language: project.language, depth: section.depth, title: section.title, examLabel: examExample?.label ?? null });
      current = tight.data;
      tightening = tight.tightening;
    }
    return { data: current, route, selfCheck, selfCheckNote, studentCheck, studentCheckNote, studentStuckPoints, tightening };
  });
  t.setProvider(route.provider);

  let { markdown, citations } = extractCitations(data.markdown, splitBlocks);
  const knownKeys = new Set([...known.map((k) => k.key), ...formulaKeyLabels(markdown).map((k) => k.key)]);

  // Figures: plots and structures are drawn from validated specs, photos picked from the stock services. Blocks whose
  // figure failed are removed. File names are scoped to the section, so two sections can use the same figure key.
  // The cheap check that the figures pass runs also checks the figures a draft proposes, before they are built.
  let proposed = figures ? data.figures ?? [] : [];
  const figureNotes: string[] = [];
  if (figures && proposed.length) {
    const { text, afterBlock } = figurePlaces(splitBlocks(markdown).map((b) => b.text), proposed);
    const checked = await dropDecorative(ctx, t, { projectId, language: project.language, figures, proposed, blocks: text, afterBlock: (f) => afterBlock.get(f), soft: true });
    proposed = checked.kept;
    figureNotes.push(...checked.notes);
  }
  const built = await buildFigures(ctx, {
    projectId, nodeId, language: project.language, figures: proposed, photos,
    runId: t.task.runId, taskId: t.task.id, signal: t.signal, progress: (m) => t.progress(m),
  });
  const beforeImageRefs = markdown;
  markdown = rewriteImageRefs(markdown, built, new Set());
  citations = carryCitations(beforeImageRefs, markdown, citations);
  figureNotes.push(...built.notes);

  // A stray ** is dropped here, so it does not cost a repair round. One repair round for problems that break rendering or meaning.
  markdown = dropUnpairedBold(markdown);
  let findings = lintSection(markdown, { sectionId: nodeId, language: project.language, knownFormulaKeys: knownKeys, role: section.role });
  // A finding the formatter settles never goes to a model: the commit below formats the text and the issues are linted on what is stored.
  const seriousOf = (all: LintFinding[]) => all.filter((f) => f.severity !== 'minor' && !formatterHandles(f.rule, f.severity, 'section'));
  const serious = seriousOf(findings);
  if (serious.length) {
    t.progress(`Fixing ${serious.length} formatting problems`);
    // The editor does not know the chapter's frequency word, so a note about session counts carries it.
    const listing = serious.map((f) => `${f.rule}: ${f.message}${f.rule === 'exam-stats' && frequency ? ` The frequency word of this chapter is "${frequency}".` : ''}${f.line ? ` (line ${f.line})` : ''}${f.quote ? ` — "${truncate(f.quote, 160)}"` : ''}`).join('\n');
    try {
      const fix = await runRole(ctx, { role: 'editor', ...repairPrompt({ language: project.language, markdown: withMarkers(markdown, citations), findings: listing }), parse: repairParser, projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal });
      const repaired = extractCitations(fix.data.markdown, splitBlocks);
      const after = lintSection(repaired.markdown, { sectionId: nodeId, language: project.language, role: section.role, knownFormulaKeys: new Set([...known.map((k) => k.key), ...formulaKeyLabels(repaired.markdown).map((k) => k.key)]) });
      if (seriousOf(after).length < serious.length) {
        markdown = repaired.markdown;
        citations = repaired.citations;
        findings = after;
      }
    } catch (err) {
      if (err instanceof TaskError && err.kind !== 'input') throw err;
    }
  }

  // Files are on disk; the asset rows and the revision become visible together, or not at all.
  let committed!: ReturnType<typeof commitAiRevision>;
  const replaced: string[] = [];
  let stored: string[] = [];
  try {
    ctx.db.tx(() => {
      // Text that becomes a proposal must not change the figures of the current text: its figures get names of their own.
      const applies = (currentHead(ctx, projectId, nodeId)?.id ?? null) === baseRevId;
      ({ markdown, stored } = commitFigures(ctx, { projectId, nodeId, built, markdown, replace: applies, replaced }));
      committed = commitAiRevision(ctx, { projectId, nodeId, kind: 'section', markdown, baseRevId, model: route.model, citations, runId: t.task.runId, taskId: t.task.id });
      // The commit fixes the text (layout, formula keys, section links), so the issues come from the stored text and never from the writer's answer.
      findings = lintSection(committed.markdown, { sectionId: nodeId, language: project.language, knownFormulaKeys: knownKeys, role: section.role });
      // A proposal leaves the issues of the current text alone.
      if (committed.status === 'current') recordLintIssues(ctx, projectId, nodeId, committed.revId, findings);
    });
  } catch (err) {
    discardUnstored(built, []);
    throw err;
  }
  discardUnstored(built, stored);
  for (const old of replaced) rmSync(resolveDataPath(ctx.config, old), { force: true });
  if (stored.length || replaced.length) ctx.events.emit('asset.updated', { nodeId, assetIds: stored }, { projectId });
  return { revId: committed.revId, nodeId, status: committed.status, summary: data.summary, selfCheck, selfCheckNote, studentCheck, studentCheckNote, studentStuckPoints, tightening: tightening && { ...tightening, stillOver: overBudget(budgetWords(committed.markdown), section.depth) }, figures: stored.length, figureProblems: figureNotes, noFigureReason: data.noFigureReason ?? undefined, findings: findings.length, model: route.model };
}

export type SelfCheck = 'ok' | 'corrected' | 'kept' | 'skipped';
export type StudentCheck = 'ok' | 'patched' | 'kept' | 'skipped';

const MAX_STUCK_POINTS = 8;

/**
 * Why a correction must not replace the draft because it loses a citation marker, or null. A marker ties a paragraph to its
 * evidence note, and checking the mathematics must not remove that tie. Like a guarded fix, which keeps the markers of the
 * text it leaves alone, a paragraph of the draft keeps its markers in the same place. Only a paragraph that is rewritten
 * whole (less than half of its words are left) may lose them, and only when the fix guard would accept that rewrite.
 */
function lostCitation(before: string, after: string, lint: (markdown: string) => LintFinding[]): string | null {
  const old = extractCitations(before, splitBlocks);
  const next = extractCitations(after, splitBlocks);
  const oldBlocks = splitBlocks(old.markdown).map((b) => b.text);
  const nextBlocks = splitBlocks(next.markdown).map((b) => b.text);
  for (const [at, ids] of Object.entries(old.citations)) {
    const i = Number(at);
    const same = nextBlocks.indexOf(oldBlocks[i]);
    const j = same >= 0 ? same : nextBlocks.length === oldBlocks.length ? i : -1;
    let lost = ids.filter((id) => !(j >= 0 && next.citations[String(j)]?.includes(id)));
    if (lost.length && j < 0 && nextBlocks.length > oldBlocks.length) {
      // A paragraph may have been split or a clarification block inserted; accept if the citation stayed on an overlapping block.
      const oldWords = new Set(paragraphWords(oldBlocks[i]));
      const matches = nextBlocks.flatMap((nb, k) => {
        const nw = paragraphWords(nb);
        const hit = nw.filter((w) => oldWords.has(w)).length;
        return (oldWords.size > 0 && hit / oldWords.size >= 0.25) || (nw.length > 0 && hit / nw.length >= 0.5) ? [k] : [];
      });
      lost = lost.filter((id) => !matches.some((k) => next.citations[String(k)]?.includes(id)));
    }
    if (!lost.length) continue;
    const words = paragraphWords(oldBlocks[i]);
    const left = new Set(paragraphWords(nextBlocks[j]));
    const rewritten = j === i && words.length > 0 && words.filter((w) => left.has(w)).length / words.length < 0.5;
    if (rewritten && applyGuardedChanges(oldBlocks, [{ block: i, text: nextBlocks[i] }], lint).kept.includes(i)) continue;
    return `it loses the citation ${lost.map((id) => `[[${id}]]`).join(', ')} of paragraph ${i + 1}`;
  }
  return null;
}

/**
 * Why a correction must not replace the draft because it deletes a paragraph, or null. Checking the mathematics may rewrite
 * a paragraph in place, but a paragraph whose words are found in no paragraph of the correction (less than half of them) is
 * gone, and only a correction with as many paragraphs as the draft can be a rewrite of it. A correction that adds paragraphs
 * must still hold every paragraph of the draft. A paragraph of fewer than four
 * words is a formula or a label and may change.
 * shortcut: a correction that deletes one paragraph and adds another keeps the count, so it passes as a rewrite; upgrade when a run shows it.
 */
function lostParagraph(before: string, after: string): string | null {
  const old = splitBlocks(before).map((b) => b.text);
  const texts = splitBlocks(after).map((b) => b.text);
  if (texts.length === old.length) return null;
  // A correction with more paragraphs may split one in two (the student pass does), so two neighbouring paragraphs together may hold its words.
  const next = texts.map((text, k) => new Set(paragraphWords(texts.length > old.length ? `${text} ${texts[k + 1] ?? ''}` : text)));
  for (const [i, text] of old.entries()) {
    const words = paragraphWords(text);
    if (words.length < 4) continue;
    if (next.some((n) => words.filter((w) => n.has(w)).length / words.length >= 0.5)) continue;
    return `it removes paragraph ${i + 1} ("${text.replace(/\s+/g, ' ').slice(0, 40)}")`;
  }
  return null;
}

/**
 * Why a student patch must not replace the draft because it rewrites a paragraph the student did not flag, or null. A patch
 * with as many paragraphs as the draft passes lostParagraph without any paragraph being compared, so here each paragraph the
 * student did not name must keep at least half of its words; a flagged one may be rewritten. A patch that adds paragraphs
 * is left to lostParagraph, which looks for every paragraph of the draft. A paragraph of fewer than four words is a formula
 * or a label and may change.
 */
function rewritesUnflagged(before: string, after: string, stuckPoints: StudentStuckPoint[]): string | null {
  const old = splitBlocks(extractCitations(before, splitBlocks).markdown).map((b) => b.text);
  const next = splitBlocks(extractCitations(after, splitBlocks).markdown).map((b) => b.text);
  if (old.length !== next.length) return null;
  const flagged = new Set(stuckPoints.map((s) => s.block - 1));
  for (const [i, text] of old.entries()) {
    const words = paragraphWords(text);
    if (flagged.has(i) || words.length < 4) continue;
    const kept = new Set(paragraphWords(next[i]));
    if (words.filter((w) => kept.has(w)).length / words.length < 0.5) return `it rewrites paragraph ${i + 1}, which the student did not flag`;
  }
  return null;
}

/** Shared guard for whole-section follow-up revisions (self-check and student pass). */
function draftGuardReason(before: DraftAnswer, after: DraftAnswer, lint: (markdown: string) => LintFinding[]): string | null {
  const keys = new Set(after.figures.map((f) => f.key));
  return lostStructure(before.markdown, after.markdown)
    ?? (addsCommentary(before.markdown, after.markdown) ? 'it opens or closes with a note about the correction' : null)
    ?? (before.figures.some((f) => !keys.has(f.key)) ? 'it drops a figure' : null)
    ?? lostParagraph(before.markdown, after.markdown)
    ?? lostCitation(before.markdown, after.markdown, lint);
}

/**
 * One follow-up in the conversation that wrote the draft. "OK" keeps the draft. A corrected answer replaces it only when it
 * parses in the same format, drops no heading, formula key, ::: block, figure, paragraph or citation marker of the first draft, and does
 * not open or close with a note about the correction (a real run did that). A failed follow-up (a limit, a timeout) or any
 * other answer keeps the first draft; the author loses nothing. `note` says why a correction was not used.
 */
async function checkOwnDraft(talk: RoleConversation<DraftAnswer>, parse: ReturnType<typeof draftParser>, lint: (markdown: string) => LintFinding[]): Promise<{ data: DraftAnswer; selfCheck: SelfCheck; note?: string }> {
  const first = talk.result.data;
  let reply: string;
  try {
    reply = (await talk.send(selfCheckPrompt())).text;
  } catch (err) {
    if (err instanceof FollowUpError) return { data: first, selfCheck: 'kept', note: 'the follow-up failed' };
    throw err;
  }
  if (/^\W*ok\W*$/i.test(reply.trim())) return { data: first, selfCheck: 'ok' };
  const corrected = parse(sanitizeModelCode(reply));
  if (!corrected.ok) return { data: first, selfCheck: 'kept', note: `the correction could not be read: ${corrected.problem}` };
  const reason = draftGuardReason(first, corrected.data, lint);
  if (reason) return { data: first, selfCheck: 'kept', note: reason };
  return { data: corrected.data, selfCheck: 'corrected' };
}

/**
 * Student reader pass after the self-check. A first-year student model reads the clean numbered blocks with only the
 * prerequisites and returns up to 8 stuck points. If any exist, the writer gets one follow-up turn in the same conversation
 * to patch only those places; the patch is accepted only through the same guards as the self-check.
 */
async function runStudentPass(
  ctx: AppContext,
  t: TaskContext,
  talk: RoleConversation<DraftAnswer>,
  base: DraftAnswer,
  parse: ReturnType<typeof draftParser>,
  lint: (markdown: string) => LintFinding[],
  opts: { projectId: string; language: string; sectionTitle: string; uses: string[]; earlier: string; selfCheckDiscarded: boolean },
): Promise<{ data: DraftAnswer; studentCheck: StudentCheck; stuckPoints: StudentStuckPoint[]; note?: string }> {
  const clean = extractCitations(base.markdown, splitBlocks).markdown;
  const blocks = splitBlocks(clean);
  const numbered = blocks.map((b, i) => `[${i + 1}]\n${b.text}`).join('\n\n');
  let stuckPoints: StudentStuckPoint[];
  try {
    const read = await runRole(ctx, {
      role: 'student',
      ...studentCheckPrompt({ language: opts.language, sectionTitle: opts.sectionTitle, uses: opts.uses, earlier: opts.earlier, blocks: numbered }),
      schema: studentCheckSchema,
      projectId: opts.projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal,
    });
    stuckPoints = read.data.stuckPoints
      .map((s) => ({ ...s, quote: s.quote.trim(), question: s.question.trim() }))
      .filter((s) => s.block >= 1 && s.block <= Math.max(1, blocks.length) && s.quote && s.question)
      .slice(0, MAX_STUCK_POINTS);
  } catch (err) {
    if (!(err instanceof TaskError) || t.signal.aborted) throw err;
    return { data: base, studentCheck: 'kept', stuckPoints: [], note: `the student reader failed: ${err.message}` };
  }
  if (!stuckPoints.length) return { data: base, studentCheck: 'ok', stuckPoints: [] };

  t.progress(`Patching ${stuckPoints.length} student stuck point${stuckPoints.length > 1 ? 's' : ''} in "${opts.sectionTitle}"`);
  let reply: string;
  try {
    // A new conversation would carry only the first prompt and the writer's last answer (an "OK", or a correction cut at 12,000
    // characters), not the draft to patch, so the patch goes only to a session that is still open once the call has its slot.
    reply = (await talk.send(studentPatchPrompt({ language: opts.language, stuckPoints, selfCheckDiscarded: opts.selfCheckDiscarded }), { liveOnly: true })).text;
  } catch (err) {
    if (err instanceof SessionEndedError) return { data: base, studentCheck: 'kept', stuckPoints, note: 'the writer session ended before the patch, so it no longer has the draft' };
    if (err instanceof FollowUpError) return { data: base, studentCheck: 'kept', stuckPoints, note: 'the student patch follow-up failed' };
    throw err;
  }
  const patched = parse(sanitizeModelCode(reply));
  if (!patched.ok) return { data: base, studentCheck: 'kept', stuckPoints, note: `the patch could not be read: ${patched.problem}` };
  const reason = draftGuardReason(base, patched.data, lint) ?? rewritesUnflagged(base.markdown, patched.data.markdown, stuckPoints);
  if (reason) return { data: base, studentCheck: 'kept', stuckPoints, note: reason };
  return { data: patched.data, studentCheck: 'patched', stuckPoints };
}

/**
 * The length budget of a section, as the draft task records it. `before` is the word count (budgetWords) after the student
 * pass; `ran` says whether the tightening call was made, which happens only when `before` is more than BUDGET_SLACK over
 * `limit`; `after` counts the tightened answer; `kept` says whether it replaced the text, and `note` why not;
 * `stillOver` marks a final text still more than BUDGET_SLACK over the limit, which is reported and never tightened again.
 */
export interface Tightening { limit: number; before: number; ran: boolean; after?: number; kept?: boolean; note?: string; stillOver: boolean }

/**
 * One tightening call to the writer when the section is over its budget. The shortened answer replaces the text only when it
 * parses, keeps every definition, theorem and proof box, formula key, image, figure and [[n…]] marker, adds no note about the
 * change and has fewer words (tighteningLoss). Otherwise the text stays as it was. One call at most.
 */
export async function tightenToBudget(
  t: TaskContext,
  talk: RoleConversation<DraftAnswer>,
  base: DraftAnswer,
  parse: ReturnType<typeof draftParser>,
  opts: { language: string; depth: string; title: string; examLabel: string | null },
): Promise<{ data: DraftAnswer; tightening: Tightening }> {
  const limit = budgetLimit(opts.depth);
  const before = budgetWords(base.markdown);
  const done = (data: DraftAnswer, rest: Omit<Tightening, 'limit' | 'before' | 'stillOver'>) => ({ data, tightening: { limit, before, ...rest, stillOver: overBudget(budgetWords(data.markdown), opts.depth) } });
  if (!overBudget(before, opts.depth)) return done(base, { ran: false });
  t.progress(`Shortening "${opts.title}" from ${before} to at most ${limit} words`);
  const answer = `${base.markdown}\n${META_SEPARATOR}\n${JSON.stringify({ figures: base.figures, noFigureReason: base.noFigureReason ?? null, summary: base.summary })}`;
  let reply: string;
  try {
    reply = (await talk.send(tightenPrompt({ language: opts.language, words: before, limit, answer, examLabel: opts.examLabel }))).text;
  } catch (err) {
    if (err instanceof FollowUpError) return done(base, { ran: true, kept: false, note: 'the tightening follow-up failed' });
    throw err;
  }
  const tight = parse(sanitizeModelCode(reply));
  if (!tight.ok) return done(base, { ran: true, kept: false, note: `the shortened answer could not be read: ${tight.problem}` });
  const after = budgetWords(tight.data.markdown);
  const keys = new Set(tight.data.figures.map((f) => f.key));
  const reason = tighteningLoss(base.markdown, tight.data.markdown)
    ?? (base.figures.some((f) => !keys.has(f.key)) ? 'it drops a figure' : null)
    ?? (addsCommentary(base.markdown, tight.data.markdown) ? 'it opens or closes with a note about the change' : null);
  if (reason) return done(base, { ran: true, after, kept: false, note: reason });
  // Only the text changes: the figure specs and the summary later sections read stay those of the text before, which the
  // call was not asked to change and the guard does not check.
  return done({ ...base, markdown: tight.data.markdown }, { ran: true, after, kept: true });
}

/** Puts [[nX]] citation markers back after their blocks (inverse of extractCitations). */
export function withMarkers(markdown: string, citations: Record<string, string[]>) {
  return splitBlocks(markdown).map((b, i) => markBlock(b.text, citations[String(i)])).join('\n\n');
}


export async function chapterIntro(ctx: AppContext, t: TaskContext) {
  const { projectId } = t.task;
  const chapterId = t.task.input.chapterId as string;
  const mine = revisionForTask(ctx, projectId, chapterId, t.task.id);
  if (mine) return { revId: mine.id, reused: true };
  const head = headRevision(ctx, projectId, chapterId);
  if (head && !t.task.input.force) return { revId: head.id, reused: true };
  const project = loadProject(ctx, projectId);
  const outline = loadOutline(ctx, projectId);
  const chapter = outline?.outline.chapters.find((c) => c.id === chapterId);
  if (!chapter) return { skipped: true };
  const summaries = chapter.sections.map((s) => {
    const r = Object.values(t.deps).find((d) => (d as { revId?: string })?.revId && (d as { nodeId?: string }).nodeId === s.id) as { summary?: string } | undefined;
    const done = r ?? json<{ summary?: string }>(ctx.db.get<{ result: string }>(`SELECT result FROM tasks WHERE project_id = ? AND kind = 'section.draft' AND state = 'succeeded' AND json_extract(input, '$.nodeId') = ? ORDER BY finished_at DESC LIMIT 1`, projectId, s.id)?.result, {});
    return `- ${s.title}: ${done.summary ?? s.objectives.join('; ')}`;
  }).join('\n');
  const storedPlan = loadChapterPlan(ctx, projectId, chapterId);
  const { data, route } = await runRole(ctx, {
    role: 'editor', ...introPrompt({ language: project.language, chapterTitle: chapter.title, objectives: chapter.objectives, prerequisites: chapter.prerequisites, summaries, thread: storedPlan?.plan.thread ?? null }),
    schema: repairSchema, projectId, runId: t.task.runId, taskId: t.task.id, signal: t.signal,
  });
  const { markdown } = extractCitations(data.markdown, splitBlocks);
  const committed = commitAiRevision(ctx, { projectId, nodeId: chapterId, kind: 'chapter-intro', markdown, baseRevId: head?.id ?? null, model: route.model, runId: t.task.runId, taskId: t.task.id });
  // A proposal leaves the issues of the current text alone.
  if (committed.status === 'current') recordLintIssues(ctx, projectId, chapterId, committed.revId, lintSection(committed.markdown, { sectionId: chapterId, language: project.language }));
  return { revId: committed.revId };
}
