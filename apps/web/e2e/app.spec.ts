import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { jobView } from './jobMock';
import type { RunSummary } from '@smartbuilder/domain';

const FIXTURE = join(import.meta.dirname ?? new URL('.', import.meta.url).pathname, '../../../fixtures/sample.md');
const H = { 'x-smartbuilder': '1' };

const outline = {
  chapters: [
    {
      id: 'c1', slug: 'limiti', title: 'Limiti',
      sections: [
        { id: 's1', title: 'Definizione di limite', topicIds: [], depth: 'standard', objectives: [], subsections: [] },
        { id: 's2', title: 'Limiti notevoli', topicIds: [], depth: 'standard', objectives: [], subsections: [] },
      ],
    },
  ],
  exclusions: [],
  notation: '',
};

const SECTION_MD = `Una funzione $f$ ha limite $L$ per $x \\to x_0$ se per ogni $\\varepsilon > 0$ esiste $\\delta > 0$.

:::formula{key="lim-def" label="Definizione di limite"}
$$\\forall \\varepsilon>0\\ \\exists \\delta>0$$
:::

Il limite, se esiste, è unico.`;

let bookId = '';

async function overflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** The deepest elements that stick out past the right edge, for a readable failure message. */
async function offenders(page: Page) {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1 && !Array.from(el.children).some((c) => c.getBoundingClientRect().right > vw + 1)) {
        out.push(`${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').split(' ').join('.')} right=${Math.round(r.right)} "${(el.textContent ?? '').trim().slice(0, 40)}"`);
      }
    }
    return out.slice(0, 6).join(' | ') || 'none found';
  });
}

async function seedOutline(request: APIRequestContext) {
  const put = await request.put(`/api/projects/${bookId}/outline`, { headers: H, data: { outline, baseRevId: null } });
  expect(put.ok(), await put.text()).toBeTruthy();
  const sec = await request.put(`/api/projects/${bookId}/sections/s1`, { headers: H, data: { markdown: SECTION_MD, baseRevId: null } });
  expect(sec.ok(), await sec.text()).toBeTruthy();
}

test.describe.configure({ mode: 'serial' });

test('create a book', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Books', level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'New book' }).first().click();
  await expect(page).toHaveURL(/\/new$/);
  await page.getByLabel('Title', { exact: true }).fill('Analisi matematica 1');
  await page.getByLabel('Course or module', { exact: true }).fill('Analisi matematica');
  await page.getByRole('button', { name: /More options/ }).click();
  await expect(page.getByLabel('File name')).toHaveValue('analisi-matematica-1');
  await page.getByLabel('Authors', { exact: true }).fill('Tost');
  await page.getByRole('button', { name: 'Create book' }).click();
  await expect(page).toHaveURL(/\/books\/[^/]+\/sources/);
  bookId = new URL(page.url()).pathname.split('/')[2];
  await expect(page.getByRole('heading', { name: 'Sources', level: 1 })).toBeVisible();
  await expect(page.getByText('Adding a file reads its text and finds its links on this computer, and sends nothing. Map topics, Split with AI and drafting a section send the files that are in the book when they run, including files added since: their text goes to the AI models, and the files go to NotebookLM when evidence is read there. Leave a file out of the book to keep it out of those steps.')).toBeVisible();
});

test('upload fixtures/sample.md and see it in Sources', async ({ page }) => {
  await page.goto(`/books/${bookId}/sources`);
  await page.getByTestId('source-file-input').setInputFiles({ name: 'sample.md', mimeType: 'text/markdown', buffer: Buffer.from(readFileSync(FIXTURE)) });
  const row = page.getByRole('list', { name: 'Theory files' }).getByRole('listitem').filter({ hasText: 'sample.md' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: /^sample\.md/ }).click();
  await expect(row.getByText(/^Markdown, \d+ pages?, /)).toBeVisible({ timeout: 20_000 });
  // Adding a file reads it on this computer only: no run starts, and the next step waits for the Map topics button.
  await expect(page.getByRole('region', { name: 'Next action' })).toContainText(/(\d+) of \1 pages read\./);
  await expect(page.getByRole('button', { name: 'Map topics' })).toBeEnabled();
  await expect(page.locator('.sh-job')).toHaveCount(0);
  await row.getByText('Index of this file').click();
  await expect(row.getByRole('link', { name: 'Definizione di limite' })).toBeVisible();
});

test('seed an outline through the API and approve it', async ({ page, request }) => {
  await seedOutline(request);
  await page.goto(`/books/${bookId}/outline`);
  await page.getByRole('button', { name: /1\s*Limiti/ }).click();
  await expect(page.getByRole('heading', { name: 'Limiti notevoli' })).toBeVisible();
  // No source covers the two sections, so the outline cannot be approved before the author says what to do with them.
  const approve = page.getByRole('button', { name: 'Approve outline' });
  await expect(approve).toBeDisabled();
  await expect(page.getByText('2 sections still need a choice')).toBeVisible();
  await page.getByRole('button', { name: 'Allow outside material for them' }).click();
  await approve.click();
  await expect(page.locator('.ui-toast')).toContainText('Outline approved');
  await expect(page.getByText(/^Outline approved today: 1 chapter, 2 sections\.$/)).toBeVisible();
});

test('open the manuscript, edit and save a passage', async ({ page }) => {
  await page.goto(`/books/${bookId}/manuscript`);
  await expect(page).toHaveURL(/\/manuscript\/s1/);
  const blocks = page.getByRole('listitem').filter({ has: page.locator('.content-flow') });
  await expect(blocks.first()).toContainText('Una funzione');
  const last = page.locator('.ms-block').last();
  await last.focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('textbox', { name: /Source of passage 3/ });
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Questo segue dalla disuguaglianza triangolare.');
  await expect(page.locator('.se-preview')).toContainText('disuguaglianza triangolare');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await expect(page.locator('.ms-block').last()).toContainText('disuguaglianza triangolare');
  // The edit is a new revision and shows up in History, which takes the place of the text.
  await page.getByRole('link', { name: /^History/ }).click();
  await expect(page).toHaveURL(/\/manuscript\/s1\?view=history$/);
  await expect(page.getByRole('heading', { name: /History of this section/ })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Versions' }).getByText('Edited by you').first()).toBeVisible();
  await page.getByRole('link', { name: '‹ Back to the text' }).click();
  await expect(page.locator('.ms-block').last()).toContainText('disuguaglianza triangolare');
});

test('a stale save shows the server message and never overwrites', async ({ page, request }) => {
  await page.goto(`/books/${bookId}/manuscript/s1`);
  await page.locator('.ms-block').first().focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('textbox', { name: /Source of passage 1/ });
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' (bozza)');
  // Someone else saves first.
  const head = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  const other = await request.put(`/api/projects/${bookId}/sections/s1`, { headers: H, data: { markdown: head.current.markdown + '\n\nParagrafo aggiunto altrove.', baseRevId: head.current.id } });
  expect(other.ok()).toBeTruthy();
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'The section changed while you were editing' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Compare' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: /Couldn't save/ })).toBeVisible();
  // The typed text is still in the editor and the service has not been overwritten.
  await expect(page.locator('.ms-edit .cm-content')).toContainText('(bozza)');
  const after = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  expect(after.current.markdown).toContain('Paragrafo aggiunto altrove');
  expect(after.current.markdown).not.toContain('(bozza)');
});

test('theme toggle persists', async ({ page }) => {
  await page.goto('/');
  const html = page.locator('html');
  const before = await html.getAttribute('data-theme');
  const next = before === 'dark' ? 'light' : 'dark';
  await page.getByRole('button', { name: /Switch to (dark|light) theme/ }).click();
  await expect(html).toHaveAttribute('data-theme', next);
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', next);
  expect(await page.evaluate(() => localStorage.getItem('smartbuilder.theme'))).toBe(next);
});

test('keyboard focus is always visible', async ({ page }) => {
  await page.goto(`/books/${bookId}/manuscript/s1`);
  await expect(page.locator('.ms-block').first()).toBeVisible();
  const seen = new Set<string>();
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const cs = getComputedStyle(el);
      const box = el.closest('.cm-editor') ? getComputedStyle(el.closest('.cm-editor')!) : cs;
      const hasRing = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2) || (box.outlineStyle !== 'none' && parseFloat(box.outlineWidth) >= 2) || cs.boxShadow !== 'none';
      return { label: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 30) || el.tagName, hasRing };
    });
    if (!info) continue;
    seen.add(info.label);
    expect(info.hasRing, `focus ring missing on "${info.label}"`).toBeTruthy();
  }
  expect(seen.size).toBeGreaterThan(5);
});

test('passages move with the arrow keys, and Space shows the actions and the sources of one', async ({ page }) => {
  await page.goto(`/books/${bookId}/manuscript/s1`);
  const first = page.locator('.ms-block').first();
  await first.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.ms-block').nth(1)).toBeFocused();
  await page.keyboard.press('Space');
  const second = page.locator('.ms-block').nth(1);
  const actions = page.getByRole('group', { name: 'Actions for passage 2' });
  await expect(actions).toBeVisible();
  await expect(second).toHaveAttribute('aria-current', 'true');
  await actions.getByRole('button', { name: /^Sources \(\d+\)$/ }).click();
  const sources = page.getByRole('region', { name: 'Sources of this passage' });
  await expect(sources).toBeVisible();
  // Escape closes what is open under the passage, and a second one takes the selection away.
  await page.keyboard.press('Escape');
  await expect(sources).toHaveCount(0);
  await expect(second).toBeFocused();
  await expect(actions).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ms-actions')).toHaveCount(0);
  await expect(second).toBeFocused();
});

test.describe('mobile layout at 390px', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const path of ['/', '/connections', 'sources', 'outline', 'manuscript/s1', 'practice', 'extras', 'review', 'export', 'run']) {
    test(`no horizontal overflow: ${path}`, async ({ page }) => {
      await page.goto(path.startsWith('/') ? path : `/books/${bookId}/${path}`);
      await page.waitForTimeout(600);
      expect(await overflow(page), `Elements wider than the viewport: ${await offenders(page)}`).toBeLessThanOrEqual(1);
    });
  }
});

test('every screen loads without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  const paths = ['/', '/connections', '/new', 'settings', 'sources', 'outline', 'manuscript/s1', 'preview/c1', 'practice', 'practice?tab=exam', 'extras', 'extras?tab=ide', 'extras?tab=graphs', 'review', 'export', 'run'];
  for (const path of paths) {
    await page.goto(path.startsWith('/') ? path : `/books/${bookId}/${path}`);
    // The Write screen has its h1 before the section has loaded, so there the wait is for the section's own title.
    await expect(page.locator(path.startsWith('manuscript') ? 'main .ms-title' : 'main h1, main .ms-title').first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('the book switcher leads to the jobs of the book, and the top bar names none while the book is idle', async ({ page }) => {
  await page.goto(`/books/${bookId}/sources`);
  await expect(page.locator('.sh-step.is-current')).toContainText('Write');
  await expect(page.locator('.sh-job')).toHaveCount(0);
  await page.getByRole('button', { name: /^Switch book/ }).click();
  await page.getByRole('menuitem', { name: 'Jobs of this book' }).click();
  await expect(page).toHaveURL(new RegExp(`/books/${bookId}/run$`));
  // The page of the jobs belongs to no step.
  await expect(page.locator('.sh-step.is-open')).toHaveCount(0);
});

test('a book opens at the step where it stands', async ({ page }) => {
  await page.goto(`/books/${bookId}`);
  await expect(page).toHaveURL(new RegExp(`/books/${bookId}/manuscript`));
  await expect(page.getByText('This book is at step 4 of 6, Write:')).toBeVisible();
});

test('the chapter list moves with the arrow keys', async ({ page }) => {
  await page.goto(`/books/${bookId}/manuscript/s1`);
  const list = page.getByRole('navigation', { name: 'Chapters and sections' });
  const chapter = list.locator('.cl-chapter');
  const first = list.getByRole('link', { name: /Definizione di limite/ });
  const second = list.getByRole('link', { name: /Limiti notevoli/ });
  await first.focus();
  await page.keyboard.press('ArrowDown');
  await expect(second).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(chapter).toBeFocused();
  await page.keyboard.press('End');
  await expect(second).toBeFocused();
  await page.keyboard.press('Home');
  await expect(chapter).toBeFocused();
});

test('new sources appear without reloading', async ({ page, request }) => {
  await page.goto(`/books/${bookId}/sources`);
  await expect(page.getByText('sample.md').first()).toBeVisible();
  const up = await request.post(`/api/projects/${bookId}/resources`, { headers: H, multipart: { role: 'exams', file: { name: 'live-update.md', mimeType: 'text/markdown', buffer: Buffer.from('# Prova\n\nTesto.') } } });
  expect(up.ok(), await up.text()).toBeTruthy();
  await expect(page.getByRole('heading', { name: 'live-update.md' })).toBeVisible({ timeout: 10_000 });
});

async function openBlockEditor(page: Page, n: number) {
  await page.locator('.ms-block').nth(n - 1).focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('textbox', { name: new RegExp(`Source of passage ${n}$`) });
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.press('Control+End');
}

test('an update to another passage keeps the unsaved draft, and nothing is saved until the author chooses', async ({ page, request }) => {
  await page.goto(`/books/${bookId}/manuscript/s1`);
  await openBlockEditor(page, 1);
  await page.keyboard.type(' DRAFT-KEEP');
  await page.evaluate(() => document.querySelector('.ms-edit .cm-content')?.setAttribute('data-mark', 'same-editor'));

  // Another writer inserts a block above and changes the last one.
  const head = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  const lastBefore = head.current.markdown.split('\n\n').at(-1) as string;
  const changed = ('Paragrafo inserito sopra.\n\n' + head.current.markdown).replace(lastBefore, `${lastBefore} (aggiornato altrove)`);
  const put = await request.put(`/api/projects/${bookId}/sections/s1`, { headers: H, data: { markdown: changed, baseRevId: head.current.id } });
  expect(put.ok(), await put.text()).toBeTruthy();

  const banner = page.getByRole('alert').filter({ hasText: 'The section changed while you were editing' });
  await expect(banner).toBeVisible();
  // The draft follows its passage (now passage 2) in the same editor instance.
  const cm = page.locator('.ms-edit .cm-content');
  await expect(cm).toContainText('DRAFT-KEEP');
  await expect(cm).toHaveAttribute('data-mark', 'same-editor');
  await expect(page.getByRole('textbox', { name: /Source of passage 2$/ })).toBeVisible();
  await expect(page.locator('.ms-block').first()).toContainText('Paragrafo inserito sopra');
  // Saving is off until the author chooses: the editor says so, and neither Ctrl+Enter nor Done saves or closes.
  await expect(page.getByText('Saving is paused: the section changed while you were editing.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete passage' })).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Control+Enter');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(banner.getByRole('button', { name: 'Compare' })).toBeFocused();
  await expect(cm).toContainText('DRAFT-KEEP');
  const theirs = (await put.json()).current.id as string;
  const unchanged = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  expect(unchanged.current.id).toBe(theirs);
  expect(unchanged.current.markdown).not.toContain('DRAFT-KEEP');

  await banner.getByRole('button', { name: 'Compare' }).click();
  const dialog = page.getByRole('dialog', { name: /Compare your draft/ });
  await expect(dialog).toContainText('DRAFT-KEEP');
  await page.keyboard.press('Escape');

  await banner.getByRole('button', { name: 'Keep my version (save over latest)' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  const saved = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  expect(saved.current.markdown).toContain('DRAFT-KEEP');
  expect(saved.current.markdown).toContain('Paragrafo inserito sopra');
  expect(saved.current.markdown).toContain('(aggiornato altrove)');
  await expect(banner).toBeHidden();
});

test('discarding the draft leaves the latest text untouched', async ({ page, request }) => {
  await page.goto(`/books/${bookId}/manuscript/s1`);
  await openBlockEditor(page, 1);
  await page.keyboard.type(' DISCARD-ME');
  const head = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  const put = await request.put(`/api/projects/${bookId}/sections/s1`, { headers: H, data: { markdown: head.current.markdown + '\n\nUltimo paragrafo.', baseRevId: head.current.id } });
  expect(put.ok()).toBeTruthy();
  const banner = page.getByRole('alert').filter({ hasText: 'The section changed while you were editing' });
  await expect(banner).toBeVisible();
  await expect(page.locator('.ms-edit .cm-content')).toContainText('DISCARD-ME');
  await banner.getByRole('button', { name: 'Discard my draft' }).click();
  await expect(page.locator('.ms-edit')).toHaveCount(0);
  await expect(page.locator('.ms-block').last()).toContainText('Ultimo paragrafo');
  const after = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  expect(after.current.markdown).not.toContain('DISCARD-ME');
});

test('text typed while a save is on its way stays in the editor as a new draft', async ({ page, request }) => {
  await page.goto(`/books/${bookId}/manuscript/s1`);
  await openBlockEditor(page, 1);
  await page.keyboard.type(' PRIMA');
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route(`**/api/projects/${bookId}/sections/s1`, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    await held;
    await route.continue();
  });
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Saving' })).toBeVisible();
  await page.keyboard.type(' DOPO');
  release();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await expect(page.locator('.ms-edit .cm-content')).toContainText('PRIMA DOPO');
  await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
  await expect(page.getByText('Saving is paused')).toHaveCount(0);
  const after = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  expect(after.current.markdown).toContain('PRIMA');
  expect(after.current.markdown).not.toContain('DOPO');
  await page.unroute(`**/api/projects/${bookId}/sections/s1`);
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.ms-edit')).toHaveCount(0);
  const saved = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  expect(saved.current.markdown).toContain('PRIMA DOPO');
});

test('Questions shows a status change without reloading', async ({ page, request }) => {
  const created = await request.post(`/api/projects/${bookId}/questions`, { headers: H, data: { kind: 'exercise', origin: 'adapted', statement: 'Calcola il limite di sin(x)/x per x che tende a 0.', hint: '', solution: 'Vale 1.', difficulty: 'medio', topicIds: [] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const q = await created.json();
  await page.goto(`/books/${bookId}/practice`);
  await page.getByRole('button', { name: /^No topic \d+ question/ }).click();
  const item = page.locator('.pr-row').filter({ hasText: 'Calcola il limite di sin(x)/x' });
  await expect(item.locator('.ui-badge').first()).toHaveText('draft');
  // Verification finishing elsewhere (here: through the API) must show up on the open screen.
  const patched = await request.patch(`/api/questions/${q.id}`, { headers: H, data: { rev: q.rev, status: 'verified' } });
  expect(patched.ok(), await patched.text()).toBeTruthy();
  await expect(item.locator('.ui-badge').first()).toHaveText('verified', { timeout: 10_000 });
});

test('The lines of Questions render every kind of formula instead of showing LaTeX', async ({ page, request }) => {
  const statement = 'Calcola $$\\lim_{x \\to 0} \\frac{1-\\cos x}{x^2}$$ poi \\(\\sqrt{2}\\) poi \\[\\int_0^1 t\\,dt\\] poi $\\alpha$ e \\(\\$5\\) fine.';
  const created = await request.post(`/api/projects/${bookId}/questions`, { headers: H, data: { kind: 'exercise', origin: 'adapted', statement, hint: '', solution: 'Vale 1.', difficulty: 'medio', topicIds: [] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  await page.goto(`/books/${bookId}/practice`);
  await page.getByRole('button', { name: /^No topic \d+ question/ }).click();
  const item = page.locator('.pr-row').filter({ hasText: 'Calcola' }).filter({ hasText: 'fine' });
  // Each of the five formulas is rendered inline, the literal dollar included, and no delimiter or TeX source is left as text.
  const text = item.locator('.pr-row__text');
  await expect(text.locator('.katex')).toHaveCount(5);
  await expect(text.locator('.katex-error')).toHaveCount(0);
  await expect(text.locator('.katex-display')).toHaveCount(0);
  const plain = await text.evaluate((el) => { const c = el.cloneNode(true) as HTMLElement; c.querySelectorAll('.katex').forEach((k) => k.replaceWith('·')); return c.textContent; });
  expect(plain).toBe('Calcola · poi · poi · poi · e · fine.');
});

test('a proposal is accepted against the head that was shown; a 409 shows the message and Reload', async ({ page, request }) => {
  const head = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  const proposal = { ...head.current, id: 'prop-e2e', origin: 'ai', status: 'proposal', markdown: head.current.markdown.replace('Il limite', 'Il limite (proposto)'), parentId: head.current.id };
  await page.route(`**/api/projects/${bookId}/sections/s1`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), proposal } });
  });
  let sent: Record<string, unknown> | null = null;
  await page.route(`**/api/projects/${bookId}/sections/s1/proposal`, async (route) => {
    sent = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({ status: 409, contentType: 'application/json', json: { error: { code: 'stale_head', message: 'The text changed after you opened this proposal.', action: 'Reload to compare again.' } } });
  });
  await page.goto(`/books/${bookId}/manuscript/s1`);
  const banner = page.getByRole('region', { name: 'Rewrite by AI' });
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The text changed after you opened this proposal.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  expect(sent).toMatchObject({ action: 'accept', revId: 'prop-e2e', headRevId: head.current.id });
  await expect(banner.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  // The block that ends the screen offers the same Apply, which waits for Reload too.
  await expect(page.getByRole('button', { name: 'Apply the rewrite' })).toBeDisabled();
});

test('a quota wait shows when it resumes and offers no Continue or Skip', async ({ page }) => {
  const at = new Date(Date.now() + 3 * 3600_000).toISOString();
  const waiting = { taskId: 't-q', reason: 'The provider limit was reached.', action: '', kind: 'quota', retryAt: at };
  const run = { id: 'r-quota', projectId: bookId, kind: 'generate', status: 'running', createdAt: new Date().toISOString(), finishedAt: null, counts: { retry_wait: 1, succeeded: 2 }, waiting, warnings: [] };
  const task = { id: 't-q', runId: 'r-quota', kind: 'draft', label: 'Draft 1.1', state: 'retry_wait', attempts: 1, provider: 'claude', error: null, waitReason: waiting.reason, startedAt: null, finishedAt: null };
  await page.route(`**/api/projects/${bookId}/runs`, (route) => route.request().method() === 'GET' ? route.fulfill({ json: [run] }) : route.fallback());
  await page.route('**/api/runs/r-quota', (route) => route.fulfill({ json: { ...run, tasks: [task], usage: [] } }));
  await page.route('**/api/runs/r-quota/job', (route) => route.fulfill({ json: jobView(run as RunSummary) }));
  await page.goto(`/books/${bookId}/run`);
  const section = page.getByRole('region', { name: 'Waiting for a provider limit' });
  await expect(section).toContainText(/The provider limit resets (today|tomorrow) at \d\d:\d\d/);
  await expect(section).toContainText('The provider limit was reached.');
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Skip' })).toHaveCount(0);
});

test('the final export waits while a finding has no answer, and offers a draft', async ({ page }) => {
  // The count includes a fix that only waits as a proposal: the service counts it (export.test.ts).
  await page.route(`**/api/projects/${bookId}/export-overview`, (route) => route.fulfill({ json: { chapters: 1, sections: 2, exercises: 0, examQuestions: 0, findings: { fixed: 0, dismissed: 0, accepted: 0, unanswered: 2 }, outlineApproved: true, exports: 0, latest: null, lastFinal: null, changed: [] } }));
  await page.route(`**/api/projects/${bookId}/validate`, (route) => route.fulfill({ json: { ok: true, errors: [], warnings: [], lint: [] } }));
  await page.goto(`/books/${bookId}/export`);
  const next = page.getByRole('region', { name: 'Next action' });
  await expect(next).toContainText('The final export waits until every finding has an answer. 2 findings have none yet.');
  await expect(next.getByRole('link', { name: 'Go to Review' })).toHaveAttribute('href', `/books/${bookId}/review`);
  await expect(next.getByRole('button', { name: 'Export a draft' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Export the book' })).toHaveCount(0);
});

test('manuscript figures resolve whether the map is keyed by assets/<file> or the bare name', async ({ page }) => {
  const svg = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
  for (const key of ['assets/fig.svg', 'fig.svg']) {
    await page.route(`**/api/projects/${bookId}/chapters/c1/preview`, (route) => route.fulfill({ json: { markdown: '## p1 | Definizione\n\n:::image{src="assets/fig.svg" alt="Figura" caption="Una figura"}\n:::\n', number: 1, assets: { [key]: svg } } }));
    await page.goto(`/books/${bookId}/preview/c1`);
    await expect(page.locator('.reader-preview img[alt="Figura"]')).toBeVisible();
    await page.unroute(`**/api/projects/${bookId}/chapters/c1/preview`);
  }
});

test('double-clicking Add figures with AI starts one run and shows one toast', async ({ page }) => {
  let posts = 0;
  await page.route(`**/api/projects/${bookId}/sections/s1/figures`, async (route) => {
    posts++;
    await new Promise((r) => setTimeout(r, 400));
    await route.fulfill({ json: { id: 'run-figs', counts: { figures: 1 } } });
  });
  await page.goto(`/books/${bookId}/manuscript/s1`);
  await page.getByRole('button', { name: 'Add figures with AI' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add figures with AI' });
  await dialog.getByRole('button', { name: 'Add figures', exact: true }).dblclick();
  await page.waitForTimeout(900);
  expect(posts).toBe(1);
  await expect(page.getByText('Adding figures to this section')).toHaveCount(1);
  await page.unroute(`**/api/projects/${bookId}/sections/s1/figures`);
});

test('a figure block shows its picture in the editor preview', async ({ page, request }) => {
  const svg = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
  const head = await (await request.get(`/api/projects/${bookId}/sections/s1`)).json();
  const figure = ':::image{src="assets/fig-editor.svg" alt="Figura nel blocco" caption="Una figura"}\n:::';
  const put = await request.put(`/api/projects/${bookId}/sections/s1`, { headers: H, data: { markdown: `${head.current.markdown}\n\n${figure}`, baseRevId: head.current.id } });
  expect(put.ok(), await put.text()).toBeTruthy();
  await page.route(`**/api/projects/${bookId}/chapters/c1/preview`, (route) => route.fulfill({ json: { markdown: '', number: 1, assets: { 'assets/fig-editor.svg': svg } } }));
  await page.goto(`/books/${bookId}/manuscript/s1`);
  const blocks = page.locator('.ms-block');
  await expect(blocks.last().locator('img[alt="Figura nel blocco"]')).toBeVisible();
  // Enter on a figure block opens the figure dialog, so the markup is reached through its own button.
  const count = await blocks.count();
  await blocks.last().click();
  await page.locator('.ms-actions').getByRole('button', { name: 'Edit markup' }).click();
  await expect(page.getByRole('textbox', { name: new RegExp(`Source of passage ${count}$`) })).toBeVisible();
  await expect(page.locator('.se-preview img[alt="Figura nel blocco"]')).toBeVisible();
  await expect(page.locator('.se-preview')).not.toContainText('non disponibile');
  await page.unroute(`**/api/projects/${bookId}/chapters/c1/preview`);
});

test.describe('the six steps on a phone', () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test('all six steps fit in one row, and the open one is marked', async ({ page }) => {
    await page.goto(`/books/${bookId}/export`);
    const steps = page.getByRole('navigation', { name: 'Steps of the book' }).getByRole('link');
    await expect(steps).toHaveCount(6);
    const boxes = await Promise.all((await steps.all()).map((s) => s.boundingBox()));
    expect(new Set(boxes.map((b) => b!.y)).size).toBe(1);
    expect(boxes[5]!.x + boxes[5]!.width).toBeLessThanOrEqual(375);
    await expect(steps.nth(5)).toHaveAttribute('aria-current', 'page');
  });
});

// Autosave runs on its own section (s2) so the tests above keep their text. It saves about 3 s after the last keystroke.
const AUTO_MD = 'Primo paragrafo.\n\nSecondo paragrafo.\n\nTerzo paragrafo.';

async function s2(request: APIRequestContext) {
  return (await request.get(`/api/projects/${bookId}/sections/s2`)).json();
}

async function s2Revisions(request: APIRequestContext): Promise<number> {
  return (await (await request.get(`/api/projects/${bookId}/sections/s2/history`)).json()).length;
}

async function seedAutosave(request: APIRequestContext) {
  const head = await s2(request);
  const put = await request.put(`/api/projects/${bookId}/sections/s2`, { headers: H, data: { markdown: AUTO_MD, baseRevId: head.current?.id ?? null } });
  expect(put.ok(), await put.text()).toBeTruthy();
}

test('autosave stores the text after a pause and keeps the editor open', async ({ page, request }) => {
  await seedAutosave(request);
  const before = await s2Revisions(request);
  await page.goto(`/books/${bookId}/manuscript/s2`);
  await openBlockEditor(page, 1);
  await page.keyboard.type(' AUTO-UNO');
  // Nothing is saved while the author is still typing.
  expect((await s2(request)).current.markdown).not.toContain('AUTO-UNO');
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible({ timeout: 10_000 });
  expect((await s2(request)).current.markdown).toContain('Primo paragrafo. AUTO-UNO');
  await expect(page.locator('.ms-edit .cm-content')).toContainText('AUTO-UNO');
  await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
  await expect(page.getByText('Saving is paused')).toHaveCount(0);
  expect(await s2Revisions(request)).toBe(before + 1);

  // The draft now rests on the saved revision, so the next pause saves on top of it without a conflict.
  await page.keyboard.type(' AUTO-DUE');
  await expect.poll(async () => (await s2(request)).current.markdown, { timeout: 10_000 }).toContain('Primo paragrafo. AUTO-UNO AUTO-DUE');
  await expect(page.getByRole('alert').filter({ hasText: 'The section changed' })).toHaveCount(0);
  expect(await s2Revisions(request)).toBe(before + 2);

  // Ctrl+Enter (Done) still closes the editor, and nothing new is stored because nothing changed.
  await page.keyboard.press('Control+Enter');
  await expect(page.locator('.ms-edit')).toHaveCount(0);
  expect(await s2Revisions(request)).toBe(before + 2);
});

test('leaving a block saves it at once: Escape, then opening another block', async ({ page, request }) => {
  await seedAutosave(request);
  await page.goto(`/books/${bookId}/manuscript/s2`);
  await openBlockEditor(page, 1);
  await page.keyboard.type(' ESC-SAVE');
  await page.keyboard.press('Escape');
  await expect(page.locator('.ms-edit')).toHaveCount(0);
  // Well before the 3 s pause would have fired.
  await expect.poll(async () => (await s2(request)).current.markdown, { timeout: 2_000 }).toContain('Primo paragrafo. ESC-SAVE');

  await openBlockEditor(page, 2);
  await page.keyboard.type(' MOVE-SAVE');
  await page.locator('.ms-block').nth(2).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: /Source of passage 3$/ })).toBeVisible();
  await expect(page.locator('.ms-edit')).toHaveCount(1);
  await expect.poll(async () => (await s2(request)).current.markdown, { timeout: 2_000 }).toContain('Secondo paragrafo. MOVE-SAVE');

  // Closing a block that was not changed stores nothing.
  const before = await s2Revisions(request);
  await page.keyboard.press('Escape');
  await expect(page.locator('.ms-edit')).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await s2Revisions(request)).toBe(before);
});

test('switching to another section saves the open block', async ({ page, request }) => {
  await seedAutosave(request);
  await page.goto(`/books/${bookId}/manuscript/s2`);
  await openBlockEditor(page, 3);
  await page.keyboard.type(' SWITCH-SAVE');
  await page.getByRole('link', { name: /Definizione di limite/ }).first().click();
  await expect(page).toHaveURL(/\/manuscript\/s1/);
  await expect.poll(async () => (await s2(request)).current.markdown, { timeout: 2_000 }).toContain('Terzo paragrafo. SWITCH-SAVE');
  // The saved draft does not wait for the author in the old section.
  await page.getByRole('link', { name: /Limiti notevoli/ }).first().click();
  await expect(page.locator('.ms-block').last()).toContainText('SWITCH-SAVE');
  await expect(page.locator('.ms-edit')).toHaveCount(0);
});

test('an emptied block is not autosaved', async ({ page, request }) => {
  await seedAutosave(request);
  const before = await s2Revisions(request);
  await page.goto(`/books/${bookId}/manuscript/s2`);
  await openBlockEditor(page, 2);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(4_500);
  await expect(page.locator('.ms-edit')).toHaveCount(1);
  expect(await s2Revisions(request)).toBe(before);
  expect((await s2(request)).current.markdown).toContain('Secondo paragrafo.');
});

test('no autosave while the section changed elsewhere', async ({ page, request }) => {
  await seedAutosave(request);
  await page.goto(`/books/${bookId}/manuscript/s2`);
  await openBlockEditor(page, 1);
  await page.keyboard.type(' LOCALE');
  const head = await s2(request);
  const put = await request.put(`/api/projects/${bookId}/sections/s2`, { headers: H, data: { markdown: head.current.markdown + '\n\nQuarto paragrafo.', baseRevId: head.current.id } });
  expect(put.ok(), await put.text()).toBeTruthy();
  const banner = page.getByRole('alert').filter({ hasText: 'The section changed while you were editing' });
  await expect(banner).toBeVisible();
  const before = await s2Revisions(request);
  await page.waitForTimeout(4_500);
  expect(await s2Revisions(request)).toBe(before);
  expect((await s2(request)).current.markdown).not.toContain('LOCALE');
  await expect(page.locator('.ms-edit .cm-content')).toContainText('LOCALE');
  await expect(banner).toBeVisible();
});

/** Block 2 of s2 has a typed draft, then the section is saved by someone else: the notice shows and the draft is unsaved. */
async function draftWithChangedSection(page: Page, request: APIRequestContext) {
  await seedAutosave(request);
  await page.goto(`/books/${bookId}/manuscript/s2`);
  await openBlockEditor(page, 2);
  await page.keyboard.type(' BOZZA-TENUTA');
  const head = await s2(request);
  const put = await request.put(`/api/projects/${bookId}/sections/s2`, { headers: H, data: { markdown: head.current.markdown + '\n\nQuarto paragrafo.', baseRevId: head.current.id } });
  expect(put.ok(), await put.text()).toBeTruthy();
  const banner = page.getByRole('alert').filter({ hasText: 'The section changed while you were editing' });
  await expect(banner).toBeVisible();
  return banner;
}

test('Escape keeps the draft while the section changed elsewhere and moves focus to the notice', async ({ page, request }) => {
  const banner = await draftWithChangedSection(page, request);
  await page.locator('.ms-edit .cm-content').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.ms-edit .cm-content')).toContainText('BOZZA-TENUTA');
  await expect(banner).toBeVisible();
  await expect(banner.getByRole('button', { name: 'Compare' })).toBeFocused();
  expect((await s2(request)).current.markdown).not.toContain('BOZZA-TENUTA');
  // The long reason in the save status does not squeeze the section title into a narrow column.
  expect((await page.locator('#ms-title').boundingBox())!.width).toBeGreaterThan(400);
  // The author still decides: discarding closes the editor.
  await banner.getByRole('button', { name: 'Discard my draft' }).click();
  await expect(page.locator('.ms-edit')).toHaveCount(0);
});

test('opening another block keeps the draft while the section changed elsewhere and moves focus to the notice', async ({ page, request }) => {
  const banner = await draftWithChangedSection(page, request);
  await page.locator('.ms-block').nth(0).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.ms-edit')).toHaveCount(1);
  await expect(page.locator('.ms-edit .cm-content')).toContainText('BOZZA-TENUTA');
  await expect(banner.getByRole('button', { name: 'Compare' })).toBeFocused();
  await banner.getByRole('button', { name: 'Discard my draft' }).click();
  await expect(page.locator('.ms-edit')).toHaveCount(0);
});

test('switching section and coming back keeps the draft while the section changed elsewhere', async ({ page, request }) => {
  const banner = await draftWithChangedSection(page, request);
  await page.getByRole('link', { name: /Definizione di limite/ }).first().click();
  await expect(page).toHaveURL(/\/manuscript\/s1/);
  await page.getByRole('link', { name: /Limiti notevoli/ }).first().click();
  await expect(page).toHaveURL(/\/manuscript\/s2/);
  await expect(page.locator('.ms-edit .cm-content')).toContainText('BOZZA-TENUTA');
  await expect(banner).toBeVisible();
  expect((await s2(request)).current.markdown).not.toContain('BOZZA-TENUTA');
  await banner.getByRole('button', { name: 'Discard my draft' }).click();
});

test('History folds consecutive edits by the author into one row', async ({ page }) => {
  await page.goto(`/books/${bookId}/manuscript/s2`);
  await page.getByRole('link', { name: /^History/ }).click();
  const versions = page.getByRole('list', { name: 'Versions' });
  const toggle = versions.getByRole('button', { name: /earlier edits by you/ });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const folded = await versions.locator('.hi-item').count();
  // The text in the book and the version before it, which Restore must reach, are never folded.
  expect(folded).toBe(2);
  await toggle.click();
  await expect(versions.getByRole('button', { name: 'Hide earlier edits' })).toHaveAttribute('aria-expanded', 'true');
  expect(await versions.locator('.hi-item').count()).toBeGreaterThan(folded);
});

test('an unclosed $$ in a hand edit is reported on its block and does not swallow the blocks after it', async ({ page, request }) => {
  const head = await s2(request);
  const md = 'Primo paragrafo.\n\nSegue $$ x^2 + y\n\nTerzo paragrafo.\n\nQuarto paragrafo.';
  const put = await request.put(`/api/projects/${bookId}/sections/s2`, { headers: H, data: { markdown: md, baseRevId: head.current?.id ?? null } });
  expect(put.ok(), await put.text()).toBeTruthy();
  const view = await put.json();
  const found = view.issues.find((i: { category: string; message: string }) => i.category === 'katex' && /Unclosed/.test(i.message));
  expect(found, JSON.stringify(view.issues)).toBeTruthy();
  expect(found.message).toContain('block 2');

  await page.goto(`/books/${bookId}/manuscript/s2`);
  await expect(page.locator('.ms-block')).toHaveCount(4);
  await expect(page.locator('.ms-block').last()).toContainText('Quarto paragrafo');
  await expect(page.locator('.ms-block').nth(1)).toHaveClass(/ms-block--issue/);
  // The finding shows under its passage without selecting it.
  await expect(page.locator('.ms-block').nth(1).getByRole('region', { name: 'Findings of this passage' })).toContainText(/Unclosed "\$\$"/);
});

test('a new book takes the place of the New book form in the history, and a double Create makes one book', async ({ page, request }) => {
  let posts = 0;
  page.on('request', (r) => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/projects') posts++; });
  const count = async (title: string) => ((await (await request.get('/api/projects', { headers: H })).json()) as { title: string }[]).filter((p) => p.title === title).length;
  await page.goto('/');
  await page.getByRole('link', { name: 'New book' }).first().click();
  await expect(page).toHaveURL(/\/new$/);
  await page.getByLabel('Title', { exact: true }).fill('Libro creato una volta');
  await page.getByLabel('Course or module', { exact: true }).fill('Fisica');
  await page.getByRole('button', { name: 'Create book' }).dblclick();
  await expect(page).toHaveURL(/\/books\/[^/]+\/sources/);
  expect(await count('Libro creato una volta')).toBe(1);
  expect(posts, 'one create request for a double click').toBe(1);
  // Back goes to the books list the author came from, not to the filled form, and Forward returns to the book.
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/books\/[^/]+\/sources/);
  // Reached again, the form starts empty.
  await page.goto('/new');
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('');
  // Enter pressed twice in a field also makes one book.
  await page.getByLabel('Title', { exact: true }).fill('Libro con Invio');
  await page.getByLabel('Course or module', { exact: true }).fill('Fisica');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/books\/[^/]+\/sources/);
  expect(await count('Libro con Invio')).toBe(1);
  expect(posts, 'one create request for a double Enter').toBe(2);
  expect(await count('Libro creato una volta')).toBe(1);
});
