// Boxes of content format 1.3 (:::definition, :::theorem and the other kinds) in the chapter preview and the manuscript.
// The book is built through the API, so the compiler numbers the boxes as it does for an export.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const H = { 'x-smartbuilder': '1' };

const outline = {
  chapters: [{ id: 'c1', slug: 'topologia', title: 'Topologia', sections: [{ id: 's1', title: 'Palle e insiemi', topicIds: [], depth: 'standard', objectives: [], subsections: [] }] }],
  exclusions: [],
  notation: '',
};

const S1 = `Per dire «vicino a un punto» serve l'intorno sferico.

:::definition{title="palla aperta"}
Siano $x_0 \\in \\mathbb{R}^n$ e $r > 0$. La **palla aperta** di centro $x_0$ e raggio $r$ è

:::formula{key="palla" label="Palla aperta"}
$$B_r(x_0) = \\{x \\in \\mathbb{R}^n : \\|x - x_0\\| < r\\}$$
:::
:::

:::theorem{title="di Weierstrass"}
Sia $K \\subset \\mathbb{R}^n$ chiuso e limitato e sia $f$ continua su $K$. Allora $f$ ha massimo e minimo su $K$.
:::

:::proof{title="richiesta all'esame"}
Si prende una successione massimizzante e se ne estrae una sottosuccessione convergente.
:::

:::theorem{kind="corollary"}
Una funzione continua su $[a,b]$ è limitata.
:::

:::example
Sia $A = \\{(x,y) : 0 \\le x \\le 1,\\ 0 < y < 1\\}$. Si stabilisca se $A$ è aperto o chiuso.

:::solution
Il punto $(0, \\tfrac12)$ sta in $A$ ma non è interno, quindi $A$ non è aperto. Il punto $(\\tfrac12, 0)$ è di frontiera ma non sta in $A$, quindi $A$ non è chiuso.
:::
:::

:::mistake
Concludere che un insieme è chiuso perché non è aperto.
:::

:::remark
Ogni punto è interno, esterno o di frontiera.
:::`;

async function makeBook(request: APIRequestContext): Promise<string> {
  const created = await request.post('/api/projects', { headers: H, data: { title: 'Boxes', subject: 'Analisi', slug: `boxes-${Date.now()}`, authors: ['Tost'], language: 'it' } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const id = (await created.json()).id as string;
  const o = await request.put(`/api/projects/${id}/outline`, { headers: H, data: { outline, baseRevId: null } });
  expect(o.ok(), await o.text()).toBeTruthy();
  const sec = await request.put(`/api/projects/${id}/sections/s1`, { headers: H, data: { markdown: S1, baseRevId: null } });
  expect(sec.ok(), await sec.text()).toBeTruthy();
  return id;
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

let book = '';
test.beforeAll(async ({ request }) => { book = await makeBook(request); });

for (const size of [{ name: '1440', width: 1440, height: 900 }, { name: '390', width: 390, height: 844 }]) {
  test.describe(`boxes at ${size.name}px`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test('the chapter preview draws each box with its kind, number and title, the proof under its theorem and the solution under its example, both folded', async ({ page }) => {
      await page.goto(`/books/${book}/preview/c1`);
      const flow = page.locator('.reader-preview');
      await expect(flow.locator('.sb-box')).toHaveCount(6);
      const definition = flow.getByRole('group', { name: 'Definizione 1.1 palla aperta' });
      await expect(definition).toHaveAttribute('data-tone', 'definition');
      await expect(definition).toHaveId('definizione-1.1');
      await expect(definition.locator('.sb-formula-num')).toHaveText('(1.1)');
      // The formula's label repeats the title, so the box hides it.
      await expect(definition.locator('.sb-formula-label')).toHaveCount(0);
      const theorem = flow.getByRole('group', { name: 'Teorema 1.1 di Weierstrass' });
      await expect(theorem).toHaveClass(/sb-box--tinted/);
      const proof = theorem.locator('details.sb-box-fold[data-fold="proof"]');
      await expect(proof).not.toHaveAttribute('open', '');
      await expect(proof.locator('summary')).toContainText('Dimostrazione richiesta all\'esame');
      await expect(proof.locator('summary')).toContainText('Mostra');
      await proof.locator('summary').click();
      await expect(proof).toHaveAttribute('open', '');
      await expect(proof.locator('summary')).toContainText('Nascondi');
      await expect(flow.getByRole('group', { name: 'Corollario 1.2' })).toHaveId('teorema-1.2');
      const example = flow.getByRole('group', { name: 'Esempio 1.1' });
      await expect(example).toHaveClass(/sb-box--line/);
      // The statement shows; the solution is a closed fold under it, with no trace of its ::: lines.
      await expect(example.locator('.sb-box-body')).toContainText('Si stabilisca se');
      await expect(example).not.toContainText(':::');
      const solution = example.locator('details.sb-box-fold[data-fold="solution"]');
      await expect(solution).not.toHaveAttribute('open', '');
      await expect(solution.locator('summary')).toHaveText(/^Svolgimento\s*Nascondi\s*Mostra$/);
      await expect(solution.locator('.sb-box-fold-body')).toBeHidden();
      await solution.locator('summary').click();
      await expect(solution.locator('.sb-box-fold-body')).toContainText('non è chiuso');
      await expect(flow.getByRole('group', { name: 'Errore tipico 1.1' })).toHaveAttribute('data-tone', 'mistake');
      await expect(flow.getByRole('group', { name: 'Osservazione 1.1' })).toBeVisible();
      expect(await overflow(page)).toBeLessThanOrEqual(1);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `e2e/screenshots/boxes-preview-${size.name}-light.png`, fullPage: true });
    });

    test('the dark theme keeps every box readable', async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('smartbuilder.theme', 'dark'));
      await page.goto(`/books/${book}/preview/c1`);
      await expect(page.locator('.reader-preview .sb-box')).toHaveCount(6);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `e2e/screenshots/boxes-preview-${size.name}-dark.png`, fullPage: true });
    });

    test('the manuscript shows a box as one passage with its number, and the editor preview without one', async ({ page }) => {
      await page.goto(`/books/${book}/manuscript/s1`);
      const block = page.locator('.ms-block').filter({ has: page.locator('.sb-box[data-box="theorem"]') }).first();
      await expect(block).toHaveAttribute('aria-label', /^Passage 3 of \d+, box\./);
      await expect(block.getByRole('group', { name: 'Teorema 1.1 di Weierstrass' })).toBeVisible();
      expect(await overflow(page)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `e2e/screenshots/boxes-manuscript-${size.name}-light.png` });
      if (size.name !== '1440') return;
      await block.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('.cm-editor')).toBeVisible();
      // The source has no number: the compiler assigns it, so the live preview shows the label alone.
      await expect(page.locator('.ms-block.is-editing').getByRole('group', { name: 'Teorema di Weierstrass', exact: true })).toBeVisible();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `e2e/screenshots/boxes-editing-${size.name}-light.png` });
    });

    test('in the manuscript, the label row of a proof or a solution opens the fold and does not select the passage', async ({ page }) => {
      await page.goto(`/books/${book}/manuscript/s1`);
      for (const fold of ['proof', 'solution']) {
        const details = page.locator(`.ms-block details.sb-box-fold[data-fold="${fold}"]`).first();
        await details.locator('summary').click();
        await expect(details).toHaveAttribute('open', '');
        await expect(page.locator('.ms-actions')).toHaveCount(0);
        await expect(page.locator('.ms-block.is-selected')).toHaveCount(0);
      }
      // A click on the box's text still selects the passage, and its sources are one button away.
      const theorem = page.locator('.ms-block').filter({ has: page.locator('.sb-box[data-box="theorem"]') }).first();
      await theorem.locator('.sb-box-body').first().click();
      await expect(theorem).toHaveAttribute('aria-current', 'true');
      await theorem.getByRole('button', { name: /^Sources/ }).click();
      await expect(theorem.getByRole('region', { name: /^Sources of/ })).toBeVisible();
    });
  });
}

// Release check of 0.7.0-alpha. A book of its own, so the numbers and boxes of the book above stay as they are.
test.describe('boxes the release check found', () => {
  const S2 = `**Teorema.** Ogni successione convergente è limitata.

**Proposizione.** Il limite è unico.

:::formula{key="larga" label="Formula larga"}
$$\\frac{a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8}{b_1 + b_2 + b_3 + b_4 + b_5 + b_6 + b_7 + b_8} = \\frac{c_1 + c_2 + c_3 + c_4 + c_5 + c_6 + c_7 + c_8}{d_1 + d_2 + d_3 + d_4 + d_5 + d_6 + d_7 + d_8}$$
:::

   :::remark
Corpo di prova.
   :::

:::theorem{title="lungo"}
Vale

$$
\\frac{a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8}{b_1 + b_2 + b_3 + b_4 + b_5 + b_6 + b_7 + b_8} = \\frac{c_1 + c_2 + c_3 + c_4 + c_5 + c_6 + c_7 + c_8}{d_1 + d_2 + d_3 + d_4 + d_5 + d_6 + d_7 + d_8}
$$

:::formula{key="larga-box" label="Formula larga nel box"}
$$\\frac{a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8}{b_1 + b_2 + b_3 + b_4 + b_5 + b_6 + b_7 + b_8} = \\frac{c_1 + c_2 + c_3 + c_4 + c_5 + c_6 + c_7 + c_8}{d_1 + d_2 + d_3 + d_4 + d_5 + d_6 + d_7 + d_8}$$
:::
:::`;
  let mixed = '';
  test.beforeAll(async ({ request }) => {
    const created = await request.post('/api/projects', { headers: H, data: { title: 'Boxes 2', subject: 'Analisi', slug: `boxes-rc-${Date.now()}`, authors: ['Tost'], language: 'it' } });
    mixed = (await created.json()).id as string;
    await request.put(`/api/projects/${mixed}/outline`, { headers: H, data: { outline, baseRevId: null } });
    const sec = await request.put(`/api/projects/${mixed}/sections/s1`, { headers: H, data: { markdown: S2, baseRevId: null } });
    expect(sec.ok(), await sec.text()).toBeTruthy();
  });

  test('an indented box fence is text in the Manuscript as in the preview, with a note to remove the spaces', async ({ page }) => {
    await page.goto(`/books/${mixed}/preview/c1`);
    await expect(page.locator('.reader-preview')).toContainText(':::remark');
    await expect(page.locator('.reader-preview .sb-box[data-box="remark"]')).toHaveCount(0);
    await page.goto(`/books/${mixed}/manuscript/s1`);
    // Its text, not the finding under it, which quotes the same line.
    const block = page.locator('.ms-block').filter({ has: page.locator('.ms-content', { hasText: 'Corpo di prova.' }) });
    await expect(block.locator('.ms-content')).toContainText(':::remark');
    await expect(block.locator('.sb-box')).toHaveCount(0);
    await page.goto(`/books/${mixed}/review`);
    // The only group is open from the start.
    await expect(page.getByRole('button', { name: /^Problem with a box/ })).toHaveAttribute('aria-expanded', 'true');
    await page.locator('.rv-row').first().click();
    await expect(page.getByText(/This box line starts with spaces/).first()).toBeVisible();
  });

  test('the Manuscript shows the numbers the preview shows when bold labels and boxes share a chapter', async ({ page }) => {
    await page.goto(`/books/${mixed}/preview/c1`);
    const preview = page.locator('.reader-preview');
    await expect(preview).toContainText('Proposizione 1.2');
    await expect(preview.getByRole('group', { name: 'Teorema 1.3 lungo' })).toBeVisible();
    await page.goto(`/books/${mixed}/manuscript/s1`);
    await expect(page.locator('.ms-block').filter({ hasText: 'Il limite è unico.' })).toContainText('Proposizione 1.2');
    await expect(page.getByRole('group', { name: 'Teorema 1.3 lungo' })).toBeVisible();
  });

  test.describe('at 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } });
    test('a wide formula, numbered or not, in a box or not, scrolls from the keyboard', async ({ page }) => {
      await page.goto(`/books/${mixed}/preview/c1`);
      const box = page.getByRole('group', { name: 'Teorema 1.3 lungo' });
      const cases = [
        ['display formula in a box', box.locator('.content-math')],
        ['numbered formula in a box', box.locator('.sb-formula-math')],
        ['numbered formula outside a box', page.getByRole('group', { name: 'Formula 1.1: Formula larga' })],
      ] as const;
      for (const [name, math] of cases) {
        await expect(math, name).toHaveAttribute('tabindex', '0');
        await expect(math, name).toHaveAttribute('role', 'group');
        await math.focus();
        await expect(math, name).toBeFocused();
        expect(await math.evaluate((el) => el.scrollWidth > el.clientWidth), `${name} overflows and is the element that scrolls`).toBeTruthy();
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => math.evaluate((el) => el.scrollLeft), name).toBeGreaterThan(0);
      }
      expect(await overflow(page)).toBeLessThanOrEqual(1);
    });

    test('Enter on a passage with its sources open opens the editor alone', async ({ page }) => {
      await page.goto(`/books/${mixed}/manuscript/s1`);
      const block = page.locator('.ms-block').filter({ hasText: 'Il limite è unico.' });
      await block.click();
      await block.getByRole('button', { name: /^Sources/ }).click();
      const sources = page.getByRole('region', { name: /^Sources of/ });
      await expect(sources).toBeVisible();
      await block.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('.cm-editor')).toBeVisible();
      await expect(sources).toHaveCount(0);
      await expect(page.locator('.ms-actions')).toHaveCount(0);
      await expect(page.locator('.cm-content')).toBeFocused();
    });
  });
});

