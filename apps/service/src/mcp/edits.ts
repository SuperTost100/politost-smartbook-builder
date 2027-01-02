// Edits of the book's text by an agent connected over MCP. They apply at once, like the fixes of the builder's own AI, and are
// recorded as changes of the AI with the agent's name, so the author sees them in the lists of AI changes and can undo each.
import { lintQuestionText, lostStructure } from '@smartbuilder/content';
import type { AppContext } from '../context.ts';
import type { NewChanges } from '../repo/changeTracking.ts';
import {
  carryCitations, conflict, currentHead, findNode, getIssue, getProject, getQuestion, issuesBeingFixed, questionBusy, sectionBusy, setIssuesStatus, updateQuestion,
} from '../repo/index.ts';
import { blockKeys, sameKeys } from '../repo/passages.ts';
import { commitAiRevision } from '../pipeline/draft.ts';
import { relint, requireOutline } from '../routes/views.ts';
import { HttpError } from '../server.ts';

export interface TextEdit { oldText: string; newText: string }
type QuestionPart = 'statement' | 'hint' | 'solution';

const quoted = (s: string) => `"${s.length > 80 ? `${s.slice(0, 80)}…` : s}"`;

/** Applies the edits in order. Each old text must stand in exactly one place. An empty one fills an empty text. */
export function applyEdits(text: string, edits: TextEdit[]): string {
  for (const { oldText, newText } of edits) {
    if (!oldText) {
      if (text.trim()) throw new HttpError(422, 'old_text_empty', 'oldText is empty, but there is text here already.', 'Name the passage to replace.');
      text = newText;
      continue;
    }
    const at = text.indexOf(oldText);
    if (at < 0) throw new HttpError(422, 'old_text_not_found', `This text is not there: ${quoted(oldText)}.`, 'Copy it exactly from the current source, with its LaTeX and line breaks.');
    if (text.indexOf(oldText, at + 1) >= 0) throw new HttpError(422, 'old_text_ambiguous', `This text stands in more than one place: ${quoted(oldText)}.`, 'Add the text around it, so that only one place matches.');
    text = text.slice(0, at) + newText + text.slice(at + oldText.length);
  }
  return text;
}

/** The findings an edit says it fixes. Each must be open, be about the edited text and not be in the hands of a job. */
function findingsFixed(ctx: AppContext, projectId: string, ids: string[], about: { nodeId: string } | { questionId: string }): NonNullable<NewChanges['issues']> {
  const held = issuesBeingFixed(ctx, projectId);
  return [...new Set(ids)].map((id) => {
    const i = getIssue(ctx, id);
    const here = 'questionId' in about ? i.questionId === about.questionId : i.nodeId === about.nodeId && !i.questionId;
    if (i.projectId !== projectId || !here) throw new HttpError(422, 'finding_elsewhere', `Finding ${id} is not about the text you edit.`, 'Leave it out of findingIds.');
    if (i.status !== 'open') throw new HttpError(409, 'finding_answered', `Finding ${id} is not open any more.`, 'Leave it out of findingIds.');
    if (held.has(id)) throw new HttpError(409, 'being_fixed', `A job is already fixing finding ${id}.`, 'Wait for the job with read_job.');
    return { id, quote: i.quote };
  });
}

/** Runs an edit in a transaction and names the changes it recorded, so the agent can undo them without looking them up. */
function recorded<T>(ctx: AppContext, edit: () => T): T & { changeIds: string[] } {
  return ctx.db.tx(() => {
    const last = ctx.db.get<{ n: number }>('SELECT COALESCE(MAX(rowid), 0) AS n FROM ai_changes')!.n;
    return { ...edit(), changeIds: ctx.db.all<{ id: string }>('SELECT id FROM ai_changes WHERE rowid > ? ORDER BY rowid', last).map((c) => c.id) };
  });
}

export function editSection(ctx: AppContext, p: { projectId: string; nodeId: string; revId: string; edits: TextEdit[]; model: string; findingIds?: string[]; allowRemoval?: boolean }): { revId: string; changeIds: string[]; adjusted: boolean } {
  const { projectId, nodeId, model } = p;
  const node = findNode(requireOutline(ctx, projectId), nodeId);
  if (!node) throw new HttpError(404, 'not_found', 'This section is not in the outline.', 'read_contents lists the sections.');
  const done = recorded(ctx, () => {
    const head = currentHead(ctx, projectId, nodeId);
    if (!head) throw new HttpError(409, 'no_text', 'This section has no text yet.', 'The author starts its writing in the builder.');
    if (head.id !== p.revId) throw conflict('This section changed since you read it.', 'Read it again, then make the edit on the new text.', nodeId);
    if (sectionBusy(ctx, projectId, nodeId)) throw conflict('A job of the builder is writing this section now.', 'Try again when it has finished.', nodeId);
    const text = applyEdits(head.markdown, p.edits);
    // Compared as the record of changes does: an edit it cannot see would close findings with nothing to undo.
    if (sameKeys(blockKeys(head.markdown), blockKeys(text))) throw new HttpError(422, 'no_change', 'These edits change nothing.');
    const lost = p.allowRemoval ? null : lostStructure(head.markdown, text);
    if (lost) throw new HttpError(422, 'structure_lost', `The edit was not made: ${lost}.`, 'Keep it, or send allowRemoval when the removal is what the author asked for.');
    const issues = findingsFixed(ctx, projectId, p.findingIds ?? [], { nodeId });
    // The layout is left as the agent wrote it: most of the section is not its text. The lint says what is wrong with it.
    const r = commitAiRevision(ctx, { projectId, nodeId, kind: node.kind, markdown: text, baseRevId: head.id, model, citations: carryCitations(head.markdown, text, head.citations), changes: { reason: 'agent', issues }, format: false });
    setIssuesStatus(ctx, projectId, issues.map((i) => i.id), 'fixed', `Fixed by ${model}, an agent.`);
    return { revId: r.revId, adjusted: r.markdown !== text };
  });
  relint(ctx, projectId, nodeId);
  return done;
}

export function editQuestion(ctx: AppContext, p: { projectId: string; questionId: string; rev: number; edits: (TextEdit & { part: QuestionPart })[]; model: string; findingIds?: string[] }): { rev: number; changeIds: string[]; problems: { part: QuestionPart; severity: string; message: string; quote?: string }[] } {
  const { projectId, questionId, model } = p;
  const q = recorded(ctx, () => {
    const cur = getQuestion(ctx, questionId);
    if (cur.projectId !== projectId) throw new HttpError(404, 'not_found', 'This question is not in this book.');
    if (questionBusy(ctx, projectId, questionId)) throw conflict('A job of the builder is working on this question now.', 'Try again when it has finished.', questionId);
    const patch: Partial<Record<QuestionPart, string>> = {};
    for (const { part, ...edit } of p.edits) patch[part] = applyEdits(patch[part] ?? cur[part], [edit]);
    if ((Object.keys(patch) as QuestionPart[]).every((part) => patch[part] === cur[part])) throw new HttpError(422, 'no_change', 'These edits change nothing.');
    if (patch.statement !== undefined && !patch.statement.trim()) throw new HttpError(422, 'statement_empty', 'A question needs a statement.');
    const issues = findingsFixed(ctx, projectId, p.findingIds ?? [], { questionId });
    const next = updateQuestion(ctx, questionId, p.rev, patch, { origin: 'revised', model, changes: { reason: 'agent', issues } });
    setIssuesStatus(ctx, projectId, issues.map((i) => i.id), 'fixed', `Fixed by ${model}, an agent.`);
    return next;
  });
  const { language } = getProject(ctx, projectId);
  const problems = (['statement', 'hint', 'solution'] as const).flatMap((part) => lintQuestionText(q[part], { file: part, language, skipRules: ['formula-ref-unknown'] })
    .map((f) => ({ part, severity: f.severity, message: f.message, ...(f.quote ? { quote: f.quote } : {}) })));
  return { rev: q.rev, changeIds: q.changeIds, problems };
}
