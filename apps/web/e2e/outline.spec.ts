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
