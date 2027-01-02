import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { newId, now } from '../db/db.ts';
import { compileBook } from '@smartbuilder/content';
import { currentHead, loadBookInput } from '../repo/index.ts';
import { multipart, projectBody, startApp, type TestApp } from './testkit.ts';

let t: TestApp;
beforeEach(async () => { t = await startApp(); });
afterEach(async () => { await t.close(); });

test('preview numbers other chapters\' sections the way the compiler does, introductions included', async () => {
  const p = (await t.req('POST', '/api/projects', projectBody('numbering'))).body;
  const outline = { chapters: [
    { id: 'c1', slug: 'uno', title: 'Uno', sections: [{ id: 's1', title: 'Prima', outside: true }] },
    { id: 'c2', slug: 'due', title: 'Due', sections: [{ id: 's2', title: 'Seconda', outside: true }] },
  ] };
  const rev = (await t.req('PUT', `/api/projects/${p.id}/outline`, { outline, baseRevId: null })).body;
  await t.req('POST', `/api/projects/${p.id}/outline/approve`, { revId: rev.id });
  const put = (node: string, markdown: string, kind = 'section') =>
    t.ctx.db.insert('content_revisions', { id: newId(), project_id: p.id, node_id: node, kind, markdown, origin: 'human', status: 'current', citations: {}, created_at: now() });
  put('c1', 'Introduzione al capitolo uno.', 'chapter-intro');
  put('s1', 'Testo della prima sezione.');
  put('s2', 'Come visto in [la prima sezione](ref:section/s1).');

  const preview = (await t.req('GET', `/api/projects/${p.id}/chapters/c2/preview`)).body;
  // The introduction is p1 of chapter 1, so the first section is p2.
  assert.match(preview.markdown, /\(ref:chapter\/1#p2\)/);
  assert.doesNotMatch(preview.markdown, /ref:chapter\/1#p1/);
});

test('figures: preview keys are the compiled paths, and the asset record the text points at is canonical for caption and alt in preview and export', async () => {
  const p = (await t.req('POST', '/api/projects', projectBody('figures'))).body;
  const outline = { chapters: [{ id: 'c1', slug: 'uno', title: 'Uno', sections: [{ id: 's1', title: 'Prima', outside: true }] }] };
  const rev = (await t.req('PUT', `/api/projects/${p.id}/outline`, { outline, baseRevId: null })).body;
  await t.req('POST', `/api/projects/${p.id}/outline/approve`, { revId: rev.id });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
  const up = multipart({ caption: 'Vecchia didascalia', alt: 'Vecchio alt' }, [{ name: 'file', filename: 'cerchio.svg', type: 'image/svg+xml', data: svg }]);
  const asset = (await t.req('POST', `/api/projects/${p.id}/assets`, up.payload, up.headers)).body;
  t.ctx.db.insert('content_revisions', {
    id: newId(), project_id: p.id, node_id: 's1', kind: 'section', origin: 'human', status: 'current', citations: {}, created_at: now(),
    markdown: 'Guarda la figura.\n\n:::image{src="assets/cerchio.svg" alt="alt nel testo" caption="didascalia nel testo"}\n:::\n\nFine.',
  });

  const preview = (await t.req('GET', `/api/projects/${p.id}/chapters/c1/preview`)).body;
  assert.equal(preview.assets['assets/cerchio.svg'], `/api/assets/${asset.id}/file`);
  assert.equal(preview.assets['cerchio.svg'], `/api/assets/${asset.id}/file`, 'the bare name stays for older clients');
  assert.match(preview.markdown, /alt="Vecchio alt" caption="Fig\. 1\.1 — Vecchia didascalia"/);

  // The author corrects them in the figure dialog: it makes a copy the text points at, and preview and export follow the copy.
  const head = currentHead(t.ctx, p.id, 's1')!;
  assert.equal((await t.req('PATCH', `/api/projects/${p.id}/sections/s1/figures/${asset.id}`, { baseRevId: head.id, caption: 'Cerchio di raggio $r$' })).status, 200);
  const after = (await t.req('GET', `/api/projects/${p.id}/chapters/c1/preview`)).body;
  assert.match(after.markdown, /alt="Vecchio alt" caption="Fig\. 1\.1 — Cerchio di raggio \$r\$"/);
  const input = loadBookInput(t.ctx, p.id);
  assert.deepEqual(input.assets.map((a) => [a.caption, a.alt]), [['Cerchio di raggio $r$', 'Vecchio alt']]);
  // A figure no current text uses stays in the project but not in the package.
  const extra = multipart({ caption: 'Vecchia', alt: 'Vecchia' }, [{ name: 'file', filename: 'orfana.svg', type: 'image/svg+xml', data: svg }]);
  await t.req('POST', `/api/projects/${p.id}/assets`, extra.payload, extra.headers);
  assert.deepEqual(loadBookInput(t.ctx, p.id).assets.map((a) => a.filename), input.assets.map((a) => a.filename));
  const chapter = compileBook(input).files['chapters/01-uno.md'] as string;
  assert.match(chapter, /alt="Vecchio alt" caption="Fig\. 1\.1 — Cerchio di raggio \$r\$"/);
  assert.ok(!chapter.includes('Vecchia'));
});

test('items from exercise collections, which are never placed in a chapter, do not reach the book', async () => {
  const p = (await t.req('POST', '/api/projects', projectBody('quiz-source'))).body;
  const outline = { chapters: [{ id: 'c1', slug: 'uno', title: 'Uno', sections: [{ id: 's1', title: 'Prima', outside: true }] }] };
  const rev = (await t.req('PUT', `/api/projects/${p.id}/outline`, { outline, baseRevId: null })).body;
  await t.req('POST', `/api/projects/${p.id}/outline/approve`, { revId: rev.id });
  t.ctx.db.insert('content_revisions', { id: newId(), project_id: p.id, node_id: 's1', kind: 'section', markdown: 'Testo della prima sezione.', origin: 'human', status: 'current', citations: {}, created_at: now() });
  const add = (kind: string, origin: string, statement: string, chapterId: string | null = 'c1') => t.ctx.db.insert('questions', {
    id: newId(), project_id: p.id, kind, origin, statement, hint: '', solution: 'Soluzione.', difficulty: 'medio', topic_ids: [], chapter_id: chapterId, status: 'verified', checks: [], rev: 1, created_at: now(), updated_at: now(),
  });
  add('exercise', 'authentic', 'DOMANDA DEL QUIZ', null);
  add('exercise', 'generated', 'ESERCIZIO SCRITTO');
  add('exam', 'authentic', 'TEMA D ESAME');
  const input = loadBookInput(t.ctx, p.id);
  assert.deepEqual(input.questions.map((x) => x.statement).sort(), ['ESERCIZIO SCRITTO', 'TEMA D ESAME']);
  const text = Object.values(compileBook(input).files).map((f) => (typeof f === 'string' ? f : '')).join('\n');
  assert.ok(text.includes('ESERCIZIO SCRITTO') && text.includes('TEMA D ESAME'));
  assert.ok(!text.includes('DOMANDA DEL QUIZ'));

  // A book whose only questions came from collections has no exercises section.
  t.ctx.db.run(`DELETE FROM questions WHERE origin = 'generated' OR kind = 'exam'`);
  assert.equal(loadBookInput(t.ctx, p.id).sections.esercizi, false);
});

test('the Manuscript shows each section with the numbers the whole chapter gives its statements', async () => {
  // Release check of 0.7.0-alpha: a box later in the chapter makes theorems and propositions share one counter, which a
  // section compiled before that box did not know, so the Manuscript showed "Proposizione 1.1" where the preview had 1.2.
  const { compileChapter } = await import('@smartbuilder/content');
  const { compileSections } = await import('./views.ts');
  const chapter = { id: 'c1', slug: 'uno', number: 1, title: 'Uno', intro: 'Introduzione.', sections: [
    { id: 's1', title: 'Prima', markdown: '**Teorema.** Vale A.\n\n**Proposizione.** Vale B.' },
    { id: 's2', title: 'Seconda', markdown: ':::theorem{title="C"}\nVale C.\n:::\n\n:::definition\nUna D.\n:::' },
  ] };
  const whole = compileChapter(chapter).markdown;
  const parts = compileSections(chapter, {}, {});
  assert.match(whole, /Proposizione 1\.2/);
  for (const id of ['s1', 's2']) assert.ok(parts.sections[id] && whole.includes(parts.sections[id]), `${id}: ${parts.sections[id]}`);
  assert.match(parts.sections.s1, /Proposizione 1\.2/);
  assert.match(parts.sections.s2, /^## p3 \| Seconda/);
  assert.ok(whole.includes(parts.intro) && parts.intro.startsWith('## p1 | '));
  // Only the sections up to the one asked for, still numbered as in the whole chapter.
  assert.deepEqual(Object.keys(compileSections(chapter, {}, {}, 0).sections), ['s1']);
  assert.match(compileSections(chapter, {}, {}, 0).sections.s1, /Proposizione 1\.2/);
});

test('a heading line written inside a section does not cut it in the Manuscript', async () => {
  // Review of #165 at a00cc3a, finding 3: a fenced example holding a literal "## p1 | Example" line.
  const { compileChapter } = await import('@smartbuilder/content');
  const { compileSections } = await import('./views.ts');
  const chapter = { id: 'c1', slug: 'uno', number: 1, title: 'Uno', intro: 'Introduzione.', sections: [
    { id: 's1', title: 'Prima', markdown: 'Un capitolo si scrive così:\n\n```\n## p1 | Example\nTesto.\n```\n\nE il testo va avanti qui.' },
    { id: 's2', title: 'Seconda', markdown: 'Altro.' },
  ] };
  const whole = compileChapter(chapter).markdown;
  const parts = compileSections(chapter, {}, {});
  assert.match(parts.sections.s1, /E il testo va avanti qui\./);
  assert.match(parts.sections.s1, /^## p2 \| Prima/);
  assert.ok(whole.includes(parts.sections.s1) && whole.includes(parts.sections.s2));
  assert.ok(whole.includes(parts.intro) && parts.intro.startsWith('## p1 | ') && !/Un capitolo/.test(parts.intro));
});

test('the compiled text of an introduction is its heading and its own blocks, without the chapter front matter', async () => {
  // Release check of 0.7.1-alpha: the intro's compiled text started with the chapter file's front matter, so the Manuscript
  // showed "chapter: 1 title: Uno" as its first block, shifted every block after it and lost the last paragraphs.
  const { splitBlocks } = await import('@smartbuilder/content/blocks');
  const p = (await t.req('POST', '/api/projects', projectBody('intro'))).body;
  const outline = { chapters: [{ id: 'c1', slug: 'uno', title: 'Uno', sections: [{ id: 's1', title: 'Prima', outside: true }] }] };
  const rev = (await t.req('PUT', `/api/projects/${p.id}/outline`, { outline, baseRevId: null })).body;
  await t.req('POST', `/api/projects/${p.id}/outline/approve`, { revId: rev.id });
  const put = (node: string, markdown: string, kind = 'section') =>
    t.ctx.db.insert('content_revisions', { id: newId(), project_id: p.id, node_id: node, kind, markdown, origin: 'human', status: 'current', citations: {}, created_at: now() });
  put('c1', 'Primo paragrafo.\n\nSecondo paragrafo.\n\nTerzo paragrafo.', 'chapter-intro');
  put('s1', 'Testo della sezione.');

  const intro = (await t.req('GET', `/api/projects/${p.id}/sections/c1`)).body;
  assert.deepEqual(splitBlocks(intro.compiled).map((b) => b.text), ['## p1 | Introduzione', 'Primo paragrafo.', 'Secondo paragrafo.', 'Terzo paragrafo.']);
  const section = (await t.req('GET', `/api/projects/${p.id}/sections/s1`)).body;
  assert.equal(section.compiled, '## p2 | Prima\n\nTesto della sezione.');
});

test('the contents, the placed figures and the issue quotes carry what the screens need without the text of the book', async () => {
  const p = (await t.req('POST', '/api/projects', projectBody('contents'))).body;
  const outline = { chapters: [
    { id: 'c1', slug: 'uno', title: 'Uno', sections: [{ id: 's1', title: 'Prima', outside: true }, { id: 's2', title: 'Seconda', outside: true }] },
    { id: 'c2', slug: 'due', title: 'Due', sections: [{ id: 's3', title: 'Terza', outside: true }] },
  ] };
  const rev = (await t.req('PUT', `/api/projects/${p.id}/outline`, { outline, baseRevId: null })).body;
  await t.req('POST', `/api/projects/${p.id}/outline/approve`, { revId: rev.id });
  const put = (node: string, markdown: string, kind = 'section', status = 'current') =>
    t.ctx.db.insert('content_revisions', { id: newId(), project_id: p.id, node_id: node, kind, markdown, origin: 'human', status, citations: {}, created_at: now() });
  const image = (name: string) => `:::image{src="assets/${name}.svg" alt="${name}" caption="Un disegno"}\n:::`;
  put('c1', `Il capitolo si apre qui.\n\n${image('apertura')}`, 'chapter-intro');
  put('s1', `Il guadagno resta costante nella banda passante.\n\n:::formula{key="guadagno" label="Guadagno"}\n$$G = 1$$\n:::\n\n${image('banda')}`);
  put('s1', 'Una proposta.', 'section', 'proposal');
  const issue = (id: string, quote: string, more: Record<string, unknown> = {}) =>
    t.ctx.db.insert('review_issues', { id, project_id: p.id, node_id: 's1', source: 'review', severity: 'major', category: 'math', quote, message: 'm', created_at: now(), ...more });
  issue('same', 'Il guadagno resta costante nella banda passante.');
  issue('changed', 'Il guadagno resta costante nella banda passante. Poi scende di colpo.');
  issue('gone', 'Una frase che il testo non contiene in nessun punto.');
  issue('closed', 'Una frase che il testo non contiene in nessun punto.', { status: 'fixed' });
  issue('of-exercise', 'Una frase dello svolgimento, che il capitolo non contiene.', { question_id: null, node_id: 'c2' });

  const res = await t.req('GET', `/api/projects/${p.id}/contents`);
  assert.deepEqual(res.body, {
    chapters: [
      { chapterId: 'c1', number: 1, title: 'Uno', hasIntro: true, hasText: true, sections: [
        { sectionId: 's1', title: 'Prima', drafted: true, proposal: true, openIssues: 3, outside: true },
        { sectionId: 's2', title: 'Seconda', drafted: false, proposal: false, openIssues: 0, outside: true },
      ] },
      { chapterId: 'c2', number: 2, title: 'Due', hasIntro: false, hasText: false, sections: [{ sectionId: 's3', title: 'Terza', drafted: false, proposal: false, openIssues: 0, outside: true }] },
    ],
    formulaNumbers: { guadagno: '1.1' },
  });

  assert.deepEqual((await t.req('GET', `/api/projects/${p.id}/placed-figures`)).body, [
    { nodeId: 'c1', block: 1, filename: 'apertura.svg', number: '1.1' },
    { nodeId: 's1', block: 2, filename: 'banda.svg', number: '1.2' },
  ]);

  assert.deepEqual((await t.req('GET', `/api/projects/${p.id}/issues/quotes`)).body, { changed: 'changed', gone: 'gone' });

  // The compiler drops the empty formula, so the blocks after it no longer line up and each figure would get the next one's number.
  put('s2', `:::formula{key="vuota" label="Vuota"}\n:::\n\n${image('primo')}\n\n${image('secondo')}`);
  assert.deepEqual((await t.req('GET', `/api/projects/${p.id}/placed-figures`)).body.filter((f: { nodeId: string }) => f.nodeId === 's2').map((f: { number: string | null }) => f.number), [null, null]);
});

test('the contents and a section say which sections a job works on, and nothing waits behind the approval of chapter 1', async () => {
  const p = (await t.req('POST', '/api/projects', projectBody('jobs'))).body;
  const outline = { chapters: [{ id: 'c1', slug: 'uno', title: 'Uno', sections: [{ id: 's1', title: 'Prima' }, { id: 's2', title: 'Seconda' }, { id: 's3', title: 'Terza' }] }] };
  const rev = (await t.req('PUT', `/api/projects/${p.id}/outline`, { outline, baseRevId: null })).body;
  await t.req('POST', `/api/projects/${p.id}/outline/approve`, { revId: rev.id });
  const run = (id: string, status: string) => t.ctx.db.insert('runs', { id, project_id: p.id, kind: 'regenerate', status, snapshot: {}, created_at: now() });
  const task = (id: string, runId: string, kind: string, state: string, input: Record<string, unknown>) =>
    t.ctx.db.insert('tasks', { id, run_id: runId, project_id: p.id, kind, label: id, key: id, input, state, pool: 'editor', max_attempts: 2, created_at: now() });
  run('r1', 'running');
  task('fix-s1', 'r1', 'section.revise', 'running', { nodeId: 's1', issueIds: ['i1', 'i2'] });
  task('rewrite-s1', 'r1', 'section.revise', 'queued', { nodeId: 's1', instruction: '', selection: 'Una frase.' });
  task('fix-s2', 'r1', 'section.revise', 'queued', { nodeId: 's2', issueIds: ['i3'] });
  task('intro', 'r1', 'chapter.intro', 'queued', { chapterId: 'c1' });
  task('done', 'r1', 'section.revise', 'succeeded', { nodeId: 's3', issueIds: ['i4'] });
  task('question', 'r1', 'question.verify', 'running', { questionId: 'q1' });
  run('old', 'completed');
  task('old-s3', 'old', 'section.revise', 'queued', { nodeId: 's3' });
  const change = (id: string, state: string, more: Record<string, unknown> = {}) =>
    t.ctx.db.insert('ai_changes', { id, project_id: p.id, node_id: 's3', reason: 'fix', issue_ids: [], before: 'a', after: 'b', state, created_at: now(), ...more });
  change('a1', 'new'); change('a2', 'new'); change('a3', 'kept');

  const chapter = async () => (await t.req('GET', `/api/projects/${p.id}/contents`)).body.chapters[0];
  const c = await chapter();
  assert.deepEqual(c.sections.map((s: { job?: string; changes?: number }) => [s.job, s.changes]), [['now', undefined], ['queued', undefined], [undefined, 2]]);
  assert.deepEqual(c.intro, { job: 'queued' });
  const s1 = (await t.req('GET', `/api/projects/${p.id}/sections/s1`)).body;
  assert.deepEqual(s1.jobs, [{ runId: 'r1', state: 'now', issueIds: ['i1', 'i2'], selection: null }, { runId: 'r1', state: 'queued', issueIds: [], selection: 'Una frase.' }]);

  task('gate', 'r1', 'gate', 'waiting_for_user', {});
  assert.deepEqual((await chapter()).sections.map((s: { job?: string }) => s.job), ['now', undefined, undefined]);
});

test('a rewrite that ended with no new text is said at the section until it is asked again or the text changes', async () => {
  const p = (await t.req('POST', '/api/projects', projectBody('no-text'))).body;
  const rev = (await t.req('PUT', `/api/projects/${p.id}/outline`, { outline: { chapters: [{ id: 'c1', slug: 'uno', title: 'Uno', sections: [{ id: 's1', title: 'Prima' }] }] }, baseRevId: null })).body;
  await t.req('POST', `/api/projects/${p.id}/outline/approve`, { revId: rev.id });
  const save = async (markdown: string, baseRevId: string | null) => (await t.req('PUT', `/api/projects/${p.id}/sections/s1`, { markdown, baseRevId })).body.current.id as string;
  const head = await save('Una frase.\n\nUn altro passo.', null);
  t.ctx.db.insert('runs', { id: 'nt', project_id: p.id, kind: 'regenerate', status: 'completed', snapshot: {}, created_at: now() });
  let n = 0;
  const ask = (selection: string, state: string, result: Record<string, unknown> | null) => {
    const id = `nt-${++n}`;
    t.ctx.db.insert('tasks', { id, run_id: 'nt', project_id: p.id, kind: 'section.revise', label: id, key: id, input: { nodeId: 's1', instruction: 'Scrivi che è falso.', selection }, state, result, pool: 'writer', max_attempts: 2, created_at: now(), finished_at: result ? now() : null });
  };
  const shown = async () => (await t.req('GET', `/api/projects/${p.id}/sections/s1`)).body.withoutText.map((r: { selection: string | null }) => r.selection);
  ask('Una frase.', 'succeeded', { skipped: 'x', warning: 'The AI changed nothing.' });
  ask('', 'succeeded', { skipped: 'x', warning: 'The AI changed nothing.' });
  ask('Un altro passo.', 'succeeded', { revId: 'r', warning: 'One change was refused.' });
  assert.deepEqual(await shown(), [null, 'Una frase.']);
  assert.deepEqual((await t.req('GET', `/api/projects/${p.id}/sections/s1`)).body.withoutText[1], { taskId: 'nt-1', runId: 'nt', instruction: 'Scrivi che è falso.', selection: 'Una frase.', message: 'The AI changed nothing.' });

  // Asked again: the new request is on its way, so the old answer goes.
  ask('Una frase.', 'queued', null);
  assert.deepEqual(await shown(), [null]);
  // The section changed since: the answer about the whole section is old. One about a passage stays while the passage does.
  ask('Una frase.', 'succeeded', { skipped: 'x', warning: 'The AI changed nothing.' });
  await new Promise((r) => setTimeout(r, 5));
  const next = await save('Una frase.\n\nUn passo diverso.', head);
  assert.deepEqual(await shown(), ['Una frase.']);
  await save('Una frase nuova.\n\nUn passo diverso.', next);
  assert.deepEqual(await shown(), []);
});
