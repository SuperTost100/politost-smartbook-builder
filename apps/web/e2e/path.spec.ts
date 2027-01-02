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
async function open(page: Page, url: string, list = books()) {
  await mockApi(page);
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

test('archiving or deleting a book moves focus to the book beside it, and a long title stays inside the dialog', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const long = 'Elettromagnetismo'.repeat(8);
  const list = books().map((b) => (b.id === 'old' ? { ...b, title: long } : b));
  await open(page, '/?archived=1', list);
  await page.route(/\/api\/projects\/fix\/archive$/, (route) => { list[1] = { ...list[1], archivedAt: ago(0) }; return answer(route, list[1]); });
  await page.route(/\/api\/projects\/old$/, (route) => { if (route.request().method() === 'DELETE') list.splice(3, 1); return answer(route, { ok: true, remoteNotebookKept: false }); });
  const more = async (name: string, item: string) => {
    await page.getByRole('button', { name: `More for ${name}` }).press('Enter');
    await page.getByRole('menuitem', { name: item, exact: true }).press('Enter');
  };
  await more('Tecnologie Digitali', 'Archive');
  await expect(page.getByRole('button', { name: 'Hide archived books' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Chimica di base', exact: true })).toBeFocused();

  await more(long, 'Delete');
  const dialog = page.getByRole('dialog', { name: 'Delete this book' });
  await expect(dialog).toBeVisible();
  expect(await dialog.locator('.ui-dialog__body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await dialog.getByRole('button', { name: 'Delete book' }).press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('link', { name: 'Tecnologie Digitali', exact: true })).toBeFocused();
});

test('with every book archived, a search still says what it found', async ({ page }) => {
  await open(page, '/', books().map((b) => ({ ...b, archivedAt: ago(9000) })));
  const find = page.getByRole('searchbox', { name: 'Find a book' });
  const empty = page.getByText('All your books are archived.');
  await expect(empty).toBeVisible();
  await expect(page.getByText('4 archived books', { exact: true })).toBeVisible();
  await find.fill('zzz');
  await expect(page.getByText('No book has “zzz” in its title or subject.', { exact: true })).toBeVisible();
  await expect(page.getByText('0 of 4 archived books')).toBeVisible();
  await expect(empty).toHaveCount(0);
  await find.fill('vecchio');
  await expect(page.getByText('No book has “vecchio” in its title or subject. 1 archived book does.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show 1 archived book' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'New book' })).toHaveCount(1);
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

test('the line of a job that waits for a missing or signed-out program leads to Connections', async ({ page }) => {
  const list = books();
  const b = list.find((x) => x.id === 'gate')!;
  const stopped = { ...b.points!.gate!, kind: 'other' as const, reason: 'Codex CLI is not installed.' };
  b.points!.gate = { ...stopped, connect: 'Install the CLI or pick another model in Connections, then press Continue.' };
  await open(page, '/books/gate/sources', list);
  const line = page.locator('.sh-line');
  await expect(line).toContainText('Codex CLI is not installed. Install the CLI or pick another model in Connections, then press Continue.');
  await expect(line.getByRole('link', { name: 'Connections', exact: true })).toHaveAttribute('href', '/connections');

  // A sign-in text does not name the screen, so the link stands after it.
  b.points!.gate = { ...stopped, reason: 'Claude Code is not signed in.', connect: 'Sign in to Claude Code: run "claude auth login" in a terminal, then press Continue.' };
  await page.reload();
  await expect(line).toContainText('then press Continue. Open Connections');
  await line.getByRole('link', { name: 'Open Connections' }).click();
  await expect(page).toHaveURL(/\/connections$/);
});

test('the page of a book that stopped does not move when its summary arrives', async ({ page }) => {
  const top = () => page.locator('main').evaluate((el) => el.getBoundingClientRect().top);
  const loading = page.locator('.sh-line[aria-busy]');
  let held = Promise.resolve();
  await open(page, '/');
  await page.route(/\/api\/projects(\/gate)?$/, async (route) => { await held; await route.fallback(); });
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 812 });
    let load = () => {};
    const hold = () => { held = new Promise<void>((r) => { load = r; }); };

    // From the books list, the summary of the list is there at once.
    await page.goto('/');
    const link = page.getByRole('link', { name: 'Algebra Lineare' });
    await expect(link).toBeVisible();
    hold();
    await link.click();
    await expect(page.locator('.sh-line--waits')).toBeVisible();
    const arrived = page.waitForResponse(/\/api\/projects\/gate$/);
    const first = await top();
    load();
    await arrived;
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    expect(await top(), `from the list at ${width}px`).toBe(first);

    // A reload has nothing in memory.
    hold();
    await page.reload();
    await expect(loading).toBeVisible();
    const before = await top();
    load();
    await expect(page.locator('.sh-line--waits')).toBeVisible();
    expect(await top(), `after a reload at ${width}px`).toBe(before);
  }
});

test('a job that runs keeps its line in the bar while another one waits', async ({ page }) => {
  const list = books();
  const b = list.find((x) => x.id === 'gate')!;
  b.activeRun = run('rNew', { kind: 'review', title: 'Reviewing chapter 2' });
  await open(page, '/books/gate/sources', list);
  await expect(page.locator('.sh-line').getByRole('link', { name: 'Go to the approval' })).toBeVisible();
  await expect(page.locator('.sh-job')).toHaveAttribute('href', '/books/gate/run/rNew');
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
