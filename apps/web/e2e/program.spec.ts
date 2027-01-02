import { expect, test, type Page } from '@playwright/test';
import { mockApi, mockData } from './mocks';

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

const PANEL = 'What the check against the course program found';

/** Setup keeps the course program in one line: open it and return it. */
async function openProgram(page: Page) {
  const line = page.locator('#su-line-program');
  await line.locator('> h3 > button').click();
  return line;
}

test.describe('course program in Setup', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test('shows the parsed items, saves edits, and keeps keys of existing items', async ({ page }) => {
    await page.goto('/books/p1/settings');
    const save = page.getByRole('button', { name: 'Save changes' });
    // The closed line says what is there, and the list is not on the page until it opens.
    await expect(page.locator('#su-line-program')).toContainText(/8 items, read on /);
    await expect(page.getByLabel('Title of item 1')).toHaveCount(0);
    const card = await openProgram(page);
    await expect(card.getByLabel('Title of item 1')).toHaveValue('Limiti di successioni');
    await expect(card.getByLabel('Program text')).toHaveValue(/Modalità d’esame/);
    await expect(save).toBeDisabled();

    await card.getByLabel('Title of item 1').fill('Limiti di successioni numeriche');
    await card.getByRole('button', { name: 'Add item' }).click();
    await card.getByLabel('Title of item 9').fill('Teorema dei valori intermedi');
    await card.getByLabel('Proofs asked').last().fill('Teorema degli zeri');
    await card.getByLabel('Proofs are asked').check();
    await card.getByLabel('Summary').fill('Scritto di 2 ore.');
    await expect(card.getByText('Unsaved changes')).toBeVisible();

    // Enter inside the program must not save the page.
    let sent = 0;
    page.on('request', (r) => { if (r.method() !== 'GET') sent++; });
    await card.getByLabel('Title of item 9').press('Enter');
    await expect(save).toBeEnabled();
    expect(sent).toBe(0);

    const put = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/program/items'));
    await save.click();
    const body = (await put).postDataJSON() as { items: { key: string; title: string; proofs: string[] }[]; examFormat: { proofs: string; summary: string } };
    expect(body.items).toHaveLength(9);
    expect(body.items[0]).toMatchObject({ key: 'limiti-successioni', title: 'Limiti di successioni numeriche' });
    expect(body.items[8]).toMatchObject({ key: 'teorema-dei-valori-intermedi', proofs: ['Teorema degli zeri'] });
    expect(body.examFormat).toMatchObject({ proofs: 'required', summary: 'Scritto di 2 ore.' });
    await expect(page.getByText('Setup saved')).toBeVisible();
    await expect(card.getByText('Unsaved changes')).toHaveCount(0);
    expect(sent).toBe(1); // the list only: the text was not edited

    await page.reload();
    await expect((await openProgram(page)).getByLabel('Title of item 9')).toHaveValue('Teorema dei valori intermedi');
  });

  test('reading again asks first, shows the run, then returns the new list', async ({ page }) => {
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    await card.getByLabel('Course guide address').fill('not an address');
    await expect(card.getByText('Use a full address that starts with https://.')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Read again' })).toBeDisabled();
    await card.getByLabel('Course guide address').fill('https://didattica.polito.it/guide');
    await card.getByRole('button', { name: 'Read again' }).click();
    await expect(page.getByRole('dialog')).toContainText('replaced by a fresh reading');
    await page.getByRole('dialog').getByRole('button', { name: 'Read again' }).click();
    await expect(card.getByText('Reading the program', { exact: true })).toBeVisible();
    await expect(card.getByLabel('Title of item 1')).toBeVisible({ timeout: 15_000 });
    await expect(card.getByText('Reading the program', { exact: true })).toHaveCount(0);
  });

  test('what you type before the saved program has loaded is not overwritten by it', async ({ page }) => {
    // The saved program arrives late, as on a slow CI runner: the fields wait for it instead of taking typing it then replaces.
    // The first load is held until the test has looked at the loading state, so a slow runner cannot let it finish early.
    let first = true;
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    await page.route('**/api/projects/p1/program', async (route) => {
      if (route.request().method() === 'GET' && first) { first = false; await held; }
      await route.fallback();
    });
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    // While it loads, the card says so above its disabled fields.
    await expect(card.getByRole('status').filter({ hasText: 'Loading the saved program' })).toBeVisible();
    await expect(card.getByLabel('Course guide address')).toBeDisabled();
    release();
    await card.getByLabel('Course guide address').fill('not an address');
    await expect(card.getByLabel('Program text')).toHaveValue(/Modalità d’esame/);
    await expect(card.getByText('Loading the saved program')).toHaveCount(0);
    await expect(card.getByLabel('Course guide address')).toHaveValue('not an address');
    await expect(card.getByText('Use a full address that starts with https://.')).toBeVisible();
  });

  test('what is typed while the program is being saved stays, and is saved with the next save', async ({ page }) => {
    let release = () => {};
    let held = new Promise<void>((r) => { release = r; });
    const sent: { path: string; body: { text?: string; items?: { key: string; title: string }[] } }[] = [];
    await page.route(/\/program(\/items)?$/, async (route) => {
      if (route.request().method() === 'PUT') { sent.push({ path: new URL(route.request().url()).pathname.split('/p1/')[1], body: route.request().postDataJSON() }); await held; }
      await route.fallback();
    });
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    const save = page.getByRole('button', { name: 'Save changes' });
    const text = card.getByLabel('Program text');

    // The list is on its way: the author goes on with the new item and the text.
    await card.getByRole('button', { name: 'Add item' }).click();
    await card.getByLabel('Title of item 9').fill('Teorema degli zeri');
    await save.click();
    await expect.poll(() => sent.length).toBe(1);
    await card.getByLabel('Title of item 9').fill('Teorema degli zeri e di Weierstrass');
    await text.fill('Programma nuovo');
    release();
    await expect(page.getByText('Setup saved')).toBeVisible();
    await expect(text).toHaveValue('Programma nuovo');
    await expect(card.getByLabel('Title of item 9')).toHaveValue('Teorema degli zeri e di Weierstrass');
    await expect(card.getByText('Unsaved changes')).toBeVisible();

    // Only the text and the changed list are sent, the text first, and the item keeps the key it was saved with.
    held = new Promise<void>((r) => { release = r; });
    await save.click();
    await expect.poll(() => sent.length).toBe(2);
    await text.fill('Programma nuovo, seconda parte');
    release();
    await expect.poll(() => sent.length).toBe(3);
    expect(sent.map((s) => s.path)).toEqual(['program/items', 'program', 'program/items']);
    expect(sent[1].body.text).toBe('Programma nuovo');
    expect(sent[2].body.items![8]).toMatchObject({ key: 'teorema-degli-zeri', title: 'Teorema degli zeri e di Weierstrass' });
    await expect(save).toBeEnabled();
    await expect(text).toHaveValue('Programma nuovo, seconda parte');
    await expect(card.getByText('Unsaved changes')).toBeVisible();

    // A save of the text alone, with more typed meanwhile.
    held = new Promise<void>((r) => { release = r; });
    await save.click();
    await expect.poll(() => sent.length).toBe(4);
    await text.fill('Programma nuovo, terza parte');
    release();
    await expect(save).toBeEnabled();
    await expect(text).toHaveValue('Programma nuovo, terza parte');
    await save.click();
    await expect.poll(() => sent.length).toBe(5);
    expect(sent[4]).toMatchObject({ path: 'program', body: { text: 'Programma nuovo, terza parte' } });
    await expect(card.getByText('Unsaved changes')).toHaveCount(0);
  });

  test('text typed while Read again is being sent stays as an unsaved change', async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((r) => { release = r; });
    let asked = 0;
    await page.route(/\/program$/, async (route) => { if (route.request().method() === 'PUT') { asked++; await held; } await route.fallback(); });
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    await card.getByRole('button', { name: 'Read again' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Read again' }).click();
    await expect.poll(() => asked).toBe(1);
    await card.getByLabel('Program text').fill('Scritto durante l’invio');
    release();
    await expect(card.getByText('Reading the program', { exact: true })).toBeVisible();
    await expect(card.getByText('Reading the program', { exact: true })).toHaveCount(0, { timeout: 15_000 });
    await expect(card.getByLabel('Program text')).toHaveValue('Scritto durante l’invio');
    await expect(card.getByText('Unsaved changes')).toBeVisible();
  });

  test('the book without a program shows the empty line, and Save changes keeps pasted text without reading it', async ({ page }) => {
    await page.unrouteAll();
    await mockApi(page, { program: false });
    await page.goto('/books/p1/settings');
    await expect(page.locator('#su-line-program')).toContainText('Not added');
    const card = await openProgram(page);
    await expect(card.getByRole('button', { name: 'Read program' })).toBeDisabled();
    await card.getByLabel('Program text').fill('Programma\n1. Derivate');
    await expect(card.getByRole('button', { name: 'Read program' })).toBeEnabled();
    await expect(card.getByLabel('Title of item 1')).toHaveCount(0);
    const put = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/program'));
    await page.getByRole('button', { name: 'Save changes' }).click();
    expect((await put).postDataJSON()).toEqual({ text: 'Programma\n1. Derivate', url: null, read: false, base: { text: '', url: null } });
    await expect(card).toContainText('Saved, not read yet');
    await expect(card.getByText('Unsaved changes')).toHaveCount(0);
  });
});

test.describe('New book', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  /** Answers the create request with a book whose id the mock of the program accepts. */
  async function createsBook(page: Page) {
    const posted: Record<string, unknown>[] = [];
    await page.route(/\/api\/projects$/, (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      posted.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...mockData().projects[1], id: 'p9' }) });
    });
    return posted;
  }

  test('asks the six questions, keeps the rest in More options and saves the pasted program unread', async ({ page }) => {
    const posted = await createsBook(page);
    await page.goto('/new');
    await expect(page.getByRole('heading', { name: 'New book', level: 1 })).toBeVisible();
    await expect(page.getByLabel('Authors')).toHaveCount(0);
    await page.getByRole('button', { name: /More options/ }).click();
    await expect(page.getByLabel('Keep them with a note')).not.toBeChecked();
    await expect(page.getByLabel('Remove off-program sections')).toBeChecked();

    await page.getByLabel('Title', { exact: true }).fill('Economia dei media');
    await page.getByLabel('Course or module', { exact: true }).fill('Economia dei media');
    await page.getByLabel('Oral', { exact: true }).check();
    await page.getByLabel('Course program (optional)').fill('Modulo 1. Industrie culturali');
    const put = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/program'));
    await page.getByRole('button', { name: 'Create book' }).click();
    expect((await put).postDataJSON()).toEqual({ text: 'Modulo 1. Industrie culturali', url: null, read: false });
    await expect(page).toHaveURL(/\/books\/p9\/sources$/);
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ title: 'Economia dei media', slug: 'economia-dei-media', options: { examKinds: ['oral'] } });
  });

  test('names what is missing and opens More options for a problem inside it', async ({ page }) => {
    const posted = await createsBook(page);
    await page.goto('/new');
    await page.getByRole('button', { name: 'Create book' }).click();
    await expect(page.getByRole('region', { name: 'Next action' }).getByText('Add a title.')).toBeVisible();
    await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
    // A title with no Latin letters gives no file name, which only More options shows.
    await page.getByLabel('Title', { exact: true }).fill('微积分');
    await page.getByLabel('Course or module', { exact: true }).fill('Analisi');
    await page.getByRole('button', { name: 'Create book' }).click();
    await expect(page.getByLabel('File name')).toBeFocused();
    expect(posted).toHaveLength(0);
  });

  test('a program that cannot be saved goes with the author to Setup, where it can be saved again', async ({ page }) => {
    // The new book has no program, for the reads and for the writes of the mock alike.
    await page.unrouteAll();
    await mockApi(page, { program: false });
    await createsBook(page);
    let fail = true;
    await page.route(/\/api\/projects\/p9\/program$/, (route) => {
      if (route.request().method() === 'PUT' && fail) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'boom', message: 'The disk is full.' } }) });
      if (route.request().method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: 'null' });
      return route.fallback();
    });
    await page.goto('/new');
    await page.getByLabel('Title', { exact: true }).fill('Economia dei media');
    await page.getByLabel('Course or module', { exact: true }).fill('Economia');
    await page.getByLabel('Course program (optional)').fill('Modulo 1. Industrie culturali');
    await page.getByRole('button', { name: 'Create book' }).click();
    await expect(page).toHaveURL(/\/books\/p9\/settings$/);
    await expect(page.getByRole('alert')).toContainText('The disk is full.');
    await expect(page.locator('#su-line-program').getByLabel('Program text')).toHaveValue('Modulo 1. Industrie culturali');
    await expect(page.locator('#su-line-program')).toContainText('Unsaved changes');
    fail = false;
    const put = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/program'));
    await page.getByRole('button', { name: 'Save changes' }).click();
    expect((await put).postDataJSON()).toEqual({ text: 'Modulo 1. Industrie culturali', url: null, read: false, base: { text: '', url: null } });
    await expect(page.getByText('The book was created, but')).toHaveCount(0);
  });
});

test.describe('course program saved in two windows', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });
  const stored = (page: Page) => page.evaluate(async () => ((await (await fetch('/api/projects/p1/program')).json()) as { text: string }).text);
  /** What another tab does: a save this screen has not seen. */
  const saveElsewhere = (page: Page, text: string) => page.evaluate((t) => fetch('/api/projects/p1/program', { method: 'PUT', body: JSON.stringify({ text: t, url: null, read: false }) }).then((r) => r.status), text);

  test('the older window is asked, and what was typed is there in either choice', async ({ page }) => {
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    const text = card.getByLabel('Program text');
    const save = page.getByRole('button', { name: 'Save changes' });
    await text.fill('Bozza della seconda finestra');
    expect(await saveElsewhere(page, 'Testo della prima finestra')).toBe(200);
    await save.click();

    await expect(card.getByText('The course program was saved somewhere else')).toBeVisible();
    await expect(page.getByText('Open the Course program line and choose which version to keep.')).toBeVisible();
    // A second Enter must not choose a version, so focus is on the notice and not on one of its buttons.
    await save.click();
    await expect(page.locator('#pg-clash')).toBeFocused();
    await expect(text).toHaveValue('Bozza della seconda finestra');
    await expect(card.getByLabel('The other version')).toHaveValue(/Testo della prima finestra/);
    await expect(card.getByRole('button', { name: 'Read again' })).toBeDisabled();
    expect(await stored(page)).toBe('Testo della prima finestra');

    await card.getByRole('button', { name: 'Load the other version' }).click();
    await expect(text).toHaveValue('Testo della prima finestra');
    await expect(card.getByLabel('The version you did not keep')).toHaveValue(/Bozza della seconda finestra/);
    await expect(page.getByText('Setup was not saved')).toHaveCount(0);
    await card.getByRole('button', { name: 'Put it back in the fields' }).click();
    await expect(text).toHaveValue('Bozza della seconda finestra');
    await save.click();
    await expect(page.getByText('Setup saved')).toBeVisible();
    expect(await stored(page)).toBe('Bozza della seconda finestra');
  });

  test('saving mine over it keeps the other version on screen', async ({ page }) => {
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    await card.getByLabel('Program text').fill('La mia versione');
    await saveElsewhere(page, 'L’altra versione');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await card.getByRole('button', { name: 'Save my version over it' }).click();
    await expect(page.getByText('Course program saved')).toBeVisible();
    await expect(card.getByText('The course program was saved somewhere else')).toHaveCount(0);
    await expect(card.getByText('Unsaved changes')).toHaveCount(0);
    await expect(card.getByLabel('Program text')).toHaveValue('La mia versione');
    await expect(card.getByLabel('The version you did not keep')).toHaveValue(/L’altra versione/);
    expect(await stored(page)).toBe('La mia versione');
  });
});

test.describe('outline with a program', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  test('the program coverage names what is missing, and an item can be left out with a reason', async ({ page }) => {
    await page.goto('/books/p1/outline');
    await expect(page.getByText(/Course program: \d+ of \d+ items have a section\./)).toBeVisible();
    await page.getByRole('button', { name: /^Program coverage/ }).click();
    const cov = page.locator('#ol-program');
    await expect(cov.getByText('2 without a section')).toBeVisible();
    await expect(cov.getByText('Integrali impropri')).toBeVisible();
    await expect(cov.getByText('Il programma le rimanda al corso di Analisi 2.')).toBeVisible();

    await cov.getByRole('button', { name: 'Leave out' }).first().click();
    await cov.getByLabel(/Reason for leaving out/).fill('Fuori dal tempo del corso');
    await cov.locator('form').getByRole('button', { name: 'Leave out' }).click();
    await expect(cov.getByText('1 without a section')).toBeVisible();
    await expect(cov.getByText('Fuori dal tempo del corso')).toBeVisible();
  });

  test('a section says when it teaches no item of the program, and teaching a left-out item clears its exclusion', async ({ page }) => {
    await page.goto('/books/p1/outline');
    await page.getByRole('button', { name: /^Program coverage/ }).click();
    const cov = page.locator('#ol-program');
    await expect(cov.getByText('Il programma le rimanda al corso di Analisi 2.')).toBeVisible();
    await page.getByRole('button', { name: /Limiti e continuità/ }).click();
    const row = page.locator('.ol-section', { hasText: 'Continuità' });
    await expect(row.getByText('No item of the course program.')).toBeVisible();
    await row.getByRole('button', { name: 'Edit section 1.3' }).click();
    const picker = row.getByRole('group', { name: 'Program items' });
    await picker.getByLabel('Equazioni differenziali').check();
    await expect(cov.getByText('Il programma le rimanda al corso di Analisi 2.')).toHaveCount(0);

    await picker.getByLabel('Equazioni differenziali').uncheck();
    await expect(cov.getByText('Equazioni differenziali')).toBeVisible();
  });
});

test.describe('alignment panel', () => {
  test('checks, selects findings, and applies after a confirm', async ({ page }) => {
    await mockApi(page, { alignment: false });
    await page.goto('/books/p1/review');
    const checks = page.getByRole('region', { name: 'Check the book' });
    await expect(checks.getByText('Compares the outline')).toContainText('It has not run yet.');
    const panel = page.getByRole('region', { name: PANEL });
    await expect(panel).toHaveCount(0);

    await checks.getByRole('button', { name: 'Check against the course program' }).click();
    for (const group of ['Missing from the book', 'Too thin for the exam', 'Proofs the exam asks', 'Outside the program', 'Order', 'Exam guides']) {
      await expect(panel.getByText(group, { exact: true })).toBeVisible();
    }
    await expect(panel.getByText('Serie numeriche', { exact: true }).first()).toBeVisible();
    await expect(panel.getByText('Whole section', { exact: true })).toBeVisible();
    // Everything that can be applied starts selected; order findings cannot be.
    const boxes = panel.getByRole('checkbox');
    await expect(boxes).toHaveCount(8);
    const order = panel.getByRole('checkbox', { name: /Cannot be applied/ });
    await expect(order).toBeDisabled();
    await expect(order).not.toBeChecked();
    await expect(panel.getByRole('button', { name: 'Match the book (7)' })).toBeEnabled();

    // Leave out the exam guide.
    await panel.getByRole('checkbox', { name: /Chapter 2 has exam questions/ }).uncheck();
    await expect(panel.getByRole('button', { name: 'Match the book (6)' })).toBeEnabled();

    await panel.getByRole('button', { name: 'Match the book (6)' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Adds 2 sections for missing program items');
    await expect(dialog).toContainText('Removes 1 section from the outline');
    await expect(dialog).toContainText('Cuts 1 off-program passage');
    await expect(dialog).toContainText('Put back returns each one to where it was');
    await expect(dialog).not.toContainText('exam guide');

    const post = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/alignment/apply'));
    await dialog.getByRole('button', { name: 'Match the book' }).click();
    const body = (await post).postDataJSON() as { reportId: string; findings: number[] };
    expect(body).toEqual({ reportId: 'al2', findings: [0, 1, 2, 3, 4, 5] });

    await expect(panel.getByText('Removed section 1.3 Continuità from the outline.')).toBeVisible();
    const removed = panel.getByRole('list', { name: 'Removed sections' });
    await removed.getByRole('button', { name: 'Put back' }).click();
    await expect(removed.getByText(/^Put back /)).toBeVisible();
    await expect(removed.getByRole('button', { name: 'Put back' })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: /Match the book/ })).toHaveCount(0);
    await expect(checks.getByRole('button', { name: 'Check against the course program' })).toBeEnabled();
  });

  test('without a program the check is off and points to Setup', async ({ page }) => {
    await mockApi(page, { program: false });
    await page.goto('/books/p1/review');
    const checks = page.getByRole('region', { name: 'Check the book' });
    await expect(checks.getByText('This book has no course program yet.')).toBeVisible();
    await expect(checks.getByRole('link', { name: 'Add it in Setup' })).toHaveAttribute('href', '/books/p1/settings');
    await expect(checks.getByRole('button', { name: 'Check against the course program' })).toBeDisabled();
  });

  test('a report on an older outline cannot be applied', async ({ page }) => {
    await mockApi(page, { staleReport: true });
    await page.goto('/books/p1/review');
    await page.getByRole('button', { name: 'See the result' }).click();
    const panel = page.getByRole('region', { name: PANEL });
    await expect(panel.getByText('The outline changed after this check')).toBeVisible();
    await expect(panel.getByRole('button', { name: /Match the book/ })).toBeDisabled();
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('the program line, outline and alignment fit the width', async ({ page }) => {
    await mockApi(page);
    await page.goto('/books/p1/settings');
    await expect((await openProgram(page)).getByLabel('Title of item 1')).toBeVisible();
    await noOverflow(page);
    await page.goto('/books/p1/outline');
    await page.getByRole('button', { name: /^Program coverage/ }).click();
    await expect(page.locator('#ol-program').getByText('Integrali impropri')).toBeVisible();
    await noOverflow(page);
    await page.goto('/books/p1/review');
    await page.getByRole('button', { name: 'See the result' }).click();
    await expect(page.getByRole('region', { name: PANEL })).toBeVisible();
    await noOverflow(page);
  });
});

test.describe('course program in Setup, changed from two places', () => {
  test.beforeEach(async ({ page }) => { await mockApi(page); });

  const removeElsewhere = (page: Page) => page.evaluate(async () => { await fetch('/api/projects/p1/program', { method: 'DELETE' }); });
  /** What the service took. A refused save changed nothing. */
  function programWrites(page: Page) {
    const list: { method: string; path: string; body: any }[] = [];
    page.on('response', (res) => { const r = res.request(); const path = new URL(r.url()).pathname; if (res.ok() && r.method() !== 'GET' && path.includes('/program')) list.push({ method: r.method(), path, body: r.postDataJSON() }); });
    return list;
  }

  test('item edits of a program removed elsewhere are not called saved, and the author brings them back or discards them', async ({ page }) => {
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    const text = await card.getByLabel('Program text').inputValue();
    await card.getByLabel('Title of item 1').fill('Titolo cambiato');
    await removeElsewhere(page);
    const writes = programWrites(page);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Setup was not saved' })).toContainText('removed somewhere else');
    await expect(page.getByText('Setup saved')).toHaveCount(0);
    const gone = card.getByRole('alert').filter({ hasText: 'The course program was removed somewhere else' });
    await expect(gone).toBeVisible();
    await expect(card.getByLabel('Title of item 1')).toHaveValue('Titolo cambiato');
    // Save changes again sends nothing until the author chooses.
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(gone.getByRole('button', { name: 'Bring it back with my edits' })).toBeFocused();
    expect(writes).toEqual([]);

    await gone.getByRole('button', { name: 'Bring it back with my edits' }).click();
    await expect(page.getByText('Course program saved')).toBeVisible();
    await expect(gone).toHaveCount(0);
    expect(writes.map((w) => [w.method, w.path])).toEqual([['PUT', '/api/projects/p1/program'], ['PUT', '/api/projects/p1/program/items']]);
    expect(writes[0].body).toMatchObject({ text, read: false });
    expect(writes[1].body.items).toHaveLength(8);
    expect(writes[1].body.items[0].title).toBe('Titolo cambiato');
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  test('edits that could not be brought back stay on screen and can be corrected', async ({ page }) => {
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    await card.getByLabel('Title of item 2').fill('Titolo cambiato');
    await removeElsewhere(page);
    await page.route('**/program/items', (route) => {
      const { items } = route.request().postDataJSON() as { items: { title: string }[] };
      return items.every((i) => i.title) ? route.fallback() : route.fulfill({ status: 400, json: { error: { code: 'invalid', message: 'An item has no title.' } } });
    });
    await page.getByRole('button', { name: 'Save changes' }).click();
    await card.getByLabel('Title of item 1').fill('');
    await card.getByRole('button', { name: 'Bring it back with my edits' }).click();
    await expect(page.getByText('An item has no title.')).toBeVisible();
    await expect(card.getByLabel('Title of item 2')).toHaveValue('Titolo cambiato');
    await card.getByLabel('Title of item 1').fill('Primo');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();
    await expect(card.getByLabel('Title of item 1')).toHaveValue('Primo');
  });

  test('a text edit of a program removed elsewhere does not bring it back by itself', async ({ page }) => {
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    await card.getByLabel('Program text').fill('Programma nuovo.');
    await removeElsewhere(page);
    const writes = programWrites(page);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Setup was not saved' })).toContainText('The course program was removed');
    await expect(card.getByLabel('Program text')).toHaveValue('Programma nuovo.');
    expect(writes).toEqual([]);
    // Saving once more is the author's choice to add it again.
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Setup saved')).toBeVisible();
    expect(writes.map((w) => [w.method, w.path])).toEqual([['PUT', '/api/projects/p1/program']]);
  });

  test('discarding the edits of a removed program leaves it removed', async ({ page }) => {
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    await card.getByLabel('Title of item 1').fill('Titolo cambiato');
    await removeElsewhere(page);
    const writes = programWrites(page);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await card.getByRole('button', { name: 'Discard my edits' }).click();
    await expect(card.getByLabel('Title of item 1')).toHaveCount(0);
    await expect(card.getByLabel('Program text')).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    expect(writes).toEqual([]);
  });

  test('Remove program and a save of the page wait for each other', async ({ page }) => {
    let release = () => {};
    let held = new Promise<void>((r) => { release = r; });
    await page.route(/\/api\/projects\/p1\/program$/, async (route) => { if (route.request().method() !== 'GET') await held; return route.fallback(); });
    await page.goto('/books/p1/settings');
    const card = await openProgram(page);
    const remove = card.getByRole('button', { name: 'Remove program' });
    const save = page.getByRole('button', { name: 'Save changes' });
    await card.getByLabel('Program text').fill('Un altro programma');
    await save.click();
    await expect(remove).toBeDisabled();
    release();
    await expect(page.getByText('Setup saved')).toBeVisible();
    await expect(remove).toBeEnabled();

    held = new Promise<void>((r) => { release = r; });
    await card.getByLabel('Program text').fill('Ancora un altro');
    await remove.click();
    const dialog = page.getByRole('dialog', { name: 'Remove the course program' });
    await dialog.getByRole('button', { name: 'Remove program' }).click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(save).toBeDisabled();
    release();
    await expect(page.getByText('Course program removed')).toBeVisible();
  });
});

