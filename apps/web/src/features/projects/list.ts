// The books list in words and in order. Pure, from the summaries.
import type { ProjectSummary } from '@smartbuilder/domain';
import { onDay, plural, timeAgo } from '../../lib/format.ts';
import { bookPath, type BookPath } from '../../lib/stage.ts';

export interface ListedBook { p: ProjectSummary; path: BookPath }
export interface BookGroups { you: ListedBook[]; work: ListedBook[]; nothing: ListedBook[]; archived: ListedBook[]; total: number }

const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const changedAt = (p: ProjectSummary) => p.points?.textChanged?.at ?? p.updatedAt;
/** What stopped comes first, then what runs, because both may need a look now. */
const urgency = (b: ListedBook) => (b.path.waits ? 0 : b.path.job ? 1 : 2);

/** The books whose title or subject contains every word of `find`, in the groups of the page. */
export function groupBooks(projects: ProjectSummary[], find = '', now = new Date()): BookGroups {
  const words = plain(find).split(/\s+/).filter(Boolean);
  const books = projects
    .filter((p) => { const text = plain(`${p.title} ${p.subject}`); return words.every((w) => text.includes(w)); })
    .map((p) => ({ p, path: bookPath(p, now) }))
    .sort((a, b) => urgency(a) - urgency(b) || changedAt(b.p).localeCompare(changedAt(a.p)));
  const live = books.filter((b) => !b.p.archivedAt);
  const of = (need: BookPath['need']) => live.filter((b) => b.path.need === need);
  return { you: of('you'), work: of('work'), nothing: of('nothing'), archived: books.filter((b) => b.p.archivedAt), total: projects.filter((p) => !p.archivedAt).length };
}

const exportedOn = ({ p, path }: ListedBook) => (path.at === null ? p.points?.lastFinalExport ?? p.points?.lastExport?.createdAt ?? null : null);

/** "45 sources, 76 sections, 280 questions, text last changed 2 minutes ago by the fix job". */
export function bookCounts(b: ListedBook, now = new Date()): string {
  const { counts: c, points, outlineRevId, activeRun } = b.p;
  const parts = [plural(c.resources, 'source')];
  if (c.sections && c.drafted >= c.sections) parts.push(plural(c.sections, 'section'));
  else if (c.sections) parts.push(`${plural(c.sections, 'section')} planned`, ...(outlineRevId ? [`${c.drafted} written`] : []));
  if (c.questions) parts.push(plural(c.questions, 'question'));
  const exported = exportedOn(b);
  const text = points?.textChanged;
  if (exported) parts.push(`exported ${onDay(exported, now)}`);
  else if (text) {
    const by = text.by === 'author' ? 'you' : text.by === 'builder' ? 'Smart Builder' : text.runId && text.runId === activeRun?.id && activeRun.fixesIssues ? 'the fix job' : 'AI';
    const minutes = (now.getTime() - new Date(text.at).getTime()) / 60_000;
    parts.push(`text last changed ${minutes < 60 ? timeAgo(text.at) : onDay(text.at, now)} by ${by}`);
  }
  return parts.join(', ');
}

/** The one line of a book with nothing open: "Exported on 4 Dec, 77 sections, 246 questions". */
export function bookSummaryLine(b: ListedBook, now = new Date()): string {
  const { counts: c } = b.p;
  const exported = exportedOn(b);
  return [exported ? `Exported ${onDay(exported, now)}` : b.path.card.lead.replace(/\.$/, ''), plural(c.sections, 'section'), ...(c.questions ? [plural(c.questions, 'question')] : [])].join(', ');
}

/** At most four points on a card: the first three and how many are left, when there are more. */
export function shownPoints(points: BookPath['points']): { shown: BookPath['points']; more: number } {
  return points.length <= 4 ? { shown: points, more: 0 } : { shown: points.slice(0, 3), more: points.length - 3 };
}
