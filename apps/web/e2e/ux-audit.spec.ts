// Bugs found by the UX audit of December 2026. Every test runs on the in-browser API mock and overrides only the routes it needs.
import { expect, test, type Route } from '@playwright/test';
import { mockApi, mockData } from './mocks';

const answer = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

test.describe('Questions on a phone with a long list', () => {
  test('828 questions come 25 at a time, and a tapped one is a screen of its own', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const questions = Array.from({ length: 828 }, (_, i) => ({
      id: `q${i}`, projectId: 'p1', kind: 'exam', origin: 'authentic', resourceId: 'rs2', pageFrom: 1, pageTo: 1, examGroup: `Esame del ${(i % 28) + 1} gennaio 2023`, examDate: null, number: String(i + 1),
      statement: i % 3 ? `Si consideri la funzione $f(x)=\\sqrt{x^2+${i}x}-|x|$. Determinare il dominio, studiare il segno e calcolare i limiti agli estremi del dominio.` : 'Enunciare e dimostrare il teorema di Fermat sui punti di massimo e minimo interni.',
      hint: '', solution: '', difficulty: 'medio', topicIds: ['t2'], chapterId: null, status: 'draft', checks: [], rev: 1, createdAt: ago(900), updatedAt: ago(900),
    }));
    await mockApi(page, { questions });
    const all: string[] = [];
    page.on('request', (r) => { if (/\/questions$/.test(new URL(r.url()).pathname)) all.push(r.url()); });
    await page.goto('/books/p1/practice?tab=exam&need=no-solution');
    await expect(page.locator('.pr-row')).toHaveCount(25);
    await expect(page.getByText('1 to 25 of 828 questions')).toBeVisible();
    await page.locator('.pr-row').nth(3).click();
    const heading = page.locator('.pr-panel h2');
    await expect(heading).toBeFocused();
    await expect(page.locator('.pr-row')).toHaveCount(0);
    expect(all, 'the screen never downloads every question').toEqual([]);
    // Checked once, as soon as the question has focus: a smooth scroll was still on its way then, and a touch stops it halfway.
    expect(await heading.evaluate((h) => { const r = h.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })).toBe(true);
  });
});

test.describe('Sources: adding what the book already has', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });
  const existing = () => ({ id: 'rs1', projectId: 'p1', kind: 'pdf', role: 'theory', filename: 'Dispense_Analisi_1_Capitoli_1-6.pdf', url: null, sha256: 'a'.repeat(64), size: 4_820_000, included: true, status: 'ready', error: null, pageCount: 142, pagesNeedingVision: 0, pagesTranscribed: 0, splitSessions: null, splitQuestions: null, splitWarning: null, createdAt: ago(9000) });

  test('a file uploaded again says it is already in the book', async ({ page }) => {
    await page.route(/\/api\/projects\/p1\/resources$/, (route) => (route.request().method() === 'POST' ? answer(route, [{ ...existing(), duplicate: true }]) : route.fallback()));
    await page.goto('/books/p1/sources');
    await page.getByTestId('source-file-input').setInputFiles({ name: 'copia.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    await expect(page.getByText('Already in the book: Dispense_Analisi_1_Capitoli_1-6.pdf')).toBeVisible();
    await expect(page.getByText('Source added')).toHaveCount(0);
  });

  test('an upload with a new file and a duplicate names both', async ({ page }) => {
    await page.route(/\/api\/projects\/p1\/resources$/, (route) => (route.request().method() === 'POST' ? answer(route, [{ ...existing(), duplicate: true }, { ...existing(), id: 'rs9', filename: 'nuovo.pdf', status: 'queued', duplicate: false }]) : route.fallback()));
    await page.goto('/books/p1/sources');
    await page.getByTestId('source-file-input').setInputFiles([{ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 a') }, { name: 'nuovo.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 b') }]);
    await expect(page.getByText('Source added. Already in the book: Dispense_Analisi_1_Capitoli_1-6.pdf')).toBeVisible();
  });

  test('a link whose page is already stored says so', async ({ page }) => {
    await page.route(/\/api\/projects\/p1\/resources\/url$/, (route) => answer(route, { ...existing(), kind: 'url', filename: 'Appunti di Analisi', url: 'https://example.com/appunti', duplicate: true }));
    await page.goto('/books/p1/sources');
    await page.getByRole('button', { name: 'Add a link by hand' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add link' });
    await dialog.getByLabel('Address').fill('https://example.com/appunti');
    await dialog.getByRole('button', { name: 'Add link' }).click();
    await expect(page.getByText('Already in the book: Appunti di Analisi')).toBeVisible();
  });
});

test.describe('Sources: the Add link dialog', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test('focus starts in Address, so an address typed at once is kept', async ({ page }) => {
    await page.goto('/books/p1/sources');
    await page.getByRole('button', { name: 'Add a link by hand' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add link' });
    await expect(dialog.getByLabel('Address')).toBeFocused();
    await page.keyboard.type('example.com');
    await expect(dialog.getByLabel('Address')).toHaveValue('example.com');
  });

  test('an address without https:// gets it added, and one that is still not an address gets a message', async ({ page }) => {
    const sent: string[] = [];
    await page.route(/\/api\/projects\/p1\/resources\/url$/, (route) => {
      sent.push((route.request().postDataJSON() as { url: string }).url);
      return answer(route, { id: 'rs9', projectId: 'p1', kind: 'url', role: 'theory', filename: 'example.com', url: sent.at(-1), sha256: 'd'.repeat(64), size: 1000, included: true, status: 'queued', error: null, pageCount: 0, pagesNeedingVision: 0, pagesTranscribed: 0, splitSessions: null, splitQuestions: null, splitWarning: null, createdAt: ago(0), duplicate: false });
    });
    await page.goto('/books/p1/sources');
    await page.getByRole('button', { name: 'Add a link by hand' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add link' });
    const address = dialog.getByLabel('Address');
    const add = dialog.getByRole('button', { name: 'Add link' });

    await address.fill('not an address');
    await add.click();
    await expect(dialog.getByRole('alert')).toContainText('Enter a web address');
    expect(sent).toEqual([]);

    await address.fill('mailto:mario@example.com');
    await add.click();
    await expect(dialog.getByRole('alert')).toContainText('Enter a web address');
    expect(sent).toEqual([]);

    await address.fill('example.com:8080/appunti');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await add.click();
    await expect(page.getByText('Link added')).toBeVisible();
    expect(sent).toEqual(['https://example.com:8080/appunti']);
  });
});

test.describe('Outline: unsaved edits', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test('leaving for another tab asks first, Keep editing keeps the edit and Leave without saving goes', async ({ page }) => {
    await page.goto('/books/p1/outline');
    const title = page.getByLabel('Title of section 1.1');
    await title.fill('Definizione di limite, rivista');
    await expect(page.getByText('You have unsaved changes.')).toBeVisible();

    await page.locator('.sh-step', { hasText: 'Sources' }).click();
    const dialog = page.getByRole('dialog', { name: 'Leave without saving?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page).toHaveURL(/\/outline$/);
    await expect(title).toHaveValue('Definizione di limite, rivista');

    await page.locator('.sh-step', { hasText: 'Sources' }).click();
    await dialog.getByRole('button', { name: 'Leave without saving' }).click();
    await expect(page).toHaveURL(/\/sources$/);
  });

  test('closing or reloading the page with unsaved edits asks the browser to confirm, and without edits it does not', async ({ page }) => {
    await page.goto('/books/p1/outline');
    const title = page.getByLabel('Title of section 1.1');
    await expect(title).toBeVisible();
    const asked = () => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    expect(await asked()).toBe(false);
    await title.fill('Definizione di limite, rivista');
    expect(await asked()).toBe(true);
  });
});

test.describe('Outline: while the outline is generated', () => {
  test('the empty page says the outline is being planned and does not offer Generate outline', async ({ page }) => {
    await mockApi(page);
    const book = { ...structuredClone(mockData().projects[0]), outlineRevId: null, stage: 'outline', activeRun: { id: 'r5', projectId: 'p1', kind: 'plan', status: 'running', createdAt: ago(1), finishedAt: null, counts: { running: 1 }, waiting: null, warnings: [] } };
    await page.route(/\/api\/projects\/p1$/, (route) => answer(route, book));
    await page.route(/\/api\/projects\/p1\/outline$/, (route) => answer(route, { current: null, history: [] }));
    await page.goto('/books/p1/outline');
    const editor = page.getByRole('region', { name: 'Common index' });
    await expect(editor.getByText('The outline is being planned')).toBeVisible();
    await expect(editor.getByRole('button', { name: 'Generate outline' })).toHaveCount(0);
  });
});

test.describe('Outline: before the topics are mapped', () => {
  test('the page names the missing step and links to it, instead of starting a run that fails', async ({ page }) => {
    await mockApi(page);
    await page.route(/\/api\/projects\/p1\/outline$/, (route) => answer(route, { current: null, history: [] }));
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    await page.route(/\/api\/projects\/p1\/topics$/, async (route) => { await held; return answer(route, []); });
    await page.goto('/books/p1/outline');
    const editor = page.getByRole('region', { name: 'Common index' });
    await expect(editor.getByRole('button', { name: 'Generate outline' })).toBeDisabled(); // not known yet
    release();
    await expect(editor.getByText('they are not mapped yet')).toBeVisible();
    await expect(editor.getByRole('button', { name: 'Generate outline' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Generate outline' })).toBeDisabled();
    await editor.getByRole('link', { name: 'Go to Sources' }).click();
    await expect(page).toHaveURL(/\/books\/p1\/sources$/);
  });

  test('topics that do not load are not called unmapped, and the outline can still be generated', async ({ page }) => {
    await mockApi(page);
    await page.route(/\/api\/projects\/p1\/outline$/, (route) => answer(route, { current: null, history: [] }));
    await page.route(/\/api\/projects\/p1\/topics$/, (route) => answer(route, { error: { code: 'boom', message: 'The disk is full.' } }, 500));
    await page.goto('/books/p1/outline');
    await expect(page.getByRole('alert').filter({ hasText: 'The topics could not be loaded. The disk is full.' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Topics are found when sources are mapped')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Common index' }).getByRole('button', { name: 'Generate outline' })).toBeEnabled();
  });
});

test.describe('Pages for a book or chapter that does not exist', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test('an unknown book says so in words about books, links to the books list and does not leave the switcher loading', async ({ page }) => {
    const missing = { error: { code: 'not_found', message: 'This book was not found. It may have been deleted.', action: 'Reload the page.' } };
    await page.route(/\/api\/projects\/nope(\/.*)?$/, (route) => answer(route, missing, 404));
    await page.goto('/books/nope/sources');
    const main = page.locator('main');
    await expect(main.getByRole('heading', { name: "This book can't be found" })).toBeVisible();
    await expect(page.getByText(/project/i)).toHaveCount(0);
    await expect(page.getByText(/Reload the page/i)).toHaveCount(0);
    // The bar offers nothing that belongs to a book.
    await expect(page).toHaveTitle('Book not found · Smart Builder');
    await expect(page.getByRole('navigation', { name: 'Steps of the book' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Switch book/ })).toHaveCount(0);
    await main.getByRole('link', { name: 'See archived books' }).click();
    await expect(page).toHaveURL(/\/\?archived=1$/);
    await page.goBack();
    await main.getByRole('link', { name: 'Back to the books' }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('an unknown chapter in Preview does not suggest reloading and offers no next chapter', async ({ page }) => {
    await page.route(/\/api\/projects\/p1\/chapters\/nope\/preview$/, (route) => answer(route, { error: { code: 'not_found', message: 'This chapter is not in the outline.', action: 'Reload the page.' } }, 404));
    await page.goto('/books/p1/preview/nope');
    await expect(page.getByText('This chapter is not in the outline.')).toBeVisible();
    await expect(page.getByText(/Reload the page/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Cap\. \d/ })).toHaveCount(0);
    await expect(page).toHaveTitle('Chapter not found · Smart Builder');
    await page.getByRole('link', { name: 'Back to editing' }).click();
    await expect(page).toHaveURL(/\/books\/p1\/manuscript/);
  });
});
