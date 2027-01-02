// What the release check of the redesign found in Write and Extras: typed text lost without a question, labels that said
// too much or too little, focus left on the page's body.
import { expect, test, type Page } from '@playwright/test';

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
  for (const markdown of ['Prima versione.', 'Seconda versione.']) {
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
  // Two edits by hand in one sitting fold into one row.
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
