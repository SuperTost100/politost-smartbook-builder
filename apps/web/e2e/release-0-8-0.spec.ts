// Fixes from the 0.8.0-alpha release check. The books are built through the API; the states that need a run or a link use the mock.
import { expect, test, type APIRequestContext, type Page, type Route } from '@playwright/test';
import { mockApi, mockData, sourcesStateOf } from './mocks';

const H = { 'x-smartbuilder': '1' };
const answer = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();

const outline = {
  chapters: [{ id: 'c1', slug: 'limiti', title: 'Limiti', sections: [{ id: 's1', title: 'Definizione di limite', topicIds: [], outside: true, depth: 'standard', objectives: [], subsections: [] }] }],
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

test('changing an approved outline says that it needs approval again and what the book follows meanwhile', async ({ page, request }) => {
  const book = await makeBook(request, 'Il limite di una funzione.');
  await page.goto(`/books/${book}/outline`);
  await page.getByRole('button', { name: 'Back to editing' }).click();
  await expect(page.getByText('Once you change something, the new version needs your approval.')).toBeVisible();
  await page.getByRole('button', { name: /1\s*Limiti/ }).click();
  await page.getByRole('button', { name: 'Edit section 1.1' }).click();
  await page.getByLabel('Title of section 1.1').fill('Che cos\'è un limite');
  await expect(page.getByText('The outline is not approved.')).toBeVisible();
  await expect(page.getByText('The book keeps the outline you approved before until you approve this one.')).toBeVisible();
  // Saved without a button: the text is there after a reload.
  await expect(page.getByText('Changes are saved as you type.')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: /1\s*Limiti/ }).click();
  await expect(page.getByRole('heading', { name: 'Che cos\'è un limite' })).toBeVisible();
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

  // Two blocks with the same text: the one being edited is told by what stands around it, not by the nearest number.
  for (const [what, before, at, elsewhere, after] of [
    ['with a block added above', 'Pari.\n\nMezzo.\n\nPari.', 2, 'Sopra.\n\nPari.\n\nMezzo.\n\nPari.', 'Sopra.\n\nPari.\n\nMezzo.\n\nPari, mio.'],
    ['with a block added between them', 'Pari.\n\nPari.', 1, 'Pari.\n\nMezzo.\n\nPari.', 'Pari.\n\nMezzo.\n\nPari, mio.'],
    ['with both copies in the same surroundings', 'Pari.\n\nMezzo.\n\nPari.', 2, 'Pari.\n\nMezzo.\n\nPari.\n\nMezzo.\n\nPari.', 'Pari.\n\nMezzo.\n\nPari, mio.\n\nPari.\n\nMezzo.\n\nPari.'],
    ['with the edited one gone', 'Pari.\n\nMezzo.\n\nPari.', 2, 'Sopra.\n\nPari.\n\nSotto.', 'Sopra.\n\nPari.\n\nPari, mio.\n\nSotto.'],
  ] as const) {
    test(`Keep my version edits the right one of two equal blocks, ${what}`, async ({ page, request }) => {
      const book = await makeBook(request, before);
      const section = async () => (await (await request.get(`/api/projects/${book}/sections/s1`)).json()).current as { id: string; markdown: string };
      await page.goto(`/books/${book}/manuscript/s1`);
      await page.locator('.ms-block').nth(at).focus();
      await page.keyboard.press('Enter');
      await page.locator('.ms-edit .cm-content').fill('Pari, mio.');
      const other = await request.put(`/api/projects/${book}/sections/s1`, { headers: H, data: { markdown: elsewhere, baseRevId: (await section()).id } });
      expect(other.ok(), await other.text()).toBeTruthy();
      await page.getByRole('button', { name: 'Keep my version' }).click();
      await expect.poll(async () => (await section()).markdown).toBe(after);
    });
  }

  test('Space opens the evidence of a block and closes it again, with the focus still on the block', async ({ page, request }) => {
    const book = await makeBook(request, 'Primo paragrafo.\n\nSecondo paragrafo.');
    await page.goto(`/books/${book}/manuscript/s1`);
    const [first, second] = [page.locator('.ms-block').first(), page.locator('.ms-block').nth(1)];
    await first.focus();
    await page.keyboard.press('Space');
    await expect(page.locator('.ms-ev')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await expect(second).toBeFocused();
    await page.keyboard.press('Space');
    await expect(second).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('Space');
    await expect(page.locator('.ms-ev')).toHaveCount(0);
    await expect(second).toBeFocused();
  });

  test('a phone shows no keyboard hints', async ({ page, request }) => {
    const book = await makeBook(request, 'Primo paragrafo.');
    await page.goto(`/books/${book}/manuscript/s1`);
    await expect(page.locator('.ms-keys')).toContainText('Select text to report a problem');
    await expect(page.locator('.ms-keys .ui-kbd').first()).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.locator('.ms-keys')).toBeVisible();
    await expect(page.locator('.ui-kbd').filter({ visible: true })).toHaveCount(0);
    await page.locator('.ms-block').first().focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.ms-edit__keys')).toHaveText(/Edits save when you pause\.$/);
    await expect(page.locator('.ui-kbd').filter({ visible: true })).toHaveCount(0);
  });

  test('Report a problem follows its line when the evidence closes and the text wraps again', async ({ page, request }) => {
    const book = await makeBook(request, 'Un paragrafo lungo, che occupa molte righe quando la colonna si stringe. '.repeat(8).trim());
    await page.goto(`/books/${book}/manuscript/s1`);
    const block = page.locator('.ms-block').first();
    await block.focus();
    await page.keyboard.press('Space');
    await expect(page.locator('.ms-ev')).toBeVisible();
    // The last words of the paragraph, whose line moves most when the column widens.
    await block.locator('p').evaluate((el) => { const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!; const n = text.textContent!.length; const r = document.createRange(); r.setStart(text, n - 12); r.setEnd(text, n); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); });
    const off = () => page.evaluate(() => { const line = [...getSelection()!.getRangeAt(0).getClientRects()].at(-1)!; const b = document.querySelector('.ms-report')!.getBoundingClientRect(); return Math.round(Math.abs((b.top + b.bottom) / 2 - (line.top + line.bottom) / 2)); });
    await expect(page.locator('.ms-report')).toBeVisible();
    await page.getByRole('button', { name: 'Close evidence' }).evaluate((el: HTMLElement) => el.click());
    await expect(page.locator('.ms-ev')).toHaveCount(0);
    await expect(page.locator('.ms-report:not(.is-docked)')).toBeVisible();
    await expect.poll(off).toBeLessThan(4);
  });

  test('Report a problem does not cover the selected line at the bottom of a phone', async ({ page, request }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const book = await makeBook(request, 'Un paragrafo lungo, che riempie lo schermo di un telefono dall\'alto al basso. '.repeat(30).trim());
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block p').first().waitFor();
    // One word on a line behind the place of the button, then one in the middle of the screen.
    for (const y of [812 - 34, 400]) {
      await page.evaluate((at) => { const r = document.caretRangeFromPoint(190, at)!; r.setEnd(r.startContainer, r.startOffset + 6); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); }, y);
      await page.waitForTimeout(300);
      await expect(page.locator('.ms-report.is-docked')).toBeVisible();
      const gap = await page.evaluate(() => { const line = [...getSelection()!.getRangeAt(0).getClientRects()].at(-1)!; const b = document.querySelector('.ms-report')!.getBoundingClientRect(); return Math.max(line.top - b.bottom, b.top - line.bottom); });
      expect(gap).toBeGreaterThan(0);
    }
  });

  test('Report a problem at the top of a narrow window stands below the toolbar, and goes back down when the line scrolls up', async ({ page, request }) => {
    const book = await makeBook(request, Array.from({ length: 30 }, (_, i) => `Paragrafo numero ${i + 1}, con qualche parola in più.`).join('\n\n'));
    await page.goto(`/books/${book}/manuscript/s1`);
    // The open evidence takes the margin away and wraps the toolbar on two rows.
    await page.locator('.ms-block').first().focus();
    await page.keyboard.press('Space');
    await expect(page.locator('.ms-ev')).toBeVisible();
    await page.evaluate(() => { const p = [...document.querySelectorAll('.ms-block p')].findLast((x) => x.getBoundingClientRect().bottom < innerHeight - 4)!; const r = document.createRange(); r.selectNodeContents(p); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); });
    const report = page.locator('.ms-report.is-docked');
    await expect(report).toBeVisible();
    const gap = () => page.evaluate(() => document.querySelector('.ms-report')!.getBoundingClientRect().top - document.querySelector('.ms-toolbar')!.getBoundingClientRect().bottom);
    await expect.poll(gap).toBeGreaterThan(0);
    await expect.poll(gap).toBeLessThan(20);
    await page.mouse.move(600, 500);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => page.evaluate(() => innerHeight - document.querySelector('.ms-report')!.getBoundingClientRect().bottom)).toBeLessThan(40);
  });

  for (const [what, second] of [['and with another change', 'Secondo paragrafo, rivisto.'], ['and nothing else changed', 'Secondo paragrafo.']] as const) test(`restoring a version without the block being edited closes the editor instead of opening another block in it, ${what}`, async ({ page, request }) => {
    const book = await makeBook(request, 'Primo paragrafo.\n\nSecondo paragrafo.');
    const section = async () => (await (await request.get(`/api/projects/${book}/sections/s1`)).json()).current as { id: string; markdown: string };
    const longer = await request.put(`/api/projects/${book}/sections/s1`, { headers: H, data: { markdown: `Primo paragrafo.\n\n${second}\n\nTerzo paragrafo.`, baseRevId: (await section()).id } });
    expect(longer.ok(), await longer.text()).toBeTruthy();
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').nth(2).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.ms-edit')).toBeVisible();
    await page.getByRole('button', { name: 'History' }).click();
    await page.getByRole('dialog').getByRole('button', { name: '1 earlier edit by you' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Restore', exact: true }).last().click();
    await expect.poll(async () => (await section()).markdown).toBe('Primo paragrafo.\n\nSecondo paragrafo.');
    await expect(page.locator('.ms-block')).toHaveCount(2);
    await expect(page.locator('.ms-edit')).toHaveCount(0);
  });

  test('a block saved as two while its editor is open is not shown a second time under it', async ({ page, request }) => {
    const book = await makeBook(request, 'Primo paragrafo.\n\nSecondo paragrafo.');
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').first().focus();
    await page.keyboard.press('Enter');
    await page.locator('.ms-edit .cm-content').fill('Una parte.\n\nAltra parte.');
    await expect(page.locator('.ms-save')).toHaveText('Saved', { timeout: 10_000 });
    await expect(page.locator('.ms-block')).toHaveCount(2);
    await expect(page.locator('.ms-block').last()).toContainText('Secondo paragrafo.');
    // The arrow keys go from the block below to the editor's block, not to the one that is not shown.
    await page.locator('.ms-block').last().focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('.ms-block').first()).toBeFocused();
    await page.getByRole('button', { name: 'Save block' }).click();
    await expect(page.locator('.ms-block')).toHaveText([/Una parte\./, /Altra parte\./, /Secondo paragrafo\./]);
  });

  test('the markup of a figure says where its caption is changed', async ({ page, request }) => {
    const book = await makeBook(request, 'Testo.');
    const file = { name: 'curva.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0L10 10" stroke="#000"/></svg>') };
    const asset = await request.post(`/api/projects/${book}/assets`, { headers: { 'x-smartbuilder': '1' }, multipart: { caption: 'Una curva', alt: 'Una curva', nodeId: 's1', file } });
    expect(asset.ok(), await asset.text()).toBeTruthy();
    const head = (await (await request.get(`/api/projects/${book}/sections/s1`)).json()).current.id as string;
    const put = await request.put(`/api/projects/${book}/sections/s1`, { headers: H, data: { markdown: 'Testo.\n\n:::image{src="assets/curva.svg" alt="Una curva" caption="Una curva"}\n:::', baseRevId: head } });
    expect(put.ok(), await put.text()).toBeTruthy();
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').last().click();
    await page.locator('.ms-block').last().getByRole('button', { name: 'Edit markup' }).click();
    await expect(page.locator('.ms-edit')).toContainText('Change the caption and the alt text in Edit figure. The ones saved there replace the ones written here.');
  });

  test('an emptied block says that it is not saved and how to remove it', async ({ page, request }) => {
    const book = await makeBook(request, 'Primo paragrafo.\n\nSecondo paragrafo.');
    await page.goto(`/books/${book}/manuscript/s1`);
    await page.locator('.ms-block').first().focus();
    await page.keyboard.press('Enter');
    await page.locator('.ms-edit .cm-content').fill('');
    await expect(page.locator('.ms-edit')).toContainText('An empty block is not saved. Delete block removes it from the section, and Close brings its text back.');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.locator('.ms-block').first()).toContainText('Primo paragrafo.');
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

test('a formula wider than a phone fades at the edge it scrolls towards, and one that fits does not', async ({ page, request }) => {
  const wide = `$$\n${Array.from({ length: 14 }, (_, i) => `a_{${i}}x^{${i}}`).join(' + ')} = 0\n$$`;
  const inline = `$$${wide.split('\n')[1]}$$`;
  const book = await makeBook(request, `Testo.\n\n${wide}\n\n:::formula{key="lunga" label="Una formula lunga"}\n${wide}\n:::\n\n$$\nx = 1\n$$\n\nNella riga ${inline} del testo.`);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/books/${book}/preview/c1`);
  const fades = (at: number) => page.locator('.content-math, .sb-formula-math').nth(at).evaluate((el) => { const s = getComputedStyle(el); return [s.maskImage.includes('gradient'), parseFloat(s.getPropertyValue('--scroll-fade-start')), parseFloat(s.getPropertyValue('--scroll-fade-end'))]; });
  for (const i of [0, 1]) {
    await expect.poll(() => fades(i)).toEqual([true, 0, 32]);
    await page.locator('.content-math, .sb-formula-math').nth(i).evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await expect.poll(() => fades(i)).toEqual([true, 32, 0]);
  }
  expect((await fades(2)).slice(1)).toEqual([0, 0]);
  expect(await page.locator('.content-flow-inline .katex-display').evaluate((el) => getComputedStyle(el).getPropertyValue('--scroll-fade-end'))).toBe('32px');
});

test('the highlight of a box starts at the box, a wide formula stays in its card of History, and the header line crosses the window', async ({ page, request }) => {
  const wide = `$$\nH(s) = ${Array.from({ length: 6 }, (_, i) => `\\frac{1}{1 + ${i + 2}sRC}`).join(' + ')} + \\qquad\\qquad K\n$$`;
  const book = await makeBook(request, `${wide}\n\nTesto.\n\n:::definition{title="Una"}\nUn testo.\n:::`);
  await page.setViewportSize({ width: 812, height: 375 });
  await page.goto(`/books/${book}/manuscript/s1`);
  const box = page.locator('.ms-block').nth(2);
  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).toHaveClass(/is-selected/);
  expect(await box.evaluate((el) => el.querySelector('.sb-box')!.getBoundingClientRect().top - el.getBoundingClientRect().top)).toBeLessThan(10);
  expect(await page.locator('.sh-tabs-row').evaluate((el) => el.getBoundingClientRect().right)).toBe(812);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.locator('.hi-snippet .katex-display')).toBeVisible();
  expect(await page.locator('.hi-snippet .katex-display').evaluate((el) => el.scrollWidth - el.clientWidth), 'the formula is wider than the card').toBeGreaterThan(0);
  expect(await page.locator('.hi-item').first().evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

test('on a phone the open tab is in view when the count of open issues arrives late', async ({ page, request }) => {
  const book = await makeBook(request, 'Una frase da segnalare.');
  const issue = await request.post(`/api/projects/${book}/issues`, { headers: H, data: { nodeId: 's1', quote: 'Una frase da segnalare.', message: 'Prova.', severity: 'minor' } });
  expect(issue.ok(), await issue.text()).toBeTruthy();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route(new RegExp(`/api/projects/${book}$`), async (route) => { await new Promise((r) => setTimeout(r, 800)); await route.continue(); });
  await page.goto(`/books/${book}/export`);
  await expect(page.locator('.sh-tab__count')).toBeVisible();
  const strip = page.locator('.sh-tabs');
  await expect.poll(async () => { const [t, s] = [await page.locator('.sh-tab.active').boundingBox(), await strip.boundingBox()]; return Math.round(t!.x + t!.width - s!.x - s!.width); }).toBeLessThanOrEqual(0);
});

test('on a phone the tabs the author scrolled stay where they are when the issues arrive', async ({ page, request }) => {
  const book = await makeBook(request, 'Testo.');
  await page.setViewportSize({ width: 375, height: 812 });
  let answer = () => {};
  const asked = new Promise<void>((r) => { answer = r; });
  await page.route(new RegExp(`/api/projects/${book}$`), async (route) => { await asked; await route.continue(); });
  await page.goto(`/books/${book}/sources`);
  const strip = page.locator('.sh-tabs');
  await expect(strip.locator('.active')).toBeVisible();
  await strip.hover();
  await page.mouse.wheel(150, 0);
  const at = () => strip.evaluate((el) => el.scrollLeft);
  await expect.poll(at).toBe(150);
  const came = page.waitForResponse(new RegExp(`/api/projects/${book}$`));
  answer();
  await came;
  await page.waitForTimeout(300);
  expect(await at()).toBe(150);
});

test('Practice names an exercise as the export and the reader do', async ({ page, request }) => {
  const book = await makeBook(request, 'Il limite di una funzione.');
  for (const statement of ['Calcola il primo limite.', 'Calcola il secondo limite.', '']) {
    const q = await request.post(`/api/projects/${book}/questions`, { headers: H, data: { kind: 'exercise', origin: 'adapted', statement, hint: '', solution: statement && 'Zero.', difficulty: 'medio', topicIds: [], chapterId: statement ? 'c1' : null } });
    expect(q.ok(), await q.text()).toBeTruthy();
  }
  await page.goto(`/books/${book}/export`);
  await expect(page.getByText('Exercise E1.1 has no hint.')).toBeVisible();
  await expect(page.getByText('Exercise E1.2 has no hint.')).toBeVisible();
  await page.goto(`/books/${book}/practice`);
  await expect(page.locator('.pr-item__id')).toHaveCount(3);
  expect((await page.locator('.pr-item__id').allTextContents()).sort()).toEqual(['E1.1', 'E1.2', 'No number yet']);
  await page.locator('.pr-item').filter({ hasText: 'E1.2' }).click();
  const heading = page.getByRole('region', { name: 'Question editor' }).getByRole('heading', { level: 2 });
  await expect(heading).toHaveText('Question E1.2');
  const exam = await request.post(`/api/projects/${book}/questions`, { headers: H, data: { kind: 'exam', origin: 'authentic', statement: 'Calcola il limite.', hint: '', solution: 'Zero.', difficulty: 'medio', topicIds: [], chapterId: 'c1', number: '2', examDate: '2025-06-12' } });
  expect(exam.ok(), await exam.text()).toBeTruthy();
  await page.goto(`/books/${book}/practice?tab=exam`);
  await expect(page.locator('.pr-item__id')).toHaveText('X2025-1, no. 2 in the exam');
  await page.locator('.pr-item').click();
  await expect(heading).toHaveText('Question X2025-1, no. 2 in the exam');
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
  async function open(page: Page, files: Record<string, any>[], links: Record<string, any>[], readings: unknown[] = []) {
    const pages = [0, 1, 2].map((i) => ({ id: `sp${i}`, idx: i, label: String(i + 1), quality: readings[i] ? 'empty' : 'good', transcribed: false, reading: (readings[i] ?? null) as any }));
    await mockApi(page);
    await page.route(/\/api\/projects\/p1\/resources$/, (route) => answer(route, files));
    await page.route(/\/api\/resources\/rsDeck\/pages$/, (route) => answer(route, pages));
    await page.route(/\/api\/projects\/p1\/links$/, (route) => answer(route, links));
    await page.route(/\/api\/projects\/p1\/sources\/state$/, (route) => answer(route, sourcesStateOf(files, () => pages, links, { topics: null })));
    await page.goto('/books/p1/sources');
  }
  /** Opens the file in the list of files that need the author, which loads its pages and links. */
  const openNeeded = (page: Page) => page.getByRole('list', { name: 'Files that need you' }).getByRole('button', { name: /^See the/ }).click();
  /** Opens the line of the file in its group. */
  const openFile = (page: Page) => page.locator('.so-role').getByRole('button', { name: /^lezione-3\.pdf/ }).click();

  test('with every slide read, only the links are called unread', async ({ page }) => {
    await open(page, [deck()], [link('uno'), link('due'), link('letto', { state: 'dead', httpStatus: 404, reason: 'The page no longer exists (error 404).' })]);
    await openNeeded(page);
    await expect(page.getByText('All 3 slides read.')).toBeVisible();
    const end = page.getByRole('region', { name: 'Next action' });
    await expect(end).toContainText('2 links are still unread.');
    await expect(end).toContainText('The button opens the 2 ticked links.');
  });

  test('an address with a slide that does not exist says so instead of opening the nearest one', async ({ page }) => {
    await open(page, [deck()], []);
    for (const n of ['99', '0', 'abc', '1.5']) {
      await page.goto(`/books/p1/sources/rsDeck/slides/${n}`);
      await expect(page.getByText(`There is no slide "${n}" in this file, which has 3 slides.`)).toBeVisible();
      await expect(page).toHaveTitle(/^Slide not found/);
      await expect(page.locator('.so-slide__state')).toHaveCount(0);
    }
    await page.getByRole('link', { name: 'Open slide 1' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Slide 1 of 3');
  });

  test('a slide of a file left out of the book cannot be sent again, and the row says why', async ({ page }) => {
    await open(page, [deck({ included: false, inBook: false })], [], [null, { state: 'failed', error: 'The model did not answer.', retryAt: null }]);
    await openFile(page);
    await expect(page.getByRole('button', { name: 'Read it again' })).toBeDisabled();
    await expect(page.getByText('The file is left out of the book, so nothing is sent.')).toBeVisible();
  });

  test('a deck left out of the book does not ask to tick its links', async ({ page }) => {
    await open(page, [deck({ included: false, inBook: false })], [link('uno')]);
    await openFile(page);
    await expect(page.getByText('The file is left out of the book, so its links are not read. The ticks stay as they are for when you include it.')).toBeVisible();
    await expect(page.getByText('Tick the links the builder should read.')).toHaveCount(0);
  });

  test('a page that no longer exists can be tried again, and a mail address can only be left out', async ({ page }) => {
    await open(page, [deck()], [
      link('morto', { state: 'dead', httpStatus: 404, reason: 'The page no longer exists (error 404), and the Internet Archive has no copy of it.' }),
      link('posta', { state: 'failed', address: 'mailto:docente@example.org', reason: 'This is a mail address, not a page to read.' }),
    ]);
    await openNeeded(page);
    const dead = page.locator('.so-link').filter({ hasText: 'example.org/morto' });
    await expect(dead.getByRole('button', { name: 'Read this link again' })).toBeVisible();
    const mail = page.locator('.so-link').filter({ hasText: 'mailto:' });
    await expect(mail.getByRole('button')).toHaveText(['Leave it out']);
  });

  test('a link ticked and unticked many times quickly ends as the last click left it, on the screen and in the book', async ({ page }) => {
    let stored = false;
    const sent: boolean[] = [];
    // The links and the counts of the file are answered from this one list, as the service answers both from one table.
    const links = [link('uno', { ticked: false })];
    await open(page, [deck()], links);
    await page.route(/\/api\/links\/uno$/, async (route) => {
      const { ticked } = route.request().postDataJSON() as { ticked: boolean };
      sent.push(ticked);
      await new Promise((r) => setTimeout(r, 80));
      stored = ticked;
      links[0] = link('uno', { ticked });
      await answer(route, links[0]);
    });
    await openFile(page);
    const box = page.locator('.so-link').getByRole('checkbox');
    await expect(box).not.toBeChecked();
    await box.evaluate(async (el: HTMLInputElement) => { for (let i = 0; i < 7; i++) { el.click(); await new Promise((r) => setTimeout(r, 20)); } });
    await expect(box).toBeChecked();
    await expect.poll(() => sent.length).toBe(7);
    await expect.poll(() => stored).toBe(true);
    // Ticked, the link waits to be opened, so after a reload its file is in the list of files that need the author.
    await page.reload();
    await openNeeded(page);
    await expect(box).toBeChecked();
  });

  test('a tick that could not be saved goes back to what it was', async ({ page }) => {
    let down = false;
    await open(page, [deck()], [link('uno')]);
    await page.route(/\/api\/projects\/p1\/links$/, (route) => (down ? route.abort() : route.fallback()));
    await page.route(/\/api\/links\/uno$/, (route) => route.abort());
    await openNeeded(page);
    const box = page.locator('.so-link').getByRole('checkbox');
    await expect(box).toBeChecked();
    down = true;
    await box.click();
    await expect(page.locator('.ui-toast--danger')).toBeVisible();
    await expect(box).toBeChecked();
  });

  test('a mail address found on a slide cannot be ticked for reading', async ({ page }) => {
    await open(page, [deck()], [link('uno'), link('posta', { ticked: false, address: 'mailto:docente@example.org', guess: 'The builder\'s guess: a mail address, not a page to read.' })]);
    await openNeeded(page);
    await expect(page.locator('.so-link').filter({ hasText: 'mailto:' }).getByRole('checkbox')).toBeDisabled();
    await expect(page.locator('.so-link').filter({ hasText: 'example.org/uno' }).getByRole('checkbox')).toBeEnabled();
  });
});
