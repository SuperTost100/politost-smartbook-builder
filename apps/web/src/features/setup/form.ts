import { EXAM_KINDS, inferSubjectArea, type BookOptions, type BookOptionsPatch, type CourseProgram, type ExamFormat, type ExamKind, type ProgramItem, type ProjectInput, type SubjectArea } from '@smartbuilder/domain';
import { plural, slugify } from '../../lib/format.ts';

/** The whole number written in `text` when it lies from `lo` to `hi`, otherwise null: empty text, decimals and words are refused. */
export function wholeNumberIn(text: string, lo: number, hi: number): number | null {
  if (!/^\s*-?\d+\s*$/.test(text)) return null;
  const n = Number(text);
  return n >= lo && n <= hi ? n : null;
}

/** The author list as the form saves it: names split on commas, semicolons and new lines. */
export const splitAuthors = (text: string) => text.split(/[,;\n]/).map((a) => a.trim()).filter(Boolean);

export type SetupValues = Omit<ProjectInput, 'options'> & { options: BookOptions };
export type SetupPatch = Partial<Omit<ProjectInput, 'options'>> & { options?: BookOptionsPatch };

export const DEFAULT_OPTIONS: BookOptions = {
  outsideMaterial: false, ide: true, labLanguage: 'python', graphs: true, figures: true, firstChapterGate: true, outlineGate: true,
  exercisesPerTopic: 3, exercisesPerHotTopic: 6, chapterScope: [], offProgram: 'delete', noClaudeFallback: false, selfCheck: true, studentCheck: true, reviewSamples: 2, figurePolicy: 'helpful', circuitSymbols: 'american',
  examKinds: [], examNotes: '',
};

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The fields the author changed since the form loaded, and inside `options` only the changed keys. The service merges the
 * options key by key, so a form opened before another tab's save no longer writes that tab's values back.
 */
export function changedFields(loaded: SetupValues, current: SetupValues): SetupPatch {
  const patch: Record<string, unknown> = {};
  for (const k of Object.keys(current) as (keyof SetupValues)[]) {
    if (k !== 'options' && !same(loaded[k], current[k])) patch[k] = current[k];
  }
  const options: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(loaded.options), ...Object.keys(current.options)]) as Set<keyof BookOptions>) {
    // A saved book keeps its area unless the patch says null, so going back to Automatic has to be sent as null.
    if (!same(loaded.options[k], current.options[k])) options[k] = current.options[k] ?? null;
  }
  if (Object.keys(options).length) patch.options = options;
  return patch as SetupPatch;
}

/** The exam kinds in the order of the list, so ticking and unticking one leaves the same value. */
export const examKindsOf = (kinds: readonly ExamKind[] | undefined): ExamKind[] => EXAM_KINDS.filter((k) => kinds?.includes(k));

/** The book as the form shows it, read the way the form saves it, so a field left alone compares equal. */
export function setupValues(p: Omit<ProjectInput, 'options'> & { options: Partial<BookOptions> }, defaults: BookOptions = DEFAULT_OPTIONS): SetupValues {
  // A stored "Doe, Jane" shows as two names and is sent only when the author edits the field.
  const options = { ...defaults, ...p.options };
  if (options.examKinds) options.examKinds = examKindsOf(options.examKinds);
  return { title: p.title.trim(), subject: p.subject.trim(), slug: p.slug, authors: splitAuthors(p.authors.join(', ')), language: p.language.trim(), audience: p.audience, goals: p.goals, options };
}

/** A field of the form: a top-level key, or `options.<key>`. */
export type FieldKey = Exclude<keyof SetupValues, 'options'> | `options.${keyof BookOptions}`;

export const fieldValue = (v: SetupValues | SetupPatch, key: FieldKey): unknown =>
  key.startsWith('options.') ? (v.options as Record<string, unknown> | undefined)?.[key.slice(8)] : (v as Record<string, unknown>)[key];

export const keysOf = (v: SetupValues | SetupPatch): FieldKey[] => [
  ...Object.keys(v).filter((k) => k !== 'options') as FieldKey[],
  ...Object.keys(v.options ?? {}).map((k) => `options.${k}` as FieldKey),
];

export interface StaleField { key: FieldKey; stored: unknown; mine: unknown }

/**
 * What the stored book changed since the form loaded it. `stale` are the fields this form changed too, to another value,
 * which a save would overwrite without the author knowing. `settled` are fields this form changed to the value already
 * stored: nothing to ask and nothing to send. `refreshed` are the others, which the form can take over as they are.
 */
export function compareStored(loaded: SetupValues, stored: SetupValues, patch: SetupPatch): { stale: StaleField[]; settled: FieldKey[]; refreshed: FieldKey[] } {
  const mine = new Set(keysOf(patch));
  const eq = (a: unknown, b: unknown) => same(a ?? null, b ?? null);
  const moved = (k: FieldKey) => !eq(fieldValue(loaded, k), fieldValue(stored, k));
  const settled = [...mine].filter((k) => eq(fieldValue(stored, k), fieldValue(patch, k)));
  const stale = [...mine].filter((k) => moved(k) && !settled.includes(k)).map((key) => ({ key, stored: fieldValue(stored, key), mine: fieldValue(patch, key) }));
  const refreshed = [...new Set([...keysOf(loaded), ...keysOf(stored)])].filter((k) => !mine.has(k) && moved(k));
  return { stale, settled, refreshed };
}

/** `patch` without the given fields; an `options` left empty is dropped. */
export function withoutFields(patch: SetupPatch, keys: readonly FieldKey[]): SetupPatch {
  const out: Record<string, unknown> = { ...patch, ...(patch.options ? { options: { ...patch.options } } : {}) };
  for (const k of keys) {
    if (k.startsWith('options.')) delete (out.options as Record<string, unknown> | undefined)?.[k.slice(8)];
    else delete out[k];
  }
  if (out.options && Object.keys(out.options).length === 0) delete out.options;
  return out as SetupPatch;
}

/** `base` with the given fields taken from `from`. */
export function withFields(base: SetupValues, from: SetupValues, keys: readonly FieldKey[]): SetupValues {
  const out: SetupValues = { ...base, options: { ...base.options } };
  for (const k of keys) {
    if (k.startsWith('options.')) (out.options as Record<string, unknown>)[k.slice(8)] = fieldValue(from, k);
    else (out as Record<string, unknown>)[k] = fieldValue(from, k);
  }
  return out;
}

// ---------- what the fields show ----------

/** The number fields and the range each accepts, the same as the options schema of the service. */
export const NUMBERS = { exercisesPerTopic: [0, 20], exercisesPerHotTopic: [0, 30], reviewSamples: [1, 5] } as const;
export type NumberKey = keyof typeof NUMBERS;
export const numberOk = (texts: Record<NumberKey, string>, k: NumberKey) => wholeNumberIn(texts[k], NUMBERS[k][0], NUMBERS[k][1]) !== null;

export type LangChoice = 'it' | 'en' | 'other';
const langChoice = (language: string): LangChoice => (language === 'it' || language === 'en' ? language : 'other');

/** The form as typed. A number field can hold text the options cannot (empty, 2.5) until the author corrects it. */
export interface Draft {
  title: string; subject: string; slug: string; slugTouched: boolean; authors: string; lang: LangChoice; otherLang: string; audience: string; goals: string;
  options: BookOptions; numbers: Record<NumberKey, string>;
}

const numberTexts = (o: BookOptions): Record<NumberKey, string> => ({ exercisesPerTopic: String(o.exercisesPerTopic), exercisesPerHotTopic: String(o.exercisesPerHotTopic), reviewSamples: String(o.reviewSamples) });

export const NEW_DRAFT: Draft = { title: '', subject: '', slug: '', slugTouched: false, authors: '', lang: 'it', otherLang: '', audience: '', goals: '', options: DEFAULT_OPTIONS, numbers: numberTexts(DEFAULT_OPTIONS) };

export function draftFrom(v: SetupValues): Draft {
  const lang = langChoice(v.language);
  return { title: v.title, subject: v.subject, slug: v.slug, slugTouched: true, authors: v.authors.join(', '), lang, otherLang: lang === 'other' ? v.language : '', audience: v.audience, goals: v.goals, options: v.options, numbers: numberTexts(v.options) };
}

/** The draft as it is saved. */
export function valuesOf(d: Draft): SetupValues {
  return { title: d.title.trim(), subject: d.subject.trim(), slug: d.slug, authors: splitAuthors(d.authors), language: d.lang === 'other' ? d.otherLang.trim() : d.lang, audience: d.audience, goals: d.goals, options: d.options };
}

/**
 * Puts the given fields of `v` in the draft. With `sent`, a field changes only while it still shows what was sent, so text
 * typed while the stored book was read stays.
 */
export function fillDraft(d: Draft, v: SetupValues, keys: readonly FieldKey[], sent?: SetupValues): Draft {
  const next: Draft = { ...d, options: { ...d.options }, numbers: { ...d.numbers } };
  for (const k of keys) {
    if (k === 'title') { if (!sent || d.title.trim() === sent.title) next.title = v.title; }
    else if (k === 'subject') { if (!sent || d.subject.trim() === sent.subject) next.subject = v.subject; }
    else if (k === 'slug') { if (!sent || d.slug === sent.slug) next.slug = v.slug; next.slugTouched = true; }
    else if (k === 'authors') { if (!sent || same(splitAuthors(d.authors), sent.authors)) next.authors = v.authors.join(', '); }
    else if (k === 'language') {
      // The choice and the text of "Other" make one value: they are compared and changed together.
      if (!sent || valuesOf(d).language === sent.language) { next.lang = langChoice(v.language); if (next.lang === 'other') next.otherLang = v.language; }
    }
    else if (k === 'audience') { if (!sent || d.audience === sent.audience) next.audience = v.audience; }
    else if (k === 'goals') { if (!sent || d.goals === sent.goals) next.goals = v.goals; }
    else {
      const o = k.slice(8) as keyof BookOptions;
      if (!sent || same(d.options[o], sent.options[o])) (next.options as Record<string, unknown>)[o] = fieldValue(v, k);
      // The text is compared by the number it holds ("02" is 2), as the option is, so the two never part.
      if (o in NUMBERS) {
        const n = o as NumberKey;
        if (!sent || wholeNumberIn(d.numbers[n], NUMBERS[n][0], NUMBERS[n][1]) === sent.options[n]) next.numbers[n] = String(fieldValue(v, k));
      }
    }
  }
  return next;
}

// ---------- the lines of Setup ----------

export const AREA_LABEL: Record<SubjectArea, string> = {
  mathematics: 'Mathematics', physics: 'Physics', chemistry: 'Chemistry', electronics: 'Electronics', 'computer-science': 'Computer science', mechanics: 'Mechanics', other: 'Other',
};
export const EXAM_LABEL: Record<ExamKind, string> = { exercises: 'Written, exercises', open: 'Written, open questions', quiz: 'Multiple choice', oral: 'Oral', project: 'Project or paper' };
const EXAM_IN_A_LINE: Record<ExamKind, string> = { exercises: 'written with exercises', open: 'written with open questions', quiz: 'multiple choice', oral: 'oral', project: 'project or paper' };

export type LineId = 'title' | 'subject' | 'language' | 'area' | 'exam' | 'program' | 'about' | 'readers' | 'content' | 'practice' | 'approvals' | 'usage';

/** The fields behind each line. The course program is saved by its own calls, so its line holds none. */
export const LINE_FIELDS: Record<LineId, FieldKey[]> = {
  title: ['title'], subject: ['subject'], language: ['language'], area: ['options.subjectArea'], exam: ['options.examKinds', 'options.examNotes'], program: [],
  about: ['authors', 'slug'], readers: ['audience', 'goals'],
  content: ['options.outsideMaterial', 'options.figures', 'options.figurePolicy', 'options.circuitSymbols', 'options.graphs', 'options.ide', 'options.labLanguage', 'options.offProgram'],
  practice: ['options.exercisesPerTopic', 'options.exercisesPerHotTopic'], approvals: ['options.outlineGate', 'options.firstChapterGate'], usage: ['options.noClaudeFallback', 'options.reviewSamples'],
};

/** The lines that hold a change not saved yet. A number field with text that is not a number counts as a change. */
export function changedLines(loaded: SetupValues, d: Draft): LineId[] {
  const keys = new Set(keysOf(changedFields(loaded, valuesOf(d))));
  for (const k of Object.keys(NUMBERS) as NumberKey[]) if (!numberOk(d.numbers, k)) keys.add(`options.${k}`);
  return (Object.keys(LINE_FIELDS) as LineId[]).filter((line) => LINE_FIELDS[line].some((k) => keys.has(k)));
}

export interface Problem { line: LineId; /** The id of the control to focus. */ control: string; message: string }

/** What stops a save, in the order of the lines. */
export function problemsOf(d: Draft): Problem[] {
  const v = valuesOf(d);
  const out: Problem[] = [];
  if (!v.title) out.push({ line: 'title', control: 'su-title', message: 'Add a title.' });
  if (!v.subject) out.push({ line: 'subject', control: 'su-subject', message: 'Add the course or module.' });
  if (v.language.length < 2) out.push({ line: 'language', control: 'su-lang-other', message: 'Add the name of the language.' });
  if (!/^[a-z0-9-]+$/.test(v.slug)) out.push({ line: 'about', control: 'su-slug', message: 'Fix the file name.' });
  const number = (line: LineId, control: string, k: NumberKey) => { if (!numberOk(d.numbers, k)) out.push({ line, control, message: 'Fix the number that is marked.' }); };
  number('practice', 'su-ept', 'exercisesPerTopic');
  number('practice', 'su-eph', 'exercisesPerHotTopic');
  number('usage', 'su-samples', 'reviewSamples');
  return out;
}

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const clip = (s: string, n = 70) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
export const languageName = (language: string) => (language === 'it' ? 'Italian' : language === 'en' ? 'English' : language);

/** The current values of a line in plain words. */
export function lineSummary(line: Exclude<LineId, 'program'>, v: SetupValues): string {
  const o = v.options;
  switch (line) {
    case 'title': return clip(v.title) || 'Not filled in';
    case 'subject': return clip(v.subject) || 'Not filled in';
    case 'language': return languageName(v.language) || 'Not filled in';
    case 'area': return o.subjectArea ? AREA_LABEL[o.subjectArea] : `${AREA_LABEL[inferSubjectArea(v.subject, v.title)]}, chosen automatically`;
    case 'exam': {
      const kinds = examKindsOf(o.examKinds).map((k) => EXAM_IN_A_LINE[k]).join(', ');
      const note = o.examNotes?.trim();
      if (kinds) return upper(note ? `${kinds}, with a note` : kinds);
      return note ? clip(note) : 'Not filled in';
    }
    case 'about': return `${v.authors.length ? `Authors: ${clip(v.authors.join(', '), 40)}` : 'No authors'}. File name: ${v.slug || 'none'}`;
    case 'readers': return clip([v.audience, v.goals].map((s) => s.trim()).filter(Boolean).join(' · ')) || 'Not filled in';
    case 'content': return [
      o.outsideMaterial ? 'Verified outside material too' : 'Your material only',
      !o.figures ? 'no figures' : o.figurePolicy === 'generous' ? 'many figures' : 'figures',
      o.graphs ? 'graphs of functions' : 'no graphs',
      o.ide ? `${o.labLanguage === 'matlab' ? 'MATLAB' : 'Python'} code examples` : 'no code examples',
    ].join(', ');
    case 'practice': return `${plural(o.exercisesPerTopic, 'question')} per topic, ${o.exercisesPerHotTopic} per topic that exams ask often`;
    case 'approvals':
      if (o.outlineGate && o.firstChapterGate) return 'The outline and chapter 1 wait for you';
      if (o.outlineGate) return 'The outline waits for you';
      return o.firstChapterGate ? 'Chapter 1 waits for you' : 'Nothing waits for you';
    case 'usage': return `${o.noClaudeFallback ? 'Pause' : 'Continue on the fallback model'} when Claude usage runs out, ${plural(o.reviewSamples, 'reviewer read')} per chapter`;
  }
}

// ---------- the course program ----------

/** An item in the editor. New rows have no key until they are saved. */
export type ProgramRow = ProgramItem & { rid: string };
export interface ProgramDraft { text: string; url: string; rows: ProgramRow[]; exam: ExamFormat }

export const PROOFS_LABEL: Record<ExamFormat['proofs'], string> = { required: 'Proofs are asked', some: 'Only the listed ones', none: 'No proofs' };

export const EMPTY_PROGRAM: ProgramDraft = { text: '', url: '', rows: [], exam: { written: true, oral: false, proofs: 'some', summary: '' } };

export const programDraftOf = (p: CourseProgram | null): ProgramDraft =>
  p ? { text: p.text, url: p.url ?? '', rows: p.items.map((i) => ({ ...i, rid: i.key })), exam: p.examFormat } : EMPTY_PROGRAM;

const cleanProofs = (proofs: string[]) => proofs.map((l) => l.trim()).filter(Boolean);

/**
 * The items as the service stores them: existing keys are kept, new rows get a kebab-case key from the title that no other
 * row uses and no saved item used, so a row added after removing an item never takes over the removed item's key.
 */
export function withKeys(rows: ProgramRow[], saved: ProgramItem[]): ProgramItem[] {
  const taken = new Set([...rows.filter((r) => r.key).map((r) => r.key), ...saved.map((i) => i.key)]);
  return rows.map(({ rid: _rid, ...item }) => {
    const clean = { ...item, title: item.title.trim(), proofs: cleanProofs(item.proofs) };
    if (clean.key) return clean;
    const base = slugify(clean.title).slice(0, 70) || 'item';
    let key = base;
    for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
    taken.add(key);
    return { ...clean, key };
  });
}

// Fixed field order, so the comparison does not depend on how the service orders its JSON.
const normItem = (i: ProgramItem) => ({ key: i.key, title: i.title.trim(), details: i.details, proofs: cleanProofs(i.proofs) });
const normExam = (e: ExamFormat) => ({ written: e.written, oral: e.oral, proofs: e.proofs, summary: e.summary });

/** Which parts of the program differ from the saved one: what was pasted (`input`), or the list and the exam format (`items`). */
export function programEdits(saved: ProgramDraft, d: ProgramDraft): { input: boolean; items: boolean } {
  return {
    input: d.text !== saved.text || d.url.trim() !== saved.url.trim(),
    items: !same(d.rows.map(normItem), saved.rows.map(normItem)) || !same(normExam(d.exam), normExam(saved.exam)),
  };
}

/** Which of the two parts of a program: what was pasted, and the list with the exam format. */
export type ProgramParts = ReturnType<typeof programEdits>;

/** `into` with the given parts taken from `from`. */
export const takeParts = (into: ProgramDraft, from: ProgramDraft, parts: ProgramParts): ProgramDraft => ({
  text: parts.input ? from.text : into.text,
  url: parts.input ? from.url : into.url,
  rows: parts.items ? from.rows : into.rows,
  exam: parts.items ? from.exam : into.exam,
});

/**
 * The editor after the service sent `next`: a part the author left alone takes the new value, an edited part keeps `keep`.
 * That is their text by default, or the version their edit was typed over.
 */
export function adoptProgram(saved: ProgramDraft, d: ProgramDraft, next: ProgramDraft, keep: ProgramDraft = d): ProgramDraft {
  return takeParts(next, keep, programEdits(saved, d));
}

/**
 * The edited parts that were also saved somewhere else: `base` is what the edit was typed over, `saved` what is stored
 * now. A save would replace a version the author has not seen.
 */
export function programClash(base: ProgramDraft, saved: ProgramDraft, d: ProgramDraft): ProgramParts {
  const mine = programEdits(saved, d);
  const theirs = programEdits(base, saved);
  return { input: mine.input && theirs.input, items: mine.items && theirs.items };
}

/** The given parts of a program as plain text the author can read and copy. */
export function programAsText(p: ProgramDraft, parts: ProgramParts): string {
  const out: string[] = [];
  if (parts.input) out.push(`Program text:\n${p.text || '(empty)'}`, `Course guide address: ${p.url || '(none)'}`);
  if (parts.items) {
    out.push(['Program items:', ...p.rows.map((r, k) => [`${k + 1}. ${r.title}`, r.details, ...cleanProofs(r.proofs).map((l) => `Proof asked: ${l}`)].filter(Boolean).join('\n'))].join('\n'));
    out.push(`Exam: ${[p.exam.written && 'written', p.exam.oral && 'oral'].filter(Boolean).join(' and ') || 'no parts'}. ${PROOFS_LABEL[p.exam.proofs]}.`);
    if (p.exam.summary) out.push(`Summary:\n${p.exam.summary}`);
  }
  return out.join('\n\n');
}

/**
 * The rows with the keys their save gave them. A row the author goes on editing during the save is then the same item in
 * the next one, not a new item with the same title.
 */
export const keyedRows = (rows: ProgramRow[], sent: ProgramRow[], stored: ProgramItem[]): ProgramRow[] => {
  const keys = new Map(sent.map((r, i) => [r.rid, stored[i]!.key]));
  return rows.map((r) => (r.key ? r : { ...r, key: keys.get(r.rid) ?? '' }));
};

const shortDate = (iso: string, today = new Date()) => {
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
};

/** The line of the course program: how many items it has and when it was read. */
export function programSummary(p: CourseProgram | null, today = new Date()): string {
  if (!p) return 'Not added';
  if (p.status === 'parsing') return 'Being read';
  const count = plural(p.items.length, 'item');
  if (p.status === 'failed') return p.items.length ? `${count}, the last reading failed` : 'Could not be read';
  if (!p.items.length) return p.parsedAt ? 'No items' : p.text.trim() || p.url ? 'Saved, not read yet' : 'Not added';
  // `idle` with items: the text was saved again after the list was read from it.
  if (p.status === 'idle') return `${count}, text changed since they were read`;
  return p.parsedAt ? `${count}, read on ${shortDate(p.parsedAt, today)}` : count;
}

export const validUrl = (v: string) => { try { return /^https?:$/.test(new URL(v).protocol); } catch { return false; } };

// ---------- the conflict dialog ----------

/** The name of each field as the form labels it, for the dialog that lists fields saved elsewhere. */
export const FIELD_LABEL: Record<FieldKey, string> = {
  title: 'Title', subject: 'Course or module', slug: 'File name', authors: 'Authors', language: 'Book language', audience: 'Audience', goals: 'Goals',
  'options.subjectArea': 'Kind of course', 'options.outsideMaterial': 'Use verified outside material', 'options.ide': 'Code examples', 'options.labLanguage': 'Lab language',
  'options.graphs': 'Graphs', 'options.figures': 'Figures', 'options.figurePolicy': 'How many figures', 'options.circuitSymbols': 'Circuit symbols',
  'options.offProgram': 'Sections outside the course program', 'options.outlineGate': 'Wait for my approval of the outline', 'options.firstChapterGate': 'Wait for my approval of chapter 1',
  'options.exercisesPerTopic': 'Questions per topic', 'options.exercisesPerHotTopic': 'Questions per topic that exams ask often', 'options.noClaudeFallback': 'When Claude usage runs out',
  'options.reviewSamples': 'Reviewer reads per chapter', 'options.chapterScope': 'Chapters in scope', 'options.selfCheck': 'Self-check', 'options.studentCheck': 'Student check',
  'options.examKinds': 'How the exam works', 'options.examNotes': 'Anything else about the exam',
};
const CHOICE_LABEL: Partial<Record<FieldKey, Record<string, string>>> = {
  language: { it: 'Italian', en: 'English' }, 'options.labLanguage': { python: 'Python', matlab: 'MATLAB' }, 'options.figurePolicy': { helpful: 'Where they help', generous: 'Generous' },
  'options.circuitSymbols': { american: 'American', european: 'European' }, 'options.offProgram': { delete: 'Remove off-program sections', mark: 'Keep them with a note' },
  'options.noClaudeFallback': { false: 'Continue on the fallback model', true: 'Pause until it resets' }, 'options.subjectArea': AREA_LABEL,
  'options.examKinds': EXAM_LABEL,
};

/** A value of a field as the dialog writes it. */
export function shown(key: FieldKey, v: unknown): string {
  if (key === 'options.subjectArea' && (v === undefined || v === null)) return 'Automatic';
  if (Array.isArray(v)) return v.length ? v.map((x) => CHOICE_LABEL[key]?.[String(x)] ?? String(x)).join('; ') : 'None';
  const choice = CHOICE_LABEL[key]?.[String(v)];
  if (choice) return choice;
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  const text = String(v ?? '').trim();
  return text || 'Empty';
}
