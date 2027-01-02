// The Chapters view of Write: what the AI is doing and did in a section, the approval of chapter 1, History, and a draft
// that must survive all of it. The book is made through the API. What only a job of the AI can make (a lock, a change, a
// rewrite that waits, the gate) is added to the service's own answers in the browser.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const H = { 'x-smartbuilder': '1' };
// No source covers the sections, so the outline allows outside material: without that choice it cannot be approved.
const section = (id: string, title: string) => ({ id, title, topicIds: [], depth: 'standard', objectives: [], subsections: [], outside: true });
const outline = {
  chapters: [
    { id: 'c1', slug: 'insiemi', title: 'Insiemi', sections: [section('s1', 'Operazioni'), section('s2', 'Intervalli')] },
    { id: 'c2', slug: 'limiti', title: 'Limiti', sections: [section('s3', 'Definizione')] },
  ],
  exclusions: [], notation: '',
};
const S1 = ['Un insieme è una collezione di oggetti. Gli oggetti si dicono elementi.', "L'unione di $A$ e $B$ contiene gli elementi di entrambi.", "L'intersezione contiene gli elementi comuni. Può essere vuota."];

let book = '';
test.beforeAll(async ({ request }) => {
  const created = await request.post('/api/projects', { headers: H, data: { title: 'Write', subject: 'Analisi', slug: `write-${Date.now()}`, authors: ['Tost'], language: 'it' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  book = (await created.json()).id as string;
  const o = await request.put(`/api/projects/${book}/outline`, { headers: H, data: { outline, baseRevId: null } });
  expect((await request.post(`/api/projects/${book}/outline/approve`, { headers: H, data: { revId: (await o.json()).id } })).ok()).toBeTruthy();
});
test.beforeEach(async ({ request }) => { await save(request, S1.join('\n\n')); });
// The page reads its data again while a test ends. Errors of the routes that are still answering then are left out, those before are not.
test.afterEach(({ page }) => page.unrouteAll({ behavior: 'ignoreErrors' }));

const read = async (request: APIRequestContext) => (await request.get(`/api/projects/${book}/sections/s1`)).json();
async function save(request: APIRequestContext, markdown: string) {
  const head = (await read(request)).current;
  if (head?.markdown === markdown) return;
  const put = await request.put(`/api/projects/${book}/sections/s1`, { headers: H, data: { markdown, baseRevId: head?.id ?? null } });
  expect(put.ok(), await put.text()).toBeTruthy();
}
/** Changes the service's answer to a GET on its way to the page. */
const alter = (page: Page, path: string, change: (json: any) => unknown) => page.route(`**/api/projects/${book}${path}`, async (route) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (route.request().method() !== 'GET') return route.fallback();
  const res = await route.fetch();
  await route.fulfill({ response: res, json: change(await res.json()) });
});
const open = async (page: Page, query = '') => { await page.goto(`/books/${book}/manuscript/s1${query}`); await expect(page.locator(query ? '.hi-item' : '.ms-block').first()).toBeVisible(); };
const passage = (page: Page, n: number) => page.locator('.ms-block').nth(n - 1);
const finding = (id: string, quote: string, message: string, extra = {}) => ({ id, projectId: book, nodeId: 's1', questionId: null, revId: null, source: 'review', severity: 'major', category: 'math', quote, message, suggestion: '', status: 'open', resolution: '', createdAt: '2026-12-30T10:00:00Z', ...extra });
const job = (extra = {}) => ({ id: 'job-1', projectId: book, kind: 'regenerate', title: 'Fixing 2 findings', status: 'running', createdAt: '2026-12-30T10:00:00Z', finishedAt: null, counts: { running: 1 }, waiting: null, warnings: [], ...extra });
const aiChange = (id: string, block: number | null, before: string, after: string) => ({ id, projectId: book, nodeId: 's1', questionId: null, reason: 'fix', runId: 'job-1', issueIds: ['i1'], model: null, before, after, field: null, block, state: 'new', createdAt: '2026-12-30T10:00:00Z' });

test('a click only selects the passage and shows its four actions; the source notes open under it, and a wrong one goes to Review', async ({ page }) => {
  await alter(page, '/sections/s1', (s) => ({ ...s, current: { ...s.current, citations: { 0: ['n1'] } }, evidence: { notes: [{ id: 'n1', claim: 'Definizione di insieme', quote: 'Insieme: collezione di oggetti', resourceId: null, page: null, verified: true }] } }));
  let sent: Record<string, unknown> | undefined;
  await page.route(`**/api/projects/${book}/issues`, (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill({ json: finding('i9', String(sent.quote), String(sent.message)) });
  });
  await open(page);
  await expect(page.locator('.ms-actions')).toHaveCount(0);
  await passage(page, 1).locator('.ms-content').click();
  await expect(page.locator('.ms-edit')).toHaveCount(0);
  await expect(page.locator('.ms-actions button')).toHaveText(['Edit', 'Sources (1)', 'Report a problem', 'Rewrite with AI']);
  await page.getByRole('button', { name: 'Sources (1)' }).click();
  const panel = page.getByRole('region', { name: /^Sources of/ });
  await expect(panel).toContainText('Quote found in the source');
  await expect(panel.getByText('Insieme: collezione di oggetti')).toBeVisible();
  await panel.getByRole('button', { name: "This source doesn't say this" }).click();
  await expect(panel.getByText('Sent to Review')).toBeVisible();
  expect(sent).toMatchObject({ nodeId: 's1', severity: 'major' });
  expect(S1[0]).toContain(sent!.quote as string);
  // Escape closes the panel first and the passage after it.
  await passage(page, 1).focus();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.ms-actions')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.ms-actions')).toHaveCount(0);
});

test('what was typed in a report stays when another passage is tapped', async ({ page }) => {
  await open(page);
  await passage(page, 1).locator('.ms-content').click();
  await page.getByRole('button', { name: 'Report a problem' }).click();
  await page.getByLabel('What is wrong').fill('Manca un esempio.');
  await passage(page, 3).locator('.ms-content').click();
  await expect(page.getByRole('form', { name: 'Report a problem' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Report a problem' }).click();
  await expect(page.getByLabel('What is wrong')).toHaveValue('Manca un esempio.');
});

test('a passage a job is fixing is locked with the name of the job, and the rest stays editable', async ({ page }) => {
  await alter(page, '/sections/s1', (s) => ({ ...s, jobs: [{ runId: 'job-1', state: 'now', issueIds: ['i1'], selection: null }, { runId: 'job-1', state: 'queued', issueIds: [], selection: S1[2] }], issues: [finding('i1', 'Gli oggetti si dicono elementi.', 'Serve un esempio.', { fixing: true })] }));
  await page.route(`**/api/projects/${book}/runs`, (route) => route.fulfill({ json: [job()] }));
  await alter(page, '', (p) => ({ ...p, activeRun: job() }));
  await open(page);
  const lock = passage(page, 1).getByRole('note');
  await expect(lock).toContainText('AI working');
  await expect(lock).toContainText('Fixing 2 findings');
  await expect(lock.getByRole('link', { name: 'See the job' })).toHaveAttribute('href', `/books/${book}/run/job-1`);
  await expect(passage(page, 3).getByRole('note')).toContainText('in the queue');
  await passage(page, 1).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(page.locator('.ms-edit, .ms-actions')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Next action' })).toContainText('2 passages of this section are locked until the job is done with them.');
  // Adding a figure opens the passage it goes after, so a locked one cannot be chosen.
  await page.getByRole('button', { name: 'More tools' }).click();
  const add = page.getByRole('menuitem', { name: /^Add a figure after/ });
  await expect(add).toHaveText('Add a figure after the selected passage (locked by a job)');
  await expect(add).toBeDisabled();
  await expect(add).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.ms-edit')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await passage(page, 2).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Source of passage 2' })).toBeVisible();
});

test('a finding shows at its passage with its answers, and Fix sends that one', async ({ page }) => {
  await alter(page, '/sections/s1', (s) => ({ ...s, issues: [finding('i1', 'Può essere vuota.', 'Manca il simbolo.')] }));
  let sent: unknown;
  await page.route(`**/api/projects/${book}/findings/answer`, (route) => { sent = route.request().postDataJSON(); return route.fulfill({ json: { ids: ['i1'], run: job(), joined: false } }); });
  await open(page);
  const list = passage(page, 3).getByRole('region', { name: 'Findings of this passage' });
  await expect(list).toContainText('Manca il simbolo.');
  await expect(list.getByRole('button')).toHaveText(['Fix', 'Accept as it is', 'Dismiss']);
  await expect(list.getByRole('link', { name: 'See it in Review' })).toHaveAttribute('href', `/books/${book}/review?finding=i1`);
  await list.getByRole('button', { name: 'Fix' }).click();
  await expect.poll(() => sent).toEqual({ answer: 'fix', ids: ['i1'] });
});

test('a change of the AI is marked by whole words at its passage, with Undo and Keep, and a refusal says why', async ({ page }) => {
  await page.route(`**/api/projects/${book}/changes?*`, (route) => route.fulfill({ json: { total: 2, items: [aiChange('ch1', 1, "L'unione di $A$ e $B$ contiene tutti gli elementi.", S1[1]), aiChange('ch2', null, 'Un paragrafo tolto.', '')] } }));
  const sent: unknown[] = [];
  await page.route(`**/api/projects/${book}/changes/decide`, (route) => {
    const body = route.request().postDataJSON() as { action: string; ids: string[] };
    sent.push(body);
    return route.fulfill({ json: body.action === 'undo' ? { done: [], refused: [{ id: body.ids[0], reason: 'This passage was edited since the AI changed it.' }] } : { done: body.ids, refused: [] } });
  });
  await open(page);
  const card = passage(page, 2).getByRole('region', { name: 'Changed by AI' });
  await expect(card.locator('del')).toHaveText(['tutti', 'elementi.']);
  await expect(card.locator('ins')).toHaveText(['elementi di entrambi.']);
  await expect(card.locator('.katex:visible')).toHaveCount(2);
  await card.getByRole('button', { name: 'Before and after' }).click();
  await expect(card.getByRole('heading', { name: 'Before' })).toBeVisible();
  await card.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('This passage was edited since the AI changed it.')).toBeVisible();
  await page.getByRole('button', { name: '1 more change by the AI' }).click();
  await expect(page.getByText('This passage was taken out.')).toBeVisible();
  await page.getByRole('button', { name: 'Keep all' }).click();
  await expect(page.getByText('2 changes kept.')).toBeVisible();
  expect(sent).toEqual([{ action: 'undo', ids: ['ch1'] }, { action: 'keep', ids: ['ch1', 'ch2'] }]);
});

test('a change over several passages shows each of them once, here, in Review and in History, and is answered as one', async ({ page, request }) => {
  const old = [S1[1].replace('entrambi', 'tutti e due'), S1[2].replace('comuni', 'in comune')];
  await save(request, [S1[0], ...old].join('\n\n'));
  await save(request, S1.join('\n\n'));
  await alter(page, '/sections/s1', (s) => ({ ...s, issues: [finding('i2', 'Può essere vuota.', 'Manca il simbolo.')] }));
  await page.route(`**/api/projects/${book}/changes?*`, (route) => route.fulfill({ json: { total: 1, items: [aiChange('ch1', 1, old.join('\n\n'), S1.slice(1).join('\n\n'))] } }));
  const sent: unknown[] = [];
  await page.route(`**/api/projects/${book}/changes/decide`, (route) => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: { done: ['ch1'], refused: [] } }); });
  /** How many times the page shows the words. */
  const times = async (words: string) => (await page.locator('main').innerText()).split(words).length - 1;
  await open(page);
  const [first, second] = [2, 3].map((n) => passage(page, n).getByRole('region', { name: 'Changed by AI' }));
  await expect(first.locator('del')).toHaveText(['tutti e due.']);
  await expect(first.locator('ins')).toHaveText(['entrambi.']);
  await expect(second.locator('del')).toHaveText(['in comune.']);
  await expect(second.locator('ins')).toHaveText(['comuni.']);
  await expect(page.locator('.ms-block')).toHaveCount(3);
  expect(await times('Può essere vuota.')).toBe(2); // the passage and the quote of its finding
  await expect(second).toContainText('Part of the change that starts at passage 2');
  await expect(second.getByRole('button', { name: /^(Undo|Keep)$/ })).toHaveCount(0);
  await expect(first).toContainText('This change covers 2 passages');
  // The second passage is still a passage: it has its finding and its actions.
  await passage(page, 3).focus();
  await page.keyboard.press('Space');
  await expect(passage(page, 3).locator('.ms-actions').getByRole('button', { name: 'Edit' })).toBeVisible();
  await first.getByRole('button', { name: 'Undo' }).click();
  await first.getByRole('button', { name: 'Keep' }).click();
  await expect.poll(() => sent).toEqual([{ action: 'undo', ids: ['ch1'] }, { action: 'keep', ids: ['ch1'] }]);

  await page.goto(`/books/${book}/review`);
  const row = page.locator('[data-change="ch1"]');
  await expect(row.locator('del')).toHaveText(['tutti e due.', 'in comune.']);
  await expect(row.locator('ins')).toHaveText(['entrambi.', 'comuni.']);
  await expect(row.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(1);

  await open(page, '?view=history');
  const latest = page.locator('.hi-item').first();
  await expect(latest).toContainText('2 passages changed');
  await latest.getByRole('button', { name: 'See what changed' }).click();
  await expect(latest.locator('.df-passage')).toHaveCount(2);
  await expect(latest.locator('ins')).toHaveText(['entrambi.', 'comuni.']);
});

test('a change only inside the hint and solution of an exercise is marked, while the reading view keeps them closed', async ({ page, request }) => {
  const exercise = (hint: string, solution: string) => `:::exercise{id="1.1" difficulty="facile"}\n## Domanda\nQuanto fa uno più uno?\n\n:::hint\n${hint}\n:::\n\n:::solution\n${solution}\n:::\n:::`;
  const [before, after] = [exercise('Conta sulle dita.', 'La somma vale tre.'), exercise('Conta con le dita.', 'La somma vale due.')];
  await save(request, [S1[0], before].join('\n\n'));
  await save(request, [S1[0], after].join('\n\n'));
  await open(page);
  const exercisePassage = passage(page, 2);
  await expect(exercisePassage.getByRole('button', { name: 'Mostra soluzione' })).toBeVisible();
  await expect(exercisePassage).not.toContainText('La somma vale');

  await open(page, '?view=history');
  const latest = page.locator('.hi-item').first();
  await latest.getByRole('button', { name: 'See what changed' }).click();
  await expect(latest.locator('del:visible')).toHaveText(['sulle', 'tre.']);
  await expect(latest.locator('ins:visible')).toHaveText(['con le', 'due.']);

  await page.route(`**/api/projects/${book}/changes?*`, (route) => route.fulfill({ json: { total: 1, items: [aiChange('ch1', 1, before, after)] } }));
  await open(page);
  const card = passage(page, 2).getByRole('region', { name: 'Changed by AI' });
  await expect(card.locator('del:visible')).toHaveText(['sulle', 'tre.']);
  await expect(card.locator('ins:visible')).toHaveText(['con le', 'due.']);
  await expect(card).not.toContainText('Only how they are written in the source changed');
  await card.getByRole('button', { name: 'Before and after' }).click();
  await expect(card.locator('.df-sides > section').first()).toContainText('La somma vale tre.');
  await expect(card.locator('.df-sides > section').last()).toContainText('La somma vale due.');
  // The comparison is a static copy, so a button in it would do nothing.
  await expect(card.getByRole('button', { name: /soluzione|suggerimento|Nascondi/ })).toHaveCount(0);
});

test('a rewrite that waits stands at its passage, says why, and is applied against the text that was compared', async ({ page, request }) => {
  const head = (await read(request)).current;
  await alter(page, '/sections/s1', (s) => ({ ...s, proposal: { ...s.current, id: 'pr1', origin: 'repair', model: 'claude/x', status: 'proposal', waitReason: 'You edited this section while the AI was writing.', markdown: s.current.markdown.replace('comuni', 'comuni ad $A$ e $B$') } }));
  let sent: unknown;
  await page.route(`**/api/projects/${book}/sections/s1/proposal`, async (route) => { sent = route.request().postDataJSON(); await route.fulfill({ json: await read(request) }); });
  await open(page);
  const card = passage(page, 3).getByRole('region', { name: 'Rewrite by AI' });
  await expect(card).toContainText('You edited this section while the AI was writing.');
  await expect(card).toContainText('1 passage differs and 2 stay the same.');
  await card.getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => sent).toEqual({ action: 'accept', revId: 'pr1', headRevId: head.id });
});

test('a whole section is rewritten only with an instruction, a passage also without one', async ({ page }) => {
  const asked: unknown[] = [];
  await page.route(`**/api/projects/${book}/sections/s1/regenerate`, (route) => { asked.push(route.request().postDataJSON()); return route.fulfill({ json: job() }); });
  await open(page);
  await page.getByRole('button', { name: 'Regenerate section' }).click();
  const dialog = page.getByRole('dialog', { name: 'Regenerate section' });
  await expect(dialog).not.toContainText('(optional)');
  await expect(dialog.getByLabel('What to change')).toHaveAttribute('aria-required', 'true');
  await dialog.getByRole('button', { name: 'Regenerate section' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Say what to change first.');
  expect(asked).toEqual([]);
  await dialog.getByLabel('What to change').fill('Più esempi.');
  await dialog.getByRole('button', { name: 'Regenerate section' }).click();
  await expect.poll(() => asked).toEqual([{ instruction: 'Più esempi.' }]);
});

test('a rewrite that could not be applied does not hold up the rewrite of another section', async ({ page, request }) => {
  const head = (await read(request)).current;
  const waits = (id: string) => (s: Record<string, unknown>) => ({ ...s, current: head, proposal: { ...head, id, origin: 'repair', model: 'claude/x', status: 'proposal', waitReason: 'Read it first.', markdown: head.markdown.replace('comuni', 'in comune') } });
  await alter(page, '/sections/s1', waits('pr1'));
  await alter(page, '/sections/s2', waits('pr2'));
  await page.route(`**/api/projects/${book}/sections/s1/proposal`, (route) => route.fulfill({ status: 409, json: { error: 'conflict', message: 'The text is newer than the comparison.' } }));
  await open(page);
  const card = page.getByRole('region', { name: 'Rewrite by AI' });
  const chapters = page.getByRole('navigation', { name: 'Chapters and sections' });
  await card.getByRole('button', { name: 'Apply' }).click();
  await expect(card.getByRole('alert')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Apply' })).toBeDisabled();
  await chapters.getByRole('link', { name: /Intervalli/ }).click();
  await expect(page.getByRole('heading', { name: /Intervalli/ })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Apply' })).toBeEnabled();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Next action' }).getByRole('button', { name: 'Apply the rewrite' })).toBeEnabled();
  // The first one still needs its reload.
  await chapters.getByRole('link', { name: /Operazioni/ }).click();
  await expect(card.getByRole('alert')).toBeVisible();
});

test('a rewrite that ended with no new text says why at its passage, with the request to put in other words', async ({ page }) => {
  await alter(page, '/sections/s1', (s) => ({ ...s, withoutText: [{ taskId: 'nt1', runId: 'job-1', instruction: "Di' che non può essere vuota.", selection: S1[2], message: 'The AI changed nothing for this rewrite.' }] }));
  let asked: unknown;
  await page.route(`**/api/projects/${book}/sections/s1/regenerate`, (route) => { asked = route.request().postDataJSON(); return route.fulfill({ json: job() }); });
  await open(page);
  const note = passage(page, 3).getByRole('region', { name: 'Rewrite with no new text' });
  await expect(note).toContainText('The AI changed nothing for this rewrite.');
  await expect(note).toContainText("Di' che non può essere vuota.");
  await note.getByRole('button', { name: 'Ask in other words' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rewrite with AI' });
  await expect(dialog.getByLabel('What to change')).toHaveValue("Di' che non può essere vuota.");
  await dialog.getByLabel('What to change').fill('Fai un esempio con due insiemi disgiunti.');
  await dialog.getByRole('button', { name: 'Rewrite with AI' }).click();
  await expect.poll(() => asked).toEqual({ instruction: 'Fai un esempio con due insiemi disgiunti.', selection: S1[2] });
  await note.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await expect(passage(page, 3)).toBeVisible();
  await expect(note).toHaveCount(0);
});

test('a draft follows the text when the AI changed another passage, and is saved on top of it', async ({ page, request }) => {
  await open(page);
  await passage(page, 3).focus();
  await page.keyboard.press('Enter');
  await page.locator('.ms-edit .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' MIO');
  // The new text is stored by hand, because no AI runs here; the page is told that a fix of the AI made it.
  await alter(page, '/sections/s1', (s) => (s.current.markdown.includes('MIO') ? s : { ...s, current: { ...s.current, origin: 'repair', model: 'claude/x' } }));
  await save(request, [S1[0], 'Paragrafo aggiunto.', `${S1[1]} Corretto dalla macchina.`, S1[2]].join('\n\n'));
  await expect(page.getByRole('textbox', { name: 'Source of passage 4' })).toContainText('MIO');
  await expect(passage(page, 3)).toContainText('Corretto dalla macchina.');
  await expect(page.getByText('The section changed while you were editing')).toHaveCount(0);
  await expect.poll(async () => (await read(request)).current.markdown, { timeout: 12_000 }).toBe([S1[0], 'Paragrafo aggiunto.', `${S1[1]} Corretto dalla macchina.`, `${S1[2]} MIO`].join('\n\n'));
  await expect(page.locator('.ms-edit .cm-content')).toContainText('MIO');
});

test('a draft in a passage the AI changed is never saved over another passage with the same text', async ({ page, request }) => {
  const [p, t] = ['Vale la proprietà commutativa.', 'La dimostrazione è immediata.'];
  await save(request, [p, t, p, t].join('\n\n'));
  await open(page);
  await passage(page, 1).focus();
  await page.keyboard.press('Enter');
  await page.locator('.ms-edit .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' MIO');
  await alter(page, '/sections/s1', (s) => ({ ...s, current: { ...s.current, origin: 'repair', model: 'claude/x' } }));
  const fixed = [`${p} Corretto dalla macchina.`, t, p, t];
  await save(request, fixed.join('\n\n'));
  await expect(page.locator('.ui-banner__title')).toHaveText('The section changed while you were editing');
  // Longer than the pause after which a draft is saved on its own.
  await page.waitForTimeout(4_500);
  expect((await read(request)).current.markdown).toBe(fixed.join('\n\n'));
  await expect(page.getByRole('textbox', { name: 'Source of passage 1' })).toContainText('MIO');
  await page.getByRole('button', { name: 'Keep my version' }).click();
  await expect.poll(async () => (await read(request)).current.markdown).toBe([`${p} MIO`, t, p, t].join('\n\n'));
});

test('chapter 1 waits for the approval: approving resolves the gate, and changes can be asked for first', async ({ page }) => {
  await alter(page, '', (p) => ({ ...p, points: { ...p.points, gate: { kind: 'chapter', runId: 'job-1', taskId: 'gate-1', chapterId: 'c1', chapterNumber: 1, reason: '', since: new Date(Date.now() - 86_400_000).toISOString() } } }));
  let asked: unknown;
  let resolved: unknown;
  await page.route(`**/api/projects/${book}/sections/s2/regenerate`, (route) => { asked = route.request().postDataJSON(); return route.fulfill({ json: job() }); });
  await page.route('**/api/tasks/gate-1/resolve', (route) => { resolved = route.request().postDataJSON(); return route.fulfill({ json: {} }); });
  await open(page);
  const next = page.getByRole('region', { name: 'Next action' });
  await expect(next).toContainText('Chapter 1 is written and waits for your approval. It has waited since yesterday at');
  await next.getByRole('button', { name: 'Ask for changes to chapter 1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ask for changes to chapter 1' });
  await dialog.getByRole('button', { name: 'Send to the AI' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Say what to change first.');
  await dialog.getByLabel('Section').selectOption({ label: '1.2 Intervalli' });
  await dialog.getByLabel('What to change').fill('Aggiungere un esempio.');
  await dialog.getByRole('button', { name: 'Send to the AI' }).click();
  await expect(dialog).toBeHidden();
  expect(asked).toEqual({ instruction: 'Aggiungere un esempio.' });
  await next.getByRole('button', { name: 'Approve chapter 1 and write the rest' }).click();
  await expect.poll(() => resolved).toEqual({ decision: 'continue' });
});

test('History stands in the place of the text, shows what each version changed, and restores one', async ({ page, request }) => {
  const before = (await read(request)).current.markdown as string;
  await save(request, before.replace('comuni', 'in comune'));
  await open(page, '?view=history');
  await expect(page.getByRole('heading', { name: /History of this section/ })).toBeFocused();
  const latest = page.locator('.hi-item').first();
  await expect(latest).toContainText('This is the text in the book now');
  await expect(latest).toContainText('1 passage changed');
  await expect(latest.getByRole('button', { name: 'Restore this version' })).toHaveCount(0);
  await latest.getByRole('button', { name: 'See what changed' }).click();
  await expect(latest.locator('del')).toHaveText('comuni.');
  await expect(latest.locator('ins')).toHaveText('in comune.');
  // Edits by hand within ten minutes are one sitting, so the earlier ones are behind one line.
  await latest.getByRole('button', { name: /earlier edits? by you/ }).click();
  await latest.getByRole('button', { name: 'Restore this version' }).first().click();
  await expect(page.locator('.hi-item').first()).toContainText('restored by you', { ignoreCase: true });
  expect((await read(request)).current.markdown).toBe(before);
  await page.getByRole('link', { name: 'Back to the text' }).click();
  await expect(passage(page, 3)).toContainText('comuni');
});

test('on a phone the chapters are one line that opens, and no state makes the page wider than the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await alter(page, '/sections/s1', (s) => ({ ...s, issues: [finding('i1', 'Può essere vuota.', 'Manca il simbolo.')], jobs: [{ runId: 'job-1', state: 'now', issueIds: [], selection: S1[0] }] }));
  await page.route(`**/api/projects/${book}/changes?*`, (route) => route.fulfill({ json: { total: 1, items: [aiChange('ch1', 1, 'Prima.', S1[1])] } }));
  await open(page);
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await wide()).toBeLessThanOrEqual(1);
  await passage(page, 3).locator('.ms-content').click();
  await page.getByRole('button', { name: 'Report a problem' }).click();
  expect(await wide()).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'More tools' }).click();
  const menu = (await page.getByRole('menu').boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');
  const line = page.getByRole('button', { name: /Chapter 1, section 1\.1/ });
  await expect(page.getByRole('navigation', { name: 'Chapters and sections' })).toHaveCount(0);
  await line.click();
  await page.getByRole('navigation', { name: 'Chapters and sections' }).getByRole('link', { name: /Intervalli/ }).click();
  await expect(page).toHaveURL(/manuscript\/s2$/);
  await expect(page.getByRole('navigation', { name: 'Chapters and sections' })).toHaveCount(0);
});

test('on a phone a long line of code inside a sentence goes on the next line', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const code = 'function [y_1,y_2,...,y_n]=nome_function(x_1,x_2,...,x_m)';
  await alter(page, '/sections/s1', (s) => ({ ...s, current: { ...s.current, markdown: `${s.current.markdown}\n\nLa prima riga è \`${code}\`, sempre.` } }));
  await open(page);
  await expect(page.locator('.sb-prose code', { hasText: code })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('outside sources are offered in a section whose outline allows them, and not in the others of the same book', async ({ page }) => {
  const item = page.getByRole('menuitem', { name: 'Find outside sources with AI' });
  await open(page);
  await page.getByRole('button', { name: 'More tools' }).click();
  await expect(item).toBeVisible();
  await alter(page, '/contents', (c) => ({ ...c, chapters: c.chapters.map((ch: { sections: object[] }) => ({ ...ch, sections: ch.sections.map((s) => ({ ...s, outside: undefined })) })) }));
  await open(page);
  await page.getByRole('button', { name: 'More tools' }).click();
  await expect(page.getByRole('menuitem', { name: 'Figures of the book' })).toBeVisible();
  await expect(item).toHaveCount(0);
});
