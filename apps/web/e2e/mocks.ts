/** In-browser API mock for screenshots and layout checks: independent of the service routes. */
import type { Page, Route } from '@playwright/test';
import type { AlignmentReport, CourseProgram, ReviewIssue, RunSummary } from '@smartbuilder/domain';
import { jobView } from './jobMock';
import { overviewOf, reviewAnswer } from './reviewMocks';

const now = new Date();
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();

const emptyCounts = { resources: 0, sections: 0, drafted: 0, questions: 0, openIssues: 0 };
const baseOptions = { outsideMaterial: false, ide: true, graphs: true, figures: true, firstChapterGate: true, outlineGate: true, exercisesPerTopic: 3, exercisesPerHotTopic: 6, chapterScope: [], offProgram: 'delete' };

const projects = [
  {
    id: 'p1', title: 'Analisi matematica 1: limiti, derivate e integrali per Ingegneria Gestionale', subject: 'Analisi matematica', slug: 'analisi-1', authors: ['Tost'], language: 'it',
    audience: 'Primo anno', goals: '', options: baseOptions, stage: 'drafting', outlineRevId: 'o1', createdAt: ago(9000), updatedAt: ago(12), archivedAt: null,
    counts: { resources: 3, sections: 9, drafted: 4, questions: 22, openIssues: 3 },
    activeRun: { id: 'r1', projectId: 'p1', kind: 'generate', status: 'running', createdAt: ago(30), finishedAt: null, counts: { succeeded: 4, running: 2, queued: 12 }, waiting: null, warnings: [] },
  },
  { id: 'p2', title: 'Fisica tecnica', subject: 'Fisica tecnica', slug: 'fisica-tecnica', authors: [], language: 'it', audience: '', goals: '', options: baseOptions, stage: 'sources', outlineRevId: null, createdAt: ago(5000), updatedAt: ago(3000), archivedAt: null, counts: emptyCounts, activeRun: null },
  { id: 'p3', title: 'Chimica generale', subject: 'Chimica', slug: 'chimica', authors: ['Tost'], language: 'it', audience: '', goals: '', options: baseOptions, stage: 'review', outlineRevId: 'o2', createdAt: ago(20000), updatedAt: ago(4000), archivedAt: null, counts: { resources: 2, sections: 12, drafted: 12, questions: 30, openIssues: 0 }, activeRun: null },
];

const resources = [
  { id: 'rs1', projectId: 'p1', kind: 'pdf', role: 'theory', filename: 'Dispense_Analisi_1_Capitoli_1-6.pdf', url: null, sha256: 'a'.repeat(64), size: 4_820_000, included: true, status: 'ready', error: null, pageCount: 142, pagesNeedingVision: 6, pagesTranscribed: 2, splitSessions: null, splitQuestions: null, splitWarning: null, slides: false, createdAt: ago(9000) },
  { id: 'rs2', projectId: 'p1', kind: 'pdf', role: 'exams', filename: 'Temi_desame_2019-2024.pdf', url: null, sha256: 'b'.repeat(64), size: 12_100_000, included: true, status: 'extracting', error: null, pageCount: 0, pagesNeedingVision: 0, pagesTranscribed: 0, splitSessions: null, splitQuestions: null, splitWarning: null, createdAt: ago(5) },
  { id: 'rs3', projectId: 'p1', kind: 'md', role: 'mixed', filename: 'appunti.md', url: null, sha256: 'c'.repeat(64), size: 9_200, included: false, status: 'ready', error: null, pageCount: 3, pagesNeedingVision: 0, pagesTranscribed: 0, splitSessions: null, splitQuestions: null, splitWarning: null, createdAt: ago(800) },
];

const topics = [
  ['t1', 'Limiti di successioni', 14, 'high'], ['t2', 'Limiti di funzioni', 22, 'high'], ['t3', 'Continuità', 9, 'normal'], ['t4', 'Derivate', 27, 'high'],
  ['t5', 'Studio di funzione', 25, 'high'], ['t6', 'Integrali impropri', 7, 'normal'], ['t7', 'Serie numeriche', 3, 'low'], ['t8', 'Equazioni differenziali', 0, 'low'],
].map(([id, name, examSessions, priority], i) => ({ id, projectId: 'p1', name, aliases: [], description: '', prerequisites: [], sources: i < 5 ? [{ resourceId: 'rs1', pageFrom: i * 10, pageTo: i * 10 + 9 }] : [], examSessions, priority }));

const outline = {
  chapters: [
    { id: 'c1', slug: 'limiti', title: 'Limiti e continuità', objectives: ['Calcolare limiti di successioni e funzioni', 'Riconoscere le forme indeterminate'], prerequisites: [], sections: [
      { id: 's1', title: 'Definizione di limite', objectives: ['Enunciare la definizione epsilon-delta'], topicIds: ['t1', 't2'], depth: 'deep', programItems: ['limiti-successioni', 'limiti-funzioni'], role: 'content', subsections: [{ id: 'ss1', title: 'Intorni', objectives: [] }, { id: 'ss2', title: 'Limite destro e sinistro', objectives: [] }] },
      { id: 's2', title: 'Limiti notevoli', objectives: [], topicIds: ['t2'], depth: 'standard', programItems: ['limiti-notevoli'], role: 'content', subsections: [] },
      { id: 's3', title: 'Continuità', objectives: [], topicIds: ['t3'], depth: 'standard', programItems: [], role: 'content', subsections: [] },
      { id: 's6', title: 'Come viene chiesto all’esame', objectives: [], topicIds: [], depth: 'standard', programItems: [], role: 'exam-guide', subsections: [] },
    ] },
    { id: 'c2', slug: 'derivate', title: 'Calcolo differenziale', objectives: [], prerequisites: ['c1'], sections: [
      { id: 's4', title: 'Derivata e retta tangente', objectives: [], topicIds: ['t4'], depth: 'standard', programItems: ['derivate'], role: 'content', subsections: [] },
      { id: 's5', title: 'Studio di funzione', objectives: [], topicIds: ['t5'], depth: 'deep', programItems: ['studio-funzione'], role: 'content', subsections: [] },
    ] },
  ],
  exclusions: [{ topicId: 't8', reason: 'Fuori programma quest’anno' }],
  programExclusions: [{ item: 'equazioni-differenziali', reason: 'Il programma le rimanda al corso di Analisi 2.' }],
  notation: '',
};

const programData: CourseProgram = {
  projectId: 'p1',
  text: 'Programma\n1. Successioni e limiti di successioni\n2. Limiti di funzioni e limiti notevoli\n3. Derivate\n4. Studio di funzione\n5. Integrali impropri\n6. Serie numeriche\n\nModalità d’esame: prova scritta di 2 ore.',
  url: 'https://didattica.polito.it/pls/portal30/gap.pkg_guide.viewGap?p_cod_ins=01RKQ',
  sourceText: '',
  items: [
    { key: 'limiti-successioni', title: 'Limiti di successioni', details: 'Definizione di limite, teoremi di confronto e monotonia.', proofs: [] },
    { key: 'limiti-funzioni', title: 'Limiti di funzioni', details: 'Definizione epsilon-delta, unicità del limite, limiti laterali.', proofs: ['Unicità del limite'] },
    { key: 'limiti-notevoli', title: 'Limiti notevoli', details: '', proofs: [] },
    { key: 'derivate', title: 'Derivate', details: 'Derivata e retta tangente, regole di derivazione, teorema di Fermat.', proofs: ['Teorema di Fermat'] },
    { key: 'studio-funzione', title: 'Studio di funzione', details: 'Crescenza, concavità, asintoti, grafico.', proofs: [] },
    { key: 'integrali-impropri', title: 'Integrali impropri', details: 'Criteri del confronto e dell’ordine di infinitesimo.', proofs: [] },
    { key: 'serie-numeriche', title: 'Serie numeriche', details: 'Criteri di convergenza.', proofs: [] },
    { key: 'equazioni-differenziali', title: 'Equazioni differenziali', details: '', proofs: [] },
  ],
  examFormat: { written: true, oral: false, proofs: 'some', summary: 'Prova scritta di 2 ore con quattro esercizi. Nessun materiale consentito. Una dimostrazione tra quelle del programma può essere chiesta nel primo esercizio.' },
  status: 'ready',
  error: null,
  parsedAt: ago(200),
  updatedAt: ago(200),
};

const alignmentData: AlignmentReport = {
  id: 'al1', projectId: 'p1', outlineRevId: 'o1',
  coverage: [
    { item: 'limiti-successioni', nodeIds: ['s1'] }, { item: 'limiti-funzioni', nodeIds: ['s1'] }, { item: 'limiti-notevoli', nodeIds: ['s2'] }, { item: 'derivate', nodeIds: ['s4'] },
    { item: 'studio-funzione', nodeIds: ['s5'] }, { item: 'integrali-impropri', nodeIds: [] }, { item: 'serie-numeriche', nodeIds: [] }, { item: 'equazioni-differenziali', nodeIds: [] },
  ],
  findings: [
    { kind: 'missing', item: 'serie-numeriche', message: 'No section teaches series. The program lists convergence criteria and 3 of 12 exam sessions ask them.', suggested: { chapterId: 'c2', afterSectionId: 's5', title: 'Serie numeriche e criteri di convergenza', objectives: ['Applicare i criteri del confronto e del rapporto'], depth: 'standard' } },
    { kind: 'missing', item: 'integrali-impropri', message: 'Improper integrals are in the program and no section covers them.', suggested: { chapterId: 'c2', afterSectionId: null, title: 'Integrali impropri', objectives: [], depth: 'brief' } },
    { kind: 'thin', item: 'studio-funzione', nodeId: 's5', message: 'Function study is in 25 of 27 exam sessions but the section has one worked example and no table of signs.' },
    { kind: 'proof', item: 'derivate', nodeId: 's4', message: 'The program asks for the proof of Fermat’s theorem. The section states it without a proof.' },
    { kind: 'off-program', nodeId: 's3', whole: true, message: 'The section is a long detour on topological continuity that the program does not mention.', quote: '' },
    { kind: 'off-program', nodeId: 's2', whole: false, message: 'A paragraph on Fourier series goes beyond the program.', quote: 'Un cenno alle serie di Fourier mostra come $\\sin x$ si approssima con polinomi.' },
    { kind: 'order', nodeId: 's5', message: 'Studio di funzione uses derivatives, which the next chapter section teaches later.' },
    { kind: 'exam-guide', chapterId: 'c2', message: 'Chapter 2 has exam questions in 9 of 12 sessions and no exam guide.' },
  ],
  model: 'claude-opus-5-5', createdAt: ago(12), appliedAt: null, applied: [], removed: [],
};

const notes = [
  { id: 'n1', quote: 'Si dice che f ha limite L per x che tende a x0 se, per ogni ε > 0, esiste δ > 0 tale che |f(x) − L| < ε per ogni x con 0 < |x − x0| < δ.', resourceId: 'rs1', page: 11, verified: true, claim: 'Definizione epsilon-delta di limite' },
  { id: 'n2', quote: 'Il limite notevole lim sin(x)/x per x → 0 vale 1.', resourceId: 'rs1', page: 14, verified: true, claim: 'Limite notevole del seno' },
  { id: 'n3', quote: 'Tale risultato si estende ai limiti infiniti con le opportune modifiche.', resourceId: null, page: null, verified: false, claim: 'Estensione ai limiti infiniti' },
];

const source1 = `### Intorni

Sia $x_0 \\in \\mathbb{R}$. Un **intorno** di $x_0$ è un intervallo aperto che contiene $x_0$.

Una funzione $f$ ha limite $L$ per $x \\to x_0$ se, per ogni $\\varepsilon > 0$, esiste $\\delta > 0$ tale che $|f(x) - L| < \\varepsilon$ per ogni $x$ con $0 < |x - x_0| < \\delta$.

:::formula{key="lim-def" label="Definizione di limite"}
$$\\forall \\varepsilon>0\\ \\exists \\delta>0:\\ 0<|x-x_0|<\\delta \\Rightarrow |f(x)-L|<\\varepsilon$$
:::

Il limite, se esiste, è unico. Questo segue dalla {{formula:@lim-def}} e dalla disuguaglianza triangolare.

- Il limite destro considera solo $x > x_0$.
- Il limite sinistro considera solo $x < x_0$.

### Limite destro e sinistro

Il limite esiste se e solo se i due limiti laterali esistono e coincidono; tale risultato si estende ai limiti infiniti con le opportune modifiche.`;

const compiled1 = `## p1 | Definizione di limite

### Intorni

Sia $x_0 \\in \\mathbb{R}$. Un **intorno** di $x_0$ è un intervallo aperto che contiene $x_0$.

Una funzione $f$ ha limite $L$ per $x \\to x_0$ se, per ogni $\\varepsilon > 0$, esiste $\\delta > 0$ tale che $|f(x) - L| < \\varepsilon$ per ogni $x$ con $0 < |x - x_0| < \\delta$.

:::formula{id="1.1" label="Definizione di limite"}
$$\\forall \\varepsilon>0\\ \\exists \\delta>0:\\ 0<|x-x_0|<\\delta \\Rightarrow |f(x)-L|<\\varepsilon$$
:::

Il limite, se esiste, è unico. Questo segue dalla {{formula:1.1}} e dalla disuguaglianza triangolare.

- Il limite destro considera solo $x > x_0$.
- Il limite sinistro considera solo $x < x_0$.

### Limite destro e sinistro

Il limite esiste se e solo se i due limiti laterali esistono e coincidono; tale risultato si estende ai limiti infiniti con le opportune modifiche.`;

function rev(id: string, md: string, origin = 'ai', status = 'current') {
  return { id, projectId: 'p1', nodeId: 's1', kind: 'section', markdown: md, origin, model: origin === 'ai' ? 'claude-sonnet-5' : null, parentRevId: null, status, citations: { '1': ['n1'], '2': ['n1'], '3': ['n1'], '5': ['n2'], '7': ['n3'] }, createdAt: ago(40) };
}

const issue = { id: 'i1', projectId: 'p1', nodeId: 's1', questionId: null, revId: 'rv1', source: 'review', severity: 'major', category: 'unsupported-claim', quote: 'Il limite, se esiste, è unico.', message: 'The uniqueness of the limit is stated without a proof or a citation.', suggestion: 'Cite the page of the notes that proves uniqueness, or add the short argument with the triangle inequality.', status: 'open', resolution: '', createdAt: ago(20) };
const issue2 = { ...issue, id: 'i2', nodeId: null, questionId: 'q1', source: 'verification', severity: 'blocker', category: 'solution-mismatch', quote: '', message: 'The independent solution gives x in (-inf, -3] U [0, +inf), the book says (-3, 0).', suggestion: '', createdAt: ago(60) };

const section = (id: string, title: string, withContent: boolean, proposal = false) => ({
  chapterId: 'c1', sectionId: id, title, current: withContent ? rev('rv1', source1) : null,
  proposal: proposal ? rev('rv2', source1.replace('è unico', 'è unico (teorema di unicità del limite)').replace('Il limite destro considera', 'Il limite destro prende in considerazione'), 'ai', 'proposal') : null,
  evidence: withContent ? { id: 'e1', projectId: 'p1', nodeId: id, provider: 'notebooklm', query: '', answer: '', notes, createdAt: ago(50) } : null,
  issues: id === 's1' ? [issue] : [], compiled: withContent ? compiled1 : '',
});

const chapters = [
  { chapterId: 'c1', number: 1, title: 'Limiti e continuità', intro: null, sections: [section('s1', 'Definizione di limite', true), section('s2', 'Limiti notevoli', true, true), section('s3', 'Continuità', false)] },
  { chapterId: 'c2', number: 2, title: 'Calcolo differenziale', intro: null, sections: [section('s4', 'Derivata e retta tangente', false), section('s5', 'Studio di funzione', false)] },
];

const pageSvg = (label: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200"><rect width="900" height="1200" fill="#fff"/><text x="70" y="110" font-family="Georgia" font-size="34" font-weight="700" fill="#222">2.3 Definizione di limite</text>${Array.from({ length: 18 }, (_, i) => `<rect x="70" y="${180 + i * 46}" width="${620 + ((i * 53) % 150)}" height="12" rx="4" fill="#c9ccd6"/>`).join('')}<rect x="60" y="364" width="760" height="40" fill="rgba(244,185,66,0.45)"/><rect x="60" y="410" width="520" height="40" fill="rgba(244,185,66,0.45)"/><text x="70" y="1130" font-family="monospace" font-size="22" fill="#555">${label}</text></svg>`;

export function mockData() { return { projects, resources, topics, outline, chapters, programData, alignmentData }; }

type MockRow = Record<string, any>;

/** GET /sources/state worked out from a test's own files, page lists and links, by the service's rule for "needs you". */
export function sourcesStateOf(files: MockRow[], pagesOf: (rid: string) => MockRow[] = () => [], links: MockRow[] = [], over: { mapRun?: unknown; topics?: unknown; leftOut?: Record<string, number[]> } = {}) {
  return {
    sources: files.map((f) => {
      const pages = pagesOf(f.id);
      const left = over.leftOut?.[f.id] ?? [];
      const waits = pages.filter((p) => !p.reading && p.quality !== 'good' && !p.transcribed && !left.includes(p.idx));
      const mine = links.filter((l) => l.resourceId === f.id);
      const at = (...states: string[]) => mine.filter((l) => l.ticked && states.includes(l.state)).length;
      const counts = { total: mine.length, read: mine.filter((l) => l.state === 'read').length, reading: mine.filter((l) => l.state === 'reading').length, toOpen: at('found', 'unreadable'), choice: at('offered'), failed: at('blocked', 'dead', 'failed'), notChosen: mine.filter((l) => !l.ticked && !['read', 'reading'].includes(l.state)).length };
      const failed = pages.filter((p) => p.reading?.state === 'failed' && !left.includes(p.idx)).map((p) => ({ idx: p.idx, label: p.label, error: p.reading.error, retryAt: p.reading.retryAt }));
      const image = waits.filter((p) => p.quality === 'empty').map((p) => p.idx);
      const garbled = waits.filter((p) => p.quality === 'garbled').map((p) => p.idx);
      const badSplit = f.role === 'exams' && !!f.splitWarning;
      return {
        resourceId: f.id, pages: pages.length, read: pages.filter((p) => p.quality === 'good' || p.transcribed).length, reading: pages.filter((p) => ['queued', 'reading'].includes(p.reading?.state)).length,
        image, garbled, failed, leftOut: left, links: counts,
        needsYou: (f.inBook ?? f.included) && (f.status === 'failed' || badSplit || image.length + garbled.length + failed.length + counts.toOpen + counts.choice + counts.failed > 0),
      };
    }),
    topics: over.topics === undefined ? { count: topics.length, mappedAt: ago(300), sources: 2 } : over.topics,
    mapRun: over.mapRun ?? null,
  };
}

/** The pages the mock gives for every file: 142, one in 23 garbled. */
const mockPages = () => Array.from({ length: 142 }, (_, i) => ({ id: `pg${i}`, idx: i, label: String(i + 1), quality: i % 23 === 5 ? 'garbled' : 'good', transcribed: false, reading: null }));

type MockSection = { sectionId: string; title: string; current: unknown; proposal: unknown; issues: unknown[] };

/** GET /contents for chapters given as section views, as the service lists them. */
export function contentsOf(list: { chapterId: string; number: number; title: string; sections: MockSection[] }[]) {
  return {
    chapters: list.map((c) => ({
      chapterId: c.chapterId, number: c.number, title: c.title, hasIntro: false, hasText: c.sections.some((s) => !!s.current),
      sections: c.sections.map((s) => ({ sectionId: s.sectionId, title: s.title, drafted: !!s.current, proposal: !!s.proposal, openIssues: s.issues.length })),
    })),
    formulaNumbers: {},
  };
}

type MockQuestion = { id: string; kind: string; topicIds: string[]; chapterId: string | null; examDate: string | null; examGroup: string | null; number: string | null; statement: string; hint: string; solution: string; status: string; origin: string; resourceId: string | null; pageFrom: number | null } & Record<string, unknown>;

/**
 * What the Questions view asks the service, answered from a plain list of questions: the counts, a list of 25 and one question.
 * `garbled` holds the ids whose text looks garbled. The rules are simpler than the service's: a topic is in one chapter.
 */
export function questionViews(all: MockQuestion[], path: string, query: URLSearchParams, garbled: string[] = []): unknown {
  const shape = [{ ...chapters[0], topics: topics.slice(0, 3) }, { ...chapters[1], topics: topics.slice(3) }];
  const homeOf = (q: MockQuestion) => shape.flatMap((c) => c.topics.filter((t) => q.topicIds.includes(t.id)).map((t) => `topic:${c.chapterId}:${t.id}`))[0] ?? 'none';
  const bookId = (q: MockQuestion) => (!q.chapterId ? null : q.kind === 'exam' ? `X${q.examDate?.slice(0, 4) ?? ''}-${q.number}` : `E1.${all.filter((x) => x.kind === q.kind && x.chapterId).indexOf(q) + 1}`);
  const needsOf = (q: MockQuestion) => [...(garbled.includes(q.id) ? ['garbled'] : []), ...(q.solution ? [] : ['no-solution']), ...(homeOf(q) === 'none' ? ['no-topic'] : [])];
  const match = (q: MockQuestion) => (!query.get('kind') || q.kind === query.get('kind')) && (!query.get('place') || homeOf(q) === query.get('place')) && (!query.get('need') || needsOf(q).includes(query.get('need')!))
    && (!query.get('topic') || q.topicIds.includes(query.get('topic')!)) && (!query.get('chapter') || homeOf(q).startsWith(`topic:${query.get('chapter')}:`)) && (!query.get('origin') || q.origin === query.get('origin')) && (!query.get('status') || q.status === query.get('status'))
    && (!query.get('search') || `${bookId(q)} ${q.statement}`.toLowerCase().includes(query.get('search')!.toLowerCase()));
  const drafts = (l: MockQuestion[]) => l.filter((q) => q.status === 'draft').length;
  if (path.endsWith('/questions/overview')) {
    const tab = (kind: string) => {
      const mine = all.filter((q) => q.kind === kind);
      const need = (n: string) => mine.filter((q) => needsOf(q).includes(n)).length;
      const row = (place: string, topicId: string | null, name: string) => { const l = mine.filter((q) => homeOf(q) === place); return { place, topicId, name, questions: l.length, drafts: drafts(l), target: topicId && kind === 'exercise' ? { wanted: 2, inBook: l.filter((q) => q.chapterId).length } : null }; };
      return {
        total: mine.length, verified: mine.filter((q) => q.status === 'verified').length, drafts: drafts(mine), withIssue: mine.filter((q) => q.status === 'issue').length, draftsAsFound: 0, inBook: mine.filter((q) => q.chapterId).length,
        needs: { garbled: need('garbled'), noSolution: need('no-solution'), noTopic: need('no-topic'), removedTopic: 0 }, garbledInBook: 0, garbledFromFiles: need('garbled'),
        chapters: shape.map((c) => { const rows = c.topics.map((t) => row(`topic:${c.chapterId}:${t.id}`, t.id, t.name)); return { chapterId: c.chapterId, number: c.number, title: c.title, questions: rows.reduce((n, t) => n + t.questions, 0), drafts: rows.reduce((n, t) => n + t.drafts, 0), topics: rows }; }),
        noTopic: row('none', null, 'No topic'), removed: [], busy: { now: 0, queued: 0 },
      };
    };
    return { exercise: tab('exercise'), exam: tab('exam') };
  }
  if (path.endsWith('/questions/list')) {
    const list = all.filter(match);
    const offset = Number(query.get('offset') ?? 0);
    const read = list.filter((q) => q.resourceId);
    return {
      total: list.length, offset, readAgain: { questions: read.length, pages: read.length, files: read.length ? 1 : 0, inBook: 0 },
      items: list.slice(offset, offset + 25).map((q) => ({ id: q.id, kind: q.kind, bookId: bookId(q), number: q.number, examGroup: q.examGroup, statement: q.statement, status: q.status, origin: q.origin, difficulty: q.difficulty, hasChapter: !!q.chapterId, needs: needsOf(q), busy: null, changedByAi: false })),
    };
  }
  const q = all.find((x) => path.endsWith(`/questions/${x.id}`));
  if (!q) return null;
  const filtered = [...query.keys()].some((k) => k !== 'kind');
  const list = all.filter((x) => x.kind === q.kind && (filtered ? match(x) : homeOf(x) === homeOf(q)));
  const index = list.indexOf(q);
  return {
    question: q, bookId: bookId(q), inBook: !!q.chapterId, needs: needsOf(q), garbled: garbled.includes(q.id) ? ['statement'] : [], place: homeOf(q),
    source: q.resourceId ? { resourceId: q.resourceId, filename: 'Temi_esame.pdf', pages: [{ idx: q.pageFrom, label: String((q.pageFrom ?? 0) + 1) }] } : null,
    readAgain: { possible: !!q.resourceId, why: q.resourceId ? null : 'no-page', pages: 1 }, busy: null, lastReading: null,
    at: { index: index < 0 ? null : index, total: list.length, previous: list[index - 1]?.id ?? null, next: list[index + 1]?.id ?? null },
  };
}

const defaultQuestions: MockQuestion[] = [
  { id: 'q1', projectId: 'p1', kind: 'exam', origin: 'authentic', resourceId: 'rs2', pageFrom: 1, pageTo: 1, examGroup: 'Esame del 25 gennaio 2023 - turno 1', examDate: '2023-01-25', number: '1', statement: 'Si consideri $f(x)=\\sqrt{x^2+3x}-|x|$. Determinare il dominio.', hint: '', solution: '', difficulty: 'medio', topicIds: ['t2'], chapterId: 'c1', status: 'issue', checks: [{ method: 'independent-solve', ok: false, detail: 'Different domain', model: 'gpt-6-sol' }], rev: 1, createdAt: ago(900), updatedAt: ago(900) },
  { id: 'q2', projectId: 'p1', kind: 'exam', origin: 'authentic', resourceId: 'rs2', pageFrom: 2, pageTo: 2, examGroup: 'Esame del 9 giugno 2023', examDate: null, number: '2', statement: 'Calcolare $\\lim_{x\\to0}\\frac{\\sin x}{x}$.', hint: '', solution: '', difficulty: 'facile', topicIds: ['t2'], chapterId: null, status: 'verified', checks: [], rev: 1, createdAt: ago(900), updatedAt: ago(900) },
];

export async function mockApi(page: Page, opts: { questions?: MockQuestion[]; garbled?: string[]; empty?: boolean; program?: boolean; alignment?: boolean; staleReport?: boolean; evidenceMode?: 'notebooklm' | 'local' } = {}) {
  // Course program and alignment keep their state for the life of the page, like the service would.
  type Program = CourseProgram;
  const st: { program: Program | null; report: AlignmentReport | null; parsePolls: number } = {
    program: opts.program === false ? null : structuredClone(programData),
    report: opts.alignment === false ? null : { ...structuredClone(alignmentData), ...(opts.staleReport ? { outlineRevId: 'o0' } : {}) },
    parsePolls: 0,
  };
  let outlineRev = { id: 'o1', projectId: 'p1', outline: structuredClone(outline), origin: 'ai', createdAt: ago(300), approvedAt: null as string | null, note: '' };
  const runSummary = (kind: string) => ({ id: 'r9', projectId: 'p1', kind, status: 'running', createdAt: new Date().toISOString(), finishedAt: null, counts: { running: 1 }, waiting: null, warnings: [] });
  await page.route('**/api/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (path === '/api/events') return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, body: ': connected\nretry: 600000\n\n' });
    // A save typed over another version than the stored one is refused, as the service does.
    const changed = () => json({ error: { code: 'program_changed', message: 'The course program was saved somewhere else, so this was not saved.', action: 'Load the other version, or save yours over it.' } }, 409);
    if (/^\/api\/projects\/\w+\/program$/.test(path)) {
      if (method === 'GET') {
        if (st.program?.status === 'parsing' && ++st.parsePolls >= 2) st.program = { ...st.program, status: 'ready', parsedAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        return json(st.program);
      }
      if (method === 'PUT') {
        const body = req.postDataJSON() as { text: string; url: string | null; read?: boolean; existing?: boolean; base?: { text: string; url: string | null } };
        if (body.existing && !st.program) return json({ error: { code: 'program_removed', message: 'The course program was removed, so this was not saved.', action: 'To add the program again, save its text once more.' } }, 409);
        const holds = (v: { text: string; url: string | null }) => st.program?.text === v.text && st.program.url === v.url;
        if (st.program && body.base && !holds(body.base) && !holds(body)) return changed();
        // Saved without reading, as New book and Save changes do: no job starts.
        if (body.read === false) {
          st.program = { ...(st.program ?? { ...programData, items: [], sourceText: '', parsedAt: null }), text: body.text, url: body.url, status: 'idle', updatedAt: new Date().toISOString() };
          return json({ program: st.program, run: null });
        }
        st.parsePolls = 0;
        st.program = { ...(st.program ?? { ...programData, items: [], examFormat: { written: true, oral: false, proofs: 'some', summary: '' } }), text: body.text, url: body.url, status: 'parsing', updatedAt: new Date().toISOString() };
        return json({ program: st.program, run: runSummary('program') });
      }
      if (method === 'DELETE') { st.program = null; return json({ ok: true }); }
    }
    if (/^\/api\/projects\/\w+\/program\/items$/.test(path) && method === 'PUT') {
      const body = req.postDataJSON() as { items: Program['items']; examFormat: Program['examFormat']; existing?: boolean; base?: { items: Program['items']; examFormat: Program['examFormat'] } };
      if (body.existing && !st.program) return json({ error: { code: 'program_removed', message: 'The course program was removed, so this was not saved.', action: 'To add the program again, save its text once more.' } }, 409);
      const list = (v: { items: Program['items']; examFormat: Program['examFormat'] }) => JSON.stringify([v.items, v.examFormat]);
      if (st.program && body.base && list(body.base) !== list(st.program) && list(body) !== list(st.program)) return changed();
      st.program = { ...(st.program ?? { ...programData, text: '', url: null, sourceText: '', parsedAt: null }), items: body.items, examFormat: body.examFormat, updatedAt: new Date().toISOString() };
      return json(st.program);
    }
    if (/^\/api\/projects\/\w+\/alignment$/.test(path)) return json(st.report);
    if (/\/alignment\/check$/.test(path)) { st.report = { ...structuredClone(alignmentData), id: 'al2', createdAt: new Date().toISOString() }; return json(runSummary('align')); }
    if (/\/alignment\/apply$/.test(path)) {
      if (st.report) st.report = { ...st.report, appliedAt: new Date().toISOString(), applied: ['Added section “Serie numeriche e criteri di convergenza” to chapter 2 and queued it for writing.', 'Removed section 1.3 Continuità from the outline.', 'Opened a review issue to expand 2.2 Studio di funzione.'], removed: [{ nodeId: 's3', title: 'Continuità', chapterId: 'c1', afterSectionId: 's2', restoredAt: null }] };
      return json(runSummary('align'));
    }
    if (/\/alignment\/restore$/.test(path) && st.report) {
      const { nodeId } = req.postDataJSON() as { nodeId: string };
      st.report = { ...st.report, removed: st.report.removed.map((r) => (r.nodeId === nodeId ? { ...r, restoredAt: new Date().toISOString() } : r)) };
      return json(st.report);
    }
    if (/\/pages\/\d+\/image$/.test(path)) return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: pageSvg(`page ${path.split('/').at(-2)}`) });
    if (path === '/api/projects') return json(opts.empty ? [] : projects);
    const proj = /^\/api\/projects\/(\w+)$/.exec(path);
    if (proj) return json(projects.find((p) => p.id === proj[1]) ?? projects[0]);
    if (/^\/api\/projects\/\w+\/sources\/state$/.test(path)) return json(sourcesStateOf(resources, (rid) => (rid === 'rs1' ? mockPages() : [])));
    if (/\/resources$/.test(path)) return json(resources);
    if (/\/resources\/[^/]+$/.test(path) || /\/index$/.test(path)) return json(path.endsWith('/index') ? { resourceId: 'rs1', origin: 'extracted', entries: [{ title: 'Capitolo 1. Limiti', level: 1, page: 8 }, { title: '1.1 Intorni', level: 2, page: 9 }, { title: '1.2 Definizione di limite', level: 2, page: 11 }, { title: 'Capitolo 2. Derivate', level: 1, page: 30 }] } : null);
    if (/\/api\/resources\/[^/]+\/pages$/.test(path)) return json(mockPages());
    if (/\/api\/projects\/\w+\/links$/.test(path)) return json([]);
    if (/\/api\/resources\/[^/]+\/pages\/\d+$/.test(path)) return json({ id: 'pg', resourceId: 'rs1', idx: 11, label: '12', text: 'Definizione 2.3. Sia f : A → R e x0 punto di accumulazione di A. Si dice che f ha limite L per x che tende a x0 se per ogni ε > 0 esiste δ > 0 tale che |f(x) − L| < ε per ogni x ∈ A con 0 < |x − x0| < δ.\n\nEsempio. La funzione f(x) = 2x + 1 ha limite 5 per x → 2.', quality: 'good', transcript: 'Definizione. Sia $f: A \\to \\mathbb{R}$. Si scrive $\\lim_{x\\to x_0} f(x)=L$ se $\\forall \\varepsilon>0\\ \\exists\\delta>0$.', transcriptModel: 'gpt-6-luna' });
    if (/\/topics$/.test(path)) return json(topics);
    if (/\/outline\/removed$/.test(path)) return json([]);
    if (/\/outline$/.test(path)) {
      if (method === 'PUT') {
        const body = req.postDataJSON() as { outline: typeof outline; baseRevId: string | null };
        if (body.baseRevId !== outlineRev.id) return json({ error: { code: 'conflict', message: 'The outline was changed somewhere else since you opened it.' } }, 409);
        outlineRev = { ...outlineRev, id: `o${Number(outlineRev.id.slice(1)) + 1}`, outline: body.outline, origin: 'human', approvedAt: null };
        return json(outlineRev);
      }
      return json({ current: outlineRev, history: [], examSessions: 30 });
    }
    const questions = opts.questions ?? defaultQuestions;
    if (/\/questions$/.test(path)) return json(questions);
    const view = method === 'GET' && /\/questions\/\w+$/.test(path) ? questionViews(questions, path, url.searchParams, opts.garbled) : null;
    if (view) return json(view);
    if (/\/questions\/read-again$/.test(path)) return json(runSummary('review'));
    if (/\/changes$/.test(path)) return json({ total: 0, items: [] });
    if (/\/issues$/.test(path)) return json([issue, issue2]);
    if (method === 'GET') {
      const course = st.program?.status === 'ready' ? { items: st.program.items.length, checkedAt: st.report?.createdAt ?? null, toDecide: st.report && !st.report.appliedAt ? st.report.findings.length : 0 } : null;
      const review = reviewAnswer(new URL(req.url()), [issue, issue2] as ReviewIssue[], { checks: { ...overviewOf([]).checks, program: course } });
      if (review) return json(review);
    }
    if (/\/contents$/.test(path)) return json(contentsOf(chapters));
    if (/\/issues\/quotes$/.test(path)) return json({});
    if (/\/api\/projects\/\w+\/changes$/.test(path) && method === 'GET') return json({ total: 0, items: [] });
    const sec = /\/sections\/(\w+)$/.exec(path);
    if (sec && method === 'GET') return json(chapters.flatMap((c) => c.sections).find((s) => s.sectionId === sec[1]) ?? chapters[0].sections[0]);
    if (/\/chapters\/\w+\/preview$/.test(path)) return json({ markdown: compiled1, number: 1, assets: {} });
    if (/\/runs$/.test(path)) return json([projects[0].activeRun]);
    if (/\/api\/runs\/r1\/(job|pieces)$/.test(path)) return json(path.endsWith('/job') ? jobView(projects[0].activeRun as RunSummary) : { total: 0, items: [] });
    if (/\/api\/runs\/\w+$/.test(path)) return json({ ...projects[0].activeRun, tasks: [{ id: 'tk1', runId: 'r1', kind: 'draft', label: 'Draft: Definizione di limite', state: 'running', attempts: 1, provider: 'claude', error: null, waitReason: null, startedAt: ago(2), finishedAt: null }, { id: 'tk2', runId: 'r1', kind: 'draft', label: 'Draft: Limiti notevoli', state: 'failed', attempts: 2, provider: 'codex', error: { message: 'Codex is not signed in.', action: 'Run codex login in a terminal, then press Retry.' }, waitReason: null, startedAt: ago(5), finishedAt: ago(4) }], usage: [{ provider: 'claude', model: 'claude-sonnet-5', role: 'writer', calls: 8, inputTokens: 31200, outputTokens: 9800 }, { provider: 'codex', model: 'gpt-6-sol', role: 'reviewer', calls: 2, inputTokens: null, outputTokens: null }] });
    if (/\/exports$/.test(path)) return json([]);
    if (/\/export-overview$/.test(path)) return json({
      chapters: 2, sections: 9, exercises: 20, examQuestions: 2, findings: { fixed: 4, dismissed: 1, accepted: 0, unanswered: 2 }, outlineApproved: true, exports: 0, latest: null, lastFinal: null, changed: [],
    });
    if (/\/assets$/.test(path) || /\/enrichments$/.test(path)) return json([]);
    if (path === '/api/usage') return json({ days: 30, providers: [{ provider: 'claude', models: ['claude-sonnet-5', 'claude-opus-5-5'], calls: 1284, inputTokens: 41_800_000, outputTokens: 2_300_000, cachedShare: 0.73, failed: 9, timeouts: 6 }, { provider: 'codex', models: ['gpt-6-sol', 'gpt-6-luna'], calls: 612, inputTokens: 18_200_000, outputTokens: 900_000, cachedShare: 0.58, failed: 30, timeouts: 21 }], total: { provider: '', models: [], calls: 1896, inputTokens: 60_000_000, outputTokens: 3_200_000, cachedShare: 0.68, failed: 39, timeouts: 27 } });
    if (path === '/api/connections') return json({ refreshing: false, providers: [{ provider: 'claude', label: 'Claude', installed: true, version: '2.4.1', signedIn: true, models: [{ id: 'claude-sonnet-5', label: 'Sonnet 5', efforts: ['low', 'medium', 'high'] }, { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['medium', 'high'] }], capabilities: { images: true, schema: 'native', system: true }, error: null, usage: [{ window: '7 days', weekly: true, usedPercent: 84, resetsAt: null }], limit: null }, { provider: 'codex', label: 'Codex', installed: true, version: '0.9.0', signedIn: false, models: [{ id: 'gpt-6-sol', label: 'GPT-6 Sol', efforts: ['low', 'medium', 'high'] }], capabilities: { images: true, schema: 'prompt', system: false }, error: null, usage: [], limit: null }, { provider: 'antigravity', label: 'Antigravity', installed: false, version: null, signedIn: null, models: [], capabilities: { images: false, schema: 'none', system: false }, error: null, usage: [], limit: null }], notebooklm: { installed: true, signedIn: false, account: null, usage: [], error: null, loginCommand: '' }, libreoffice: { installed: true, path: '/usr/bin/soffice' }, stock: { pixabay: true, pexels: false }, node: 'v24.21.0', dataDir: '/home/tost/.local/share/politost-smart-builder' });
    if (path === '/api/settings') return json({ routes: { bulk: { primary: { provider: 'claude', model: 'claude-sonnet-5' } }, vision: { primary: { provider: 'codex', model: 'gpt-6-sol', effort: 'low' } }, evidence: { primary: { provider: 'claude', model: 'claude-sonnet-5' } }, planner: { primary: { provider: 'claude', model: 'claude-opus-5-5', effort: 'medium' }, fallback: { provider: 'codex', model: 'gpt-6-sol', effort: 'high' } }, writer: { primary: { provider: 'claude', model: 'claude-sonnet-5', effort: 'medium' } }, editor: { primary: { provider: 'claude', model: 'claude-sonnet-5', effort: 'medium' } }, exercises: { primary: { provider: 'claude', model: 'claude-sonnet-5', effort: 'medium' } }, checker: { primary: { provider: 'codex', model: 'gpt-6-luna', effort: 'low' } }, reviewer: { primary: { provider: 'codex', model: 'gpt-6-sol', effort: 'medium' }, fallback: { provider: 'claude', model: 'claude-sonnet-5' } } }, evidenceMode: opts.evidenceMode ?? 'notebooklm', concurrency: { claude: 2, codex: 2, antigravity: 2, agent: 1, notebooklm: 2 } });
    return json({ error: { code: 'not_mocked', message: `No mock for ${method} ${path}` } }, 404);
  });
}
