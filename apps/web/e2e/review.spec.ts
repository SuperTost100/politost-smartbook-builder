// Step 5, Review: the groups and their answers, one finding opened, what the AI changed, the checks and the next action.
import { expect, test, type Page } from '@playwright/test';
import type { AiChange, Asset, ReviewIssue, RunSummary } from '@smartbuilder/domain';
import { mockApi, mockData } from './mocks';
import { jobRoutes, jobView, pieceOf, runOf } from './jobMock';
import { overviewOf, reviewRoutes, type ReviewState } from './reviewMocks';

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const issue = (id: string, severity: ReviewIssue['severity'], over: Partial<ReviewIssue> = {}): ReviewIssue => ({ id, projectId: 'p1', nodeId: 's1', questionId: null, revId: null, source: 'review', severity, category: 'clarity', quote: '', message: `Message ${id}`, suggestion: '', status: 'open', resolution: '', createdAt: ago(3), ...over }) as ReviewIssue;
const label = (n: number) => issue(`d${n}`, 'major', { source: 'lint', category: 'difficulty-decoration', quote: `(facile) Esercizio numero ${n} con $x^2$.`, message: 'The text starts with a difficulty label.' });
/** Changes recorded together have one date, as those of one job step do. */
const CHANGED = ago(2);
const change = (id: string, over: Partial<AiChange> = {}): AiChange => ({
  id, projectId: 'p1', nodeId: 's1', questionId: null, reason: 'fix', runId: 'r9', issueIds: ['i1'], model: 'claude-sonnet-5-6',
  before: 'La matrice $A^T A$ è definita positiva, quindi si applica Cholesky.', after: 'Se $A$ ha rango massimo, la matrice $A^T A$ è definita positiva e si applica Cholesky.', field: null, block: 1, state: 'new', createdAt: CHANGED, ...over,
});
const fixRun = (over: Partial<RunSummary> = {}) => runOf({ fixesIssues: true, title: 'Fixing 3 findings', ...over });

async function open(page: Page, state: ReviewState, path = '/books/p1/review') {
  await mockApi(page);
  const idle = { ...mockData().projects[0], activeRun: null };
  await page.route(/\/api\/projects\/p1$/, (route) => route.fulfill({ json: idle }));
  const sent = await reviewRoutes(page, state);
  await page.goto(path);
  await expect(page.getByRole('heading', { level: 1, name: 'Review' })).toBeVisible();
  return sent;
}
const group = (page: Page, name: string) => page.locator('.rv-group').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}`) }) });
const next = (page: Page) => page.getByRole('region', { name: 'Next action' });
const toast = (page: Page, text: string | RegExp) => page.locator('.ui-toast').filter({ hasText: text });
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test.describe('groups', () => {
  const issues = () => [...Array.from({ length: 30 }, (_, i) => label(i + 1)), issue('h1', 'minor', { nodeId: 's2', category: 'missing-hypothesis', quote: 'La matrice $A^T A$ è definita positiva.' }), issue('b1', 'blocker', { questionId: 'q1', source: 'verification', category: 'solution' })];

  test('findings come in groups with plain names, the first one open, 25 at a time and with nothing ticked', async ({ page }) => {
    const sent = await open(page, { issues: issues() });
    await expect(page.getByRole('heading', { name: '32 findings wait for your answer' })).toBeVisible();
    await expect(page.getByText('1 must fix, 30 major, 1 minor')).toBeVisible();
    await expect(page.locator('.rv-group h3')).toHaveText([/The solution does not match the exercise.*1 finding, must fix/, /Difficulty label inside the exercise text.*30 findings, major, in section 1\.1/, /Missing hypothesis.*1 finding, minor, in section 1\.2/]);
    await expect(page.locator('.rv-group').first().getByRole('button', { expanded: true })).toHaveCount(1);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    // Only the list of the open group was asked for, and never the findings of the whole book.
    expect(sent.gets.filter((g) => g.includes('/list'))).toHaveLength(1);

    const g = group(page, 'Difficulty label');
    await g.getByRole('button', { name: /^Difficulty label/ }).click();
    await expect(g.getByText('Fix takes the label out.', { exact: false })).toBeVisible();
    await expect(g.getByText('Fix sends 1 section to the AI.')).toBeVisible();
    await expect(g.locator('.rv-row')).toHaveCount(25);
    await g.getByRole('button', { name: 'Show more (5 left)' }).click();
    await expect(g.locator('.rv-row')).toHaveCount(30);
    await expect(g.locator('.rv-row .katex').first()).toBeVisible();
    await expect(page.locator('main').getByText(/difficulty-decoration|blocker|lint\b/)).toHaveCount(0);
  });

  test('a whole group takes one answer, and the message takes it back', async ({ page }) => {
    const sent = await open(page, { issues: issues() }, '/books/p1/review?kind=difficulty-label');
    const g = group(page, 'Difficulty label');
    await g.getByRole('button', { name: 'Dismiss all' }).click();
    expect(sent.answers).toEqual([{ answer: 'dismissed', kind: 'difficulty-label' }]);
    await expect(g).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Answered (30)' })).toBeVisible();
    await toast(page, '30 findings dismissed.').getByRole('button', { name: 'Take it back' }).click();
    await expect(g).toHaveCount(1);
    expect(sent.answers[1]!.answer).toBe('open');
    expect(sent.answers[1]!.ids).toHaveLength(30);

    await g.getByRole('button', { name: 'Accept all as they are' }).click();
    expect(sent.answers[2]).toEqual({ answer: 'accepted', kind: 'difficulty-label' });
  });

  test('Fix of a group starts a job and says where to follow it', async ({ page }) => {
    const sent = await open(page, { issues: issues(), run: fixRun() }, '/books/p1/review?kind=difficulty-label');
    await group(page, 'Difficulty label').getByRole('button', { name: 'Fix all 30' }).click();
    expect(sent.answers).toEqual([{ answer: 'fix', kind: 'difficulty-label' }]);
    await expect(toast(page, 'The AI is fixing 30 findings.').getByRole('link', { name: 'See the job' })).toHaveAttribute('href', '/books/p1/run/r9');
  });

  test('notes on graphs are answered here and fixed in Extras, so no Fix button counts them', async ({ page }) => {
    await open(page, { issues: [issue('g1', 'minor', { source: 'lint', category: 'compile:graph-lint', message: 'The graph "Carica del condensatore" shows "_C" as written.' })] });
    const g = group(page, 'Look at a graph');
    await expect(g.getByRole('link', { name: 'Open the graphs in Extras' })).toHaveAttribute('href', '/books/p1/extras?tab=graphs');
    await expect(g.getByRole('button', { name: 'Accept it as it is' })).toBeVisible();
    await expect(page.locator('main').getByRole('button', { name: /^(Fix|Add .* to the fix job)/ })).toHaveCount(0);
    await g.locator('.rv-row').click();
    await expect(g.getByRole('button', { name: 'Dismiss', exact: true })).toBeVisible();
    await expect(next(page).getByRole('button', { name: 'Open the next finding' })).toBeVisible();
  });

  test('a list that fails to load says so and can be asked again', async ({ page }) => {
    await mockApi(page);
    let fail = true;
    await page.route(/\/api\/projects\/p1\/findings$/, (route) => (fail ? route.fulfill({ status: 500, json: { error: { code: 'boom', message: 'The findings could not be read.' } } }) : route.fallback()));
    await page.goto('/books/p1/review');
    await expect(page.getByRole('alert')).toContainText('The findings could not be read.', { timeout: 15_000 });
    await expect(page.getByText('Every finding has an answer.')).toHaveCount(0);
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: '2 findings wait for your answer' })).toBeVisible();
  });
});

test.describe('a long group', () => {
  const many = () => Array.from({ length: 102 }, (_, i) => label(i + 1));

  test('a list that fails behind a finding opened from a link can still be asked again', async ({ page }) => {
    await mockApi(page);
    await reviewRoutes(page, { issues: many() });
    let fail = true;
    await page.route(/\/findings\/list\?/, (route) => (fail ? route.fulfill({ status: 500, json: { error: { code: 'boom', message: 'The list could not be read.' } } }) : route.fallback()));
    await page.goto('/books/p1/review?finding=d38');
    const g = group(page, 'Difficulty label');
    await expect(g.locator('[data-finding="d38"]').getByText('What is wrong.')).toBeVisible();
    await expect(g.getByRole('alert')).toContainText('The list could not be read.', { timeout: 15_000 });
    fail = false;
    await g.getByRole('button', { name: 'Try again' }).click();
    await expect(g.locator('.rv-row')).toHaveCount(26);
    await expect(g.getByRole('alert')).toHaveCount(0);
  });

  test('an empty list whose refresh fails says so and can be asked again', async ({ page }) => {
    await page.clock.install();
    await open(page, { issues: many() }, '/books/p1/review?tab=all');
    await page.getByLabel('Severity').selectOption('blocker');
    await expect(page.getByText('No finding matches these filters.')).toBeVisible();
    let fail = true;
    await page.route(/\/findings\/list\?/, (route) => (fail ? route.fulfill({ status: 500, json: { error: { code: 'boom', message: 'The list could not be read.' } } }) : route.fallback()));
    await page.getByLabel('Severity').selectOption('');
    await expect(page.locator('.rv-row').first()).toBeVisible();
    // The kept answer of a filter is read again after ten seconds.
    await page.clock.fastForward(11_000);
    await page.getByLabel('Severity').selectOption('blocker');
    await expect(page.getByRole('alert').filter({ hasText: 'The list could not be read.' })).toBeVisible({ timeout: 15_000 });
    fail = false;
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByText('No finding matches these filters.')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('"Open the next finding" goes on past the hundredth of a group', async ({ page }) => {
    await open(page, { issues: many() }, '/books/p1/review?finding=d100');
    await expect(page.locator('[data-finding="d100"]').getByText('What is wrong.')).toBeVisible();
    const button = next(page).getByRole('button', { name: 'Open the next finding' });
    for (const id of ['d101', 'd102', 'd1']) {
      await button.click();
      await expect(page).toHaveURL(new RegExp(`finding=${id}$`));
    }
  });
});

test.describe('one finding', () => {
  const long = () => issue('h1', 'minor', { nodeId: 's2', category: 'missing-hypothesis', quote: 'La matrice $A^T A$ è definita positiva.', message: 'Vale solo se $A$ ha rango massimo.', suggestion: 'Aggiungere l\'ipotesi.' });

  test('opened, it shows the quote as in the book, what is wrong, who found it, what Fix does and the answers', async ({ page }) => {
    const sent = await open(page, { issues: [long(), issue('h2', 'minor', { category: 'missing-hypothesis' })], details: { h1: { quoteState: 'changed', outcome: 'The rewritten passage still left out the hypothesis.' } }, run: fixRun() });
    const row = page.locator('[data-finding="h1"]');
    await row.locator('.rv-row').click();
    await expect(page).toHaveURL(/finding=h1/);
    await expect(row.locator('.rv-quote .katex')).toHaveCount(1);
    await expect(row).toContainText('1.2 Limiti notevoli');
    await expect(row).toContainText('Found by the review of the text');
    await expect(row).toContainText('What is wrong. Vale solo se');
    await expect(row).toContainText('Suggested. Aggiungere l\'ipotesi.');
    await expect(row).toContainText('What Fix does. Fix adds the condition');
    await expect(row).toContainText('The text has changed since this was reported.');
    await expect(row).toContainText('What happened. The rewritten passage still left out the hypothesis.');
    await expect(row.getByRole('link', { name: 'Open in the text' })).toHaveAttribute('href', '/books/p1/manuscript/s2?issue=h1');
    // The answer goes out, the finding leaves the list, and focus is on the one that takes its place.
    await row.getByRole('button', { name: 'Accept as it is' }).click();
    expect(sent.answers).toEqual([{ answer: 'accepted', ids: ['h1'] }]);
    await expect(row).toHaveCount(0);
    await expect(page.locator('[data-finding="h2"] .rv-row')).toBeFocused();
    await expect(page).not.toHaveURL(/finding=/);
  });

  test('"I fixed it by hand" and Fix send their own answer', async ({ page }) => {
    const sent = await open(page, { issues: [long(), issue('h2', 'minor', { category: 'missing-hypothesis' })], run: fixRun() }, '/books/p1/review?finding=h1');
    await page.locator('[data-finding="h1"]').getByRole('button', { name: 'I fixed it by hand' }).click();
    await expect(toast(page, '1 finding marked as fixed by hand.')).toBeVisible();
    await page.locator('[data-finding="h2"] .rv-row').click();
    await page.locator('[data-finding="h2"]').getByRole('button', { name: 'Fix', exact: true }).click();
    await expect(toast(page, 'The AI is fixing 1 finding.')).toBeVisible();
    expect(sent.answers).toEqual([{ answer: 'fixed', ids: ['h1'] }, { answer: 'fix', ids: ['h2'] }]);
  });

  test('a link opens a finding beyond the first page, and one that has an answer in its own tab', async ({ page }) => {
    const issues = [...Array.from({ length: 40 }, (_, i) => label(i + 1)), issue('a1', 'major', { status: 'dismissed' })];
    await open(page, { issues }, '/books/p1/review?finding=d38');
    await expect(page.locator('[data-finding="d38"]').getByText('What is wrong.')).toBeVisible();
    await expect(page.locator('.rv-rows .rv-row')).toHaveCount(26);

    await page.goto('/books/p1/review?finding=a1');
    await expect(page.getByRole('tab', { selected: true })).toHaveText('Answered (1)');
    const answered = page.locator('[data-finding="a1"]');
    await expect(answered).toContainText('Dismissed');
    await answered.getByRole('button', { name: 'Open it again' }).click();
    await expect(page.getByRole('tab', { name: 'To answer (41)' })).toBeVisible();

    await page.goto('/books/p1/review?finding=gone');
    await expect(page.getByText('The finding of this link is no longer in the book.', { exact: false })).toBeVisible({ timeout: 15_000 });
  });

  test('a finding of an exercise opens the exercise', async ({ page }) => {
    await open(page, { issues: [issue('q', 'blocker', { nodeId: 'c1', questionId: 'q1', source: 'verification', category: 'solution' })] }, '/books/p1/review?finding=q');
    const row = page.locator('[data-finding="q"]');
    await expect(row).toContainText('Exam question X2023-1');
    await expect(row).toContainText('Fix corrects the exercise, then solves it again');
    await row.getByRole('link', { name: 'Open in the text' }).click();
    await expect(page).toHaveURL(/\/practice\?tab=exam&q=q1$/);
  });

  test('a message of the text rules is shown as written, dollar signs included, and a reviewer\'s message shows its formula', async ({ page }) => {
    const wrong = 'Display math ($$) and inline math ($) in the same block; separate them with a blank line.';
    await open(page, { issues: [issue('l1', 'major', { source: 'lint', category: 'math-mixed', quote: 'Testo', message: wrong }), issue('r1', 'major', { quote: 'Testo', message: 'The bound $x^2 \\le 4$ needs $x$ real.' })] }, '/books/p1/review?finding=l1');
    const says = (id: string) => page.locator(`[data-finding="${id}"] .rv-say`).filter({ hasText: 'What is wrong.' });
    await expect(says('l1')).toHaveText(`What is wrong. ${wrong}`);
    await expect(says('l1').locator('.katex')).toHaveCount(0);
    await group(page, 'Hard to follow').getByRole('button', { name: /^Hard to follow/ }).click();
    await page.locator('[data-finding="r1"] .rv-row').click();
    await expect(says('r1').locator('.katex')).toHaveCount(2);
  });

  test('a finding about a figure shows its drawing, and one that cannot be tied to a drawing shows none', async ({ page }) => {
    const asset = (over: Partial<Asset>) => ({ id: 'a1', projectId: 'p1', nodeId: 's1', filename: 'rc-filter.svg', mime: 'image/svg+xml', origin: 'plot', spec: null, caption: 'Risposta in frequenza del filtro RC', alt: 'Diagramma di Bode', checks: [], createdAt: ago(60), ...over });
    await mockApi(page);
    await reviewRoutes(page, { issues: [
      issue('f1', 'major', { category: 'figure', message: 'The label C is drawn over the label Vout.', quote: ':::image{src="assets/rc-filter.svg" alt="Diagramma di Bode"}' }),
      issue('f3', 'major', { category: 'figure', message: 'A figure of this section has thin lines.' }),
    ] });
    await page.route(/\/api\/projects\/p1\/assets$/, (route) => route.fulfill({ json: [asset({}), asset({ id: 'a2', filename: 'bode-phase.svg', caption: 'Fase del filtro RC', alt: 'Fase' })] }));
    await page.route(/\/api\/assets\/\w+\/file$/, (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#fff"/></svg>' }));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/books/p1/review?finding=f1');
    const tied = page.locator('[data-finding="f1"]');
    await expect(tied.locator('.rv-thumb img')).toHaveAttribute('src', '/api/assets/a1/file');
    await expect(tied.locator('.rv-quote')).toHaveText('Diagramma di Bode');
    await noSideways(page);
    await page.locator('[data-finding="f3"] .rv-row').click();
    await expect(page.locator('[data-finding="f3"]').getByText('What is wrong.')).toBeVisible();
    await expect(page.locator('.rv-thumb')).toHaveCount(0);
  });
});

test.describe('while a fix job runs', () => {
  const setup = async (page: Page, status: RunSummary['status'] = 'running') => {
    const run = fixRun({ status });
    const issues = [issue('h1', 'minor', { category: 'missing-hypothesis' }), issue('h2', 'minor', { category: 'notation' }), issue('x1', 'major', { fixing: true, category: 'notation' }), issue('i1', 'major', { status: 'fixed', category: 'missing-hypothesis' })];
    const state: ReviewState = { issues, run, overview: { fixJob: { runId: 'r9', status }, job: run }, changes: Array.from({ length: 6 }, (_, i) => change(`ch${i + 1}`)) };
    const sent = await open(page, state);
    await jobRoutes(page, jobView(run, { title: 'Fixing 39 findings', progress: { unit: 'finding', total: 39, done: 27, now: 3, queued: 8, failed: 1 } }));
    await page.reload();
    return { sent, state };
  };

  test('the job says how far it is, the groups are closed, and Fix joins the job', async ({ page }) => {
    const { sent } = await setup(page);
    const job = page.getByRole('region', { name: 'The fix job' });
    await expect(job).toContainText('AI working');
    await expect(job).toContainText('27 fixed, 3 being fixed now, 8 in the queue, 1 could not be fixed.');
    await expect(job.getByRole('link', { name: 'See the job' })).toHaveAttribute('href', '/books/p1/run/r9');
    await expect(page.locator('.rv-group').getByRole('button', { expanded: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '2 findings wait for your answer' })).toBeVisible();

    // The checks are off and say why.
    const checks = page.getByRole('region', { name: 'Check the book' });
    await expect(checks).toContainText('The checks wait until the fix job ends, because the text is changing.');
    for (const name of ['Check what changed', 'Check the whole book', 'Check against the course program']) await expect(checks.getByRole('button', { name })).toBeDisabled();
    await expect(checks.getByRole('button', { name: 'Add a finding' })).toBeEnabled();

    // "Open the next finding" goes through the groups in order.
    await expect(next(page)).toContainText('The AI is working: fixing 39 findings. 27 are fixed so far');
    await next(page).getByRole('button', { name: 'Open the next finding' }).click();
    await expect(page.locator('[data-finding="h1"] .rv-row')).toBeFocused();
    await expect(page.locator('[data-finding="h1"]').getByRole('button', { name: 'Add to the fix job' })).toBeVisible();
    await next(page).getByRole('button', { name: 'Open the next finding' }).click();
    await expect(page.locator('[data-finding="h2"] .rv-row')).toBeFocused();
    await page.locator('[data-finding="h2"]').getByRole('button', { name: 'Add to the fix job' }).click();
    await expect(toast(page, '1 finding added to the fix job.')).toBeVisible();
    expect(sent.answers).toEqual([{ answer: 'fix', ids: ['h2'] }]);
  });

  test('a finding in the job has no answers, and what the job fixed is undone or kept together', async ({ page }) => {
    const { sent, state } = await setup(page);
    const fixed = page.getByRole('region', { name: 'Fixed by the job so far (6)' });
    await expect(fixed.locator('.rv-row')).toHaveCount(3);
    await fixed.getByRole('button', { name: 'Show the other 3 fixes' }).click();
    await expect(fixed.locator('.rv-row')).toHaveCount(6);
    await fixed.getByRole('button', { name: 'Undo all 6' }).click();
    const ask = page.getByRole('dialog', { name: 'Undo all 6' });
    await expect(ask).toContainText('The 6 passages go back to how they were');
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await fixed.getByRole('button', { name: 'Keep all 6' }).click();
    await expect(fixed).toHaveCount(0);
    expect(sent.decisions).toEqual([{ action: 'keep', runId: 'r9', until: state.changes![0]!.createdAt }]);

    await page.getByRole('tab', { name: 'Being fixed (1)' }).click();
    const held = page.locator('[data-finding="x1"]');
    await held.locator('.rv-row').click();
    await expect(held).toContainText('The fix job has this finding, so it takes no other answer now.');
    await expect(held.getByRole('button', { name: /Fix|Accept|Dismiss/ })).toHaveCount(0);
  });

  test('a job that is stopping takes no new fix, and Accept still works', async ({ page }) => {
    await setup(page, 'cancelling');
    await page.locator('.rv-group').first().getByRole('button').first().click();
    const g = page.locator('.rv-group').first();
    await expect(g.getByRole('button', { name: 'Add it to the fix job' })).toBeDisabled();
    await expect(g).toContainText('The fix job is stopping.');
    await expect(g.getByRole('button', { name: 'Accept it as it is' })).toBeEnabled();
  });
});

test.describe('what the AI changed', () => {
  test('a fresh fix is open with its words marked, and Undo opens its finding again', async ({ page }) => {
    const sent = await open(page, { issues: [issue('i1', 'minor', { status: 'fixed', category: 'missing-hypothesis' })], changes: [change('ch1')] });
    const block = page.getByRole('region', { name: 'Fixed just now (1)' });
    await expect(block).toContainText('Claude Sonnet 5.6, fix for "Missing hypothesis"');
    await expect(block.locator('del')).toHaveText(['La', 'positiva, quindi']);
    await expect(block.locator('ins .katex')).toHaveCount(1);
    await block.getByRole('button', { name: 'Before and after' }).click();
    await expect(block.locator('.df-sides .katex')).toHaveCount(3);
    await block.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(toast(page, '1 change undone. The passage is as before, and the findings wait for your answer again.')).toBeVisible();
    expect(sent.decisions).toEqual([{ action: 'undo', ids: ['ch1'] }]);
    await expect(block).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '1 finding waits for your answer' })).toBeVisible();
  });

  test('without a job Keep all covers the changes beyond the first page, and Undo says which it refused', async ({ page }) => {
    const old = ago(300);
    const changes = Array.from({ length: 130 }, (_, i) => change(`ch${i + 1}`, { runId: `r${i % 3}`, createdAt: old }));
    const sent = await open(page, { issues: [], changes, refuse: { ch1: 'You edited this passage after the change.' } });
    const block = page.getByRole('region', { name: 'Fixes you have not looked at yet (130)' });
    // Undoing a whole job takes the service some seconds.
    let go = () => {};
    const slow = new Promise<void>((r) => { go = r; });
    await page.route('**/changes/decide', async (route) => { await slow; await route.fallback(); });
    await block.getByRole('button', { name: 'Undo all 130' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Undo all 130' }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Undoing…' })).toBeDisabled();
    go();
    await expect(toast(page, '129 changes undone.')).toBeVisible();
    expect(sent.decisions).toEqual([{ action: 'undo', until: old }]);
    const left = page.getByRole('region', { name: 'Fixes you have not looked at yet (1)' });
    await expect(left).toContainText('1.1: You edited this passage after the change.');
    await left.getByRole('button', { name: 'Keep it' }).click();
    await expect(left).toHaveCount(0);
  });

  test('"Undo all" and "Keep all" leave a change that arrived after the button was pressed or counted', async ({ page }) => {
    const changes = [change('ch1'), change('ch2')];
    const sent = await open(page, { issues: [], changes });
    const block = page.getByRole('region', { name: 'Fixed just now (2)' });
    await block.getByRole('button', { name: 'Undo all 2' }).click();
    const ask = page.getByRole('dialog', { name: 'Undo all 2' });
    // A job fixes one more while the question is open.
    changes.unshift(change('late', { createdAt: ago(0) }));
    await ask.getByRole('button', { name: 'Undo all 2' }).click();
    await expect(toast(page, '2 changes undone.')).toBeVisible();
    expect(sent.decisions).toEqual([{ action: 'undo', until: CHANGED }]);
    expect(changes.map((c) => c.state)).toEqual(['new', 'undone', 'undone']);

    // The screen read the list again, so the new change is counted now. The next one arrives before the click reaches the service.
    changes.push(change('ch3', { createdAt: ago(1) }));
    await page.reload();
    const kept = page.getByRole('region', { name: 'Fixed just now (2)' });
    await expect(kept.locator('.rv-row')).toHaveCount(2);
    changes.unshift(change('later', { createdAt: new Date(Date.now() + 1000).toISOString() }));
    await kept.getByRole('button', { name: 'Keep all 2' }).click();
    await expect(toast(page, '2 changes kept.')).toBeVisible();
    expect(changes.filter((c) => c.state === 'new').map((c) => c.id)).toEqual(['later']);
  });

  test('a change of a question names the question and the part that changed', async ({ page }) => {
    await open(page, { issues: [], changes: [change('ch1', { nodeId: 'c1', questionId: 'q2', field: 'solution', reason: 'rewrite', issueIds: [] })] });
    const block = page.getByRole('region', { name: 'Changed by AI, not looked at yet (1)' });
    await expect(block.locator('.rv-row__place')).toHaveText('E1.2');
    await expect(block).toContainText('Exercise E1.2');
    await expect(block).toContainText('the solution, a rewrite you asked for');
  });
});

test.describe('the other tabs, the checks and the next action', () => {
  test('Answered lists every answer with filters', async ({ page }) => {
    const sent = await open(page, { issues: [issue('a1', 'major', { status: 'fixed' }), issue('a2', 'minor', { status: 'dismissed', source: 'filed' }), issue('a3', 'minor', { status: 'accepted' })] });
    await expect(page.getByRole('tab')).toHaveText(['To answer (0)', 'Answered (3)', 'All (3)']);
    await expect(next(page)).toContainText('Every finding has an answer. 3 answered: 1 fixed, 1 dismissed, 1 accepted as it is.');
    await page.getByRole('tab', { name: 'Answered (3)' }).click();
    await expect(page.locator('.rv-row')).toHaveCount(3);
    await page.getByLabel('Found by').selectOption('Found by you');
    await expect(page.locator('.rv-row')).toHaveCount(1);
    await expect(page.locator('.rv-row')).toContainText('Reported by you');
    await page.getByRole('combobox', { name: 'Answer', exact: true }).selectOption('Fixed');
    await expect(page.getByText('No finding matches these filters.')).toBeVisible();
    await page.getByRole('button', { name: 'Clear the filters' }).click();
    await expect(page.locator('.rv-row')).toHaveCount(3);
    expect(sent.gets.some((g) => g.includes('tab=answered') && g.includes('source=filed') && g.includes('status=fixed'))).toBe(true);
    await next(page).getByRole('button', { name: 'Go to Export' }).click();
    await expect(page).toHaveURL(/\/export$/);
  });

  test('the next action fixes the largest group and says what it sends', async ({ page }) => {
    const sent = await open(page, { issues: [label(1), label(2), issue('h', 'minor')], run: fixRun() });
    await expect(next(page)).toContainText('3 findings wait for your answer. The final export waits for them, and a draft export is possible now.');
    await expect(next(page)).toContainText('Fixing it sends 1 section to the AI.');
    await next(page).getByRole('button', { name: 'Fix all 2' }).click();
    expect(sent.answers).toEqual([{ answer: 'fix', kind: 'difficulty-label' }]);
  });

  test('the check of the whole book asks first, and one that would read chapters whole offers only the changes', async ({ page }) => {
    const starts: unknown[] = [];
    const checks = overviewOf([]).checks;
    await open(page, { issues: [], overview: { checks: { ...checks, review: { ...checks.review!, sweepsDue: 2 } } } });
    await page.route(/\/api\/projects\/p1\/runs$/, (route) => { if (route.request().method() !== 'POST') return route.fallback(); starts.push(route.request().postDataJSON()); return route.fulfill({ json: runOf({ kind: 'review' }) }); });
    const block = page.getByRole('region', { name: 'Check the book' });
    await expect(block).toContainText(/Last check: today at \d\d:\d\d, what changed in 1 chapter|Last check: yesterday/);

    const opener = block.getByRole('button', { name: 'Check what changed' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const ask = page.getByRole('dialog', { name: 'Check what changed' });
    await expect(ask).toContainText('Each chapter takes 4 model calls, so 8 in all.');
    // Focus stays inside the dialog, and comes back to the button when it closes.
    for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => !!document.activeElement?.closest('dialog'))).toBe(true); }
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await opener.click();
    await ask.getByRole('button', { name: 'Only the changes' }).click();
    await expect.poll(() => starts.length).toBe(1);
    await opener.click();
    await ask.getByRole('button', { name: 'Changes and whole chapters' }).click();
    await expect.poll(() => starts.length).toBe(2);
    await block.getByRole('button', { name: 'Check the whole book' }).click();
    await page.getByRole('dialog', { name: 'Check the whole book' }).getByRole('button', { name: 'Check the whole book' }).click();
    await expect.poll(() => starts).toEqual([{ kind: 'review', scope: {} }, { kind: 'review', scope: { sweep: true } }, { kind: 'review', scope: { reviewMode: 'full' } }]);
  });

  test('a check that waits for the author says why, and no other check starts', async ({ page }) => {
    const run = runOf({ id: 'r7', kind: 'review', title: 'Checking what changed', status: 'waiting', waiting: { taskId: 't', reason: 'Codex is not signed in.', action: 'Run codex login in a terminal, then press Continue.', kind: 'author', retryAt: null } as RunSummary['waiting'] });
    await open(page, { issues: [], overview: { job: run } });
    const block = page.getByRole('region', { name: 'Check the book' });
    await expect(block).toContainText('Codex is not signed in. Run codex login in a terminal, then press Continue.');
    await expect(block.getByRole('button', { name: 'Check what changed' })).toBeDisabled();
    await expect(block.getByRole('link', { name: 'See the job' })).toHaveAttribute('href', '/books/p1/run/r7');
    await expect(page.getByText('Go to Export')).toHaveCount(0);
  });

  test('a check that waits can be continued on Review, every chapter that waits for that reason at once', async ({ page }) => {
    const reason = 'Codex CLI is not installed.';
    const action = 'Install the CLI or pick another model in Connections, then press Continue.';
    const run = runOf({ id: 'r7', kind: 'review', title: 'Checking what changed', status: 'waiting', waiting: { taskId: 'c1', reason, action, kind: 'author', retryAt: null } });
    const step = (id: string, why = reason) => pieceOf(id, null, { state: 'waiting', title: id, reason: why, action, waitingTaskId: id });
    await open(page, { issues: [], overview: { job: run } });
    await jobRoutes(page, jobView(run, { waiting: [step('c1'), step('c2'), step('x', 'Claude Code CLI is not installed.')] }));
    const asked: string[] = [];
    await page.route(/\/api\/tasks\/\w+\/resolve$/, (route) => { asked.push(/tasks\/(\w+)\//.exec(route.request().url())![1]!); return route.fulfill({ json: {} }); });
    await page.reload();
    await page.getByRole('region', { name: 'Check the book' }).getByRole('button', { name: 'Continue' }).click();
    await expect(toast(page, 'Continuing 2 steps')).toBeVisible();
    expect(asked).toEqual(['c1', 'c2']);
  });

  test('a book that was never checked offers the first check', async ({ page }) => {
    await open(page, { issues: [], overview: { checks: { ...overviewOf([]).checks, last: null, review: null } } });
    await expect(next(page)).toContainText('No check has read the book yet.');
    await expect(next(page).getByRole('button', { name: 'Check the book' })).toBeVisible();
  });

  test('on a phone the row of tabs fades where it goes on, and the selected tab is in view', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await open(page, { issues: Array.from({ length: 668 }, (_, i) => label(i + 1)) });
    const tabs = page.getByRole('tablist', { name: 'Findings' });
    await expect(tabs).toHaveAttribute('data-more', 'end');
    await tabs.getByRole('tab', { name: 'All (668)' }).click();
    await expect(tabs).toHaveAttribute('data-more', 'start');
    await expect(tabs.getByRole('tab', { name: 'All (668)' })).toBeInViewport({ ratio: 1 });
    await page.reload();
    await expect(tabs.getByRole('tab', { name: 'All (668)', selected: true })).toBeInViewport({ ratio: 1 });
    await noSideways(page);
  });

  test('the three answers are explained in a fold, and the screen fits a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, { issues: [label(1), issue('h1', 'minor', { quote: 'Una formula lunga $\\sum_{k=0}^{n} \\binom{n}{k} a^k b^{n-k} + \\int_0^1 f(x)\\,dx = \\lim_{m\\to\\infty} s_m$ nel testo.' })], changes: [change('ch1')] }, '/books/p1/review?finding=h1');
    await page.getByRole('button', { name: 'The three answers: Fix, Accept as it is, Dismiss' }).click();
    await expect(page.getByText('The final export waits until every finding has one of these answers.', { exact: false })).toBeVisible();
    await expect(page.locator('[data-finding="h1"]').getByText('What is wrong.')).toBeVisible();
    await noSideways(page);
  });
});

test.describe('messages', () => {
  const dismissed = async (page: Page) => {
    await page.clock.install();
    await open(page, { issues: [label(1), label(2), issue('h1', 'minor')] }, '/books/p1/review?kind=difficulty-label');
    await group(page, 'Difficulty label').getByRole('button', { name: 'Dismiss all' }).click();
    const message = toast(page, '2 findings dismissed.');
    await expect(message).toBeVisible();
    return message;
  };

  test('a message stays under the pointer, and its time starts again afterwards', async ({ page }) => {
    const message = await dismissed(page);
    await message.hover();
    await page.clock.runFor(30_000);
    await expect(message).toBeVisible();
    await page.mouse.move(5, 5);
    await page.clock.runFor(3_000);
    await expect(message).toBeVisible();
    await page.clock.runFor(10_000);
    await expect(message).toHaveCount(0);
  });

  test('a message stays while focus is in it, and closing it gives focus back', async ({ page }) => {
    const message = await dismissed(page);
    const before = page.getByRole('tab', { name: /^All/ });
    await before.focus();
    await message.getByRole('button', { name: 'Take it back' }).focus();
    await page.clock.runFor(30_000);
    await expect(message).toBeVisible();
    await message.getByRole('button', { name: 'Dismiss' }).focus();
    await page.keyboard.press('Enter');
    await expect(message).toHaveCount(0);
    await expect(before).toBeFocused();
  });
});
