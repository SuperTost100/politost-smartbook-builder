// Step 2, Sources: a file opened by its address, what Map topics says it sends, and the search field. On the mock API.
import { expect, test, type Page, type Route } from '@playwright/test';
import { mockApi, mockData, sourcesStateOf } from './mocks';

const answer = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
const file = (id: string) => ({ ...mockData().resources[0], id, filename: `${id}.pdf`, status: 'ready', splitWarning: null });
const many = (n: number) => Array.from({ length: n }, (_, i) => file(`f${i + 1}`));
/** The files of the book as a test keeps them. `bad` has one page that waits for the AI reading, so it needs the author. */
async function keep(page: Page, files: ReturnType<typeof file>[]) {
  const state = { files };
  const pagesOf = (rid: string) => [{ id: `${rid}-p`, idx: 0, label: '1', quality: rid === 'bad' ? 'garbled' : 'good', transcribed: false, reading: null }];
  await page.route(/\/api\/projects\/p1\/resources$/, (route) => answer(route, state.files));
  await page.route(/\/api\/projects\/p1\/sources\/state$/, (route) => answer(route, sourcesStateOf(state.files, pagesOf, [], { topics: null })));
  await page.route(/\/api\/resources\/\w+\/pages$/, (route) => answer(route, pagesOf(route.request().url().split('/').at(-2)!)));
  await page.route(/\/api\/resources\/\w+$/, (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    state.files = state.files.filter((f) => !route.request().url().endsWith(`/${f.id}`));
    return answer(route, { removedQuestions: 0, keptQuestions: 0 });
  });
}
/** Another address of the same screen, as Back and Forward reach it. */
const go = (page: Page, path: string) => page.evaluate((to) => { history.pushState(null, '', to); dispatchEvent(new PopStateEvent('popstate')); }, path);
const line = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}\\.pdf`) });
const group = (page: Page) => page.getByRole('button', { name: /^Theory/ });

test.beforeEach(async ({ page }) => { await mockApi(page); });

test('a file opened by its address is open, also in a closed group, and stays closed once the author closes it', async ({ page }) => {
  await keep(page, many(10));
  await page.goto('/books/p1/sources/f3');
  await expect(line(page, 'f3')).toHaveAttribute('aria-expanded', 'true');
  await line(page, 'f3').click();
  await group(page).click();
  await group(page).click();
  await expect(line(page, 'f3')).toHaveAttribute('aria-expanded', 'false');

  // The address changes while the screen stays: the group the author closed opens for the new file.
  await group(page).click();
  await go(page, '/books/p1/sources/f5');
  await expect(line(page, 'f5')).toHaveAttribute('aria-expanded', 'true');
  await expect(line(page, 'f5')).toBeInViewport();
  // A file line that is on screen and closed opens too.
  await go(page, '/books/p1/sources/f3');
  await expect(line(page, 'f3')).toHaveAttribute('aria-expanded', 'true');

  // A search that hides the file gives way to the address.
  await page.getByPlaceholder('Find a file').fill('f10');
  await go(page, '/books/p1/sources/f7');
  await expect(line(page, 'f7')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByPlaceholder('Find a file')).toHaveValue('');
});

test('a file that needs the author opens its card again when its address comes back', async ({ page }) => {
  await keep(page, [...many(2), file('bad')]);
  await page.goto('/books/p1/sources/bad');
  const card = page.getByRole('list', { name: 'Files that need you' }).getByRole('listitem');
  const detail = card.getByRole('button', { name: /^See the/ });
  await expect(detail).toHaveAttribute('aria-expanded', 'true');
  await detail.click();
  await expect(detail).toHaveAttribute('aria-expanded', 'false');
  await go(page, '/books/p1/sources/f1');
  await expect(line(page, 'f1')).toHaveAttribute('aria-expanded', 'true');
  await expect(detail).toHaveAttribute('aria-expanded', 'false');
  await go(page, '/books/p1/sources/bad');
  await expect(detail).toHaveAttribute('aria-expanded', 'true');
});

test('a mapped book says that Map topics again also sends a program not read yet', async ({ page }) => {
  await page.route(/\/api\/projects\/p1\/sources\/state$/, (route) => answer(route, sourcesStateOf(mockData().resources, () => [])));
  await page.route(/\/api\/projects\/p1\/program$/, (route) => answer(route, { ...mockData().programData, status: 'idle', parsedAt: null, items: [], text: 'Modulo 1', url: null }));
  await page.route(/\/api\/projects\/p1$/, (route) => answer(route, { ...mockData().projects[0], stage: 'outline', activeRun: null, topicsOutdated: false }));
  await page.goto('/books/p1/sources');
  const end = page.getByRole('region', { name: 'Next action' });
  await expect(end).toContainText('in and the topics are mapped.');
  await expect(end).toContainText('It also sends the course program you saved with the book to');
});

test('the search field stays while it filters, also when a deletion leaves few files', async ({ page }) => {
  await keep(page, many(9));
  await page.goto('/books/p1/sources');
  const find = page.getByPlaceholder('Find a file');
  await find.fill('f9');
  await line(page, 'f9').click();
  await page.getByRole('button', { name: 'Delete f9.pdf' }).click();
  await page.getByRole('dialog', { name: 'Delete source' }).getByRole('button', { name: 'Delete source' }).click();
  await expect(page.getByText('No file has "f9" in its name.')).toBeVisible();
  await expect(find).toHaveValue('f9');
  await find.fill('');
  await expect(group(page)).toBeVisible();
});

test('a double click on Delete source deletes the file once', async ({ page }) => {
  await keep(page, many(2));
  let sent = 0;
  page.on('request', (r) => { if (r.method() === 'DELETE') sent++; });
  await page.goto('/books/p1/sources/f1');
  await page.getByRole('button', { name: 'Delete f1.pdf' }).click();
  await page.getByRole('dialog', { name: 'Delete source' }).getByRole('button', { name: 'Delete source' }).dblclick();
  await expect(page.getByText('Source deleted')).toBeVisible();
  expect(sent).toBe(1);
});

test('sources that did not load can be asked for again, and a file of the wrong kind is named', async ({ page }) => {
  let down = true;
  await keep(page, many(2));
  await page.route(/\/api\/projects\/p1\/resources$/, (route) => (down ? route.fulfill({ status: 500, json: { error: { code: 'down', message: 'The service is down.' } } }) : route.fallback()));
  await page.goto('/books/p1/sources');
  const alert = page.getByRole('alert').filter({ hasText: 'The sources could not be loaded. The service is down.' });
  await expect(alert).toBeVisible({ timeout: 15_000 });
  down = false;
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(line(page, 'f1')).toBeVisible();
  await expect(alert).toHaveCount(0);
  await page.getByTestId('source-file-input').setInputFiles({ name: 'vuoto.txt', mimeType: 'text/plain', buffer: Buffer.from('x') });
  await expect(page.locator('.ui-toast')).toContainText('Skipped 1 file: vuoto.txt. Only PDF, DOCX, PPTX and Markdown are read.');
});

test('reading the pages of a file leaves focus on that file', async ({ page }) => {
  await keep(page, [file('f1'), file('bad')]);
  let reading = false;
  await page.route(/\/api\/resources\/bad\/pages\/read$/, (route) => { reading = true; return answer(route, []); });
  await page.route(/\/api\/projects\/p1\/sources\/state$/, (route) => (reading
    ? answer(route, sourcesStateOf([file('f1'), file('bad')], (rid) => [{ id: `${rid}-p`, idx: 0, label: '1', quality: rid === 'bad' ? 'garbled' : 'good', transcribed: false, reading: rid === 'bad' ? { state: 'queued' } : null }], [], { topics: null }))
    : route.fallback()));
  await page.goto('/books/p1/sources');
  const card = page.getByRole('list', { name: 'Files that need you' }).getByRole('listitem');
  await card.getByRole('button', { name: 'Read 1 page with AI' }).press('Enter');
  await expect(card.getByText('Reading 1 page with AI.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Read 1 page with AI' })).toHaveCount(0);
  await expect(card.getByRole('heading', { name: /^bad\.pdf/ })).toBeFocused();
});
