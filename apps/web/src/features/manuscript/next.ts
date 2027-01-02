// The block that ends the Chapters view: where the section and the book stand, and the one next action.
import type { BookPoints, ChapterEntry, ProjectSummary } from '@smartbuilder/domain';
import { plural } from '../../lib/format.ts';
import { when } from './words.ts';

/** What the filled button does. `to` opens a screen of the book (after /books/:id/), the others act on the section or the book. */
export type NextAction = { label: string; to: string } | { label: string; do: 'approve' | 'apply' | 'write' };

export interface NextStep {
  kind: 'gate' | 'rewrite' | 'job' | 'unwritten' | 'findings' | 'changes' | 'clear';
  /** The first sentence, in bold, and what follows it on the same line. */
  lead: string;
  text: string;
  /** A second line about the whole book. */
  more?: string;
  action?: NextAction;
}

export interface NextInput {
  chapters: ChapterEntry[];
  counts: ProjectSummary['counts'];
  points?: BookPoints;
  /** The unfinished job of the book, by its name. */
  job: { title: string; runId: string; moving: boolean } | null;
  section: {
    nodeId: string; name: string; written: boolean;
    /** Findings that wait for an answer, passages a job holds, changes of the AI still marked. */
    findings: number; locked: number; changes: number; rewrite: boolean;
    /** The unfinished job writes this section, now or later. */
    job?: 'now' | 'queued';
  } | null;
  now?: Date;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const nodes = (chapters: ChapterEntry[]) => chapters.flatMap((c) => [
  ...(c.hasIntro ? [{ id: c.chapterId, name: `the introduction to chapter ${c.number}`, written: true, rewrite: !!c.intro?.proposal }] : []),
  ...c.sections.map((s, i) => ({ id: s.sectionId, name: `${c.number}.${i + 1}`, written: s.drafted, rewrite: s.proposal })),
]);

/** What the book needs next once nothing is open in this section. The open findings come before the export, and the questions after it. */
function ofBook(p: NextInput): { text: string; action?: NextAction } {
  const { counts, points, chapters } = p;
  const elsewhere = nodes(chapters).filter((n) => n.id !== p.section?.nodeId);
  const missing = counts.sections - counts.drafted;
  const unwritten = elsewhere.find((n) => !n.written);
  if (missing > 0 && unwritten) return { text: `${plural(missing, 'section')} ${missing === 1 ? 'is' : 'are'} not written yet.`, action: { label: `Go to ${unwritten.name}`, to: `manuscript/${unwritten.id}` } };
  const rewrite = elsewhere.find((n) => n.rewrite);
  if (rewrite) return { text: `A rewrite by the AI waits for your choice in ${rewrite.name}.`, action: { label: `Go to ${rewrite.name}`, to: `manuscript/${rewrite.id}` } };
  const findings = points?.toAnswer ?? counts.openIssues;
  if (findings) return { text: `Next: step 5, Review. ${plural(findings, 'finding')} ${findings === 1 ? 'waits' : 'wait'} for your answer.`, action: { label: 'Go to Review', to: 'review' } };
  // A draft for proofreading does not finish the step. Without a final export nothing counts as changed since it.
  if (!points || !(points.lastFinalExport ?? points.lastExport?.approved)) return { text: 'Next: step 6, Export.', action: { label: 'Go to Export', to: 'export' } };
  if (points.changedSinceExport) return { text: `Next: step 6, Export. The book changed in ${plural(points.changedSinceExport, 'place')} since the last export.`, action: { label: 'Go to Export', to: 'export' } };
  if (points.outlineChanged) return { text: 'The outline has changes that wait for your approval.', action: { label: 'Go to Outline', to: 'outline' } };
  if (points.garbledQuestions) return { text: `All six steps are done. One point is still open in Write: ${plural(points.garbledQuestions, 'question')} from past exams ${points.garbledQuestions === 1 ? 'looks' : 'look'} garbled.`, action: { label: 'See the garbled questions', to: 'practice?need=garbled' } };
  return { text: 'All six steps are done.' };
}

export function nextStep(p: NextInput): NextStep {
  const { section: s, points, counts, chapters } = p;
  const gate = points?.gate?.kind === 'chapter' ? points.gate : null;
  if (gate) {
    const others = chapters.filter((c) => c.number !== gate.chapterNumber);
    const sections = others.reduce((n, c) => n + c.sections.length, 0);
    const name = `Chapter ${gate.chapterNumber ?? 1}`;
    return {
      kind: 'gate', lead: `${name} is written and waits for your approval.`,
      text: `It has waited since ${when(gate.since, p.now)}.${others.length ? ` The other ${others.length === 1 ? 'chapter' : plural(others.length, 'chapter')}, with ${plural(sections, 'section')}, ${others.length === 1 ? 'is' : 'are'} not written until you approve it.` : ''}`,
      action: { label: `Approve ${lower(name)} and write the rest`, do: 'approve' },
    };
  }
  if (s?.rewrite) return { kind: 'rewrite', lead: '1 rewrite by the AI waits for your choice in this section.', text: 'The book keeps the current text until you apply it.', action: { label: 'Apply the rewrite', do: 'apply' } };
  if (p.job) {
    const locked = s?.locked ?? 0;
    const text = s?.job && !s.written ? (s.job === 'now' ? 'This section is being written now.' : p.job.moving ? 'This section is in the queue.' : 'This section waits with the job.')
      : locked ? `${plural(locked, 'passage')} of this section ${locked === 1 ? 'is' : 'are'} locked until the job is done with ${locked === 1 ? 'it' : 'them'}. You can read and edit the rest.`
      : 'You can go on reading and editing.';
    return { kind: 'job', lead: p.job.moving ? `The AI is working: ${lower(p.job.title)}.` : `A job has stopped: ${lower(p.job.title)}.`, text, action: { label: 'See the job', to: `run/${p.job.runId}` } };
  }
  const written = `${counts.drafted} of ${counts.sections} sections are written.`;
  if (s && !s.written) return { kind: 'unwritten', lead: 'This section is not written yet.', text: written, action: { label: 'Write this section with AI', do: 'write' } };
  if (s?.findings) {
    const all = Math.max(s.findings, points?.toAnswer ?? counts.openIssues);
    return {
      kind: 'findings', lead: `${plural(s.findings, 'finding')} ${s.findings === 1 ? 'is' : 'are'} open in this section${all > s.findings ? `, ${all} in the whole book` : ''}.`,
      text: `You can answer ${s.findings === 1 ? 'it' : 'them'} here, at the passage, or in Review.`, action: { label: 'Go to Review', to: 'review' },
    };
  }
  const book = ofBook(p);
  if (s?.changes) return { kind: 'changes', lead: `${plural(s.changes, 'change')} by the AI ${s.changes === 1 ? 'is' : 'are'} marked in this section.`, text: `${s.changes === 1 ? 'It is' : 'They are'} already in the book, and the export does not wait for you to look.`, more: book.text, action: book.action };
  return { kind: 'clear', lead: s ? 'Nothing is open in this section.' : 'No section is open.', text: written, more: book.text, action: book.action };
}
