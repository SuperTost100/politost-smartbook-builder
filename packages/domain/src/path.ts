// The path of a book: six steps, the job that runs in it, what waits for the author, and what the AI changed.
import type { IssueSeverity, RunSummary } from './index.ts';

export const STEPS = ['setup', 'sources', 'outline', 'write', 'review', 'export'] as const;
export type StepId = (typeof STEPS)[number];
export const STEP_LABEL: Record<StepId, string> = { setup: 'Setup', sources: 'Sources', outline: 'Outline', write: 'Write', review: 'Review', export: 'Export' };

/** How far a job is, counted in what the author cares about (findings, sections), not in tasks. */
export interface JobProgress {
  unit: 'finding' | 'section' | 'chapter' | 'question' | 'file' | 'step';
  total: number;
  /** Finished well. A finding whose fix failed is in `failed`, not here. */
  done: number;
  /** In work now, and still waiting for their turn. */
  now: number;
  queued: number;
  failed: number;
}

/** Findings of one kind of problem. `key` is stable, and `label` is the kind in plain words ("Missing hypothesis"). */
export interface FindingGroup {
  key: string;
  label: string;
  count: number;
  /** The most serious one of the group. */
  severity: IssueSeverity;
}

/** What is open in a book, for the path, the books list and the block with the next action. Counts only: no list, no text. */
export interface BookPoints {
  /** The book stopped until the author approves something. `since` is when it stopped. */
  gate: { kind: 'chapter' | 'outline' | 'other'; runId: string; taskId: string; chapterId: string | null; chapterNumber: number | null; reason: string; since: string;
    /** What to do, set when a model's program is missing or signed out. The screen Connections is where that is seen and changed. */
    connect?: string;
    /** The job that waits, which is not always the newest one of the book. */
    job?: Pick<RunSummary, 'kind' | 'title' | 'fixesIssues' | 'reviewScope'>;
  } | null;
  /** The newest outline is not the approved one: the author changed it, or it was planned again, and the book keeps the approved one until they approve it. */
  outlineChanged?: boolean;
  /** Open findings that no job holds, so they wait for the author's answer. */
  toAnswer: number;
  /** Open findings that an unfinished job still has to fix. */
  beingFixed: number;
  /** Findings whose fix waits as an AI rewrite. They have no answer yet, so the final export waits for them too. */
  proposed?: number;
  /** `toAnswer` by kind of problem, the most serious and then the largest group first. */
  groups: FindingGroup[];
  /** AI rewrites that wait for Apply or Discard. */
  rewrites: number;
  /** The section or chapter with the first of them, one that answers a finding before the others. */
  rewriteNodeId?: string | null;
  /** Sources that need the author: a file that failed, pages that need AI reading or could not be read, links that wait for a choice. */
  sources: number;
  /** Outline sections without source material that still need one of the three choices. Null before there is an outline. */
  sectionsWithoutSource: number | null;
  /** Questions whose text looks garbled. */
  garbledQuestions: number;
  /** When the text of a section or a question last changed, and who changed it. Null while nothing is written. */
  textChanged: { at: string; by: 'author' | 'ai' | 'builder'; /** The job that made the change, when one did. */ runId?: string } | null;
  /** The latest export, and how many sections, introductions and questions changed after the latest final one, with the outline as one more. */
  lastExport: { id: string; createdAt: string; approved: boolean } | null;
  /** When the latest final export was made, also when a draft came after it. Null before the first. Optional so older fixtures still type. */
  lastFinalExport?: string | null;
  changedSinceExport: number;
}

/** Where the "Needs a look" row of the questions stands. */
export interface QuestionNeeds { garbled: number; noSolution: number; noTopic: number; removedTopic: number }

/**
 * One passage of the text, or one question, that the AI changed. The change is already in the book. It stays `new`, with
 * before and after and Undo, until the author presses Keep; the export never waits for that.
 */
export interface AiChange {
  id: string;
  projectId: string;
  /** The section, or the chapter for its introduction. For a question, the chapter it belongs to. */
  nodeId: string | null;
  questionId: string | null;
  /** fix: for a finding. rewrite: asked with Regenerate or Rewrite with AI. read-again: a question read again from its exam page. agent: an edit by an AI agent connected over MCP. */
  reason: 'fix' | 'rewrite' | 'read-again' | 'agent';
  runId: string | null;
  /** The findings it answered. Undo opens them again. */
  issueIds: string[];
  model: string | null;
  /** Markdown source of the passage. Empty `before`: a passage was added. Empty `after`: one was removed. */
  before: string;
  after: string;
  /** For a question, which part changed. Null for a passage. */
  field: 'statement' | 'hint' | 'solution' | null;
  /** Index of the passage in the current text, as the editor counts blocks. Null when it is no longer there as the AI left it. */
  block: number | null;
  state: 'new' | 'kept' | 'undone';
  createdAt: string;
}

/** What Undo or Keep did to several changes. A change the author edited since cannot be undone and is listed in `refused`. */
export interface DecideChangesResult { done: string[]; refused: { id: string; reason: string }[] }
