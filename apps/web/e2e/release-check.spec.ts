// Fixes from the 0.4.0 release check. Each test builds its own book through the API so it does not depend on another spec.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { mockApi, mockData } from './mocks';
import { mockFigureApi } from './figures-mocks';
import { jobView } from './jobMock';
import type { RunSummary } from '@smartbuilder/domain';

const H = { 'x-smartbuilder': '1' };

const outline = {
  chapters: [
    {
      id: 'c1', slug: 'limiti', title: 'Limiti',
      sections: [
        { id: 's1', title: 'Definizione di limite', topicIds: [], depth: 'standard', objectives: [], subsections: [] },
        { id: 's2', title: 'Limiti notevoli', topicIds: [], depth: 'standard', objectives: [], subsections: [] },
      ],
    },
  ],
  exclusions: [],
  notation: '',
};

const S1 = 'Primo paragrafo del testo.\n\nSecondo paragrafo del testo.\n\nTerzo paragrafo del testo.';
const S2 = 'Questa sezione sta nello stesso capitolo.';

let n = 0;
/** A book with an approved two-section outline and text in both sections. Returns its id. */
async function makeBook(request: APIRequestContext): Promise<string> {
  n += 1;
  const created = await request.post('/api/projects', { headers: H, data: { title: `Release check ${n}`, subject: 'Analisi', slug: `release-check-${Date.now()}-${n}`, authors: ['Tost'], language: 'it' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const id = (await created.json()).id as string;
  const o = await request.put(`/api/projects/${id}/outline`, { headers: H, data: { outline, baseRevId: null } });
  expect(o.ok(), await o.text()).toBeTruthy();
  for (const [node, md] of [['s1', S1], ['s2', S2]]) {
    const sec = await request.put(`/api/projects/${id}/sections/${node}`, { headers: H, data: { markdown: md, baseRevId: null } });
    expect(sec.ok(), await sec.text()).toBeTruthy();
  }
  return id;
}

async function uploadMarkdown(request: APIRequestContext, book: string, name: string, text: string): Promise<string> {
  const up = await request.post(`/api/projects/${book}/resources`, { headers: H, multipart: { role: 'theory', file: { name, mimeType: 'text/markdown', buffer: Buffer.from(text) } } });
  expect(up.ok(), await up.text()).toBeTruthy();
  const id = (await up.json())[0].id as string;
  await expect.poll(async () => (await (await request.get(`/api/resources/${id}/pages`)).json()).length, { timeout: 15_000 }).toBeGreaterThan(0);
  return id;
}

/** Shows `notes` as the evidence of the section's first block, whatever the service holds. */
async function citeFirstBlock(page: Page, book: string, notes: unknown[]) {
  await page.route(`**/api/projects/${book}/sections/s1`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const json = await (await route.fetch()).json();
    json.evidence = { id: 'e1', projectId: book, nodeId: 's1', provider: 'notebooklm', query: '', answer: '', notes, createdAt: new Date().toISOString() };
    json.current.citations = { '0': (notes as { id: string }[]).map((x) => x.id) };
    await route.fulfill({ json });
  });
}

/** Selects the first passage and opens its sources; returns the panel and the note in it. */
async function openSources(page: Page) {
  const block = page.locator('.ms-block').first();
  await block.click();
  await block.getByRole('button', { name: 'Sources (1)' }).click();
  const panel = block.getByRole('region', { name: 'Sources of this passage' });
  return panel.locator('.pt-fold').filter({ has: page.getByRole('button', { name: /^1 / }) });
}

test('the sources panel says a Markdown source has no page picture, with no retry', async ({ page, request }) => {
  const book = await makeBook(request);
  const rid = await uploadMarkdown(request, book, 'appunti.md', '# Appunti\n\nIl limite di una funzione.');
  await citeFirstBlock(page, book, [{ id: 'n1', quote: 'Il limite di una funzione.', resourceId: rid, page: 0, verified: true, claim: '' }]);
  const images: number[] = [];
  page.on('response', (r) => { if (/\/pages\/\d+\/image/.test(r.url())) images.push(r.status()); });
  await page.goto(`/books/${book}/manuscript/s1`);
  const note = await openSources(page);
  await expect(note.getByText('This kind of source has no page picture.')).toBeVisible();
  await expect(note.getByText('Il limite di una funzione.')).toBeVisible();
  await expect(note.getByText('The page image did not load.')).toHaveCount(0);
  await expect(note.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  expect(images, 'the panel does not ask for a picture the source cannot have').toEqual([]);
});

test('the sources panel asks for no page picture while the source list is still loading', async ({ page, request }) => {
  const book = await makeBook(request);
  const rid = await uploadMarkdown(request, book, 'appunti.md', '# Appunti\n\nIl limite di una funzione.');
  await citeFirstBlock(page, book, [{ id: 'n1', quote: 'Il limite di una funzione.', resourceId: rid, page: 0, verified: true, claim: '' }]);
  // The source list arrives only after the author has opened the sources, so the panel first has no source to look at.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`**/api/projects/${book}/resources`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await held;
    await route.fallback();
  });
  const images: string[] = [];
  page.on('request', (r) => { if (/\/pages\/\d+\/image/.test(r.url())) images.push(r.url()); });
  await page.goto(`/books/${book}/manuscript/s1`);
  const note = await openSources(page);
  await expect(note.getByText('Il limite di una funzione.')).toBeVisible();
  await page.waitForTimeout(500);
  expect(images, 'no picture is requested before the source kind is known').toEqual([]);
  release();
  await expect(note.getByText('This kind of source has no page picture.')).toBeVisible();
  await expect(note.getByText('The page image did not load.')).toHaveCount(0);
  expect(images).toEqual([]);
});

test('a real failure to load a page image keeps the retry', async ({ page, request }) => {
  const book = await makeBook(request);
  const rid = await uploadMarkdown(request, book, 'appunti.md', '# Appunti\n\nTesto.');
  // The same note, but the source is reported as a PDF whose render fails.
  await page.route(`**/api/projects/${book}/resources`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const list = await (await route.fetch()).json();
    await route.fulfill({ json: list.map((r: { id: string }) => (r.id === rid ? { ...r, kind: 'pdf' } : r)) });
  });
  await page.route(`**/api/resources/${rid}/pages/0/image*`, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'boom' } } }));
  await citeFirstBlock(page, book, [{ id: 'n1', quote: 'Testo.', resourceId: rid, page: 0, verified: true, claim: '' }]);
  await page.goto(`/books/${book}/manuscript/s1`);
  const note = await openSources(page);
  await expect(note.getByText('The page image did not load.')).toBeVisible();
  await expect(note.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('Edit under a passage with its sources open moves focus into the editor, which takes their place', async ({ page, request }) => {
  const book = await makeBook(request);
  await page.goto(`/books/${book}/manuscript/s1`);
  const block = page.locator('.ms-block').nth(1);
  await block.click();
  await block.getByRole('button', { name: /^Sources/ }).click();
  const sources = page.getByRole('region', { name: 'Sources of this passage' });
  await expect(sources).toBeVisible();
  await block.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByRole('textbox', { name: /Source of passage 2$/ })).toBeFocused();
  await expect(sources).toHaveCount(0);
  await expect(page.locator('.ms-actions')).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('the passage\'s Edit button stays free with the sources open, and a touch on it opens the editor', async ({ page, request }) => {
    const book = await makeBook(request);
    await page.goto(`/books/${book}/manuscript/s1`);
    const block = page.locator('.ms-block').nth(1);
    await block.tap();
    await block.getByRole('button', { name: /^Sources/ }).tap();
    const sources = page.getByRole('region', { name: 'Sources of this passage' });
    await expect(sources).toBeVisible();
    // Nothing lies over the button: the sources open under it, in the page.
    const own = block.getByRole('button', { name: 'Edit', exact: true });
    await own.scrollIntoViewIfNeeded();
    const box = (await own.boundingBox())!;
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent, [box.x + box.width / 2, box.y + box.height / 2])).toBe('Edit');
    await own.tap();
    await expect(page.getByRole('textbox', { name: /Source of passage 2$/ })).toBeVisible();
    await expect(sources).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: /Source of passage 2$/ })).toBeFocused();
  });
});

test.describe('a figure block', () => {
  async function openFigureBlock(page: Page) {
    await mockApi(page);
    await mockFigureApi(page, {});
    await page.goto('/books/p1/manuscript/s1');
    const block = page.locator('.ms-block', { has: page.locator('.sb-figure') });
    await expect(block).toBeVisible();
    return block;
  }

  test('Enter opens the figure dialog and Escape returns to the block', async ({ page }) => {
    const block = await openFigureBlock(page);
    await block.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: /^Figure/ })).toBeVisible();
    await expect(page.locator('.ms-edit')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /^Figure/ })).toHaveCount(0);
    await expect(block).toBeFocused();
  });

  test('the raw markup has its own button, named for what it is', async ({ page }) => {
    const block = await openFigureBlock(page);
    await block.click();
    const actions = page.locator('.ms-actions');
    await expect(actions.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
    await actions.getByRole('button', { name: 'Edit markup' }).click();
    await expect(page.locator('.ms-edit .cm-content')).toContainText(':::image');
  });
});

test.describe('reader preview', () => {
  const filler = Array.from({ length: 40 }, (_, i) => `Paragrafo di riempimento numero ${i + 1}, abbastanza lungo da occupare una riga intera della pagina.`).join('\n\n');
  const chapter1 = `## p1 | Primo paragrafo\n\nSi veda il [secondo paragrafo](ref:chapter/1#p2) e il [paragrafo sulle derivate](ref:chapter/2#p2).\n\n${filler}\n\n## p2 | Secondo paragrafo\n\nQui arriva chi segue il collegamento.`;
  const chapter2 = `## p1 | Prima derivata\n\nTesto.\n\n${filler}\n\n## p2 | Retta tangente\n\nQui arriva chi cambia capitolo.`;

  async function openPreview(page: Page) {
    await mockApi(page);
    await page.route(/\/chapters\/c1\/preview$/, (route) => route.fulfill({ json: { markdown: chapter1, number: 1, assets: {} } }));
    await page.route(/\/chapters\/c2\/preview$/, (route) => route.fulfill({ json: { markdown: chapter2, number: 2, assets: {} } }));
    await page.goto('/books/p1/preview/c1');
    await expect(page.getByRole('button', { name: 'secondo paragrafo' })).toBeVisible();
  }

  test('a link to another section of the chapter scrolls to it', async ({ page }) => {
    await openPreview(page);
    await expect(page.locator('#p2')).not.toBeInViewport();
    await page.getByRole('button', { name: 'secondo paragrafo' }).click();
    await expect(page.locator('#p2')).toBeInViewport();
    await expect(page).toHaveURL(/\/preview\/c1$/);
  });

  test('a link to a section of another chapter opens that chapter at the section', async ({ page }) => {
    await openPreview(page);
    await page.getByRole('button', { name: 'paragrafo sulle derivate' }).click();
    await expect(page).toHaveURL(/\/preview\/c2/);
    await expect(page.getByRole('heading', { name: 'Calcolo differenziale' })).toBeVisible();
    await expect(page.locator('#p2')).toBeInViewport();
  });
});

test.describe('wording and tone', () => {
  test('the stop confirmation offers Keep running and Stop the job, and no button that says Cancel', async ({ page }) => {
    await mockApi(page);
    await page.goto('/books/p1/run');
    await page.getByRole('button', { name: 'Stop the job' }).click();
    const dialog = page.getByRole('dialog', { name: 'Stop the job' });
    await expect(dialog.getByRole('button', { name: 'Keep running' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Stop the job' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Keep running' }).click();
    await expect(dialog).toBeHidden();
  });

  test('the stop confirmation closes when its job ends, and never asks about the next one', async ({ page }) => {
    await mockApi(page);
    const run = mockData().projects[0].activeRun!;
    let ended = false; let connected = false;
    let end!: () => void;
    const over = new Promise<void>((r) => { end = r; });
    const first = () => ({ ...run, status: ended ? 'completed' : 'running' }) as RunSummary;
    await page.route(/\/api\/projects\/p1\/runs$/, (route) => route.fulfill({ json: ended ? [{ ...run, id: 'r2', createdAt: new Date().toISOString() }, first()] : [first()] }));
    await page.route(/\/api\/runs\/r1\/job$/, (route) => route.fulfill({ json: jobView(first()) }));
    await page.route(/\/api\/events/, async (route) => {
      const first = !connected;
      connected = true;
      if (first) await over;
      await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, body: `retry: 600000\n\n${first ? 'event: run.state\ndata: {"type":"run.state","data":{}}\n\n' : ': connected\n\n'}` });
    });
    await page.goto('/books/p1/run');
    await page.getByRole('button', { name: 'Stop the job' }).click();
    const dialog = page.getByRole('dialog', { name: 'Stop the job' });
    await expect(dialog).toBeVisible();
    ended = true;
    end();
    await expect(dialog).toBeHidden();
    // The page stays on the job it showed, with nothing left to stop, although another job is running now.
    await expect(page.getByRole('region', { name: 'This job' })).toContainText('Done');
    await expect(page.getByRole('button', { name: 'Stop the job' })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('answering Keep running leaves the page of the job as it was', async ({ page }) => {
    await mockApi(page);
    await page.goto('/books/p1/review');
    await page.locator('.sh-job').click();
    await expect(page).toHaveURL(/\/books\/p1\/run\/r1$/);
    const cancel = page.locator('main').getByRole('button', { name: 'Stop the job' });
    await cancel.click();
    const confirm = page.getByRole('dialog', { name: 'Stop the job' });
    await confirm.getByRole('button', { name: 'Keep running' }).click();
    await expect(confirm).toBeHidden();
    await cancel.click();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(cancel).toBeVisible();
  });

  test('skipping a file that is not a source is a notice, not an error', async ({ page }) => {
    await mockApi(page);
    await page.goto('/books/p1/sources');
    await page.getByTestId('source-file-input').setInputFiles({ name: 'vuoto.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
    const toast = page.locator('.ui-toast', { hasText: 'Skipped 1 file' });
    await expect(toast).toBeVisible();
    await expect(toast).not.toHaveClass(/ui-toast--danger/);
  });
});
