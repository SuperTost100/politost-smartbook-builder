// What the release check of the redesign found in Write and Extras: typed text lost without a question, labels that said
// too much or too little, focus left on the page's body.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const H = { 'x-smartbuilder': '1' };
const section = (id: string, title: string) => ({ id, title, topicIds: [], depth: 'standard', objectives: [], subsections: [], outside: true });
const outline = { chapters: [{ id: 'c1', slug: 'insiemi', title: 'Insiemi', sections: [section('s1', 'Operazioni'), section('s2', 'Intervalli')] }], exclusions: [], notation: '' };

let book = '';
test.beforeAll(async ({ request }) => {
  const created = await request.post('/api/projects', { headers: H, data: { title: 'Rilascio', subject: 'Analisi', slug: `rc-${Date.now()}`, authors: ['Tost'], language: 'it' } });
  book = (await created.json()).id as string;
  const o = await request.put(`/api/projects/${book}/outline`, { headers: H, data: { outline, baseRevId: null } });
  expect((await request.post(`/api/projects/${book}/outline/approve`, { headers: H, data: { revId: (await o.json()).id } })).ok()).toBeTruthy();
  let head: string | null = null;
  for (const markdown of ['Prima versione.', 'Seconda versione.', 'Terza versione.']) {
    const put = await request.put(`/api/projects/${book}/sections/s1`, { headers: H, data: { markdown, baseRevId: head } });
    expect(put.ok(), await put.text()).toBeTruthy();
    head = (await put.json()).current.id as string;
  }
});

/** Whether closing or reloading the tab would ask first now. */
const asks = (page: Page) => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });

test('an edit of a question and an empty question: closing asks, and no statement means not verified', async ({ page }) => {
  await page.goto(`/books/${book}/practice`);
  await page.getByRole('button', { name: 'Add exercise' }).click();
  await expect(page.getByText('The statement is empty.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark as verified' })).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('button', { name: 'Put in the book' })).toHaveAttribute('aria-disabled', 'true');
  expect(await asks(page)).toBe(false);
  await page.locator('.pr-text .cm-content').click();
  await page.keyboard.type('Calcola il limite della successione.');
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  expect(await asks(page)).toBe(true);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Mark as verified' })).not.toHaveAttribute('aria-disabled', 'true');
  expect(await asks(page)).toBe(false);
});

test('a report that is not filed stays when the author looks at another section, and closing asks', async ({ page }) => {
  await page.goto(`/books/${book}/manuscript/s1`);
  await page.locator('.ms-block .ms-content').click();
  await page.getByRole('button', { name: 'Report a problem' }).click();
  await page.getByLabel('What is wrong').fill('La frase non dice quale versione è.');
  expect(await asks(page)).toBe(true);
  await page.locator('.cl-section').filter({ hasText: 'Intervalli' }).click();
  await page.locator('.cl-section').filter({ hasText: 'Operazioni' }).click();
  await page.locator('.ms-block .ms-content').click();
  await page.getByRole('button', { name: 'Report a problem' }).click();
  await expect(page.getByLabel('What is wrong')).toHaveValue('La frase non dice quale versione è.');
  await page.getByLabel('What is wrong').fill('');
  expect(await asks(page)).toBe(false);
});

test('a request typed in Regenerate makes closing ask', async ({ page }) => {
  await page.goto(`/books/${book}/manuscript/s1`);
  await page.getByRole('button', { name: 'Regenerate section' }).click();
  expect(await asks(page)).toBe(false);
  await page.getByLabel('What to change').fill('Aggiungi un esempio prima della definizione');
  expect(await asks(page)).toBe(true);
});

test('History: focus stays on a control after Restore and after going back, and dates read day first', async ({ page }) => {
  await page.goto(`/books/${book}/manuscript/s1`);
  await page.getByRole('link', { name: /^History/ }).click();
  // Edits by hand in one sitting fold into one row, under the version before the text in the book.
  await page.getByRole('button', { name: '1 earlier edit by you' }).click();
  await page.getByRole('button', { name: 'Restore this version' }).last().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /History of this section/ })).toBeFocused();
  await expect(page.getByText(/^1 passage changed\. Restored the version of \d{1,2} \w{3,4} \d{4}, \d\d:\d\d/)).toBeVisible();
  await page.getByRole('link', { name: '‹ Back to the text' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: /^History/ })).toBeFocused();
});

test('a passage stopped by a change in another window does not read as saved', async ({ page, request }) => {
  await page.goto(`/books/${book}/manuscript/s2`);
  const put = async (markdown: string) => {
    const head = (await (await request.get(`/api/projects/${book}/sections/s2`)).json()).current;
    expect((await request.put(`/api/projects/${book}/sections/s2`, { headers: H, data: { markdown, baseRevId: head?.id ?? null } })).ok()).toBeTruthy();
  };
  await put('Un intervallo è un insieme.');
  await page.locator('.ms-block').first().focus();
  await page.keyboard.press('Enter');
  await page.locator('.ms-edit .cm-content').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' MIO');
  await put('Un intervallo è un sottoinsieme.');
  await expect(page.getByText('The section changed while you were editing', { exact: true })).toBeVisible();
  await expect(page.locator('.ms-panel__head').filter({ hasText: 'Editing this passage' })).toContainText('Not saved. Choose how to continue above.');
});

/** A section of its own text, and its edits from "another window". */
const other = (request: APIRequestContext, id: string) => {
  const current = async () => (await (await request.get(`/api/projects/${book}/sections/${id}`)).json()).current as { id: string; markdown: string } | null;
  return { current, put: async (markdown: string) => expect((await request.put(`/api/projects/${book}/sections/${id}`, { headers: H, data: { markdown, baseRevId: (await current())?.id ?? null } })).ok()).toBeTruthy() };
};
const THREE = 'Primo passo.\n\nSecondo passo.\n\nTerzo passo.';
const openPassage = async (page: Page, i: number) => { await page.locator('.ms-block').nth(i).focus(); await page.keyboard.press('Enter'); await page.locator('.ms-edit .cm-content').click(); await page.keyboard.press('Control+End'); };
const deletePassage = async (page: Page) => { await page.getByRole('button', { name: 'Delete passage' }).click(); await page.getByRole('button', { name: 'Delete', exact: true }).click(); };
const toastWith = (page: Page, text: string) => page.locator('.ui-toast').filter({ hasText: text });

test('Undo after a delete puts the passage back in its place, with what was typed and not saved yet', async ({ page, request }) => {
  const s = other(request, 's2');
  await s.put(THREE);
  await page.goto(`/books/${book}/manuscript/s2`);
  await openPassage(page, 1);
  await deletePassage(page);
  await expect.poll(async () => (await s.current())!.markdown).toBe('Primo passo.\n\nTerzo passo.');
  await toastWith(page, 'Passage deleted').getByRole('button', { name: 'Undo' }).click();
  await expect(toastWith(page, 'The passage is back')).toBeVisible();
  expect((await s.current())!.markdown).toBe(THREE);
  await expect(page.locator('.ms-block')).toHaveCount(3);

  await openPassage(page, 1);
  await page.keyboard.type(' Nuovo.');
  await deletePassage(page);
  // A passage being edited meanwhile goes on, and nobody is asked to choose between two versions.
  await expect(page.locator('.ms-block')).toHaveCount(2);
  await openPassage(page, 1);
  await page.keyboard.type(' MIO');
  await toastWith(page, 'Passage deleted').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await s.current())!.markdown).toBe('Primo passo.\n\nSecondo passo. Nuovo.\n\nTerzo passo. MIO');
  await expect(page.getByText('The section changed while you were editing', { exact: true })).toHaveCount(0);
});

test('typed text that Undo could not save can be saved again from the message', async ({ page, request }) => {
  const s = other(request, 's2');
  await s.put(THREE);
  await page.goto(`/books/${book}/manuscript/s2`);
  await openPassage(page, 1);
  await page.keyboard.type(' Nuovo.');
  await deletePassage(page);
  await expect(page.locator('.ms-block')).toHaveCount(2);
  let down = true;
  await page.route(/\/sections\/s2$/, (route) => (down && route.request().method() === 'PUT' ? route.abort() : route.fallback()));
  await toastWith(page, 'Passage deleted').getByRole('button', { name: 'Undo' }).click();
  const failed = toastWith(page, 'What you typed after that was not saved');
  await expect(failed).toBeVisible();
  expect((await s.current())!.markdown).toBe(THREE);
  down = false;
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(async () => (await s.current())!.markdown).toBe('Primo passo.\n\nSecondo passo. Nuovo.\n\nTerzo passo.');
});

test('Undo after a delete changes nothing when the section changed since, and History offers the version before the delete first', async ({ page, request }) => {
  const s = other(request, 's2');
  await s.put(THREE);
  await page.goto(`/books/${book}/manuscript/s2`);
  await openPassage(page, 1);
  await deletePassage(page);
  const undo = toastWith(page, 'Passage deleted').getByRole('button', { name: 'Undo' });
  await undo.hover();
  await page.getByRole('link', { name: /^History/ }).focus();
  await page.keyboard.press('Enter');
  const second = page.locator('.hi-item').nth(1);
  await second.getByRole('button', { name: 'See what changed' }).click();
  await expect(page.getByRole('button', { name: 'Restore this version' }).first()).toBeVisible();
  await s.put('Altro testo.');
  await undo.click();
  await expect(toastWith(page, 'so Undo did nothing')).toBeVisible();
  expect((await s.current())!.markdown).toBe('Altro testo.');
  // Two steps back now: the delete, then the version with the passage.
  await expect(page.locator('.hi-item').nth(1)).toContainText('Removed: Secondo passo.');
});

test('the notice of a passage changed elsewhere points to its buttons and not to a reload', async ({ page, request }) => {
  const s = other(request, 's2');
  await s.put(THREE);
  await page.goto(`/books/${book}/manuscript/s2`);
  await openPassage(page, 1);
  await page.keyboard.type(' MIO');
  // The save is refused before the page hears of the other one.
  let first = true;
  await page.route(`**/api/projects/${book}/sections/s2`, async (route) => { if (first && route.request().method() === 'PUT') { first = false; await s.put(THREE.replace('Secondo', 'Altro')); } await route.continue(); });
  await page.keyboard.press('Escape');
  const notice = page.getByRole('alert').filter({ hasText: 'The section changed while you were editing' });
  await expect(notice).toContainText('Compare your text with the latest version, then keep yours or discard it.');
  await expect(notice).not.toContainText('Reload');
  await notice.getByRole('button', { name: 'Discard my draft' }).click();
});

test('History draws the formulas in the name of a figure', async ({ page }) => {
  await page.route(`**/api/projects/${book}/sections/s1/history`, async (route) => {
    const revs = await (await route.fetch()).json();
    await route.fulfill({ json: revs.map((r: object, i: number) => (i ? r : { ...r, restoredFromId: null, figureNote: 'Figure "Quota $z(t)$ di un grave": the image was replaced' })) });
  });
  await page.goto(`/books/${book}/manuscript/s1?view=history`);
  const note = page.locator('.hi-what').first();
  await expect(note.locator('.katex')).toHaveCount(1);
  await expect(note).not.toContainText('$');
});

test('a question saved in two windows: Save shows the choice, and no version is lost', async ({ page, request }) => {
  const made = await (await request.post(`/api/projects/${book}/questions`, { headers: H, data: { kind: 'exercise', statement: 'Testo di partenza.' } })).json();
  const read = async () => (await (await request.get(`/api/questions/${made.id}`)).json()).question as { rev: number; statement: string };
  const elsewhere = async (statement: string) => expect((await request.patch(`/api/questions/${made.id}`, { headers: H, data: { rev: (await read()).rev, statement } })).ok()).toBeTruthy();
  const editor = page.locator('.pr-text .cm-content');
  const type = async (text: string) => { await editor.click(); await page.keyboard.press('Control+A'); await page.keyboard.type(text); };
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const notice = page.getByRole('group', { name: 'Two versions of this question' });
  await page.goto(`/books/${book}/practice?q=${made.id}`);
  await type('Il mio testo.');
  await elsewhere('Il testo della seconda finestra.');
  await save.click();
  await expect(notice).toBeFocused();
  await expect(notice).toBeInViewport();
  await expect(notice).toContainText('Your text is still in the editor and is not saved.');
  await expect(notice).toContainText('Il testo della seconda finestra.');
  expect((await read()).statement).toBe('Il testo della seconda finestra.');
  // Pressed again, it shows the same choice.
  await save.click();
  await expect(notice).toBeFocused();

  // The other version comes in, and the typed one can come back.
  await notice.getByRole('button', { name: 'Load the other version' }).click();
  await expect(editor).toHaveText('Il testo della seconda finestra.');
  const aside = page.getByRole('group', { name: 'The version you did not keep' });
  await expect(aside).toBeFocused();
  await expect(aside.getByText('The version you did not keep', { exact: true })).toBeInViewport();
  await page.getByRole('button', { name: 'Put it back in the editor' }).click();
  await expect(editor).toHaveText('Il mio testo.');

  // A third version the author has not seen is not overwritten: it takes the place of the second in the notice.
  await elsewhere('La terza versione.');
  await expect(notice).toContainText('La terza versione.');
  let first = true;
  await page.route(`**/api/questions/${made.id}`, async (route) => { if (first && route.request().method() === 'PATCH') { first = false; await elsewhere('La quarta versione.'); } await route.continue(); });
  await notice.getByRole('button', { name: 'Save my version over it' }).click();
  await expect(toastWith(page, 'so your version was not saved')).toBeVisible();
  await expect(notice).toContainText('La quarta versione.');
  expect((await read()).statement).toBe('La quarta versione.');
  await notice.getByRole('button', { name: 'Save my version over it' }).click();
  await expect.poll(async () => (await read()).statement).toBe('Il mio testo.');
  await expect(notice).toHaveCount(0);
  await expect(page.locator('.ui-banner').filter({ hasText: 'The version you did not keep' })).toContainText('La quarta versione.');
});

test('on a phone a conflict with a long question opens at its title and its choices', async ({ page, request }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const made = await (await request.post(`/api/projects/${book}/questions`, { headers: H, data: { kind: 'exercise', statement: 'Testo di partenza.' } })).json();
  await page.goto(`/books/${book}/practice?q=${made.id}`);
  await page.locator('.pr-text .cm-content').click();
  await page.keyboard.type('Mio. ');
  const long = Array.from({ length: 40 }, (_, i) => `Paragrafo ${i} della seconda finestra, lungo abbastanza da andare a capo.`).join('\n\n');
  expect((await request.patch(`/api/questions/${made.id}`, { headers: H, data: { rev: made.rev, statement: long } })).ok()).toBeTruthy();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Two versions of this question' })).toBeFocused();
  await expect(page.getByText('This question was changed somewhere else', { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Save my version over it' })).toBeInViewport({ ratio: 1 });
});

test('Extras: Delete names its graph, and an edit asks before the tab or the page goes', async ({ page }) => {
  const graph = (id: string, title: string) => ({ id, projectId: book, nodeId: 's1', kind: 'graph', payload: { title }, status: 'verified', checks: [], lintAccepted: [], spec: null, checkedRevisionId: null, createdAt: '2026-12-30T10:00:00Z', lintOpen: [], lintAcceptedFindings: [] });
  await page.route(`**/api/projects/${book}/enrichments`, (route) => route.fulfill({ json: [graph('g1', 'Carica'), graph('g2', 'Scarica')] }));
  await page.goto(`/books/${book}/extras?tab=graphs`);
  await page.getByRole('button', { name: 'Delete graph "Scarica"' }).click();
  await expect(page.getByRole('dialog')).toContainText('The graph "Scarica" is removed from the book and cannot be restored.');
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(await asks(page)).toBe(false);
  await page.getByLabel('Graph payload (JSON)').first().fill('{ "title": "Carica e scarica" }');
  expect(await asks(page)).toBe(true);
  await page.getByRole('tab', { name: /^Figures/ }).click();
  await page.getByRole('button', { name: 'Go on editing' }).click();
  await expect(page.getByLabel('Graph payload (JSON)').first()).toHaveValue('{ "title": "Carica e scarica" }');
  await page.getByRole('tab', { name: /^Figures/ }).click();
  await page.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page.getByRole('tab', { name: /^Figures/ })).toHaveAttribute('aria-selected', 'true');
  expect(await asks(page)).toBe(false);
});

test('Extras: an address that names a graph opens at its card', async ({ page }) => {
  const graph = (n: number) => ({ id: `g${n}`, projectId: book, nodeId: 's1', kind: 'graph', payload: { title: `Grafico ${n}` }, status: 'verified', checks: [{ method: 'lint', ok: true, detail: 'No problems in the data.' }], lintAccepted: [], spec: null, checkedRevisionId: null, createdAt: '2026-12-30T10:00:00Z', lintOpen: [], lintAcceptedFindings: [] });
  await page.route(`**/api/projects/${book}/enrichments`, (route) => route.fulfill({ json: [1, 2, 3, 4, 5, 6].map(graph) }));
  await page.goto(`/books/${book}/extras?tab=graphs&graph=g5`);
  const heading = page.getByRole('heading', { name: 'Grafico 5' });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'Grafico 1' })).not.toBeInViewport();
  await expect(page.getByRole('article').filter({ hasText: 'Grafico 5' })).toContainText('Graph data: No problems in the data.');
});

test('a text that did not load can be asked again, and the header does not load for ever', async ({ page }) => {
  let down = true;
  await page.route(new RegExp(`/api/projects(/${book}(/contents)?)?$`), (route) => (down ? route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'The service failed.' } } }) : route.fallback()));
  await page.goto(`/books/${book}/manuscript/s1`);
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: /^Switch book/ })).toHaveText('Book not loaded');
  down = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.ms-block').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Switch book/ })).toHaveText('Rilascio');
});

test('on a phone "See it as in the reader" is on one line', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/books/${book}/manuscript/s1`);
  const button = page.getByRole('link', { name: 'See it as in the reader' });
  await expect(button).toBeVisible();
  expect((await button.boundingBox())!.height).toBeLessThan(48);
});
