// "Report a problem": filing a finding from a selection in the Manuscript and from the Review page. The book is built through
// the API, so the service checks every quote against the stored text as it does for a real book.
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

const H = { 'x-smartbuilder': '1' };

const outline = {
  chapters: [{ id: 'c1', slug: 'limiti', title: 'Limiti', sections: [
    { id: 's1', title: 'Funzioni monotone', topicIds: [], depth: 'standard', objectives: [], subsections: [] },
    { id: 's2', title: 'Da scrivere', topicIds: [], depth: 'standard', objectives: [], subsections: [] },
  ] }],
  exclusions: [],
  notation: '',
};

// Inline maths, a box with a display formula, a list and a figure-free paragraph after them.
const S1 = `Sia $f$ crescente in $]a,b[$. Allora il limite destro in $a$ esiste ed è $\\inf f$.

:::theorem{title="limiti unilateri"}
Sia $f$ monotona in un intorno destro di $x_0$. Allora esiste il limite destro di $f$ in $x_0$.

$$\\lim_{x\\to x_0^+} f(x)=\\inf_{x>x_0} f(x)$$
:::

- Se $\\ell\\in\\mathbb{R}$, fissiamo $\\varepsilon>0$ e troviamo $x_1$ con $f(x_1)<\\ell+\\varepsilon$.
- Se $\\ell=-\\infty$, per ogni $M$ esiste $x_1$ con $f(x_1)<M$.

Gli altri casi sono analoghi. Il resto segue dal teorema.`;

async function makeBook(request: APIRequestContext): Promise<string> {
  const created = await request.post('/api/projects', { headers: H, data: { title: 'Report', subject: 'Analisi', slug: `report-${Date.now()}`, authors: ['Tost'], language: 'it' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const id = (await created.json()).id as string;
  const o = await request.put(`/api/projects/${id}/outline`, { headers: H, data: { outline, baseRevId: null } });
  expect(o.ok(), await o.text()).toBeTruthy();
  // A finding can be filed only on a section of the approved outline.
  const approved = await request.post(`/api/projects/${id}/outline/approve`, { headers: H, data: { revId: (await o.json()).id } });
  expect(approved.ok(), await approved.text()).toBeTruthy();
  const sec = await request.put(`/api/projects/${id}/sections/s1`, { headers: H, data: { markdown: S1, baseRevId: null } });
  expect(sec.ok(), await sec.text()).toBeTruthy();
  return id;
}

/** Selects `text` inside `scope` (outside formulas), as a mouse drag over it would, or with a DOM range when `drag` is off. */
async function select(page: Page, scope: Locator, text: string, drag = true) {
  await scope.scrollIntoViewIfNeeded();
  const box = await scope.evaluate((el, t) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.parentElement?.closest('.katex')) continue;
      const i = n.nodeValue!.indexOf(t);
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + t.length);
      const rects = [...r.getClientRects()];
      return { x: rects[0].left + 1, y: rects[0].top + rects[0].height / 2, x2: rects.at(-1)!.right - 1, y2: rects.at(-1)!.top + rects.at(-1)!.height / 2 };
    }
    return null;
  }, text);
  expect(box, `"${text}" is on screen`).not.toBeNull();
  if (drag) {
    await page.mouse.move(box!.x, box!.y);
    await page.mouse.down();
    await page.mouse.move(box!.x2, box!.y2, { steps: 6 });
    await page.mouse.up();
  } else {
    await scope.evaluate((el, t) => {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const i = n.nodeValue!.indexOf(t);
        if (i < 0 || n.parentElement?.closest('.katex')) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + t.length);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(r);
        return;
      }
    }, text);
  }
}

const tops = (page: Page) => page.locator('.ms-block').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)).join(','));
const filed = async (request: APIRequestContext, book: string) => ((await (await request.get(`/api/projects/${book}/issues`)).json()) as { source: string; quote: string; message: string; severity: string; status: string }[]).filter((i) => i.source === 'filed');

test.describe('report a problem', () => {
  let book = '';
  test.beforeAll(async ({ request }) => { book = await makeBook(request); });

  test('a selection in the Manuscript files the source sentence that holds it, without moving the text', async ({ page, request }) => {
    await page.goto(`/books/${book}/manuscript/s1`);
    const list = page.locator('.ms-block').filter({ hasText: 'fissiamo' });
    await expect(list.locator('.katex').first()).toBeVisible();
    const before = await tops(page);
    await select(page, list, 'e troviamo');
    const button = page.getByRole('button', { name: 'Report a problem' });
    await expect(button).toBeVisible();
    // The button stands in the margin beside the text: it covers no block, no block moved, and the click that ended the
    // selection did not open the evidence.
    const at = (await button.boundingBox())!;
    const text = (await list.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(text.x + text.width);
    expect(at.y + at.height / 2).toBeGreaterThan(text.y);
    expect(at.y + at.height / 2).toBeLessThan(text.y + text.height);
    expect(await tops(page)).toBe(before);
    await expect(page.locator('.ms-ev')).toHaveCount(0);

    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    await expect(dialog.locator('.fn-quote')).toContainText('fissiamo');
    await expect(dialog.getByLabel('What is wrong')).toBeFocused();
    await expect(dialog.getByLabel('How serious')).toHaveValue('major');
    await dialog.getByRole('button', { name: 'Add to Review' }).click();
    await expect(dialog.getByText('Say what is wrong before adding it.')).toBeVisible();
    await dialog.getByLabel('What is wrong').fill('Serve anche la monotonia per concludere.');
    await dialog.getByLabel('How serious').selectOption('minor');
    await dialog.getByRole('button', { name: 'Add to Review' }).click();
    await expect(page.locator('.ui-toast').filter({ hasText: 'Added to Review.' })).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(list).toBeFocused();

    const issue = (await filed(request, book)).find((i) => i.message === 'Serve anche la monotonia per concludere.');
    expect(issue).toMatchObject({ quote: 'Se $\\ell\\in\\mathbb{R}$, fissiamo $\\varepsilon>0$ e troviamo $x_1$ con $f(x_1)<\\ell+\\varepsilon$.', severity: 'minor', status: 'open' });
  });

  test('inside a box, a selection over two sentences files the first and says so', async ({ page, request }) => {
    await page.goto(`/books/${book}/manuscript/s1`);
    const box = page.locator('.ms-block').filter({ has: page.locator('.sb-box') });
    await expect(box.locator('.katex').first()).toBeVisible();
    await box.scrollIntoViewIfNeeded();
    // From "intorno destro di" in the first sentence of the box to "Allora esiste" in the second.
    await box.evaluate((el) => {
      const at = (t: string, plus: number): [Node, number] | null => {
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const i = n.nodeValue!.indexOf(t);
          if (i >= 0 && !n.parentElement?.closest('.katex')) return [n, i + plus];
        }
        return null;
      };
      const r = document.createRange();
      r.setStart(...at('intorno destro di', 0)!);
      r.setEnd(...at('Allora esiste', 13)!);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
    });
    await page.getByRole('button', { name: 'Report a problem' }).click();
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    await expect(dialog.getByText('Your selection runs over more than one sentence. The finding is filed on the first one.')).toBeVisible();
    await dialog.getByLabel('What is wrong').fill('Manca l\'ipotesi sul dominio.');
    await dialog.getByRole('button', { name: 'Add to Review' }).click();
    await expect(dialog).toBeHidden();
    expect((await filed(request, book)).find((i) => i.message === 'Manca l\'ipotesi sul dominio.')?.quote).toBe('Sia $f$ monotona in un intorno destro di $x_0$.');
  });

  test('a formula on its own says it has no sentence and offers no button', async ({ page }) => {
    await page.goto(`/books/${book}/manuscript/s1`);
    const formula = page.locator('.ms-block .katex-display').first();
    await expect(formula).toBeVisible();
    await formula.evaluate((el) => {
      const r = document.createRange();
      r.selectNodeContents(el.querySelector('.katex-html')!);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
    });
    await expect(page.locator('.ms-report__note')).toHaveText('This is a formula on its own, so there is no sentence to report here. Select words of a sentence instead.');
    await expect(page.getByRole('button', { name: 'Report a problem' })).toHaveCount(0);
  });

  test('at 390px the button is reached with Tab from the block and focus comes back to the block', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/books/${book}/manuscript/s1`);
    const para = page.locator('.ms-block').filter({ hasText: 'Gli altri casi' });
    await expect(para).toBeVisible();
    await para.focus();
    await select(page, para, 'Il resto segue', false);
    const button = page.getByRole('button', { name: 'Report a problem' });
    await expect(button).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    // No margin on a phone. With the line at the bottom of the window, where the button would stand, the button is below the toolbar.
    const lineBottom = () => page.evaluate(() => getSelection()!.getRangeAt(0).getBoundingClientRect().bottom);
    await page.evaluate((by) => window.scrollBy(0, by), await lineBottom() - 844);
    await expect.poll(async () => (await button.boundingBox())!.y).toBeLessThan(300);
    const line = await lineBottom();
    const b = await button.boundingBox();
    expect(b!.x).toBeGreaterThanOrEqual(0);
    expect(b!.x + b!.width).toBeLessThanOrEqual(390);
    expect(line).toBeGreaterThan(844 - 16 - b!.height);
    expect(b!.y).toBeGreaterThan(await page.locator('.ms-toolbar').evaluate((el) => el.getBoundingClientRect().bottom));
    expect(b!.y + b!.height).toBeLessThan(300);
    // With the line higher up it is at the bottom.
    await page.mouse.move(195, 500);
    await page.mouse.wheel(0, 200);
    await expect.poll(async () => { const at = await button.boundingBox(); return at!.y + at!.height; }).toBeGreaterThan(800);
    expect((await button.boundingBox())!.y + b!.height).toBeLessThanOrEqual(844);
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    await expect(dialog.locator('.fn-quote')).toHaveText('Il resto segue dal teorema.');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(para).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });

  test('the Review page files a pasted sentence, keeps what was typed when the quote is refused, and does not start a fix during a run', async ({ page, request }) => {
    // A run is in progress: the project summary says so, as it does while any run is active.
    await page.route(`**/api/projects/${book}`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const res = await route.fetch();
      const body = await res.json();
      await route.fulfill({ response: res, json: { ...body, activeRun: { id: 'r1', projectId: book, kind: 'figures', status: 'running', createdAt: '2026-12-03T10:00:00Z', finishedAt: null, counts: { running: 1 }, waiting: null, warnings: [] } } });
    });
    let fixCalls = 0;
    await page.route(`**/api/projects/${book}/issues/fix`, (route) => { fixCalls++; return route.fallback(); });

    await page.goto(`/books/${book}/review`);
    const actions = page.locator('.ui-page__actions button');
    await expect(actions.first()).toHaveText('Add a finding');
    await expect(actions.nth(1)).toHaveText('Full review');
    await actions.first().click();
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    await expect(dialog.getByLabel('Section')).toBeFocused();
    await expect(dialog.getByRole('option', { name: '1.2 Da scrivere (no text yet)' })).toBeDisabled();
    await expect(dialog.getByText('One sentence of the section\'s current text, or two that follow each other. The fix works where this text is.')).toBeVisible();
    await expect(dialog.getByText('A run is in progress, so Add and fix now adds the finding and leaves the fix for later.')).toBeVisible();

    await dialog.getByRole('button', { name: 'Add and fix now' }).click();
    await expect(dialog.getByText('Choose the section the sentence is in.')).toBeVisible();
    await expect(dialog.getByText('Say what is wrong before adding it.')).toBeVisible();

    await dialog.getByLabel('Section').selectOption({ label: '1.1 Funzioni monotone' });
    await dialog.getByLabel('Sentence').fill('Gli altri casi sono ovvi.');
    await dialog.getByLabel('What is wrong').fill('Gli altri casi vanno scritti.');
    await dialog.getByLabel('Suggestion (optional)').fill('Scrivere il caso decrescente.');
    await dialog.getByRole('button', { name: 'Add and fix now' }).click();
    const sentence = dialog.getByLabel('Sentence');
    await expect(dialog.getByText('The quote is not in the current text of this section.', { exact: false })).toBeVisible();
    await expect(sentence).toHaveAttribute('aria-invalid', 'true');
    await expect(sentence).toBeFocused();
    await expect(sentence).toHaveValue('Gli altri casi sono ovvi.');
    await expect(dialog.getByLabel('What is wrong')).toHaveValue('Gli altri casi vanno scritti.');

    await sentence.fill('Gli altri casi sono analoghi.');
    await dialog.getByRole('button', { name: 'Add and fix now' }).click();
    await expect(page.locator('.ui-toast').filter({ hasText: 'Added to Review. The fix did not start because another run is in progress.' })).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(actions.first()).toBeFocused();
    expect(fixCalls).toBe(0);

    await page.getByLabel('Source').selectOption('filed');
    const card = page.locator('.rv-item').filter({ hasText: 'Gli altri casi vanno scritti.' });
    await expect(card.locator('.ui-badge--mono')).toHaveText('filed');
    await expect(card.locator('.rv-quote')).toHaveText('Gli altri casi sono analoghi.');
    expect((await filed(request, book)).find((i) => i.message === 'Gli altri casi vanno scritti.')).toMatchObject({ severity: 'major', status: 'open' });
  });
  test('a sentence copied from the Manuscript, without its bold and with its formula as the page copies it, is filed as the source sentence', async ({ page, request, context }) => {
    // Release check of 0.7.1-alpha: Add a finding refused a sentence copied from the page when the source had markup in it.
    const S2 = "Si studia l'**amplificatore invertente** con guadagno $A_v = -\\frac{R_2}{R_1}$. Il resto è ovvio.";
    const put = await request.put(`/api/projects/${book}/sections/s2`, { headers: H, data: { markdown: S2, baseRevId: null } });
    expect(put.ok(), await put.text()).toBeTruthy();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`/books/${book}/manuscript/s2`);
    const block = page.locator('.ms-block').first();
    await expect(block.locator('.katex').first()).toBeVisible();
    // The first sentence, from its first letter to the full stop after the formula, copied as the browser copies it.
    await block.evaluate((el) => {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const r = document.createRange();
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (n.nodeValue!.includes('Si studia')) r.setStart(n, n.nodeValue!.indexOf('Si studia'));
        if (n.nodeValue!.includes('. Il resto')) { r.setEnd(n, n.nodeValue!.indexOf('. Il resto') + 1); break; }
      }
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
    });
    await page.keyboard.press('Control+c');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).not.toContain('**');
    expect(copied).not.toContain('\\frac');

    await page.goto(`/books/${book}/review`);
    await page.locator('.ui-page__actions button').first().click();
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    await dialog.getByLabel('Section').selectOption({ label: '1.2 Da scrivere' });
    await dialog.getByLabel('Sentence').fill(copied);
    await dialog.getByLabel('What is wrong').fill('Il segno del guadagno va spiegato.');
    await dialog.getByRole('button', { name: 'Add and fix now' }).click();
    // The fix may still wait (no model program is installed here), so the toast says only that it started.
    const toast = page.locator('.ui-toast').filter({ hasText: 'Added to Review. The fix has started.' });
    await expect(toast).toBeVisible();
    await expect(toast.getByRole('link', { name: 'Open run' })).toBeVisible();
    expect((await filed(request, book)).find((i) => i.message === 'Il segno del guadagno va spiegato.')).toMatchObject({ quote: "Si studia l'**amplificatore invertente** con guadagno $A_v = -\\frac{R_2}{R_1}$." });
  });
  test('a sentence written twice in the section is refused from the Manuscript with a reason the author can see', async ({ page, request }) => {
    // Release check of 0.7.1-alpha, round two: the service now refuses text that is in two places, and the Manuscript entry,
    // whose sentence cannot be edited, has to show why.
    const head = await (await request.get(`/api/projects/${book}/sections/s2`, { headers: H })).json();
    const put = await request.put(`/api/projects/${book}/sections/s2`, { headers: H, data: { markdown: 'Il guadagno è negativo. Si vede dal segno.\n\nIl guadagno è negativo.', baseRevId: head.current?.id ?? null } });
    expect(put.ok(), await put.text()).toBeTruthy();
    const before = (await filed(request, book)).length;
    await page.goto(`/books/${book}/manuscript/s2`);
    await select(page, page.locator('.ms-block').first(), 'guadagno è');
    await page.getByRole('button', { name: 'Report a problem' }).click();
    const dialog = page.getByRole('dialog', { name: 'Report a problem' });
    await dialog.getByLabel('What is wrong').fill('Il segno va motivato.');
    await dialog.getByRole('button', { name: 'Add to Review' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('This text is in more than one place in the section. Change one of the two sentences in the text first, or use Add a finding on the Review page and paste this sentence with the one that follows it in the same paragraph.');
    await expect(dialog).toBeVisible();
    expect((await filed(request, book)).length).toBe(before);
  });
  test('a quote reads with its formula number and link text, History draws its maths, and a quote no longer in the text says so', async ({ page, request }) => {
    // Release check of 0.7.1-alpha: quotes and History showed {{formula:@key}}, [text](ref:…) and $…$ as written in the source.
    const sentence = 'Il segno di $G$ segue da {{formula:@guadagno}}, come in [la sezione sulle funzioni](ref:section/s1).';
    const markdown = `:::formula{key="guadagno" label="Guadagno"}\n$$G = -R_2/R_1$$\n:::\n\n${sentence}`;
    const head = await (await request.get(`/api/projects/${book}/sections/s2`, { headers: H })).json();
    const put = await request.put(`/api/projects/${book}/sections/s2`, { headers: H, data: { markdown, baseRevId: head.current?.id ?? null } });
    expect(put.ok(), await put.text()).toBeTruthy();
    const issue = await request.post(`/api/projects/${book}/issues`, { headers: H, data: { nodeId: 's2', quote: sentence, message: 'Spiegare il segno.' } });
    expect(issue.ok(), await issue.text()).toBeTruthy();

    await page.goto(`/books/${book}/review`);
    await page.getByLabel('Source').selectOption('filed');
    const quote = page.locator('.rv-item').filter({ hasText: 'Spiegare il segno.' }).locator('.rv-quote');
    await expect(quote).toContainText('segue da (1.1), come in la sezione sulle funzioni.');
    await expect(quote.locator('.katex')).toHaveCount(1);
    await expect(quote).not.toContainText('{{');

    await page.goto(`/books/${book}/manuscript/s2`);
    await page.locator('.ms-block').filter({ hasText: 'Il segno di' }).click();
    const panelQuote = page.locator('.ev-issue').filter({ hasText: 'Spiegare il segno.' }).locator('.ev-quote');
    await expect(panelQuote).toContainText('segue da (1.1), come in la sezione sulle funzioni.');

    // The author rewrites the sentence: the finding stays open and says that its quote has left the text.
    const now = await (await request.get(`/api/projects/${book}/sections/s2`, { headers: H })).json();
    const edit = await request.put(`/api/projects/${book}/sections/s2`, { headers: H, data: { markdown: markdown.replace(sentence, 'Il segno di $G$ è negativo.'), baseRevId: now.current.id } });
    expect(edit.ok(), await edit.text()).toBeTruthy();
    await page.reload();
    const whole = page.locator('.ms-unloc').locator('.ev-issue').filter({ hasText: 'Spiegare il segno.' });
    await expect(whole).toContainText('The quoted text is no longer in the section.');

    await page.getByRole('button', { name: 'History' }).click();
    const latest = page.locator('.hi-snippet').first();
    await expect(latest).toContainText('è negativo.');
    await expect(latest.locator('.katex')).toHaveCount(1);
    await expect(latest).not.toContainText('$');
  });
  test('a quote changed inside its block says so on the Manuscript issue and on the Review card', async ({ page, request }) => {
    // Release check of 0.7.1-alpha: the issue stays on its block, found by the start of its quote, and showed the old sentence
    // with no word that the text had changed.
    const sentence = 'Nella sezione sulle funzioni monotone il limite destro è stato calcolato con la definizione, senza altri strumenti.';
    const head = await (await request.get(`/api/projects/${book}/sections/s2`, { headers: H })).json();
    const put = await request.put(`/api/projects/${book}/sections/s2`, { headers: H, data: { markdown: `${sentence} Poi si passa oltre.`, baseRevId: head.current?.id ?? null } });
    expect(put.ok(), await put.text()).toBeTruthy();
    const filed = await request.post(`/api/projects/${book}/issues`, { headers: H, data: { nodeId: 's2', quote: sentence, message: 'Serve un esempio.' } });
    expect(filed.ok(), await filed.text()).toBeTruthy();
    const now = await (await request.get(`/api/projects/${book}/sections/s2`, { headers: H })).json();
    const edit = await request.put(`/api/projects/${book}/sections/s2`, { headers: H, data: { markdown: `${sentence.replace('è stato calcolato', 'venne ricavato')} Poi si passa oltre.`, baseRevId: now.current.id } });
    expect(edit.ok(), await edit.text()).toBeTruthy();

    await page.goto(`/books/${book}/manuscript/s2`);
    await page.locator('.ms-block').first().click();
    const panel = page.locator('.ev-issue').filter({ hasText: 'Serve un esempio.' });
    await expect(panel).toContainText('The text has changed since this was reported.');
    await expect(page.locator('.ms-unloc').filter({ hasText: 'Serve un esempio.' })).toHaveCount(0);

    await page.goto(`/books/${book}/review`);
    await page.getByLabel('Source').selectOption('filed');
    await expect(page.locator('.rv-item').filter({ hasText: 'Serve un esempio.' }).locator('.rv-gone')).toHaveText('The text has changed since this was reported.');
    // A quote still in the text has no such line.
    await expect(page.locator('.rv-item').filter({ hasText: 'Gli altri casi vanno scritti.' }).locator('.rv-gone')).toHaveCount(0);
  });
});
