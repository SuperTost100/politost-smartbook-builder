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
Sia $A = \\{(x,y) : 0 \\le x \\le 1,\\ 0 < y < 1\\}$. $A$ non è né aperto né chiuso.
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

    test('the chapter preview draws each box with its kind, number and title, and the proof under its theorem', async ({ page }) => {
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
      const proof = theorem.locator('details.sb-box-proof');
      await expect(proof).toHaveAttribute('open', '');
      await expect(proof.locator('summary')).toContainText('Dimostrazione richiesta all\'esame');
      await proof.locator('summary').click();
      await expect(proof).not.toHaveAttribute('open', '');
      await proof.locator('summary').click();
      await expect(flow.getByRole('group', { name: 'Corollario 1.2' })).toHaveId('teorema-1.2');
      await expect(flow.getByRole('group', { name: 'Esempio 1.1' })).toHaveClass(/sb-box--line/);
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

    test('the manuscript shows a box as one block with its number, and the editor preview without one', async ({ page }) => {
      await page.goto(`/books/${book}/manuscript/s1`);
      const block = page.locator('.ms-block').filter({ has: page.locator('.sb-box[data-box="theorem"]') }).first();
      await expect(block).toHaveAttribute('aria-label', /^Block 3 of \d+, box\./);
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
  });
}
