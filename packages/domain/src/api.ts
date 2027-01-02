// HTTP contract between apps/web and apps/service. All routes live under /api.
// Bodies are JSON unless noted. Errors use ApiError from index.ts with an HTTP status.
// Mutations require the header `x-smartbuilder: 1` (CSRF guard).
import type {
  AlignmentReport, DrawingFamily, CourseProgram, ExamFormat, ProgramInput, ProgramItem,
  Asset, BookOptions, BookOptionsPatch, ContentRevision, Enrichment, EvidencePacket, Outline, OutlineRevision, Page, PageLight, Project, RemovedOutlineNode,
  IssueSeverity, ProjectInput, ProjectSummary, Question, Resource, ResourceLink, ResourceRole, ReviewIssue, RunSummary, Settings,
  SourceIndex, TaskRow, Topic, UsageRow, UsageSummary, Role,
} from './index.ts';
import type { AiChange, DecideChangesResult } from './path.ts';
import type { AnswerResult, BookPlace, FindingAnswer, FindingDetail, FindingRow, FindingsOverview, JobPiece, JobView } from './findings.ts';
import type { QuestionDetail, QuestionFilter, QuestionList, QuestionOverview } from './questionViews.ts';
import type { SourcesState } from './coverage.ts';

export interface ProviderStatus {
  provider: string;
  label: string;
  installed: boolean;
  version: string | null;
  signedIn: boolean | null;
  models: { id: string; label: string; efforts: string[] }[];
  capabilities: { images: boolean; schema: 'native' | 'prompt' | 'none'; system: boolean };
  error: string | null;
  /** Usage windows the CLI reports. Claude Code, Codex and Antigravity do; the list is empty for the others. */
  usage: { window: string; weekly: boolean; usedPercent: number; resetsAt: string | null }[];
  /** The provider's own words when a usage window is full, else null. */
  limit: string | null;
}

export interface ConnectionsResponse {
  /** The answer is over a minute old and a new check is running, so ask again shortly. */
  refreshing: boolean;
  providers: ProviderStatus[];
  notebooklm: { installed: boolean; signedIn: boolean; account: string | null; usage: { window: string; remaining: string }[]; error: string | null; loginCommand: string };
  libreoffice: { installed: boolean; path: string | null };
  /** Which stock photo services have a key saved. */
  stock: { pixabay: boolean; pexels: boolean };
  node: string;
  dataDir: string;
}

export interface ProbeResult { ok: boolean; ms: number; detail: string }

/** One manuscript section as the editor needs it. */
export interface SectionView {
  chapterId: string;
  sectionId: string;
  title: string;
  current: ContentRevision | null;
  proposal: ContentRevision | null;
  evidence: EvidencePacket | null;
  issues: ReviewIssue[];
  /** Compiled reader Markdown for this section, with final numbers. */
  compiled: string;
  /** What unfinished jobs do in this section. */
  jobs?: SectionJob[];
  /** Rewrites the author asked for here that ended with no new text. */
  withoutText?: RewriteWithoutText[];
  /** How many versions the History has. */
  versions?: number;
}

/** The work of an unfinished job in one section or chapter introduction. */
export interface SectionJob {
  runId: string;
  /** now: the AI works on it. queued: it waits for its turn. */
  state: 'now' | 'queued';
  /** The findings it fixes: their passages are locked until it ends. */
  issueIds: string[];
  /** The passage it rewrites, when only one was asked for. */
  selection: string | null;
}

/** A rewrite that changed nothing, with what was asked, so the author can ask again in other words. */
export interface RewriteWithoutText {
  taskId: string;
  runId: string;
  instruction: string;
  /** The passage it was asked for, or null for the whole section. */
  selection: string | null;
  /** Why nothing changed, as full sentences ready to show. */
  message: string;
}

/** A revision in the History list, with what its figure action did when it changed one figure. */
export interface HistoryRevision extends ContentRevision {
  figureNote: string | null;
}

/** A section in a list of sections: what the list shows, without the text. */
export interface SectionEntry {
  sectionId: string;
  title: string;
  /** The section has a current revision. */
  drafted: boolean;
  /** An AI proposal waits for the author. */
  proposal: boolean;
  /** Open and proposed issues on the section. */
  openIssues: number;
  /** The outline allows outside material for this section. */
  outside?: true;
  /** An unfinished job works on the section now, or will. */
  job?: SectionJob['state'];
  /** Passages the AI changed that the author has not kept or undone. Left out when there are none. */
  changes?: number;
}

export interface ChapterEntry {
  chapterId: string;
  number: number;
  title: string;
  hasIntro: boolean;
  /** Some of the chapter's text is not blank, so the export holds the chapter. */
  hasText: boolean;
  /** What the list shows for the introduction, when there is something to show. */
  intro?: Partial<Pick<SectionEntry, 'proposal' | 'openIssues' | 'job' | 'changes'>>;
  sections: SectionEntry[];
}

/** The chapters and sections of a book without their text. A screen that shows the text of a section asks for that section. */
export interface BookContents {
  chapters: ChapterEntry[];
  /** The number the reader shows for each formula key of the book ("decibel" → "1.11"). */
  formulaNumbers: Record<string, string>;
}

/** A figure the current text of the book shows, one for each image block. */
export interface PlacedFigure {
  /** The section, or the chapter for its introduction. */
  nodeId: string;
  /** The image block, counted as the editor counts blocks. */
  block: number;
  filename: string;
  /** The number the reader shows, when the figure has one. */
  number: string | null;
}

/** Where a validation finding sits in the app: a section (or chapter introduction) or a question. */
export type ReportTarget = { nodeId: string } | { questionId: string; kind: 'exam' | 'exercise' };
/** File ids resolved to the names the author knows, for the files the report mentions. */
export interface ReportFile { label: string; target?: ReportTarget }

export interface ValidationReport {
  ok: boolean;
  errors: { file: string; message: string }[];
  warnings: { file: string; message: string }[];
  lint: { file: string; rule: string; message: string; line?: number }[];
  files?: Record<string, ReportFile>;
  /** What the check left in Review: its findings that wait there for an answer, how many of them must be fixed, how many are in a generated file, where no section or question can be fixed, and how many already have the author's answer. Set by Validate. */
  review?: { toAnswer: number; mustFix: number; noPlace: number; answered?: number };
  /** The version of the book format the exported file is written in, such as "1.5". Missing in a Validate report and in exports made before it was recorded. */
  format?: string;
}

export interface ExportRow { id: string; createdAt: string; approved: boolean; sha256: string; size: number; report: ValidationReport; filename: string }

// ---------- Export ----------

/** A section, chapter introduction or question that is not in the book as the latest final export had it. */
export interface ExportChange {
  /** The node id of the section or introduction, the question id, or 'outline' for the titles and order of the outline. */
  id: string;
  kind: 'section' | 'intro' | 'question' | 'outline';
  /** "1.2" for a section, "1" for an introduction, the question's own number or ''. */
  number: string;
  title: string;
  /** Who made the latest change of the text: a model, the author, or the builder's own code. Null, like `at`, when the text was not written to since the export. */
  by: 'ai' | 'author' | 'builder' | null;
  at: string | null;
  model: string | null;
  /** Why the AI changed it, when the change was recorded. `report`: a finding filed from the published book. */
  reason: 'report' | 'fix' | 'rewrite' | 'read-again' | 'agent' | null;
  /** Passages that differ. For a question, the parts (statement, hint, solution) that differ. */
  passages: number;
  /** The export did not have it, or had no text for it. */
  added: boolean;
  /** The export has it and the book no longer does. */
  removed: boolean;
  /** A question that was in another chapter at the export. */
  moved: boolean;
  /** The first words of a question's statement; '' for a section. */
  excerpt: string;
}

/** Before and after of one ExportChange. Markdown source. No parts when only its place changed, or when its text was deleted. */
export interface ExportChangeText { parts: { field: 'statement' | 'hint' | 'solution' | null; before: string; after: string }[] }

/** What the Export screen shows first: counts, and the titles of what changed. No text, no report. */
export interface ExportOverview {
  /** Chapters with text, and their sections: what goes into the book file. */
  chapters: number;
  sections: number;
  exercises: number;
  examQuestions: number;
  /** Questions listed in Write that the book leaves out, because they belong to none of its chapters. */
  questionsLeftOut?: number;
  findings: { fixed: number; dismissed: number; accepted: number; unanswered: number };
  outlineApproved: boolean;
  exports: number;
  latest: (Pick<ExportRow, 'id' | 'createdAt' | 'filename' | 'size' | 'approved'>) | null;
  lastFinal: { id: string; createdAt: string } | null;
  changed: ExportChange[];
}


/** What a figure in a section is, for the figure dialog. */
export type FigureKindName = 'drawing' | 'photo' | 'image' | 'plot' | 'structure' | 'diagram';

export interface FigureDetails {
  assetId: string;
  filename: string;
  kind: FigureKindName;
  /** The caption without the number; the compiler adds "Fig. 4.3". */
  caption: string;
  alt: string;
  /** When this picture was made: drawn, rendered, uploaded or fetched. */
  createdAt: string;
  /** For a figure drawn from source code; null for every other kind. */
  drawing: { shows: string; engine: 'typst' | 'schemdraw'; source: string; family: DrawingFamily } | null;
  /** The section text the figure was read from. Every change of it sends this back and is refused with 409 when the text moved on. */
  headRevId: string;
  /** The redraw of this figure that is still running, if any. */
  redrawRunId: string | null;
}

/** A photo the stock search found. The picture itself comes from `GET /api/projects/:id/figure-photos/:searchId/:index`. */
export interface PhotoCandidate { index: number; provider: 'commons' | 'pixabay' | 'pexels'; author: string; license: string | null; pageUrl: string }

/** Route table. `params` are path params, `body` is the JSON body, `res` is the response. */
export interface Api {
  'GET /api/health': { res: { ok: true; version: string; dataDir: string } };
  'POST /api/shutdown': { res: { ok: true } };

  'GET /api/settings': { res: Settings };
  'PUT /api/settings': { body: Partial<Settings>; res: Settings };
  /** Answers at once with the last check. `fresh=1` waits for a new one, and needs the header `x-smartbuilder: 1`. */
  'GET /api/connections': { res: ConnectionsResponse };
  /** Model calls of the last `days` days (default 30) per provider, from the usage the builder recorded. */
  'GET /api/usage': { res: UsageSummary };
  'POST /api/connections/probe': { body: { role: Role }; res: ProbeResult };
  'PUT /api/stock-keys': { body: { pixabay?: string | null; pexels?: string | null }; res: { pixabay: boolean; pexels: boolean } };

  'GET /api/projects': { res: ProjectSummary[] };
  'POST /api/projects': { body: ProjectInput; res: Project };
  'GET /api/projects/:id': { res: ProjectSummary };
  'PATCH /api/projects/:id': { body: Partial<Omit<ProjectInput, 'options'>> & { options?: BookOptionsPatch }; res: Project };
  'POST /api/projects/:id/archive': { res: Project };
  'POST /api/projects/:id/unarchive': { res: Project };
  'DELETE /api/projects/:id': { res: { ok: true } };

  /** multipart/form-data: file (repeatable), role. `duplicate` marks a file whose content the book already had: its existing row is returned. */
  'POST /api/projects/:id/resources': { res: (Resource & { duplicate: boolean })[] };
  'POST /api/projects/:id/resources/url': { body: { url: string; role: ResourceRole }; res: Resource & { duplicate: boolean } };
  'GET /api/projects/:id/resources': { res: Resource[] };
  'PATCH /api/resources/:rid': { body: { role?: ResourceRole; included?: boolean }; res: Resource };
  /** The questions read from the source are removed, except those the author edited or a chapter uses, which stay as the author's own. */
  'DELETE /api/resources/:rid': { res: { ok: true; removedQuestions: number; keptQuestions: number } };
  /** Asks the bulk model where the sessions and exercises of one exam file start. Starts a prepare run; the answer replaces the file's questions only when it is valid. */
  'POST /api/resources/:rid/split': { res: RunSummary };
  'GET /api/resources/:rid/pages': { res: PageLight[] };
  /**
   * Reads pages with the vision model in the background and returns the page list. Without pages: every page whose text is
   * garbled or missing and that has no transcription yet, plus the ones whose reading failed. With pages (0-based): those,
   * read again even if they have a transcription. Refused for a file left out of the book. `resource.state` events follow.
   */
  'POST /api/resources/:rid/pages/read': { body: { pages?: number[] }; res: PageLight[] };
  'GET /api/resources/:rid/pages/:idx': { res: Page };
  /** PNG of the page. Query: scale (default 1.5), highlight (text to mark). */
  'GET /api/resources/:rid/pages/:idx/image': { res: Blob };
  'POST /api/resources/:rid/pages/:idx/transcribe': { res: Page };
  'GET /api/resources/:rid/index': { res: SourceIndex | null };

  /**
   * Links found in the book's files (PDF, Word and PowerPoint), ordered by file, page and position. Files read before links
   * were found are scanned now, on this computer, without a model. Nothing is opened on the web.
   */
  /** What the builder got from every source, as counts, and where Map topics stands. */
  'GET /api/projects/:id/sources/state': { res: SourcesState };
  /** Leaves unread pages out, so the builder stops asking about them, or takes them back. Without `pages`: every page of the file that needs the author. */
  'POST /api/resources/:rid/pages/leave-out': { body: { pages?: number[]; out: boolean }; res: { ok: true } };
  'GET /api/projects/:id/links': { res: ResourceLink[] };
  /** Finds the links of one file again. Links already read keep their state and source. */
  'POST /api/resources/:rid/links/scan': { res: ResourceLink[] };
  /** ticked false on a read link removes the source read from it and sets it back to found. public changes whether the references show its address. */
  'PATCH /api/links/:lid': { body: { ticked?: boolean; public?: boolean }; res: ResourceLink };
  /**
   * Opens links in the background and returns them in state reading; `link.state` events follow. Without linkIds: every
   * ticked link that is found, unreadable or failed. With linkIds: those links, ticked on the way, in any state but reading
   * and read. An unreadable address is first read from the page image with the vision model.
   */
  'POST /api/projects/:id/links/read': { body: { linkIds?: string[]; resourceIds?: string[] }; res: ResourceLink[] };
  /** Reads the archived copy of a dead link, in the background. */
  'POST /api/links/:lid/archive': { res: ResourceLink };
  /** The author's choice for the document a cover page offers, done in the background. Choosing again replaces the source. */
  'POST /api/links/:lid/document': { body: { choice: 'named' | 'whole' | 'none' }; res: ResourceLink };
  /** multipart/form-data: one file (PDF, Word, PowerPoint or Markdown), the author's saved copy of the page. Read in the background. */
  'POST /api/links/:lid/file': { res: ResourceLink };

  'GET /api/projects/:id/topics': { res: Topic[] };
  'PATCH /api/topics/:tid': { body: Partial<Pick<Topic, 'name' | 'priority' | 'description'>>; res: Topic };

  /** examSessions: the exam sessions of the book's questions, for "appears in N of M". The service always sets it. */
  'GET /api/projects/:id/outline': { res: { current: OutlineRevision | null; history: Pick<OutlineRevision, 'id' | 'createdAt' | 'origin' | 'approvedAt'>[]; examSessions?: number } };
  /** typing: a save made while the author types. It takes the place of the one before it, so the history keeps one version per sitting. */
  'PUT /api/projects/:id/outline': { body: { outline: Outline; baseRevId: string | null; typing?: boolean }; res: OutlineRevision };
  /**
   * confirmed: ids the author agreed to, of written sections and chapters the outline leaves out and of its chapters without
   * sections. While one is missing the answer is 409 `confirm_approval`, with an OutlineLoss in `details`.
   */
  'POST /api/projects/:id/outline/approve': { body: { revId: string; confirmed?: string[] }; res: OutlineRevision };
  /** What has content and is not in the latest outline, in the order of the book it was in. */
  'GET /api/projects/:id/outline/removed': { res: RemovedOutlineNode[] };

  /** Starts a run. kind=prepare: extract+map; plan: outline; generate: draft everything in scope. */
  'POST /api/projects/:id/runs': { body: { kind: RunSummary['kind']; scope?: { chapterIds?: string[]; nodeIds?: string[]; questionIds?: string[]; generatedQuestions?: boolean; reviewMode?: 'full' | 'recheck'; sweep?: boolean; missingOnly?: boolean } }; res: RunSummary };
  'GET /api/projects/:id/runs': { res: RunSummary[] };
  'GET /api/runs/:runId': { res: RunSummary & { tasks: TaskRow[]; usage: UsageRow[] } };
  'POST /api/runs/:runId/pause': { res: RunSummary };
  'POST /api/runs/:runId/resume': { res: RunSummary };
  'POST /api/runs/:runId/cancel': { res: RunSummary };
  'POST /api/runs/:runId/retry': { body: { taskIds?: string[] }; res: RunSummary };
  /** Resolve a waiting_for_user task (gates, logins). */
  'POST /api/tasks/:taskId/resolve': { body: { decision: 'continue' | 'skip' }; res: TaskRow };

  'GET /api/projects/:id/contents': { res: BookContents };
  'GET /api/projects/:id/placed-figures': { res: PlacedFigure[] };
  'GET /api/projects/:id/sections/:nodeId': { res: SectionView };
  /** Saves a human edit. 409 when baseRevId is not the current revision. */
  'PUT /api/projects/:id/sections/:nodeId': { body: { markdown: string; baseRevId: string | null }; res: SectionView };
  'GET /api/projects/:id/sections/:nodeId/history': { res: HistoryRevision[] };
  /** `headRevId`: the text the author wants to replace. With it the restore is refused when the section has another one by now. */
  'POST /api/projects/:id/sections/:nodeId/restore': { body: { revId: string; headRevId?: string }; res: SectionView };
  'POST /api/projects/:id/sections/:nodeId/regenerate': { body: { instruction?: string; selection?: string }; res: RunSummary };
  'POST /api/projects/:id/sections/:nodeId/research': { res: RunSummary };
  'POST /api/projects/:id/sections/:nodeId/figures': { res: RunSummary };
  /** The figure the section's current text shows through this asset. 404 when the text does not show it. */
  'GET /api/projects/:id/sections/:nodeId/figures/:assetId': { res: FigureDetails };
  /** Saves the caption and, for a drawing, what it shows (which does not change the picture). */
  'PATCH /api/projects/:id/sections/:nodeId/figures/:assetId': { body: { baseRevId: string; caption?: string; alt?: string; shows?: string }; res: SectionView };
  /** Compiles edited source. When it compiles, the figure shows the new drawing; otherwise 422 with the compiler's message and nothing changes. */
  'POST /api/projects/:id/sections/:nodeId/figures/:assetId/render': { body: { baseRevId: string; source: string }; res: SectionView };
  /** Starts a task that asks the illustrator for a new drawing from the one-line instruction. An edited `shows` (the description) is saved on the new drawing. */
  'POST /api/projects/:id/sections/:nodeId/figures/:assetId/redraw': { body: { baseRevId: string; instruction: string; shows?: string }; res: RunSummary };
  /** multipart/form-data: file (PNG, JPEG, SVG or WebP, up to 2 MB), baseRevId. The figure becomes an uploaded image and its drawing source is dropped. */
  'POST /api/projects/:id/sections/:nodeId/figures/:assetId/replace': { res: SectionView };
  /** Takes the figure out of the text. Its picture stays in the section history. */
  'POST /api/projects/:id/sections/:nodeId/figures/:assetId/remove': { body: { baseRevId: string; /** The figure block to remove, counted as the editor counts blocks. */ block: number }; res: SectionView };
  /** Inserts a drawing after block `afterBlock` once the illustrator has drawn it: starts a task. */
  'POST /api/projects/:id/sections/:nodeId/figures/draw': { body: { baseRevId: string; afterBlock: number; description: string; caption: string }; res: RunSummary };
  /** multipart/form-data: file (PNG, JPEG, SVG or WebP, up to 2 MB), baseRevId, afterBlock, caption. */
  'POST /api/projects/:id/sections/:nodeId/figures/upload': { res: SectionView };
  /** Searches Wikimedia Commons and the stock services the author added a key for. */
  'POST /api/projects/:id/figure-photos/search': { body: { query: string }; res: { searchId: string; photos: PhotoCandidate[] } };
  /** A preview picture of one search result. */
  'GET /api/projects/:id/figure-photos/:searchId/:index': { res: Blob };
  /** Inserts one search result after block `afterBlock`, with the credit line of its service in the caption. */
  'POST /api/projects/:id/sections/:nodeId/figures/photo': { body: { baseRevId: string; afterBlock: number; searchId: string; index: number; caption: string }; res: SectionView };

  /** headRevId: the current revision the author saw the proposal against; accept is refused with 409 if it changed. */
  'POST /api/projects/:id/sections/:nodeId/proposal': { body: { action: 'accept' | 'reject'; revId: string; headRevId: string | null }; res: SectionView };
  /** Compiled reader Markdown for the chapter (preview). */
  'GET /api/projects/:id/chapters/:chapterId/preview': { res: { markdown: string; number: number; assets: Record<string, string> } };

  'GET /api/projects/:id/questions': { res: Question[] };
  'POST /api/projects/:id/questions': { body: Partial<Question>; res: Question };
  'PATCH /api/questions/:qid': { body: Partial<Question> & { rev: number }; res: Question };
  'DELETE /api/questions/:qid': { res: { ok: true } };
  'POST /api/questions/:qid/verify': { res: RunSummary };
  /** Counts only: per tab, per chapter and topic, and of what needs a look. */
  'GET /api/projects/:id/questions/overview': { res: QuestionOverview };
  /** Query: QuestionFilter, offset, limit (default 25, at most 100). In the order of the files, or of writing. */
  'GET /api/projects/:id/questions/list': { res: QuestionList };
  /** One question in full. Query: the QuestionFilter it was opened from, for the previous and the next one. */
  'GET /api/questions/:qid': { res: QuestionDetail };
  /** Reads questions again from the pages of their files and checks them. Never one the author edited, nor one a job is already reading. */
  'POST /api/projects/:id/questions/read-again': { body: { questionIds?: string[]; filter?: QuestionFilter }; res: RunSummary };

  'GET /api/projects/:id/assets': { res: Asset[] };
  /** Raw asset bytes. */
  'GET /api/assets/:assetId/file': { res: Blob };
  'POST /api/projects/:id/assets': { res: Asset };
  'GET /api/projects/:id/enrichments': { res: Enrichment[] };
  'PATCH /api/enrichments/:eid': { body: { payload?: Record<string, unknown>; acceptLint?: boolean | string[]; stopAccepting?: string[] }; res: Enrichment };
  'DELETE /api/enrichments/:eid': { res: { ok: true } };

  /** The course program; null fields until the author saves one. */
  'GET /api/projects/:id/program': { res: CourseProgram | null };
  /** Save pasted text and/or a course guide URL and start a `program` run that reads it into items. With `read: false` nothing is sent and no run starts: Map topics reads the program with the sources. With `existing: true`, here and on the items, the save edits the program the author sees: it is refused (`program_removed`) when that program was removed, instead of creating it again. */
  'PUT /api/projects/:id/program': { body: ProgramInput & { read?: boolean; existing?: boolean; base?: ProgramInput }; res: { program: CourseProgram; run: RunSummary | null } };
  /** Replace the parsed items and exam format after the author edited them. Keys must stay unique. */
  'PUT /api/projects/:id/program/items': { body: { items: ProgramItem[]; examFormat: ExamFormat; existing?: boolean; base?: { items: ProgramItem[]; examFormat: ExamFormat } }; res: CourseProgram };
  'DELETE /api/projects/:id/program': { res: { ok: true } };
  /** Latest alignment report, or null when the book was never checked. */
  'GET /api/projects/:id/alignment': { res: AlignmentReport | null };
  /** Start an `align` run that checks the book against the program and stores a report. */
  'POST /api/projects/:id/alignment/check': { res: RunSummary };
  /**
   * Start an `align` run that applies a report: adds missing sections and exam guides to the outline and writes them,
   * removes or marks off-program sections (BookOptions.offProgram), and fixes thin coverage and missing proofs through the
   * issue-fix flow. `findings` are indexes into report.findings; empty means all.
   */
  'POST /api/projects/:id/alignment/apply': { body: { reportId: string; findings?: number[] }; res: RunSummary };
  /** Put a section that Align book removed back into the outline where it was, with its text. */
  'POST /api/projects/:id/alignment/restore': { body: { reportId: string; nodeId: string }; res: AlignmentReport };

  /**
   * What the AI changed, newest first. Query: state (default new), runId, nodeId, questionId, issueId, offset, limit (default 25, at most 100).
   */
  'GET /api/projects/:id/changes': { res: { total: number; items: AiChange[] } };
  /** Undo puts the passage back as it was and opens its findings again. Keep only takes the mark away. `runId` means every new change of that job, and `until` (the `createdAt` of the newest change on screen) leaves out later ones. */
  'POST /api/projects/:id/changes/decide': { body: { action: 'undo' | 'keep'; ids?: string[]; runId?: string; until?: string }; res: DecideChangesResult };

  /** The Review screen: counts and groups, no list and no text. */
  'GET /api/projects/:id/findings': { res: FindingsOverview };
  /** Findings of one tab, in the order of the book. Query: tab (default answer), kind, severity, source, status, offset, limit (default 25, at most 100). */
  'GET /api/projects/:id/findings/list': { res: { total: number; items: FindingRow[] } };
  'GET /api/findings/:iid': { res: FindingDetail };
  /** One answer for the findings named, or for every finding of a kind that waits for an answer. A fix joins the fix job that is going. */
  'POST /api/projects/:id/findings/answer': { body: { answer: FindingAnswer; ids?: string[]; kind?: string }; res: AnswerResult };
  /** Where questions are, by id, for a list that only knows their ids. Query: ids, separated by commas, at most 100. */
  'GET /api/projects/:id/question-places': { res: Record<string, BookPlace> };
  /** The page of a job, counted in findings, sections or steps. */
  'GET /api/runs/:runId/job': { res: JobView };
  /** More pieces of a job. Query: part (now, failed, next or done), offset, limit (default 25, at most 100). */
  'GET /api/runs/:runId/pieces': { res: { total: number; items: JobPiece[] } };

  'GET /api/projects/:id/issues': { res: ReviewIssue[] };
  /** Open and proposed issues of the text whose quote changed or left its section, by issue id. An issue whose quote is still there is not listed. */
  'GET /api/projects/:id/issues/quotes': { res: Record<string, 'changed' | 'gone'> };
  /** File a finding on a section or chapter introduction. The quote must lie inside one block of its current text. */
  'POST /api/projects/:id/issues': { body: { nodeId: string; quote: string; message: string; suggestion?: string; severity?: IssueSeverity }; res: ReviewIssue };
  'PATCH /api/issues/:iid': { body: { status: ReviewIssue['status']; resolution?: string }; res: ReviewIssue };
  /** Ask the writer for proposals fixing the selected issues. */
  'POST /api/projects/:id/issues/fix': { body: { issueIds: string[] }; res: RunSummary };

  'POST /api/projects/:id/validate': { res: ValidationReport };
  'POST /api/projects/:id/validate/fix': { res: RunSummary };
  'POST /api/projects/:id/exports': { body: { approved: boolean }; res: ExportRow };
  'GET /api/projects/:id/exports': { res: ExportRow[] };
  'GET /api/exports/:exportId/download': { res: Blob };
  'GET /api/projects/:id/export-overview': { res: ExportOverview };
  'GET /api/projects/:id/export-overview/:itemId': { res: ExportChangeText };

  /** Server-sent events. Query: projectId (optional). Header Last-Event-ID resumes. */
  'GET /api/events': { res: never };
}
