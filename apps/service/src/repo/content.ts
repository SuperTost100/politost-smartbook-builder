import { splitBlocks } from '@smartbuilder/content/blocks';
import type { ContentNodeKind, ContentOrigin, ContentRevision, EvidenceNote, EvidencePacket } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { conflict, notFound } from './errors.ts';
import { type NewChanges, trackSection } from './changeTracking.ts';
import { resolveProposalIssues } from './issues.ts';
import { alignEqualBlocks } from './passages.ts';
import type { Rec } from './util.ts';

export function mapRevision(r: Rec): ContentRevision {
  return {
    id: r.id, projectId: r.project_id, nodeId: r.node_id, kind: r.kind, markdown: r.markdown, origin: r.origin, model: r.model ?? null,
    parentRevId: r.parent_rev_id ?? null, restoredFromId: r.restored_from ?? null, status: r.status, citations: json(r.citations, {}), createdAt: r.created_at,
    ...(r.wait_reason ? { waitReason: r.wait_reason } : {}),
  };
}

const STALE = 'This text changed since you opened it.';

/** The current text of a node: the newest revision with status 'current'. */
export function currentHead(ctx: AppContext, projectId: string, nodeId: string): ContentRevision | null {
  const r = ctx.db.get<Rec>(`SELECT * FROM content_revisions WHERE project_id = ? AND node_id = ? AND status = 'current' ORDER BY rowid DESC LIMIT 1`, projectId, nodeId);
  return r ? mapRevision(r) : null;
}

/** The newest proposal waiting for a decision. */
export function pendingProposal(ctx: AppContext, projectId: string, nodeId: string): ContentRevision | null {
  const r = ctx.db.get<Rec>(`SELECT * FROM content_revisions WHERE project_id = ? AND node_id = ? AND status = 'proposal' ORDER BY rowid DESC LIMIT 1`, projectId, nodeId);
  return r ? mapRevision(r) : null;
}

export function getRevision(ctx: AppContext, projectId: string, revId: string): ContentRevision {
  const r = ctx.db.get<Rec>('SELECT * FROM content_revisions WHERE id = ? AND project_id = ?', revId, projectId);
  if (!r) throw notFound('This version');
  return mapRevision(r);
}

export function listRevisions(ctx: AppContext, projectId: string, nodeId: string): ContentRevision[] {
  return ctx.db.all<Rec>('SELECT * FROM content_revisions WHERE project_id = ? AND node_id = ? ORDER BY rowid DESC', projectId, nodeId).map(mapRevision);
}

/** Current heads for every node of a project (one query for the manuscript view). */
export function currentHeads(ctx: AppContext, projectId: string): Map<string, ContentRevision> {
  const out = new Map<string, ContentRevision>();
  for (const r of ctx.db.all<Rec>(`SELECT * FROM content_revisions WHERE project_id = ? AND status = 'current' ORDER BY rowid`, projectId)) out.set(r.node_id, mapRevision(r));
  return out;
}

export function pendingProposals(ctx: AppContext, projectId: string): Map<string, ContentRevision> {
  const out = new Map<string, ContentRevision>();
  for (const r of ctx.db.all<Rec>(`SELECT * FROM content_revisions WHERE project_id = ? AND status = 'proposal' ORDER BY rowid`, projectId)) out.set(r.node_id, mapRevision(r));
  return out;
}

function insertRevision(ctx: AppContext, v: {
  projectId: string; nodeId: string; kind: ContentNodeKind; markdown: string; origin: ContentOrigin; model: string | null;
  parentRevId: string | null; status: ContentRevision['status']; citations: Record<string, string[]>; taskId?: string | null; restoredFromId?: string | null; waitReason?: string | null;
}): ContentRevision {
  const id = newId();
  ctx.db.insert('content_revisions', {
    id, project_id: v.projectId, node_id: v.nodeId, kind: v.kind, markdown: v.markdown, origin: v.origin, model: v.model,
    parent_rev_id: v.parentRevId, status: v.status, citations: v.citations, task_id: v.taskId ?? null, restored_from: v.restoredFromId ?? null, wait_reason: v.waitReason ?? null, created_at: now(),
  });
  return getRevision(ctx, v.projectId, id);
}

/**
 * Every new current text goes through here (and acceptProposal), so the passages the AI changed are followed to it. `changes`
 * records what the AI changed in it; false for Undo, which moves the marks itself.
 */
function makeCurrent(ctx: AppContext, projectId: string, nodeId: string, head: ContentRevision | null, fresh: Parameters<typeof insertRevision>[1], changes?: NewChanges | false) {
  if (head) ctx.db.update('content_revisions', head.id, { status: 'superseded' });
  const rev = insertRevision(ctx, { ...fresh, projectId, nodeId, parentRevId: head?.id ?? null, status: 'current' });
  if (head && changes !== false) trackSection(ctx, { projectId, nodeId, from: head, to: rev, by: changes ? 'ai' : rev.origin === 'human' ? 'author' : 'builder', record: changes, taskId: fresh.taskId });
  return rev;
}

/** Saves a human edit. 409 when baseRevId is not the current head. The previous head becomes 'superseded'. */
export function saveHuman(ctx: AppContext, projectId: string, nodeId: string, markdown: string, baseRevId: string | null, kind: ContentNodeKind = 'section'): ContentRevision {
  return ctx.db.tx(() => {
    const head = currentHead(ctx, projectId, nodeId);
    if ((head?.id ?? null) !== baseRevId) throw conflict(STALE, 'Compare your text with the latest version, then keep yours or discard it.', nodeId);
    const citations = head ? carryCitations(head.markdown, markdown, head.citations) : {};
    return makeCurrent(ctx, projectId, nodeId, head, { projectId, nodeId, kind, markdown, origin: 'human', model: null, parentRevId: head?.id ?? null, status: 'current', citations });
  });
}

/**
 * Replaces the current text with a rewrite of it (`fix`): a new current revision with the old head as parent and the block
 * citations carried over. Null when there is no text or nothing changes. The head is read inside the transaction, so a save
 * that lands meanwhile is never overwritten. With `expectedHeadId` (the head the caller read: null when there was no text)
 * a different head is refused with 409. The default origin is 'repair' (a mechanical fix, no model). `citations` replaces the
 * carrying of block citations, for a caller that knows which old blocks each new block holds. `changes`: see makeCurrent.
 */
export function rewriteHead(
  ctx: AppContext, projectId: string, nodeId: string, fix: (markdown: string) => string,
  o: { origin?: ContentOrigin; model?: string | null; expectedHeadId?: string | null; taskId?: string | null; citations?: (head: ContentRevision, markdown: string) => Record<string, string[]>; changes?: NewChanges | false } = {},
): ContentRevision | null {
  return ctx.db.tx(() => {
    const head = currentHead(ctx, projectId, nodeId);
    if (o.expectedHeadId !== undefined && (head?.id ?? null) !== o.expectedHeadId) throw conflict(STALE, undefined, nodeId);
    if (!head) return null;
    const markdown = fix(head.markdown);
    if (markdown === head.markdown) return null;
    return makeCurrent(ctx, projectId, nodeId, head, {
      projectId, nodeId, kind: head.kind, markdown, origin: o.origin ?? 'repair', model: o.model ?? null, parentRevId: head.id, status: 'current', citations: o.citations ? o.citations(head, markdown) : carryCitations(head.markdown, markdown, head.citations), taskId: o.taskId,
    }, o.changes);
  });
}

/** A mechanical rewrite of the current text (no model): `rewriteHead` with origin 'repair'. */
export function repairHead(ctx: AppContext, projectId: string, nodeId: string, fix: (markdown: string) => string): ContentRevision | null {
  return rewriteHead(ctx, projectId, nodeId, fix);
}

/**
 * Moves block citations from an old text to an edited one. Unchanged blocks keep theirs (matched by an ordered alignment of
 * the block texts, not by "first equal text anywhere"); the edited blocks between two matched ones are paired in order, so
 * editing, inserting or deleting a block does not shift the evidence of the others.
 */
export function carryCitations(oldMd: string, newMd: string, old: Record<string, string[]>): Record<string, string[]> {
  const a = splitBlocks(oldMd).map((b) => b.text.trim());
  const b = splitBlocks(newMd).map((x) => x.text.trim());
  const out: Record<string, string[]> = {};
  const take = (i: number, j: number) => {
    if (old[String(i)]?.length) out[String(j)] = old[String(i)];
  };
  const pairs = alignEqualBlocks(a, b);
  for (const [i, j] of pairs) take(i, j);
  // Edited blocks: inside each gap between matched blocks, the k-th old block becomes the k-th new one.
  const anchors: [number, number][] = [[-1, -1], ...pairs, [a.length, b.length]];
  for (let k = 0; k + 1 < anchors.length; k++) {
    const [i0, j0] = anchors[k];
    const [i1, j1] = anchors[k + 1];
    for (let d = 1; i0 + d < i1 && j0 + d < j1; d++) take(i0 + d, j0 + d);
  }
  return out;
}

/**
 * Stores model output. It becomes the current text only when baseRevId (the head the model started from) is still
 * the head and `forceProposal` is not set; otherwise it waits as a proposal for the author and older pending proposals
 * of the node become 'superseded' (their issues reopen). Applied text leaves pending proposals alone. A proposal's parent is the revision the model started from (baseRevId), not the
 * head it arrived after. `taskId` records the producing task so a retried task finds its own result. `changes` marks the passages of
 * applied text as changed by the AI; without it (a first draft, a figure added) nothing is marked. A proposal keeps why it
 * waits: that the text changed meanwhile, `waitReason`, or both.
 */
export function insertProposal(
  ctx: AppContext, projectId: string, nodeId: string, markdown: string, baseRevId: string | null,
  origin: Exclude<ContentOrigin, 'human'>, model: string | null, citations: Record<string, string[]> = {},
  opts: { kind?: ContentNodeKind; forceProposal?: boolean; taskId?: string; changes?: NewChanges; waitReason?: string } = {},
): { revision: ContentRevision; applied: boolean } {
  return ctx.db.tx(() => {
    const head = currentHead(ctx, projectId, nodeId);
    const kind = opts.kind ?? 'section';
    const fresh = { projectId, nodeId, kind, markdown, origin, model, parentRevId: baseRevId, status: 'current' as const, citations, taskId: opts.taskId ?? null };
    // Applied text leaves pending proposals alone: the UI warns when a proposal's base is no longer the head.
    if (!opts.forceProposal && (head?.id ?? null) === baseRevId) return { revision: makeCurrent(ctx, projectId, nodeId, head, fresh, opts.changes), applied: true };
    // Issues waiting on a proposal that is replaced go back to open, so none is stranded on a proposal nobody can accept.
    for (const old of ctx.db.all<Rec>(`SELECT id FROM content_revisions WHERE project_id = ? AND node_id = ? AND status = 'proposal'`, projectId, nodeId)) {
      resolveProposalIssues(ctx, projectId, old.id, { status: 'open', resolution: '' });
    }
    ctx.db.run(`UPDATE content_revisions SET status = 'superseded' WHERE project_id = ? AND node_id = ? AND status = 'proposal'`, projectId, nodeId);
    const moved = (head?.id ?? null) !== baseRevId ? (head?.origin === 'human' ? 'You edited this section while the AI was writing.' : 'This section changed while the AI was writing.') : null;
    return { revision: insertRevision(ctx, { ...fresh, status: 'proposal', waitReason: [moved, opts.waitReason].filter(Boolean).join(' ') || null }), applied: false };
  });
}

function requireProposal(ctx: AppContext, projectId: string, nodeId: string, revId: string): ContentRevision {
  const rev = getRevision(ctx, projectId, revId);
  if (rev.nodeId !== nodeId) throw notFound('This proposal');
  if (rev.status !== 'proposal') throw conflict('This proposal was already handled.', 'Reload to see the current text.', nodeId);
  return rev;
}

const PROPOSAL_STALE = 'The section changed after you opened this proposal.';

/**
 * Makes the proposal the current text. The previous head becomes 'superseded'. With `expectedHeadRevId` (the head the author
 * compared the proposal with; null when the section had no text) acceptance is refused with 409 when the head is another one,
 * so newer work is never replaced without being seen. `undefined` skips the check (internal callers).
 */
export function acceptProposal(ctx: AppContext, projectId: string, nodeId: string, revId: string, expectedHeadRevId?: string | null): ContentRevision {
  return ctx.db.tx(() => {
    const rev = requireProposal(ctx, projectId, nodeId, revId);
    const head = currentHead(ctx, projectId, nodeId);
    if (expectedHeadRevId !== undefined && (head?.id ?? null) !== expectedHeadRevId) throw conflict(PROPOSAL_STALE, 'Reload to compare the proposal with the latest text.', nodeId);
    if (head) ctx.db.update('content_revisions', head.id, { status: 'superseded' });
    // The parent stays the revision the model started from.
    ctx.db.update('content_revisions', rev.id, { status: 'current', applied_at: now() });
    // Issues this proposal answered are now fixed.
    const answered = resolveProposalIssues(ctx, projectId, rev.id, { status: 'fixed', resolution: `Fixed by accepting proposal ${rev.id}` });
    // The author compared both texts before accepting, so no passage is marked for a second look. The changes are still
    // recorded, as kept, so that a finding this answered can show its text before and after.
    if (head) trackSection(ctx, { projectId, nodeId, from: head, to: rev, by: 'author', record: acceptedChanges(ctx, rev.id, answered) });
    return getRevision(ctx, projectId, rev.id);
  });
}

/** What an accepted proposal of the text fixer or of a rewrite changed. Undefined for other proposals (outside material, figures, a late draft). */
function acceptedChanges(ctx: AppContext, revId: string, issueIds: string[]): NewChanges | undefined {
  const t = ctx.db.get<Rec>(`SELECT t.run_id, t.input FROM content_revisions r JOIN tasks t ON t.id = r.task_id WHERE r.id = ? AND t.kind = 'section.revise'`, revId);
  if (!t) return undefined;
  const quotes = issueIds.length ? ctx.db.all<{ id: string; quote: string }>(`SELECT id, quote FROM review_issues WHERE id IN (${issueIds.map(() => '?').join(',')})`, ...issueIds) : [];
  return { reason: json<{ issueIds?: string[] }>(t.input, {}).issueIds?.length ? 'fix' : 'rewrite', runId: t.run_id, issues: quotes, state: 'kept' };
}

export function rejectProposal(ctx: AppContext, projectId: string, nodeId: string, revId: string): ContentRevision {
  return ctx.db.tx(() => {
    const rev = requireProposal(ctx, projectId, nodeId, revId);
    ctx.db.update('content_revisions', rev.id, { status: 'rejected' });
    resolveProposalIssues(ctx, projectId, rev.id, { status: 'open', resolution: '' });
    return getRevision(ctx, projectId, rev.id);
  });
}

/** Creates a new human revision with the text of an older one. 409 when `expectedHeadId` is given and is not the current head. */
export function restoreRevision(ctx: AppContext, projectId: string, nodeId: string, revId: string, expectedHeadId?: string): ContentRevision {
  return ctx.db.tx(() => {
    const old = getRevision(ctx, projectId, revId);
    if (old.nodeId !== nodeId) throw notFound('This version');
    const head = currentHead(ctx, projectId, nodeId);
    if (expectedHeadId !== undefined && head?.id !== expectedHeadId) throw conflict('This section changed meanwhile, so nothing was restored.', 'Choose the version to restore in its History.', nodeId);
    return makeCurrent(ctx, projectId, nodeId, head, { projectId, nodeId, kind: old.kind, markdown: old.markdown, origin: 'human', model: null, parentRevId: null, status: 'current', citations: old.citations, restoredFromId: old.id });
  });
}

// ---------- evidence ----------

export function mapPacket(r: Rec): EvidencePacket {
  return {
    id: r.id, projectId: r.project_id, nodeId: r.node_id, provider: r.provider, query: r.query, answer: r.answer,
    notes: json<EvidenceNote[]>(r.notes, []), createdAt: r.created_at,
  };
}

export function latestEvidence(ctx: AppContext, projectId: string, nodeId: string): EvidencePacket | null {
  const r = ctx.db.get<Rec>('SELECT * FROM evidence_packets WHERE project_id = ? AND node_id = ? ORDER BY rowid DESC LIMIT 1', projectId, nodeId);
  return r ? mapPacket(r) : null;
}

export function latestEvidenceByNode(ctx: AppContext, projectId: string): Map<string, EvidencePacket> {
  const out = new Map<string, EvidencePacket>();
  for (const r of ctx.db.all<Rec>('SELECT * FROM evidence_packets WHERE project_id = ? ORDER BY rowid', projectId)) out.set(r.node_id, mapPacket(r));
  return out;
}

export function insertEvidence(ctx: AppContext, p: Omit<EvidencePacket, 'id' | 'createdAt'>): EvidencePacket {
  const id = newId();
  ctx.db.insert('evidence_packets', { id, project_id: p.projectId, node_id: p.nodeId, provider: p.provider, query: p.query, answer: p.answer, notes: p.notes, created_at: now() });
  return mapPacket(ctx.db.get<Rec>('SELECT * FROM evidence_packets WHERE id = ?', id)!);
}

