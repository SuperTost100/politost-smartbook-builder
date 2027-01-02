// Step 3, Outline: folded chapters, saving while typing, and the choice for sections no source covers. On the mock API.
import { expect, test, type Page, type Route } from '@playwright/test';
import { mockApi, mockData } from './mocks';

const answer = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const openChapter = (page: Page, name: RegExp) => page.getByRole('button', { name }).click();
/** The bodies of the saves, in order. */
function saves(page: Page) {
  const list: { typing?: boolean; baseRevId: string | null; outline: ReturnType<typeof mockData>['outline'] }[] = [];
  page.on('request', (r) => { if (r.method() === 'PUT' && r.url().endsWith('/outline')) list.push(r.postDataJSON()); });
  return list;
}

test.beforeEach(async ({ page }) => { await mockApi(page); });

test('the first view has one line per chapter, and loads neither the questions nor the file indexes', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) asked.push(new URL(r.url()).pathname); });
  await page.goto('/books/p1/outline');
  await expect(page.getByRole('heading', { name: '6 of 6 sections have source material.' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Limiti e continuità.*4 sections, all with source material/ })).toBeVisible();
  await expect(page.locator('.ol-section')).toHaveCount(0);
  expect(asked.filter((p) => /\/(questions|index)$/.test(p))).toEqual([]);

  await openChapter(page, /Limiti e continuità/);
  await expect(page.locator('.ol-section')).toHaveCount(4);
  // Two topics whose pages touch read as one range, linked to its first page.
  const source = page.locator('.ol-section', { hasText: 'Definizione di limite' }).getByRole('link', { name: '1 to 20', exact: true });
  await expect(source).toHaveAttribute('href', '/books/p1/sources/rs1/pages/1');
  await expect(page.getByRole('textbox')).toHaveCount(0);
});

test('typing is saved by itself, one save after another, and the fields stay open', async ({ page }) => {
  const sent = saves(page);
  await page.goto('/books/p1/outline');
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  const title = page.getByLabel('Title of section 1.1');
  await expect(title).toBeFocused();
  await title.fill('Che cosa è un limite');
  await expect(page.getByText('Saving…')).toBeVisible();
  await expect(page.getByText('Changes are saved as you type.')).toBeVisible();
  await title.pressSequentially(', in breve');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent.map((s) => [s.baseRevId, s.typing, s.outline.chapters[0].sections[0].title])).toEqual([['o1', true, 'Che cosa è un limite'], ['o2', true, 'Che cosa è un limite, in breve']]);
  await expect(title).toHaveValue('Che cosa è un limite, in breve');
});

test('an outline changed elsewhere keeps the author\'s text until they choose, and saving over it keeps the other version', async ({ page }) => {
  const sent = saves(page);
  await page.goto('/books/p1/outline');
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  // Another window saves first.
  await page.evaluate(async (outline) => { await fetch('/api/projects/p1/outline', { method: 'PUT', body: JSON.stringify({ outline, baseRevId: 'o1' }) }); }, mockData().outline);
  const title = page.getByLabel('Title of section 1.1');
  await title.fill('La mia versione');
  const banner = page.getByRole('alert').filter({ hasText: 'The outline changed somewhere else' });
  await expect(banner).toBeVisible();
  await expect(title).toHaveValue('La mia versione');
  await expect(page.getByRole('button', { name: 'Approve outline' })).toBeDisabled();
  await banner.getByRole('button', { name: 'Save my version over it' }).click();
  await expect(banner).toBeHidden();
  const last = sent.at(-1)!;
  expect([last.baseRevId, last.typing, last.outline.chapters[0].sections[0].title]).toEqual(['o2', undefined, 'La mia versione']);
});

test('leaving saves first and asks only when the save fails', async ({ page }) => {
  const sent = saves(page);
  await page.goto('/books/p1/outline');
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  await page.getByLabel('Title of section 1.1').fill('Prima di uscire');
  const asked = () => page.evaluate(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
  expect(await asked()).toBe(true);
  await page.getByRole('link', { name: '1 to 20', exact: true }).click();
  await expect(page).toHaveURL(/\/sources\/rs1\/pages\/1$/);
  expect(sent.at(-1)!.outline.chapters[0].sections[0].title).toBe('Prima di uscire');

  await page.goto('/books/p1/outline');
  expect(await asked()).toBe(false);
  await page.route(/\/outline$/, (route) => (route.request().method() === 'PUT' ? answer(route, { error: { code: 'boom', message: 'The disk is full.' } }, 500) : route.fallback()));
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  await page.getByLabel('Title of section 1.1').fill('Non salvato');
  await expect(page.getByText('Not saved. The disk is full.')).toBeVisible();
  await page.getByRole('link', { name: '1 to 20', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Leave without saving?' });
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(page.getByLabel('Title of section 1.1')).toHaveValue('Non salvato');
  await page.getByRole('link', { name: '1 to 20', exact: true }).click();
  await dialog.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page).toHaveURL(/\/sources\/rs1\/pages\/1$/);
});

test('a book with no outline shows its first step and then rests', async ({ page }) => {
  await page.route(/\/api\/projects\/p1\/outline$/, (route) => (route.request().method() === 'GET' ? answer(route, { current: null, history: [], examSessions: 0 }) : route.fallback()));
  await page.goto('/books/p1/outline');
  await expect(page.getByText('No outline yet.')).toBeVisible();
  // A page that renders without end keeps the main thread busy. The built app reports no error for it.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const busy = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'ScriptDuration')!.value;
  const before = await busy();
  await page.waitForTimeout(1000);
  expect(await busy() - before).toBeLessThan(0.3);

  // The first outline by hand still starts from here.
  await page.getByRole('button', { name: 'Write it by hand' }).click();
  await expect(page.getByLabel('Title of chapter 1')).toBeVisible();
});

test('leaving during a save also saves what was typed after the save was sent', async ({ page }) => {
  const sent = saves(page);
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route(/\/outline$/, async (route) => { if (route.request().method() === 'PUT' && sent.length === 1) await held; await route.fallback(); });
  await page.goto('/books/p1/outline');
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  const title = page.getByLabel('Title of section 1.1');
  await title.fill('Primo titolo');
  await page.getByRole('link', { name: '1 to 20', exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await title.fill('Secondo titolo');
  release();
  await expect(page).toHaveURL(/\/sources\/rs1\/pages\/1$/);
  expect(sent.map((s) => s.outline.chapters[0].sections[0].title)).toEqual(['Primo titolo', 'Secondo titolo']);
});

test('leaving while the typing goes on asks after a few saves, and leaves once everything is saved', async ({ page }) => {
  const sent = saves(page);
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.goto('/books/p1/outline');
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  const title = page.getByLabel('Title of section 1.1');
  // The author types during each of the first five saves.
  await page.route(/\/outline$/, async (route) => {
    if (route.request().method() === 'PUT') {
      const n = sent.length;
      if (n <= 5) await title.fill(`Titolo ${n}`); else await held;
    }
    await route.fallback();
  });
  await title.fill('Titolo 0');
  await page.getByRole('link', { name: '1 to 20', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Leave without saving?' })).toBeVisible();
  release();
  await expect(page).toHaveURL(/\/sources\/rs1\/pages\/1$/);
  expect(sent.at(-1)!.outline.chapters[0].sections[0].title).toBe('Titolo 5');
});

test('the filter of uncovered topics stays after the last one is settled', async ({ page }) => {
  await page.goto('/books/p1/outline');
  await page.getByRole('button', { name: /^Topic coverage/ }).click();
  const panel = page.locator('#ol-topics');
  const filter = panel.getByLabel('Show uncovered only');
  const all = await panel.locator('.ol-topic').count();
  await filter.check();
  const gaps = panel.locator('.ol-topic.is-gap');
  for (let left = await gaps.count(); left > 0; left--) {
    await gaps.first().getByRole('button', { name: 'Exclude' }).click();
    await panel.getByLabel(/Reason for excluding/).fill('Fuori programma');
    await panel.locator('form').getByRole('button', { name: 'Exclude' }).click();
    await expect(gaps).toHaveCount(left - 1);
  }
  await expect(panel.getByText('Every topic is in a section or excluded.')).toBeVisible();
  await filter.click();
  await expect(panel.locator('.ol-topic')).toHaveCount(all);
  await expect(filter).toHaveCount(0);
});

test.describe('sections without source material', () => {
  // The two sections of chapter 2 lose their source.
  test.beforeEach(async ({ page }) => {
    const topics = mockData().topics.map((t) => (t.id === 't4' || t.id === 't5' ? { ...t, sources: [] } : t));
    await page.route(/\/api\/projects\/p1\/topics$/, (route) => answer(route, topics));
    await page.goto('/books/p1/outline');
  });

  test('need a choice before the approval, for all of them, a chapter or one section', async ({ page }) => {
    const sent = saves(page);
    const approve = page.getByRole('button', { name: 'Approve outline' });
    await expect(page.getByRole('heading', { name: '4 of 6 sections have source material.' })).toBeVisible();
    await expect(page.getByText('2 sections in chapter 2 have none.')).toBeVisible();
    await expect(approve).toBeDisabled();
    await openChapter(page, /Calcolo differenziale.*No source/);
    const row = page.locator('.ol-section', { hasText: 'Derivata e retta tangente' });
    await row.getByRole('button', { name: 'Allow outside material' }).click();
    await expect(row.getByText('Outside material is allowed for this section.')).toBeVisible();
    await expect(page.getByText('The outline is not approved, and 1 section still needs a choice.')).toBeVisible();
    await page.getByRole('region', { name: 'Source material' }).getByRole('button', { name: 'Allow outside material' }).click();
    await expect(approve).toBeEnabled();
    await expect(page.getByRole('button', { name: /Calcolo differenziale.*2 sections, on outside material/ })).toBeVisible();
    await expect.poll(() => sent.at(-1)?.outline.chapters[1].sections.map((s) => (s as { outside?: boolean }).outside)).toEqual([true, true]);
    await row.getByRole('button', { name: 'Edit section 2.1' }).click();
    await row.getByRole('checkbox', { name: /Allow outside material/ }).uncheck();
    await expect(approve).toBeDisabled();
  });

  test('can be removed together and brought back', async ({ page }) => {
    await page.getByRole('button', { name: 'Remove them' }).click();
    await expect(page.getByRole('button', { name: /Calcolo differenziale/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '4 of 4 sections have source material.' })).toBeVisible();
    await page.locator('.ui-toast', { hasText: '2 sections removed' }).getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: /Calcolo differenziale/ })).toBeVisible();
  });
});

test('the screen fits a phone, with a chapter and a section open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/books/p1/outline');
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  await expect(page.getByLabel('Title of section 1.1')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test('a conflict met low on the page shows where the author types, and the approval says what it waits for', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.goto('/books/p1/outline');
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.4' }).click();
  await page.evaluate(async (outline) => { await fetch('/api/projects/p1/outline', { method: 'PUT', body: JSON.stringify({ outline, baseRevId: 'o1' }) }); }, mockData().outline);
  const title = page.getByLabel('Title of section 1.4');
  await title.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await title.fill('La mia versione');
  const banner = page.getByRole('alert').filter({ hasText: 'The outline changed somewhere else' });
  await expect(banner).toBeInViewport({ ratio: 1 });
  await expect(title).toBeInViewport();
  await expect(title).toBeFocused();
  await expect(page.getByRole('button', { name: 'Approve outline' })).toHaveAccessibleDescription('The outline changed somewhere else, so it cannot be approved yet.');
  await page.getByRole('button', { name: 'Approve outline' }).scrollIntoViewIfNeeded();
  await expect(banner).toBeInViewport({ ratio: 1 });
});

test('the two answers to a conflict wait for each other', async ({ page }) => {
  await page.goto('/books/p1/outline');
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  await page.evaluate(async (outline) => { await fetch('/api/projects/p1/outline', { method: 'PUT', body: JSON.stringify({ outline, baseRevId: 'o1' }) }); }, mockData().outline);
  await page.getByLabel('Title of section 1.1').fill('La mia versione');
  const banner = page.getByRole('alert').filter({ hasText: 'The outline changed somewhere else' });
  await expect(banner).toBeVisible();
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await page.route(/\/api\/projects\/p1\/outline$/, async (route) => { if (route.request().method() === 'PUT') await held; return route.fallback(); });
  await banner.getByRole('button', { name: 'Save my version over it' }).click();
  await expect(banner.getByRole('button', { name: 'Load the other version' })).toBeDisabled();
  await expect(banner.getByRole('button', { name: 'Save my version over it' })).toBeDisabled();
  release();
  await expect(banner).toBeHidden();
  await expect(page.getByLabel('Title of section 1.1')).toHaveValue('La mia versione');
  await expect(page.getByText('Changes are saved as you type.')).toBeVisible();
});

test('the other version that cannot be loaded leaves what was typed', async ({ page }) => {
  await page.goto('/books/p1/outline');
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  await page.evaluate(async (outline) => { await fetch('/api/projects/p1/outline', { method: 'PUT', body: JSON.stringify({ outline, baseRevId: 'o1' }) }); }, mockData().outline);
  await page.getByLabel('Title of section 1.1').fill('La mia versione');
  const banner = page.getByRole('alert').filter({ hasText: 'The outline changed somewhere else' });
  await expect(banner).toBeVisible();
  await page.route(/\/api\/projects\/p1\/outline$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { error: { code: 'boom', message: 'The outline could not be read.' } } }) : route.fallback()));
  await banner.getByRole('button', { name: 'Load the other version' }).click();
  await expect(page.getByText('The outline could not be read.')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Title of section 1.1')).toHaveValue('La mia versione');
  await expect(banner).toBeVisible();
});

test('the link after an approval names the book also when the book itself did not load', async ({ page }) => {
  const rev = { id: 'o1', projectId: 'p1', outline: mockData().outline, origin: 'ai', createdAt: new Date().toISOString(), approvedAt: new Date().toISOString(), note: '' };
  await page.route(/\/api\/projects\/p1\/outline$/, (route) => answer(route, { current: rev, history: [rev], examSessions: 0 }));
  await page.route(/\/api\/projects\/p1$/, (route) => answer(route, { error: { code: 'down', message: 'The service is down.' } }, 500));
  await page.goto('/books/p1/outline');
  await expect(page.getByRole('region', { name: 'Next action' }).getByRole('link', { name: /Write|Go to/ })).toHaveAttribute('href', '/books/p1/manuscript');
});

test('another book opened over an outline with unsaved changes shows its own outline', async ({ page }) => {
  const other = structuredClone(mockData().outline);
  other.chapters[0].title = 'Termodinamica';
  const rev = { id: 'x1', projectId: 'p2', outline: other, origin: 'ai', createdAt: new Date().toISOString(), approvedAt: null, note: '' };
  const sent: string[] = [];
  await page.route(/\/api\/projects\/p2\/outline$/, (route) => {
    if (route.request().method() !== 'PUT') return answer(route, { current: rev, history: [rev], examSessions: 0 });
    const body = route.request().postDataJSON() as { outline: typeof other; baseRevId: string };
    sent.push(body.baseRevId);
    return answer(route, { ...rev, id: 'x2', outline: body.outline, origin: 'human' });
  });
  await page.route(/\/api\/projects\/p1\/outline$/, (route) => (route.request().method() === 'PUT' ? answer(route, { error: { code: 'boom', message: 'The disk is full.' } }, 500) : route.fallback()));
  await page.goto('/books/p2/outline');
  await expect(page.getByRole('button', { name: /Termodinamica/ })).toBeVisible();
  // To the other book inside the app, so that Back goes from one outline straight to the other.
  await page.getByRole('button', { name: /^Switch book/ }).click();
  await page.getByRole('menuitem', { name: /^Analisi matematica 1/ }).click();
  await page.getByRole('navigation').getByRole('link', { name: /Outline/ }).click();
  await openChapter(page, /Limiti e continuità/);
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  await page.getByLabel('Title of section 1.1').fill('Non salvato');
  await expect(page.getByText(/The disk is full/)).toBeVisible();
  const steps = await page.evaluate(() => (history.state as { idx: number }).idx);
  await page.evaluate((n) => history.go(-n), steps);
  await page.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page).toHaveURL(/\/books\/p2\/outline$/);
  await expect(page.getByRole('button', { name: /Termodinamica/ })).toBeVisible();
  await page.getByRole('button', { name: /Termodinamica/ }).click();
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  await page.getByLabel('Title of section 1.1').fill('Calore');
  await expect.poll(() => sent).toEqual(['x1']);
});

test.describe('where focus goes, and what the last block says', () => {
  const focused = (page: Page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
  /** The outline of the mock book, approved on 2 Jan of a past year. */
  const approvedBook = async (page: Page, project: Record<string, unknown> = {}) => {
    const rev = { id: 'o1', projectId: 'p1', outline: mockData().outline, origin: 'ai', createdAt: '2025-01-02T12:57:00.000Z', approvedAt: '2025-01-02T12:57:00.000Z', note: '' };
    await page.route(/\/api\/projects\/p1\/outline$/, (route) => (route.request().method() === 'GET' ? answer(route, { current: rev, history: [rev], examSessions: 0 }) : route.fallback()));
    await page.route(/\/api\/projects\/p1$/, (route) => answer(route, { ...mockData().projects[0], activeRun: null, ...project }));
    await page.goto('/books/p1/outline');
  };

  test('removing a section moves focus to the one after it, and removing a chapter to the next chapter', async ({ page }) => {
    await page.goto('/books/p1/outline');
    await openChapter(page, /Limiti e continuità/);
    await page.getByRole('button', { name: 'Edit section 1.1' }).click();
    await page.getByRole('button', { name: 'Remove section' }).press('Enter');
    await expect(page.locator('.ol-section')).toHaveCount(3);
    await expect(page.getByRole('button', { name: 'Edit section 1.1' })).toBeFocused();
    await page.getByRole('button', { name: 'Edit section 1.3' }).click();
    await page.getByRole('button', { name: 'Remove section' }).press('Enter');
    await expect(page.getByRole('button', { name: 'Edit section 1.2' })).toBeFocused();
    await page.getByRole('button', { name: 'Edit chapter 1' }).click();
    await page.getByRole('button', { name: 'Delete chapter' }).press('Enter');
    await expect(page.getByRole('button', { name: /Calcolo differenziale/ })).toBeFocused();
  });

  test('removing every section without a source moves focus to what is left', async ({ page }) => {
    const topics = mockData().topics.map((t) => (t.id === 't4' || t.id === 't5' ? { ...t, sources: [] } : t));
    await page.route(/\/api\/projects\/p1\/topics$/, (route) => answer(route, topics));
    await page.goto('/books/p1/outline');
    await page.getByRole('button', { name: 'Remove them' }).press('Enter');
    await expect(page.getByRole('heading', { name: '4 of 4 sections have source material.' })).toBeFocused();
  });

  test('an approved outline names the step the book is at, and the day in the words of the app', async ({ page }) => {
    const points = { gate: null, toAnswer: 15, beingFixed: 0, groups: [], rewrites: 0, sources: 0, sectionsWithoutSource: 0, garbledQuestions: 0, textChanged: null, lastExport: null, lastFinalExport: '2025-01-05T10:00:00.000Z', changedSinceExport: 0 };
    const counts = { resources: 1, sections: 6, drafted: 6, questions: 0, openIssues: 15 };
    // The stage says export, as in a book exported before; the findings came after.
    await approvedBook(page, { stage: 'export', counts, points });
    const end = page.getByRole('region', { name: 'Next action' });
    await expect(end).toContainText('Outline approved on 2 Jan 2025: 2 chapters, 6 sections.');
    await expect(end).toContainText('Next: step 5, Review.');
    await expect(end.getByRole('link', { name: 'Go to Review' })).toHaveAttribute('href', '/books/p1/review');
    await end.getByRole('button', { name: 'Back to editing' }).press('Enter');
    await expect(end.getByRole('button', { name: 'Stop editing' })).toBeFocused();
    await end.getByRole('button', { name: 'Stop editing' }).press('Enter');
    await expect.poll(() => focused(page)).toBe('ol-reopen');

    await page.route(/\/api\/projects\/p1$/, (route) => answer(route, { ...mockData().projects[0], activeRun: null, stage: 'export', counts: { ...counts, drafted: 5 }, points }));
    await page.reload();
    await expect(end).toContainText('Next: step 4, Write. 5 of 6 sections are written.');
    await page.route(/\/api\/projects\/p1$/, (route) => answer(route, { ...mockData().projects[0], activeRun: null, stage: 'export', counts, points: { ...points, toAnswer: 0 } }));
    await page.reload();
    await expect(end).toContainText('All six steps are done.');
  });

  test('a planning job that waits for the author does not say that the AI is working', async ({ page }) => {
    const job = { id: 'r1', projectId: 'p1', kind: 'plan', status: 'running', createdAt: new Date().toISOString(), finishedAt: null, counts: {}, waiting: null, warnings: [] };
    await approvedBook(page, { activeRun: job });
    const end = page.getByRole('region', { name: 'Next action' });
    await expect(end).toContainText('AI working');
    await approvedBook(page, { activeRun: { ...job, status: 'waiting', waiting: { taskId: 't', reason: 'Codex CLI is not installed.', action: '', kind: 'author', retryAt: null } } });
    await expect(end).toContainText('The job that plans the outline waits for you.');
    await expect(end).toContainText('Codex CLI is not installed.');
    await expect(end).not.toContainText('AI working');
    await approvedBook(page, { activeRun: { ...job, status: 'paused' } });
    await expect(end).toContainText('The job that plans the outline is paused.');
    await expect(end).not.toContainText('AI working');
  });
});
