// Prompt templates. Instructions are in English; generated book text is always in the book language.
// Bump PROMPT_VERSION when a template changes meaning, so cached results can be told apart.
import { z } from 'zod';
import { ALLOWED_FUNCTIONS, guardRules, langOf, parseLabel, PATCH_MARK, parsePatchAnswer, rewriteLatexNames, sanitizeModelValue, type ParsedPatch } from '@smartbuilder/content';
import { FIGURE_KINDS, SUBJECT_PROFILES, subjectProfileOf, type ExamFormat, type FigureKind, type ProgramItem, type SubjectProfile } from '@smartbuilder/domain';
import { META_SEPARATOR, bodyFormatRule, bodyParser } from '../llm/body.ts';
import { codeString, describeIssues, dropOptionalNulls, fillAbsentNulls, rawJsonSchema, toProviderSchema } from '../llm/schema.ts';
import { figureSchemaFor } from '../figures/materialize.ts';
import { plotCorrectionSchema } from '../figures/plotRequest.ts';

export const PROMPT_VERSION = 29;

const LANGUAGE_NAMES: Record<string, string> = { it: 'Italian', en: 'English', fr: 'French', de: 'German', es: 'Spanish', pt: 'Portuguese' };
export const languageName = (code: string) => LANGUAGE_NAMES[code] ?? code;

/**
 * The line a proof the exam asks for opens with: a proof box whose title the reader shows after the word, "Dimostrazione
 * richiesta all'esame".
 */
export const proofMark = (language: string) => (language === 'it' ? ':::proof{title="richiesta all\'esame"}' : ':::proof{title="asked at the exam"}');

/** How chapter text writes definitions, theorems, proofs, examples, typical mistakes and remarks: as boxes (content format 1.3). */
function boxRules(language: string) {
  const it = language === 'it';
  const example = it
    ? `:::definition{title="palla aperta"}
Siano $x_0 \\in \\mathbb{R}^n$ e $r > 0$. La **palla aperta** di centro $x_0$ e raggio $r$ è l'insieme
$$B_r(x_0) = \\{x \\in \\mathbb{R}^n : \\|x - x_0\\| < r\\}$$
:::

La palla aperta è il modo di dire «vicino a $x_0$» in più variabili.

:::theorem{title="di Weierstrass"}
Sia $K \\subset \\mathbb{R}^n$ chiuso e limitato e sia $f : K \\to \\mathbb{R}$ continua. Allora $f$ ha massimo e minimo su $K$.
:::

:::proof
Si prende una successione massimizzante in $K$ e se ne estrae una sottosuccessione convergente, …
:::`
    : `:::definition{title="open ball"}
Let $x_0 \\in \\mathbb{R}^n$ and $r > 0$. The **open ball** with centre $x_0$ and radius $r$ is the set
$$B_r(x_0) = \\{x \\in \\mathbb{R}^n : \\|x - x_0\\| < r\\}$$
:::

The open ball is how one says "near $x_0$" in several variables.

:::theorem{title="Weierstrass"}
Let $K \\subset \\mathbb{R}^n$ be closed and bounded and $f : K \\to \\mathbb{R}$ continuous. Then $f$ has a maximum and a minimum on $K$.
:::

:::proof
Take a maximising sequence in $K$ and extract a convergent subsequence, …
:::`;
  const solved = it
    ? `:::example{title="limite notevole riscalato"}
Si calcoli $\\lim_{x \\to 0} \\frac{\\sin 3x}{x}$.

:::solution
Si scrive $\\frac{\\sin 3x}{x} = 3 \\cdot \\frac{\\sin 3x}{3x}$ e si pone $t = 3x$, …
:::
:::`
    : `:::example{title="a rescaled standard limit"}
Compute $\\lim_{x \\to 0} \\frac{\\sin 3x}{x}$.

:::solution
Write $\\frac{\\sin 3x}{x} = 3 \\cdot \\frac{\\sin 3x}{3x}$ and set $t = 3x$, …
:::
:::`;
  const plain = it ? '"Metodo", "Cosa chiede l\'esame", "Errori tipici" as the heading of a list' : '"Method", "What the exam asks", "Common mistakes" as the heading of a list';
  return `- Definitions, theorems, proofs, examples, typical mistakes and remarks are boxes. A box opens with a line ":::kind" or ":::kind{attributes}" alone on its line, holds the statement, and closes with a line ":::" alone on its line:
${example}
- The six kinds are definition, theorem, proof, example, mistake (a typical mistake) and remark. A proposition, a corollary or a lemma is a theorem with kind="proposition", kind="corollary" or kind="lemma", e.g. :::theorem{kind="lemma" title="${it ? 'di Gronwall' : 'Gronwall'}"}. A worked example is an example.
- title is optional: the name of the statement only (${it ? '"di Weierstrass", "palla aperta", "limite notevole"' : '"Weierstrass", "open ball", "standard limit"'}), plain text with inline $...$ math, no double quotes (write « » instead). The box shows its kind and number itself, so never write the kind word ("${it ? 'Teorema' : 'Theorem'}"), a number or a bold label in the title or at the start of the box.
- A box holds the statement and nothing else: the hypotheses and the thesis, the definition, the example with its full solution, the mistake and why it is wrong. Motivation, intuition and comments go in ordinary paragraphs before or after it. Inside a box: paragraphs, lists, display math and formula blocks. A figure block goes after the box, never inside it. Never a heading, a table or another box inside a box, never an empty box, and every box closes before the next ### heading.
- A proof box follows the theorem box it proves, with only a blank line between them.
- A worked example, a worked computation included, is an :::example box that states the problem first, with every given value and object and the question, and ends with the worked solution in a :::solution block: a line ":::solution" alone on its line, the solution, a line ":::" that closes the solution and the line ":::" that closes the example:
${solved}
- The statement holds no step of the solution, and the solution uses no given value the statement leaves out. A specific case the text works out step by step, however short, such as a count, a balance or a check on given data, is a worked example in its own :::example box, never a paragraph of running text. Only an example with nothing to work out, such as one instance that shows what a definition means, has no :::solution block. Only an example has a :::solution block, and at most one.
- Other labels stay bold at the start of a paragraph, without a box: ${plain}.
- The builder numbers the boxes per chapter, so never cite a statement by its number; name it instead (${it ? '"il teorema di Weierstrass"' : '"the Weierstrass theorem"'}).`;
}

/**
 * The writing rules every content-producing prompt shares. Each rule prevents a defect seen in earlier books. Section text
 * (`section`) writes statements as boxes; exercise text has no boxes and keeps the bold labels.
 */
export function formatRules(language: string, kind: 'section' | 'exercise' = 'section') {
  const lang = languageName(language);
  const label = language === 'it' ? '**Teorema** (di Weierstrass)' : '**Theorem** (Weierstrass)';
  const statements = kind === 'section'
    ? boxRules(language)
    : `- Write statement labels (${language === 'it' ? 'Definizione, Teorema, Esempio, Errore tipico, ...' : 'Definition, Theorem, Example, Common mistake, ...'}) without numbers, e.g. ${label}. The builder numbers them per chapter, so never cite a statement by its number; name it instead.`;
  return `OUTPUT FORMAT: PoliTost source Markdown. Follow every rule; the text is parsed by a strict parser.
- Write all reader-facing text in ${lang}. Keep the syntax below exactly as shown (attribute names stay in English).
- Paragraphs are separated by one blank line. Subsection headings use "### Title" only. Never use #, ## or ####.
- Inline math always inside $...$, display math inside $$...$$ on its own lines. Every mathematical symbol, Greek letter, arrow, inequality or set symbol goes inside math; never write Δ, θ, ≤, →, ∈, ∞ as plain text.
- LaTeX must compile with KaTeX: use \\lim_{x\\to 0}, \\frac{}{}, \\sqrt{}, \\mathbb{R}, \\operatorname{dom}, \\left( \\right). No \\begin{align}; use \\begin{aligned} inside $$ when you need several aligned lines. Matrices use \\begin{pmatrix} or \\begin{bmatrix}.
- Important numbered formulas use a formula block, with a short unique kebab-case key and a label in ${lang}:
:::formula{key="limite-notevole-seno" label="Limite notevole del seno"}
$$\\lim_{x\\to 0}\\frac{\\sin x}{x} = 1$$
:::
- A symbol or formula inside a label goes in $...$, with no braces after a command: ${language === 'it' ? '"Relazione tra $K_p$ e $K_c$", "Norma in $\\mathbb R^3$"' : '"Relation between $K_p$ and $K_c$", "Norm in $\\mathbb R^3$"'}.
- Refer to a numbered formula with {{formula:@its-key}}, with a space before and after. Only reference keys that exist in this text or in the list of known keys you are given.
- Link to another section with [testo](ref:section/<sectionId>) using the section ids you are given. No external links.
${statements}
- Bold with **word**, with a space or punctuation outside the asterisks. Never leave an unmatched **.
- Lists with "- " or "1. ". Markdown tables are forbidden (the reader cannot show them): turn tabular data into a list or prose. The one exception is a truth table or a small table of values, which you write as a KaTeX array in display math, with | for column rules, \\\\ at the end of each row and \\hline under the header:
$$
\\begin{array}{cc|c}
A & B & A \\cdot B \\\\
\\hline
0 & 0 & 0 \\\\
0 & 1 & 0 \\\\
1 & 0 & 0 \\\\
1 & 1 & 1
\\end{array}
$$
- Units go inside math in upright type, with a thin space after the number and the usual SI prefixes: $5\\,\\mathrm{m/s}$, $10\\,\\mathrm{k\\Omega}$, $2\\,\\mu\\mathrm{F}$. No code fences, no HTML, no images except the figure blocks described below.
- Never end a paragraph with ":" unless a formula, a display math block or a list follows immediately.
- Never write about the writing process, the sources, the prompt or yourself ("ecco", "ho riscritto", "di seguito", "here is", "as requested", "nota:", summaries of what you did). Write only the book.`;
}

// ---------- topic map ----------

export const topicsSchema = z.object({
  topics: z.array(z.object({
    key: z.string().describe('kebab-case id, unique'),
    name: z.string(),
    aliases: z.array(z.string()),
    description: z.string(),
    prerequisites: z.array(z.string()).describe('keys of other topics'),
    sources: z.array(z.object({ resource: z.string().describe('resource label like R1'), pageFrom: z.number().int(), pageTo: z.number().int() })),
  })),
});

export function topicsPrompt(p: { subject: string; language: string; goals: string; indexes: string }) {
  return {
    system: `You build the topic map of a university course from the tables of contents of its sources. You merge duplicates across sources and keep each topic small enough to be taught in one section (roughly 3-10 pages of a textbook). Topic names are in ${languageName(p.language)}.`,
    prompt: `Course: ${p.subject}
Author's goals: ${p.goals || '(none given)'}

Source indexes (resource label, then entries "level | title | first page" with 1-based pages; "inferred" means reconstructed from page headings):
${p.indexes}

Return every topic the course covers. For each: a kebab-case key, the name, aliases used by other sources, a one-sentence description, prerequisite topic keys, and the page ranges (1-based, inclusive) where each source treats it. Order topics in a sensible teaching order. Do not invent topics the sources do not cover.`,
  };
}

// ---------- index inference for sources without bookmarks ----------

export const inferredIndexSchema = z.object({
  entries: z.array(z.object({ title: z.string(), level: z.number().int().min(1).max(3), page: z.number().int().min(1) })),
});

export function inferIndexPrompt(p: { filename: string; heads: string }) {
  return {
    system: 'You reconstruct the table of contents of a document from the first lines of each page. Keep the original wording and language of the titles.',
    prompt: `Document: ${p.filename}
First lines of each page ("page N:" is 1-based):
${p.heads}

Return the chapter (level 1), section (level 2) and, where clear, subsection (level 3) headings with the page where each starts. Skip running headers, page numbers and exercise numbers.`,
  };
}

// ---------- question classification ----------

export const classifySchema = z.object({
  items: z.array(z.object({
    id: z.string(),
    topics: z.array(z.string()).describe('topic keys, most relevant first'),
    difficulty: z.enum(['facile', 'medio', 'difficile']),
  })),
});

export function classifyPrompt(p: { topics: string; questions: string }) {
  return {
    system: 'You map exercises and exam questions to the topics they test. A question can test several topics; list the main one first. Use only the given topic keys.',
    prompt: `Topics (key: name):
${p.topics}

Questions (id, then the text; the math may be garbled by PDF extraction, read through it):
${p.questions}

For every question id, return its topic keys and a difficulty (facile, medio, difficile).`,
  };
}

// ---------- course program ----------

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n)}…`);

/** The program items as the planner and the checker read them: key | title | details | proofs. */
export function programItemsText(items: ProgramItem[], detailChars = 500) {
  return items.map((i) => `${i.key} | ${i.title} | ${clip(i.details.replace(/\s+/g, ' '), detailChars) || '-'} | ${i.proofs.join('; ') || '-'}`).join('\n');
}

export function examFormatText(f: ExamFormat) {
  const proofs = f.proofs === 'required' ? 'proofs of theorems are asked' : f.proofs === 'none' ? 'no proofs are asked' : 'only the proofs the program lists are asked';
  return `${[f.written ? 'written exam' : '', f.oral ? 'oral exam' : ''].filter(Boolean).join(' and ') || 'exam format not given'}; ${proofs}.${f.summary ? ` ${f.summary}` : ''}`;
}

export const programSchema = z.object({
  items: z.array(z.object({
    key: z.string().describe('kebab-case ASCII key from the title, unique'),
    title: z.string().describe('short title of the topic, in the program\'s wording'),
    details: z.string().describe('what the program says about it, verbatim where possible; empty if nothing more'),
    proofs: z.array(z.string()).describe('theorems or results whose proof is asked, as the program names them'),
  })),
  examFormat: z.object({
    written: z.boolean(),
    oral: z.boolean().describe('true when an oral exam is part of the exam, even if optional'),
    proofs: z.enum(['required', 'some', 'none']),
    summary: z.string().describe('2-4 sentences in the book language: the parts of the exam, their length and weight, what is allowed'),
  }),
});

export function programPrompt(p: { language: string; text: string }) {
  const lang = languageName(p.language);
  return {
    system: `You read the official program of a university course (a PoliTo course guide, usually in Italian) and turn it into a list of program items and the exam format. You copy what the program says; you never add topics, merge topics or leave one out.`,
    prompt: `COURSE GUIDE TEXT:
${p.text}

Return JSON {"items": [...], "examFormat": {...}}.

ITEMS
- One item for each topic the program lists, in the program's order. A paragraph of the program usually names several topics separated by full stops, semicolons or commas; each listed topic is its own item ("Limiti di funzioni e successioni" and "Teoremi sui limiti: unicità, permanenza del segno, confronto" are two items). Do not merge things the program lists separately and do not split one listed topic into smaller ones. A heading that only introduces a list ("Limiti e continuità:") is not an item by itself.
- title: short, in the program's own words. details: the program's sentence or clause for this item, verbatim, including its sub-topics; put the hours ("Circa 15 ore") on the last item of their group only if they help, otherwise leave them out.
- key: lower-case ASCII with hyphens, at most 50 characters, derived from the title, different for every item.
- proofs: theorems or results whose proof the program says is asked or taught ("con dimostrazione", "dim."). An empty list when the program does not say.
- Only the program of the course. Leave out prerequisites, organization of the lessons, bibliography, grading rules.

EXAM FORMAT (from the part about the exam, "Modalità di verifica / esame")
- written: a written test or written paper is part of the exam. oral: an oral exam is part of it, also when it is optional.
- proofs: "required" when the guide says the exam asks the theory, theorems and their proofs; "none" when it says the exam is only exercises or multiple-choice questions and does not ask proofs; "some" otherwise (only the proofs the program names).
- summary: ${lang}, 2-4 sentences: the parts of the exam (test, written paper, oral), their duration and points, what is allowed. Facts from the text only.`,
  };
}

// ---------- outline ----------

export const plannedOutlineSchema = z.object({
  notation: z.string().describe('notation and conventions every writer must follow, in the book language'),
  chapters: z.array(z.object({
    slug: z.string(),
    title: z.string(),
    objectives: z.array(z.string()),
    prerequisites: z.array(z.string()),
    sections: z.array(z.object({
      title: z.string(),
      objectives: z.array(z.string()),
      topics: z.array(z.string()).describe('topic keys'),
      depth: z.enum(['brief', 'standard', 'deep']),
      programItems: z.array(z.string()).describe('keys of the course program items this section teaches; empty when there is no program'),
      subsections: z.array(z.object({ title: z.string(), objectives: z.array(z.string()) })),
    })),
  })),
  exclusions: z.array(z.object({ topic: z.string(), reason: z.string() })),
  programExclusions: z.array(z.object({ item: z.string(), reason: z.string() })).describe('program items left out of the book, with the reason; empty when there is no program'),
});

export function outlinePrompt(p: { title: string; subject: string; language: string; audience: string; goals: string; topics: string; indexes: string; sessions: number; program?: { items: ProgramItem[]; exam: ExamFormat }; profile?: SubjectProfile }) {
  const lang = languageName(p.language);
  const profile = p.profile ?? SUBJECT_PROFILES.other;
  return {
    system: `You are the editor of a university textbook written in ${lang}. You design the book's common index from the course's sources and its exam history. The index must respect prerequisites, cover every topic the course needs, and give more depth to topics that the exams test often, without dropping topics the exams never test.`,
    prompt: `Book: ${p.title} (${p.subject})
Audience: ${p.audience || 'university students preparing the exam'}
Author's goals: ${p.goals || '(none given)'}

Topics (key | name | exam sessions where it appears, out of ${p.sessions} | prerequisites):
${p.topics}

Source indexes, for reference (the book may reorganize them):
${p.indexes}
${p.program ? `
COURSE PROGRAM (official; key | title | what the program says | proofs asked):
${programItemsText(p.program.items)}

EXAM: ${examFormatText(p.program.exam)}
` : ''}
Design the book:
- Chapters in teaching order; each chapter has 3-8 sections; each section covers one or a few closely related topic keys and has 1-4 concrete learning objectives (what the student can do afterwards).
- depth: "deep" for topics in many exam sessions or that are hard, "brief" for background, "standard" otherwise.
- Subsections only where a section clearly has distinct parts.
- Every topic key appears in some section, or in exclusions with a reason.
- notation: the conventions to use throughout (e.g. ${profile.notation}), in ${lang}.
- Titles in ${lang}, short, without numbering. slug: kebab-case from the chapter title.${p.program ? `
- The course program decides the scope; the exam frequency only decides the depth. Every program item key goes in "programItems" of the section that teaches it (a section can teach several items, an item can be taught across sections), or in "programExclusions" with a reason when the book leaves it out. An item must not appear in both. Use only the keys listed above.
- A source topic the program does not cover (and the exams do not need as a prerequisite) goes in "exclusions" with a reason such as "not in the course program"; a short recap of a prerequisite may stay inside a related section, it does not get a section of its own. Do not drop a program item because the sources are thin on it: keep the section.
- Do not add the final exam-guide section of a chapter: the builder adds it.` : `
- There is no course program: leave "programItems" and "programExclusions" empty.`}`,
  };
}

// ---------- chapter teaching plan ----------

export const chapterPlanNotationSchema = z.object({
  symbol: z.string().describe('LaTeX symbol, one entry per symbol'),
  meaning: z.string().describe('one precise meaning in the book language'),
});
export type ChapterPlanNotation = z.infer<typeof chapterPlanNotationSchema>;

export const chapterPlanSectionSchema = z.object({
  sectionId: z.string().describe('exact section id from the chapter plan'),
  opening: z.string().describe('the concrete question, phenomenon or small computation the section opens with and then answers'),
  owns: z.array(z.string()).describe('definitions, results and named examples this section introduces; no other section repeats them'),
  uses: z.array(z.string()).describe('what this section takes from earlier sections, by name'),
  anchorExample: z.string().nullable().describe('a small example that makes the method or idea visible, or null when none fits'),
  examExample: z.string().nullable().describe('exact id of one real exam question from the list on this section\'s topics to work in full, or null when the section teaches no method or no matching exam question is listed'),
  misconceptions: z.array(z.string()).describe('2 to 3 specific wrong steps students actually write here, stated as the wrong step itself, never as advice'),
  figureIdea: z.string().nullable().describe('one concrete figure idea that helps see an idea, or null when none is needed'),
});
export type ChapterPlanSection = z.infer<typeof chapterPlanSectionSchema>;

export const chapterPlanSchema = z.object({
  thread: z.string().nullable().describe('an optional concrete problem or object carried through the chapter sections, or null'),
  notation: z.array(chapterPlanNotationSchema).describe('symbol to meaning map for the chapter, one meaning per symbol'),
  sections: z.array(chapterPlanSectionSchema),
});
export type ChapterPlan = z.infer<typeof chapterPlanSchema>;

export interface ChapterPlanPromptInput {
  language: string;
  bookTitle: string;
  subject: string;
  audience: string;
  notation: string;
  examSymbols?: string[];
  chapterTitle: string;
  chapterObjectives: string[];
  chapterPrerequisites: string[];
  sections: string;
  topics: string;
  examQuestions: string;
  earlierChapters: string;
  exam?: ExamFormat;
  figures: boolean;
}

export function chapterPlanPrompt(p: ChapterPlanPromptInput) {
  const lang = languageName(p.language);
  return {
    system: `You are the chief editor of a university textbook written in ${lang}: "${p.bookTitle}" (${p.subject}). Before the chapter's sections are drafted, you design a teaching plan so the chapter reads as one coherent lesson that teaches rather than merely states. Write every reader-facing field in ${lang}.`,
    prompt: `Audience: ${p.audience || 'university students preparing the exam'}

BOOK NOTATION:
${p.notation || '(standard notation of the field)'}${p.examSymbols?.length ? `\nSymbols used in the exam papers on this chapter's topics: ${p.examSymbols.join(', ')}. Prefer them unless they conflict with the book notation above.` : ''}

EARLIER CHAPTERS (what the student already knows):
${p.earlierChapters || '(this is the first chapter)'}

CHAPTER: ${p.chapterTitle}
Chapter objectives: ${p.chapterObjectives.join('; ') || '(none)'}
Chapter prerequisites: ${p.chapterPrerequisites.join('; ') || '(none)'}
${p.exam ? `Exam format: ${examFormatText(p.exam)}\n` : ''}
CONTENT SECTIONS IN ORDER (plan every one of these section ids):
${p.sections}

TOPICS AND EXAM FREQUENCY:
${p.topics || '(none)'}

CLASSIFIED EXAM QUESTIONS ON THIS CHAPTER (id | exam | date | number | difficulty | topics | statement and stored solution):
${p.examQuestions || '(none)'}

Return JSON {"thread", "notation", "sections"}:
- thread: an optional concrete problem, physical setup, chemical system or mathematical object that runs across two or more sections of the chapter so each new tool answers a question about it, or null if no single thread fits naturally.
- notation: symbol -> meaning table for this chapter. Give one meaning per symbol (never assign two meanings to the same symbol, and never list two different symbols for the same quantity). Stay consistent with the book notation and exam symbols.
- sections: one entry for every content section listed above, in order, using its exact sectionId:
  - opening: the concrete question, physical/chemical phenomenon or small numerical computation that the section opens with and then answers. Never an abstract formal announcement.
  - owns: the definitions, theorems, methods and concrete named examples this section introduces. Assign each canonical example (such as |x| at 0) to ONE section only so no two sections repeat the same example or figure.
  - uses: what this section takes from earlier chapters or earlier sections of this chapter, by name. Never list something introduced in a later section.
  - anchorExample: a small, transparent concrete example that makes the section's method or key idea visible step by step (or null if none fits).
  - examExample: for a section that teaches a method or computation, the exact id (from [id] above) of ONE real exam question on that section's topics that the section will work out in full. Prefer a question that has a stored solution and is representative of real exams. Never assign the same exam question to two sections. Set null when the section teaches no method or no listed exam question matches its topics.
  - misconceptions: 2 to 3 specific wrong steps students actually write on this topic, stated as the concrete wrong step itself (what they write and why it fails), never as generic advice ("check your calculations", "watch the signs").
  - figureIdea: ${p.figures ? 'one specific figure that helps students see a relation, geometry or setup in this section (never repeating another section\'s figure), or null when no figure is needed.' : 'null (figures are off for this book).'}`,
  };
}

// ---------- section drafting ----------

/**
 * What the writer of a book may draw: the kinds of its subject and how freely to add them. The schema carries every kind of
 * the subject, but the rules offer a photo only when photos can be searched (a photo the builder cannot fetch is dropped with a note).
 */
export interface FigureSetup {
  kinds: readonly FigureKind[];
  photos: boolean;
  policy: 'helpful' | 'generous';
  profile: SubjectProfile;
}

export function figureSetupOf(book: Parameters<typeof subjectProfileOf>[0] & { options: { figurePolicy: 'helpful' | 'generous' } }, photos: boolean): FigureSetup {
  const profile = subjectProfileOf(book);
  return { kinds: profile.figureKinds, photos, policy: book.options.figurePolicy, profile };
}

/** The kinds a schema is built for. A book that draws no figures gets the smallest schema, with the field the answer needs. */
const schemaKinds = (figures: FigureSetup | null): readonly FigureKind[] => figures?.kinds ?? ['plot'];

/** The small fields of a draft. The section body itself is the plain text before them (see `draftParser`). */
export const draftMetaSchemaFor = (figures: FigureSetup | null) => z.object({
  figures: z.array(figureSchemaFor(schemaKinds(figures))),
  noFigureReason: z.string().nullable().optional().describe('leave null'),
  summary: z.string().describe('2-3 sentences: what this section defined and which notation it fixed, for the writers of later sections'),
});

export type DraftAnswer = z.output<ReturnType<typeof draftMetaSchemaFor>> & { markdown: string };

/** Parses a section answer into `{ markdown, figures, noFigureReason, summary }`: the body, a separator line, then the JSON. */
export const draftParser = (figures: FigureSetup | null) => bodyParser('markdown', 'markdown', draftMetaSchemaFor(figures));

/** What the writer is told about the form of its answer. Without a provider schema, the JSON object is described here. */
function draftAnswerFormat(figures: FigureSetup | null) {
  const json = figures
    ? `The JSON object must satisfy this JSON schema: ${JSON.stringify(toProviderSchema(draftMetaSchemaFor(figures)))}`
    : 'The JSON object is {"figures": [], "noFigureReason": null, "summary": "..."}, with "summary" as described below.';
  return `${bodyFormatRule('the section body (without the section title) in PoliTost source Markdown, with the [[nX]] markers', true)} ${json} The summary is 2-3 sentences: what this section defined and which notation it fixed, for the writers of later sections.`;
}

export interface DraftPromptInput {
  language: string;
  bookTitle: string;
  audience: string;
  notation: string;
  chapterTitle: string;
  chapterPlan: string;
  section: { id: string; title: string; objectives: string[]; depth: string; subsections: string };
  topics: string;
  earlier: string;
  knownFormulas: string;
  sectionIds: string;
  evidence: string;
  pages: string;
  /** Subscripted symbols the exam papers use on this section's topics ('f_c', 'v_{out}'); empty or absent when no paper has any. */
  examSymbols?: string[];
  /** The evidence reader's answer: clean formulas, unverified wording. */
  summary: string;
  /** The figures the writer may add; null when the book has none. */
  figures: FigureSetup | null;
  outside: boolean;
  /** The author allowed outside material for this section only, because no source covers it. */
  sectionOutside?: boolean;
  /** Figures other sections already show, one per line; empty when there are none. */
  bookFigures?: string;
  /** The book teaches this programming language; its lab examples are added separately. */
  teaches?: 'matlab';
  /** The course program items this section teaches and the exam format; absent when the book has no program. */
  program?: { items: ProgramItem[]; exam: ExamFormat };
  /** Chapter-wide teaching plan fields shared by every section of the chapter (cached prefix). */
  chapterTeaching?: { thread: string | null; notation: ChapterPlanNotation[]; ownership: { sectionId: string; title: string; owns: string[] }[] };
  /** Section-specific part of the chapter teaching plan. */
  sectionTeaching?: ChapterPlanSection;
  /** The real exam question chosen by the teaching plan for this section to solve in full. */
  examExample?: { id: string; label: string; statement: string; solution: string };
}

/** How the exam format steers the writing of a section. */
function examFocus(p: NonNullable<DraftPromptInput['program']>, language: string) {
  const mark = proofMark(language);
  // Only program content is asked at the exam, so a section without program items marks no proof as asked.
  const proofs = !p.items.length
    ? `This section teaches no program item of its own (a recap or a bridge): give proofs only as far as the explanation needs them, and never open a proof with the line ${mark}.`
    : p.exam.proofs === 'required'
      ? `The exam asks for proofs. For every theorem of this section that has a standard proof, give the complete proof in a proof box opened with the line ${mark}, right after the theorem box.`
      : p.exam.proofs === 'none' && !p.exam.oral
        ? 'The exam is written and asks for no proofs: put the weight on methods and fully worked exercises; keep proofs brief (the idea in a few lines), and mark none of them.'
        : `Give the complete proof, in a proof box opened with the line ${mark} right after the theorem box, only for the results listed under "proofs asked" below; other proofs stay brief, in a plain :::proof box.`;
  // A section with no program item (a prerequisite recap, say) still follows the exam format, but gets no scope to stay inside.
  const items = p.items.length ? `COURSE PROGRAM ITEMS this section teaches (title | what the program says | proofs asked):
${p.items.map((i) => `- ${i.title} | ${clip(i.details.replace(/\s+/g, ' '), 800) || '-'} | ${i.proofs.join('; ') || '-'}`).join('\n')}
` : '';
  return `${items}EXAM: ${examFormatText(p.exam)}
${proofs}${p.items.length ? '\nCover every program item above and stay inside what the program lists: no extra theory the exam never asks.' : ''}`;
}

const KIND_SEEING: Record<FigureKind, string> = {
  plot: 'a relation that is easier to see as a graph',
  structure: 'the structure of a molecule or ion',
  levels: 'energy levels',
  orbitals: 'an electron configuration',
  cell: 'an electrochemical cell',
  periodic: 'a pattern across the periodic table',
  drawing: 'a drawn figure the other kinds cannot make (a circuit, a logic network, a free-body diagram, a data structure, a block diagram)',
  photo: 'a real object or phenomenon the student should recognise',
};

/** One block per kind. A new kind adds its block here and its name to the subject profiles (domain). */
const KIND_BLOCKS: Record<FigureKind, (f: FigureSetup) => string> = {
  plot: (f) => `  - plot: a function graph. Expressions use x, the constants e and pi, + - * / ^, and the functions ${[...ALLOWED_FUNCTIONS].join(' ')}; a piecewise curve is several functions with a domain each. The plot must match the text exactly; its labels are plain text, so write powers with Unicode superscripts ("x²"). A log axis ("xScale" or "yScale" set to "log", null otherwise) needs a positive range, has its ticks at the powers of ten and fits frequency, decay and quantities that span orders of magnitude; values stay plain numbers, so a gain in dB is a linear y axis with an expression in dB. A Bode plot is two plot figures, magnitude and then phase, with the same xScale "log" and xRange, and their image blocks follow one another. Example, the magnitude of a first-order low-pass: xScale "log", xRange [10, 100000], yRange [-40, 5], the function -10*log10(1+(x/1000)^2) and a point at x 1000, y -3.01 labelled "fc = 1 kHz". Other examples: ${f.profile.plotExamples}.`,
  structure: () => `  - structure: a molecule or ion as an exact SMILES string, drawn by the builder. style "lewis" shows every atom, the bonds, lone pairs (set lonePairs true) and formal charges: use it for general chemistry (H2O as "O", NH4+ as "[NH4+]", CO2 as "O=C=O", sulfate as "[O-]S(=O)(=O)[O-]"). style "skeletal" is for organic molecules with more than about six carbons. "formula" is the formula exactly as the text writes it ("NH4+", "SO4^2-", "NaCl"); the builder checks it against the SMILES and drops the figure if they differ. One species, or one resonance form, per figure; check every atom and charge.`,
  levels: () => `  - levels: an energy-level diagram: a molecular orbital diagram, the enthalpy of reactants and products with a ΔH arrow, a Hess cycle, the energy order of orbitals. The vertical axis is an energy (or enthalpy, entropy), named in "yLabel"; never use it for a flow chart, a conversion scheme or a classification. "columns" are the vertical groups from left to right (an MO diagram has three: atom, molecule, atom). Each level has a unique key, its column (from 0), an energy (only order and spacing matter), a label, "boxes" for degenerate orbitals (π2p has 2) and "electrons" (null to draw no arrows). "links" join levels by key: "dashed" for MO correlation lines, "arrow" for an energy change, labelled like "ΔH = −286 kJ".`,
  orbitals: () => `  - orbitals: orbital boxes for the electron configuration of one atom or ion. "species" as the text writes it ("O", "Fe3+"), "core" a noble-gas core like "[Ar]" or null, "subshells" in the order the text writes them, each with its electrons ("3d" with 5). The builder checks that the electrons add up to the species and drops the figure if they do not.`,
  cell: () => `  - cell: an electrochemical cell. "galvanic": two half-cells, a salt bridge (its electrolyte, e.g. "KNO3") and a voltmeter reading or null. "electrolytic": a generator; with saltBridge null both electrodes share one vessel (a lead-acid battery, molten NaCl), whose solution or melt is left.solution. Each side has its electrode, solution ("ZnSO4 1 M"), role (anode or cathode) and half-reaction or null. Do not draw a fuel cell or a dry cell as beakers.`,
  periodic: () => `  - periodic: the periodic table with up to 5 groups of elements highlighted, each with its label ("Metalli alcalini"), and up to two trend arrows: "right" or "left" across a period, "up" or "down" along a group, labelled with what increases that way.`,
  drawing: (f) => `  - drawing: a drawn figure of anything that is not ${f.kinds.includes('structure') ? 'a function graph, a molecule or one of the chemistry diagrams above' : 'a function graph (that is the plot kind)'}: a circuit, a logic network, a timing diagram, a Karnaugh map, a state machine, a free-body diagram, a beam with loads, a thermodynamic cycle, a data structure or a tree, a block diagram, or a plot of data that no formula gives (a curve that follows from a formula is a plot figure, a Bode plot included: the builder samples it exactly, on a log axis too). You do not write drawing code: an illustrator draws from your description, so the figure is only as good as "shows". "shows" is two to five sentences in English: every element, how they are connected or arranged, every label and value that must appear (with the units as the text writes them), and what the reader should notice. "family" is one of circuit, logic, timing, karnaugh, state-machine, block-diagram, plot, sketch, tree-graph, other. A drawing that cannot be made is dropped, and so is one whose "shows" repeats another figure of the book. To change a drawing in a fix, return a new figure with a new key and a new "shows". Examples of "shows": (electronics) "Inverting amplifier with an ideal op-amp. The input voltage Vin goes through R1 to the inverting input (marked -). R2 runs from the output back to the inverting input. The non-inverting input (+) is connected to ground. The output is labelled Vout. The gain is -R2/R1." (mechanics) "A simply supported horizontal beam of length L on a pin support at the left end A and a roller support at the right end B. A point load F acts downward at the middle. A uniformly distributed load q acts downward on the right half. The reactions RA and RB point upward at the supports. The span L is dimensioned below the beam."`,
  photo: (f) => `  - photo: a real photo from Wikimedia Commons, Pixabay or Pexels: ${f.profile.photoExamples}. "query" is 2-5 English search words, "mustShow" says precisely what the photo must show. The builder keeps a photo only if it shows exactly that, otherwise the figure is dropped.`,
};

const MARKUP_KINDS: readonly FigureKind[] = ['levels', 'orbitals', 'cell', 'periodic'];

const listOf = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`);

/** What the writer may draw: a policy paragraph, one block per kind of the book's subject, and the rule for placing the image block. */
export function figureRules(setup: FigureSetup) {
  const f = { ...setup, kinds: setup.kinds.filter((k) => k !== 'photo' || setup.photos) };
  const seeing = f.kinds.map((k) => KIND_SEEING[k]);
  const limit = `At most 3 figures${f.kinds.includes('photo') ? ', at most 1 of them a photo' : ''}.`;
  const policy = f.policy === 'generous'
    ? `FIGURES. Students study from these pages, and a page of plain text is harder to learn from. Most sections have at least one place where a figure shows something faster than words: ${seeing.join(', ')}. Find those places and put a figure there. Never add a decorative figure or one that only repeats a sentence. Return an empty "figures" array only when nothing the section discusses fits any kind below. ${limit}`
    : `FIGURES. Add a figure where the student has to see a relation, a structure or an object to follow the text: ${listOf(seeing)}. Where the text is built around one of these, a figure belongs there. A section with nothing to show gets no figure and an empty "figures" array: most definitions, proofs and worked computations need none, and you do not have to find one. Never add a decorative figure or one that only repeats a sentence. ${limit}`;
  const diagrams = MARKUP_KINDS.filter((k) => f.kinds.includes(k));
  const markup = diagrams.length
    ? `\n  Labels inside ${listOf(diagrams)} diagrams are plain text with light markup: digits after a symbol become subscripts and a trailing charge a superscript ("H2O", "ZnSO4", "Zn2+"); write "SO4^2-" for a polyatomic charge and "_" for other subscripts ("σ*_2p", "S_(g)").`
    : '';
  return `${policy}
  Kinds (set "kind" and fill the matching spec; any other spec is null):
${f.kinds.map((k) => KIND_BLOCKS[k](f)).join('\n')}${markup}
  Place each figure in the text where it belongs with :::image{src="assets/<key>.svg" alt="<alt>" caption="<caption>"} followed by a line with ::: on its own (always write .svg; the builder sets the real file type). In a caption every symbol and formula goes inside $...$, as in the text ($\\bar{x}$, $v_0$, $x\\to 0$). The alt text is read aloud, so it is plain text without $ or LaTeX (write "sin(x)/x", "x → 0"${f.kinds.includes('structure') ? ', "H2O"' : ''}). Do not number figures, the builder does. The text must read correctly without the figure: never write "as the figure shows"; the caption says what to look at.`;
}

/**
 * The draft prompt is ordered from what is the same for every section of the book to what is specific to this one, so the
 * provider can reuse the start of the prompt (its cache) from one section to the next. The system prompt holds the role, the
 * format rules, the figure rules and the writing instructions, which depend only on the book. The user prompt goes from the book
 * (notation, section ids) to the chapter (plan, formula keys known so far), to what was written before, the program items, the
 * evidence and, last, the task.
 */
export function draftPrompt(p: DraftPromptInput) {
  const lang = languageName(p.language);
  const it = p.language === 'it';
  const twoExamples = !!p.examExample;
  const length = twoExamples
    ? (p.section.depth === 'deep' ? '1550-2900' : p.section.depth === 'brief' ? '500-1050' : '1050-1950')
    : (p.section.depth === 'deep' ? '1200-2200' : p.section.depth === 'brief' ? '400-800' : '800-1500');
  const remarkTitle = it ? 'Casi particolari' : 'Special cases';
  const summaryLabel = it ? '**In breve.**' : '**In short.**';
  const connectives = it ? '"poiché", "quindi", "purché", "mentre"' : '"because", "hence", "provided that", "whereas"';
  const handwaves = it
    ? '"procedendo analogamente", "si verifica facilmente", "con calcoli analoghi", "già bilanciate", "basta sostituire", "si trova subito", "omettiamo i calcoli"'
    : '"proceeding similarly", "it is easy to verify", "with similar calculations", "already balanced", "simply substitute", "we omit the calculations"';
  const genericAdvice = it
    ? '"conviene ricontrollare i calcoli", "fare attenzione ai segni"'
    : '"double-check your calculations", "be careful with signs"';
  const chapterTeachingBlock = p.chapterTeaching ? [
    p.chapterTeaching.thread ? `\nChapter thread (a private note: carry this concrete setup when natural, present it in the text as an ordinary example, link earlier sections by title, and never call it a thread or "${it ? 'filo conduttore' : 'running example'}"):\n${p.chapterTeaching.thread}` : '',
    p.chapterTeaching.notation.length ? `\nChapter notation (use only these symbols, one meaning per symbol):\n${p.chapterTeaching.notation.map((n) => `- ${n.symbol}: ${n.meaning}`).join('\n')}` : '',
    p.chapterTeaching.ownership.length ? `\nWhat each section of this chapter owns (do not repeat definitions, results or examples owned by another section; refer back to them by link):\n${p.chapterTeaching.ownership.map((o) => `- ${o.title} [${o.sectionId}]: ${o.owns.join('; ') || '(none listed)'}`).join('\n')}` : '',
  ].filter(Boolean).join('\n') + '\n' : '';
  const sectionTeachingBlock = p.sectionTeaching ? `
TEACHING PLAN FOR THIS SECTION (follow it):
- Opening (start with this concrete question, phenomenon or computation): ${p.sectionTeaching.opening}
- Owns (introduce these here): ${p.sectionTeaching.owns.join('; ') || '(none listed)'}
- Uses from earlier sections (refer back by link, do not re-derive): ${p.sectionTeaching.uses.join('; ') || '(none)'}
- Anchor example: ${p.sectionTeaching.anchorExample || '(none)'}
- Specific misconceptions to turn into concrete :::mistake boxes (show the wrong step itself):
${p.sectionTeaching.misconceptions.map((m) => `  - ${m}`).join('\n') || '  - (none)'}${p.sectionTeaching.figureIdea && p.figures ? `\n- Figure idea (use if it genuinely helps see the idea): ${p.sectionTeaching.figureIdea}` : ''}
` : '';
  const examExampleBlock = p.examExample ? `
EXAM EXAMPLE TO SOLVE IN FULL (real past exam question assigned to this section: ${p.examExample.label}):
Statement:
${p.examExample.statement}
${p.examExample.solution ? `\nStored solution (source of truth for the final result; still write out every step in full in the :::solution block of the :::example box):\n${p.examExample.solution}` : '\n(No stored solution; solve every step carefully and check the final result.)'}
` : '';
  return {
    system: `You write one section of a university textbook in ${lang}: "${p.bookTitle}". Audience: ${p.audience || 'university students preparing the exam'}. You explain clearly and rigorously and state definitions and theorems with all hypotheses. Where the section teaches a method or a computation, you work an example with every step and point out the mistake students usually make there. You rely on the evidence provided; you never invent results the evidence does not support.

${formatRules(p.language)}

${p.figures ? figureRules(p.figures) : 'Do not add figures; return an empty "figures" array and null "noFigureReason".'}

INSTRUCTIONS
- Cover the objectives in a logical order: motivation, definitions, results with hypotheses. When the section teaches a method or a computation, add at least one fully worked :::example box and a :::mistake box with the typical mistake; when it does not, leave both out. Use ### subsections for the planned subsections.
- Never add sentences to reach a length: say what the objectives need and stop.
- The book never mentions its sources or what they contain: never write "the notes", "the material provided" or "the evidence", and never say that something is or is not in them.
- After each paragraph or block that relies on a note, add its marker, e.g. [[n3]] or [[n3,n7]], at the end of the paragraph. Every definition, theorem and formula taken from the sources needs a marker.
- ${p.outside ? 'You may add standard material the notes do not contain (e.g. a classical counterexample), but never contradict the notes.' : 'Stay within what the evidence supports. If something needed for the objectives is missing from the evidence, write the standard, uncontroversial version and do not add a marker to that paragraph.'}
- Where the sources disagree, follow the course notes and mention the other convention in one sentence.${p.teaches === 'matlab' ? `
- This book teaches MATLAB. Write every command, expression, function name and short statement as inline code with backticks (\`x = linspace(0, 1, 5);\`, \`A(2, :)\`, \`format long\`). Show a short sequence of commands as a list, one command per item, each followed by what it does or prints. There are no code blocks: describe longer programs in words, step by step, because the builder adds runnable MATLAB scripts to the lab separately. Math still goes in $...$.` : ''}

TEACHING RULES (follow these alongside every format and rigour rule above)
- Open concrete-first: start with the teaching plan's opening (the concrete question, phenomenon or small computation) in one or two short paragraphs, and answer it as the section unfolds. Only then give the formal definition. Never open cold with an abstract formal setup. The opening stands on its own: it states every number and object it uses, refers to nothing the student has not met yet (an object from an earlier section gets its link), and does not give away the answer, which comes once the section has built the tools.
- Explain before formalising: before each :::definition or :::theorem box, write one short paragraph in plain words saying what it means and why it is needed (a picture, a number or a physical/chemical meaning). A theorem whose proof is not asked at the exam gets two or three lines right after it explaining why it is true. A proof that uses a construction (an auxiliary function, a substitution) first states the idea behind the construction in one plain sentence before introducing the formula.
- Worked examples in method sections: first work the plan's anchor example in full in an :::example box, its solution in the :::solution block, naming each step after the step of the method it carries out (with bold labels or a numbered list, never ### headings inside a box) and writing the intermediate result after each step. When an exam example is given below, state it and solve it in full in a second :::example box, with the solution in its :::solution block, using its stored solution as the source of truth for the result while showing every intermediate calculation explicitly. Never write ${handwaves} or similar inside an :::example box: where something is already balanced or follows from the same computation, show the count or the line that proves it.
- Concrete mistake boxes: inside every :::mistake box, show the wrong step as a student would actually write it (two to five lines), then explain in connected prose which line breaks and why (the faulty line and the reason in the same sentence, never a bare verdict followed by a separate reason), and write the right line. Typical mistakes appear only as such boxes: no paragraph or list of "${it ? 'Errori tipici' : 'Typical mistakes'}", and nowhere in the section generic advice such as ${genericAdvice}.
- University register: write as a university textbook for engineering students does. Use complete, connected sentences that carry the reasoning (${connectives}), precise terminology and statements with their full hypotheses. Let each sentence be as long as its thought needs. Do not chop an argument into a string of short sentences and do not use a conversational or school tone. State the core rule first; a qualification that belongs to a statement stays in the statement, and a true side case goes in one :::remark{title="${remarkTitle}"} block after the paragraph (never nested inside another box).
- Consistent notation and no repetition: use only the notation of the chapter plan (one meaning per symbol). Never repeat an example, definition or figure owned by another section; refer back to it by link, with the section's title as the link text, never by number ("${it ? 'sezione 1' : 'section 1'}"). Introduce every symbol the first time this section uses it, even one from the chapter plan such as an indexed family of functions. The chapter thread and the teaching plan are your notes: never name them in the text (no "${it ? 'filo conduttore' : 'running example'}", no "${it ? 'piano' : 'plan'}").
- Closing summary for method sections: end a section that teaches a method with ${summaryLabel} followed by a list of 3 to 5 lines stating what to remember and the steps of the method.
- ${draftAnswerFormat(p.figures)}`,
    prompt: `BOOK
Notation to follow:
${p.notation || '(standard notation of the field)'}

Section ids you may link to:
${p.sectionIds}

CHAPTER: ${p.chapterTitle}
Chapter plan (sections in order):
${p.chapterPlan}
${chapterTeachingBlock}
Known formula keys from other sections (reference them with {{formula:@key}}; never define a formula block with one of these keys again):
${p.knownFormulas || '(none)'}

Already written earlier in the book (do not repeat, refer back with links when useful):
${p.earlier || '(nothing yet)'}
${p.figures && p.bookFigures ? `\nFigures other sections already show. The book never repeats a picture: do not propose any of these again, nor the same species, photo or diagram with another caption.\n${p.bookFigures}\n` : ''}${p.program ? `\n${examFocus(p.program, p.language)}\n` : ''}
Topics and how often the exams test them:
${p.topics}${p.examSymbols?.length ? `
Symbols used in the exam papers on these topics: ${p.examSymbols.join(', ')}. Use them for the same quantities, unless they conflict with the book's notation above.` : ''}
${sectionTeachingBlock}${examExampleBlock}
EVIDENCE NOTES (verbatim passages from the course sources; cite them):
${p.evidence || '(no notes)'}

SOURCE SUMMARY (the evidence reader's synthesis of the notes; its LaTeX is usually cleaner than the quotes, but it is not itself evidence — cite the notes, never this summary):
${p.summary || '(none)'}

SOURCE PAGES (clean transcriptions of the pages the notes come from; use them for exact formulas and statements):
${p.pages || '(none)'}

Write the section "${p.section.title}" (section id ${p.section.id}).
Objectives:
${p.section.objectives.map((o) => `- ${o}`).join('\n') || '- (none given)'}
Planned subsections: ${p.section.subsections || '(choose 0-4 yourself)'}
Depth: ${p.section.depth} (about ${length} words)${p.sectionOutside ? `
The author allows outside material for this section, because the course sources do not cover it. For this section, this replaces the rule to stay within the evidence: write the standard, uncontroversial textbook treatment of the objectives, never contradict the notes when there are any, and add no marker to a paragraph the notes do not support.` : ''}
Answer in the format of the instructions: the section, a line holding only ${META_SEPARATOR}, then the JSON object.`,
  };
}

// ---------- exam guide ----------

/** Title and objectives of the closing section of a chapter. English is used for every language but Italian. */
export function examGuideText(language: string) {
  return language === 'it'
    ? { title: "Come viene chiesto all'esame", objectives: ["Riconoscere i tipi di esercizio che l'esame propone su questo capitolo", 'Applicare un metodo passo per passo a ciascun tipo', 'Evitare gli errori tipici'] }
    : { title: 'How the exam asks it', objectives: ['Recognise the kinds of exercise the exam sets on this chapter', 'Apply a step-by-step method to each kind', 'Avoid the typical mistakes'] };
}

export interface ExamGuidePromptInput {
  language: string;
  bookTitle: string;
  audience: string;
  notation: string;
  chapterTitle: string;
  chapterPlan: string;
  section: { id: string; title: string };
  /** Computed by the builder from the sessions that asked about the chapter's topics: "spesso", "a volte"... in the book's language. */
  frequency: string;
  /** Exam questions of the chapter, one block each, already cut to a readable length. */
  questions: string;
  /** What the sections of the chapter say, for linking and for not repeating them. */
  sectionSummaries: string;
  knownFormulas: string;
  sectionIds: string;
  exam?: ExamFormat;
}

export function examGuidePrompt(p: ExamGuidePromptInput) {
  const lang = languageName(p.language);
  const it = p.language === 'it';
  const labels = it
    ? { asks: "Cosa chiede l'esame.", method: 'Metodo.', mistakes: 'Errori tipici.', examples: 'Esempi.' }
    : { asks: 'What the exam asks.', method: 'Method.', mistakes: 'Common mistakes.', examples: 'Examples.' };
  // The builder has the words in Italian and English; a book in another language gets the English word to translate.
  const native = /^(it|en)/i.test(p.language);
  const opening = it ? `"Questo capitolo è chiesto ${p.frequency} all'esame."` : `"The exam asks about this chapter ${p.frequency}."`;
  const example = it ? '"Esame del 25 gennaio 2023, esercizio 2"' : '"Exam of 25 January 2023, exercise 2"';
  return {
    system: `You write the closing section of a chapter of a university textbook in ${lang}: "${p.bookTitle}". Audience: ${p.audience || 'university students preparing the exam'}. The section teaches the student how the exam asks the chapter's topics: the kinds of exercise, how to solve each one, the usual mistakes, and real exam exercises as examples. It reads like the rest of the textbook, written by an author who knows the exam well. It never reads like a report on a collection of exam papers. You draw only on the past exam questions you are given and never invent exams, dates or exercises.

${formatRules(p.language)}`,
    prompt: `CHAPTER: ${p.chapterTitle}
Chapter plan (sections in order; yours is marked ►):
${p.chapterPlan}

YOUR SECTION: ${p.section.title}  (section id ${p.section.id})
${p.exam ? `Exam format: ${examFormatText(p.exam)}
` : ''}
HOW OFTEN THE EXAM ASKS THIS CHAPTER, decided by the builder: "${p.frequency}". Use this word once, in the opening sentence${native ? `, for example ${opening}` : `, translated into ${lang}.`} Never replace it with another frequency word and never give a number for it.

Notation to follow:
${p.notation || '(standard notation of the field)'}

What the chapter's sections contain (link to them, do not repeat them):
${p.sectionSummaries || '(not available)'}

Known formula keys (reference them with {{formula:@key}}; never define a formula block with one of these keys again):
${p.knownFormulas || '(none)'}

Section ids you may link to:
${p.sectionIds}

PAST EXAM QUESTIONS ON THIS CHAPTER (exam | date | number | topics | statement). The topics are the builder's tags, there to help you group the questions. Statements may be cut short.
${p.questions}

INSTRUCTIONS
- Open with one short paragraph: the sentence with the frequency word, then which kind of exercise comes up most and where the chapter appears in the exam: which exercise of the paper and how many points it is worth when the questions or the exam format say so, inside a longer exercise or as a theory question.
- Group the questions into the recurring kinds of exercise: one kind for a short list, up to five for a long one. Give each kind a ### subsection whose title names the kind. Inside it write four bold paragraph labels, in this order: **${labels.asks}** what the exam asks, in a short paragraph. **${labels.method}** a step-by-step method as a numbered list, each step linked to the section that teaches it with [testo](ref:section/<sectionId>), using only the ids above. **${labels.mistakes}** the typical mistakes, as a short list. **${labels.examples}** one or two exercises named by their exam and number, e.g. ${example}, each with one sentence on what it asks and how the method solves it. Do not copy the full statement. This section has no boxes: the four labels are bold paragraphs, and the mistakes and the examples are lists, never :::mistake or :::example.
- Name an exam the way the list writes it, followed by the exercise number. Never describe how the exam is stored, labelled or supplied.
- A kind that shows up once gets one or two sentences in a closing paragraph without a heading: no ### for it, and no ### such as "Other questions" to collect such kinds.
- If the questions suggest how to prepare (for example, versions of the same exam that differ only in signs and constants, so the method matters more than the single function), end with a short paragraph of advice.
- Compare kinds with words only: "most common", "often", "sometimes", "more rarely". Never count anything about past exams: no number of sessions, exams, papers or times, no percentages, no fractions such as "three times out of ten", "half of the sessions", "in every session", "once", "in a single session", "in both sessions".
- Write as if you knew the exam, not as if you were reading a list. Never mention the list, the archive, the collection of past exams, the tags, which texts or questions you have, which are complete or cut short, or what they do or do not show. If a statement is cut short, describe only what it asks and say nothing about the cut. No first person (${it ? '"ho a disposizione", "abbiamo i testi"' : '"I have", "we have the texts"'}), and no sentence about what this section covers or leaves out.
- Do not add figures. Return an empty "figures" array and null "noFigureReason".
- ${draftAnswerFormat(null)}`,
  };
}

// ---------- alignment with the course program ----------

export const alignSchema = z.object({
  coverage: z.array(z.object({ item: z.string(), nodeIds: z.array(z.string()) })).describe('for every program item key, the ids of the sections that teach it (empty when none does)'),
  findings: z.array(z.object({
    kind: z.enum(['missing', 'thin', 'proof', 'off-program', 'order']),
    item: z.string().nullable().describe('program item key; for missing, thin and proof'),
    nodeId: z.string().nullable().describe('section id; for thin, proof, off-program and order'),
    whole: z.boolean().nullable().describe('off-program only: true when the entire section is outside the program'),
    quote: z.string().nullable().describe('off-program, not whole: the heading or statement line, verbatim from the section digest, where the off-program passage starts'),
    message: z.string().describe('English, one or two sentences for the author'),
    chapterId: z.string().nullable().describe('missing only: chapter id for the new section'),
    afterSectionId: z.string().nullable().describe('missing only: the section the new one follows; null puts it at the start of the chapter'),
    title: z.string().nullable().describe('missing only: title of the new section, in the book language'),
    objectives: z.array(z.string()).describe('missing only: 1-4 objectives in the book language; otherwise empty'),
    depth: z.enum(['brief', 'standard', 'deep']).nullable().describe('missing only'),
  })),
});

export function alignPrompt(p: { language: string; program: string; exam: string; outline: string; sessions: number }) {
  const lang = languageName(p.language);
  return {
    system: `You check a university textbook against the official program of its course. You are given the program, the exam format and a digest of every section (title, objectives, headings, statement labels, whether it contains a proof, length, how often the exam tests its topics). You decide what the book misses, what it covers too thinly for its exam weight, which required proofs are absent, and which material is outside the program. You work from the digest only; you never invent what a section contains.`,
    prompt: `COURSE PROGRAM (key | title | what the program says | proofs asked):
${p.program}

EXAM: ${p.exam}
Past exam sessions in the book's archive: ${p.sessions}.

BOOK DIGEST (chapters in order; each section: [id] title | depth | length | proof | program items assigned | exam sessions of its topics):
${p.outline}

Return JSON {"coverage": [...], "findings": [...]}.

COVERAGE: one entry per program item key, with the ids of the sections that teach it substantially (empty when none does).

FINDINGS (every finding is about one place. Be selective only with thin and proof, which are judgement calls: a few solid findings beat a long list of doubtful ones. Report every off-program section or passage you find, in full)
- missing: a program item that no section teaches. Give item, chapterId, afterSectionId (the section it should follow so prerequisites come first; null for the start of the chapter), title, 1-4 objectives and depth, all in ${lang} for title and objectives. Never suggest a position after an exam-guide section.
- thin: a section teaches a program item but too briefly for what the exam asks (many sessions test it, yet the section is brief or short and has few statements). Give item and nodeId.
- proof: the program or the exam format asks for a proof ("proofs asked", or the exam format says proofs are asked) that the section does not contain (its digest shows no proof or no matching statement). Give item and nodeId.
- off-program: material that is not in the program and that no in-program part of the book needs to be understood. The book should be as short as the program allows, so report every such section or passage, also when it is already marked as beyond the program. "used by" lists the sections that link to it or use its formulas: a section that in-program sections need in order to be understood is a prerequisite and stays, even when the program does not list it, while a link that only mentions it in passing does not make it needed. whole=true when the section's whole subject is not needed (nodeId only). whole=false for a passage inside an otherwise needed section, such as a digression, a curiosity or an extension the program does not ask for, that starts at one of the headings or statement lines the digest shows: give that line verbatim as quote. Passages the digest does not show are left to the chapter review. Sections whose title is an exam guide are never off-program.
- order: a section relies on something that a later section teaches. Give nodeId.
- Do not report exam guides (missing chapter closers); the builder checks those itself.
- message: English, one or two sentences, naming the item or section by its title.`,
  };
}

/** One repair round after lint findings. The static text is in the system prompt, then the section, then the problems. */
export function repairPrompt(p: { language: string; markdown: string; findings: string }) {
  return {
    system: `You fix formatting problems in a textbook section written in ${languageName(p.language)} without changing its content or its [[nX]] markers.

${formatRules(p.language)}

You are given a section and the problems found in it (rule: message, line, text). Return the full corrected section; change only what the problems require. ${bodyFormatRule('the corrected section', false)}`,
    prompt: `SECTION:
${p.markdown}

The section above has these problems (rule: message, line, text):
${p.findings}`,
  };
}
/**
 * The writer's second look at its own section, sent as a follow-up in the conversation that wrote it. An answer of exactly OK
 * keeps the draft, and anything else must be the whole answer again, in the format of the first one.
 */
export function selfCheckPrompt() {
  return `Check the section you just wrote once more, as a strict reviewer would. Look at every statement for a missing hypothesis, every derivation step, every computation and numeric result with its unit and sign, and every reference to a formula key (the key must be defined in your text or be one of the known keys). Where a result could differ, recompute it.
If everything is right, answer exactly OK and nothing else. If something is wrong, answer with the full corrected answer in the same format as before (the section, the line ${META_SEPARATOR}, then the JSON object), changing only what is wrong and keeping every heading, formula key and ::: block. Keep every [[n…]] marker where it is. The answer goes into the book as it is, so do not say what you checked or changed: no sentence before the section or after it, and the first line of your answer is the first line of the section.`;
}

// ---------- student reader pass ----------

export const STUDENT_STUCK_KINDS = ['undefined-term', 'skipped-step', 'unmotivated', 'ambiguous', 'dense', 'notation'] as const;
export type StudentStuckKind = (typeof STUDENT_STUCK_KINDS)[number];

export const studentCheckSchema = z.object({
  stuckPoints: z.array(z.object({
    block: z.number().int().min(1).describe('1-based block number from the [N] labels'),
    quote: z.string().describe('exact verbatim substring from that block where you got stuck'),
    kind: z.enum(STUDENT_STUCK_KINDS),
    question: z.string().describe('the concrete question you would ask here, in the book language'),
  })),
});
export type StudentStuckPoint = z.infer<typeof studentCheckSchema>['stuckPoints'][number];

export function studentCheckPrompt(p: { language: string; sectionTitle: string; uses: string[]; earlier: string; blocks: string }) {
  const lang = languageName(p.language);
  return {
    system: `You are a first-year engineering student reading a textbook section in ${lang} for the first time. You know ONLY the prerequisites listed below and nothing from later chapters or outside knowledge. Read the section block by block and flag up to 8 places where you genuinely get stuck, lose the thread, or could not reproduce a derivation or calculation on your own. Ignore {{formula:@key}} chips, [label](ref:section/...) links and :::image blocks: the reader renders them as links and pictures. Return an empty stuckPoints list if every step is clear from the prerequisites.`,
    prompt: `SECTION: ${p.sectionTitle}

WHAT YOU KNOW ALREADY (your only prerequisites):
${p.uses.length ? `Concepts and tools this section builds on:\n${p.uses.map((u) => `- ${u}`).join('\n')}\n\n` : ''}Earlier sections you have read:
${p.earlier || '(none yet)'}

SECTION TEXT (blocks numbered [1], [2], ...; labels are not part of the text):
${p.blocks}

Return JSON {"stuckPoints": [...]} with at most 8 entries, most serious first. Each entry has:
- block: the 1-based block number [N] where you got stuck;
- quote: an exact verbatim substring copied from that block (at most 160 characters);
- kind: one of:
  - undefined-term: a term or notion used before it is defined here and not in your prerequisites;
  - skipped-step: a calculation, algebra, sign, balancing or derivation step jumped over so you cannot see how one line follows from the previous one;
  - unmotivated: a definition, theorem or proof construction (auxiliary function, substitution) dropped from the sky without first saying in plain words what it is for or why it works;
  - ambiguous: a sentence, pronoun or condition whose meaning or scope is unclear;
  - dense: a sentence or paragraph whose logic you cannot follow, because it packs steps, conditions or caveats together without showing how they connect or buries the main rule under them (a sentence is not dense just because it is long);
  - notation: a symbol not introduced here or in the prerequisites, or inconsistent notation;
- question: the concrete question you would ask the professor here, in ${lang}.`,
  };
}

/** Follow-up to the writer in the same conversation after the student reader flagged stuck points. */
export function studentPatchPrompt(p: { language: string; stuckPoints: StudentStuckPoint[]; selfCheckDiscarded?: boolean }) {
  const remarkTitle = p.language === 'it' ? 'Casi particolari' : 'Special cases';
  const list = p.stuckPoints.map((s, i) => `${i + 1}. [Block ${s.block}] (${s.kind}) "${s.quote}" — Question: ${s.question}`).join('\n');
  return `A first-year student got stuck at these places. Fix only these places: add the missing step, definition, motivation or picture, or make the connection the student could not follow explicit. Change nothing else, delete nothing.
${p.selfCheckDiscarded ? '\nNote: your earlier self-check revision was not used, so apply these fixes to the draft before it (your first version).\n' : ''}
STUCK POINTS:
${list}

When adding a qualification, state the core rule first and put edge cases in a :::remark{title="${remarkTitle}"} after the paragraph (never nested inside another box). Put each addition where it belongs, never between a sentence and the next one that refers back to it ("per questo", "quindi", "this is why"), and write it in the register of the surrounding text: the complete, connected sentences of a university textbook, not a string of short sentences or a conversational aside. Edit flagged blocks in place (keep the opening and closing paragraphs of the section intact; if the first or last block is flagged, clarify it in place rather than prepending or appending a separate note).
Answer with the full corrected answer in the same format as before (the section, the line ${META_SEPARATOR}, then the JSON object), keeping every heading, formula key, ::: block, figure and [[n…]] marker where it is. The answer goes into the book as it is, so do not say what you changed: no sentence before the section or after it, and the first line of your answer is the first line of the section.`;
}

/** The corrected section as plain text. */
export const repairParser = bodyParser('markdown', 'markdown');
/** The chapter introduction is a short JSON answer. */
export const repairSchema = z.object({ markdown: z.string() });

// ---------- chapter introduction ----------

export function introPrompt(p: { language: string; chapterTitle: string; objectives: string[]; prerequisites: string[]; summaries: string; thread?: string | null }) {
  return {
    system: `You write the short introduction of a textbook chapter in ${languageName(p.language)}.\n\n${formatRules(p.language)}`,
    prompt: `Chapter: ${p.chapterTitle}
Objectives: ${p.objectives.join('; ') || '(none)'}
Prerequisites: ${p.prerequisites.join('; ') || '(none)'}${p.thread ? `\nChapter thread: ${p.thread}` : ''}
What each section actually contains:
${p.summaries}

Write 120-250 words: open with the concrete question the chapter answers or a concrete situation where it is needed, then name what the student must know already (by name), then state what they will be able to do at the end. Keep sentences direct and clear. No headings, no formula blocks, no list of section titles. Return JSON {"markdown": "..."}.`,
  };
}

// ---------- practice ----------

export const generatedQuestionsSchema = z.object({
  questions: z.array(z.object({
    topics: z.array(z.string()),
    difficulty: z.enum(['facile', 'medio', 'difficile']),
    statement: z.string(),
    hint: z.string(),
    solution: z.string(),
    finalAnswer: z.string().describe('the final result in one line, LaTeX allowed'),
    solvable: z.boolean().describe('false when the problem as written has no answer: its data contradict each other, are impossible or do not determine the result'),
  })),
});

export function exercisesPrompt(p: { language: string; kind: 'exercise' | 'exam'; chapterTitle: string; topics: string; count: number; examples: string; collection?: string; knownFormulas: string }) {
  const lang = languageName(p.language);
  const style = p.kind === 'exam'
    ? 'exam-style problems modeled on the real exam questions shown, with the same structure (multi-part a), b), c) where the originals have it) and comparable length'
    : 'exercises for practice, progressing from direct application to harder reasoning';
  return {
    system: `You write ${style} for a university textbook in ${lang}. Every problem is fully specified, solvable with the chapter's content, and has a complete, correct worked solution.\n\n${formatRules(p.language, 'exercise')}`,
    prompt: `Chapter: ${p.chapterTitle}
Topics to cover (key: name, and how many problems each needs):
${p.topics}

${p.examples ? `Real questions from past exams on these topics, for level and style (do not copy them):\n${p.examples}\n` : ''}
${p.collection ? `Items from the exercise collections students practise with, on these topics. They show what students practise: match their level and style, do not copy them:\n${p.collection}\n` : ''}
Known formula keys you may cite in hints and solutions with {{formula:@key}}:
${p.knownFormulas || '(none)'}

Write ${p.count} problems in total, distributing them as requested across topics and difficulties (facile, medio, difficile). Statement, hint (${p.kind === 'exam' ? 'always empty: exams have no hints' : 'one or two sentences that point the way without solving'}) and solution (every step, with the final result clearly stated) are separate fields in source Markdown without headings. Difficulty goes only in its own field: never write stars or labels such as (**) or (facile) in a statement. Before writing a problem, check that its data are consistent and admit exactly one answer. Never write a problem whose answer is that no solution exists; set solvable to false for any problem you could not make consistent. Check every computation; prefer problems whose answer can be checked (a number, a limit, an interval, a function). Return JSON.`,
  };
}

/** What one reading of exam pages gives, one entry per listed exercise in the listed order. `solution` is empty when the pages print none. */
export interface ExamReading { exercises: { number: string; statement: string; solution: string; readable: boolean }[] }

const EXAM_PART = /^@@@[ \t]*(statement|solution|unreadable)\b[ \t]*(.*?)[ \t]*$/;

/** How the model answers a reading of exam pages: plain text, so that no statement or solution is ever a JSON string. */
const examAnswerRule = `Answer in plain text, not JSON, so that no backslash has to be escaped. For each exercise write a line "@@@ statement <number>" and then its statement, exactly as it should appear in the book: real line breaks, and LaTeX written once, with single backslashes. When the pages print an official solution, write a line "@@@ solution <number>" and then the solution in the same way. A statement and a solution carry the text only, without the heading line that names the exercise ("Problema 2.", "Esercizio 2") and without the word that opens the solutions ("Soluzioni", "Svolgimento"). When the exercise is not on the pages or cannot be read, write only the line "@@@ unreadable <number>" for it. Give the exercises in the order listed, with the number exactly as listed. Write nothing before the first "@@@" line, no code fence around anything, and no comment.`;

/**
 * Reads the answer described by `examAnswerRule`. `numbers` are the exercises asked for. The answer must have every one of them
 * once, either as a statement (with a solution or without) or as unreadable, and no other. A single exercise may leave its
 * number off. A problem goes back to the model in the repair turn. The texts never were JSON strings, so a line break stays
 * a line break and nothing is guessed at a backslash: only the function names KaTeX lacks are rewritten, like in a drafted section.
 */
export function examReadParser(numbers: string[]): (text: string) => { ok: true; data: ExamReading } | { ok: false; problem: string } {
  const wanted = new Map(numbers.map((n) => [n.trim().toLowerCase(), n]));
  const example = numbers[0] ?? '1';
  return (text) => {
    const fail = (problem: string) => ({ ok: false as const, problem });
    const found = new Map<string, { statement?: string; solution?: string; unreadable?: boolean }>();
    let open: { kind: 'statement' | 'solution'; key: string; body: string[] } | null = null;
    const before: string[] = [];
    const close = () => {
      if (open) found.get(open.key)![open.kind] = rewriteLatexNames(open.body.join('\n').trim());
      open = null;
    };
    for (const line of text.split(/\r?\n/)) {
      const head = EXAM_PART.exec(line);
      if (!head && line.trimStart().startsWith('@@@')) return fail(`This line is not a valid part header: "${line.slice(0, 80)}". Headers look like "@@@ statement ${example}", "@@@ solution ${example}" and "@@@ unreadable ${example}".`);
      if (!head) {
        (open?.body ?? before).push(line);
        continue;
      }
      close();
      const kind = head[1] as 'statement' | 'solution' | 'unreadable';
      const key = (head[2] || (numbers.length === 1 ? numbers[0] : '')).trim().toLowerCase();
      if (!wanted.has(key)) return fail(head[2] ? `Exercise "${head[2]}" is not one of the listed exercises (${numbers.join(', ')}). Never add an exercise that is not listed.` : `The line "${line.slice(0, 80)}" has no exercise number. Write it as "@@@ ${kind} ${example}".`);
      const entry = found.get(key) ?? {};
      found.set(key, entry);
      if (kind === 'unreadable') entry.unreadable = true;
      else if (entry[kind] !== undefined) return fail(`Exercise ${wanted.get(key)} has two "${kind}" parts. Give each part once.`);
      else open = { kind, key, body: [] };
    }
    close();
    if (before.join('').trim()) return fail('There is text before the first "@@@" line: every word of the answer belongs to a part.');
    const exercises: ExamReading['exercises'] = [];
    for (const n of numbers) {
      const entry = found.get(n.trim().toLowerCase());
      if (!entry) return fail(`Exercise ${n} is missing. Give a statement, or "@@@ unreadable ${n}", for every listed exercise.`);
      if (entry.unreadable) {
        if (entry.statement !== undefined || entry.solution !== undefined) return fail(`Exercise ${n} is both unreadable and given. Write either its statement or "@@@ unreadable ${n}".`);
        exercises.push({ number: n, statement: '', solution: '', readable: false });
        continue;
      }
      if (!entry.statement) return fail(`Exercise ${n} has no statement. Write "@@@ statement ${n}" and its text, or "@@@ unreadable ${n}".`);
      exercises.push({ number: n, statement: entry.statement, solution: entry.solution ?? '', readable: true });
    }
    return { ok: true, data: { exercises } };
  };
}

/** How the editor answers the formatting repair of a question: plain text, one part per field, so that no text is ever a JSON string. */
export const questionTextAnswerRule = `Answer in plain text, not JSON, so that no backslash has to be escaped. Write the three parts in this order, each as a header line and then its text, exactly as it should appear in the book (real line breaks, LaTeX written once with single backslashes):\n@@@ statement\n@@@ hint\n@@@ solution\nLeave a part empty (the header and nothing under it) when it was empty. Write nothing before the first "@@@" line, no code fence around anything, and no comment.`;

const QUESTION_PART = /^@@@[ \t]*(statement|hint|solution)[ \t]*$/;

/** Reads the answer described by `questionTextAnswerRule`. Each of the three parts must appear once and the statement may not be empty. */
export function parseQuestionText(text: string): { ok: true; data: { statement: string; hint: string; solution: string } } | { ok: false; problem: string } {
  const fail = (problem: string) => ({ ok: false as const, problem });
  const parts = new Map<string, string[]>();
  let open: string[] | null = null;
  const before: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const head = QUESTION_PART.exec(line);
    if (!head && line.trimStart().startsWith('@@@')) return fail(`This line is not a valid part header: "${line.slice(0, 80)}". The headers are "@@@ statement", "@@@ hint" and "@@@ solution".`);
    if (!head) {
      (open ?? before).push(line);
      continue;
    }
    if (parts.has(head[1]!)) return fail(`There are two "@@@ ${head[1]}" parts. Give each part once.`);
    open = [];
    parts.set(head[1]!, open);
  }
  if (before.join('').trim()) return fail('There is text before the first "@@@" line: every word of the answer belongs to a part.');
  for (const name of ['statement', 'hint', 'solution']) if (!parts.has(name)) return fail(`The "@@@ ${name}" part is missing. Write all three headers, and leave a part empty when it was empty.`);
  const body = (name: string) => rewriteLatexNames(parts.get(name)!.join('\n').trim());
  const data = { statement: body('statement'), hint: body('hint'), solution: body('solution') };
  if (!data.statement) return fail('The statement is empty. Write the full statement under "@@@ statement".');
  return { ok: true, data };
}

/**
 * How each exercise starts, as the split stored it. Papers printed under one heading can share a page and start again from
 * number 1, and the "versione 2" in their session name is the builder's own, so a number and a session do not say which one is meant.
 */
const exerciseStarts = (exercises: { number: string; statement: string }[]) => {
  const known = exercises.filter((e) => e.statement.trim());
  return known.length ? `\nHow each exercise starts, from the text layer of the file (words and math may be garbled):\n${known.map((e) => `Esercizio ${e.number}: ${e.statement.replace(/\s+/g, ' ').trim().slice(0, 300)}`).join('\n')}\nThe pages can also print other papers that use the same numbers. Find each exercise by this text, not by its number alone, and never copy an exercise of another paper. Copy its wording from the pages, not from this list.\n` : '';
};

export function authenticExtractPrompt(p: { language: string; examGroup: string; number: string; statement: string; statementPages: string; solutionPages: string }) {
  return {
    system: `You copy one exercise and its official solution from transcribed exam pages, faithfully, in the original language. You fix only obvious transcription glitches.\n\n${formatRules(p.language, 'exercise')}`,
    prompt: `Session: ${p.examGroup}
Exercise number: ${p.number}

Pages with the statement:
${p.statementPages}

Pages with the solution (SVOLGIMENTO), may be the same pages:
${p.solutionPages}
${exerciseStarts([p])}
Copy "Esercizio ${p.number}" of this session: its statement (all its parts, without the points and without its heading line) and its official solution. ${examAnswerRule}`,
  };
}

/** All the listed exercises of one exam session in a single call, from the same pages. `exercises` carries each stored question's number, its statement as the split left it, and its text-layer solution, if any. */
export function sessionExtractPrompt(p: { language: string; examGroup: string; exercises: { number: string; statement: string; solutionText: string }[]; pages: string }) {
  const layer = p.exercises.filter((e) => e.solutionText.trim()).map((e) => `Esercizio ${e.number} (text layer, math may be garbled):\n${e.solutionText}`).join('\n\n');
  return {
    system: `You copy the exercises of one exam session and their official solutions from transcribed exam pages, faithfully, in the original language. You fix only obvious transcription glitches.\n\n${formatRules(p.language, 'exercise')}`,
    prompt: `Session: ${p.examGroup}
Exercises to copy: ${p.exercises.map((e) => e.number).join(', ')}

Pages of the session (statements and solutions):
${p.pages}
${layer ? `\nText layer of the official solutions, which may help where the page transcription is unclear:\n${layer}\n` : ''}${exerciseStarts(p.exercises)}
Copy "Esercizio <number>" of this session for each listed number: its statement (all its parts, without the points and without its heading line) and its official solution. ${examAnswerRule} Never add an exercise that is not listed.`,
  };
}

/**
 * What kind of problem the exercise check found. The model names the kind and the code sets the severity from it
 * (`problemSeverity`): Sonnet rated "Q = 450R J" and a balanced equation never written as minor, whatever the prompt said.
 */
export const PROBLEM_KINDS = ['wrong-value', 'wrong-unit', 'answer-missing', 'inconsistent-statement', 'wrong-method', 'rigor', 'wording', 'other'] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];

const verifyProblem = z.object({ kind: z.enum(PROBLEM_KINDS), message: z.string(), suggestion: z.string() });

export const verifySchema = z.object({
  independentAnswer: z.string(),
  resultsAgree: z.boolean().describe('the final results of the given solution match yours'),
  agrees: z.boolean().describe('results match and the reasoning has no major gap'),
  // An answer written before problem kinds has a severity instead: a minor reads as "other", anything above as "wrong-method",
  // so it blocks as it did.
  problems: z.array(z.preprocess((p) => p && typeof p === 'object' && !('kind' in p) && 'severity' in p
    ? { ...p, kind: (p as { severity: unknown }).severity === 'minor' ? 'other' : 'wrong-method' }
    : p, verifyProblem)),
  computation: codeString().optional().describe('Python that recomputes numeric final results, or empty'),
  statedValues: z.array(z.object({ name: z.string(), value: z.string() })).optional().describe('the final numeric results the given solution states, one per printed line of the computation'),
  wellPosed: z.boolean().describe('the data of the STATEMENT are consistent and possible, and they determine the requested answer'),
  wellPosedReason: z.string().describe('one sentence: why the data determine exactly one answer, or why they do not'),
  dataProblems: z.array(z.string()).describe('each inconsistency or impossibility in the statement data, and each value the given solution uses that differs from the statement; empty when none'),
  consistency: codeString().describe('Python that recomputes from the STATEMENT alone every quantity the data fix twice or that must meet a constraint, and prints CONSISTENT or INCONSISTENT: <what>; empty only for a problem with no numeric data'),
});

/** One item the statement asks for, as the exercise check lists it (`itemProblems` checks it in code). */
const checkedItem = z.object({
  request: z.string().describe("the words of the statement that ask for this item"),
  answer: z.string().describe('your own answer to this item, reached from the statement alone'),
  quote: z.string().describe('the exact words of the GIVEN SOLUTION that state its answer to this item, copied character for character with their LaTeX; empty when it states none'),
  stated: z.boolean().describe('the quote states the answer in the form the item asks for'),
  matches: z.boolean().describe("the given solution's answer to this item equals yours"),
});
export const verifyItemsSchema = verifySchema.extend({ items: z.array(checkedItem).min(1) });
export type CheckedItem = z.infer<typeof checkedItem>;

/**
 * What "stated in the form asked" means, item by item, shared by the comparison and the reviewer. The forms come from the
 * real defects of the evaluation set and the 2026-11-20 re-checks: a graph given in one sentence or as a "[figure: …]"
 * placeholder, a set given by inequalities alone, a differentiability study that only names a corner point, a hypothesis
 * left implied, a length with no unit. A question cannot hold a figure, so a graph is answered by a full description.
 */
const STATED_FORMS = `The forms:
  - an equation the statement asks to write or balance is written out whole, with its coefficients;
  - a requested value is written with its unit, also a length or another quantity with an unusual unit; a pure number, an angle in radians or steradians, and a zero need none;
  - a yes-or-no question gets its yes or no in words; a request to study a property at a point (differentiability, continuity) gets the sentence that says whether the property holds there: naming the kind of point (angoloso, cuspide, salto) does not say it;
  - a requested classification or name is given; a requested count or total is written as one number; a requested set or interval is written as a set or an interval;
  - a request to formulate a hypothesis, to comment on a result or to explain gets sentences that do so explicitly for that item; a conclusion from which the reader could infer them is not stated;
  - a request to draw, trace or sketch a graph cannot be met by a figure here, so it is stated only by a description written for that item that names every feature a sketch shows: the domain and the behaviour at its ends (limits, asymptotes), where the function increases and decreases, its local extrema, and its special points (cusps, corners, jumps, excluded points, zeros where they matter); one or two sentences that name only some of them, or a bracketed placeholder such as [figure: …], are not stated;
  - a request to represent a set in the plane is stated only by words that name its shape and its boundaries (the left half of the annulus between radii 1 and 4, boundary included); inequalities or a set in polar form alone are not a representation.
An answer that is only implied, mentioned in passing or left for the reader to assemble from earlier lines or from parts is not stated;`;

const ITEMS_RULE = (language: string) => `First list the ITEMS: every result the statement asks for, one per lettered or numbered part and one per request inside a part (calcolare, determinare, scrivere, bilanciare, dimostrare, stabilire se, classificare, indicare, trovare, studiare). A request to explain or justify (motivare, giustificare, spiegare) belongs to the item it justifies. Solve each item yourself from the statement before you read the given solution. For each item return:
- request: the words of the statement that ask for it;
- answer: your own answer, concise;
- quote: the exact words of the GIVEN SOLUTION that state its answer to this item, copied character for character with their LaTeX (at most about 200 characters, one contiguous passage; for a description of a graph or a region, the whole description). Empty when the solution never states an answer to it;
- stated: true only when the quote states the answer in the form the item asks for. ${STATED_FORMS}
- matches: true when the given solution's answer to this item equals yours.
The code reads the items: an item with no quote, a quote that is not in the solution, or stated false is an answer the solution never gives. Write requests and answers in ${languageName(language)}.

`;

export function verifyPrompt(p: { language: string; statement: string; solution: string; profile?: SubjectProfile; items?: boolean; allValues?: boolean }) {
  const profile = p.profile ?? SUBJECT_PROFILES.other;
  const values = p.allValues
    ? 'statedValues lists every numeric value the GIVEN SOLUTION states, intermediate and final, in the order it states them, each with a short name and the value as written, in plain text with its unit and without LaTeX (for example "4.7 kΩ"). computation is a short Python program, math module only, no input and no files, that computes every one of those values from the data in the STATEMENT, never from the given solution (do not type a number of the solution into it), and prints one line per value, "name = value unit", with the same names, the value as a plain number in SI base units (4700 ohm, not 4.7 kohm; 0.0032 A, not 3.2 mA; kg, m, s) and the unit symbol after it.'
    : 'computation is a short Python program, math module only, no input and no files, that computes those final values from the data in the STATEMENT, not from the given solution. It prints one line per final value, "name = value unit", with the value as a plain number in SI base units (4700 ohm, not 4.7 kohm; 0.0032 A, not 3.2 mA; kg, m, s) and the unit symbol after it. statedValues lists the same values as the GIVEN SOLUTION states them, each with the name used in the printed line and the value as written, in plain text with its unit and without LaTeX (for example "4.7 kΩ").';
  return {
    system: `You are an independent examiner checking a textbook problem. First solve it yourself from the statement alone, then compare with the given solution. Report only what a student would get wrong or be confused by: a wrong number or unit, an answer the statement asks for that the solution never states, a step that does not follow, a missing hypothesis (${profile.hypotheses}) that changes the answer, a statement that lacks information. Do not report rigor or wording you would merely put differently, and do not complain about style.`,
    prompt: `STATEMENT:
${p.statement}

GIVEN SOLUTION:
${p.solution}

${p.items ? ITEMS_RULE(p.language) : ''}Return JSON: ${p.items ? 'items (as above), ' : ''}independentAnswer (your final results, concise), resultsAgree (true when every final result of the given solution equals yours, regardless of how it is argued), agrees (true only if additionally the reasoning has no major gap), problems (each with kind, message and a concrete suggested correction, written in ${languageName(p.language)}). Empty problems when everything is right. The kind is one of:
- wrong-value: a number in the solution or its answer is wrong (for example 1,002·10⁻¹⁰ m where the data give 1,001·10⁻¹⁰ m).
- wrong-unit: a result has a wrong or missing unit (for example "Q = 450R J", which is not in joules).
- answer-missing: something the statement explicitly asks for is never stated in the solution (for example it asks for the balanced equation and the solution never writes it). Use it only when the statement asks for that item in so many words.
- inconsistent-statement: the data contradict each other, or the problem has no solution as posed (for example a massless, frictionless piston at rest with different pressures on its two sides).
- wrong-method: a step is mathematically or physically wrong (for example a law applied outside its hypotheses, which changes the result).
- rigor: a hypothesis or a check an expert would state, which does not change the result (for example "say that x ≠ −3").
- wording: phrasing, notation or presentation.
- other: anything else.

The text may contain {{formula:@key}} or {{formula:key}}, which point to a numbered formula of the book, and links whose target starts with ref: (for example [Serie di funzioni](ref:section/...)), which point to another part of the book. The reader shows them as links: they are cross-references, not placeholders, and not problems.

Also, only when the ${p.allValues ? 'solution states numbers' : 'final answer is one or more numbers with a unit or a plain number'} (circuits, kinematics, stoichiometry and the like): ${values} For every other answer (an expression, a function, an interval, a limit, a proof, a choice among options) leave computation empty and statedValues an empty list.

Before you trust the solution, check the statement itself. Its data must be consistent and possible, for example: ${profile.constraints}. If the data admit no answer, or more than one, the problem is not well posed, even when the given solution says so itself or quietly uses other numbers.

Also return: wellPosed (false when the data are inconsistent, impossible or insufficient), wellPosedReason (one sentence), dataProblems (each problem in one sentence, in ${languageName(p.language)}; also list each place where the GIVEN SOLUTION uses a number that differs from the statement's data), and consistency: a short Python program, standard library only (math, fractions; no sympy, no numpy), no input and no files, that recomputes from the STATEMENT data alone every quantity the data determine in two ways or that must satisfy a constraint, and prints exactly one last line, CONSISTENT or INCONSISTENT: <what>. Compare floating-point values with a tolerance that fits the precision of the data. Leave consistency empty only for a problem with no numeric data.`,
  };
}

/** The KINDS paragraph of the exercise check, shared by its prompts. */
const PROBLEM_KIND_LINES = `- wrong-value: a number in the solution or its answer is wrong (for example 1,002·10⁻¹⁰ m where the data give 1,001·10⁻¹⁰ m).
- wrong-unit: a result has a wrong or missing unit (for example "Q = 450R J", which is not in joules).
- answer-missing: something the statement explicitly asks for is never stated in the solution.
- inconsistent-statement: the data contradict each other, or the problem has no solution as posed (for example a massless, frictionless piston at rest with different pressures on its two sides).
- wrong-method: a step is mathematically or physically wrong (for example a law applied outside its hypotheses, or an equality that does not hold), even when the final result is right; also an explanation that names one cause and leaves out another that matters as much, so that a student learns a wrong reason.
- rigor: a hypothesis or a check an expert would state, which does not change the result (for example "say that x ≠ −3").
- wording: phrasing, notation or presentation.
- other: anything else.`;

const CROSS_REFERENCES = 'The text may contain {{formula:@key}} or {{formula:key}}, which point to a numbered formula of the book, and links whose target starts with ref: (for example [Serie di funzioni](ref:section/...)), which point to another part of the book. The reader shows them as links: they are cross-references, not placeholders, and not problems.';

/** The blind solve of the exercise check: the statement only, never the solution. */
export const solveSchema = z.object({
  items: z.array(z.object({
    request: z.string().describe('the words of the statement that ask for this item'),
    answer: z.string().describe('your answer to this item'),
  })).min(1),
  computation: codeString().optional().describe('Python that computes every numeric answer and intermediate quantity from the statement, or empty'),
  wellPosed: z.boolean().describe('the data of the STATEMENT are consistent and possible, and they determine the requested answer'),
  wellPosedReason: z.string().describe('one sentence: why the data determine exactly one answer, or why they do not'),
  dataProblems: z.array(z.string()).describe('each inconsistency or impossibility in the statement data; empty when none'),
  consistency: codeString().describe('Python that recomputes from the STATEMENT alone every quantity the data fix twice or that must meet a constraint, and prints CONSISTENT or INCONSISTENT: <what>; empty only for a problem with no numeric data'),
});
export type SolveAnswer = z.infer<typeof solveSchema>;

export function solvePrompt(p: { language: string; statement: string; profile?: SubjectProfile }) {
  const profile = p.profile ?? SUBJECT_PROFILES.other;
  return {
    system: `You are an examiner who solves a textbook problem from its statement alone, carefully and completely, as a reference against which a student's or a textbook's solution will be checked. Mind the hypotheses (${profile.hypotheses}).`,
    prompt: `STATEMENT:
${p.statement}

${CROSS_REFERENCES}

Return JSON with:
- items: every result the statement asks for, one per lettered or numbered part and one per request inside a part (calcolare, determinare, scrivere, bilanciare, dimostrare, stabilire se, classificare, indicare, trovare, studiare). A request that asks two things is two items ("limitata superiormente e/o inferiormente" is one item for each bound, "iniettiva e suriettiva" one for each property). A request to explain or justify (motivare, giustificare, spiegare) belongs to the item it justifies. For each item: request (the words of the statement that ask for it) and answer (your answer, concise, in ${languageName(p.language)}: a value with its unit, a whole equation, an expression, a set, yes or no with the reason in a few words, a classification).
- computation: only when some answer is a number (circuits, kinematics, stoichiometry and the like), a short Python program, math module only, no input and no files, that computes from the statement data every numeric answer and every intermediate quantity a full solution would state on the way (amounts, partial results, the values substituted into the final formula). It prints one line per value, "name = value unit", with a short descriptive name, the value as a plain number and after it the unit that number is in (SI base units where they exist: 4700 ohm, not 4.7 kohm; 0.0032 A, not 3.2 mA; kg, m, s; a concentration as mol/L). Empty for every other kind of answer.
- The data check. The data must be consistent and possible, for example: ${profile.constraints}. The situation must also be possible as the statement describes it (a massless, frictionless piston cannot stay at rest with different pressures on its two sides), and every hypothesis the answer depends on must be stated or implied: a work or heat that depends on the path needs the path, and a process whose work or heat is asked must say whether it is reversible when the answer depends on it. A datum or result that is a known tabulated quantity of a real substance or reaction (a standard enthalpy or energy of a named reaction, a molar mass, a physical constant) must agree with its usual value within the precision given; one that does not is wrong data. wellPosed is false when the data are inconsistent, impossible, or do not determine one answer; wellPosedReason is one sentence; dataProblems lists each problem in one sentence, in ${languageName(p.language)}; consistency is a short Python program, standard library only (math, fractions; no sympy, no numpy), no input and no files, that recomputes from the data every quantity they determine in two ways or that must satisfy a constraint, and prints exactly one last line, CONSISTENT or INCONSISTENT: <what>. Compare floating-point values with a tolerance that fits the precision of the data. Leave consistency empty only for a problem with no numeric data.`,
  };
}

/** The comparison of the exercise check: the statement, the blind answers and the given solution. */
export const compareSchema = z.object({
  items: z.array(checkedItem).min(1),
  resultsAgree: z.boolean().describe('every result of the given solution equals the right answer'),
  agrees: z.boolean().describe('results match and the reasoning has no major gap'),
  problems: z.array(verifyProblem),
  statedValues: z.array(z.object({ name: z.string(), value: z.string(), final: z.boolean() })).describe('every number the given solution obtains by computation, intermediate or final'),
  computation: codeString().optional().describe('Python that recomputes every stated value the way the solution obtains it, or empty'),
  dataProblems: z.array(z.string()).describe('each place where the given solution uses a number that differs from the statement data; empty when none'),
});
export type CompareAnswer = z.infer<typeof compareSchema>;

export function comparePrompt(p: { language: string; statement: string; solution: string; answers: { request: string; answer: string }[]; printed: string; profile?: SubjectProfile }) {
  const profile = p.profile ?? SUBJECT_PROFILES.other;
  return {
    system: `You are an independent examiner checking a textbook solution against a reference solution of the same problem. Report only what a student would get wrong or be confused by: a wrong number or unit, an answer the statement asks for that the solution never states, a step that does not follow, a missing hypothesis (${profile.hypotheses}) that changes the answer. Do not report rigor or wording you would merely put differently, and do not complain about style.`,
    prompt: `STATEMENT:
${p.statement}

REFERENCE ANSWERS (solved from the statement alone):
${p.answers.map((a, i) => `${i + 1}. ${a.request}\n   ${a.answer}`).join('\n')}

REFERENCE COMPUTATION (Python, from the statement data) printed:
${p.printed.trim() || '(nothing)'}

GIVEN SOLUTION:
${p.solution}

${CROSS_REFERENCES}

Return JSON with:
- items: the reference items, in the same order. For each: request and answer as given (if you find a reference answer wrong, correct it here and say why in one problem of kind other); quote: the exact words of the GIVEN SOLUTION that state its answer to this item, copied character for character with their LaTeX (at most about 200 characters, one contiguous passage; for a description of a graph or a region, the whole description), empty when the solution never states an answer to it; stated: true only when the quote states the answer in the form the item asks for. ${STATED_FORMS} matches: true when the given solution's answer to this item equals the reference answer. The code reads the items: an item with no quote, a quote that is not in the solution, or stated false is an answer the solution never gives.
- resultsAgree (true when every result of the given solution equals the reference), agrees (true only if additionally the reasoning has no major gap), problems (each with kind, message and a concrete suggested correction, in ${languageName(p.language)}), empty when everything is right. Read every step of the given solution, not only its results: an intermediate value, an equality or a sign that does not hold is a problem even when the final result is right. A value rounded to the digits it shows is right when it is within one unit of its last digit (339 N for 339,7 N): do not report it. The kind is one of:
${PROBLEM_KIND_LINES}
- statedValues: every number the given solution obtains by computation, intermediate or final, in the order it states them: name, value (as written, in plain text with its unit and without LaTeX, for example "4.7 kΩ") and final (true for the answer to an item). For a final value whose quantity the reference computation printed, use the printed name. Empty when the solution computes no number.
- computation: when statedValues is not empty, a short Python program, math module only, no input and no files, that recomputes every value of statedValues the way the solution obtains it: from the statement data and from the values the solution states before it (so a rounded value the solution carries forward is used as rounded), never by typing the value itself. It prints one line per value, "name = value unit", with the same names, the value as a plain number and after it the unit that number is in (SI base units where they exist: 4700 ohm, not 4.7 kohm; kg, m, s; a concentration as mol/L). Otherwise empty.
- dataProblems: each place where the GIVEN SOLUTION uses a number that differs from the statement's data, in one sentence; empty when none.`,
  };
}

/**
 * Why a recomputed value differs from the solution's: the solution is wrong, or the program printed another unit or scale,
 * used another convention or tabulated constant, or is wrong itself. `reconcileMismatches` reads it in code.
 */
export const MISMATCH_CAUSES = ['solution-wrong', 'unit-or-scale', 'convention', 'program-wrong'] as const;
export type MismatchCause = (typeof MISMATCH_CAUSES)[number];

/** The reconcile step of the exercise check, asked only when a recomputed value differs from the solution's. */
export const reconcileSchema = z.object({
  mismatches: z.array(z.object({
    name: z.string().describe('the name of the value, as listed under MISMATCHES'),
    cause: z.enum(MISMATCH_CAUSES),
    why: z.string().describe('one sentence: what makes the two values differ'),
  })),
  programs: z.array(z.object({
    program: z.string().describe('the program name, as given under PROGRAMS'),
    code: codeString().describe('the corrected program; empty to keep it as it is'),
  })),
});
export type ReconcileAnswer = z.infer<typeof reconcileSchema>;

export function reconcilePrompt(p: { statement: string; solution: string; programs: { name: string; role: string; code: string; output: string }[]; mismatches: { name: string; program: string; computed: string; stated: string }[] }) {
  return {
    system: 'You check whether a value recomputed by a Python program really differs from the value a textbook solution states, or whether the program measured it differently. You are strict: a solution that is wrong stays wrong, however small the difference.',
    prompt: `STATEMENT:
${p.statement}

GIVEN SOLUTION:
${p.solution}

${CROSS_REFERENCES}

PROGRAMS:
${p.programs.map((x) => `--- ${x.name} (${x.role})\n${x.code.trim()}\n--- it printed:\n${x.output.trim() || '(nothing)'}`).join('\n\n')}

MISMATCHES (the code compared the printed value with the value the solution states, within one unit of its last digit):
${p.mismatches.map((m) => `- ${m.name}: ${m.program} printed ${m.computed}; the solution states ${m.stated}`).join('\n')}

For each mismatch, find why the two values differ and return its cause:
- solution-wrong: the solution's value is wrong (a slip, a wrong formula, a wrong datum, a rounding carried from an earlier rounded value that moves the result), or you cannot tell. This is the answer whenever the program computed the same quantity from the statement data in the same units with the same constants.
- unit-or-scale: the program printed the value in another unit or scale than its label says or than the solution uses (m³ for L, J/mol for kJ/mol, a percentage as a fraction).
- convention: the program used another convention than the solution (a sign convention, a reference state, another form of the same answer) or another tabulated constant that the STATEMENT does not give (a standard potential, a molar mass, R, g), and the solution's constant is an accepted tabulated value. A constant the solution uses that is not an accepted value is solution-wrong.
- program-wrong: the program computes another quantity or makes a mistake of its own.

For every program with a mismatch whose cause is not solution-wrong, return the corrected program: the same program with only that cause removed (print in the solution's unit, use the solution's convention or its tabulated constant, fix the program's own mistake), still computing from the statement data, and printing the same names in the format "name = value unit". Never type a value of the solution that the program is meant to check, and never make the program print a number because the solution states it. Leave the code empty for a program you keep as it is.`,
  };
}

/** The second look at a consistency program that failed while both calls of the check found the data fine. */
export const consistencyRecheckSchema = z.object({
  cause: z.enum(['data-wrong', 'program-wrong']),
  why: z.string().describe('one sentence: what is inconsistent in the data, or what is wrong in the program'),
  consistency: codeString().describe('for program-wrong, the corrected program; empty when the statement has no numeric data to check'),
});
export type ConsistencyRecheck = z.infer<typeof consistencyRecheckSchema>;

export function consistencyRecheckPrompt(p: { statement: string; code: string; result: string }) {
  return {
    system: 'You check whether a program that tests the data of a textbook problem found a real inconsistency, or is wrong itself. You are strict: data that contradict each other or are physically impossible stay wrong.',
    prompt: `STATEMENT:
${p.statement}

${CROSS_REFERENCES}

PROGRAM (it should recompute from the statement data every quantity they fix twice or that must meet a constraint, and print CONSISTENT or INCONSISTENT: <what> as its last line):
${p.code.trim()}

RESULT:
${p.result.trim()}

Decide the cause and return it:
- data-wrong: the data of the statement really contradict each other, are impossible, or disagree with a known tabulated value, as the program says.
- program-wrong: the data are fine and the program is wrong: a wrong formula, a crash, a tolerance tighter than the precision of the data, or a test of something that is not a constraint of the data (the answer to the problem itself, a property of the result).

For program-wrong, return in consistency the corrected program, standard library only (math, fractions), no input and no files, that checks the same constraints of the data and prints CONSISTENT or INCONSISTENT: <what> as its last line. Leave it empty only when the statement has no numeric data to check (a series, a limit or a function given by its formula).`,
  };
}

/** The step audit of the exercise check: every step of the given solution worked out again. */
export const stepAuditSchema = z.object({
  steps: z.array(z.object({
    quote: z.string().describe('the step, copied character for character from the given solution'),
    work: z.string().describe('your own computation of this step from the statement and the steps before it'),
    holds: z.boolean(),
    why: z.string().describe('when it does not hold, what is wrong; otherwise empty'),
  })),
});
export type StepAudit = z.infer<typeof stepAuditSchema>;

export function stepAuditPrompt(p: { language: string; statement: string; solution: string }) {
  return {
    system: 'You check a worked solution of a textbook exercise step by step, redoing each step yourself before comparing it with what the solution wrote.',
    prompt: `STATEMENT:
${p.statement}

GIVEN SOLUTION:
${p.solution}

${CROSS_REFERENCES}

Return JSON with steps: every step the given solution writes, in order: each equality, inequality, substitution, sign, derivative, integral, limit, interval, count and each claim a conclusion rests on, one step per entry. Each sentence of a description of a graph or of a region is a step too (an asymptote, a limit, where it increases, a point it passes through): check that what it says is true, not only that it is plausible. For each:
- quote: its exact words, copied character for character with their LaTeX;
- work: the result you get when you carry out that step yourself from the statement and the steps before it (the value of the integral or the limit, the expression after the substitution, the sign);
- holds: whether the step as written agrees with your work;
- why: when it does not hold, what is wrong, in one sentence in ${languageName(p.language)}; otherwise empty.
A value rounded to the digits it shows holds when it is within one unit of its last digit (339 N for 339,7 N holds). Wording and missing justifications are not your concern here, only whether each step is true.`,
  };
}

// ---------- enrichment ----------

export const enrichPickSchema = z.object({
  graphs: z.array(z.object({
    sectionId: z.string(),
    relation: z.string().describe('the relation between two quantities the graph plots, as the section writes it (a formula y = f(x) or a law with a parameter); empty when the section states none'),
    purpose: z.string(),
  })),
  ide: z.array(z.object({ sectionId: z.string(), purpose: z.string() })),
});

export function enrichPickPrompt(p: { sections: string; graphs: boolean; ide: boolean; lab: 'python' | 'matlab'; maxIde: number }) {
  const ide = p.lab === 'matlab'
    ? `at most ${p.maxIde} sections for a MATLAB example. The book teaches MATLAB, so give a script to every section whose commands, functions or methods a student should try (most of them); skip only sections with nothing to run`
    : `at most ${p.maxIde} section${p.maxIde === 1 ? '' : 's'} for a Python example`;
  return {
    system: `You decide where interactive material helps students learn. An interactive graph fits only where the section states a relation between two quantities, a formula y = f(x) or a law with a parameter, that a student understands better by seeing it on a plane; give that relation as the section writes it. It never fits classifications, structures, names, three-dimensional shapes, a few discrete values or a single computed result, and a made-up or schematic curve is worse than no graph. ${p.lab === 'matlab' ? 'MATLAB examples fit commands and functions worth trying, numerical methods, matrices, plots and computations worth running.' : 'Python examples fit numerical methods, sequences and series, approximations and computations worth running.'} Choose high-value places; it is fine to choose none.`,
    prompt: `Sections (id | title | summary):
${p.sections}

Pick ${p.graphs ? 'at most 2 sections for interactive function graphs' : 'no graphs'} and ${p.ide ? ide : `no ${p.lab === 'matlab' ? 'MATLAB' : 'Python'} examples`}. Return JSON with sectionId and purpose for each, and relation for each graph.`,
  };
}

const graphScale = z.enum(['linear', 'log']).optional().describe('"log" for a logarithmic axis (its domain must be positive); default linear');
const num = z.number();
/** One trace of a graph: what it draws and the formula or example of the section it comes from (`GraphTrace` in @smartbuilder/content). */
const graphTrace = z.object({
  kind: z.enum(['function', 'parametric', 'points', 'vline', 'bars']),
  label: z.string().describe('legend text; for a function or parametric curve it states the formula in plain text, e.g. "E = (0.0592/2)·log10(r)"'),
  source: z.string().describe('the formula or worked example of the section this trace comes from, copied exactly as the section writes it (LaTeX included)'),
  fn: codeString().optional().describe('kind function: y as an expression in x'),
  domain: z.tuple([num, num]).optional().describe('kind function: the part of the x axis where the law holds, if narrower than xDomain'),
  xt: codeString().optional().describe('kind parametric: x as an expression in t'),
  yt: codeString().optional().describe('kind parametric: y as an expression in t'),
  tRange: z.tuple([num, num]).optional().describe('kind parametric: the range of t'),
  points: z.array(z.object({ x: num, y: num, open: z.boolean().optional().describe('true for a hole: a point that does not belong to the graph') })).optional().describe('kind points'),
  value: num.optional().describe('kind vline: the x of the vertical line'),
  bars: z.array(z.object({ category: z.string(), value: num })).optional().describe('kind bars'),
});

/** The second graph of a pair, such as the phase under a Bode magnitude. It shares the first graph's x axis. */
export const graphPairSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  traces: z.array(graphTrace),
  yDomain: z.tuple([num, num]),
  yScale: graphScale,
  yLabel: z.string(),
});

export const graphSchema = z.object({
  verdict: z.enum(['graph', 'none']).describe('"none" when the section states no relation between two quantities that a plane graph can show'),
  reason: z.string().describe('one sentence: which stated relation the graph shows, or why there is none'),
  id: z.string(),
  title: z.string(),
  description: z.string(),
  traces: z.array(graphTrace),
  xDomain: z.tuple([num, num]),
  yDomain: z.tuple([num, num]),
  xScale: graphScale,
  yScale: graphScale,
  xLabel: z.string(),
  yLabel: z.string(),
  pair: graphPairSchema.optional().describe('a second graph on the same x axis, or null'),
});

export function graphPrompt(p: { language: string; purpose: string; relation?: string; section: string }) {
  return {
    system: `You design an interactive graph for a textbook in ${languageName(p.language)}. The graph shows a relation the section states, with the section's own formulas and numbers. Rules:
- Every trace comes from one formula or worked example of the section. Copy that formula or example into "source" exactly as the section writes it. Do not invent laws, "schematic" or "qualitative" curves, or numbers the section does not give; pick parameter values the section uses.
- The label of a curve states its formula in plain text, and "fn" is that same formula. Check the formula against the section once more before answering: signs, factors, which logarithm.
- The title, the labels and the axis titles are shown as plain text, with no LaTeX and no HTML. Write their maths in Unicode: x², e⁻ᵏᵗ, aₓ, √(x² + 1), 2x, a·b, ⌊x⌋, and − for minus. Write decimals ${langOf(p.language) === 'it' ? 'with a comma (1,5)' : 'with a point (1.5)'}. Never write < followed later by >, because the text between them is removed; write the comparison in words. An axis title names one quantity and its unit in under 50 characters, as "Tempo t (s)". Only "fn", "xt" and "yt" use the expression syntax below.
- Expressions use the variable x (t for parametric curves), numbers, + - * / ^, parentheses, the constants e and pi, and the functions sin cos tan asin acos atan sinh cosh tanh exp log log10 sqrt cbrt abs sign floor ceil; write every multiplication with * (2*x, not 2x). log is the natural logarithm and log10 the decimal one (in chemistry and physics texts "\\log" usually means log10). The builder samples the curves, so the graph shows exactly these expressions.
- One x axis is one quantity and one y axis is one quantity in one unit. Do not put different quantities or units on one axis; make a smaller graph instead.
- Trace kinds: "function" for y = f(x); give "domain" when the law holds only on part of the axis (one branch, a phase of a process, until a concentration reaches zero). "parametric" for circles, ellipses, rays, closed or vertical curves. "points" for values at single points, isolated points and holes ("open": true). "vline" for a vertical line such as an isochore. "bars" for a few values of distinct cases (before and after, classes, compounds). Leave the fields of the other kinds null.
- No two traces may coincide. A step function or a function with a pole is one "function" trace; the builder breaks the line at jumps and poles.
- Answer verdict "none" when the section has no relation between two quantities worth exploring on a plane: classifications, structures and names, three-dimensional shapes, a single computed value. A wrong or made-up graph is worse than none.
Choose domains that show the behaviour the text discusses. An axis can be logarithmic ("xScale" or "yScale" set to "log", null otherwise): its domain is then in data units and must be positive (a frequency axis from 10 to 100000, a decay over several orders of magnitude), and values stay plain numbers, so a gain in dB is a linear y axis with an expression in dB such as 20*log10(...). A Bode plot is two graphs that share one log frequency axis: the magnitude is the graph and the phase is "pair", which takes the graph's xDomain, xScale and xLabel; otherwise "pair" is null.`,
    prompt: `Purpose: ${p.purpose}
${p.relation ? `Relation to plot, as the section states it: ${p.relation}\n` : ''}Section text:
${p.section}

Return JSON: verdict, reason, id (kebab-case), title and description in ${languageName(p.language)} (the description tells the student what to look at), traces, xDomain, yDomain, xScale, yScale, xLabel, yLabel, pair.`,
  };
}

/** The independent check of one graph: the curve each trace must show, written from the section without seeing the data. */
export const graphCheckSchema = z.object({
  traces: z.array(z.object({
    label: z.string(),
    expected: codeString().describe('the curve this trace must show, as an expression in x (log = natural log, log10 decimal; C, C1, C2 for constants the section gives no value for, one value each in the whole graph); empty when the trace is not a curve y = f(x)'),
    problem: z.string().describe('a contradiction between the section and this trace (its label, interval, values or source) or the axes; empty when there is none, never a remark'),
  })),
  fit: z.enum(['fits', 'not-a-function-graph']).describe('"not-a-function-graph" when the section states no relation that this plane graph can show'),
});

export function graphCheckPrompt(p: { language: string; section: string; graph: { title: string; xLabel: string; yLabel: string; traces: { label: string; source?: string; where: string }[] } }) {
  return {
    system: `You check an interactive graph of a textbook in ${languageName(p.language)} against the section it illustrates. You are not shown the formulas the graph was drawn with. From the section's own formulas and numbers, write for each trace the function y = f(x) it must show, with x the quantity on the x axis. Use x, numbers, + - * / ^, parentheses, e, pi and sin cos tan asin acos atan exp log log10 sqrt abs floor; log is the natural logarithm and log10 the decimal one. When the curve needs a constant the section gives no value for (an additive constant, a reference level), write it as C, or C1 and C2 for two, and the builder fits it to the data. C, C1 and C2 each have one value in the whole graph: when traces differ in a constant, write each trace's own value as a number. Leave "expected" empty for a trace that is not a curve y = f(x) (points, a vertical line, bars, a parametric curve).
Each trace comes with its kind and where it is drawn: the x interval of a curve, the values of points, bars and vertical lines. Use "problem" only for a contradiction with the section: a label, sign, factor or formula the section does not state, a curve drawn on an interval where the section's law does not hold (a branch on the wrong side of the axis, a concentration below zero), a value that differs from the section's, an axis that names the wrong quantity. Otherwise leave "problem" empty: it is not for notes, and a trace that is not a curve y = f(x) is not a problem.`,
    prompt: `Section text:
${p.section}

Graph: "${p.graph.title}"
x axis: ${p.graph.xLabel}
y axis: ${p.graph.yLabel}
Traces:
${p.graph.traces.map((t, i) => `${i + 1}. ${t.label}: ${t.where}${t.source ? `   (source: ${t.source})` : ''}`).join('\n')}

Return JSON: traces (label, expected, problem) in the same order, and fit.`,
  };
}

/** The lab example's small fields. Its code is the plain text before them (see `ideParser`). */
export const ideMetaSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  expectedOutput: z.string().describe('what the program prints, exactly or approximately'),
});
/** Parses a lab answer into `{ id, title, description, expectedOutput, code }`. */
export const ideParser = bodyParser('code', 'code', ideMetaSchema);

/** What the MATLAB lab (numbl in the reader) can run. Functions it lacks make the check fail, so the writer avoids them. */
const MATLAB_LAB_RULES = `It runs in numbl, a MATLAB-compatible interpreter in the browser: core MATLAB only, no toolboxes (no syms, no Optimization or Statistics toolbox), no input(), no files, no network. Available: scalars, vectors and matrices, : and end indexing, element-wise operators, A\\b, lu, qr, chol, inv, det, norm, cond, eig, rank, linspace, zeros, ones, eye, diag, triu, tril, rand, size, length, numel, sum, cumsum, prod, max, min, abs, sort, find, any, all, mod, floor, round, the elementary functions, polyval, polyfit, roots, interp1, trapz, diff, meshgrid, fzero, integral, hilb, vander, magic, anonymous functions with @, for, while, if/elseif/else, switch, break, logical operators, fprintf, disp, sprintf, num2str, error, tic/toc, and 2-D plots (plot, semilogy, semilogx, loglog, bar, subplot, hold on, figure, xlabel, ylabel, title, legend, grid on, axis). Not available: format long or format short (print digits with fprintf instead), eval, fminsearch, fminbnd, spline, pchip, ode45, quad, 3-D plots (surf, mesh, plot3, contour), text annotations, input(). Define your own functions as local functions at the end of the script, after the code that calls them; a script never starts with a function. Do not rely on how MATLAB displays a value without a semicolon beyond the variable name and its value: show results with fprintf or disp.`;

export function idePrompt(p: { language: string; purpose: string; section: string; lab: 'python' | 'matlab' }) {
  const lang = languageName(p.language);
  return {
    system: p.lab === 'matlab'
      ? `You write a short MATLAB script for a textbook in ${lang} that teaches MATLAB. ${MATLAB_LAB_RULES} Under 60 lines; it prints its results (and may draw at most 2 figures). Comments, printed labels, plot titles and labels in ${lang}. Use the commands and functions the section explains, in the way it explains them.`
      : `You write a short Python 3 example for a textbook in ${lang}. It runs in Pyodide in the browser: standard library only (math, fractions, decimal, itertools, statistics), no numpy, no matplotlib, no input(), no files, no network, under 40 lines, prints its results. Comments and printed labels in ${lang}.`,
    prompt: `Purpose: ${p.purpose}
Section text:
${p.section}

${bodyFormatRule('the program code', true)} The JSON object has id (kebab-case), title, description (what the student should try changing) and expectedOutput (what the program prints, exactly or approximately).`,
  };
}

// ---------- review ----------

export const reviewSchema = z.object({
  issues: z.array(z.object({
    sectionId: z.string(),
    quote: z.string().describe('verbatim text from the chapter that the issue points at, max 200 chars'),
    severity: z.enum(['blocker', 'major', 'minor']),
    // Style categories ("clarity", "repetition") are not offered any more. Issues stored with them still load and show: the stored category is a plain string.
    category: z.enum(['correctness', 'missing-hypothesis', 'unsupported', 'coverage', 'notation', 'figure', 'language']),
    message: z.string(),
    suggestion: z.string(),
  })),
});

export function reviewPrompt(p: { language: string; chapterTitle: string; chapter: string; evidence: string; objectives: string; notation?: string; examSymbols?: string[]; handled?: string; changes?: string; program?: string; profile?: SubjectProfile }) {
  const lang = languageName(p.language);
  const profile = p.profile ?? SUBJECT_PROFILES.other;
  return {
    system: `You are an independent reviewer of a university textbook chapter written in ${lang}. You did not write it. Find real problems: wrong statements or computations, theorems missing hypotheses, claims the evidence does not support, objectives not covered, inconsistent notation, explanations that mislead, figures that do not match the text, text not in ${lang}. Quote the exact text each issue refers to.

Figures (:::image blocks; a structure's alt text ends with the formula of the species drawn): report a figure whose caption, alt text or formula does not match the text and a figure that shows something wrong. Use category "figure", severity major for a figure that shows something wrong and minor for a caption or label that is off. Never report a missing figure and never report a figure because it adds little: whether the section needs one is the writer's choice.

Statements are numbered automatically per chapter when the book is compiled: boxes (:::definition, :::theorem, :::proof, :::example, :::mistake, :::remark) and bold labels (Teorema, Definizione, ...). Ignore their numbers in this source text, and do not report a box for having no number or for its ::: lines.

A symbol that differs from the one the exam papers use for the same quantity is a major notation finding, reported once per symbol with the places where it occurs, unless the notation fixed for the whole book defines another symbol for that quantity. The book's notation wins over the exam papers, as it does for the writer.

A chapter's last section may be its exam guide ("Come viene chiesto all'esame" / "How the exam asks it"): it is written from past exam questions, not from the sources, so do not report its examples or session counts as unsupported; check its methods and its mathematics like any other section.

Calibration: report each problem once, at the place where it is, not again in every section it touches. Do not report wording you would merely phrase differently, alternative presentations or matters of taste. A missing hypothesis is a blocker only when the statement is false without it; otherwise it is major. Cases the setting already excludes are not missing hypotheses: ${profile.excluded}. Do not report those. Report every error you find; there is no limit.

Style is not your job. Do not report wording, tone, length, order of presentation, repetition or "could be clearer", at any severity.`,
    prompt: `Chapter: ${p.chapterTitle}
Objectives per section:
${p.objectives}

Notation fixed for the whole book (symbols defined here need no definition in the chapter):
${p.notation || '(standard)'}
${p.examSymbols?.length ? `\nSymbols used in the exam papers on this chapter's topics: ${p.examSymbols.join(', ')}.\n` : ''}
${p.program ? `COURSE PROGRAM ITEMS the chapter's sections teach (the exam covers these and nothing else): material clearly outside them is at most a minor issue (the one minor that is not about a wrong word), category "coverage", saying it is outside the program; do not invent scope and do not ask for topics the program does not list.\n${p.program}\n\n` : ''}${p.changes ? `${p.changes}\n\n` : ''}${p.handled ? `${p.handled}\n\n` : ''}CHAPTER TEXT (sections are marked with their ids):
${p.chapter}

EVIDENCE the writer had (verbatim source passages):
${p.evidence}

Return JSON issues (message and suggestion in ${lang}). Blocker: wrong mathematics or a false statement in the setting the text describes, so a student who follows it gets a wrong result. Major: missing hypothesis, unsupported claim, uncovered objective, misleading explanation. A statement, formula, example, equivalence or caption that is false as written is category "correctness" and at least major, even when the final result is right. Minor: only a wrong word, symbol, unit or reference that could mislead a student (a symbol that differs from the one in the statement, a wrong unit, a link to the wrong formula); anything that is only style or could be said better is not an issue. When writing a suggestion for a missing hypothesis or an edge case, place a missing hypothesis inside the theorem's statement, and place any other edge case or technical qualification in a :::remark{title="${p.language === 'it' ? 'Casi particolari' : 'Special cases'}"} after the paragraph, never as a clause appended to the main sentence of an explanation. Return an empty list if the chapter is correct.`,
  };
}

// ---------- second opinion on review findings ----------

export const secondOpinionSchema = z.object({
  findings: z.array(z.object({
    index: z.number().int().min(1).describe('the number of the finding in the list'),
    verdict: z.enum(['real', 'not-real']),
    severity: z.enum(['blocker', 'major', 'minor']).describe('the severity it deserves; never higher than the one given'),
    reason: z.string().describe('one short sentence; for a finding with several points, say which points hold'),
    points: z.array(z.number().int().min(1)).optional().describe('for a finding with several points: the numbers of the points that hold (2 for point 3.2 of finding 3)'),
  })),
});

/** A second model checks each finding of the reviewer against the text and the sources before the author sees it. */
export function secondOpinionPrompt(p: { language: string; notation?: string; examSymbols?: string[]; findings: string; text: string; evidence: string }) {
  const lang = languageName(p.language);
  return {
    system: `You check the findings another reviewer made on a university textbook written in ${lang}. Reviewers are useful but they also invent problems. For each finding, read the quoted passage in its context and decide whether the problem is real in the text as written.

A finding is not real when the text already says what the finding asks for (here or in an earlier passage it builds on), when it misreads the text, when its counterexample needs a case the setting excludes or that the course never meets (a negative angular frequency, an open system in a chapter about closed ones, dividing by a quantity that is nonzero in the setting), or when it is a preference about wording. A finding that the text writes a symbol differently from the exam papers is real, and not a preference about wording, when the exam symbols below use another symbol for that quantity and the notation fixed for the whole book defines none for it. When the book's notation defines the symbol, the finding is not real.

A finding may list several points that independent reviewers raised about the same passage (numbered 3.1, 3.2, ...). They can be different problems: check each one. The finding is real when any of its points is real; say in the reason which points hold and list their numbers in "points". Its severity is that of the points that hold.

Severity: blocker only if a student who follows the text gets a wrong result in the setting the text describes; major for a missing hypothesis that matters, an unsupported claim, a misleading explanation or a symbol that differs from the exam papers in the way described above; minor for everything else. You may keep or lower the severity, never raise it. Be strict about mathematics and physics: a real error stays real even when it is small.`,
    prompt: `Notation fixed for the whole book:
${p.notation || '(standard)'}
${p.examSymbols?.length ? `\nSymbols used in the exam papers on this chapter's topics: ${p.examSymbols.join(', ')}.\n` : ''}
FINDINGS:
${p.findings}

TEXT (sections are marked with their ids):
${p.text}

EVIDENCE the writer had (verbatim source passages):
${p.evidence || '(none)'}

Return JSON {"findings": [{"index": <number>, "verdict": "real"|"not-real", "severity": "blocker"|"major"|"minor", "reason": "...", "points": [<numbers of the points that hold, only for a finding with several points>]}]} with one entry per finding.`,
  };
}

// ---------- check of an applied fix ----------

export const fixCheckSchema = z.object({
  changes: z.array(z.object({
    block: z.number().int().min(0).describe('the number of the changed block, from the [B..] labels'),
    verdict: z.enum(['good', 'harmful']),
    reason: z.string().describe('one short sentence'),
  })),
  issues: z.array(z.object({
    index: z.number().int().min(1).describe('the number of the issue in the list'),
    fixed: z.boolean(),
    reason: z.string().describe('one short sentence, why it is not fixed; empty when it is'),
  })),
});

/** A cheap second look at an AI fix before it replaces the text. */
/** Marks where the builder cut a long block before showing it to a model. */
export const CUT = '[… cut here by the builder for length]';

export function fixCheckPrompt(p: { language: string; issues: string; changes: string; additive?: boolean }) {
  return {
    system: `You check edits made to a university textbook written in ${languageName(p.language)}. Each edit was meant to fix a listed problem. Judge every changed block and every issue; be strict about mathematics, lenient about style.`,
    prompt: `ISSUES THE EDITS SHOULD FIX:
${p.issues}

CHANGED BLOCKS (old text, new text and the neighbouring blocks for context):
${p.changes}

The marker "${CUT}" is where the builder shortened a block for this check; it is not in the book, so never judge a block unfinished because of it.

For each changed block give a verdict. "harmful" means the new text introduces a mathematical error or a false statement, removes content the issues did not ask to remove, changes the meaning beyond what the issues asked, or adds more than one new sentence of claims, caveats or explanations the issues did not ask for. Putting a requested edge case or qualification in a :::remark block after the paragraph (instead of appending a clause to the main sentence) is good when it answers the issue. Otherwise "good".${p.additive ? ' Issues marked [add material] ask for new material (more depth, a missing proof): adding it is what they ask, so it is good when it is correct, complete and consistent with the rest of the section.' : ''}
For each issue say whether the edits fixed it ("fixed": true) or not; if not, give the reason in one short sentence.

Return JSON {"changes": [{"block": <number>, "verdict": "good"|"harmful", "reason": "..."}], "issues": [{"index": <number>, "fixed": <boolean>, "reason": "..."}]}.`,
  };
}

// ---------- check of a claim that the text already fixes a problem ----------

export const resolutionCheckSchema = z.object({
  issues: z.array(z.object({
    index: z.number().int().min(1).describe('the number of the problem in the list'),
    resolved: z.boolean(),
    reason: z.string().describe('one short sentence: where the text fixes it, or what is still wrong'),
  })),
});

/** A fix model said the section already fixes a problem and changed nothing for it. A cheap model looks at the text as it stands. */
export function resolutionCheckPrompt(p: { language: string; issues: string; text: string }) {
  return {
    system: `You check whether a university textbook section written in ${languageName(p.language)} already fixes problems that a reviewer reported earlier. Another model claims that it does. Judge from the section as it stands now, never from the claim. A problem is resolved only when the text now says what the problem asked for, correctly: the hypothesis is stated, the statement is true, the symbol or reference is right. If the passage the problem quoted is no longer in the section, the problem is resolved only when what is there instead does not have the problem. Be strict about mathematics.`,
    prompt: `PROBLEMS, each with the claim that the text already fixes it:
${p.issues}

SECTION AS IT STANDS (the blocks the problems point at, with their neighbours; "[…]" marks blocks left out):
${p.text}

Return JSON {"issues": [{"index": <number>, "resolved": <boolean>, "reason": "..."}]} with one entry per problem, the reason in ${languageName(p.language)}.`,
  };
}

// ---------- revision ----------

export function revisePrompt(p: { language: string; markdown: string; requests: string; evidence: string; knownFormulas: string; sectionIds: string }) {
  const remarkTitle = p.language === 'it' ? 'Casi particolari' : 'Special cases';
  return {
    system: `You revise one section of a textbook in ${languageName(p.language)}. Apply the requested changes and nothing else; keep everything that is not affected word for word, including [[nX]] markers and formula keys. A missing hypothesis or edge case found by a review goes into the theorem's statement when it is a hypothesis, and otherwise into a :::remark{title="${remarkTitle}"} after the paragraph (never nested inside another box), never as a clause appended to the main sentence of an explanation.\n\n${formatRules(p.language)}`,
    prompt: `REQUESTED CHANGES:
${p.requests}

EVIDENCE NOTES:
${p.evidence || '(none)'}

Known formula keys: ${p.knownFormulas || '(none)'}
Section ids you may link to: ${p.sectionIds}

CURRENT SECTION:
${p.markdown}

Return JSON {"markdown": "..."} with the full revised section.`,
  };
}

// ---------- targeted revision ----------

export interface PatchAnswer extends ParsedPatch { figures: z.infer<ReturnType<typeof figureSchemaFor>>[] }

/**
 * Reads the plain-text patch answer (see PATCH_MARK). Figure specs are JSON and are checked against the figure schema,
 * which is built only when the fix may add a figure (a figure problem or an instruction). Without that, a figures part is ignored.
 * A malformed answer gets the standard repair turn of runRole, with the problem named.
 */
export function patchParser(figures: FigureSetup | null, limits: { blocks: number; issues: number }): (text: string) => { ok: true; data: PatchAnswer } | { ok: false; problem: string } {
  const specs = z.array(figureSchemaFor(schemaKinds(figures)));
  const raw = rawJsonSchema(specs);
  return (text) => {
    const read = parsePatchAnswer(text, limits);
    if (!read.ok) return read;
    if (!figures || !read.data.figures) return { ok: true, data: { ...read.data, figures: [] } };
    const parsed = specs.safeParse(sanitizeModelValue(fillAbsentNulls(dropOptionalNulls(read.data.figures, raw), raw), raw));
    return parsed.success ? { ok: true, data: { ...read.data, figures: parsed.data } } : { ok: false, problem: `The figures part does not match the figure format: ${describeIssues(parsed.error)}` };
  };
}

/** Asks only for the blocks that must change, so a fix costs a few paragraphs of output instead of the whole section. */
/** `refused` holds the reasons the builder refused an earlier fix for these problems (a retry on the writer's route). */
export function patchPrompt(p: { language: string; blocks: string; requests: string; evidence: string; knownFormulas: string; sectionIds: string; minimal?: boolean; additive?: boolean; issues?: boolean; figures?: FigureSetup | null; guards?: { figures?: boolean; removals?: boolean } | null; refused?: string[] }) {
  const remarkTitle = p.language === 'it' ? 'Casi particolari' : 'Special cases';
  // Fixes for review issues stay small: new explanatory sentences were what the next review found fault with.
  const minimal = p.minimal ? ' Make the smallest edit that fixes each problem: correct or narrow the sentence at fault. Do not add caveats, explanations or new claims the problem does not ask for; at most one new sentence per problem. When a formula is wrong, rewrite its body in the same block and keep its key: a fix that deletes the formula is not applied.' : '';
  // Program problems (thin coverage, a missing proof) ask for material the section lacks. They are the one case where a fix grows the text.
  const additive = p.additive ? ' Problems marked [add material] ask for content the section lacks: write it in full (definitions, statements with every hypothesis, worked steps, the complete proof), in the style of the section, from the evidence notes when there are any and otherwise the standard version. Put it in the text of the existing block it belongs after; there is no way to add a new block. The limit of one new sentence applies to the other problems only.' : '';
  const caveatRule = ` A missing hypothesis or edge case found by a review goes into the theorem's statement when it is a hypothesis, and otherwise into a :::remark{title="${remarkTitle}"} after the paragraph (included in the block text after a blank line, never nested inside another box), never as a clause appended to the main sentence of an explanation.`;
  return {
    system: `You fix specific problems in one section of a textbook in ${languageName(p.language)}. The section is split into numbered blocks. Change as few blocks as possible and return only those, each rewritten in full.${minimal}${additive}${caveatRule} Keep [[nX]] citation markers and formula keys of text you keep. Keep existing :::image blocks unchanged unless a problem is about that figure. A box (:::definition, :::theorem and the other kinds) stays a box with its opening and closing lines; correct the text inside it. The :::solution block of an example stays last in the example, with its own opening and closing lines.${p.guards ? `\n\n${guardRules(p.guards)}` : ''}\n\n${formatRules(p.language)}${p.figures ? `\n\nAdd a figure only when a problem or the author's instruction asks for one: put its spec in the "${PATCH_MARK} figures" part and an :::image block in the block it belongs to. Otherwise write no figures part.\n${figureRules(p.figures)}` : ''}`,
    prompt: `PROBLEMS TO FIX:
${p.requests}
${p.refused?.length ? `\nEARLIER ATTEMPT:\nAn earlier fix for these problems was not applied because ${p.refused.join('; ')}. The section below does not contain that fix. Fix the listed problems without that fault: change only the sentences at fault and keep every other line, list item and block as it is.\n` : ''}
EVIDENCE NOTES:
${p.evidence || '(none)'}

Known formula keys: ${p.knownFormulas || '(none)'}
Section ids you may link to: ${p.sectionIds}

SECTION (blocks labelled [B0], [B1], …; the labels are not part of the text):
${p.blocks}

Answer in plain text, not JSON, in parts. Each part starts with a line that begins with ${PATCH_MARK}:
${PATCH_MARK} block <number> | issues <numbers of the problems it answers, like 1, 3>
<the full new text of that block, exactly as it goes in the book: write backslashes, $ and every other character as they are, with no escaping>
${PATCH_MARK} delete <number> | issues <numbers>
(no text: the block is removed)${p.issues ? `
${PATCH_MARK} resolved | issues <numbers>
<one sentence: where the section as it stands already fixes these problems. Use it only when no change is needed for them.>` : ''}${p.figures ? `
${PATCH_MARK} figures
<a JSON array with the specs of the figures the new text adds>` : ''}
Give each block once. To add a paragraph, include it in the text of the block it follows. When nothing needs to change and no problem is resolved, answer only: ${PATCH_MARK} none`,
  };
}

// ---------- figures pass ----------

export const figuresPassSchemaFor = (figures: FigureSetup) => z.object({
  figures: z.array(figureSchemaFor(schemaKinds(figures)).extend({
    afterBlock: z.number().int().min(1).describe('number of the block the figure illustrates, from the [n] labels; the figure goes right after it'),
    issue: z.number().int().min(1).nullable().optional().describe('when the task lists numbered review problems, the number of the one problem this figure answers; otherwise leave null'),
  })),
  noFigureReason: z.string().nullable().optional().describe('leave null'),
});

/** Figures for a section that is already written: the model places and designs them, the text stays as it is. */
export function figuresPassPrompt(p: { language: string; bookTitle: string; chapterTitle: string; sectionTitle: string; blocks: string; existing: string; room: number; figures: FigureSetup; elsewhere?: string; brief?: string }) {
  const lang = languageName(p.language);
  return {
    system: `You add figures to one section of a university textbook in ${lang}: "${p.bookTitle}". The text is final and you do not change it. You choose where figures go and design them; the builder draws them and puts each one after the block you name.

${figureRules(p.figures)}

In this task you do not write :::image blocks or any text: return each figure with "afterBlock" and the builder inserts it. Captions and alt text are in ${lang}.`,
    prompt: `CHAPTER: ${p.chapterTitle}
SECTION: ${p.sectionTitle}
Figures the section already has: ${p.existing || '(none)'}
${p.elsewhere ? `Figures other sections already show (the book never repeats a picture: do not propose any of these again, nor the same species, photo or diagram with another caption):\n${p.elsewhere}\n` : ''}
TEXT, numbered by block:
${p.blocks}
${p.brief ? `\nA REVIEW FOUND A FIGURE MISSING. What it asks for:\n${p.brief}\nDesign the figures that answer it, and give each figure the number of the problem it answers in "issue". When no figure fits the text, return none and say why in one sentence.\n` : ''}
INSTRUCTIONS
- Add at most ${p.room} figure${p.room === 1 ? '' : 's'}, each right after the block it illustrates. Do not repeat what an existing figure shows.
- Every number, species, label and direction in a figure must match the text exactly.
- Return JSON: figures, noFigureReason (${p.brief ? 'null, or why you propose no figure' : 'leave null'}).`,
  };
}

export const figureCheckSchema = z.object({
  figures: z.array(z.object({
    index: z.number().int().min(1),
    keep: z.boolean(),
    reason: z.string().describe('one short sentence'),
  })),
});

/** A second model decides whether each proposed figure earns its place, before any photo is searched or file drawn. */
export function figureCheckPrompt(p: { language: string; items: string; kinds?: readonly FigureKind[] }) {
  const seeing = listOf((p.kinds ?? FIGURE_KINDS).map((k) => KIND_SEEING[k]));
  return {
    system: `You check figures proposed for a university textbook in ${languageName(p.language)}. Keep a figure when it lets the student see something the passage explains: ${seeing}. Seeing these helps even when the text also describes them. The passage is the paragraph the figure follows, with the paragraphs around it. ${(p.kinds ?? FIGURE_KINDS).includes('drawing') ? 'A drawing is judged by its "shows" text: keep it when that text describes a specific picture the passage discusses, and drop it when it is vague or describes a different circuit, structure or setup than the passage. ' : ''}Drop a figure that is decorative, that shows something the section does not discuss, an energy-level diagram used as a flow chart or conversion scheme, that does not match the passage (another species, other numbers or labels, a wrong direction), or that adds nothing a plain sentence does not already give (a straight line for a simple proportionality, a lone ion).`,
    prompt: `PROPOSED FIGURES, each with the passage it follows (the paragraph right before the figure comes last):

${p.items}

Return JSON {"figures": [{"index": <n>, "keep": true|false, "reason": "..."}]} with one entry per figure.`,
  };
}

// ---------- a function plot against its text ----------

/** Where the plot stands in the section text its check reads. */
export const PLOT_HERE = '>>> THE PLOT IS HERE <<<';

/** What makes a plot wrong, for the check that looks for it and the one that confirms it. */
const PLOT_MISTAKES = `A plot is wrong when a careful lecturer would call it a mistake:
- a curve with another formula, constant, base of the logarithm, power or unit than the text, the caption or the worked example it illustrates;
- a labelled point that is not where the text or the caption says, or is off the curve it belongs to (a label may round a value, but the point has to be on the curve); a point labelled as a maximum, a minimum or an end that is beside it; a point drawn open although the function has that value there, or filled although it does not; a jump with no filled and empty end points, when the text defines which value the function takes there;
- a curve that stops before the end of what the text, the caption or the alt text describes, or goes on past it (outside the interval [a, b] of a theorem, a height below the ground, a motion after it ended, a value that cannot be negative), misses a branch, has a gap where the function has values, or is joined where the function jumps;
- curves that do not meet, join or stay above one another where the text says they do;
- a part the text, the caption or a label talks about that is outside the plot or squeezed so that it cannot be seen; a curve cut off by the top or the bottom of the plot although it stays finite there, when the cut hides its maximum or minimum, the end of a process or a motion, or more than a quarter of the curve;
- a shape that contradicts the mathematics, the physics or the chemistry: another monotonicity or asymptote, distributions of the same quantity whose areas differ, values far from the real ones of a named substance;
- a geometric picture (a circle, a vector at an angle, perpendicular lines, a mirror image in y = x, a triangle) whose axes have different units of length, so its angles and shapes are false;
- a label, a caption or an alt text that writes a quantity with another symbol than the text (γ for the constant the text calls λ), because a student looks for a second quantity;
- an element of the setup that the caption promises and the plot does not show, or a caption or alt text that describes something the plot does not have (a shaded region, a straight line where the curve bends, a parabola where the curve is a cosine) or states something false. Read each phrase of the caption and the alt text literally, as a student would, and ask whether it is true in mathematics and in physics.

Not a mistake: colours, label placement, wording, rounding within the digits the text gives, a schematic curve of the right shape where the text gives no numbers, an example value the text leaves open, a curve that leaves the plot beside a vertical asymptote or near the edge of the x axis (the outer arms of a parabola, the end of an exponential) when the cut hides nothing of that kind, leaving out something neither the caption nor the alt text promises, and different units of length on the axes of an ordinary graph of one quantity against another.`;

export const plotCheckSchema = z.object({
  comparisons: z.array(z.object({
    source: z.string().describe('what the text, the caption, the alt text or a label says, in a few words'),
    plot: z.string().describe('what the plot shows for it, with the numbers of the measurements'),
    agrees: z.boolean(),
  })),
  geometric: z.boolean().describe('true when a student reads angles, lengths or shapes off the picture itself: vectors, triangles, circles, two paths at an angle the text names, perpendicular lines, a mirror image in a line, the complex plane; false for a graph of one quantity against another and for the trajectory y(x) of a body'),
  problems: z.array(z.string()).describe('one or two sentences for each real mistake, with the numbers; empty when the plot is right'),
});

const plotBlock = (p: { caption: string; alt: string; facts: string[] }) => `CAPTION: ${p.caption || '(none)'}
ALT TEXT (read aloud to students who cannot see the plot): ${p.alt || '(none)'}
WHAT THE PLOT SHOWS, measured by a program (these numbers are exact; do not work them out again):
${p.facts.map((f) => `- ${f}`).join('\n')}`;

/** Compares one function plot, measured by plotFacts, with the section it stands in. */
export function plotCheckPrompt(p: { language: string; title: string; text: string; caption: string; alt: string; facts: string[] }) {
  return {
    system: `You check a function plot of a university textbook in ${languageName(p.language)} against the text around it. The plot was drawn by a program from a specification another model wrote, and some of those specifications have mistakes. You get the section, with the place of the plot marked, and the plot as measured numbers.

In expressions log is the natural logarithm, log10 has base 10, and angles are in radians.

${PLOT_MISTAKES}

Work in this order. First find what the plot illustrates: the formula, the worked example, the definition. Work out from the text what the plot should show: the values at the ends and at the special points, the units, the shape. Then write one comparison for each of these, for each curve, each labelled point, each statement of the caption and of the alt text. Then say whether the picture is geometric. Last, list as problems the comparisons that fail and are a real mistake by the rules above. Report every real mistake, and nothing else.`,
    prompt: `SECTION "${p.title}":
${p.text}

${plotBlock(p)}

Return JSON {"comparisons": [...], "geometric": true|false, "problems": [...]}, in English. The program judges the units of the axes from "geometric", so leave them out of the problems.`,
  };
}

export const plotFixSchema = z.object({
  verdicts: z.array(z.object({ index: z.number().int().min(1), real: z.boolean(), reason: z.string().describe('one short sentence, with the computation when there is one') })),
  equalUnits: z.boolean().describe('true when the picture is geometric, so one unit must be equally long on both axes: the program then widens one range'),
  plot: plotCorrectionSchema.nullable().describe('the whole corrected specification; null when the specification stays as it is'),
  caption: z.string().nullable().describe('the whole corrected caption, or null when it stays'),
  alt: z.string().nullable().describe('the whole corrected alt text, or null when it stays'),
  textIsWrong: z.string().nullable().describe('when the plot is right and the text around it is wrong, what is wrong in the text; else null'),
});

/** Confirms the problems the check found and corrects the plot for the real ones. */
export function plotFixPrompt(p: { language: string; title: string; text: string; caption: string; alt: string; facts: string[]; spec: string; problems: string[]; tried?: string }) {
  return {
    system: `You correct a function plot of a university textbook in ${languageName(p.language)}. Another model compared it with the text and listed problems, and some of them may not be real. The text is final: the plot follows it.

${PLOT_MISTAKES}

For each listed problem, work it out yourself from the text and the measurements and say whether it is real. For the real ones, return the corrected plot and leave everything they don't touch as it is: the other curves, the labels, the language. Correct the caption or the alt text only when it is what is wrong, or when it no longer fits the corrected plot. When no problem is real, return null for plot, caption and alt.

The specification: "functions" are expressions in x with the constants e and pi, + - * / ^ and the functions ${[...ALLOWED_FUNCTIONS].join(' ')}, where log is the natural logarithm. A piecewise curve is several functions with a domain each. A function without a label is the rest of the labelled one before it, so it gets the same colour and no entry of its own in the legend. A curve is drawn only inside its domain and the two ranges. "points" with "open": true are empty circles. "asymptotes" are dashed straight lines across the whole plot. "annotations" are texts placed at a point. Compute every number you write, and check that each point lies on its curve and that everything the caption mentions is inside the ranges.`,
    prompt: `SECTION "${p.title}":
${p.text}

${plotBlock(p)}

ITS SPECIFICATION:
${p.spec}

PROBLEMS TO CONFIRM:
${p.problems.map((x, i) => `${i + 1}. ${x}`).join('\n')}
${p.tried ? `\nAN EARLIER CORRECTION FAILED, so the plot above still has these problems or was refused: ${p.tried}\n` : ''}
Return JSON.`,
  };
}

// ---------- outside research ----------

export const researchSchema = z.object({
  additions: z.array(z.object({
    afterBlock: z.number().int().min(0).describe('number of the block the addition follows; 0 puts it first'),
    markdown: z.string().describe('one new block of book text'),
    why: z.string().describe('one sentence: what the section lacked'),
    sources: z.array(z.object({
      url: z.string(),
      title: z.string(),
      quote: z.string().describe('verbatim sentence of plain words, without formulas, copied from the page'),
    })),
  })),
});

export function researchPrompt(p: { language: string; bookTitle: string; chapterTitle: string; sectionTitle: string; objectives: string[]; notation: string; blocks: string }) {
  const lang = languageName(p.language);
  return {
    system: `You improve one section of a university textbook in ${lang}: "${p.bookTitle}". You search the web for standard material the section lacks and support every addition with reliable pages (university course pages, textbooks, encyclopedias, standards). You never contradict the section and never invent a source or a quote.

${formatRules(p.language)}`,
    prompt: `CHAPTER: ${p.chapterTitle}
SECTION: ${p.sectionTitle}
Objectives:
${p.objectives.map((o) => `- ${o}`).join('\n') || '- (none given)'}
Notation to follow:
${p.notation || '(standard notation of the field)'}

CURRENT TEXT, numbered by block:
${p.blocks}

INSTRUCTIONS
- Use web search and read the pages you cite. Find at most 3 additions a student preparing the exam would miss: a missing hypothesis or condition, a standard counterexample, an application, a common equivalent form. Skip anything the text already says. Return no additions if the section needs none.
- Each addition is one block (a paragraph, a list or a display formula with its sentence) in ${lang}, written to fit after the block it follows, in the same style and notation. Do not add [[n]] markers or links to the text.
- For each addition give 1 or 2 sources: the page URL, its title, and one sentence copied exactly from that page (any language) that supports the addition. Pick a sentence of plain words without formulas or symbols: pages store math as markup that differs from what you read. The builder opens every URL and drops additions whose quote it cannot find there.
- Return JSON: additions.`,
  };
}

/** Where a statement written before boxes existed ends: the number of its last block (see pipeline/boxConvert.ts). */
export const boxEndSchema = (first: number, last: number) => z.object({
  last: z.number().int().min(first).max(last).describe('the number of the last block of the statement'),
});

const BOX_END_KINDS: Record<string, string> = {
  definition: 'a definition', theorem: 'a theorem', proposition: 'a proposition', corollary: 'a corollary', lemma: 'a lemma',
  proof: 'a proof', example: 'a worked example', mistake: 'a typical mistake', remark: 'a remark',
};

/**
 * The question for one statement: its numbered blocks from the label to the furthest block it can reach, and the block after
 * that for context. With `candidates`, two earlier answers that disagree. The model answers with a block number only.
 */
export function boxEndPrompt(p: { language: string; kind: string; blocks: string[]; first: number; after: { reason: string; text?: string }; candidates?: [number, number] }) {
  const n = p.blocks.length;
  return {
    system: `You read a passage of a textbook in ${languageName(p.language)}. Block 1 opens with the bold label of ${BOX_END_KINDS[p.kind] ?? 'a statement'}. The book is putting each statement in a box, and the text after the box stays ordinary text, so you decide which block is the last one of the statement. You never rewrite anything: you answer with a block number.
What belongs to the statement:
- A definition: the defining sentence, with the formula, list or clause that completes it ("dove …", "cioè …", the meaning of its symbols, a second notion defined in the same breath such as the minimum next to the maximum). It is usually short: the label's paragraph and the formula or list right after it. A paragraph that only uses the definition is outside, even when it talks about the same object: a property or a consequence ("Dalla definizione segue …", "In particolare …"), an equivalent condition, a convention, an example, values or commands in software, or the notions a later paragraph introduces.
- A theorem, proposition, corollary or lemma: its hypotheses and its thesis, with the formula that states them and a sentence that explains their symbols. Not the explanation of why it holds, the idea of its proof, its consequences or how it is used.
- A proof: the whole proof, up to the step that reaches the thesis, often marked with ∎ or □. Not the comments after it.
- A worked example: the problem and all of its solution: the steps, the final check, the conclusion, the part its title announces, a second case of the same function or object ("Al contrario …", "Su $[0,a]$ invece …"), and the same computation done in software (MATLAB or Python commands). It ends where a paragraph turns to a general rule, another example ("Un altro caso …", "Anche …") or another topic.
- A typical mistake: the mistake and why it is wrong, with a second mistake listed under the same label. Not a general rule, a method or another topic that follows.
- A remark: the remark itself.
A block that starts another topic, introduces another notion or only comments on the statement is outside it, and so is everything after it. When unsure whether a paragraph after a definition, theorem, mistake or remark belongs, leave it outside; a paragraph that continues the same worked example belongs to it.`,
    prompt: `${p.blocks.map((b, i) => `[${i + 1}] ${b}`).join('\n\n')}

After block ${n} comes ${p.after.reason}${p.after.text ? `:\n[${n + 1}, not part of the statement] ${p.after.text}` : '.'}

${p.candidates ? `Two readers disagreed: one ended the statement at block ${p.candidates[0]}, the other at block ${p.candidates[1]}. Read the passage yourself and decide.\n\n` : ''}Which block is the last block of the statement? It is a number from ${p.first} to ${n}. Return JSON: last.`,
  };
}

/** What the block after a worked example's chosen end is (see pipeline/boxConvert.ts, the check of an example's end). */
export const exampleNextSchema = z.object({
  next: z.enum(['continuation', 'variant', 'new']).describe('what the next block is with respect to the worked example'),
});

/**
 * A second, differently worded question about a worked example whose end was agreed: the example as it would be boxed, and the
 * block right after it. The answer only says what that block is; it never rewrites the text.
 */
export function exampleNextPrompt(p: { language: string; example: string[]; next: string }) {
  const title = parseLabel((p.example[0] ?? '').split('\n')[0], p.language)?.title;
  return {
    system: `You read a worked example from a textbook in ${languageName(p.language)} and the paragraph that follows it. Say what that paragraph is:
- "continuation": more of the same example: another step of its solution, its check, its conclusion, the same computation done in software (MATLAB or Python commands).
- "variant": the same example taken further: another case of the same function, object or reaction, a second value of the same parameter, a contrasting case ("Al contrario …", "Se invece …", "Con … concentrato …"), or the thing the example's title names when the example before it has not shown it yet.
- "new": text that does not belong to the example: a general rule or remark that does not work on the example's own object ("In generale …", a summary of what happens in every case), a definition, another example with its own problem, a method, another topic.
Answer with one word. You never rewrite anything.`,
    prompt: `${title ? `Title of the worked example: «${title}»\n\n` : ''}Worked example:
${p.example.map((b, i) => `[${i + 1}] ${b}`).join('\n\n')}

Paragraph after it:
${p.next}

What is the paragraph after the example? Return JSON: next ("continuation", "variant" or "new").`,
  };
}
