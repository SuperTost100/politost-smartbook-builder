// Approving an outline that leaves written text out, and getting the text back. On the real service.
import { expect, test } from '@playwright/test';

const H = { 'x-smartbuilder': '1' };
// No source covers the sections, so the outline allows outside material: without that choice it cannot be approved.
const section = (id: string, title: string) => ({ id, title, topicIds: [], depth: 'standard', objectives: [], subsections: [], outside: true });
const outline = {
  chapters: [
    { id: 'c1', slug: 'insiemi', title: 'Insiemi', sections: [section('s1', 'Operazioni'), section('s2', 'Intervalli')] },
    { id: 'c2', slug: 'limiti', title: 'Limiti', sections: [section('s3', 'Definizione')] },
  ],
  exclusions: [], notation: '',
};

test('written sections leave the book only after a yes, and come back with their text, history and questions', async ({ page, request }) => {
  const post = async (url: string, data: unknown, method: 'post' | 'put' = 'post') => { const r = await request[method](url, { headers: H, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  const { id } = await post('/api/projects', { title: 'Via e ritorno', subject: 'Analisi', slug: `via-${Date.now()}`, authors: ['Tost'], language: 'it' });
  const api = `/api/projects/${id}`;
  await post(`${api}/outline/approve`, { revId: (await post(`${api}/outline`, { outline, baseRevId: null }, 'put')).id });
  const first = await post(`${api}/sections/s1`, { markdown: 'Prima stesura.', baseRevId: null }, 'put');
  await post(`${api}/sections/s1`, { markdown: 'Una unione contiene tutto.', baseRevId: (first.revision ?? first.current ?? first).id }, 'put');
  await post(`${api}/sections/s3`, { markdown: 'Un limite è un valore.', baseRevId: null }, 'put');
  await post(`${api}/questions`, { kind: 'exercise', statement: 'Calcola il limite.', chapterId: 'c2', topicIds: [] });

  const approvedId = async () => (await (await request.get(api)).json()).outlineRevId;
  const before = await approvedId();
  await page.goto(`/books/${id}/outline`);
  await page.getByRole('button', { name: 'Back to editing' }).click();
  await expect(page.getByRole('button', { name: /^Removed sections/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Insiemi/ }).click();
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  await page.getByRole('button', { name: 'Remove section' }).click();
  await page.getByRole('button', { name: /^\s*2\s*Limiti/ }).click();
  await page.getByRole('button', { name: 'Edit chapter 2' }).click();
  await page.getByRole('button', { name: 'Delete chapter' }).click();
  await page.getByRole('button', { name: 'Add chapter' }).click();
  await page.getByLabel('Title of chapter 2').fill('Derivate');

  const approve = page.getByRole('button', { name: 'Approve outline' });
  const dialog = page.getByRole('dialog', { name: 'Approve without this text?' });
  await approve.click();
  await expect(dialog.getByRole('listitem')).toHaveText(['1.1 Operazioni, 2 versions of its text', 'Chapter 2, Limiti, 1 question', '2.1 Definizione, 1 version of its text', 'Chapter 2, Derivate']);
  await expect(dialog).toContainText('This chapter has no sections:');
  expect(await approvedId()).toBe(before);
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(approve).toBeFocused();
  expect(await approvedId()).toBe(before);
  await approve.click();
  await dialog.getByRole('button', { name: 'Approve outline' }).click();
  await expect(page.locator('.ui-toast', { hasText: 'Outline approved' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to Write' })).toBeFocused();
  expect((await request.get(`${api}/sections/s1`)).status()).toBe(404);

  // The way back, from the old address of a section and of its history.
  await page.goto(`/books/${id}/manuscript/s1?view=history`);
  await expect(page.getByText('1.1 Operazioni was taken out of the outline. Nothing of it was deleted, and you can put it back from Removed sections in Outline.')).toBeVisible();
  await page.getByRole('link', { name: 'See the removed sections' }).click();
  const rows = page.locator('#ol-removed li');
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole('button', { name: /^Removed sections.*3 with text/ })).toBeFocused();
  await expect(rows.first()).toBeInViewport();
  await expect(rows.nth(1)).toContainText('1 question. Its removed section comes back with it.');
  await expect(rows.nth(2)).toContainText('1 version of its text. Its chapter, Limiti, comes back with it.');
  // The chapter comes back around its section, so its own line goes too.
  await page.getByRole('button', { name: 'Put it back: 2.1 Definizione' }).click();
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Put it back: 1.1 Operazioni' })).toBeFocused();
  await page.getByRole('button', { name: 'Put it back: 1.1 Operazioni' }).click();
  await expect(page.locator('#ol-removed')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit section 1.1' })).toBeFocused();
  // Derivate is still empty, and was approved that way in another version: this one asks again.
  await approve.click();
  await page.getByRole('dialog', { name: 'Approve with an empty chapter?' }).getByRole('button', { name: 'Approve outline' }).click();
  await expect(page.locator('.ui-toast', { hasText: 'Outline approved' })).toBeVisible();

  await page.goto(`/books/${id}/manuscript/s1`);
  await expect(page.locator('.ms-block').first()).toContainText('Una unione contiene tutto.');
  expect((await (await request.get(`${api}/sections/s1/history`)).json()).length).toBe(2);
  const questions = await (await request.get(`${api}/questions`)).json();
  expect(questions.map((q: { chapterId: string }) => q.chapterId)).toEqual(['c2']);
  const now = (await (await request.get(`${api}/outline`)).json()).current.outline;
  expect(now.chapters.map((c: { id: string; sections: { id: string }[] }) => [c.id, ...c.sections.map((s) => s.id)]).filter((c: string[]) => c.length > 1)).toEqual([['c1', 's1', 's2'], ['c2', 's3']]);
});

test('a removed chapter comes back with its sections, and the steps say that the changed outline waits', async ({ page, request }) => {
  const post = async (url: string, data: unknown, method: 'post' | 'put' = 'post') => { const r = await request[method](url, { headers: H, data }); expect(r.ok(), await r.text()).toBeTruthy(); return r.json(); };
  const { id } = await post('/api/projects', { title: 'Capitolo via', subject: 'Analisi', slug: `capitolo-${Date.now()}`, authors: ['Tost'], language: 'it' });
  const api = `/api/projects/${id}`;
  await post(`${api}/outline/approve`, { revId: (await post(`${api}/outline`, { outline, baseRevId: null }, 'put')).id });
  for (const node of ['s1', 's2', 's3']) await post(`${api}/sections/${node}`, { markdown: 'Testo.', baseRevId: null }, 'put');
  await post(`${api}/questions`, { kind: 'exercise', statement: 'Calcola.', chapterId: 'c1', topicIds: [] });

  await page.goto(`/books/${id}/outline`);
  const step = page.getByRole('navigation', { name: 'Steps of the book' }).getByRole('link', { name: /Outline/ });
  await expect(step).toContainText('Approved');
  await page.getByRole('button', { name: 'Back to editing' }).click();
  await page.getByRole('button', { name: /Insiemi/ }).click();
  await page.getByRole('button', { name: 'Edit chapter 1' }).click();
  await page.getByRole('button', { name: 'Delete chapter' }).click();
  await expect(step).toContainText('Changes not approved');
  await expect(page.getByText('The outline is not approved.')).toBeVisible();
  await page.getByRole('button', { name: /^Removed sections.*3 with text/ }).click();
  await expect(page.locator('#ol-removed li').first()).toContainText('1 question. Its 2 removed sections come back with it.');
  await page.getByRole('button', { name: 'Put it back: Chapter 1, Insiemi' }).click();
  await expect(page.locator('.ui-toast', { hasText: 'Insiemi is back in the outline with 2 sections' })).toBeVisible();
  await expect(page.locator('#ol-removed')).toHaveCount(0);
  await expect(page.locator('.ol-section')).toHaveCount(2);
  await page.getByRole('button', { name: 'Approve outline' }).click();
  await expect(step).toContainText('Approved');
  const now = (await (await request.get(`${api}/outline`)).json()).current.outline;
  expect(now.chapters.map((c: { id: string; sections: { id: string }[] }) => [c.id, ...c.sections.map((s) => s.id)])).toEqual([['c1', 's1', 's2'], ['c2', 's3']]);
});
