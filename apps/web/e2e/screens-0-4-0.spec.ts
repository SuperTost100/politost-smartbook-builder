// States of the screens built from the 0.4.0 mockup: Setup, Sources, Review, Connections and the Run panel's warnings.
// Every test runs on the in-browser API mock; the tests override only the routes whose answer they need.
import { expect, test, type Page, type Route } from '@playwright/test';
import { DEFAULT_ROUTES, JOBS, ROLE_LABELS, type Role, type RoleRoute } from '@smartbuilder/domain';
import { mockApi, mockData, sourcesStateOf } from './mocks';
import { jobView } from './jobMock';
import type { RunSummary } from '@smartbuilder/domain';

const answer = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

// ---------- Setup ----------

type KeptBook = { book: Record<string, unknown> & { options: Record<string, unknown> }; patches: { options?: Record<string, unknown> }[] };
/** The book as the service keeps it: a PATCH merges its options, and every later GET returns them. Pass `kept` to share one book between pages. */
async function keepBook(page: Page, subject?: string, kept?: KeptBook): Promise<KeptBook> {
  const base = mockData().projects[0];
  const book = kept?.book ?? { ...base, subject: subject ?? base.subject, options: { ...base.options } as Record<string, unknown> };
  const patches: { options?: Record<string, unknown> }[] = kept?.patches ?? [];
  await page.route(/\/api\/projects\/p1$/, (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') {
      const body = req.postDataJSON() as { options?: Record<string, unknown> };
      patches.push(body);
      Object.assign(book, { ...body, options: { ...book.options, ...body.options } });
      for (const [k, v] of Object.entries(book.options)) if (v === null) delete book.options[k]; // the service clears an option patched to null
    }
    return answer(route, book);
  });
  return { book, patches };
}

/** Setup shows one line per group: this opens the ones a test works in. */
async function openLines(page: Page, ...ids: string[]) {
  for (const id of ids) {
    const line = page.locator(`#su-line-${id} > h3 > button`);
    if ((await line.getAttribute('aria-expanded')) === 'false') await line.click();
  }
}

test.describe('Setup', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test('the four options save and come back after a reload', async ({ page }) => {
    const { patches } = await keepBook(page, 'Elettrotecnica');
    await page.goto('/books/p1/settings');
    await openLines(page, 'area', 'content', 'usage');
    const area = page.getByLabel('Kind of course');
    await expect(area).toHaveValue('');
    await expect(area.locator('option:checked')).toHaveText('Automatic (Electronics)');
    await expect(page.getByText('Automatic follows the course and the title')).toBeVisible();

    await area.selectOption('physics');
    await expect(page.getByText('Automatic follows the course and the title')).toHaveCount(0);
    await page.getByRole('radio', { name: /Generous/ }).check();
    await page.getByRole('radio', { name: /European/ }).check();
    await page.getByRole('radio', { name: /Pause until it resets/ }).check();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();

    expect(patches).toHaveLength(1);
    expect(patches[0].options).toMatchObject({ subjectArea: 'physics', figurePolicy: 'generous', circuitSymbols: 'european', noClaudeFallback: true });

    await page.goto('/books/p1/settings');
    await openLines(page, 'area', 'content', 'usage');
    await expect(page.getByLabel('Kind of course')).toHaveValue('physics');
    await expect(page.getByRole('radio', { name: /Generous/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: /European/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: /Pause until it resets/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: /Continue on the fallback model/ })).not.toBeChecked();
  });

  test('a book without an area shows Automatic with the inferred one, and saving keeps it unset', async ({ page }) => {
    const { patches } = await keepBook(page);
    await page.goto('/books/p1/settings');
    await openLines(page, 'area', 'content', 'usage');
    await expect(page.getByLabel('Kind of course')).toHaveValue('');
    await expect(page.getByLabel('Kind of course').locator('option:checked')).toHaveText('Automatic (Mathematics)');
    await expect(page.getByRole('radio', { name: /Where they help/ })).toBeChecked();
    await expect(page.getByRole('radio', { name: /Continue on the fallback model/ })).toBeChecked();
    // Nothing changed, so there is nothing to save.
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await page.getByLabel('Reviewer reads per chapter').fill('3');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();
    expect(patches).toEqual([{ options: { reviewSamples: 3 } }]); // the area is not sent and stays unset
  });

  test('Reviewer reads per chapter refuses anything but a whole number from 1 to 5, and says so at the field', async ({ page }) => {
    const { patches } = await keepBook(page);
    await page.goto('/books/p1/settings');
    await openLines(page, 'usage');
    const field = page.getByLabel('Reviewer reads per chapter');
    const save = page.getByRole('button', { name: 'Save changes' });
    await expect(field).toHaveAttribute('aria-describedby', 'su-samples-hint');
    await expect(page.locator('#su-samples-hint')).toContainText('How many independent reviewer calls');
    for (const text of ['', '2.5', '0', '6']) {
      await field.fill(text);
      await expect(page.getByText('Enter a whole number from 1 to 5.')).toBeVisible();
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toHaveAttribute('aria-describedby', 'su-samples-error su-samples-hint');
      await field.press('Enter');
      await expect(page.getByRole('region', { name: 'Next action' }).getByText('Fix the number that is marked.')).toBeVisible();
    }
    expect(patches).toHaveLength(0);
    // Save with the line closed opens it again and puts the focus on the field.
    await page.locator('#su-line-usage > h3 > button').click();
    await expect(field).toHaveCount(0);
    await save.click();
    await expect(field).toBeFocused();
    expect(patches).toHaveLength(0);
    await field.fill('4');
    await expect(page.getByText('Enter a whole number from 1 to 5.')).toHaveCount(0);
    await field.press('Enter');
    await expect(page.getByText('Setup saved')).toBeVisible();
    expect(patches).toEqual([{ options: { reviewSamples: 4 } }]);
  });

  test('two tabs opened before either saved keep both changes', async ({ page }) => {
    const kept = await keepBook(page);
    const other = await page.context().newPage();
    await mockApi(other);
    await keepBook(other, undefined, kept);
    await page.goto('/books/p1/settings');
    await other.goto('/books/p1/settings');
    await openLines(page, 'readers');
    await openLines(other, 'readers', 'usage');
    await expect(other.getByLabel('Audience')).toHaveValue(String(kept.book.audience));

    await page.getByLabel('Audience').fill('Primo anno TEST');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();

    await other.getByLabel('Reviewer reads per chapter').fill('3');
    await other.getByRole('button', { name: 'Save changes' }).click();
    await expect(other.getByText('Setup saved')).toBeVisible();

    expect(kept.patches).toEqual([{ audience: 'Primo anno TEST' }, { options: { reviewSamples: 3 } }]);
    expect(kept.book.audience).toBe('Primo anno TEST');
    expect(kept.book.options.reviewSamples).toBe(3);
    await other.close();
  });

  test('a field another tab saved since this form loaded is not overwritten without asking', async ({ page }) => {
    const kept = await keepBook(page);
    const other = await page.context().newPage();
    await mockApi(other);
    await keepBook(other, undefined, kept);
    await page.goto('/books/p1/settings');
    await other.goto('/books/p1/settings');
    await openLines(page, 'readers');
    await openLines(other, 'readers');
    await expect(other.getByLabel('Audience')).toHaveValue(String(kept.book.audience));

    await page.getByLabel('Audience').fill('Primo tab');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();

    await other.getByLabel('Audience').fill('Secondo tab');
    await other.getByRole('textbox', { name: 'Goals' }).fill('Orale facoltativo');
    const save = other.getByRole('button', { name: 'Save changes' });
    await save.click();
    const dialog = other.getByRole('dialog', { name: 'This field was saved elsewhere' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('row', { name: /Audience/ })).toHaveText(/Audience\s*Primo tab\s*Secondo tab/);
    expect(kept.patches).toHaveLength(1);

    // Reload takes the saved value for that field only and saves nothing; focus goes back to Save setup.
    await dialog.getByRole('button', { name: 'Reload' }).click();
    await expect(dialog).toBeHidden();
    await expect(save).toBeFocused();
    await expect(other.getByLabel('Audience')).toHaveValue('Primo tab');
    await expect(other.getByRole('textbox', { name: 'Goals' })).toHaveValue('Orale facoltativo');
    expect(kept.patches).toHaveLength(1);

    // Keep mine saves over it.
    await page.goto('/books/p1/settings');
    await openLines(page, 'readers');
    await page.getByLabel('Audience').fill('Terzo valore');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();
    await other.getByLabel('Audience').fill('Mio valore');
    await save.click();
    await dialog.getByRole('button', { name: 'Keep mine' }).click();
    await expect(other.getByText('Setup saved')).toBeVisible();
    expect(kept.patches.at(-1)).toEqual({ audience: 'Mio valore', goals: 'Orale facoltativo' });
    expect(kept.book.audience).toBe('Mio valore');
    await other.close();
  });

  test('text typed while the stored book is read is kept, in a field another tab also saved', async ({ page }) => {
    const kept = await keepBook(page);
    const other = await page.context().newPage();
    await mockApi(other);
    await keepBook(other, undefined, kept);
    await page.goto('/books/p1/settings');
    await other.goto('/books/p1/settings');
    await openLines(page, 'title', 'readers');
    await openLines(other, 'title', 'readers');
    await expect(other.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(String(kept.book.title));

    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Titolo dal primo tab');
    await page.getByRole('textbox', { name: 'Goals' }).fill('Obiettivi dal primo tab');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();

    // The read before the save is slow, and the author types into Goals while it runs.
    let reads = 0;
    await other.route(/\/api\/projects\/p1$/, async (route) => {
      if (route.request().method() === 'GET' && ++reads === 1) await new Promise((r) => setTimeout(r, 600));
      return route.fallback();
    });
    await other.getByRole('textbox', { name: 'Title', exact: true }).fill('Titolo dal secondo tab');
    await other.getByRole('button', { name: 'Save changes' }).click();
    await other.getByRole('textbox', { name: 'Goals' }).fill('Scritto durante la lettura');
    const dialog = other.getByRole('dialog', { name: 'This field was saved elsewhere' });
    await expect(dialog).toBeVisible();
    await expect(other.getByRole('textbox', { name: 'Goals' })).toHaveValue('Scritto durante la lettura');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(other.getByRole('textbox', { name: 'Goals' })).toHaveValue('Scritto durante la lettura');
    expect(kept.patches).toHaveLength(1);
    await other.close();
  });

  test('one tab that saves the same field twice gets no conflict and stays on Setup', async ({ page }) => {
    const kept = await keepBook(page);
    await page.goto('/books/p1/settings');
    await openLines(page, 'readers');
    const goals = page.getByRole('textbox', { name: 'Goals' });
    const save = page.getByRole('button', { name: 'Save changes' });
    await goals.fill('Primo salvataggio');
    await save.click();
    await expect(save).toBeDisabled();
    await expect(page).toHaveURL(/\/settings$/);
    await goals.fill('Secondo salvataggio');
    await save.click();
    await expect(save).toBeDisabled();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(kept.patches).toEqual([{ goals: 'Primo salvataggio' }, { goals: 'Secondo salvataggio' }]);
  });

  test('a field both tabs saved with the same value is no conflict and is not sent again', async ({ page }) => {
    const kept = await keepBook(page);
    const other = await page.context().newPage();
    await mockApi(other);
    await keepBook(other, undefined, kept);
    await page.goto('/books/p1/settings');
    await other.goto('/books/p1/settings');
    await openLines(page, 'readers');
    await openLines(other, 'readers');
    await expect(other.getByLabel('Audience')).toHaveValue(String(kept.book.audience));
    await page.getByLabel('Audience').fill('identical again');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();
    await other.getByLabel('Audience').fill('identical again');
    await other.getByRole('textbox', { name: 'Goals' }).fill('Solo gli obiettivi');
    await other.getByRole('button', { name: 'Save changes' }).click();
    await expect(other.getByText('Setup saved')).toBeVisible();
    expect(kept.patches).toEqual([{ audience: 'identical again' }, { goals: 'Solo gli obiettivi' }]);
    await other.close();
  });

  test('the inferred area can be pinned, and Automatic takes the pin away', async ({ page }) => {
    const { book, patches } = await keepBook(page);
    await page.goto('/books/p1/settings');
    await openLines(page, 'area');
    const area = page.getByLabel('Kind of course');
    await expect(area.locator('option:checked')).toHaveText('Automatic (Mathematics)');
    await area.selectOption('mathematics'); // the area Automatic shows: choosing it saves it
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();
    expect(patches[0].options).toMatchObject({ subjectArea: 'mathematics' });
    expect(book.options.subjectArea).toBe('mathematics');

    await page.goto('/books/p1/settings');
    await openLines(page, 'area');
    await expect(area).toHaveValue('mathematics');
    await area.selectOption('');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();
    expect(patches[1].options).toMatchObject({ subjectArea: null });
    expect(book.options.subjectArea).toBeUndefined();
  });

  test('circuit symbols are offered for electronics and physics and hidden for mathematics', async ({ page }) => {
    await keepBook(page);
    await page.goto('/books/p1/settings');
    await openLines(page, 'area', 'content');
    await expect(page.getByLabel('Kind of course').locator('option:checked')).toHaveText('Automatic (Mathematics)');
    await expect(page.getByRole('radiogroup', { name: 'Circuit symbols' })).toHaveCount(0);
    for (const [area, shown] of [['electronics', true], ['physics', true], ['chemistry', false], ['mechanics', false]] as const) {
      await page.getByLabel('Kind of course').selectOption(area);
      await expect(page.getByRole('radiogroup', { name: 'Circuit symbols' })).toHaveCount(shown ? 1 : 0);
    }
    await page.getByLabel('Kind of course').selectOption('electronics');
    await expect(page.getByRole('radio', { name: /American/ })).toBeChecked();
    await expect(page.locator('.su-sym svg')).toHaveCount(2);
  });

  test('what the area sets is read from the profile table', async ({ page }) => {
    await keepBook(page);
    await page.goto('/books/p1/settings');
    await openLines(page, 'area');
    const effects = page.getByRole('term').filter({ hasText: 'Figure kinds' }).locator('..');
    await expect(effects).toContainText('Function plots');
    await expect(effects).not.toContainText('Molecule structures');
    await page.getByLabel('Kind of course').selectOption('chemistry');
    await expect(effects).toContainText('Function plots, molecule structures, energy-level diagrams, orbital boxes, electrochemical cells, periodic table highlights, drawings (circuits, diagrams, sketches), photos');
    await expect(effects).toContainText('Notation hints');
    await expect(effects).toContainText('How to write species, charges, states of matter');
    await expect(effects).not.toContainText('Exam papers');
  });

  test('the figure options are disabled while figures are off', async ({ page }) => {
    await keepBook(page, 'Elettrotecnica');
    await page.goto('/books/p1/settings');
    await openLines(page, 'content');
    await expect(page.getByRole('radio', { name: /Generous/ })).toBeEnabled();
    const figures = page.locator('label.ui-switch', { hasText: 'Figures' });
    await figures.click(); // the switch hides its checkbox behind the track, so a click on the label turns it
    await expect(page.getByRole('radio', { name: /Generous/ })).toBeDisabled();
    await expect(page.getByRole('radio', { name: /European/ })).toBeDisabled();
    await figures.click();
    await expect(page.getByRole('radio', { name: /Generous/ })).toBeEnabled();
  });

  test('the usage-limit choice and Connections agree', async ({ page }) => {
    await page.goto('/books/p1/settings');
    await openLines(page, 'usage');
    await expect(page.getByText('the jobs that start on Claude never use their fallback for this book')).toBeVisible();
    await expect(page.getByText('Any other failure, such as a timeout, is retried and then stops the task.')).toBeVisible();
    await page.goto('/connections');
    await expect(page.getByText('A book set to pause when Claude runs out never uses the second model of a step that starts on Claude.')).toBeVisible();
  });

  test('the setup page works from the keyboard and does not overflow at 390 px', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await keepBook(page, 'Elettrotecnica');
    await page.goto('/books/p1/settings');
    await openLines(page, 'content');
    await page.getByRole('radio', { name: /Where they help/ }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', { name: /Generous/ })).toBeChecked();
    await noOverflow(page);
  });

  test('each line says its values, a closed line keeps what was typed, and leaving asks first', async ({ page }) => {
    const { patches } = await keepBook(page);
    await page.goto('/books/p1/settings');
    const exam = page.locator('#su-line-exam');
    await expect(exam).toContainText('Not filled in');
    await openLines(page, 'exam');
    await exam.getByLabel('Oral', { exact: true }).check();
    await exam.getByLabel('Anything else about the exam (optional)').fill('Un caso di studio');
    await expect(exam).toContainText('Oral, with a note');
    await expect(exam).toContainText('Unsaved changes');
    // Another line opens and this one closes: nothing is lost.
    await openLines(page, 'title');
    await exam.locator('> h3 > button').click();
    await openLines(page, 'exam');
    await expect(exam.getByLabel('Anything else about the exam (optional)')).toHaveValue('Un caso di studio');

    await page.getByRole('link', { name: 'All books', exact: true }).click();
    const leave = page.getByRole('dialog', { name: 'Leave without saving?' });
    await leave.getByRole('button', { name: 'Stay' }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();
    expect(patches).toEqual([{ options: { examKinds: ['oral'], examNotes: 'Un caso di studio' } }]);
    await expect(exam).not.toContainText('Unsaved changes');

    await openLines(page, 'title');
    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('Scartato');
    await page.getByRole('button', { name: 'Discard changes' }).click();
    await expect(page.getByRole('textbox', { name: 'Title', exact: true })).not.toHaveValue('Scartato');
    await page.getByRole('link', { name: 'All books', exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
  });

});

// ---------- Sources ----------

const resource = (over: Record<string, unknown>) => ({ ...mockData().resources[0], status: 'ready', ...over });
const examOk = resource({ id: 'rsOk', role: 'exams', filename: 'Temi_desame_2019-2023.pdf', pageCount: 96, size: 11_500_000, splitSessions: 14, splitQuestions: 63, splitWarning: null });
const examBad = (over: Record<string, unknown> = {}) => resource({ id: 'rsBad', role: 'exams', filename: 'esami-2024.pdf', pageCount: 28, size: 3_100_000, splitSessions: 1, splitQuestions: 0, splitWarning: 'no_questions', ...over });
const aiRun = (status: string, warnings: unknown[] = []) => ({ id: 'r7', projectId: 'p1', kind: 'prepare', status, createdAt: ago(1), finishedAt: status === 'running' ? null : ago(0), counts: status === 'running' ? { running: 1 } : { succeeded: 3 }, waiting: null, warnings });

test.describe('Questions: one question open', () => {
  test('on a phone it is a screen of its own with focus on its heading, and Back to the list goes back to its line', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 });
    await mockApi(page);
    await page.goto('/books/p1/practice?tab=exam&origin=authentic');
    await page.locator('.pr-row').nth(1).click();
    const heading = page.locator('.pr-panel h2');
    await expect(heading).toBeFocused();
    await expect.poll(() => heading.evaluate((h) => { const r = h.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })).toBe(true);
    await expect(page.locator('.pr-row')).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to the list' }).first().click();
    await expect(page.locator('.pr-row').nth(1)).toBeFocused();
  });

  test('at 1440 px it opens beside the list, and Previous and Next stay inside the filter', async ({ page }) => {
    await mockApi(page);
    await page.goto('/books/p1/practice?tab=exam&origin=authentic');
    await page.locator('.pr-row').nth(0).click();
    await expect(page.locator('.pr-panel h2')).toBeFocused();
    await expect(page.locator('.pr-row[aria-current="true"]')).toContainText('X2023-1');
    await expect(page.locator('.pr-panel')).toContainText('1 of 2 in');
    const next = page.locator('.pr-panel').getByRole('button', { name: 'Next question' });
    await next.click();
    await expect(page).toHaveURL(/q=q2/);
    await expect(page.locator('.pr-panel')).toContainText('2 of 2 in');
    await expect(next).toBeFocused();
    await expect(next).toHaveAttribute('aria-disabled', 'true');
  });

  test('unsaved text holds back a move to another question until the author answers', async ({ page }) => {
    await mockApi(page);
    await page.goto('/books/p1/practice?tab=exam&origin=authentic&q=q1');
    await page.locator('.pr-panel .cm-content').click();
    await page.keyboard.type('Nuovo ');
    await page.locator('.pr-row').nth(1).click();
    const ask = page.getByRole('dialog', { name: 'Leave without saving?' });
    await ask.getByRole('button', { name: 'Go on editing' }).click();
    await expect(page).toHaveURL(/q=q1/);
    await expect(page.locator('.pr-panel .cm-content')).toContainText('Nuovo');
    await page.locator('.pr-row').nth(1).click();
    await ask.getByRole('button', { name: 'Leave without saving' }).click();
    await expect(page).toHaveURL(/q=q2/);
  });
});

test.describe('Questions: read again with AI', () => {
  test('the filter says what it sends and sends the whole filter; one question sends only itself', async ({ page }) => {
    await mockApi(page, { garbled: ['q1', 'q2'] });
    const sent: unknown[] = [];
    await page.route(/\/questions\/read-again$/, (route) => { sent.push(route.request().postDataJSON()); return route.fallback(); });
    await page.goto('/books/p1/practice?tab=exam');
    await page.getByRole('button', { name: /Text looks garbled/ }).click();
    await expect(page).toHaveURL(/need=garbled/);
    const next = page.getByRole('region', { name: 'Next action' });
    await expect(next).toContainText('sends 2 pages, from 1 file, and the text read from them, to');
    await next.getByRole('button', { name: 'Read these 2 again with AI' }).click();
    await expect.poll(() => sent).toEqual([{ filter: { kind: 'exam', need: 'garbled' } }]);
    await page.locator('.pr-row').first().click();
    await page.locator('.pr-panel').getByRole('button', { name: 'Read again with AI' }).click();
    await expect.poll(() => sent[1]).toEqual({ questionIds: ['q1'] });
  });

  test('what the AI changed shows before and after, and Undo and Keep answer for the question', async ({ page }) => {
    await mockApi(page);
    const change = { id: 'ch1', projectId: 'p1', nodeId: 'c1', questionId: 'q1', reason: 'read-again', runId: 'r1', issueIds: [], model: null, before: 'Vale x2.', after: 'Vale $x^2$.', field: 'statement', block: null, state: 'new', createdAt: ago(3) };
    let items = [change];
    let sent: unknown = null;
    await page.route(/\/changes(\?.*)?$/, (route) => answer(route, { total: items.length, items }));
    await page.route(/\/changes\/decide$/, (route) => { sent = route.request().postDataJSON(); items = []; return answer(route, { done: ['ch1'], refused: [] }); });
    await page.goto('/books/p1/practice?tab=exam&q=q1');
    const card = page.getByRole('region', { name: 'Changed by AI' });
    await expect(card).toContainText('Vale x2.');
    await expect(card.locator('.katex')).toHaveCount(1);
    await card.getByRole('button', { name: 'Undo' }).click();
    await expect(card).toHaveCount(0);
    expect(sent).toEqual({ action: 'undo', ids: ['ch1'] });
  });
});

/** A mocked question with a solution, so only what the test adds needs a look. */
const asked = (id: string, over: Record<string, unknown> = {}) => ({ id, projectId: 'p1', kind: 'exam', origin: 'authentic', resourceId: 'rs2', pageFrom: 1, pageTo: 1, examGroup: 'Esame di giugno', examDate: null, number: id, statement: `Testo di ${id}.`, hint: '', solution: 'Vale 1.', difficulty: 'medio', topicIds: ['t2'], chapterId: 'c1', status: 'draft', checks: [], rev: 1, createdAt: ago(900), updatedAt: ago(900), ...over });
/** Holds an answer back until the test lets it go. */
const gate = () => { let open!: () => void; const wait = new Promise<void>((r) => { open = r; }); return { wait, open: () => open() }; };

test.describe('Questions: nothing is lost, hidden or sent by mistake', () => {
  test('what is typed while a save is on its way stays in the editor, and the next save sends it', async ({ page }) => {
    await mockApi(page, { questions: [asked('q1')] });
    const held = gate();
    const sent: { rev: number; statement: string }[] = [];
    await page.route(/\/api\/questions\/q1$/, async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      const body = route.request().postDataJSON() as { rev: number; statement: string };
      sent.push(body);
      if (sent.length === 1) await held.wait;
      await answer(route, { ...asked('q1'), statement: body.statement, rev: body.rev + 1 });
    });
    await page.goto('/books/p1/practice?tab=exam&q=q1');
    const editor = page.locator('.pr-panel .cm-content');
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' Primo.');
    await page.keyboard.press('Control+Enter');
    await expect.poll(() => sent.length).toBe(1);
    await page.keyboard.type(' Secondo.');
    // Nothing to go back to until the save has answered.
    await expect(page.getByRole('button', { name: 'Discard my changes' })).toHaveAttribute('aria-disabled', 'true');
    held.open();
    await expect(page.getByText('Question saved')).toBeVisible();
    await expect(editor).toContainText('Testo di q1. Primo. Secondo.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect.poll(() => sent[1]).toMatchObject({ rev: 2, statement: 'Testo di q1. Primo. Secondo.' });
  });

  test('while a new filter loads, nothing offers to read the questions of the old one', async ({ page }) => {
    await mockApi(page, { garbled: ['q1', 'q2'], questions: [asked('q1', { statement: 'Vale x2.' }), asked('q2', { statement: 'Calcolare x3.' })] });
    const held = gate();
    let hold = false;
    await page.route(/\/questions\/list\?/, async (route) => { if (hold && !route.request().url().includes('search=')) await held.wait; await route.fallback(); });
    await page.goto('/books/p1/practice?tab=exam&need=garbled&search=Calcolare');
    const next = page.getByRole('region', { name: 'Next action' });
    await expect(next.getByRole('button', { name: 'Read this one again with AI' })).toBeVisible();
    hold = true;
    await page.getByRole('searchbox', { name: 'Search the questions' }).fill('');
    await expect(page).not.toHaveURL(/search=/);
    await expect(page.getByRole('button', { name: /again with AI/ })).toHaveCount(0);
    held.open();
    await expect(next.getByRole('button', { name: 'Read these 2 again with AI' })).toBeVisible();
  });

  test('a link to a question of another book says so and shows no editor', async ({ page }) => {
    await mockApi(page, { questions: [asked('q1', { projectId: 'p9' })] });
    // The service refuses a question of another book than the one that asks.
    await page.route(/\/api\/questions\/q1\?/, (route) => {
      const book = new URL(route.request().url()).searchParams.get('project');
      return book && book !== 'p9' ? answer(route, { error: { code: 'not_found', message: 'This question is not in this book.' } }, 404) : route.fallback();
    });
    await page.goto('/books/p1/practice?q=q1');
    await expect(page.getByRole('alert')).toHaveText('This question is not in this book.');
    await expect(page.locator('.pr-panel .cm-content')).toHaveCount(0);
    await expect(page.getByLabel('Loading questions')).toHaveCount(0);
    await page.getByRole('button', { name: 'Close the question' }).click();
    await expect(page).not.toHaveURL(/q=q1/);
  });

  test('a link to the garbled questions opens the tab that has them', async ({ page }) => {
    await mockApi(page, { garbled: ['q1'], questions: [asked('q1'), asked('e1', { kind: 'exercise' })] });
    await page.goto('/books/p1/practice?need=garbled');
    await expect(page.locator('.pr-listhead h2')).toHaveText('1 exam question looks garbled');
    await expect(page.getByRole('tab', { name: /Exam practice/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/tab=exam/);
    await expect(page.getByText(/Also in/)).toHaveCount(0);
  });

  test('when both tabs have garbled questions, the list says how many are in the other one', async ({ page }) => {
    await mockApi(page, { garbled: ['q1', 'e1'], questions: [asked('q1'), asked('e1', { kind: 'exercise' })] });
    await page.goto('/books/p1/practice?need=garbled');
    await expect(page.locator('.pr-listhead h2')).toHaveText('1 exercise looks garbled');
    await expect(page.getByText('Also in Exam practice: 1 exam question looks garbled.')).toBeVisible();
    await page.getByRole('button', { name: 'See it' }).click();
    await expect(page.locator('.pr-listhead h2')).toHaveText('1 exam question looks garbled');
    await expect(page.getByText('Also in Exercises: 1 exercise looks garbled.')).toBeVisible();
  });

  test('every model that can get the text is named, once', async ({ page }) => {
    await mockApi(page, { garbled: ['q1'], questions: [asked('q1')] });
    const to = (provider: string, model: string, fallback?: [string, string]) => ({ primary: { provider, model }, ...(fallback ? { fallback: { provider: fallback[0], model: fallback[1] } } : {}) });
    await page.route('**/api/settings', (route) => answer(route, { routes: {
      vision: to('codex', 'gpt-6-sol'), bulk: to('claude', 'claude-sonnet-5'), exercises: to('claude', 'claude-opus-5-5'), editor: to('claude', 'claude-sonnet-5'),
      checker: to('codex', 'gpt-6-luna'), reviewer: to('antigravity', 'neon', ['claude', 'claude-haiku']),
    } }));
    await page.goto('/books/p1/practice?tab=exam&q=q1');
    const send = page.locator('.pr-panel').getByText(/^Read again with AI: sends|Sends 1 page/).first();
    for (const name of ['GPT-6 Sol', 'Sonnet 5', 'Opus 5.5', 'gpt-6-luna', 'neon', 'claude-haiku']) await expect.poll(async () => (await send.textContent())!.split(name).length - 1, { message: name }).toBe(1);
  });

  test('the page of a list goes back when the list gets shorter', async ({ page }) => {
    const questions = Array.from({ length: 26 }, (_, i) => asked(`q${i + 1}`));
    const garbled = questions.map((q) => q.id);
    await mockApi(page, { garbled, questions });
    await page.route(/\/api\/questions\/q26$/, (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      garbled.splice(garbled.indexOf('q26'), 1);
      return answer(route, { ...questions[25], rev: 2 });
    });
    await page.goto('/books/p1/practice?tab=exam&need=garbled&page=2');
    await page.locator('.pr-row').click();
    await page.getByRole('button', { name: 'Mark as verified' }).click();
    await expect(page.getByText('Marked as verified')).toBeVisible();
    await page.getByRole('button', { name: 'Close the question' }).click();
    await expect(page.locator('.pr-row')).toHaveCount(25);
    await expect(page).not.toHaveURL(/page=2/);
  });

  test('no second question is created while the open one has unsaved text', async ({ page }) => {
    await mockApi(page, { questions: [asked('q1')] });
    let posts = 0;
    await page.route(/\/api\/projects\/p1\/questions$/, (route) => (route.request().method() === 'POST' ? (posts++, answer(route, asked('q2'), 201)) : route.fallback()));
    await page.goto('/books/p1/practice?tab=exam&q=q1');
    await page.locator('.pr-panel .cm-content').click();
    await page.keyboard.type('Nuovo ');
    const add = page.getByRole('button', { name: 'Add exam question' });
    await expect(add).toHaveAttribute('aria-disabled', 'true');
    await add.click({ force: true });
    await expect(page.getByText('Save or discard your changes to this question first.')).toBeVisible();
    expect(posts).toBe(0);
    await page.getByRole('button', { name: 'Discard my changes' }).click();
    await add.click();
    await expect(page).toHaveURL(/q=q2/);
    expect(posts).toBe(1);
  });
});

test.describe('Sources: exam split warning', () => {
  /** The resources list the way the service would keep it, so a role change or a finished split shows up on the next fetch. */
  async function keepResources(page: Page, rows: Record<string, unknown>[]) {
    const state = { rows, patches: [] as { rid: string; body: Record<string, unknown> }[], splits: 0, run: null as null | { summary: unknown } };
    await page.route(/\/api\/projects\/p1\/resources$/, (route) => answer(route, state.rows));
    await page.route(/\/api\/projects\/p1\/sources\/state$/, (route) => answer(route, sourcesStateOf(state.rows, () => [], [], { mapRun: state.run?.summary ?? null })));
    await page.route(/\/api\/resources\/(\w+)$/, (route) => {
      const req = route.request();
      if (req.method() !== 'PATCH') return route.fallback();
      const rid = /\/api\/resources\/(\w+)$/.exec(req.url())![1];
      const body = req.postDataJSON() as Record<string, unknown>;
      state.patches.push({ rid, body });
      state.rows = state.rows.map((r) => {
        if (r.id !== rid) return r;
        const next = { ...r, ...body };
        // The service reports a split only under the role it was made for.
        return body.role === 'exams' ? { ...next, splitSessions: 1, splitQuestions: 0, splitWarning: 'no_questions' } : body.role ? { ...next, splitSessions: null, splitQuestions: null, splitWarning: null } : next;
      });
      return answer(route, state.rows.find((r) => r.id === rid));
    });
    return state;
  }
  test.beforeEach(async ({ page }) => { await mockApi(page); });
  const needs = (page: Page) => page.getByRole('list', { name: 'Files that need you' }).getByRole('listitem');

  test('a good split shows its counts and a bad one shows the warning with both actions', async ({ page }) => {
    await keepResources(page, [examOk, examBad(), resource({ id: 'rsMd', role: 'mixed', filename: 'lab.md', kind: 'md' })]);
    await page.goto('/books/p1/sources');
    const ok = page.getByRole('listitem').filter({ hasText: 'Temi_desame_2019-2023.pdf' });
    await expect(ok.getByText('14 sessions · 63 questions found')).toBeVisible();
    await expect(ok.getByRole('alert')).toHaveCount(0);
    const bad = needs(page).filter({ hasText: 'esami-2024.pdf' });
    const warning = bad.getByRole('alert');
    await expect(warning).toContainText('1 session and 0 questions found in esami-2024.pdf');
    await expect(warning).toContainText('No question was split out of this one');
    await expect(warning.getByRole('button', { name: 'Split with AI' })).toBeEnabled();
    await expect(warning.getByRole('button', { name: 'Mark as not an exam' })).toBeEnabled();
    // The two other kinds of warning say what happened in their own words.
    await expect(page.getByRole('listitem').filter({ hasText: 'lab.md' }).getByRole('alert')).toHaveCount(0);
  });

  test('each warning kind is explained in plain words', async ({ page }) => {
    await keepResources(page, [examBad({ splitWarning: 'no_heading', splitSessions: 1, splitQuestions: 12 }), examBad({ id: 'rsThin', filename: 'thin.pdf', splitWarning: 'thin_sessions', splitSessions: 5, splitQuestions: 5 })]);
    await page.goto('/books/p1/sources');
    await expect(page.getByRole('alert').first()).toContainText('1 session and 12 questions found in esami-2024.pdf');
    await expect(page.getByRole('alert').first()).toContainText('no session heading, so the whole file counts as one session');
    await expect(page.getByRole('alert').nth(1)).toContainText('5 sessions and 5 questions found in thin.pdf');
    await expect(page.getByRole('alert').nth(1)).toContainText('Every session has at most one question');
  });

  const splitTask = (over: Record<string, unknown> = {}) => ({ id: 'tk7', runId: 'r7', kind: 'resource.split', label: 'Split esami-2024.pdf with AI', state: 'running', attempts: 1, provider: 'codex', error: null, waitReason: null, resourceId: 'rsBad', applied: null, startedAt: ago(1), finishedAt: null, ...over });
  const NOT_APPLIED = 'The AI split of esami-2024.pdf was not applied. The solution of exercise 2 of "Esame del 12 febbraio 2024" does not start with the line the model quoted on page 9, or it comes before the exercise.';
  /** The newest Map topics run as the service lists it, and its tasks. A test changes `run.summary` and `run.tasks` to move the run on. */
  async function keepRun(page: Page, state: { run: null | { summary: unknown } }, summary: ReturnType<typeof aiRun> | null, tasks: unknown[] = []) {
    const run = { summary, tasks, detailFetches: 0 };
    state.run = run;
    await page.route(/\/api\/projects\/p1\/runs$/, (route) => answer(route, run.summary ? [run.summary] : []));
    await page.route(/\/api\/runs\/r7$/, (route) => { run.detailFetches++; return answer(route, { ...run.summary, tasks: run.tasks, usage: [] }); });
    return run;
  }

  test('Split with AI shows the run, and an answer the service did not accept leaves the warning with its reason', async ({ page }) => {
    const state = await keepResources(page, [examBad()]);
    const run = await keepRun(page, state, null);
    await page.route(/\/api\/resources\/rsBad\/split$/, (route) => { state.splits++; run.summary = aiRun('running'); run.tasks = [splitTask()]; return answer(route, run.summary); });
    await page.goto('/books/p1/sources');
    await page.getByRole('button', { name: 'Split with AI' }).click();
    const busy = page.getByRole('status').filter({ hasText: 'Splitting esami-2024.pdf with AI' });
    await expect(busy).toBeVisible();
    await expect(busy.getByRole('link', { name: 'Open the job' })).toHaveAttribute('href', '/books/p1/run/r7');
    await expect(page.getByRole('button', { name: 'Split with AI' })).toHaveCount(0);

    // The run finishes: the split task says it did not apply, and the run summary carries the reason.
    run.summary = aiRun('completed', [{ taskId: 'tk7', label: 'Split esami-2024.pdf with AI', message: NOT_APPLIED }]);
    run.tasks = [splitTask({ state: 'succeeded', applied: false, finishedAt: ago(0) })];
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('The AI split of esami-2024.pdf was not applied.', { timeout: 15_000 });
    await expect(alert).toContainText('The file keeps the split it had.');
    await expect(alert).toContainText('1 session and 0 questions found in esami-2024.pdf');
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(state.splits).toBe(1);
  });

  test('a split the service accepted replaces the warning with the counts', async ({ page }) => {
    const state = await keepResources(page, [examBad()]);
    const run = await keepRun(page, state, null);
    await page.route(/\/api\/resources\/rsBad\/split$/, (route) => { run.summary = aiRun('running'); run.tasks = [splitTask()]; return answer(route, run.summary); });
    await page.goto('/books/p1/sources');
    await page.getByRole('button', { name: 'Split with AI' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Splitting esami-2024.pdf with AI' })).toBeVisible();
    // The new split is stored by the time the task is done.
    state.rows = [examBad({ splitSessions: 9, splitQuestions: 41, splitWarning: null })];
    run.summary = aiRun('completed');
    run.tasks = [splitTask({ state: 'succeeded', applied: true, finishedAt: ago(0) })];
    await expect(page.getByText('esami-2024.pdf was split with AI')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('9 sessions · 41 questions found')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('the row finds its split again after the page is left and opened again', async ({ page }) => {
    const state = await keepResources(page, [examBad()]);
    const run = await keepRun(page, state, aiRun('running'), [splitTask(), splitTask({ id: 'tk8', kind: 'resource.questions', label: 'Split other.pdf into questions', resourceId: 'rsOther', state: 'queued' })]);
    await page.goto('/books/p1/sources');
    // No component state knows about this run: the row reads it from the project's runs and their tasks.
    const busy = page.getByRole('status').filter({ hasText: 'Splitting esami-2024.pdf with AI' });
    await expect(busy).toBeVisible();
    await expect(page.getByRole('button', { name: 'Split with AI' })).toHaveCount(0);
    await busy.getByRole('link', { name: 'Open the job' }).click();
    await expect(page).toHaveURL(/\/books\/p1\/run\/r7$/);
    run.summary = aiRun('completed', [{ taskId: 'tk7', label: 'Split esami-2024.pdf with AI', message: NOT_APPLIED }]);
    run.tasks = [splitTask({ state: 'succeeded', applied: false, finishedAt: ago(0) })];
    await page.goto('/books/p1/sources');
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('The AI split of esami-2024.pdf was not applied.');
    await expect(alert).toContainText('The file keeps the split it had.');
  });

  test('the split actions wait until the row knows whether a split is running', async ({ page }) => {
    const state = await keepResources(page, [examBad()]);
    state.run = { summary: aiRun('running') };
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    await page.route(/\/api\/runs\/r7$/, async (route) => { await held; return answer(route, { ...aiRun('running'), tasks: [splitTask()], usage: [] }); });
    await page.goto('/books/p1/sources');
    // The tasks of the job have not arrived yet, so a split may already be under way: the actions are there but cannot be used.
    await expect(page.getByRole('button', { name: 'Split with AI' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Mark as not an exam' })).toBeDisabled();
    release();
    await expect(page.getByRole('status').filter({ hasText: 'Splitting esami-2024.pdf with AI' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Split with AI' })).toHaveCount(0);
  });

  test('a run that fails after a split that was applied says so, and does not say the old split was kept', async ({ page }) => {
    // The split task replaced the questions and left no warning, then the topic map failed.
    const state = await keepResources(page, [examOk, examBad({ splitSessions: 9, splitQuestions: 41, splitWarning: null })]);
    await keepRun(page, state, aiRun('failed'), [splitTask({ state: 'succeeded', applied: true, finishedAt: ago(1) }), splitTask({ id: 'tk9', kind: 'topics.map', label: 'Map the topics', resourceId: null, state: 'failed' })]);
    await page.goto('/books/p1/sources');
    await page.getByRole('button', { name: /^esami-2024\.pdf/ }).click();
    const note = page.getByRole('listitem').filter({ hasText: 'esami-2024.pdf' }).getByRole('alert');
    await expect(note).toContainText('The new split was saved, but the job failed afterwards, so the topics may not use it yet.');
    await expect(note).not.toContainText('keeps the split it had');
    await expect(note.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  });

  test('a split task that failed or was cancelled leaves the old split and offers another try', async ({ page }) => {
    const state = await keepResources(page, [examBad()]);
    const run = await keepRun(page, state, aiRun('failed'), [splitTask({ state: 'failed', error: { message: 'The model answered with text that is not valid.' } })]);
    await page.goto('/books/p1/sources');
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('The split with AI failed, so the file keeps the split it had. The model answered with text that is not valid.');
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeEnabled();
    run.summary = aiRun('cancelled');
    run.tasks = [splitTask({ state: 'cancelled' })];
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('The split with AI was cancelled, so the file keeps the split it had.');
  });

  test('an excluded file with an empty split does not get the green check', async ({ page }) => {
    await keepResources(page, [resource({ id: 'rsOut', role: 'exams', filename: 'fuori.pdf', included: false, splitSessions: 1, splitQuestions: 0, splitWarning: null })]);
    await page.goto('/books/p1/sources');
    const row = page.getByRole('listitem').filter({ hasText: 'fuori.pdf' });
    await expect(row).toBeVisible();
    await expect(row.getByText(/questions? found/)).toHaveCount(0);
  });

  test('a refusal while Map topics runs is shown in the row and the file keeps its warning', async ({ page }) => {
    await keepResources(page, [examBad()]);
    await page.route(/\/api\/resources\/rsBad\/split$/, (route) => answer(route, { error: { code: 'prepare_running', message: 'Map topics is running. Split this file when it has finished.', action: 'Wait for the run to finish, or open it from the Run panel.' } }, 409));
    await page.goto('/books/p1/sources');
    await page.getByRole('button', { name: 'Split with AI' }).click();
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Map topics is running. Split this file when it has finished. Wait for the run to finish');
    await expect(alert).toContainText('1 session and 0 questions found');
    await expect(alert.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  test('a refusal because questions were worked on says so', async ({ page }) => {
    await keepResources(page, [examBad()]);
    await page.route(/\/api\/resources\/rsBad\/split$/, (route) => answer(route, { error: { code: 'questions_in_use', message: 'Some questions of this source were edited or checked already, and a new split would replace them.', action: 'Delete those questions first, or keep the split as it is.' } }, 409));
    await page.goto('/books/p1/sources');
    await page.getByRole('button', { name: 'Split with AI' }).click();
    await expect(page.getByRole('alert')).toContainText('Some questions of this source were edited or checked already');
  });

  test('Mark as not an exam changes the role to Theory, the one role whose questions stop counting, and Undo brings the warning back', async ({ page }) => {
    const state = await keepResources(page, [examBad()]);
    await page.goto('/books/p1/sources');
    await needs(page).getByRole('button', { name: /^See the/ }).or(needs(page).getByRole('button', { name: 'Open the file' })).click();
    await page.getByRole('button', { name: 'Mark as not an exam' }).click();
    const note = page.getByRole('status').filter({ hasText: 'Marked as not an exam' });
    await expect(note).toContainText('The role is now Theory, so the questions of this file no longer count as exam questions');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByLabel('Role of esami-2024.pdf')).toHaveValue('theory');
    expect(state.patches).toEqual([{ rid: 'rsBad', body: { role: 'theory' } }]);
    await note.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('alert')).toContainText('1 session and 0 questions found');
    await expect(page.getByLabel('Role of esami-2024.pdf')).toHaveValue('exams');
  });

  test('the warning row fits a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await keepResources(page, [examOk, examBad()]);
    await page.goto('/books/p1/sources');
    await expect(page.getByRole('alert')).toBeVisible();
    await noOverflow(page);
  });
});

test.describe('Sources: AI work waits for a button that says what it sends', () => {
  const deck = resource({ id: 'rsDeck', filename: 'lezione-3.pdf', pageCount: 6, size: 2_000_000, slides: true, pagesNeedingVision: 2, pagesTranscribed: 0 });
  /** Six slides: slide 2 has garbled text and slide 4 is an image, so both wait for AI reading until they are transcribed. */
  const slides = (over: (i: number) => Record<string, unknown> = () => ({})) =>
    Array.from({ length: 6 }, (_, i) => ({ id: `sp${i}`, idx: i, label: String(i + 1), quality: i === 1 ? 'garbled' : i === 3 ? 'empty' : 'good', transcribed: false, reading: null, ...over(i) }));
  const allRead = slides(() => ({ transcribed: true }));
  const link = (over: Record<string, unknown>) => ({
    id: 'l1', projectId: 'p1', resourceId: 'rsDeck', page: 2, pageLabel: '3', origin: 'annotation', address: 'https://example.org/notes', printed: '', anchor: 'the notes',
    ticked: true, guess: "The builder's guess: study material.", state: 'found', reason: null, httpStatus: null, repaired: false, archive: null, offer: null,
    childId: null, readFrom: null, needsLogin: false, public: false, publicUrl: null, updatedAt: ago(1), ...over,
  });

  /** The book of one deck. A test changes `book` to add files or move Map topics on; the counts follow the files, pages and links. */
  async function deckBook(page: Page, pages: Record<string, any>[], links: Record<string, any>[], evidenceMode?: 'local' | 'notebooklm') {
    const book = { files: [deck] as Record<string, any>[], mapRun: null as unknown, topics: null as unknown, leftOut: {} as Record<string, number[]> };
    await mockApi(page, evidenceMode ? { evidenceMode } : {});
    await page.route(/\/api\/projects\/p1\/resources$/, (route) => answer(route, book.files));
    await page.route(/\/api\/resources\/rsDeck\/pages$/, (route) => answer(route, pages));
    await page.route(/\/api\/projects\/p1\/links$/, (route) => answer(route, links));
    await page.route(/\/api\/projects\/p1\/sources\/state$/, (route) => answer(route, sourcesStateOf(book.files, (rid) => (rid.startsWith('rsDeck') ? pages : allRead.slice(0, 3)), links, { mapRun: book.mapRun, topics: book.topics, leftOut: book.leftOut })));
    return book;
  }
  const mapped = () => ({ count: mockData().topics.length, mappedAt: ago(300), sources: 1 });
  /** The mock book is being written; these tests are about a book that has only just been mapped. */
  const atOutline = (page: Page, over: Record<string, unknown> = {}) => page.route(/\/api\/projects\/p1$/, (route) => answer(route, { ...mockData().projects[0], stage: 'outline', activeRun: null, ...over }));
  const needs = (page: Page) => page.getByRole('list', { name: 'Files that need you' }).getByRole('listitem');
  /** Opens the file in the list of files that need the author, which loads its pages and links. */
  const openNeeded = (page: Page) => needs(page).getByRole('button', { name: /^See the/ }).click();
  /** Opens the line of the file in its group. */
  const openFile = (page: Page, name = 'lezione-3.pdf') => page.locator('.so-role').getByRole('button', { name: new RegExp(`^${name.replace('.', '\\.')}`) }).click();

  test('adding a deck sends nothing, and one button named after what it reads sends the unread slides and opens the ticked links', async ({ page }) => {
    await deckBook(page, slides(), [link({}), link({ id: 'l2', ticked: false, anchor: 'a citation' })]);
    const posts: unknown[] = [];
    await page.route(/\/api\/resources\/rsDeck\/pages\/read$/, (route) => { posts.push(route.request().postDataJSON()); return answer(route, slides()); });
    await page.route(/\/api\/projects\/p1\/links\/read$/, (route) => { posts.push(route.request().postDataJSON()); return answer(route, []); });
    await page.goto('/books/p1/sources');
    const end = page.getByRole('region', { name: 'Next action' });
    await expect(end).toContainText('1 deck added. Nothing has left this computer.');
    await expect(end).toContainText('The button sends the images of 2 slides to Codex (GPT-6 Sol) and opens the 1 ticked link. Nothing goes to NotebookLM yet.');
    await expect(page.getByRole('button', { name: 'Map topics', exact: true })).toHaveCount(0);
    // Mapping without them stays possible, as the plain second button, and it says what it sends.
    await expect(end.getByRole('button', { name: 'Map topics anyway' })).not.toHaveClass(/ui-btn--accent/);
    await expect(end).toContainText('Map topics anyway leaves them out.');
    await page.getByRole('button', { name: 'Read 2 slides and 1 link' }).click();
    // The links are named by their file: the service opens the ticked ones and never ticks one.
    await expect.poll(() => posts).toEqual([{ pages: [1, 3] }, { resourceIds: ['rsDeck'] }]);
  });

  test('pages can be left out, which only stops the builder asking, and taken back from the toast', async ({ page }) => {
    const book = await deckBook(page, slides(), []);
    const posts: unknown[] = [];
    await page.route(/\/api\/resources\/rsDeck\/pages\/leave-out$/, (route) => {
      const body = route.request().postDataJSON() as { pages: number[]; out: boolean };
      posts.push(body);
      book.leftOut = { rsDeck: body.out ? body.pages : [] };
      return answer(route, slides());
    });
    await page.goto('/books/p1/sources');
    const card = needs(page);
    await card.getByRole('button', { name: 'Leave these 2 slides out' }).click();
    await expect(page.getByText('2 slides left out. You can still read them later.')).toBeVisible();
    await expect(card).toContainText('2 slides left out. Nothing else to do.');
    await expect(page.getByRole('button', { name: 'Map topics', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(card.getByRole('button', { name: 'Leave these 2 slides out' })).toBeVisible();
    expect(posts).toEqual([{ pages: [1, 3], out: true }, { pages: [1, 3], out: false }]);
  });

  test('in a mapped book one button reads the unread slides of every file that has them', async ({ page }) => {
    const book = await deckBook(page, slides(), []);
    book.files = [deck, { ...deck, id: 'rsDeck2', filename: 'lezione-4.pdf' }];
    book.topics = mapped();
    const posts: unknown[] = [];
    await page.route(/\/api\/resources\/rsDeck2?\/pages\/read$/, (route) => {
      posts.push([new URL(route.request().url()).pathname.split('/')[3], route.request().postDataJSON()]);
      return answer(route, slides());
    });
    await page.goto('/books/p1/sources');
    await expect(page.getByText('Sends the images of 4 slides from 2 files to')).toBeVisible();
    await page.getByRole('button', { name: 'Read all 4 slides with AI' }).click();
    await expect.poll(() => posts).toEqual([['rsDeck', { pages: [1, 3] }], ['rsDeck2', { pages: [1, 3] }]]);
  });

  test('a link is opened only once the ticks made before the button are saved, and not at all when one could not be', async ({ page }) => {
    const links = [link({}), link({ id: 'l2', anchor: 'a citation' })];
    await deckBook(page, allRead, links);
    const sent: unknown[] = [];
    let answerTick!: (ok: boolean) => void;
    await page.route(/\/api\/links\/l2$/, async (route) => {
      const ok = await new Promise<boolean>((r) => { answerTick = r; });
      if (!ok) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'boom', message: 'No.' } }) });
      links[1] = { ...links[1], ticked: (route.request().postDataJSON() as { ticked: boolean }).ticked };
      sent.push('tick saved');
      return answer(route, links[1]);
    });
    await page.route(/\/api\/projects\/p1\/links\/read$/, (route) => { sent.push(route.request().postDataJSON()); return answer(route, []); });
    await page.goto('/books/p1/sources');
    await openNeeded(page);
    const box = page.getByRole('checkbox', { name: 'Behind the words "a citation"' });
    const open = needs(page).getByRole('button', { name: /^Open \d links?$/ });

    await box.click();
    await open.click();
    await expect(open).toBeDisabled();
    // Long enough for a request that did not wait to have left.
    await page.waitForTimeout(300);
    expect(sent).toEqual([]);
    answerTick(true);
    await expect.poll(() => sent).toEqual(['tick saved', { resourceIds: ['rsDeck'] }]);

    sent.length = 0;
    await expect(open).toBeEnabled();
    await box.click();
    await open.click();
    answerTick(false);
    await expect(page.getByText('A link tick could not be saved, so no link was opened.')).toBeVisible();
    expect(sent).toEqual([]);
  });

  test('a link ticked in a file that needed nothing can be opened there, and from its card once the file is closed', async ({ page }) => {
    const links = [link({ ticked: false }), link({ id: 'l2', ticked: false, anchor: 'a citation' })];
    const book = await deckBook(page, allRead, links);
    book.topics = mapped();
    await page.route(/\/api\/links\/l1$/, (route) => { links[0] = { ...links[0], ticked: true }; return answer(route, links[0]); });
    const asked: unknown[] = [];
    await page.route(/\/api\/projects\/p1\/links\/read$/, (route) => { asked.push(route.request().postDataJSON()); return answer(route, []); });
    await page.goto('/books/p1/sources');
    await openFile(page);
    const inFile = page.locator('.so-role').getByRole('button', { name: 'Open 1 link' });
    const box = page.getByRole('checkbox', { name: 'Behind the words "the notes"' });
    await expect(box).toBeVisible();
    await expect(inFile).toHaveCount(0);
    await box.click();
    await inFile.click();
    await expect.poll(() => asked).toEqual([{ resourceIds: ['rsDeck'] }]);
    await openFile(page);
    await expect(needs(page).getByRole('button', { name: 'Open 1 link' })).toBeVisible();
  });

  test('a file left out after it was listed as needing the author is not sent by Read all', async ({ page }) => {
    const book = await deckBook(page, slides(), []);
    book.files = [deck, { ...deck, id: 'rsDeck2', filename: 'lezione-4.pdf' }, { ...deck, id: 'rsDeck3', filename: 'lezione-5.pdf' }];
    book.topics = mapped();
    await page.route(/\/api\/resources\/rsDeck2$/, (route) => {
      book.files = book.files.map((f) => (f.id === 'rsDeck2' ? { ...f, included: false, inBook: false } : f));
      return answer(route, book.files[1]);
    });
    const posts: unknown[] = [];
    await page.route(/\/api\/resources\/rsDeck\d?\/pages\/read$/, (route) => { posts.push(new URL(route.request().url()).pathname.split('/')[3]); return answer(route, slides()); });
    await page.goto('/books/p1/sources');
    await expect(page.getByRole('button', { name: 'Read all 6 slides with AI' })).toBeVisible();
    const card = needs(page).filter({ hasText: 'lezione-4.pdf' });
    await card.getByRole('button', { name: /^See the/ }).click();
    await card.getByRole('checkbox', { name: 'Include' }).click();
    await expect(card).toContainText('Left out of the book.');
    await page.getByRole('button', { name: 'Read all 4 slides with AI' }).click();
    await expect.poll(() => posts).toEqual(['rsDeck', 'rsDeck3']);
  });

  test('Map topics says where the text goes, following the evidence setting', async ({ page }) => {
    const end = page.getByRole('region', { name: 'Next action' });
    await deckBook(page, allRead, [], 'local');
    await page.goto('/books/p1/sources');
    await expect(end).toContainText('6 of 6 slides read.');
    await expect(end).toContainText('Evidence is searched on this computer, so nothing goes to NotebookLM.');
    await expect(page.getByRole('button', { name: 'Map topics' })).toBeEnabled();

    await page.unrouteAll();
    await deckBook(page, allRead, []);
    await page.goto('/books/p1/sources');
    await expect(end).toContainText('and uploads the files to NotebookLM.');

    await page.unrouteAll();
    await deckBook(page, allRead, []);
    await page.route('**/api/settings', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"down"}' }));
    await page.goto('/books/p1/sources');
    await expect(end).toContainText('and the files to NotebookLM if evidence is read there.');
  });

  test('while Map topics runs the button waits, and when it has finished the topics lead to the outline', async ({ page }) => {
    const book = await deckBook(page, allRead, []);
    await atOutline(page);
    book.mapRun = aiRun('running');
    await page.goto('/books/p1/sources');
    const end = page.getByRole('region', { name: 'Next action' });
    await expect(end).toContainText('Map topics is running.');
    await expect(page.getByRole('button', { name: 'Map topics is running' })).toBeDisabled();
    await expect(end.getByRole('link', { name: 'Open the job' })).toHaveAttribute('href', '/books/p1/run/r7');
    book.mapRun = aiRun('completed');
    book.topics = mapped();
    await page.reload();
    await expect(end).toContainText('1 deck is in and the topics are mapped.');
    await expect(end).toContainText('Next: step 3, Outline.');
    await expect(page.getByRole('link', { name: 'Go to Outline' })).toBeVisible();
    await page.getByRole('button', { name: `See the ${mockData().topics.length} topics` }).click();
    await expect(page.getByRole('list', { name: 'Topics found' }).getByRole('listitem')).toHaveCount(mockData().topics.length);
  });

  const troubled = [
    link({ id: 'lb', state: 'blocked', httpStatus: 403, reason: 'The site refused the builder (error 403), which is how sites turn away automated readers. Open the page in your browser, save it as PDF and add the file to this link.' }),
    link({ id: 'ld', anchor: 'the old page', address: 'https://example.org/old', state: 'dead', httpStatus: 404, reason: 'The page no longer exists (error 404). The Internet Archive has a copy from 11 February 2023, which the builder reads only if you accept it.', archive: { url: 'https://web.archive.org/web/20230211000000/https://example.org/old', capturedAt: '2023-02-11T10:00:00Z' } }),
    link({ id: 'lf', anchor: 'the busy page', address: 'https://example.org/busy', state: 'failed', httpStatus: 429, reason: 'The site asked the builder to slow down (error 429). Read the link again in a few minutes.' }),
  ];

  test('a link that could not be read says why once and offers what can be done', async ({ page }) => {
    await deckBook(page, allRead, troubled);
    const asked: string[] = [];
    await page.route(/\/api\/links\/ld\/archive$/, (route) => { asked.push('archive'); return answer(route, troubled[1]); });
    await page.route(/\/api\/projects\/p1\/links\/read$/, (route) => { asked.push(JSON.stringify(route.request().postDataJSON())); return answer(route, []); });
    await page.goto('/books/p1/sources');
    await needs(page).getByRole('button', { name: 'Open the links' }).click();
    const row = (words: string) => page.locator('.so-link').filter({ hasText: `Behind the words "${words}"` });
    const why = (words: string) => row(words).locator('p').filter({ hasText: /^Why:/ });
    await expect(why('the notes')).toHaveText('Why: The site refused the builder (error 403), which is how sites turn away automated readers.');
    await expect(row('the notes').locator('p').filter({ hasText: /^What you can do:/ })).toContainText('save it as PDF and add the file to this link. It stays tied to slide 3.');
    await expect(row('the notes').getByRole('button', { name: 'Add the saved PDF' })).toBeVisible();
    await expect(why('the old page')).toHaveText('Why: The page no longer exists (error 404).');
    await expect(row('the old page')).toContainText('an archived copy from 11 February 2023 exists on the Internet Archive. Use it?');
    await row('the old page').getByRole('button', { name: 'Use the archived copy' }).click();
    await row('the busy page').getByRole('button', { name: 'Read this link again' }).click();
    await expect.poll(() => asked).toEqual(['archive', '{"linkIds":["lf"]}']);
    await expect(page.getByRole('region', { name: 'Next action' })).toContainText('0 of 3 links read, 3 could not be read.');
  });

  test('the link rows and the slide screen fit a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await deckBook(page, allRead, troubled);
    await page.goto('/books/p1/sources');
    await noOverflow(page);
    await openNeeded(page);
    await expect(page.getByRole('button', { name: 'Use the archived copy' })).toBeVisible();
    await noOverflow(page);
    await page.getByRole('link', { name: 'Slide 2, read with AI' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Slide 2 of 6' })).toBeVisible();
    await noOverflow(page);
  });

  test('a slide whose PDF text was found readable can still be read with AI, with what is sent', async ({ page }) => {
    await deckBook(page, slides(), []);
    await page.route(/\/api\/resources\/rsDeck\/pages\/0$/, (route) => answer(route, { id: 'sp0', resourceId: 'rsDeck', idx: 0, label: '1', text: 'Il corso presenta i concetti principali.', quality: 'good', transcript: null, transcriptModel: null, reading: null }));
    const posts: unknown[] = [];
    await page.route(/\/api\/resources\/rsDeck\/pages\/read$/, (route) => { posts.push(route.request().postDataJSON()); return answer(route, slides()); });
    await page.goto('/books/p1/sources/rsDeck/slides/1');
    const state = page.getByRole('region', { name: 'State of slide 1' });
    await expect(state).toContainText('Read');
    await expect(state).toContainText('Sends the image of slide 1 to Codex (GPT-6 Sol).');
    await state.getByRole('button', { name: 'Read this slide with AI' }).click();
    await expect.poll(() => posts).toEqual([{ pages: [0] }]);
  });

  test('a garbled address the slide image did not show either is a link that could not be read, and Map topics is next', async ({ page }) => {
    const reason = 'The address is garbled in the PDF text, and the slide image read by the AI model does not show it clearly either. Add the page by hand, or save it as PDF and add the file to this link.';
    await deckBook(page, allRead, [link({ id: 'lg', origin: 'text', anchor: '', address: null, printed: 'h#ps://cultura.example.eu/it/se%ori', state: 'failed', reason })]);
    await page.goto('/books/p1/sources');
    await openNeeded(page);
    const row = page.locator('.so-link').filter({ hasText: 'Printed on the slide' });
    await expect(row.locator('p').filter({ hasText: /^Why:/ })).toContainText('does not show it clearly either.');
    await expect(row.getByRole('button', { name: 'Add the saved PDF' })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Leave it out' })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Read this link again' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Map topics' })).toBeEnabled();
    await expect(page.getByRole('region', { name: 'Next action' })).toContainText('0 of 1 link read, 1 could not be read.');
  });

  test('the first view asks for the files and their counts, and the pages, links and topics only when opened', async ({ page }) => {
    const book = await deckBook(page, slides(), [link({})]);
    book.topics = mapped();
    const asked: string[] = [];
    page.on('request', (r) => { const path = new URL(r.url()).pathname; if (/\/(pages|links|topics)$/.test(path)) asked.push(path); });
    await page.goto('/books/p1/sources');
    await expect(page.getByRole('heading', { name: 'Need you (1)' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Totals' })).toContainText('1 file, 6 slides. 1 file needs you.');
    await page.waitForTimeout(500);
    expect(asked).toEqual([]);
    await openNeeded(page);
    await expect(page.getByRole('group', { name: 'The 6 slides' })).toBeVisible();
    expect(asked.sort()).toEqual(['/api/projects/p1/links', '/api/resources/rsDeck/pages']);
  });

  test('a book whose sources cannot be counted says so and offers no next step', async ({ page }) => {
    await deckBook(page, slides(), []);
    await page.route(/\/api\/projects\/p1\/sources\/state$/, (route) => answer(route, { error: { code: 'down', message: 'The service is down.' } }, 500));
    await page.goto('/books/p1/sources');
    await expect(page.getByRole('alert')).toContainText('The sources could not be loaded. The service is down.', { timeout: 15_000 });
    await expect(page.getByRole('button', { name: /^(Map topics|Read )/ })).toHaveCount(0);
  });

  test('when the sources changed after Map topics, Map topics again is the next step and says what it sends', async ({ page }) => {
    const book = await deckBook(page, allRead, [], 'local');
    book.mapRun = aiRun('completed');
    book.topics = mapped();
    await atOutline(page, { topicsOutdated: true });
    await page.goto('/books/p1/sources');
    const end = page.getByRole('region', { name: 'Next action' });
    await expect(end).toContainText(`The topics are out of date. The sources changed after Map topics found these ${mockData().topics.length} topics.`);
    await expect(end).toContainText('Evidence is searched on this computer, so nothing goes to NotebookLM.');
    await expect(end.getByRole('button', { name: 'Map topics again' })).toHaveClass(/ui-btn--accent/);
    await expect(end.getByRole('link', { name: 'Go to Outline' })).not.toHaveClass(/ui-btn--accent/);

    await atOutline(page, { topicsOutdated: false });
    await page.reload();
    await expect(end).toContainText('1 deck is in and the topics are mapped.');
    await expect(end.getByRole('link', { name: 'Go to Outline' })).toHaveClass(/ui-btn--accent/);
  });

  test('Map topics counts a linked page the way the service sends it: out with a deck left out, in while another included deck links it', async ({ page }) => {
    const left = { ...deck, id: 'rsLeft', filename: 'lezione-2.pdf', included: false, inBook: false };
    const child = (inBook: boolean) => resource({ id: 'rsLinked', kind: 'url', filename: 'Settori culturali', slides: false, pageCount: 1, linkedFrom: { linkId: 'lx', resourceId: 'rsLeft', page: 0 }, fromLink: true, included: true, inBook });
    for (const [inBook, text] of [[false, 'It reads 1 deck.'], [true, 'It reads 1 deck and 1 linked page.']] as const) {
      await page.unrouteAll();
      const book = await deckBook(page, allRead, []);
      book.files = [left, deck, child(inBook)];
      book.mapRun = aiRun('running');
      await page.goto('/books/p1/sources');
      await expect(page.getByRole('region', { name: 'Next action' })).toContainText(`Map topics is running. ${text}`);
    }
  });

  test('a file the author added keeps its own card when a link reads the same content', async ({ page }) => {
    const own = resource({ id: 'rsOwn', filename: 'dispensa.pdf', slides: false, pageCount: 3, linkedFrom: { linkId: 'l1', resourceId: 'rsDeck', page: 2 }, fromLink: false });
    const book = await deckBook(page, allRead, [link({ state: 'read', childId: 'rsOwn', readFrom: 'page' })]);
    book.files = [deck, own];
    await page.route(/\/api\/resources\/rsOwn\/pages$/, (route) => answer(route, allRead.slice(0, 3)));
    await page.goto('/books/p1/sources');
    const card = page.locator('.so-file').filter({ has: page.getByRole('heading', { name: 'dispensa.pdf' }) });
    await expect(card).toBeVisible();
    await openFile(page, 'dispensa.pdf');
    await expect(card.getByRole('button', { name: 'Delete dispensa.pdf' })).toBeVisible();
  });

  test('a slide with good text whose reading with AI failed still counts as read and shows its text, with the failure and Retry', async ({ page }) => {
    const failed = { state: 'failed', error: 'The model answered with nothing.', retryAt: null };
    await deckBook(page, slides((i) => (i === 0 ? { reading: failed } : { transcribed: true })), []);
    await page.route(/\/api\/resources\/rsDeck\/pages\/0$/, (route) => answer(route, { id: 'sp0', resourceId: 'rsDeck', idx: 0, label: '1', text: 'Il corso presenta i concetti principali.', quality: 'good', transcript: null, transcriptModel: null, reading: failed }));
    await page.goto('/books/p1/sources');
    const card = needs(page).filter({ hasText: 'lezione-3.pdf' });
    await openNeeded(page);
    await expect(card).toContainText('All 6 slides read.');
    // The page has text, so only the reading with AI failed: nothing on the card says the slide could not be read.
    await expect(card).toContainText('Slide 1: reading with AI failed. The model answered with nothing.');
    await expect(card).toContainText('Reading with AI failed: 1');
    await expect(card).not.toContainText('could not be read', { ignoreCase: true });
    await expect(card.getByRole('button', { name: 'Read it again' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Next action' })).toContainText('6 of 6 slides read.');
    await page.goto('/books/p1/sources/rsDeck/slides/1');
    await expect(page.locator('.so-slide__text')).toContainText('Il corso presenta i concetti principali.');
    await expect(page.getByText('No text yet.')).toHaveCount(0);
    await expect(page.getByText('Reading with AI failed', { exact: true })).toBeVisible();
  });

  test('the arrow keys scroll a focused formula instead of moving to another slide', async ({ page }) => {
    await deckBook(page, allRead, []);
    await page.route(/\/api\/resources\/rsDeck\/pages\/1$/, (route) => answer(route, { id: 'sp1', resourceId: 'rsDeck', idx: 1, label: '2', text: 'testo', quality: 'garbled', transcript: 'Vale\n\n$$\\int_0^1 x\\,dx = \\frac{1}{2}$$\n\nFine.', transcriptModel: 'codex/gpt-6-sol', reading: null }));
    await page.goto('/books/p1/sources/rsDeck/slides/2');
    const formula = page.getByRole('group', { name: 'Formula' }).first();
    await formula.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('heading', { level: 1, name: 'Slide 2 of 6' })).toBeVisible();
    await expect(formula).toBeFocused();
  });

  test('a choice for a link that could not be applied says why, on the choice and on the source that stays', async ({ page }) => {
    const offer = { linkText: 'Rapporto 2023', fileName: 'rapporto.pdf', coverWords: 40, pageCount: 12, parts: [], namedPages: 0, choice: null, error: null };
    const why = 'The choice could not be applied: the document is damaged.';
    await deckBook(page, allRead, [
      link({ id: 'lo', state: 'offered', offer, reason: why }),
      link({ id: 'lr', anchor: 'the report', address: 'https://example.org/report', state: 'read', readFrom: 'document', offer: { ...offer, choice: 'whole' }, reason: why }),
    ]);
    await page.goto('/books/p1/sources');
    await openNeeded(page);
    // One under the choice that waits, one under the document read before.
    await expect(page.getByRole('alert').filter({ hasText: why })).toHaveCount(2);
    await expect(page.getByText('Read from the document: the whole of it, 12 pages.')).toBeVisible();
  });

  test('a file left out whose page list failed does not hold back the next step', async ({ page }) => {
    const left = { ...deck, id: 'rsLeft', filename: 'lezione-2.pdf', included: false, inBook: false };
    const book = await deckBook(page, allRead, []);
    book.files = [left, deck];
    await page.route(/\/api\/resources\/rsLeft\/pages$/, (route) => answer(route, { error: { code: 'down', message: 'The service is down.' } }, 500));
    await page.goto('/books/p1/sources');
    await expect(page.getByRole('button', { name: 'Map topics' })).toBeEnabled();
  });

  test('a garbled slide is read with AI from its own screen, and the arrow keys move between slides', async ({ page }) => {
    await deckBook(page, slides(), []);
    await page.route(/\/api\/resources\/rsDeck\/pages\/1$/, (route) => answer(route, { id: 'sp1', resourceId: 'rsDeck', idx: 1, label: '2', text: 'Il se%ore cultu- rale e crea.vo', quality: 'garbled', transcript: null, transcriptModel: null, reading: null }));
    const posts: unknown[] = [];
    await page.route(/\/api\/resources\/rsDeck\/pages\/read$/, (route) => { posts.push(route.request().postDataJSON()); return answer(route, slides()); });
    await page.goto('/books/p1/sources');
    await openNeeded(page);
    await page.getByRole('link', { name: 'Slide 2, text garbled' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Slide 2 of 6' })).toBeVisible();
    await expect(page.getByText('Sends the image of slide 2 to Codex (GPT-6 Sol).')).toBeVisible();
    await page.getByRole('button', { name: 'Read this slide with AI' }).click();
    await expect.poll(() => posts).toEqual([{ pages: [1] }]);
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('heading', { level: 1, name: 'Slide 3 of 6' })).toBeVisible();
    await page.getByRole('link', { name: '‹ Back to Sources' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sources' })).toBeVisible();
  });
});

test.describe('Page of a job: warnings', () => {
  test('a completed Map topics run with warnings is not shown as a plain success', async ({ page }) => {
    await mockApi(page);
    const run = aiRun('completed', [{ taskId: 'tk', label: 'Split esami-2024.pdf with AI', message: 'The AI split of esami-2024.pdf was not applied. The model found no exercise.' }]);
    await page.route(/\/api\/projects\/p1\/runs$/, (route) => answer(route, [run, { ...aiRun('completed'), id: 'r6', createdAt: ago(60) }]));
    await page.route(/\/api\/runs\/r7\/job$/, (route) => answer(route, jobView(run as RunSummary, { earlier: 1 })));
    await page.route(/\/api\/runs\/r6\/job$/, (route) => answer(route, jobView({ ...aiRun('completed'), id: 'r6' } as RunSummary, { earlier: 1 })));
    await page.goto('/books/p1/run');
    const warnings = page.getByRole('region', { name: 'Warnings' });
    await expect(warnings).toContainText('1 warning from this job');
    await expect(warnings).toContainText('Split esami-2024.pdf with AI');
    await expect(warnings).toContainText('The model found no exercise.');
    // Neither the job's own badge nor its line among the earlier jobs shows a plain success.
    await expect(page.getByRole('region', { name: 'This job' })).toContainText('Done with warnings');
    await page.getByRole('button', { name: /^Earlier jobs of this book/ }).click();
    await expect(page.locator('.rn-run')).toHaveCount(1);
    await expect(page.locator('.rn-run').getByText('Done', { exact: true })).toBeVisible(); // the other job has no warnings
    await page.locator('.rn-run').click();
    await expect(page).toHaveURL(/\/books\/p1\/run\/r6$/);
    await expect(warnings).toHaveCount(0);
    await page.getByRole('button', { name: /^Earlier jobs of this book/ }).click();
    await expect(page.locator('.rn-run').getByText('Done with warnings')).toBeVisible();
  });

  test('at 375px the page of a job keeps the status badge inside the run card, names a fix run and scrolls its Usage table', async ({ page }) => {
    // Release check of 0.7.1-alpha: "Completed with warnings" stuck out of the card on the right.
    await page.setViewportSize({ width: 375, height: 800 });
    await mockApi(page);
    // A run of Add and fix now: titled for what it does, with a Usage table wider than the screen.
    const run = { ...aiRun('completed', [{ taskId: 'tk', label: 'Fix 1 issue', message: 'Skipped while it waited for you.' }]), kind: 'regenerate', fixesIssues: true };
    const usage = [{ provider: 'claude', model: 'claude-sonnet-5-5', role: 'editor', calls: 1, failed: 1, inputTokens: null, outputTokens: null }];
    await page.route(/\/api\/projects\/p1\/runs$/, (route) => answer(route, [run]));
    await page.route(/\/api\/runs\/r7$/, (route) => answer(route, { ...run, tasks: [], usage }));
    await page.route(/\/api\/runs\/r7\/job$/, (route) => answer(route, jobView(run as RunSummary, { title: 'Fixing 1 finding' })));
    await page.goto('/books/p1/run');
    const head = page.locator('.rn-head');
    const badge = head.locator('.ui-badge').filter({ hasText: 'Done with warnings' });
    await expect(badge).toBeVisible();
    await expect.poll(async () => {
      const [h, b] = await Promise.all([head.boundingBox(), badge.boundingBox()]);
      return h && b ? Math.round(h.x + h.width - (b.x + b.width)) : -1;
    }).toBeGreaterThanOrEqual(16);
    await expect(page.locator('main h1')).toHaveText('Fixing 1 finding');
    await page.getByRole('button', { name: /^Steps and model usage/ }).click();
    // The Usage table scrolls sideways in a labelled region, and its right edge fades while there is more to see.
    const table = page.getByRole('region', { name: 'Model calls of this job' });
    await expect(table).toContainText('claude-sonnet-5-5');
    await expect(table).toHaveAttribute('data-more', 'end');
    await table.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await expect(table).toHaveAttribute('data-more', 'start');
  });
});

// ---------- Review ----------

const issue = (id: string, severity: string, over: Record<string, unknown> = {}) => ({ id, projectId: 'p1', nodeId: 's1', questionId: null, revId: null, source: 'review', severity, category: 'clarity', quote: '', message: `Message ${id}`, suggestion: '', status: 'open', resolution: '', createdAt: ago(3), ...over });

async function reviewData(page: Page, issues: unknown[], opts: { review?: 'completed' | 'none' } = {}) {
  await mockApi(page);
  await page.route(/\/api\/projects\/p1\/issues$/, (route) => answer(route, issues));
  const reviewRun = { id: 'r5', projectId: 'p1', kind: 'review', status: 'completed', createdAt: ago(4), finishedAt: ago(3), counts: { succeeded: 2 }, waiting: null, warnings: [] };
  await page.route(/\/api\/projects\/p1\/runs$/, (route) => answer(route, opts.review === 'none' ? [] : [reviewRun]));
  // The service says where the review stands: clean when every chapter was reviewed and nothing serious is open.
  const serious = (issues as { severity?: string; status?: string }[]).filter((i) => i.severity !== 'minor' && i.status === 'open').length;
  const standing = opts.review === 'none' ? null : { clean: serious === 0, openSerious: serious, reviewedAt: ago(3) };
  const active = (issues as { status?: string }[]).filter((i) => i.status === 'open' || i.status === 'proposed').length;
  const book = mockData().projects[0];
  await page.route(/\/api\/projects\/p1$/, (route) => answer(route, { ...book, counts: { ...book.counts, openIssues: active }, activeRun: null, review: standing }));
}

// The Review screen itself is in review.spec.ts.
test.describe('Questions and the count on the Review step', () => {
  test('Questions starts folded by chapter and topic, with the count against the target, and loads a topic when it opens', async ({ page }) => {
    await mockApi(page);
    const lists: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/questions/list')) lists.push(r.url()); });
    await page.goto('/books/p1/practice?tab=exam');
    const chapter = page.getByRole('button', { name: /^1 Limiti e continuità/ });
    await expect(chapter).toHaveAttribute('aria-expanded', 'false');
    expect(lists).toEqual([]);
    await chapter.click();
    await page.getByRole('button', { name: /^Limiti di funzioni/ }).click();
    await expect(page.locator('.pr-row').first()).toBeVisible();
    // The other tab keeps the lines that are open.
    await page.getByRole('tab', { name: /Exercises/ }).click();
    await expect(chapter).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('button', { name: /^Limiti di funzioni/ })).toContainText('target 2, 2 missing');
  });

  test('the Review step counts every open finding, minor ones too', async ({ page }) => {
    const issues = [issue('m1', 'major'), issue('b1', 'blocker'), ...Array.from({ length: 8 }, (_, i) => issue(`n${i + 1}`, 'minor'))];
    await reviewData(page, [...issues, issue('d1', 'minor', { status: 'dismissed' })]);
    await page.goto('/books/p1/review');
    await expect(page.locator('.sh-step').nth(4)).toContainText('10 findings');
  });
});

test.describe('Extras: graphs', () => {
  const graph = {
    id: 'g1', projectId: 'p1', nodeId: 's1', kind: 'graph', status: 'verified', checks: [{ method: 'numeric', ok: true, detail: 'Sampled 2 function(s).' }],
    payload: { id: 'rc', title: 'Corrente nel circuito RC', type: 'plotly', config: { data: [] } }, lintAccepted: [], spec: null, checkedRevisionId: null, createdAt: ago(10),
    lintOpen: [{ key: 'raw-notation:', code: 'raw-notation', detail: 'y axis title "Corrente i_C (A)" shows "_C" as written' }, { key: 'placeholder:Seno', code: 'placeholder', trace: 'Seno', detail: 'the label looks like a placeholder' }],
    lintAcceptedFindings: [] as { key: string; code: string; trace?: string; detail: string }[],
  };

  test('Accept anyway lists the lint findings it accepts, as the export report words them', async ({ page }) => {
    await mockApi(page);
    const patches: unknown[] = [];
    await page.route(/\/api\/projects\/p1\/enrichments$/, (route) => answer(route, [graph]));
    await page.route(/\/api\/enrichments\/g1$/, (route) => { patches.push(route.request().postDataJSON()); return answer(route, { ...graph, lintOpen: [], lintAcceptedFindings: graph.lintOpen }); });
    await page.goto('/books/p1/extras?tab=graphs');
    const card = page.getByRole('article').filter({ hasText: 'Corrente nel circuito RC' });
    await expect(card.getByText('Accept them only if the graph is right as it is.')).toBeVisible();
    await expect(card).not.toContainText('coincide');
    await expect(card.getByRole('listitem').filter({ hasText: 'raw-notation' })).toHaveText('raw-notation: y axis title "Corrente i_C (A)" shows "_C" as written');
    await expect(card.getByRole('listitem').filter({ hasText: 'placeholder' })).toHaveText('placeholder on "Seno": the label looks like a placeholder');
    await card.getByRole('button', { name: 'Accept anyway' }).click();
    await expect(page.getByText('Accepted', { exact: true })).toBeVisible();
    // No payload: the service accepts the listed findings of the graph as stored.
    expect(patches).toEqual([{ acceptLint: ['raw-notation:', 'placeholder:Seno'] }]);
  });

  test('Accept anyway sends each finding key once, however many findings share it', async ({ page }) => {
    await mockApi(page);
    // Fifteen copies of one trace: 105 duplicate findings, 14 keys.
    const dup = Array.from({ length: 105 }, (_, i) => ({ key: `duplicate:T${(i % 14) + 2}`, code: 'duplicate', trace: `T${(i % 14) + 2}`, detail: 'same data as "T1"' }));
    const patches: { acceptLint?: string[] }[] = [];
    await page.route(/\/api\/projects\/p1\/enrichments$/, (route) => answer(route, [{ ...graph, lintOpen: dup }]));
    await page.route(/\/api\/enrichments\/g1$/, (route) => { patches.push(route.request().postDataJSON()); return answer(route, { ...graph, lintOpen: [], lintAcceptedFindings: dup }); });
    await page.goto('/books/p1/extras?tab=graphs');
    await page.getByRole('article').filter({ hasText: 'Corrente nel circuito RC' }).getByRole('button', { name: 'Accept anyway' }).click();
    await expect(page.getByText('Accepted', { exact: true })).toBeVisible();
    expect(patches[0].acceptLint).toHaveLength(14);
    expect(new Set(patches[0].acceptLint).size).toBe(14);
  });

  test('an accepted finding is marked accepted, and Stop accepting opens it again with focus kept on the card', async ({ page }) => {
    await mockApi(page);
    // The graph as the service keeps it: Accept anyway moves every open finding to the accepted list, Stop accepting moves one back.
    let stored = { ...graph };
    const patches: { acceptLint?: string[]; stopAccepting?: string[] }[] = [];
    await page.route(/\/api\/projects\/p1\/enrichments$/, (route) => answer(route, [stored]));
    await page.route(/\/api\/enrichments\/g1$/, (route) => {
      const body = route.request().postDataJSON() as { acceptLint?: string[]; stopAccepting?: string[] };
      patches.push({ acceptLint: body.acceptLint, stopAccepting: body.stopAccepting });
      const all = [...stored.lintOpen, ...stored.lintAcceptedFindings];
      const accepted = body.acceptLint ? all.filter((f) => body.acceptLint!.includes(f.key) || stored.lintAcceptedFindings.includes(f)) : stored.lintAcceptedFindings.filter((f) => !body.stopAccepting?.includes(f.key));
      stored = { ...stored, lintAcceptedFindings: accepted, lintOpen: all.filter((f) => !accepted.includes(f)) };
      return answer(route, stored);
    });
    await page.goto('/books/p1/extras?tab=graphs');
    const card = page.getByRole('article').filter({ hasText: 'Corrente nel circuito RC' });
    await card.getByRole('button', { name: 'Accept anyway' }).focus();
    await page.keyboard.press('Enter');
    const accepted = card.getByRole('listitem').filter({ hasText: 'raw-notation' });
    await expect(accepted).toContainText('accepted');
    await expect(card.getByRole('button', { name: 'Accept anyway' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Stop accepting' })).toHaveCount(2);
    await expect(card.getByRole('button', { name: 'Stop accepting' }).first()).toBeFocused();
    await accepted.getByRole('button', { name: 'Stop accepting' }).click();
    await expect(card.getByRole('button', { name: 'Accept anyway' })).toBeFocused();
    await expect(card.getByRole('listitem').filter({ hasText: 'raw-notation' })).not.toContainText('accepted');
    await expect(card.getByRole('listitem').filter({ hasText: 'placeholder' })).toContainText('accepted');
    expect(patches).toEqual([{ acceptLint: ['raw-notation:', 'placeholder:Seno'], stopAccepting: undefined }, { acceptLint: undefined, stopAccepting: ['raw-notation:'] }]);
  });

  test('at 375 px the tabs stay on one row with the selected one in view', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await mockApi(page);
    await page.goto('/books/p1/extras?tab=graphs');
    const tabs = page.getByRole('tablist', { name: 'Extras' });
    await expect(tabs.getByRole('tab', { selected: true })).toHaveText(/Graphs/);
    const tops = await tabs.getByRole('tab').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    expect(await tabs.evaluate((t) => { const a = t.getBoundingClientRect(), b = t.querySelector('[aria-selected="true"]')!.getBoundingClientRect(); return b.left >= a.left - 1 && b.right <= a.right + 1; })).toBe(true);
    await noOverflow(page);
  });
});

test.describe('Review: graph findings', () => {
  const graph = issue('g1', 'minor', { source: 'lint', category: 'compile:graph-lint', message: 'The graph "Carica del condensatore": raw-notation, y axis title "Tensione v_C (V)" shows "_C" as written. Redraw it or fix it in Extras.' });

  test('at its passage in Write a graph note offers no AI fix', async ({ page }) => {
    await mockApi(page);
    const s1 = mockData().chapters[0].sections[0];
    await page.route(/\/api\/projects\/p1\/sections\/s1$/, (route) => answer(route, { ...s1, issues: [graph] }));
    await page.goto('/books/p1/manuscript/s1');
    const note = page.locator('.ms-findings li').filter({ hasText: 'Carica del condensatore' });
    await expect(note).toBeVisible();
    await expect(note.getByRole('button', { name: 'Accept as it is' })).toBeVisible();
    await expect(note.getByRole('button', { name: 'Fix', exact: true })).toHaveCount(0);
    await expect(note.getByRole('link', { name: 'Open the graph' })).toHaveAttribute('href', '/books/p1/extras?tab=graphs');
  });

  test('a note about a graph checked against an older text names no command', async ({ page }) => {
    await mockApi(page);
    const s1 = mockData().chapters[0].sections[0];
    const stale = { ...graph, category: 'compile:graph-stale', message: 'The graph "Rampa" was checked against an earlier text of its section. Check it again with check-graphs --stale, or redraw it.' };
    await page.route(/\/api\/projects\/p1\/sections\/s1$/, (route) => answer(route, { ...s1, issues: [stale] }));
    await page.goto('/books/p1/manuscript/s1');
    await expect(page.locator('.ms-finding__msg')).toHaveText('Minor The graph "Rampa" was checked against an earlier text of its section.');
  });
});

test.describe('Reader preview', () => {
  test('Back to editing returns to the section the preview was opened from, and to the first section of another chapter', async ({ page }) => {
    await mockApi(page);
    await page.goto('/books/p1/manuscript/s2');
    await page.getByRole('link', { name: 'See it as in the reader' }).click();
    await expect(page).toHaveURL(/\/books\/p1\/preview\/c1$/);
    await page.getByRole('link', { name: 'Back to editing' }).click();
    await expect(page).toHaveURL(/\/books\/p1\/manuscript\/s2$/);
    await page.getByRole('link', { name: 'See it as in the reader' }).click();
    await page.getByRole('button', { name: 'Cap. 2 →' }).click();
    await page.getByRole('link', { name: 'Back to editing' }).click();
    await expect(page).toHaveURL(/\/books\/p1\/manuscript\/s4$/);
  });

  test('right after a reload, Back to editing waits for the chapters and still returns to the section', async ({ page }) => {
    await mockApi(page);
    await page.goto('/books/p1/manuscript/s2');
    await page.getByRole('link', { name: 'See it as in the reader' }).click();
    await expect(page).toHaveURL(/\/books\/p1\/preview\/c1$/);
    // The chapters arrive late after the reload, as on a slow connection.
    await page.route(/\/api\/projects\/p1\/contents$/, async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.fallback(); });
    await page.reload();
    await page.getByText('Back to editing').click();
    await expect(page).toHaveURL(/\/books\/p1\/manuscript\/s2$/);
  });
});

// ---------- Connections ----------

test.describe('Export: after Fix with AI', () => {
  test('the report is checked again when the fix run ends, so a fixed error does not offer a second fix', async ({ page }) => {
    await mockApi(page);
    let running = false;
    let fixed = false;
    let told = false;
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const run = { id: 'r7', projectId: 'p1', kind: 'regenerate', status: 'running', createdAt: ago(0), finishedAt: null, counts: { running: 1 }, waiting: null, warnings: [] };
    const bad = { ok: false, errors: [{ file: 'chapters/01.md', message: 'A literal backslash followed by n is in the text.' }], warnings: [], lint: [], files: { 'chapters/01.md': { label: '1.1 Definizione di limite', target: { nodeId: 's1' } } }, review: { toAnswer: 1, answered: 0 } };
    await page.route(/\/api\/projects\/p1$/, (route) => answer(route, { ...mockData().projects[0], activeRun: running ? run : null }));
    await page.route(/\/api\/projects\/p1\/validate$/, (route) => answer(route, fixed ? { ok: true, errors: [], warnings: [], lint: [] } : bad));
    await page.route(/\/api\/projects\/p1\/validate\/fix$/, (route) => { running = true; return answer(route, run); });
    // The first connection waits until the test ends the run, then tells the page that a run changed state, as the service does.
    await page.route(/\/api\/events/, async (route) => {
      const first = !told;
      told = true;
      if (first) await gate;
      return route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }, body: `retry: 600000\n\n${first ? 'event: run.state\ndata: {"type":"run.state","data":{}}\n\n' : ': connected\n\n'}` });
    });
    await page.goto('/books/p1/export');
    await expect(page.getByText('1 error to fix before the book is valid.')).toBeVisible();
    await page.getByRole('button', { name: 'Fix 1 finding with AI' }).click();
    await expect(page.getByRole('button', { name: 'Fixing…' })).toBeVisible();
    running = false;
    fixed = true;
    release();
    await expect(page.getByText('No errors. The package is valid.')).toBeVisible();
    await expect(page.getByRole('button', { name: /with AI/ })).toHaveCount(0);
  });
});

test.describe('Connections: usage and routing', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test('the usage table shows calls, tokens, cached share, failures and timeouts per provider', async ({ page }) => {
    await page.goto('/connections');
    const table = page.getByRole('region', { name: 'Model calls per provider' });
    await expect(page.getByRole('heading', { name: 'Usage, last 30 days' })).toBeVisible();
    for (const h of ['Provider', 'Calls', 'Input tokens', 'Cached', 'Output tokens', 'Failed', 'Timeouts']) await expect(table.getByRole('columnheader', { name: h })).toBeVisible();
    const claude = table.getByRole('row').filter({ hasText: 'Claude' });
    await expect(claude).toContainText('1,284');
    await expect(claude).toContainText('41.8M');
    await expect(claude).toContainText('73%');
    await expect(claude).toContainText('2.3M');
    await expect(claude.getByRole('cell').nth(4)).toHaveText('9');
    // Timeouts are amber above 1 call in 100: Codex has 21 of 612, Claude 6 of 1284.
    await expect(table.getByRole('row').filter({ hasText: 'Codex' }).getByRole('cell').nth(5)).toHaveClass(/cn-warn-num/);
    await expect(claude.getByRole('cell').nth(5)).not.toHaveClass(/cn-warn-num/);
    await expect(table.getByRole('row').filter({ hasText: 'All providers' })).toContainText('1,896');
    await expect(table.getByRole('row').filter({ hasText: 'All providers' })).toContainText('68%');
  });

  test('a share that cannot be computed shows a dash, and no calls shows a sentence', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route(/\/api\/usage$/, (route) => answer(route, { days: 30, providers: [{ provider: 'claude', models: ['claude-sonnet-5'], calls: 40, inputTokens: 90_000, outputTokens: 4_000, cachedShare: null, failed: 0, timeouts: 0 }], total: { provider: '', models: [], calls: 40, inputTokens: 90_000, outputTokens: 4_000, cachedShare: null, failed: 0, timeouts: 0 } }));
    await page.goto('/connections');
    const row = page.getByRole('region', { name: 'Model calls per provider' }).getByRole('row').filter({ hasText: 'Claude' });
    await expect(row.getByRole('cell').nth(2)).toHaveText(/–\s*Not recorded/);
    await expect(row).toContainText('90K');
    await expect(row.locator('.cn-bar')).toHaveCount(0);
    await noOverflow(page); // the hidden "Not recorded" text must not widen the page

    await page.unroute(/\/api\/usage$/);
    await page.route(/\/api\/usage$/, (route) => answer(route, { days: 30, providers: [], total: { provider: '', models: [], calls: 0, inputTokens: 0, outputTokens: 0, cachedShare: null, failed: 0, timeouts: 0 } }));
    await page.goto('/connections');
    await expect(page.getByText('No model calls in the last 30 days.')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Model calls per provider' })).toHaveCount(0);
  });

  test('tokens no call reported show a dash, not zero', async ({ page }) => {
    const none = { provider: 'agy', models: ['gemini'], calls: 3, inputTokens: null, outputTokens: null, cachedShare: null, failed: 0, timeouts: 0 };
    await page.route(/\/api\/usage$/, (route) => answer(route, { days: 30, providers: [none], total: { ...none, provider: '' } }));
    await page.goto('/connections');
    const row = page.getByRole('region', { name: 'Model calls per provider' }).getByRole('row').filter({ hasText: 'agy' });
    await expect(row.getByRole('cell').nth(1)).toHaveText(/–\s*Not reported/);
    await expect(row.getByRole('cell').nth(3)).toHaveText(/–\s*Not reported/);
    await expect(row).not.toContainText('0 tokens');
  });

  test('the usage table shows when the connections request fails, and Check again reads both again', async ({ page }) => {
    let usageReads = 0;
    let connectionReads = 0;
    await page.route(/\/api\/connections(\?|$)/, (route) => { connectionReads++; return answer(route, { error: { code: 'boom', message: 'The tools could not be checked.' } }, 500); });
    await page.route(/\/api\/usage$/, (route) => { usageReads++; return route.fallback(); });
    await page.goto('/connections');
    await expect(page.getByRole('alert').filter({ hasText: 'The tools could not be checked.' })).toBeVisible();
    const table = page.getByRole('region', { name: 'Model calls per provider' });
    await expect(table.getByRole('row').filter({ hasText: 'claude' })).toContainText('1,284'); // no label without the provider list, so the id
    const [usage0, connections0] = [usageReads, connectionReads];
    await page.getByRole('button', { name: 'Check again' }).click();
    await expect.poll(() => [usageReads > usage0, connectionReads > connections0]).toEqual([true, true]);
  });

  test('an old answer shows at once and is replaced when the new check is done; a saved model the CLI dropped says so', async ({ page }) => {
    let reads = 0;
    const answerWith = (refreshing: boolean, models: string[]) => ({ refreshing, providers: [{ provider: 'claude', label: 'Claude', installed: true, version: '2', signedIn: true, models: models.map((id) => ({ id, label: id, efforts: [] })), capabilities: { images: true, schema: 'native', system: true }, error: null, usage: [], limit: null }], notebooklm: { installed: false, signedIn: false, account: null, usage: [], error: null, loginCommand: '' }, libreoffice: { installed: true, path: '/usr/bin/soffice' }, stock: { pixabay: false, pexels: false }, node: 'v24', dataDir: '/data' });
    let checked = () => {};
    const check = new Promise<void>((r) => { checked = r; });
    await page.route(/\/api\/connections$/, async (route) => {
      if (!reads++) return answer(route, answerWith(true, ['claude-sonnet-5']));
      await check;
      return answer(route, answerWith(false, ['claude-new', 'claude-sonnet-5']));
    });
    await page.goto('/connections');
    const plan = page.getByRole('button', { name: /^Plan, first choice/ });
    await expect(plan).toHaveAccessibleName('Plan, first choice: claude-opus-5-5, Claude, not in its list, medium effort');
    await plan.click();
    const models = page.getByRole('dialog', { name: 'Plan, first choice' }).getByRole('group', { name: 'Claude' }).getByRole('button');
    await expect(models).toHaveText(['claude-sonnet-5', 'claude-opus-5-5 (not in the list)']);
    checked();
    await expect(models).toHaveText(['claude-new', 'claude-sonnet-5', 'claude-opus-5-5 (not in the list)']); // the open list takes the new answer too
    await expect(models.nth(2)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Check again' })).toBeEnabled();
    expect(reads).toBe(2);
  });

  test('the usage table scrolls inside its box on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/connections');
    await expect(page.getByRole('region', { name: 'Model calls per provider' })).toBeVisible();
    await noOverflow(page);
  });

  /** The settings the page saves, on top of the default models. */
  const mockSettings = async (page: Page, routes: Partial<Record<Role, RoleRoute>> = {}) => {
    const puts: string[][] = [];
    let settings = { routes: { ...DEFAULT_ROUTES, ...routes }, evidenceMode: 'local', concurrency: { claude: 2, codex: 2 } };
    await page.route(/\/api\/settings$/, (route) => {
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON();
        settings = { ...settings, ...body, routes: { ...settings.routes, ...body.routes } }; // merged as the service does
        puts.push(Object.keys(body.routes ?? {}));
      }
      return answer(route, settings);
    });
    return Object.assign(() => settings.routes, { puts, other: (r: Partial<Record<Role, RoleRoute>>) => { settings = { ...settings, routes: { ...settings.routes, ...r } }; } });
  };
  const claude = (model: string, effort = 'medium') => ({ provider: 'claude', model, effort });

  test('the page has the five jobs, and Advanced has every step, also one the saved settings lack', async ({ page }) => {
    // The saved settings of the mock lack the two newest roles, as the settings of an older version do.
    await page.goto('/connections');
    const section = page.getByRole('region', { name: 'Models' });
    await expect(section.locator('.cn-job__name:visible')).toHaveText(JOBS.map((j) => j.label));
    await section.getByText('Advanced', { exact: false }).first().click();
    await expect(page).toHaveURL(/\?advanced=1$/);
    await expect(section.locator('.cn-steps .cn-job__name')).toHaveText(JOBS.flatMap((j) => j.roles.map((r) => ROLE_LABELS[r].label)));
    await page.reload();
    await expect(section.locator('.cn-steps')).toHaveAttribute('open', '');
  });

  test('a job changes its steps but not the ones set separately, also when its model passes through theirs', async ({ page }) => {
    const base = { primary: claude('claude-opus-5-5') };
    const own = { primary: claude('claude-sonnet-5') };
    const saved = await mockSettings(page, { writer: base, editor: base, exercises: own });
    await page.goto('/connections');
    await expect(page.getByText('Set separately: Exercises (Sonnet 5)')).toBeVisible();
    await page.getByRole('button', { name: /^Write, first choice/ }).click();
    const picker = page.getByRole('dialog', { name: 'Write, first choice' });
    await expect(picker.getByText('84% of the week used')).toBeVisible();
    await picker.getByRole('button', { name: 'Sonnet 5', exact: true }).click(); // now the same as Exercises
    await expect.poll(() => saved().writer.primary).toEqual(own.primary);
    await picker.getByRole('button', { name: 'high' }).click();
    await expect.poll(() => [saved().writer.primary, saved().editor.primary, saved().exercises.primary]).toEqual([claude('claude-sonnet-5', 'high'), claude('claude-sonnet-5', 'high'), own.primary]);
    await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Exercises (Sonnet 5, medium effort)' }).click();
    await expect(page.getByRole('button', { name: /^Exercises, first choice/ })).toBeFocused();
    await page.getByRole('button', { name: 'Use the same as Write' }).click();
    await expect.poll(() => saved().exercises.primary).toEqual(claude('claude-sonnet-5', 'high'));
  });

  test('a model is found and picked with the keyboard, and Esc goes back to the button', async ({ page }) => {
    const saved = await mockSettings(page);
    await page.goto('/connections');
    const button = page.getByRole('button', { name: /^Draw, first choice/ });
    await button.focus();
    await page.keyboard.press('Enter');
    const field = page.getByRole('textbox', { name: 'Find a model' });
    await expect(field).toBeFocused();
    await page.keyboard.press('Enter'); // with nothing typed, Enter picks nothing
    await page.keyboard.type('opus 5.5');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: 'Opus 5.5', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowDown'); // the last one: stays
    await page.keyboard.press('ArrowUp');
    await expect(field).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
    await expect(button).toHaveAccessibleName('Draw, first choice: Opus 5.5, Claude, medium effort');
    await expect.poll(() => saved().illustrator.primary).toEqual(claude('claude-opus-5-5'));
  });

  test('research offers only Claude and keeps its model when Plan moves to another plan; a second model can be none', async ({ page }) => {
    const saved = await mockSettings(page);
    await page.goto('/connections?advanced=1');
    await page.getByRole('button', { name: /^Plan, first choice/ }).click();
    await page.getByRole('dialog', { name: 'Plan, first choice' }).getByRole('button', { name: 'GPT-6 Sol' }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Outside research, if unavailable/ }).click();
    const picker = page.getByRole('dialog', { name: 'Outside research, if unavailable' });
    await expect(picker.getByRole('group', { name: 'Codex' })).toHaveCount(0);
    await picker.getByRole('button', { name: 'None' }).click();
    await expect.poll(() => [saved().planner.primary.model, saved().research]).toEqual(['gpt-6-sol', { primary: DEFAULT_ROUTES.research.primary }]);
  });

  test('the suggested models come back with one click, and Undo puts back only what that changed, also from another page', async ({ page }) => {
    const mine = { primary: claude('claude-sonnet-5') };
    const saved = await mockSettings(page, { writer: mine, planner: mine });
    await page.goto('/connections?advanced=1');
    const suggest = page.getByRole('button', { name: 'Use suggested models' });
    await suggest.click();
    await expect(suggest).toBeDisabled();
    await expect.poll(() => saved().writer).toEqual(DEFAULT_ROUTES.writer);
    expect(saved.puts).toEqual([['planner', 'writer']]);
    await page.getByRole('button', { name: /^Plan the book, first choice/ }).click();
    await page.getByRole('dialog', { name: 'Plan the book, first choice' }).getByRole('button', { name: 'Opus 5.5', exact: true }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: 'Smart Builder' }).click(); // at once: the last change is still waiting to be saved
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => [saved().writer, saved().planner.primary]).toEqual([mine, claude('claude-opus-5-5')]);
  });

  test('a save that is slow when the page is left cannot overwrite a choice made after coming back', async ({ page }) => {
    const saved = await mockSettings(page);
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    let first = true;
    await page.route(/\/api\/settings$/, async (route) => {
      if (route.request().method() === 'PUT' && first) { first = false; await held; }
      return route.fallback();
    });
    await page.goto('/connections');
    const draw = page.getByRole('button', { name: /^Draw, first choice/ });
    const pick = async (name: string) => { await draw.click(); await page.getByRole('dialog', { name: 'Draw, first choice' }).getByRole('button', { name, exact: true }).click(); await page.keyboard.press('Escape'); };
    await pick('Opus 5.5');
    await expect(page.getByText('Saving…')).toBeVisible();
    await pick('GPT-6 Sol');
    await page.getByRole('link', { name: 'Smart Builder' }).click();
    await page.getByRole('link', { name: 'Connections' }).click();
    await expect(draw).toHaveAccessibleName(/GPT-6 Sol/);
    await pick('Sonnet 5');
    release();
    await expect.poll(() => saved.puts.length).toBeGreaterThan(1);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect.poll(() => saved().illustrator.primary.model).toBe('claude-sonnet-5');
  });

  test('Undo during the save of the reset, and a change back after a failed save, both reach the service', async ({ page }) => {
    const mine = { primary: claude('claude-sonnet-5') };
    const saved = await mockSettings(page, { illustrator: mine });
    let release = () => {};
    let held: Promise<void> | null = new Promise<void>((r) => { release = r; });
    let fail = false;
    await page.route(/\/api\/settings$/, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      if (fail) return answer(route, { error: { code: 'boom', message: 'The disk is full.' } }, 500);
      await held;
      return route.fallback();
    });
    await page.goto('/connections');
    await page.getByRole('button', { name: 'Use suggested models' }).click();
    await expect(page.getByText('Saving…')).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    release();
    held = null;
    await expect.poll(() => [saved.puts.length, saved().illustrator]).toEqual([2, mine]);

    const draw = page.getByRole('button', { name: /^Draw, first choice/ });
    const pick = async (name: string) => { await draw.click(); await page.getByRole('dialog', { name: 'Draw, first choice' }).getByRole('button', { name, exact: true }).click(); await page.keyboard.press('Escape'); };
    fail = true;
    await pick('Opus 5.5');
    await expect(page.getByText('The settings could not be saved. The disk is full.')).toBeVisible();
    await expect(page.getByText('Not saved')).toBeVisible();
    await expect(draw).toHaveAccessibleName(/Opus 5\.5/);
    // The service still has the old model, so testing the new one now would answer for the wrong one.
    let probes = 0;
    await page.route(/\/api\/connections\/probe$/, (route) => { probes++; return answer(route, { ok: true, ms: 1000, detail: 'wrong model' }); });
    await page.locator('.cn-steps > summary').click();
    await page.getByRole('button', { name: 'Test Figures' }).click();
    await expect(page.getByText('The disk is full.')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Test Figures' })).toBeEnabled();
    expect(probes).toBe(0);
    fail = false;
    await pick('Sonnet 5');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect(draw).toHaveAccessibleName(/Sonnet 5/);
    expect(saved().illustrator).toEqual(mine);
    await page.getByRole('link', { name: 'Smart Builder' }).click();
    await page.getByRole('link', { name: 'Connections' }).click();
    await expect(draw).toBeVisible();
    await expect(page.getByText('Saved', { exact: true })).toHaveCount(0);
  });

  test('a test does not start when its model was changed during the save before it', async ({ page }) => {
    const saved = await mockSettings(page);
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    let probes = 0;
    await page.route(/\/api\/settings$/, async (route) => { if (route.request().method() === 'PUT') await held; return route.fallback(); });
    await page.route(/\/api\/connections\/probe$/, (route) => { probes++; return answer(route, { ok: true, ms: 1000, detail: 'wrong model' }); });
    await page.goto('/connections?advanced=1');
    const pick = async (name: string) => { await page.getByRole('button', { name: /^Figures, first choice/ }).click(); await page.getByRole('dialog', { name: 'Figures, first choice' }).getByRole('button', { name, exact: true }).click(); await page.keyboard.press('Escape'); };
    await pick('Sonnet 5');
    await page.getByRole('button', { name: 'Test Figures' }).click();
    await expect(page.getByText('Saving…')).toBeVisible();
    await pick('Opus 5.5');
    await page.waitForTimeout(700); // the second save now waits for the first
    release();
    await expect.poll(() => saved().illustrator.primary.model).toBe('claude-opus-5-5');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Test Figures' })).toBeEnabled();
    expect(probes).toBe(0);
  });

  test('a test that ends after its model was changed does not answer for the new one', async ({ page }) => {
    const { other } = await mockSettings(page);
    const replies: ((detail: string) => void)[] = [];
    await page.route(/\/api\/connections\/probe$/, (route) => new Promise<void>((done) => { replies.push((detail) => { void answer(route, { ok: true, ms: 1000, detail }).then(done); }); }));
    await page.goto('/connections?advanced=1');
    const test = page.getByRole('button', { name: 'Test Figures' });
    await test.click();
    await expect.poll(() => replies.length).toBe(1);
    await page.getByRole('button', { name: /^Figures, first choice/ }).click();
    await page.getByRole('dialog', { name: 'Figures, first choice' }).getByRole('button', { name: 'Sonnet 5', exact: true }).click();
    await page.keyboard.press('Escape');
    await test.click();
    await expect.poll(() => replies.length).toBe(2);
    replies[0]('old model');
    replies[1]('new model');
    await expect(page.getByText('Works (1.0 s). new model')).toBeVisible();
    await expect(page.getByText('old model')).toHaveCount(0);
    // Another tab gives the step a new model, which arrives with the answer to a save made here.
    other({ illustrator: { primary: claude('claude-opus-5-5') } });
    await page.getByRole('button', { name: /^Sections, first choice/ }).click();
    await page.getByRole('dialog', { name: 'Sections, first choice' }).getByRole('button', { name: 'Sonnet 5', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Figures, first choice: Opus 5\.5/ })).toBeVisible();
    await expect(page.getByText('new model')).toHaveCount(0);
  });
});
