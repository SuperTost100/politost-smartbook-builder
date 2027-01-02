// Follows every passage the AI changed (ai_changes) through the later changes of its section or question, inside the
// transaction that writes the text. A change that is still "new" holds the blocks [start, end) of the current text:
//   - no `covers`: the passage is there as the AI left it, and can be undone;
//   - `covers`: later changes rewrote part of it. They come off first. The span then holds their text too;
//   - lost (`start` null): after a later edit it is not certain any more which text is the AI's. It can be kept, not undone,
//     and it counts as kept once its text stands nowhere in the section.
// Two spans that share a block are always linked by a cover, so undoing one change never moves a border inside another.
// What the author edits or restores is theirs, so the mark goes: `kept`, or `undone` when the old text is back.
import type { AiChange } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { json, newId, now } from '../db/db.ts';
import { blockKeys, diffRuns, placesOf, replaceBlocks, sameKeys, sourceOf, type Run } from './passages.ts';
import { issuesChanged, UNDONE_BY_AUTHOR } from './issues.ts';
import type { Rec } from './util.ts';

type Citations = Record<string, string[]>;
/** A later change over this one. `head`: how many blocks of its old text stand before this passage, `tail`: how many after it. */
interface Cover { id: string; head: number; tail: number }

/** One row of ai_changes, as the tracking and Undo read it. */
export interface ChangeRow {
  /** Grows with every recorded change: the newest is the highest. */
  seq: number; id: string; projectId: string; nodeId: string | null; questionId: string | null; revId: string | null; taskId: string | null;
  issueIds: string[]; field: AiChange['field']; before: string; after: string; citations: Citations;
  start: number | null; end: number; covers: Cover[];
  /** The order in the section. It tells apart two removed passages at the same place. */
  ord: number;
}

/** What to record for AI text that is applied, and the findings it answers. */
export interface NewChanges {
  reason: AiChange['reason'];
  runId?: string | null;
  /**
   * `blocks`: the old blocks changed for this finding. `after`: for passages only added for it, how many old blocks stand before
   * each. Without either, the passage that holds its quote gets the finding, and failing that every passage.
   */
  issues?: { id: string; quote?: string; blocks?: number[]; after?: number[] }[];
  /** `kept` when the author approved the text before it was applied. */
  state?: 'new' | 'kept';
}

export const rowOf = (r: Rec): ChangeRow => ({
  seq: Number(r.seq), id: r.id, projectId: r.project_id, nodeId: r.node_id ?? null, questionId: r.question_id ?? null, revId: r.rev_id ?? null, taskId: r.task_id ?? null,
  issueIds: json(r.issue_ids, []), field: r.field ?? null, before: r.before, after: r.after, citations: json(r.citations, {}),
  start: r.block ?? null, end: Number(r.block_end), covers: json<Cover[]>(r.covered_by, []), ord: Number(r.ord),
});

const liveOf = (ctx: AppContext, where: string, ...params: string[]): ChangeRow[] =>
  ctx.db.all<Rec>(`SELECT rowid AS seq, * FROM ai_changes WHERE ${where} AND state = 'new' ORDER BY ord, rowid`, ...params).map(rowOf);

export const liveInNode = (ctx: AppContext, projectId: string, nodeId: string) => liveOf(ctx, 'project_id = ? AND node_id = ? AND question_id IS NULL', projectId, nodeId);
const liveInQuestion = (ctx: AppContext, questionId: string) => liveOf(ctx, 'question_id = ?', questionId);

export const inPlace = (r: ChangeRow) => r.start !== null && !r.covers.length;

const savePlaces = (ctx: AppContext, rows: ChangeRow[]) => rows.forEach((r) =>
  ctx.db.run('UPDATE ai_changes SET block = ?, block_end = ?, covered_by = ?, ord = ? WHERE id = ?', r.start, r.end, r.covers.length ? JSON.stringify(r.covers) : null, r.ord, r.id));

/** Opens the findings again that an undone change had closed. One the author accepted or dismissed since stays as they left it. */
export function reopenFindings(ctx: AppContext, projectId: string, issueIds: string[], why: string): string[] {
  const ids = issueIds.length ? ctx.db.all<{ id: string }>(`SELECT id FROM review_issues WHERE project_id = ? AND status = 'fixed' AND id IN (${issueIds.map(() => '?').join(',')})`, projectId, ...issueIds).map((r) => r.id) : [];
  if (ids.length) ctx.db.run(`UPDATE review_issues SET status = 'open', resolution = ? WHERE id IN (${ids.map(() => '?').join(',')})`, why, ...ids);
  issuesChanged(ctx, projectId, ids);
  return ids;
}

export { UNDONE_BY_AUTHOR };

const decide = (ctx: AppContext, row: ChangeRow, to: 'kept' | 'undone') =>
  ctx.db.run('UPDATE ai_changes SET state = ?, block = NULL, covered_by = NULL, decided_at = ? WHERE id = ?', to, now(), row.id);

/** Takes a row and every row under it out of `live`, the deepest last. */
function takeWithCovered(live: ChangeRow[], row: ChangeRow): ChangeRow[] {
  const at = live.indexOf(row);
  if (at < 0) return [];
  live.splice(at, 1);
  return [row, ...live.filter((o) => o.covers.some((c) => c.id === row.id)).flatMap((o) => takeWithCovered(live, o))];
}

/** Keeps a change, and the older ones under it: the text that replaced theirs is approved. */
const keepRow = (ctx: AppContext, live: ChangeRow[], row: ChangeRow) => takeWithCovered(live, row).forEach((r) => decide(ctx, r, 'kept'));

/** A change whose place is not certain cannot come off, so neither can the ones under it. */
function lose(live: ChangeRow[], row: ChangeRow): void {
  row.start = null;
  row.covers = [];
  for (const o of live) if (o.covers.some((c) => c.id === row.id)) lose(live, o);
}

/** Takes `row`, which is in place, out of `live` and moves the others: its blocks became the `size` blocks of its old text. */
function takeOff(live: ChangeRow[], row: ChangeRow, size: number): void {
  const start = row.start!;
  const moved = size - (row.end - start);
  live.splice(live.indexOf(row), 1);
  const under = new Set<ChangeRow>();
  for (const o of live) {
    if (o.start === null) continue;
    const cover = o.covers.find((c) => c.id === row.id);
    if (cover) {
      o.end = cover.tail ? start + size - cover.tail : o.end + moved;
      if (cover.head) o.start = start + cover.head;
      o.covers = o.covers.filter((c) => c !== cover);
      under.add(o);
    } else if (o.start >= row.end && (o.end > o.start || row.end > start || o.ord > row.ord)) {
      o.start += moved;
      o.end += moved;
    }
  }
  // The ones that were under it take its place in the order.
  const rank = (o: ChangeRow) => (under.has(o) ? 1 : o.ord < row.ord ? 0 : 2);
  live.sort((x, y) => rank(x) - rank(y) || (under.has(x) ? (x.start ?? 0) - (y.start ?? 0) : 0) || x.ord - y.ord).forEach((o, i) => { o.ord = i; });
}

/** Marks a change as undone. The caller has put `row.before` back at its place. */
export function undoRow(ctx: AppContext, id: string): void {
  const row = rowOf(ctx.db.get<Rec>('SELECT rowid AS seq, * FROM ai_changes WHERE id = ?', id)!);
  const live = liveBeside(ctx, row);
  takeOff(live, live.find((r) => r.id === id)!, row.questionId ? 1 : blockKeys(row.before).length);
  decide(ctx, row, 'undone');
  savePlaces(ctx, live);
}

export const keepChange = (ctx: AppContext, id: string) => {
  const live = liveBeside(ctx, rowOf(ctx.db.get<Rec>('SELECT rowid AS seq, * FROM ai_changes WHERE id = ?', id)!));
  // It can be gone from the list already: the same request kept a change over it.
  const row = live.find((r) => r.id === id);
  if (row) keepRow(ctx, live, row);
};

/** The live changes of the same text: the section, or the one field of the question. */
const liveBeside = (ctx: AppContext, row: ChangeRow) =>
  (row.questionId ? liveInQuestion(ctx, row.questionId).filter((r) => r.field === row.field) : liveInNode(ctx, row.projectId, row.nodeId!));

const keepOf = (all: Citations, from: number, to: number, shift: number): Citations =>
  Object.fromEntries(Object.entries(all).filter(([k]) => Number(k) >= from && Number(k) < to).map(([k, v]) => [String(Number(k) + shift), v]));

interface Version { id: string; markdown: string; citations: Citations; model: string | null }

/** Whether a change of the old blocks [r.a0, r.a1) changes what stands in the span. */
function touches(row: { start: number | null; end: number }, r: Run): boolean {
  const { start, end } = row as { start: number; end: number };
  if (end > start) return r.a0 === r.a1 ? r.a0 > start && r.a0 < end : r.a0 < end && r.a1 > start;
  // A removed passage has no blocks, only a place. More text next to it than before may be that passage written again.
  return (r.a0 < start && start < r.a1) || (r.a0 <= start && start <= r.a1 && r.b1 - r.b0 > r.a1 - r.a0);
}

const growth = (runs: Run[]) => runs.reduce((n, r) => n + (r.b1 - r.b0) - (r.a1 - r.a0), 0);

/**
 * Follows the changes of a section from its old text to its new one, and records `record`. `by` says who wrote the new text:
 * the author (an edit, a restored version, an accepted rewrite), the builder (layout repairs, a figure drawn again), or an AI
 * change that is recorded.
 */
export function trackSection(ctx: AppContext, p: { projectId: string; nodeId: string; from: Version; to: Version; by: 'author' | 'builder' | 'ai'; record?: NewChanges; taskId?: string | null }): void {
  const live = liveInNode(ctx, p.projectId, p.nodeId);
  if (!live.length && !p.record) return;
  let { markdown, citations } = p.from;
  let a = blockKeys(markdown);
  const b = blockKeys(p.to.markdown);
  let runs = diffRuns(a, b);
  if (!runs.length) return;
  const created = p.record ? insertPassages(ctx, p, runs, p.record).filter(() => p.record!.state !== 'kept') : [];

  // An edit that brings an old text back is an undo of that change, and may bring back an older one under it.
  if (p.by !== 'ai') for (;;) {
    const back = live.filter(inPlace).sort((x, y) => y.seq - x.seq).find((r) => isBack(r, a, b, runs, p.by === 'author') && replaceBlocks(markdown, r.start!, r.end, r.before) !== null);
    if (!back) break;
    const old = blockKeys(back.before);
    citations = { ...keepOf(citations, 0, back.start!, 0), ...keepOf(back.citations, 0, old.length, back.start!), ...keepOf(citations, back.end, a.length, old.length - (back.end - back.start!)) };
    markdown = replaceBlocks(markdown, back.start!, back.end, back.before)!;
    a = blockKeys(markdown);
    takeOff(live, back, old.length);
    decide(ctx, back, 'undone');
    reopenFindings(ctx, p.projectId, back.issueIds, UNDONE_BY_AUTHOR);
    runs = diffRuns(a, b);
  }

  /** What lies over the older changes from now on: the recorded changes, or the ones the builder's repair made larger. */
  const over: { id: string; run: Run; runs: Run[] }[] = created.map((c) => ({ id: c.row.id, run: c.run, runs: [c.run] }));
  const hits = (o: ChangeRow) => runs.filter((r) => touches(o, r));
  if (p.by === 'author') {
    for (const o of [...live]) if (o.start !== null && live.includes(o) && hits(o).length) keepRow(ctx, live, o);
  } else if (p.by === 'builder') {
    // The builder repaired the layout: the text is still the AI's and the author has not seen it, so the mark stays on it.
    for (const row of live.filter(inPlace).sort((x, y) => y.seq - x.seq)) {
      if (hits(row).length && !over.some((m) => touches(row, m.run) || m.runs.some((r) => touches(row, r)))) over.push(enlarge(row));
    }
  }

  /** The change with every repaired block that touches it, or touches another change it now shares blocks with. */
  function enlarge(row: ChangeRow): (typeof over)[number] {
    let from = row.start!;
    let to = row.end;
    const taken = new Set<Run>();
    for (let grew = true; grew;) {
      grew = false;
      for (const o of live) {
        if (o.start === null || !(o === row || touches(o, { a0: from, a1: to, b0: 0, b1: 0 }) || [...taken].some((r) => touches(o, r)))) continue;
        for (const r of hits(o)) if (!taken.has(r)) { taken.add(r); from = Math.min(from, r.a0); to = Math.max(to, r.a1); grew = true; }
      }
      for (const r of runs) if (!taken.has(r) && touches({ start: from, end: to }, r)) { taken.add(r); grew = true; }
    }
    const b0 = from + growth(runs.filter((r) => r.a1 <= from && !taken.has(r)));
    return { id: row.id, run: { a0: from, a1: to, b0, b1: b0 + (to - from) + growth([...taken]) }, runs: [...taken] };
  }

  /** The same text can stand in a section twice. The place is certain when each copy of it was followed to a copy. */
  const certain = (start: number, end: number) => {
    const part = a.slice(start, end);
    const old = placesOf(a, part);
    const next = placesOf(b, part);
    if (old.length === 1 && next.length === 1) return true;
    return old.length === next.length && old.every((x, i) => !runs.some((r) => touches({ start: x, end: x + part.length }, r)) && x + growth(runs.filter((r) => r.a1 <= x)) === next[i]);
  };
  const sure = (start: number, end: number) => !runs.some((r) => touches({ start, end }, r)) && certain(start, end);
  /** A removed passage is where its neighbours are: one that is certain is enough. */
  const placeCertain = (o: { start: number; end: number }) => (o.end > o.start ? certain(o.start, o.end)
    : o.start === 0 || o.start === a.length || sure(o.start - 1, o.start) || sure(o.start, o.start + 1));

  /** Where each change stood in the old text, to keep the order of removed passages that end up in one place. */
  const stood = new Map([...live.map((o) => [o.id, o.start ?? 0] as const), ...over.map((m) => [m.id, m.run.a0] as const)]);
  const unsure: ChangeRow[] = [];
  const enlarged = new Map<ChangeRow, (typeof over)[number]>();
  const moves = live.filter((o) => o.start !== null).map((o) => {
    const own = over.find((m) => m.id === o.id);
    if (own) { enlarged.set(o, own); return () => { o.start = own.run.b0; o.end = own.run.b1; }; }
    const start = o.start!;
    const { end } = o;
    const above = over.filter((m) => touches(o, m.run) || m.runs.some((r) => touches(o, r))).sort((x, y) => x.run.a0 - y.run.a0);
    // A repair changed the part of a covered passage that no change in place holds.
    if (hits(o).some((r) => !above.some((m) => m.runs.includes(r))) || (!above.length && !placeCertain({ start, end }))) unsure.push(o);
    const first = above[0]?.run;
    const last = above.at(-1)?.run;
    const to = {
      start: first && first.a0 <= start ? first.b0 : start + growth(runs.filter((r) => r.a1 <= start)),
      end: last && last.a1 >= end ? last.b1 : end + growth(runs.filter((r) => r.a1 <= end && (r.a0 < end || end === start))),
      covers: [...o.covers.map((c) => {
        const m = over.find((x) => x.id === c.id);
        if (!m) return c;
        const holder = live.find((x) => x.id === c.id)!;
        return { id: c.id, head: Math.max(0, (c.head ? holder.start! + c.head : start) - m.run.a0), tail: Math.max(0, m.run.a1 - (c.tail ? holder.end - c.tail : end)) };
      }), ...above.filter((m) => !o.covers.some((c) => c.id === m.id)).map((m) => {
        // Counted in the old text of the change above. An enlarged one has its own old passage there, before or after this one.
        const holder = live.find((x) => x.id === m.id);
        const more = holder ? blockKeys(holder.before).length - (holder.end - holder.start!) : 0;
        const after = !!holder && (start === end ? start > holder.start! || holder.ord < o.ord : start >= holder.end);
        return { id: m.id, head: Math.max(0, start - m.run.a0 + (after ? more : 0)), tail: Math.max(0, m.run.a1 - end + (after ? 0 : more)) };
      })],
    };
    return () => { Object.assign(o, to); };
  });
  for (const [row, { run }] of enlarged) {
    const [start, old] = [row.start!, blockKeys(row.before).length];
    const before = [sourceOf(markdown, run.a0, start), row.before, sourceOf(markdown, row.end, run.a1)].filter(Boolean).join('\n\n');
    const cited = { ...keepOf(citations, run.a0, start, -run.a0), ...keepOf(row.citations, 0, old, start - run.a0), ...keepOf(citations, row.end, run.a1, old + start - run.a0 - row.end) };
    ctx.db.run('UPDATE ai_changes SET before = ?, after = ?, citations = ? WHERE id = ?', before, sourceOf(p.to.markdown, run.b0, run.b1), JSON.stringify(cited), row.id);
  }
  moves.forEach((move) => move());
  live.push(...created.map((c) => c.row));
  unsure.forEach((o) => lose(live, o));
  // Text of a lost change that stands nowhere any more was edited or replaced since.
  for (const o of [...live]) if (o.start === null && o.after && live.includes(o) && !placesOf(b, blockKeys(o.after)).length) keepRow(ctx, live, o);
  const place = (o: ChangeRow) => [o.start ?? -1, o.end > (o.start ?? 0) ? 1 : 0, stood.get(o.id)!, o.ord];
  live.sort((x, y) => {
    const v = place(y);
    return place(x).map((n, i) => n - v[i]).find((n) => n) ?? 0;
  }).forEach((o, i) => { o.ord = i; });
  savePlaces(ctx, live);
}

/** Whether the edit put the old text of a change back. `loose`: next to other edits too, when nothing of the AI's text is left there. */
function isBack(row: ChangeRow, a: string[], b: string[], runs: Run[], loose: boolean): boolean {
  const hits = runs.filter((r) => touches(row, r));
  if (!hits.length) return false;
  const from = Math.min(row.start!, ...hits.map((r) => r.a0));
  const to = Math.max(row.end, ...hits.map((r) => r.a1));
  const start = from + growth(runs.filter((r) => r.a1 <= from && !hits.includes(r)));
  const now = b.slice(start, start + (to - from) + growth(hits));
  const before = blockKeys(row.before);
  return sameKeys([...a.slice(from, row.start!), ...before, ...a.slice(row.end, to)], now)
    || (loose && before.length > 0 && placesOf(now, before).length === 1 && !blockKeys(row.after).some((k) => now.includes(k) && !before.includes(k)));
}

function insertPassages(ctx: AppContext, p: { projectId: string; nodeId: string; from: Version; to: Version; taskId?: string | null }, runs: Run[], record: NewChanges): { row: ChangeRow; run: Run }[] {
  const old = blockKeys(p.from.markdown);
  const issues = record.issues ?? [];
  // A change that adds a block after block n is a run between n and n + 1.
  const holds = (r: Run, block: number) => (r.a0 === r.a1 ? block === r.a0 || block === r.a0 - 1 : block >= r.a0 && block < r.a1);
  const places = new Map(issues.map((i) => {
    const named = runs.filter((r) => i.blocks?.some((n) => holds(r, n)) || (r.a0 === r.a1 && i.after?.includes(r.a0)));
    const quoted = named.length || !i.quote?.trim() ? [] : runs.filter((r) => old.slice(r.a0, r.a1).some((b) => b.includes(i.quote!.trim())));
    return [i.id, named.length ? named : quoted.length ? quoted : runs] as const;
  }));
  return runs.map((run) => {
    const id = newId();
    ctx.db.insert('ai_changes', {
      id, project_id: p.projectId, node_id: p.nodeId, question_id: null, rev_id: p.to.id, run_id: record.runId ?? null, task_id: p.taskId ?? null, reason: record.reason,
      issue_ids: issues.filter((i) => places.get(i.id)!.includes(run)).map((i) => i.id), model: p.to.model, field: null,
      before: sourceOf(p.from.markdown, run.a0, run.a1), after: sourceOf(p.to.markdown, run.b0, run.b1), block: record.state === 'kept' ? null : run.b0, block_end: run.b1, ord: 1e9,
      citations: keepOf(p.from.citations, run.a0, run.a1, -run.a0), state: record.state ?? 'new', created_at: now(), decided_at: record.state === 'kept' ? now() : null,
    });
    return { row: rowOf(ctx.db.get<Rec>('SELECT rowid AS seq, * FROM ai_changes WHERE id = ?', id)!), run };
  });
}

const FIELDS = ['statement', 'hint', 'solution'] as const;
type Texts = Record<(typeof FIELDS)[number], string>;

/** The same for the text of a question, whose passages are its statement, hint and solution: one block each. */
export function trackQuestion(ctx: AppContext, questionId: string, before: Texts, after: Texts, by: 'author' | 'builder' | 'ai', o: { record?: NewChanges; model?: string | null; taskId?: string | null; at?: string } = {}): void {
  const all = liveInQuestion(ctx, questionId);
  if (!all.length && !o.record) return;
  const q = ctx.db.get<{ project_id: string; chapter_id: string | null }>('SELECT project_id, chapter_id FROM questions WHERE id = ?', questionId)!;
  for (const field of FIELDS.filter((f) => before[f] !== after[f])) {
    const live = all.filter((r) => r.field === field);
    const row = live.find(inPlace);
    if (o.record) {
      const id = newId();
      ctx.db.insert('ai_changes', {
        id, project_id: q.project_id, node_id: q.chapter_id, question_id: questionId, rev_id: null, run_id: o.record.runId ?? null, task_id: o.taskId ?? null, reason: o.record.reason,
        issue_ids: (o.record.issues ?? []).map((i) => i.id), model: o.model ?? null, field, before: before[field], after: after[field], block: 0, block_end: 1, state: 'new', created_at: o.at ?? now(),
      });
      if (row) row.covers = [{ id, head: 0, tail: 0 }];
    } else {
      if (row && after[field] === row.before) {
        takeOff(live, row, 1);
        decide(ctx, row, 'undone');
        reopenFindings(ctx, q.project_id, row.issueIds, UNDONE_BY_AUTHOR);
      } else if (row && by === 'author') keepRow(ctx, live, row);
      else if (row) ctx.db.run('UPDATE ai_changes SET after = ? WHERE id = ?', after[field], row.id);
    }
    savePlaces(ctx, live);
  }
}

/** Takes out the changes of a fix that the check after it undid: the author never has to decide about them. The changes under them are back. */
export function withdrawChanges(ctx: AppContext, questionId: string, taskId: string): void {
  for (const { id, state } of ctx.db.all<{ id: string; state: string }>('SELECT id, state FROM ai_changes WHERE question_id = ? AND task_id = ?', questionId, taskId)) {
    if (state === 'new') undoRow(ctx, id);
    ctx.db.run('DELETE FROM ai_changes WHERE id = ?', id);
  }
}
