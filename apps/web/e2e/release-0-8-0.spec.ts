// Fixes from the 0.8.0-alpha release check. The books are built through the API; the states that need a run or a link use the mock.
import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
import { mockApi, mockData } from './mocks';

const H = { 'x-smartbuilder': '1' };
const answer = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

const outline = {
  chapters: [{ id: 'c1', slug: 'limiti', title: 'Limiti', sections: [{ id: 's1', title: 'Definizione di limite', topicIds: [], depth: 'standard', objectives: [], subsections: [] }] }],
  exclusions: [],
  notation: '',
};

let n = 0;
/** A book with one drafted section. Returns its id. */
async function makeBook(request: APIRequestContext, markdown: string, approve = true): Promise<string> {
  n += 1;
  const created = await request.post('/api/projects', { headers: H, data: { title: `Small items ${n}`, subject: 'Analisi', slug: `small-items-${Date.now()}-${n}`, authors: ['Tost'], language: 'it' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const id = (await created.json()).id as string;
  const o = await request.put(`/api/projects/${id}/outline`, { headers: H, data: { outline, baseRevId: null } });
  expect(o.ok(), await o.text()).toBeTruthy();
  if (approve) {
    const a = await request.post(`/api/projects/${id}/outline/approve`, { headers: H, data: { revId: (await o.json()).id } });
    expect(a.ok(), await a.text()).toBeTruthy();
  }
  const sec = await request.put(`/api/projects/${id}/sections/s1`, { headers: H, data: { markdown, baseRevId: null } });
  expect(sec.ok(), await sec.text()).toBeTruthy();
  return id;
}

test.describe('Export', () => {
  test('a refused draft names the section and the line of its own text, in English', async ({ page, request }) => {
    const book = await makeBook(request, 'Testo.\n\n:::example\nUn esempio.\n\n:::solution\n:::\n:::');
    await page.goto(`/books/${book}/export`);
    await page.getByRole('button', { name: 'Export draft' }).click();
    const toast = page.locator('.ui-toast--danger');
    await expect(toast).toContainText('The draft was not exported, because the reader could not open it. Definizione di limite, line 6: The :::solution block of this example is empty.');
    await expect(toast).not.toContainText('Riga');
  });

  test('an export says which book format it wrote, on the message and in the list', async ({ page, request }) => {
    const book = await makeBook(request, 'Il limite di una funzione.');
    await page.goto(`/books/${book}/export`);
    await page.getByRole('button', { name: 'Export draft' }).click();
    await expect(page.locator('.ui-toast')).toContainText(/Draft exported in book format \d+\.\d+/);
    await expect(page.locator('.ex2-item__meta').first()).toContainText(/book format \d+\.\d+/);
  });

  test('a book whose outline was never approved says so before Approve and export is pressed', async ({ page, request }) => {
    const book = await makeBook(request, 'Il limite di una funzione.', false);
    await page.goto(`/books/${book}/export`);
    await expect(page.locator('#ex2-why')).toHaveText('Approve and export is off: the outline is not approved yet. Open outline');
    await expect(page.getByRole('button', { name: 'Approve and export' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Export draft' })).toBeEnabled();
  });
});

test('saving over an approved outline says that it needs approval again and what the book follows meanwhile', async ({ page, request }) => {
  const book = await makeBook(request, 'Il limite di una funzione.');
  await page.goto(`/books/${book}/outline`);
  await page.getByLabel('Title of section 1.1').fill('Che cos\'è un limite');
  await expect(page.getByText('The outline needs your approval again once they are saved.')).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.ui-toast')).toContainText('Outline saved, not approved yet. The book keeps the approved outline until you approve this one.');
  await expect(page.locator('.ui-lede')).toContainText('The book keeps the outline you approved before until you approve this one.');
});

test.describe('Manuscript', () => {
  test('the highlight of a block leaves the same space on both sides, and the text stays on the column of the page', async ({ page, request }) => {
    const book = await makeBook(request, 'Un paragrafo abbastanza lungo da occupare tutta la larghezza della colonna, così che il bordo destro del testo si possa confrontare con quello della selezione.');
    for (const width of [1440, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/books/${book}/manuscript/s1`);
      const block = page.locator('.ms-block').first();
      await expect(block).toBeVisible();
      const gap = await block.evaluate((el) => {
        const b = el.getBoundingClientRect();
        const p = el.querySelector('p')!.getBoundingClientRect();
        return { left: Math.round(p.left - b.left), right: Math.round(b.right - p.right), indent: Math.round(p.left - el.parentElement!.getBoundingClientRect().left) };
      });
      expect(gap.left).toBeGreaterThan(0);
      expect(gap.right).toBe(gap.left);
      expect(gap.indent).toBe(0);
    }
  });

  test('a ::: block that lost its closing line says so while it is edited', async ({ page, request }) => {
    const book = await makeBook(request, ':::definition\nUn intorno di un punto.\n:::');
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').first().focus();
    await page.keyboard.press('Enter');
    const field = page.locator('.ms-edit .cm-content');
    await expect(field).toBeVisible();
    await expect(page.locator('.ms-edit__fence')).toHaveCount(0);
    await field.fill(':::definition\nUn intorno di un punto.\n:');
    await expect(page.locator('.ms-edit__fence')).toContainText('A ::: block here is never closed');
    await field.fill(':::definition\nUn intorno di un punto.\n:::');
    await expect(page.locator('.ms-edit__fence')).toHaveCount(0);
  });

  // A block still open when the edit is saved on a pause takes in the text below it. The next save used to replace that text too.
  for (const [what, open, close] of [
    ['a ::: block', ':::example\nUn esempio nuovo.', '\n:::'],
    ['a formula', '$$\nx = 1', '\n$$'],
    ['a code block', '```\nx = 1', '\n```'],
  ]) {
    test(`${what} saved on a pause before it is closed does not take the text below it away`, async ({ page, request }) => {
      const book = await makeBook(request, 'Primo paragrafo.\n\nSecondo paragrafo.\n\n$$\ny = 2\n$$\n\nUltimo paragrafo.');
      const saved = async () => (await (await request.get(`/api/projects/${book}/sections/s1`)).json()).current.markdown as string;
      await page.goto(`/books/${book}/manuscript/s1`);
      await page.locator('.ms-block').first().focus();
      await page.keyboard.press('Enter');
      const field = page.locator('.ms-edit .cm-content');
      await field.fill(`Primo paragrafo.\n\n${open}`);
      await expect.poll(saved, { timeout: 10_000 }).toContain(open);
      await field.fill(`Primo paragrafo.\n\n${open}${close}`);
      await page.getByRole('button', { name: 'Save block' }).click();
      await expect(field).toHaveCount(0);
      expect(await saved()).toBe(`Primo paragrafo.\n\n${open}${close}\n\nSecondo paragrafo.\n\n$$\ny = 2\n$$\n\nUltimo paragrafo.`);
    });
  }

  test('Delete block removes only the open block, not the text it took in when it was saved on a pause', async ({ page, request }) => {
    const book = await makeBook(request, 'Primo paragrafo.\n\nSecondo paragrafo.');
    const saved = async () => (await (await request.get(`/api/projects/${book}/sections/s1`)).json()).current.markdown as string;
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').first().focus();
    await page.keyboard.press('Enter');
    await page.locator('.ms-edit .cm-content').fill(':::example\nUn esempio.');
    await expect.poll(saved, { timeout: 10_000 }).toContain(':::example');
    await page.getByRole('button', { name: 'Delete block' }).click();
    await page.getByRole('button', { name: 'Remove block' }).click();
    await expect.poll(saved).toBe('Secondo paragrafo.');
  });

  test('Keep my version, after the section changed elsewhere, keeps the text an open block took in', async ({ page, request }) => {
    const book = await makeBook(request, 'Primo paragrafo.\n\nSecondo paragrafo.');
    const section = async () => (await (await request.get(`/api/projects/${book}/sections/s1`)).json()).current as { id: string; markdown: string };
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').first().focus();
    await page.keyboard.press('Enter');
    const field = page.locator('.ms-edit .cm-content');
    await field.fill(':::example\nUn esempio.');
    await expect.poll(async () => (await section()).markdown, { timeout: 10_000 }).toContain(':::example');
    await field.fill(':::example\nUn esempio.\n:::');
    const head = await section();
    const other = await request.put(`/api/projects/${book}/sections/s1`, { headers: H, data: { markdown: `${head.markdown}\n\nScritto altrove.`, baseRevId: head.id } });
    expect(other.ok(), await other.text()).toBeTruthy();
    await page.getByRole('button', { name: 'Keep my version' }).click();
    await expect.poll(async () => (await section()).markdown).toBe(':::example\nUn esempio.\n:::\n\nSecondo paragrafo.\n\nScritto altrove.');
  });

  test('text typed while Keep my version is saving does not undo what changed elsewhere, above or below', async ({ page, request }) => {
    const book = await makeBook(request, 'Primo paragrafo.\n\nSecondo paragrafo.');
    const section = async () => (await (await request.get(`/api/projects/${book}/sections/s1`)).json()).current as { id: string; markdown: string };
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').first().focus();
    await page.keyboard.press('Enter');
    const field = page.locator('.ms-edit .cm-content');
    await field.fill('Primo paragrafo, mio.');
    const other = await request.put(`/api/projects/${book}/sections/s1`, { headers: H, data: { markdown: 'Aggiunto sopra.\n\nPrimo paragrafo.\n\nSecondo paragrafo, rivisto.', baseRevId: (await section()).id } });
    expect(other.ok(), await other.text()).toBeTruthy();
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    await page.route(`**/api/projects/${book}/sections/s1`, async (route) => { if (route.request().method() === 'PUT') await held; await route.fallback(); });
    await page.getByRole('button', { name: 'Keep my version' }).click();
    await field.fill('Primo paragrafo, mio e più lungo.');
    release();
    await expect.poll(async () => (await section()).markdown, { timeout: 12_000 }).toBe('Aggiunto sopra.\n\nPrimo paragrafo, mio e più lungo.\n\nSecondo paragrafo, rivisto.');
  });

  test('Keep my version drops nothing when the block was changed elsewhere and another was added above it', async ({ page, request }) => {
    const book = await makeBook(request, 'Primo paragrafo.\n\n$$\ny = 2\n$$\n\nSecondo paragrafo.\n\nUltimo paragrafo.');
    const section = async () => (await (await request.get(`/api/projects/${book}/sections/s1`)).json()).current as { id: string; markdown: string };
    const elsewhere = async (markdown: string) => { const r = await request.put(`/api/projects/${book}/sections/s1`, { headers: H, data: { markdown, baseRevId: (await section()).id } }); expect(r.ok(), await r.text()).toBeTruthy(); };
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').nth(2).focus();
    await page.keyboard.press('Enter');
    await page.locator('.ms-edit .cm-content').fill('Secondo paragrafo, mio.');
    await elsewhere('Primo paragrafo.\n\n$$\ny = 2\n$$\n\nAggiunto.\n\nSecondo paragrafo, altrui.\n\nUltimo paragrafo.');
    await page.getByRole('button', { name: 'Keep my version' }).click();
    await expect.poll(async () => (await section()).markdown).toContain('Secondo paragrafo, mio.');
    for (const kept of ['Primo paragrafo.', 'y = 2', 'Aggiunto.', 'Secondo paragrafo, altrui.', 'Ultimo paragrafo.']) expect((await section()).markdown).toContain(kept);
  });

  test('Keep my version does not take a new paragraph for the block when the ones around it were moved', async ({ page, request }) => {
    const book = await makeBook(request, 'Alfa.\n\nBeta.\n\nGamma.\n\nDelta.');
    const section = async () => (await (await request.get(`/api/projects/${book}/sections/s1`)).json()).current as { id: string; markdown: string };
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').nth(2).focus();
    await page.keyboard.press('Enter');
    await page.locator('.ms-edit .cm-content').fill('Gamma, mio.');
    const other = await request.put(`/api/projects/${book}/sections/s1`, { headers: H, data: { markdown: 'Alfa.\n\nZeta.\n\nGamma, altrui.\n\nBeta.\n\nNuovo.\n\nDelta.', baseRevId: (await section()).id } });
    expect(other.ok(), await other.text()).toBeTruthy();
    await page.getByRole('button', { name: 'Keep my version' }).click();
    await expect.poll(async () => (await section()).markdown).toBe('Alfa.\n\nZeta.\n\nGamma, altrui.\n\nBeta.\n\nGamma, mio.\n\nNuovo.\n\nDelta.');
  });

  test('Keep my version replaces the block when it is the only thing that changed elsewhere', async ({ page, request }) => {
    const book = await makeBook(request, 'Alfa.\n\nBeta.\n\nGamma.');
    const section = async () => (await (await request.get(`/api/projects/${book}/sections/s1`)).json()).current as { id: string; markdown: string };
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').nth(1).focus();
    await page.keyboard.press('Enter');
    await page.locator('.ms-edit .cm-content').fill('Beta, mio.');
    const other = await request.put(`/api/projects/${book}/sections/s1`, { headers: H, data: { markdown: 'Alfa.\n\nBeta, altrui.\n\nGamma.', baseRevId: (await section()).id } });
    expect(other.ok(), await other.text()).toBeTruthy();
    await expect(page.getByText('so keeping your version replaces it.')).toBeVisible();
    await page.getByRole('button', { name: 'Keep my version' }).click();
    await expect.poll(async () => (await section()).markdown).toBe('Alfa.\n\nBeta, mio.\n\nGamma.');
  });

  test('Report a problem moves away when the evidence column opens beside it', async ({ page, request }) => {
    const book = await makeBook(request, 'Un paragrafo abbastanza lungo da occupare tutta la larghezza della colonna, così che il pulsante stia accanto al testo.');
    await page.goto(`/books/${book}/manuscript/s1`);
    const block = page.locator('.ms-block').first();
    await block.focus();
    await block.locator('p').evaluate((el) => { const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!; const r = document.createRange(); r.setStart(text, 0); r.setEnd(text, 12); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); });
    const button = page.getByRole('button', { name: 'Report a problem' });
    await expect(button).toBeVisible();
    await page.keyboard.press('Space');
    const evidence = page.locator('.ms-ev');
    await expect(evidence).toBeVisible();
    await expect.poll(async () => { const b = (await button.boundingBox())!; return b.x + b.width <= (await evidence.boundingBox())!.x; }).toBe(true);
    // Too narrow for the margin: at the bottom of the window, still beside the evidence.
    await page.setViewportSize({ width: 800, height: 900 });
    await expect(page.locator('.ms-report.is-docked')).toBeVisible();
    await expect.poll(async () => { const b = (await button.boundingBox())!; return b.x >= 0 && b.x + b.width <= (await evidence.boundingBox())!.x; }).toBe(true);
  });

  test('Report a problem at the bottom of a narrow window moves when the evidence opens over the page', async ({ page, request }) => {
    await page.setViewportSize({ width: 800, height: 900 });
    const book = await makeBook(request, 'Un paragrafo abbastanza lungo da occupare tutta la larghezza della colonna.');
    await page.goto(`/books/${book}/manuscript/s1`);
    const block = page.locator('.ms-block').first();
    await block.focus();
    await block.locator('p').evaluate((el) => { const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!; const r = document.createRange(); r.setStart(text, 0); r.setEnd(text, 12); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); });
    await expect(page.locator('.ms-report.is-docked')).toBeVisible();
    await page.keyboard.press('Space');
    const evidence = page.locator('.ms-ev');
    await expect(evidence).toBeVisible();
    await expect.poll(async () => { const b = (await page.getByRole('button', { name: 'Report a problem' }).boundingBox())!; return b.x + b.width <= (await evidence.boundingBox())!.x; }).toBe(true);
  });

  test('an unknown section offers the first one and no action on a section that is not there', async ({ page, request }) => {
    const book = await makeBook(request, 'Il limite di una funzione.');
    await page.goto(`/books/${book}/manuscript/nope`);
    await expect(page.getByText('This section is not in the outline.')).toBeVisible();
    await expect(page).toHaveTitle('Section not found · Smart Builder');
    for (const name of ['History', 'Regenerate section', 'Add figures with AI']) await expect(page.getByRole('button', { name })).toBeDisabled();
    await page.getByRole('link', { name: 'Open the first section' }).click();
    await expect(page.locator('.ms-block').first()).toContainText('Il limite di una funzione.');
  });
});

test('the row that opens a proof stays on one line on a phone', async ({ page, request }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const book = await makeBook(request, ':::theorem\nOgni successione convergente è limitata.\n:::\n\n:::proof{title="richiesta all\'esame"}\nSi prende l\'intorno di raggio uno.\n:::');
  await page.goto(`/books/${book}/preview/c1`);
  const row = page.locator('.sb-box summary').first();
  await expect(row).toContainText('richiesta all\'esame');
  const lines = await row.evaluate((el) => { const s = getComputedStyle(el.querySelector('.sb-box-fold-qual')!); return el.querySelector('.sb-box-fold-qual')!.getBoundingClientRect().height / parseFloat(s.lineHeight); });
  expect(Math.round(lines)).toBe(1);
});

test('a book list with only archived books does not say there are none', async ({ page }) => {
  await mockApi(page);
  await page.route(/\/api\/projects$/, (route) => answer(route, [{ ...mockData().projects[0], archivedAt: ago(900), activeRun: null }]));
  await page.goto('/');
  await expect(page.getByText('All your books are archived.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show 1 archived book' })).toBeVisible();
});

test('the Run page has its own title', async ({ page }) => {
  await mockApi(page);
  await page.goto('/books/p1/sources');
  await expect(page).toHaveTitle('Sources · Smart Builder');
  await page.goto('/books/p1/run');
  await expect(page).toHaveTitle('Run · Smart Builder');
});

test('a review that waits for a missing model says why and does not say Reviewing', async ({ page }) => {
  await mockApi(page);
  const run = { id: 'r7', projectId: 'p1', kind: 'review', status: 'waiting', createdAt: ago(4), finishedAt: null, counts: { waiting: 1 }, waiting: { taskId: 't', reason: 'Codex is not signed in.', action: 'Run codex login in a terminal, then press Continue.', kind: 'author', retryAt: null }, warnings: [] };
  await page.route(/\/api\/projects\/p1$/, (route) => answer(route, { ...mockData().projects[0], activeRun: run }));
  await page.goto('/books/p1/review');
  const banner = page.getByRole('status').filter({ hasText: 'The review is waiting for you.' });
  await expect(banner).toContainText('Codex is not signed in. Run codex login in a terminal, then press Continue.');
  await expect(page.getByText('Reviewing…')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Run review' }).first()).toBeDisabled();
  await banner.getByRole('link', { name: 'Open run' }).click();
  await expect(page).toHaveURL(/\/books\/p1\/run$/);
});

test('an empty file in an upload does not keep the others out', async ({ page, request }) => {
  const book = await makeBook(request, 'Il limite di una funzione.');
  await page.goto(`/books/${book}/sources`);
  await page.getByTestId('source-file-input').setInputFiles([
    { name: 'vuoto.md', mimeType: 'text/markdown', buffer: Buffer.from('') },
    { name: 'appunti.md', mimeType: 'text/markdown', buffer: Buffer.from('# Limiti\n\nAppunti del corso.') },
  ]);
  await expect(page.locator('.ui-toast--danger')).toContainText('1 file was not added. "vuoto.md" is empty. 1 file was added.');
  await expect(page.locator('.so-file').filter({ hasText: 'appunti.md' })).toBeVisible();
});

test.describe('Sources', () => {
  const deck = (over: Record<string, unknown> = {}) => ({
    id: 'rsDeck', projectId: 'p1', kind: 'pdf', role: 'theory', filename: 'lezione-3.pdf', url: null, sha256: 'a'.repeat(64), size: 2_000_000, included: true, inBook: true, status: 'ready', error: null, pageCount: 3, slides: true,
    pagesNeedingVision: 0, pagesTranscribed: 0, splitSessions: null, splitQuestions: null, splitWarning: null, linkedFrom: null, fromLink: false, createdAt: ago(90), ...over,
  });
  const link = (id: string, over: Record<string, unknown> = {}) => ({
    id, projectId: 'p1', resourceId: 'rsDeck', page: 0, pageLabel: '1', origin: 'annotation', address: `https://example.org/${id}`, printed: '', anchor: `page ${id}`, ticked: true, guess: '', state: 'found', reason: null, httpStatus: null,
    repaired: false, archive: null, offer: null, childId: null, readFrom: null, needsLogin: false, public: false, publicUrl: null, updatedAt: ago(1), ...over,
  });
  async function open(page: Page, files: unknown[], links: unknown[], readings: unknown[] = []) {
    await mockApi(page);
    await page.route(/\/api\/projects\/p1\/resources$/, (route) => answer(route, files));
    await page.route(/\/api\/resources\/rsDeck\/pages$/, (route) => answer(route, [0, 1, 2].map((i) => ({ id: `sp${i}`, idx: i, label: String(i + 1), quality: readings[i] ? 'empty' : 'good', transcribed: false, reading: readings[i] ?? null }))));
    await page.route(/\/api\/projects\/p1\/links$/, (route) => answer(route, links));
    await page.goto('/books/p1/sources');
  }

  test('with every slide read, only the links are called unread', async ({ page }) => {
    await open(page, [deck()], [link('uno'), link('due'), link('letto', { state: 'dead', httpStatus: 404, reason: 'The page no longer exists (error 404).' })]);
    await expect(page.getByText('All 3 slides read.')).toBeVisible();
    const end = page.getByRole('region', { name: 'What happens next' });
    await expect(end).toContainText('2 links are still unread.');
    await expect(end).toContainText('Map topics comes next, once every ticked link is read or unticked.');
  });

  test('a slide of a file left out of the book cannot be sent again, and the row says why', async ({ page }) => {
    await open(page, [deck({ included: false, inBook: false })], [], [null, { state: 'failed', error: 'The model did not answer.', retryAt: null }]);
    await expect(page.getByRole('button', { name: 'Read it again' })).toBeDisabled();
    await expect(page.getByText('The file is left out of the book, so nothing is sent.')).toBeVisible();
  });

  test('a page that no longer exists can be tried again, and a mail address can only be left out', async ({ page }) => {
    await open(page, [deck()], [
      link('morto', { state: 'dead', httpStatus: 404, reason: 'The page no longer exists (error 404), and the Internet Archive has no copy of it.' }),
      link('posta', { state: 'failed', address: 'mailto:docente@example.org', reason: 'This is a mail address, not a page to read.' }),
    ]);
    const dead = page.locator('.so-link').filter({ hasText: 'example.org/morto' });
    await expect(dead.getByRole('button', { name: 'Read this link again' })).toBeVisible();
    const mail = page.locator('.so-link').filter({ hasText: 'mailto:' });
    await expect(mail.getByRole('button')).toHaveText(['Leave it out']);
  });

  test('a link ticked and unticked many times quickly ends as the last click left it, on the screen and in the book', async ({ page }) => {
    let stored = false;
    const sent: boolean[] = [];
    await open(page, [deck()], []);
    await page.route(/\/api\/projects\/p1\/links$/, (route) => answer(route, [link('uno', { ticked: stored })]));
    await page.route(/\/api\/links\/uno$/, async (route) => {
      const { ticked } = route.request().postDataJSON() as { ticked: boolean };
      sent.push(ticked);
      await new Promise((r) => setTimeout(r, 80));
      stored = ticked;
      await answer(route, link('uno', { ticked }));
    });
    await page.reload();
    const box = page.locator('.so-link').getByRole('checkbox');
    await expect(box).not.toBeChecked();
    await box.evaluate(async (el: HTMLInputElement) => { for (let i = 0; i < 7; i++) { el.click(); await new Promise((r) => setTimeout(r, 20)); } });
    await expect(box).toBeChecked();
    await expect.poll(() => sent.length).toBe(7);
    await expect.poll(() => stored).toBe(true);
    await page.reload();
    await expect(box).toBeChecked();
  });

  test('a tick that could not be saved goes back to what it was', async ({ page }) => {
    let down = false;
    await open(page, [deck()], [link('uno')]);
    await page.route(/\/api\/projects\/p1\/links$/, (route) => (down ? route.abort() : route.fallback()));
    await page.route(/\/api\/links\/uno$/, (route) => route.abort());
    const box = page.locator('.so-link').getByRole('checkbox');
    await expect(box).toBeChecked();
    down = true;
    await box.click();
    await expect(page.locator('.ui-toast--danger')).toBeVisible();
    await expect(box).toBeChecked();
  });

  test('a mail address found on a slide cannot be ticked for reading', async ({ page }) => {
    await open(page, [deck()], [link('uno'), link('posta', { ticked: false, address: 'mailto:docente@example.org', guess: 'The builder\'s guess: a mail address, not a page to read.' })]);
    await expect(page.locator('.so-link').filter({ hasText: 'mailto:' }).getByRole('checkbox')).toBeDisabled();
    await expect(page.locator('.so-link').filter({ hasText: 'example.org/uno' }).getByRole('checkbox')).toBeEnabled();
  });
});
