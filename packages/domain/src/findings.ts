// What the Review screen and the page of a job show. A stored finding has a source and a category that name a program or a
// prompt; `findingKind` turns them into a kind of problem in the author's words.
import { isGraphNote, type IssueSeverity, type IssueStatus, type ReviewIssue, type ReviewScope, type ReviewState, type RunSummary, type TaskState } from './index.ts';
import type { FindingGroup, JobProgress } from './path.ts';

export interface FindingKind {
  /** Stable, for links (`review?kind=<key>`) and for the answers to a whole group. */
  key: string;
  /** The kind in plain words, "Missing hypothesis". */
  label: string;
  /** One line: what the problem is. */
  what: string;
  /** One line: what Fix does. Null when the AI fix cannot help, and then `hand` says what the author can do. */
  fix: string | null;
  hand?: string;
}

const PASSAGE = 'Fix rewrites only the passage that is quoted, and a second check reads it before it goes in the book.';
const SOLUTION = 'Fix corrects the exercise, then solves it again from scratch to check it. If the check fails, the old text comes back.';
const FORMAT = 'Fix changes only how the passage is written, not what it says.';

const kind = (key: string, label: string, what: string, fix: string | null, hand?: string): FindingKind => ({ key, label, what, fix, ...(hand ? { hand } : {}) });

const K = {
  reported: kind('reported', 'Reported by you', 'Problems you reported yourself, from the text or with "Add a finding".', PASSAGE),
  // From the review of the text.
  correctness: kind('correctness', 'Something in the text is wrong', 'A statement, a formula or a step does not hold.', PASSAGE),
  hypothesis: kind('missing-hypothesis', 'Missing hypothesis', 'A result is stated without a condition that it needs.', 'Fix adds the condition to the passage that is quoted, and a second check reads it before it goes in the book.'),
  coverage: kind('coverage', 'Something is not explained', 'The text leaves out a step, a case or an idea that the reader needs here.', 'Fix adds what is missing to the passage that is quoted, and a second check reads it before it goes in the book.'),
  notation: kind('notation', 'Notation is not consistent', 'A symbol or a convention differs from the one the book uses elsewhere.', PASSAGE),
  figure: kind('figure', 'Text and figure disagree', 'A figure, or its caption, does not match the text around it, or a figure is missing.', 'Fix corrects the text or the caption. When the drawing itself is wrong or missing, it is drawn again and compared with the text.'),
  plot: kind('plot', 'A plot does not match the text', 'A drawn plot shows something different from what the section says.', 'Fix draws the plot again and compares it with the text.'),
  unsupported: kind('unsupported', 'Not supported by the sources', 'The text claims something that your sources do not say or that does not follow from them.', PASSAGE),
  clarity: kind('clarity', 'Hard to follow', 'A passage can be read in more than one way or skips the reason for a step.', PASSAGE),
  language: kind('language', 'Language mistake', 'Grammar, agreement or a word that is used wrongly.', PASSAGE),
  repetition: kind('repetition', 'The same thing is said twice', 'A passage repeats an explanation or an example that the book already has.', 'Fix shortens or removes the repeated passage and keeps the first one.'),
  external: kind('external-review', 'Point from an outside review', 'Someone who read the published book, or another model, raised this point.', PASSAGE),
  // From the check of solutions, graphs and examples.
  solution: kind('solution', 'The solution does not match the exercise', 'Solving the exercise again gave a different result, or a step of the solution does not hold.', SOLUTION),
  data: kind('data', 'The exercise does not have one answer', 'The data of the exercise do not lead to a single result.', SOLUTION + ' The data of a real exam question stay as they are: correct those by hand.'),
  unreadable: kind('unreadable', 'An exam question could not be read', 'The page was too unclear to read the question, so the question is not in the book.', null, 'Open the question to read its page again or to type it.'),
  boxEnd: kind('box-end', 'Where a box ends is not certain', 'Two readings of the text end this example, proof or note at different places.', 'Fix moves the end of the box to the place the text asks for.'),
  graph: kind('graph', 'A graph does not match the text', 'An interactive graph failed the check against its section.', 'Fix draws the graph again and checks it. If it still fails, the finding stays here with the reason.'),
  example: kind('example-code', 'A code example does not run', 'The code of an example stopped with an error, or its result is not the one the text states.', PASSAGE),
  // Notes on graphs, which only Extras can change.
  graphNote: kind('graph-note', 'Look at a graph', 'A graph was checked against an older version of its section, or something in it is hard to read.', null, 'Fix does not change graphs. Open Extras to check, redraw or edit the graph, or answer the finding here.'),
  // From the check against the course program.
  programOff: kind('program-off', 'Not asked by the course program', 'The passage covers something that the course program does not ask for.', 'Fix cuts the passage or marks it as extra material, as you chose in Setup.'),
  programProof: kind('program-proof', 'Missing proof', 'The course asks for the proof of this result, and the text only states it.', 'Fix writes the proof into the section, and a second check reads it before it goes in the book.'),
  programThin: kind('program-thin', 'Too short for the course program', 'The course program or the exams give this topic more weight than the section does.', 'Fix extends the section where it is thin, and a second check reads the new text before it goes in the book.'),
  // From the rules that read the text with no model.
  difficulty: kind('difficulty-label', 'Difficulty label inside the exercise text', 'The exercise starts with a label such as "(facile)" or with stars. Difficulty has its own field, so the reader would show it twice.', 'Fix takes the label out. Nothing else in the exercise changes.'),
  decimal: kind('decimal-comma', 'A list written like a decimal number', 'A comma in a formula can be read both as a decimal comma and as a separator, as in "1,2".', 'Fix writes the comma so that it reads only one way.'),
  handwave: kind('skipped-step', 'A worked example skips a step', 'The example says that a result is immediate or easy to verify, and does not show the calculation.', 'Fix writes the missing calculation into the example, and a second check reads it.'),
  mixed: kind('mixed-math', 'Formula written partly as text', 'Part of a formula is outside the formula, so the reader would show raw symbols or two broken pieces.', FORMAT),
  brokenFormula: kind('broken-formula', 'A formula does not display', 'The reader would show an error or the source of the formula in place of the formula.', FORMAT),
  symbols: kind('symbols-outside', 'Symbols written outside a formula', 'Mathematical symbols are in the running text, so they look different from the formulas around them.', FORMAT),
  raw: kind('raw-notation', 'Formula source shown to the reader', 'A caption, a title or a sentence shows the source of a formula, such as "x^{2}", as it is written.', FORMAT),
  formulaRef: kind('formula-reference', 'Reference to a formula that is not there', 'The text points to a numbered formula that the book does not have.', 'Fix points the reference to the right formula, or says it in words.'),
  sectionRef: kind('section-reference', 'Reference to a section that is not there', 'The text links to a section that is not in the book.', 'Fix points the link to the right section, or says it in words.'),
  image: kind('image', 'Problem with an image', 'An image is missing from the book, or it has no usable caption or description.', PASSAGE),
  imageText: kind('image-text', 'Formula inside a caption', 'Captions and image descriptions are plain text in the reader, so a formula there shows its source.', FORMAT),
  dangling: kind('dangling-colon', 'A sentence announces something that is not there', 'A paragraph ends with a colon, and no formula, list or figure follows.', PASSAGE),
  placeholder: kind('placeholder', 'Text left to fill in', 'A placeholder is in the text where a value or a symbol should be.', PASSAGE),
  leak: kind('writer-note', 'A note of the AI is in the text', 'The text speaks about sources, prompts or how it was written, which the reader should not see.', 'Fix takes the note out and keeps the content around it.'),
  layout: kind('layout', 'The layout of a passage is broken', 'A heading, a list, a table or a block is written in a way that the reader would not show correctly.', FORMAT),
  box: kind('box', 'Problem with a box', 'An example, proof or note box is not opened, closed or named correctly.', FORMAT),
  otherLanguage: kind('other-language', 'Text in another language', 'A passage is not in the language of the book, or it has letters of another alphabet.', PASSAGE),
  empty: kind('empty-section', 'A section has no text', 'The section is in the outline, and nothing is written in it.', null, 'Open the section in Write and draft it, or take it out of the outline.'),
  duplicate: kind('duplicate', 'The same item appears twice', 'Two exercises, graphs or examples are the same, or use the same data.', PASSAGE),
  examNumbers: kind('exam-numbers', 'Exam statistics in the text', 'The text gives numbers about past exams that change with every new exam.', PASSAGE),
  package: kind('package', 'Problem in the exported file', 'The check of the exported file found something that the reader cannot use as it is.', PASSAGE),
  other: kind('other', 'Another problem in the text', 'A check found a problem that does not belong to the other groups.', PASSAGE),
} satisfies Record<string, FindingKind>;

const REVIEW: Record<string, FindingKind> = {
  correctness: K.correctness, 'missing-hypothesis': K.hypothesis, coverage: K.coverage, notation: K.notation, figure: K.figure, plot: K.plot,
  unsupported: K.unsupported, clarity: K.clarity, language: K.language, repetition: K.repetition, 'external-review': K.external,
};
const VERIFICATION: Record<string, FindingKind> = {
  solution: K.solution, data: K.data, unreadable: K.unreadable, 'box-end': K.boxEnd, graph: K.graph, plot: K.plot, ide: K.example,
};
const PROGRAM: Record<string, FindingKind> = { 'program-off': K.programOff, 'program-proof': K.programProof, 'program-thin': K.programThin };
/** The rules of the text check, also stored as `compile:<rule>` by the check of the whole book. */
const RULES: Record<string, FindingKind> = {
  'difficulty-decoration': K.difficulty, 'decimal-comma': K.decimal, 'example-handwave': K.handwave,
  'math-mixed': K.mixed, 'math-blank-line': K.brokenFormula, katex: K.brokenFormula, 'formula-malformed': K.brokenFormula, 'formula-in-link': K.brokenFormula,
  'unicode-math': K.symbols, 'raw-notation': K.raw, 'literal-escape': K.raw,
  'formula-ref-unknown': K.formulaRef, 'formula-unresolved': K.formulaRef, 'section-ref-unknown': K.sectionRef, 'section-ref-omitted': K.sectionRef, 'ref-scheme': K.sectionRef,
  image: K.image, 'image-plain-text': K.imageText, 'colon-dangling': K.dangling, placeholder: K.placeholder, 'meta-leak': K.leak,
  'bold-unpaired': K.layout, 'code-fence': K.layout, 'heading-level': K.layout, table: K.layout, 'exercise-fence': K.layout, 'stray-digit-wrap': K.layout,
  'prose-tilde': K.layout, 'list-start': K.layout, 'double-period': K.layout, 'fence-stray': K.layout, 'label-repeated': K.layout,
  box: K.box, 'box-cut': K.box, 'box-indented': K.box, 'box-heading': K.box,
  'language-drift': K.otherLanguage, 'foreign-script': K.otherLanguage, 'empty-section': K.empty,
  'duplicate-ide': K.duplicate, 'duplicate-graph': K.duplicate, 'duplicate-exercise': K.duplicate, 'same-data-exercise': K.duplicate, 'proof-repeated': K.repetition,
  'exam-stats': K.examNumbers, 'book-structure': K.package, 'content-core': K.package, 'extra-excluded': K.package,
};
const BY_SOURCE: Record<string, Record<string, FindingKind>> = { review: REVIEW, verification: VERIFICATION, program: PROGRAM, lint: RULES };

/** The kind of problem a stored finding is. A category nobody named yet still gets a sentence, never its code. */
export function findingKind(f: Pick<ReviewIssue, 'source' | 'category'>): FindingKind {
  if (f.source === 'filed') return K.reported;
  if (isGraphNote(f.category)) return K.graphNote;
  const code = f.category.replace(/^compile:/, '');
  const own = BY_SOURCE[f.source] ?? {};
  // Own table first: a figure finding of the review and one of the check of plots can share a code.
  if (Object.hasOwn(own, code)) return own[code]!;
  for (const table of [REVIEW, VERIFICATION, PROGRAM, RULES]) if (Object.hasOwn(table, code)) return table[code]!;
  if (f.source === 'verification') return K.solution;
  return f.category.startsWith('compile') ? K.package : K.other;
}

/** What Fix does for findings of a kind. An exercise has no quoted passage to rewrite: the whole question is corrected and solved again. */
export const fixLine = (k: FindingKind, onlyQuestions: boolean): string | null => (onlyQuestions && k.fix === PASSAGE ? SOLUTION : k.fix);

export const SEVERITY_LABEL: Record<IssueSeverity, string> = { blocker: 'Must fix', major: 'Major', minor: 'Minor' };

/** Who found it, after "Found by". */
export const FOUND_BY: Record<ReviewIssue['source'], string> = {
  filed: 'you', review: 'the review of the text', verification: 'the solution check', lint: 'the text rules', program: 'the check against the course program',
};
export const foundBy = (f: Pick<ReviewIssue, 'source' | 'category'>): string =>
  f.source === 'lint' && f.category.startsWith('compile') ? 'the check of the exported file'
    : f.source === 'verification' && ['graph', 'plot', 'ide'].includes(f.category) ? 'the check of graphs and examples'
      : f.source === 'verification' && f.category === 'box-end' ? 'the reading of the text'
        : FOUND_BY[f.source] ?? 'a check of the book';

// ---------- the Review screen ----------

/** answer: open, and no job holds it. fixing: a job still has to fix it. answered: everything else. */
export type FindingTab = 'answer' | 'fixing' | 'answered' | 'all';

/** Where a finding, a change or a piece of a job is. */
export interface BookPlace {
  kind: 'section' | 'intro' | 'exercise' | 'exam' | 'book';
  /** "1.2" for a section, "3" for the introduction of chapter 3, "E1.2" or "X2023-1" for a question. Null when it has no number in the book. */
  number: string | null;
  /** The title of the section or the chapter. Empty for a question that has no chapter. */
  title: string;
  nodeId: string | null;
  questionId: string | null;
}

export interface FindingGroupInfo extends FindingGroup {
  what: string;
  fix: string | null;
  hand: string | null;
  severities: Partial<Record<IssueSeverity, number>>;
  /** Numbers of the sections, in the order of the book, the first ten at most. */
  sections: string[];
  /** How many sections and how many questions have a finding of the group: what a Fix sends to the model. */
  sectionCount: number;
  questionCount: number;
}

/** What the Review screen needs before any list is open. */
export interface FindingsOverview {
  counts: Record<FindingTab, number>;
  /** The answered ones by answer. `proposed`: the fix waits for Apply or Discard in Write. */
  answers: { fixed: number; accepted: number; dismissed: number; proposed: number };
  /** `counts.answer` by severity. */
  severities: Record<IssueSeverity, number>;
  /** `counts.answer` by kind, the most serious and then the largest first. */
  groups: FindingGroupInfo[];
  /** The fix job a new Fix joins. `status` cancelling: it is stopping, and takes nothing more. */
  fixJob: { runId: string; status: RunSummary['status'] } | null;
  /** Any job of the book that has not ended, this one or another. The checks wait for a fix job and for another check. */
  job: RunSummary | null;
  checks: {
    /** The latest check that ended, and in how many chapters it read something. Null before the first one. */
    last: { at: string; scope: ReviewScope; chapters: number } | null;
    review: ReviewState | null;
    /** Model calls that a sweep takes per chapter. */
    callsPerChapter: number;
    /** Null while the book has no course program. */
    program: { items: number; checkedAt: string | null; toDecide: number } | null;
  };
}

/** One line of a list of findings. */
export interface FindingRow {
  id: string;
  kind: string;
  label: string;
  severity: IssueSeverity;
  status: IssueStatus;
  fixing: boolean;
  place: BookPlace;
  /** One line in Markdown source: the quoted text, or the message when there is no quote. Never cut inside a formula. */
  text: string;
  createdAt: string;
}

export interface FindingDetail extends FindingRow {
  issue: ReviewIssue;
  what: string;
  fix: string | null;
  hand: string | null;
  foundBy: string;
  /** What is wrong, in Markdown source. */
  message: string;
  /** The quoted text in full, as Markdown source. Empty when the finding has none. */
  quote: string;
  /** For a passage of the text: the quote changed, or it is no longer there. */
  quoteState: 'changed' | 'gone' | null;
  /** What became of it, in words, without ids: why an earlier fix failed, or how it was closed. Empty when nothing happened yet. */
  outcome: string;
  /** The unfinished job that holds it. */
  runId: string | null;
}

/** The answers the author can give to several findings at once. `fixed`: "I fixed it by hand". `open`: take the answer back. */
export type FindingAnswer = 'fix' | 'accepted' | 'dismissed' | 'fixed' | 'open';
/** `ids` are the findings that took the answer, so one click can take it back. `run` is the job that fixes them. `joined`: it was already going. */
export interface AnswerResult { ids: string[]; run: RunSummary | null; joined: boolean }

// ---------- the page of a job ----------

export interface JobFinding { id: string; label: string; status: IssueStatus }

/** One section, exercise, chapter or file that a job works on, or one step that belongs to none. */
export interface JobPiece {
  id: string;
  state: 'now' | 'waiting' | 'failed' | 'next' | 'done';
  place: BookPlace | null;
  /** What the piece is, when `place` is null: the name of a file, or the step. */
  title: string;
  /** What happens to it now, or what is next, in plain words: "Checking the fix". */
  step: string;
  findings: JobFinding[];
  /** Why it failed, or what it waits for, and what the author can do. */
  reason: string | null;
  action: string | null;
  /** Failed steps that can run again with POST /api/runs/:runId/retry. Empty when Try again means a new fix of `findings`. */
  retryTaskIds: string[];
  /** Set when the job stopped here for the author: Continue or Skip with POST /api/tasks/:taskId/resolve. */
  waitingTaskId: string | null;
  at: string | null;
}

export type JobPart = 'now' | 'failed' | 'next' | 'done';

/** What the pieces of a part are. A step works on no section, question, chapter or file. */
export type PieceKinds = Partial<Record<'section' | 'question' | 'chapter' | 'file' | 'step', number>>;

export interface JobView {
  run: RunSummary;
  title: string;
  progress: JobProgress;
  /** The step of the book the job was started from. Null when it is not known. */
  from: 'sources' | 'outline' | 'write' | 'review' | null;
  /** Minutes the job worked so far, and the minutes left at this pace. `left` is null while there is too little to judge by, and when the job does not move. */
  pace: { worked: number; left: number | null };
  /** Open findings that Stop gives back to Review. */
  held: number;
  waiting: JobPiece[];
  now: JobPiece[];
  failed: JobPiece[];
  /** The first ten of each, with the totals. GET /api/runs/:runId/pieces has the others. */
  next: { total: number; findings: number; kinds?: PieceKinds; items: JobPiece[] };
  done: { total: number; findings: number; kinds?: PieceKinds; items: JobPiece[] };
  steps: { done: number; total: number; byState: Partial<Record<TaskState, number>> };
  /** Other jobs of the book. */
  earlier: number;
  /** Findings of the book that wait for an answer in Review. */
  toAnswer: number;
}

/** A message in the author's words: a check writes which field it read, a line number or a command, and none of them is on screen. */
export function plainMessage(category: string, message: string): string {
  const m = message.replace(/\s*\(line \d+\)\s*$/, '').replace(/^\[(statement|hint|solution)\]\s*/, (_, field: string) => `In the ${field === 'statement' ? 'text of the exercise' : field}: `);
  return category === 'compile:graph-stale' ? m.replace(/\s*Check it again with check-graphs.*$/s, '') : m;
}
