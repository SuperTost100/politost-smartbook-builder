// The path of a book: the books list, the six steps, the line of the job and a book that stopped for an approval.
import { expect, test, type Page, type Route } from '@playwright/test';
import type { BookPoints, ProjectSummary, RunSummary } from '@smartbuilder/domain';
import { mockApi, mockData } from './mocks';

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const answer = (route: Route, json: unknown, status = 200) => route.fulfill({ status, json });

const none: BookPoints = {
  gate: null, toAnswer: 0, beingFixed: 0, groups: [], rewrites: 0, sources: 0, sectionsWithoutSource: 0, garbledQuestions: 0,
  textChanged: { at: ago(20), by: 'ai' }, lastExport: null, lastFinalExport: null, changedSinceExport: 0,
};
const run = (id: string, more: Partial<RunSummary>): RunSummary => ({ id, projectId: id, kind: 'regenerate', status: 'running', createdAt: ago(40), finishedAt: null, counts: {}, waiting: null, warnings: [], ...more });
const book = (id: string, title: string, more: Partial<ProjectSummary>, points: Partial<BookPoints> = {}): ProjectSummary => ({
  ...(structuredClone(mockData().projects[0]) as unknown as ProjectSummary), id, title, stage: 'export', activeRun: null, counts: { resources: 7, sections: 26, drafted: 26, questions: 88, openIssues: 0 }, ...more, points: { ...none, ...points },
});
const exported = { lastFinalExport: '2025-12-04T10:00:00.000Z', lastExport: { id: 'e1', createdAt: '2025-12-04T10:00:00.000Z', approved: true } };

const books = () => [
  book('done', 'Chimica di base', {}, exported),
  book('fix', 'Tecnologie Digitali', { activeRun: run('rFix', { fixesIssues: true, title: 'Fixing 39 findings', progress: { unit: 'finding', total: 39, done: 27, now: 3, queued: 8, failed: 1 } }) }, {
    toAnswer: 7, beingFixed: 11, groups: ['Reported by you', 'Text and figure disagree', 'Missing hypothesis', 'Unclear', 'Repeated'].map((label, i) => ({ key: `k${i}`, label, count: i === 0 ? 3 : 1, severity: 'major' as const })),
  }),
  book('gate', 'Algebra Lineare', { stage: 'drafting', counts: { resources: 2, sections: 31, drafted: 5, questions: 0, openIssues: 0 }, activeRun: run('rGate', { kind: 'generate', status: 'waiting', title: 'Writing the book' }) }, {
    gate: { kind: 'chapter', runId: 'rGate', taskId: 't', chapterId: 'c1', chapterNumber: 1, reason: 'Chapter 1 is ready.', since: ago(15 * 60) },
  }),
  book('old', 'Vecchio libro', { archivedAt: ago(9000) }, exported),
];
async function open(page: Page, url: string) {
  await mockApi(page);
  const list = books();
  await page.route(/\/api\/projects$/, (route) => answer(route, list));
  for (const b of list) await page.route(new RegExp(`/api/projects/${b.id}$`), (route) => answer(route, b));
  await page.goto(url);
}

test('the books list puts what needs the author first, and offers nothing a job already does', async ({ page }) => {
  await open(page, '/');
  const you = page.getByRole('region', { name: 'Need you (2)' });
  await expect(you.getByRole('article')).toHaveCount(2);
  const gate = you.getByRole('article', { name: 'Algebra Lineare' });
  await expect(you.getByRole('article').first()).toContainText('Algebra Lineare');
  await expect(gate).toContainText('Waits for your approval');
  await expect(gate).toContainText('for 15 hours');
  await expect(gate.getByRole('link', { name: 'Read and approve chapter 1' })).toHaveAttribute('href', '/books/gate/manuscript/c1');
  await expect(gate.locator('.pj-side a')).toHaveCount(1);

  const fix = you.getByRole('article', { name: 'Tecnologie Digitali' });
  await expect(fix).toContainText('Fixing 39 findings: 27 of 39 fixed');
  await expect(fix.getByRole('progressbar', { name: 'Fixing 39 findings' })).toHaveAttribute('aria-valuenow', '27');
  await expect(fix.getByRole('list', { name: 'Open points' }).getByRole('listitem')).toHaveText(['3 findings: Reported by you', '1 finding: Text and figure disagree', '1 finding: Missing hypothesis', '2 more open points']);
  await expect(fix.locator('.ui-btn--accent')).toHaveText('Answer the 7 findings');
  await expect(fix.getByRole('link', { name: 'See the job' })).toHaveAttribute('href', '/books/fix/run/rFix');
  await expect(fix.getByText(/^Fix /)).toHaveCount(0);

  await expect(page.getByRole('region', { name: 'Nothing open (1)' })).toContainText('26 sections, 88 questions');
});

test('Find a book filters, and an archived book can be found, restored and deleted', async ({ page }) => {
  await open(page, '/?archived=1');
  await expect(page.getByRole('status').filter({ hasText: '3 books' })).toBeVisible();
  const old = page.getByRole('article', { name: 'Vecchio libro' });
  await old.getByRole('button', { name: 'More for Vecchio libro' }).click();
  await expect(old.getByRole('menuitem')).toHaveText(['Setup', 'Jobs', 'Download the last export', 'Restore', 'Delete']);
  await old.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByRole('dialog', { name: 'Delete this book' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('searchbox', { name: 'Find a book' }).fill('chim');
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByText('1 of 3 books')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Find a book' }).fill('vecchio');
  await expect(page.getByText('No book has “vecchio” in its title or subject. 1 archived book does.')).toBeVisible();
});

test('a book that stopped says so on every step, with the way to the approval', async ({ page }) => {
  await open(page, '/books/gate/sources');
  const line = page.locator('.sh-line');
  await expect(line).toContainText('This book stopped at step 4 of 6, Write. Chapter 1 has waited for your approval since');
  await expect(page.locator('.sh-step.is-current')).toContainText('Chapter 1 waits for your approval');
  await expect(page.locator('.sh-step.is-open')).toContainText('Sources');
  await expect(page.locator('.sh-job')).toHaveCount(0);
  await line.getByRole('link', { name: 'Go to the approval' }).click();
  await expect(page).toHaveURL(/\/books\/gate\/manuscript\/c1$/);
});

test('the bar and the steps stay while the code of a page loads', async ({ page }) => {
  let load = () => {};
  const held = new Promise<void>((r) => { load = r; });
  await page.route(/\/assets\/ExportPage-.*\.js$/, async (route) => { await held; await route.continue(); });
  await open(page, '/books/done/export');
  await expect(page.locator('.sh-line')).toContainText('All six steps of this book are done.');
  await expect(page.locator('main .ui-skeleton').first()).toBeVisible();
  load();
  await expect(page.getByRole('heading', { level: 1, name: 'Export' })).toBeVisible();
});

test('the job line leads to the page of the job, and a book whose steps are done opens its text', async ({ page }) => {
  await open(page, '/books/fix');
  await expect(page).toHaveURL(/\/books\/fix\/review$/);
  const job = page.getByRole('link', { name: 'Fixing 39 findings, 27 of 39' });
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(job).toHaveText(/27 of 39/);
  expect((await page.locator('.sh-bar').boundingBox())!.height).toBeLessThanOrEqual(64);
  await job.click();
  await expect(page).toHaveURL(/\/books\/fix\/run\/rFix$/);
  await page.goto('/books/done');
  await expect(page).toHaveURL(/\/books\/done\/manuscript/);
  await expect(page.locator('.sh-line')).toHaveText('All six steps of this book are done.');
});
