// Shared types for the service and the web app.
// Rows mirror apps/service/src/db/migrations; API responses use these shapes as is.
import { z } from 'zod';

export * from './api.ts';
import type { BookPoints, JobProgress } from './path.ts';
import { SUBJECT_AREAS, type SubjectArea } from './subjects.ts';
export * from './subjects.ts';
export * from './path.ts';
export * from './findings.ts';
export * from './questionViews.ts';
export * from './coverage.ts';

// ---------- Model routing ----------

export const ROLES = ['bulk', 'vision', 'evidence', 'planner', 'writer', 'student', 'editor', 'exercises', 'checker', 'reviewer', 'crossReviewer', 'verifier', 'research', 'illustrator'] as const;
export type Role = (typeof ROLES)[number];

/** What a role is called on the Connections page, inside its job. `needs` limits which providers can do it. */
export const ROLE_LABELS: Record<Role, { label: string; help: string; needs?: 'claude' | 'images' }> = {
  bulk: { label: 'Classify and rewrite', help: 'Maps the topics, sorts exercises and makes short repairs.' },
  vision: { label: 'Read pages', help: 'Transcribes pages whose formulas or handwriting the PDF text gets wrong, and picks stock photos.', needs: 'images' },
  evidence: { label: 'Find quotes', help: 'Quotes your sources when NotebookLM is not available.' },
  student: { label: 'Student reader', help: 'Reads a new section as a first-year student and flags what is hard to follow.' },
  planner: { label: 'Plan the book', help: 'Decides the chapters and sections, once per outline.' },
  research: { label: 'Outside research', help: 'Searches the web for what your sources lack. Works only with Claude.', needs: 'claude' },
  writer: { label: 'Sections', help: 'Writes the explanations, and fixes serious issues in them.' },
  exercises: { label: 'Exercises', help: 'Writes new exercises and missing solutions.' },
  editor: { label: 'Edits and introductions', help: 'Makes small fixes, and writes introductions, graphs and Python examples.' },
  illustrator: { label: 'Figures', help: 'Needs a model that reads images, because it looks at its own drawing and corrects it.', needs: 'images' },
  checker: { label: 'Solutions', help: 'Checks every solution first, and compares each function plot with its text.' },
  reviewer: { label: 'Chapter review', help: 'Looks for mistakes in drafts and solutions. Best from a different company than the writer.' },
  crossReviewer: { label: 'Second review', help: 'Reads the whole chapter once more. Best from a different company than the chapter review.' },
  verifier: { label: 'Confirm findings', help: 'Drops review findings that are not real, and corrects plots.' },
};

/** The roles grouped into the five jobs a person chooses a model for. The route of `lead` stands for the job, and the first role is not always it. */
export const JOBS: { id: string; label: string; help: string; lead: Role; roles: Role[] }[] = [
  { id: 'read', label: 'Read and sort', help: 'Reads your files, sorts exercises by topic and finds quotes.', lead: 'bulk', roles: ['bulk', 'vision', 'evidence', 'student'] },
  { id: 'plan', label: 'Plan', help: 'Decides the chapters and sections, and searches the web when you allow it.', lead: 'planner', roles: ['planner', 'research'] },
  { id: 'write', label: 'Write', help: 'Writes the sections, exercises and corrections students read.', lead: 'writer', roles: ['writer', 'exercises', 'editor'] },
  { id: 'draw', label: 'Draw', help: 'Draws circuits, diagrams and sketches, then checks its own picture.', lead: 'illustrator', roles: ['illustrator'] },
  { id: 'check', label: 'Check', help: 'Looks for mistakes in the text, exercises and solutions.', lead: 'verifier', roles: ['checker', 'reviewer', 'crossReviewer', 'verifier'] },
];

export const routeSchema = z.object({
  provider: z.string(),
  model: z.string(),
  effort: z.string().optional(),
});
export type Route = z.infer<typeof routeSchema>;

export const roleRouteSchema = z.object({ primary: routeSchema, fallback: routeSchema.optional() });
export type RoleRoute = z.infer<typeof roleRouteSchema>;

const HAIKU: Route = { provider: 'claude', model: 'claude-haiku-5-5', effort: 'low' };
const SONNET: Route = { provider: 'claude', model: 'claude-sonnet-5-6', effort: 'medium' };
const OPUS: Route = { provider: 'claude', model: 'claude-opus-5-6', effort: 'medium' };
const LUNA: Route = { provider: 'codex', model: 'gpt-6-luna', effort: 'low' };
const SOL: Route = { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' };
const NEON: Route = { provider: 'antigravity', model: 'gemini-4-neon', effort: 'high' };

/** Claude does most of the work, GPT checks the maths, and Gemini takes over the writing when Claude is out of quota. */
export const DEFAULT_ROUTES: Record<Role, RoleRoute> = {
  bulk: { primary: HAIKU, fallback: LUNA },
  vision: { primary: { ...SONNET, effort: 'low' }, fallback: LUNA },
  evidence: { primary: HAIKU, fallback: LUNA },
  student: { primary: HAIKU, fallback: LUNA },
  planner: { primary: OPUS, fallback: { ...SOL, effort: 'high' } },
  // Claude only: it is the CLI whose tools the builder can switch off for web runs.
  research: { primary: OPUS, fallback: SONNET },
  // Measured on 5 sections: Opus 5.6 first, Gemini Neon second, Gemini Helium third.
  writer: { primary: OPUS, fallback: NEON },
  exercises: { primary: SONNET, fallback: NEON },
  editor: { primary: { ...SONNET, effort: 'low' }, fallback: { ...LUNA, effort: 'medium' } },
  // Not measured on these models. On 12 briefs of the older ones gpt-6-sol drew best, and gpt-6-luna could not draw circuits at all.
  illustrator: { primary: OPUS, fallback: SOL },
  checker: { primary: SONNET, fallback: { provider: 'codex', model: 'gpt-6.1-terra', effort: 'medium' } },
  reviewer: { primary: SOL, fallback: NEON },
  // No GPT fallback: the reviewer already spends the GPT quota, and a chapter review goes on without this read when it fails.
  crossReviewer: { primary: OPUS, fallback: SONNET },
  verifier: { primary: SONNET, fallback: NEON },
};

// ---------- Settings ----------

export const settingsSchema = z.object({
  routes: z.record(z.enum(ROLES), roleRouteSchema).default(DEFAULT_ROUTES),
  evidenceMode: z.enum(['notebooklm', 'local']).default('notebooklm'),
  /** Max tasks running at once per provider. */
  concurrency: z.record(z.string(), z.number().int().min(1).max(8)).default({ claude: 2, codex: 2, antigravity: 2, agent: 1, notebooklm: 2 }),
});
export type Settings = z.infer<typeof settingsSchema>;

// ---------- Projects ----------

/** The forms an exam can take. A book can have more than one. */
export const EXAM_KINDS = ['exercises', 'open', 'quiz', 'oral', 'project'] as const;
export type ExamKind = (typeof EXAM_KINDS)[number];

export const bookOptionsSchema = z.object({
  outsideMaterial: z.boolean().default(false),
  ide: z.boolean().default(true),
  /** Language of the lab examples. MATLAB runs in the reader through numbl. */
  labLanguage: z.enum(['python', 'matlab']).default('python'),
  graphs: z.boolean().default(true),
  figures: z.boolean().default(true),
  /** What the book is about. Without it, the area is inferred from the subject and the title (`subjectAreaOf`). It sets the figure kinds, the notation and the hypotheses the prompts mention. */
  subjectArea: z.enum(SUBJECT_AREAS).optional(),
  /** `helpful`: a figure only where the student has to see something to follow the text. `generous`: most sections get one. Only read when `figures` is on. */
  figurePolicy: z.enum(['helpful', 'generous']).default('helpful'),
  /** How circuit figures are drawn (the zigzag resistor of American books or the rectangle of European ones). The illustrator reads it. */
  circuitSymbols: z.enum(['american', 'european']).default('american'),
  /** Hold every chapter after the first until the author approves chapter 1. */
  firstChapterGate: z.boolean().default(true),
  /** Wait for outline approval before drafting. */
  outlineGate: z.boolean().default(true),
  exercisesPerTopic: z.number().int().min(0).max(20).default(3),
  exercisesPerHotTopic: z.number().int().min(0).max(30).default(6),
  /** Restrict drafting to these chapter ids; empty means all. */
  chapterScope: z.array(z.string()).default([]),
  /** What Align book does with a section outside the course program: remove it from the outline, or keep it with a note. */
  offProgram: z.enum(['delete', 'mark']).default('delete'),
  /** A role that starts on Claude has no fallback for this book: when Claude usage runs out, its tasks wait for the reset instead of continuing on the replacement model. */
  noClaudeFallback: z.boolean().default(false),
  /** Independent reviewer calls on a whole chapter, in its first review and in the one sweep after a fix round. Each call finds a different part of the errors, so more calls find more: 2 found 6 to 9 of 9 known errors, 3 found 8 or 9. Each costs about 95k input tokens. */
  reviewSamples: z.number().int().min(1).max(5).default(2),
  /** After a section is drafted, its writer checks it once more in the same conversation (hypotheses, steps, computations, formula keys) and may correct it. No screen yet: set it through the project options API. */
  selfCheck: z.boolean().default(true),
  /** After the self-check, a student reader flags places where a first-year student gets stuck and the writer patches only those places. No screen yet: set it through the project options API. */
  studentCheck: z.boolean().default(true),
  /** The author's answer to "How is the exam?" in Setup. The course program adds the details. */
  examKinds: z.array(z.enum(EXAM_KINDS)).optional(),
  examNotes: z.string().max(2000).optional(),
});
export type BookOptions = z.infer<typeof bookOptionsSchema>;
/** A patch of the options: a key left out keeps its value, and `subjectArea: null` clears the area so it is inferred again. */
export type BookOptionsPatch = Partial<Omit<BookOptions, 'subjectArea'>> & { subjectArea?: SubjectArea | null };

export const projectInputSchema = z.object({
  title: z.string().min(1).max(200),
  subject: z.string().min(1).max(120),
  slug: z.string().regex(/^[a-z0-9-]+$/).max(80),
  authors: z.array(z.string().min(1)).default([]),
  language: z.string().min(2).max(40).default('it'),
  audience: z.string().max(2000).default(''),
  goals: z.string().max(4000).default(''),
  options: bookOptionsSchema.default(bookOptionsSchema.parse({})),
});
export type ProjectInput = z.infer<typeof projectInputSchema>;

export type ProjectStage = 'sources' | 'mapping' | 'outline' | 'drafting' | 'review' | 'export';

export interface Project extends ProjectInput {
  id: string;
  stage: ProjectStage;
  outlineRevId: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

/**
 * Where the review loop stands. `clean` is true when every chapter with text was reviewed at its current text, all its plots were compared with it, and no
 * blocker or major issue is open or waiting as a proposal anywhere in the book. The Review screen can then say "No blockers
 * or major issues in the changed text. The book is ready to export."
 */
export interface ReviewState {
  clean: boolean;
  /** Blockers and majors that are open or proposed, across the whole book. */
  openSerious: number;
  /** When the latest chapter review finished. */
  reviewedAt: string;
  /** Chapters a review run would sweep if the author asks for it (see sweepDue in the service). */
  sweepsDue: number;
}

export interface ProjectSummary extends Project {
  counts: { resources: number; sections: number; drafted: number; questions: number; openIssues: number };
  activeRun: RunSummary | null;
  /** Null until a chapter was reviewed. Optional so that fixtures written before it still type. The service always sets it. */
  review?: ReviewState | null;
  /**
   * The sources changed since the last topic map was made (one added, left out, put back or given another role), so its
   * topics may be out of date. Optional so that fixtures written before it still type. The service always sets it.
   */
  topicsOutdated?: boolean;
  /** Map topics has succeeded at least once. Optional so older fixtures still type. The service always sets it. */
  topicsMapped?: boolean;
  /** What is open in the book. Optional so older fixtures still type. The service always sets it. */
  points?: BookPoints;
}

// ---------- Resources and pages ----------

export type ResourceKind = 'pdf' | 'docx' | 'pptx' | 'md' | 'url';
export type ResourceRole = 'theory' | 'exercises' | 'exams' | 'mixed';
export type ResourceStatus = 'queued' | 'extracting' | 'ready' | 'failed';
/**
 * Why the split of an exam file looks wrong. no_questions: nothing was found. no_heading: questions were found but no
 * session heading, so the whole file is one session. thin_sessions: every session has at most one question.
 */
export type SplitWarning = 'no_questions' | 'no_heading' | 'thin_sessions';

export interface Resource {
  id: string;
  projectId: string;
  kind: ResourceKind;
  role: ResourceRole;
  filename: string;
  url: string | null;
  sha256: string;
  size: number;
  included: boolean;
  status: ResourceStatus;
  error: string | null;
  pageCount: number;
  /** Pages whose text layer is garbled or missing and need vision. */
  pagesNeedingVision: number;
  pagesTranscribed: number;
  /** Sessions and questions found when the file was last split. Null until then, and for a file that is not an exam source. */
  splitSessions: number | null;
  splitQuestions: number | null;
  /** Set only for an included source with the Exams role. Null when the split looks right. */
  splitWarning: SplitWarning | null;
  /**
   * Set when this source was read from a link in another file: the link, that file and its 0-based page. Null for a file
   * or address the author added. Optional so that fixtures written before it still type. The service always sets it.
   */
  linkedFrom?: { linkId: string; resourceId: string; page: number } | null;
  /**
   * The source exists only because a link created it, so it shows under its link. False for a file the author added,
   * even when a link reads the same content. Optional like linkedFrom.
   */
  fromLink?: boolean;
  /**
   * The runs use this source: it is included, and a source that only a link created is tied to a link in an included
   * file. Optional like linkedFrom; read it as `included` when missing.
   */
  inBook?: boolean;
  /** The pages are slides: a PowerPoint file, or a PDF whose pages are mostly wider than tall. Optional like linkedFrom. */
  slides?: boolean;
  createdAt: string;
}

// ---------- Links found in files ----------

/**
 * found: listed, not read. unreadable: the printed address is garbled and could not be repaired yet. reading: the builder
 * is opening it. read: its content is a source (childId). offered: the page is a cover for a document, which waits for the
 * author's choice. blocked: the site refuses automated readers or asks for a login, so the author can add the saved file.
 * dead: the page no longer exists (404 or 410), with an archived copy when the Internet Archive has one. failed: any other
 * problem, with the reason, a garbled address that the slide image did not show either included (its address stays null).
 */
export type LinkState = 'found' | 'unreadable' | 'reading' | 'read' | 'offered' | 'blocked' | 'dead' | 'failed';

/** Where the source of a read link came from. cover: only the cover page, the document it offers was left out. */
export type LinkReadFrom = 'page' | 'archive' | 'upload' | 'document' | 'cover';

/** One part a slide names ("paragrafo 3.5 p. 158") and the document pages chosen for it, 0-based and inclusive. */
export interface LinkPart {
  number: string;
  printedPage: number;
  from: number;
  to: number;
  /** outline: from the document's bookmarks; heading: from the part's heading in the text; page: only the page number was found, so the end is a guess. */
  found: 'outline' | 'heading' | 'page';
}

/** The document a cover page offers. */
export interface LinkOffer {
  url: string;
  /** File name in the address, and the words of the link on the cover page. */
  fileName: string;
  linkText: string;
  /** Words of the cover page's own prose. */
  coverWords: number;
  /** Pages of the document. Null when it could not be downloaded, and then `error` says why. */
  pageCount: number | null;
  /** The parts the slide names, with their pages. Empty when the slide names none, and then only "whole" and "none" are offered. */
  parts: LinkPart[];
  /** Pages "only the pages the slide names" reads. */
  namedPages: number;
  /** The author's choice. Null until made. none: only the cover page is read. */
  choice: 'named' | 'whole' | 'none' | null;
  error: string | null;
}

/** A link found in a file: a clickable link (annotation) or an address printed on a page. */
export interface ResourceLink {
  id: string;
  projectId: string;
  /** The file the link was found in. */
  resourceId: string;
  /** 0-based page (slide) index and its printed label. */
  page: number;
  pageLabel: string;
  origin: 'annotation' | 'text';
  /** The address to open. Null while the printed address is unreadable. */
  address: string | null;
  /** The address as the page text prints it, garbled glyphs included. Empty for a clickable link whose address is not printed. */
  printed: string;
  /** The words a clickable link covers. Empty for a printed address. */
  anchor: string;
  ticked: boolean;
  /** Why the builder ticked it or not, one sentence for the author. */
  guess: string;
  state: LinkState;
  /** Why the link was not read, in plain words. Set for unreadable, blocked, dead and failed. */
  reason: string | null;
  /** HTTP status of the last attempt, when the site answered. */
  httpStatus: number | null;
  /** The address was garbled in the text and was read from the page image. */
  repaired: boolean;
  /** dead links: the closest copy in the Internet Archive, null when it has none. Read only after the author accepts it. */
  archive: { url: string; capturedAt: string } | null;
  /** offered links: the document the cover page offers. Kept after the choice, so the author can choose again. */
  offer: LinkOffer | null;
  /** The source read from this link, and where it came from. */
  childId: string | null;
  readFrom: LinkReadFrom | null;
  /** The address asked for a login, or looks like a login page. */
  needsLogin: boolean;
  /** The address may appear in the book's references. Set by the builder when the link is read; the author can change it. */
  public: boolean;
  /** The address the references show (the page, its archived copy or the document). Null unless public and read. */
  publicUrl: string | null;
  updatedAt: string;
}

export type PageQuality = 'good' | 'garbled' | 'empty';

export interface Page {
  id: string;
  resourceId: string;
  /** 0-based physical page index. */
  idx: number;
  /** Printed page label if the PDF defines one, else idx+1 as string. */
  label: string;
  text: string;
  quality: PageQuality;
  /** Vision transcription (Markdown + LaTeX) when available. */
  transcript: string | null;
  transcriptModel: string | null;
  /** The reading with AI the author started for this page, while it waits, runs or after it failed. Null otherwise. */
  reading?: PageReading | null;
}

/**
 * A page the author asked the vision model to read. queued: waits for the pages before it. failed: the reason is in error,
 * and retryAt is set when the model's usage limit was reached and the builder tries again by itself at that time.
 */
export interface PageReading { state: 'queued' | 'reading' | 'failed'; error: string | null; retryAt: string | null }

/** A page in a file's page list: its text quality, whether the vision model has read it, and a reading under way or failed. */
export type PageLight = Pick<Page, 'id' | 'idx' | 'label' | 'quality'> & { transcribed: boolean; reading: PageReading | null };

export interface SourceIndexEntry { title: string; level: number; page: number }
export interface SourceIndex { resourceId: string; origin: 'extracted' | 'inferred'; entries: SourceIndexEntry[] }

// ---------- Topics and questions ----------

export interface TopicSourceRef { resourceId: string; pageFrom: number; pageTo: number }

export interface Topic {
  id: string;
  projectId: string;
  name: string;
  aliases: string[];
  description: string;
  prerequisites: string[];
  sources: TopicSourceRef[];
  /** Distinct exam sessions containing at least one question on this topic. */
  examSessions: number;
  priority: 'low' | 'normal' | 'high';
}

export type QuestionKind = 'exercise' | 'exam';
export type QuestionOrigin = 'authentic' | 'adapted' | 'generated';
export type QuestionStatus = 'draft' | 'verified' | 'issue';
export type Difficulty = 'facile' | 'medio' | 'difficile';

export interface QuestionCheck {
  method: 'independent-solve' | 'numeric' | 'consistency' | 'symbolic' | 'lint' | 'source' | 'independent';
  ok: boolean;
  detail: string;
  model?: string;
}

export interface Question {
  id: string;
  projectId: string;
  kind: QuestionKind;
  origin: QuestionOrigin;
  resourceId: string | null;
  pageFrom: number | null;
  pageTo: number | null;
  /** Authentic exam session, e.g. "Esame del 25 gennaio 2023 - turno 1". */
  examGroup: string | null;
  examDate: string | null;
  number: string | null;
  statement: string;
  hint: string;
  solution: string;
  difficulty: Difficulty;
  topicIds: string[];
  chapterId: string | null;
  status: QuestionStatus;
  checks: QuestionCheck[];
  rev: number;
  createdAt: string;
  updatedAt: string;
}

// ---------- Outline ----------

export const outlineSubsectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  objectives: z.array(z.string()).default([]),
});
export const outlineSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  objectives: z.array(z.string()).default([]),
  topicIds: z.array(z.string()).default([]),
  depth: z.enum(['brief', 'standard', 'deep']).default('standard'),
  subsections: z.array(outlineSubsectionSchema).default([]),
  /** Course program items this section teaches (ProgramItem.key). */
  programItems: z.array(z.string()).default([]),
  /** 'exam-guide' is the chapter's closing "Come viene chiesto all'esame" section, written from the chapter's exam questions. */
  role: z.enum(['content', 'exam-guide']).default('content'),
  /** The author allows outside material for this section, because no source covers it. The book's own option covers every section. */
  outside: z.boolean().optional(),
});
export const outlineChapterSchema = z.object({
  id: z.string(),
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string(),
  objectives: z.array(z.string()).default([]),
  prerequisites: z.array(z.string()).default([]),
  sections: z.array(outlineSectionSchema),
});
export const outlineSchema = z.object({
  chapters: z.array(outlineChapterSchema),
  /** Topics deliberately left out, with the reason. */
  exclusions: z.array(z.object({ topicId: z.string(), reason: z.string() })).default([]),
  /** Course program items deliberately left out of the book, with the reason. */
  programExclusions: z.array(z.object({ item: z.string(), reason: z.string() })).default([]),
  notation: z.string().default(''),
});
export type OutlineSubsection = z.infer<typeof outlineSubsectionSchema>;
export type OutlineSection = z.infer<typeof outlineSectionSchema>;
export type OutlineChapter = z.infer<typeof outlineChapterSchema>;
export type Outline = z.infer<typeof outlineSchema>;

export interface OutlineRevision {
  id: string;
  projectId: string;
  outline: Outline;
  origin: 'ai' | 'human';
  createdAt: string;
  approvedAt: string | null;
  note: string;
}

/** A section, or a chapter with its introduction and questions, that has content and is not in an outline. Its text and history are kept. */
export interface OutlineGoneNode {
  /** Id of the section or of the chapter. */
  nodeId: string;
  kind: ContentNodeKind;
  title: string;
  /** Where it stood: "1.2", or "1" for a chapter. */
  number: string;
  /** Versions of its text. 0 for a chapter with questions and no introduction. */
  versions: number;
  /** Questions placed in the chapter. 0 for a section. */
  questions: number;
}

/** What the author confirms before an outline takes the place of the approved one. Both lists empty: nothing to confirm. */
export interface OutlineLoss {
  leavesOut: OutlineGoneNode[];
  emptyChapters: { id: string; number: string; title: string }[];
}

/** A node that left the outline, with what puts it back where it was. */
export interface RemovedOutlineNode extends OutlineGoneNode {
  /** Null for a chapter. */
  section: OutlineSection | null;
  /** Its chapter without the sections, and the place of that chapter in the book. */
  chapter: OutlineChapter;
  chapterIndex: number;
  /** The sections that came before it in the chapter, the nearest first. */
  earlier: string[];
}

// ---------- Course program ----------

/** One entry of the official course program, e.g. "Serie numeriche: criteri di convergenza". */
export const programItemSchema = z.object({
  /** Stable kebab-case key, unique in the program. */
  key: z.string().regex(/^[a-z0-9-]+$/).max(80),
  title: z.string().min(1).max(300),
  /** The program's own wording for this item, kept verbatim where possible. */
  details: z.string().max(2000).default(''),
  /** Theorems or results whose proof the program or the exam format asks for. */
  proofs: z.array(z.string().max(300)).default([]),
});
export type ProgramItem = z.infer<typeof programItemSchema>;

/** How the course is examined, read from the program's "Modalità d'esame". */
export const examFormatSchema = z.object({
  written: z.boolean().default(true),
  oral: z.boolean().default(false),
  /** required: proofs are asked at the exam; some: only the listed ones; none: no proofs are asked. */
  proofs: z.enum(['required', 'some', 'none']).default('some'),
  /** Short description in the book language: parts, length, what is allowed, how it is graded. */
  summary: z.string().max(3000).default(''),
});
export type ExamFormat = z.infer<typeof examFormatSchema>;

export const programInputSchema = z.object({
  /** Program text pasted by the author (Programma, and Modalità d'esame when available). */
  text: z.string().max(60_000).default(''),
  /** Course guide page to fetch instead of, or in addition to, the text. */
  url: z.string().url().max(2000).nullable().default(null),
});
export type ProgramInput = z.infer<typeof programInputSchema>;

export interface CourseProgram {
  projectId: string;
  text: string;
  url: string | null;
  /** Text actually read (pasted text plus the fetched page), what items were parsed from. */
  sourceText: string;
  items: ProgramItem[];
  examFormat: ExamFormat;
  /** idle: nothing parsed yet; parsing: a program run is active; ready: items are usable. */
  status: 'idle' | 'parsing' | 'ready' | 'failed';
  error: string | null;
  parsedAt: string | null;
  updatedAt: string;
}

/** One finding of the alignment check between the course program and the book. */
export type AlignmentFinding =
  /** A program item no section teaches. `suggested` is where a new section would go. */
  | { kind: 'missing'; item: string; message: string; suggested: { chapterId: string; afterSectionId: string | null; title: string; objectives: string[]; depth: 'brief' | 'standard' | 'deep' } }
  /** A program item a section teaches too briefly for its exam weight. */
  | { kind: 'thin'; item: string; nodeId: string; message: string }
  /** The exam asks for a proof the section does not give. */
  | { kind: 'proof'; item: string; nodeId: string; message: string }
  /** A section, or part of one, outside the program. `whole` means the entire section is off-program. */
  | { kind: 'off-program'; nodeId: string; whole: boolean; message: string; quote: string }
  /** A section that comes before a section it depends on. */
  | { kind: 'order'; nodeId: string; message: string }
  /** A chapter without its closing exam-guide section. */
  | { kind: 'exam-guide'; chapterId: string; message: string };

export interface AlignmentReport {
  id: string;
  projectId: string;
  /** The outline revision the check read. A report on an older outline can't be applied. */
  outlineRevId: string;
  /** Per program item, the sections that teach it. */
  coverage: { item: string; nodeIds: string[] }[];
  findings: AlignmentFinding[];
  model: string;
  createdAt: string;
  /** Set when Align book used this report. */
  appliedAt: string | null;
  /** What Align book did, one line per change, in English for the author. */
  applied: string[];
  /** Sections Align book took out of the outline. Their text stays in the database, so Put back restores them. */
  removed: { nodeId: string; title: string; chapterId: string; afterSectionId: string | null; restoredAt: string | null }[];
}

// ---------- Content ----------

/**
 * Node ids are outline ids. A section's content is PoliTost Markdown in "source dialect":
 *  - numbered formulas use :::formula{key="slug" label="..."} instead of id="N.M"
 *  - formula refs use {{formula:@slug}}, section links use ref:section/<sectionId>
 *  - no "## pN |" heading; the compiler adds it from the outline title
 *  - subsection headings are "### Title"
 * The compiler in @smartbuilder/content turns this into reader Markdown.
 */
export type ContentNodeKind = 'section' | 'chapter-intro';
export type ContentOrigin = 'ai' | 'human' | 'repair';
export type ContentRevStatus = 'current' | 'proposal' | 'superseded' | 'rejected';

export interface EvidenceRef {
  /** Evidence note id from the section's packet. */
  noteId: string;
}

export interface ContentRevision {
  id: string;
  projectId: string;
  nodeId: string;
  kind: ContentNodeKind;
  markdown: string;
  origin: ContentOrigin;
  model: string | null;
  parentRevId: string | null;
  /** The revision a Restore copied, for the revision that restore made. Null on every other revision. */
  restoredFromId: string | null;
  status: ContentRevStatus;
  /** Evidence note ids the writer cited, keyed by block index within the markdown. */
  citations: Record<string, string[]>;
  createdAt: string;
  /** For AI text that was not applied by itself: why, as one sentence ("You edited this section while the AI was writing."). */
  waitReason?: string;
}

export interface EvidenceNote {
  id: string;
  /** Verbatim passage from the source. */
  quote: string;
  resourceId: string | null;
  /** 0-based page index, null when the passage could not be located. */
  page: number | null;
  verified: boolean;
  /** Short claim this note supports, written by the evidence reader. */
  claim: string;
  /**
   * Web page the quote was found on. Outside research sets it, with resourceId and page null. The section view also sets it
   * for a quote from a public linked page (ResourceLink.publicUrl), with resourceId and page kept.
   */
  url?: string;
  title?: string;
}

export interface EvidencePacket {
  id: string;
  projectId: string;
  nodeId: string;
  provider: 'notebooklm' | 'local' | 'manual' | 'web';
  query: string;
  answer: string;
  notes: EvidenceNote[];
  createdAt: string;
}

// ---------- Assets and enrichments ----------

export interface Asset {
  id: string;
  projectId: string;
  nodeId: string | null;
  /** File name inside the exported assets/ folder. */
  filename: string;
  mime: string;
  origin: 'plot' | 'structure' | 'diagram' | 'stock' | 'generated-svg' | 'imported';
  /** Plot spec for "plot", structure spec for "structure", search and source for "stock", {kind: 'drawing', engine, source, shows, family, symbols} for "generated-svg". */
  spec: unknown;
  caption: string;
  alt: string;
  checks: QuestionCheck[];
  createdAt: string;
}

export type EnrichmentKind = 'ide' | 'graph';
export interface Enrichment {
  id: string;
  projectId: string;
  nodeId: string;
  kind: EnrichmentKind;
  /** IdeSnippet or GraficoConfig from content-core. */
  payload: Record<string, unknown>;
  status: 'draft' | 'verified' | 'issue';
  checks: QuestionCheck[];
  /** Graph lint findings the author accepted ("Accept anyway"), as "code:trace" keys. They no longer fail the lint check. */
  lintAccepted: string[];
  /** The typed spec a graph was drawn from (GraphSpec in @smartbuilder/content), or null for a lab example, a graph drawn before specs were kept and a graph the author edited. */
  spec: Record<string, unknown> | null;
  /** The section revision the independent checker read when it last checked this graph, or null when it never did (or the author edited the graph since). */
  checkedRevisionId: string | null;
  /** Lint findings of this graph's payload the author has not accepted, with their "code:trace" key. Empty for a lab example. */
  lintOpen: { key: string; code: string; trace?: string; detail: string }[];
  /** Lint findings of this graph's payload that are accepted, shaped as `lintOpen`. "Stop accepting" sends their keys back. */
  lintAcceptedFindings: { key: string; code: string; trace?: string; detail: string }[];
  createdAt: string;
}

// ---------- Runs and tasks ----------

export type RunStatus = 'running' | 'pausing' | 'paused' | 'cancelling' | 'cancelled' | 'completed' | 'failed' | 'waiting';
export type TaskState = 'queued' | 'running' | 'succeeded' | 'retry_wait' | 'waiting_for_user' | 'failed' | 'interrupted' | 'cancelled' | 'skipped';

export interface RunSummary {
  id: string;
  projectId: string;
  kind: 'prepare' | 'plan' | 'generate' | 'review' | 'export' | 'regenerate' | 'research' | 'figures' | 'figure' | 'program' | 'align';
  status: RunStatus;
  createdAt: string;
  finishedAt: string | null;
  counts: Partial<Record<TaskState, number>>;
  /**
   * author: a gate or login needs the author (Continue/Skip apply).
   * quota: a provider limit; the task resumes by itself at retryAt.
   */
  waiting: { taskId: string; reason: string; action: string; kind: 'author' | 'quota'; retryAt: string | null } | null;
  /** Finished tasks that report trouble in their result. A run with warnings is complete but not a plain success. */
  warnings: { taskId: string; label: string; message: string }[];
  /**
   * What a review run was started for: chapters read in one of the review modes (`changed` is a plain review), or exercises
   * checked again. Null for other kinds and for review runs started before it was recorded. Optional so older fixtures still type.
   */
  reviewScope?: ReviewScope | null;
  /**
   * The name of the job, the same on every screen: "Fixing 39 findings", "Writing the book", "Map topics".
   * Optional so older fixtures still type. The service always sets it.
   */
  title?: string;
  /** How far the job is. Optional like title. */
  progress?: JobProgress;
  /** A regenerate run whose tasks all fix issues (Fix selected issues, Ask AI to fix, Add and fix now), not a rewrite of a selection. */
  fixesIssues?: boolean;
}

export type ReviewScope = { mode: 'changed' | 'sweep' | 'full' | 'recheck' } | { exercises: number };

export interface TaskRow {
  id: string;
  runId: string;
  kind: string;
  label: string;
  state: TaskState;
  attempts: number;
  provider: string | null;
  /** blocked: the task never ran because a task it depends on failed or was cancelled. */
  error: { message: string; action?: string; blocked?: boolean } | null;
  waitReason: string | null;
  /** The source the task works on, for the tasks that name one. */
  resourceId: string | null;
  /** For a split with AI: whether its answer replaced the file's questions. Null for other tasks and when it did not run. */
  applied: boolean | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface UsageRow {
  provider: string;
  model: string;
  role: string;
  /** Every call made, failed ones included. */
  calls: number;
  /** Calls that gave no answer, stopped calls excluded, as in ProviderUsage. */
  failed: number;
  inputTokens: number | null;
  outputTokens: number | null;
  /** Part of the input tokens that came from the provider's cache, as far as calls reported it. Null when none did. */
  cachedInputTokens: number | null;
}

/** One provider's model calls over a period, as the Connections screen shows them. */
export interface ProviderUsage {
  provider: string;
  /** Models used, the one with the most calls first. */
  models: string[];
  calls: number;
  /** Sums over the calls that reported a count, null when none did. */
  inputTokens: number | null;
  outputTokens: number | null;
  /** Share of input tokens read from the provider's cache (0 to 1), among the calls that reported it. Null when no call did, as for calls made before the count was kept. */
  cachedShare: number | null;
  /** Calls that did not give an answer, timeouts included, stopped calls excluded. */
  failed: number;
  /** Calls that ran past their time limit. */
  timeouts: number;
}

export interface UsageSummary {
  days: number;
  providers: ProviderUsage[];
  /** The same figures over every provider; `provider` is empty. */
  total: ProviderUsage;
}

// ---------- Review ----------

export type IssueSeverity = 'blocker' | 'major' | 'minor';
export type IssueStatus = 'open' | 'proposed' | 'fixed' | 'accepted' | 'dismissed';
/** Where an issue comes from. `filed`: a person filed it from outside the builder (a review of the published book, a reader's report). */
export type IssueSource = 'lint' | 'review' | 'verification' | 'program' | 'filed';

export interface ReviewIssue {
  id: string;
  projectId: string;
  nodeId: string | null;
  questionId: string | null;
  revId: string | null;
  source: IssueSource;
  severity: IssueSeverity;
  category: string;
  /** Verbatim text the issue points at, when it has one. */
  quote: string;
  /** File name of the figure the issue is about, when the program that reported it knows it. */
  figure?: string | null;
  message: string;
  suggestion: string;
  status: IssueStatus;
  /** A run that has not finished holds the issue: its fix is queued, running, paused or waiting. */
  fixing?: boolean;
  resolution: string;
  createdAt: string;
}

/** The categories of the notes Validate makes from graph findings. A graph is fixed in Extras, so the AI fix of the text never takes them. */
export const GRAPH_NOTE_CATEGORIES = ['compile:graph-lint', 'compile:graph-stale'];
export const isGraphNote = (category: string): boolean => GRAPH_NOTE_CATEGORIES.includes(category);

// ---------- Events (SSE) ----------

export interface ServiceEvent {
  seq: number;
  projectId: string | null;
  runId: string | null;
  taskId: string | null;
  type:
    | 'task.state' | 'task.progress' | 'run.state' | 'resource.state' | 'link.state'
    | 'content.saved' | 'proposal.created' | 'proposal.decided' | 'issue.created' | 'issue.updated' | 'question.updated' | 'change.decided' | 'asset.updated' | 'enrichment.updated' | 'outline.created' | 'export.ready' | 'log';
  data: Record<string, unknown>;
  createdAt: string;
}

// ---------- Errors ----------

/** Every API error body has this shape. */
export interface ApiError {
  /** details: what a screen needs to show the error, such as OutlineLoss for `confirm_approval`. */
  error: { code: string; message: string; action?: string; item?: string; details?: unknown };
}
