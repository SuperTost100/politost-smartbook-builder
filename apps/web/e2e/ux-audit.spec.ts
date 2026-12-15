// Bugs found by the UX audit of December 2026. Every test runs on the in-browser API mock and overrides only the routes it needs.
import { expect, test, type Route } from '@playwright/test';
import { mockApi } from './mocks';

const answer = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

test.describe('Practice on a phone with a long list', () => {
  test('the editor of a tapped question is in view, not after the 828 questions below it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockApi(page);
    const questions = Array.from({ length: 828 }, (_, i) => ({
      id: `q${i}`, projectId: 'p1', kind: 'exam', origin: 'authentic', resourceId: 'rs2', pageFrom: 1, pageTo: 1, examGroup: `Esame del ${(i % 28) + 1} gennaio 2023`, examDate: null, number: String(i + 1),
      statement: i % 3 ? `Si consideri la funzione $f(x)=\\sqrt{x^2+${i}x}-|x|$. Determinare il dominio, studiare il segno e calcolare i limiti agli estremi del dominio.` : 'Enunciare e dimostrare il teorema di Fermat sui punti di massimo e minimo interni.',
      hint: '', solution: '', difficulty: 'medio', topicIds: ['t2'], chapterId: null, status: 'draft', checks: [], rev: 1, createdAt: ago(900), updatedAt: ago(900),
    }));
    await page.route(/\/api\/projects\/p1\/questions$/, (route) => answer(route, questions));
    await page.goto('/books/p1/practice?tab=exam');
    const item = page.locator('.pr-item').nth(3);
    await item.click();
    const heading = page.locator('.pr-editor h2');
    await expect(heading).toBeFocused();
    // Checked once, as soon as the editor has focus: a smooth scroll over the whole list was still far from it then, and on
    // a phone a touch stops such a scroll halfway down the list.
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
    await page.getByRole('button', { name: 'Add link' }).click();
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
    await page.getByRole('button', { name: 'Add link' }).click();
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
    await page.getByRole('button', { name: 'Add link' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add link' });
    const address = dialog.getByLabel('Address');
    const add = dialog.getByRole('button', { name: 'Add link' });

    await address.fill('not an address');
    await add.click();
    await expect(dialog.getByRole('alert')).toContainText('Enter a web address');
    expect(sent).toEqual([]);

    await address.fill('example.com/appunti');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await add.click();
    await expect(page.getByText('Link added')).toBeVisible();
    expect(sent).toEqual(['https://example.com/appunti']);
  });
});
