// Step 6, Export, on the in-browser API mock: what waits, what changed since the last export, and the exported file.
import { expect, test, type Page, type Route } from '@playwright/test';
import type { ExportOverview } from '@smartbuilder/domain';
import { mockApi, mockData } from './mocks';

const answer = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const at = new Date(Date.now() - 3 * 86_400_000).toISOString();

const overview: ExportOverview = {
  chapters: 2, sections: 9, exercises: 20, examQuestions: 2, findings: { fixed: 4, dismissed: 1, accepted: 1, unanswered: 0 }, outlineApproved: true,
  exports: 2, latest: { id: 'e2', createdAt: at, filename: 'analisi-1-20261204-1200.ptsb', size: 770_000, approved: true }, lastFinal: { id: 'e2', createdAt: at },
  changed: [{ id: 's1', kind: 'section', number: '1.1', title: 'Definizione di limite', by: 'ai', at: new Date().toISOString(), model: 'claude-sonnet-5', reason: 'report', passages: 1, added: false, removed: false, moved: false, excerpt: '' }],
};

/** The later route wins, so a test adds its own with `more`, after the general mock. */
const open = async (page: Page, o: () => ExportOverview, project: object = {}, more: () => Promise<unknown> = async () => {}) => {
  await mockApi(page);
  await more();
  await page.route(/\/api\/projects\/p1\/export-overview$/, (route) => answer(route, o()));
  await page.route(/\/api\/projects\/p1$/, (route) => answer(route, { ...mockData().projects[0], activeRun: null, ...project }));
  await page.route(/\/api\/projects\/p1\/validate$/, (route) => answer(route, { ok: true, errors: [], warnings: [], lint: [] }));
  await page.goto('/books/p1/export');
};

test('while findings wait, it counts them by kind and leads to Review', async ({ page }) => {
  const points = {
    gate: null, toAnswer: 3, beingFixed: 0, rewrites: 0, sources: 0, sectionsWithoutSource: 0, garbledQuestions: 0, textChanged: null, lastExport: null, changedSinceExport: 0,
    groups: [{ key: 'decimal-comma', label: 'A list written like a decimal number', count: 2, severity: 'major' }, { key: 'figure', label: 'Text and figure disagree', count: 1, severity: 'minor' }],
  };
  await open(page, () => ({ ...overview, findings: { ...overview.findings, unanswered: 3 }, changed: [] }), { points });
  await expect(page.getByRole('heading', { name: 'The final export waits for 3 findings' })).toBeVisible();
  await expect(page.getByRole('link', { name: /2 A list written like a decimal number \(major\)/ })).toHaveAttribute('href', '/books/p1/review?kind=decimal-comma');
  await expect(page.getByText('4 fixed, 1 dismissed, 1 accepted as they are, 3 without an answer')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Next action' }).getByRole('button', { name: 'Export a draft' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export the book' })).toHaveCount(0);
});

test('before the export it lists what changed, opens one change, and ends with the file and Back to the books', async ({ page }) => {
  let now = overview;
  await open(page, () => now, {}, async () => {
    await page.route(/\/api\/projects\/p1\/export-overview\/s1$/, (route) => answer(route, { parts: [{ field: null, before: 'Il limite si scrive cosi.', after: 'Il limite si scrive come segue.' }] }));
    await page.route(/\/api\/projects\/p1\/exports$/, (route) => {
      if (route.request().method() !== 'POST') return answer(route, []);
      expect(route.request().postDataJSON()).toEqual({ approved: true });
      const row = { id: 'e3', createdAt: new Date().toISOString(), approved: true, sha256: 'a'.repeat(64), size: 771_000, filename: 'analisi-1-20261207-1410.ptsb', report: { ok: true, errors: [], warnings: [], lint: [] } };
      now = { ...overview, exports: 3, latest: row, lastFinal: row, changed: [] };
      return answer(route, row);
    });
  });

  const line = page.getByRole('button', { name: /Definizione di limite/ });
  await expect(line).toContainText('1 passage, fixed by AI today for your report');
  await line.click();
  await expect(page.getByText(/claude-sonnet-5, fix for your report/)).toBeVisible();
  await expect(page.locator('.df-add')).toHaveText('come segue.');
  await page.getByRole('button', { name: 'Before and after' }).click();
  await expect(page.getByRole('heading', { name: 'Before', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Export the book' }).click();
  await expect(page.getByRole('heading', { name: /^Exported today at/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download the book file' })).toHaveAttribute('href', /\/api\/exports\/e3\/download$/);
  await expect(page.getByRole('button', { name: /^Earlier exports/ })).toContainText('2');
  await expect(page.getByRole('link', { name: 'Back to the books' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Changed since the last export' })).toHaveCount(0);
});

test('until the package check has passed it does not call the book ready or exported, and a draft stays possible', async ({ page }) => {
  let done = () => {};
  const held = new Promise<void>((r) => { done = r; });
  let calls = 0;
  await mockApi(page);
  await page.route(/\/api\/projects\/p1\/export-overview$/, (route) => answer(route, { ...overview, changed: [] }));
  await page.route(/\/api\/projects\/p1$/, (route) => answer(route, { ...mockData().projects[0], activeRun: null }));
  await page.route(/\/api\/projects\/p1\/validate$/, async (route) => {
    calls++;
    if (calls === 1) { await held; return answer(route, { error: { code: 'internal', message: 'The check stopped.' } }, 500); }
    return answer(route, { ok: true, errors: [], warnings: [], lint: [] });
  });
  await page.goto('/books/p1/export');
  const next = page.getByRole('region', { name: 'Next action' });
  const notReady = async () => {
    await expect(next.getByRole('button', { name: 'Export a draft' })).toBeVisible();
    await expect(page.getByText(/The book is (ready|exported)/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Export the book/ })).toHaveCount(0);
  };
  await expect(next).toContainText('The package check is running.');
  await expect(page.getByRole('link', { name: 'Download the book file' })).toBeVisible();
  await notReady();

  done();
  await expect(next).toContainText('The package check did not run. The check stopped.');
  await expect(page.getByRole('button', { name: /^Package check/ })).toContainText('The check did not run');
  await notReady();

  await next.getByRole('button', { name: 'Check the package again' }).click();
  await expect(next).toContainText('The book is exported.');
  await expect(page.getByRole('button', { name: 'Export the book again' })).toBeVisible();
});

test('it lists what left the book and what moved, and opens a line with no text to compare', async ({ page }) => {
  const item = { kind: 'question' as const, number: '', by: null, at: null, model: null, reason: null, passages: 0, added: false, removed: false, moved: false };
  await open(page, () => ({ ...overview, changed: [
    { ...item, id: 'q1', title: 'Exercise · Limiti', excerpt: 'Calcola.', moved: true }, { ...item, id: 'q2', title: 'Exercise · Limiti', excerpt: 'Dimostra.', removed: true },
  ] }), {}, () => page.route(/\/api\/projects\/p1\/export-overview\/q[12]$/, (route) => answer(route, { parts: [] })));
  await expect(page.getByRole('button', { name: /Calcola/ })).toContainText('Moved from another chapter');
  const gone = page.getByRole('button', { name: /Dimostra/ });
  await expect(gone).toContainText('No longer in the book');
  await gone.click();
  await expect(page.getByText('The question was deleted, so its text is not kept.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Before and after' })).toHaveCount(0);
});

test('fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, () => overview);
  await expect(page.getByRole('button', { name: 'Export the book' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('the checksum says "copied" only when the clipboard took it', async ({ page }) => {
  await page.addInitScript(() => {
    let calls = 0;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => (calls++ ? Promise.resolve() : Promise.reject(new Error('denied'))) } });
  });
  const row = { id: 'e2', createdAt: at, approved: true, sha256: 'a'.repeat(64), size: 770_000, filename: 'analisi-1-20261204-1200.ptsb', report: { ok: true, errors: [], warnings: [], lint: [] } };
  await open(page, () => ({ ...overview, changed: [] }), {}, () => page.route(/\/api\/projects\/p1\/exports$/, (route) => answer(route, [row])));
  await page.getByRole('button', { name: /^Format, checksum and report/ }).click();
  const sum = page.getByRole('button', { name: /^sha256/ });
  await sum.click();
  await expect(sum).toContainText('not copied');
  await sum.click();
  await expect(sum).toHaveText(/[^t] copied$/);
});
