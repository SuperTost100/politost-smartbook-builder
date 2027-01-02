// The page of a job: a running fix, a finished one with a failure, the stops for the author and for a provider limit.
import { expect, test, type Page } from '@playwright/test';
import { mockApi } from './mocks';
import { exercisePlace, findingsOf, jobRoutes, jobView, partOf, pieceOf, runOf, sectionPlace } from './jobMock';

const next = [
  pieceOf('n1', sectionPlace('7.4', 'Contatori'), { findings: findingsOf('n1', ['Formula written partly as text', 'A worked example skips a step']) }),
  pieceOf('n2', sectionPlace('8.1', 'Entropia di una sorgente $H(X)$'), { findings: findingsOf('n2', ['Missing hypothesis']) }),
  pieceOf('n3', exercisePlace('E8.3', 'Codici di Huffman'), { findings: findingsOf('n3', ['The solution does not match the exercise']) }),
];
const done = Array.from({ length: 42 }, (_, i) => pieceOf(`d${i}`, sectionPlace(`1.${i + 1}`, `Sezione ${i + 1}`), { state: 'done' }));
const failed = pieceOf('x1', sectionPlace('9.4', 'Codici di Hamming'), {
  state: 'failed', findings: findingsOf('x1', ['Missing hypothesis']), reason: 'The rewritten passage still left out the hypothesis, so the text did not change.', action: 'The finding waits for your answer in Review.',
});

const fixing = () => jobView(runOf({ fixesIssues: true }), {
  title: 'Fixing 39 findings', from: 'review', progress: { unit: 'finding', total: 39, done: 27, now: 3, queued: 8, failed: 1 }, pace: { worked: 41, left: 17 }, held: 11,
  now: [
    pieceOf('w1', sectionPlace('7.2', 'Flip-flop D e registri'), { state: 'now', step: 'Checking the fix', findings: findingsOf('w1', ['Formula written partly as text', 'Missing hypothesis']) }),
    pieceOf('w2', exercisePlace('E5.1', 'Mappe di Karnaugh'), { state: 'now', step: 'Solving the exercise again', findings: findingsOf('w2', ['The solution does not match the exercise']) }),
  ],
  failed: [failed], next: partOf(next), done: partOf(done), steps: { done: 60, total: 83, byState: { succeeded: 60, running: 3, queued: 20 } }, earlier: 13, toAnswer: 7,
});

const posts = async (page: Page, pattern: RegExp, body: unknown = {}) => {
  const sent: unknown[] = [];
  await page.route(pattern, (route) => { sent.push(route.request().postDataJSON()); return route.fulfill({ json: body }); });
  return sent;
};
const accent = (page: Page) => page.locator('main .ui-btn--accent');
const noSideways = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test('a running fix job says where it stands, what is in work and what comes next', async ({ page }) => {
  await mockApi(page);
  await jobRoutes(page, fixing());
  await page.goto('/books/p1/run/r9');
  await expect(page.getByRole('heading', { level: 1, name: 'Fixing 39 findings' })).toBeVisible();
  await expect(page).toHaveTitle('Fixing 39 findings · Smart Builder');
  await expect(page.getByText('What the AI is doing in this book, how much is left and what you can do.')).toBeVisible();

  const card = page.getByRole('region', { name: 'This job' });
  await expect(card).toContainText('AI working');
  await expect(card).toContainText('27 of 39 findings fixed');
  await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '27');
  await expect(card).toContainText('3 being fixed now, 8 in the queue, 1 could not be fixed.');
  await expect(card).toContainText(/Started (today|yesterday) at \d\d:\d\d from Review\. 27 findings were fixed in the first 41 minutes, so about 17 minutes are left at this pace\./);
  await expect(card).toContainText('gives the 11 findings that are left back to Review');
  await expect(card).toContainText('You can close this page or the browser, and the job goes on.');

  const now = page.getByRole('region', { name: 'In work now' });
  await expect(now.getByRole('heading', { name: 'In work now (2)' })).toBeVisible();
  await expect(now).toContainText('2 findings: Formula written partly as text; Missing hypothesis');
  await expect(now).toContainText('In Mappe di Karnaugh. 1 finding: The solution does not match the exercise');
  await expect(now.getByRole('link', { name: 'Open in the text, 7.2 Flip-flop D e registri' })).toHaveAttribute('href', '/books/p1/manuscript/s7.2');
  await expect(now.getByRole('link', { name: 'Open in the text, Exercise E5.1' })).toHaveAttribute('href', '/books/p1/practice?tab=exercise&q=qE5.1');

  const bad = page.getByRole('region', { name: 'Could not be fixed' });
  await expect(bad).toContainText('Missing hypothesis. The rewritten passage still left out the hypothesis, so the text did not change. The finding waits for your answer in Review.');
  await expect(bad.getByRole('link', { name: /Open in Review/ })).toHaveAttribute('href', '/books/p1/review?finding=x1-f1');

  // Next is open while the job runs, and a formula in a title is drawn.
  await expect(page.getByRole('button', { name: /^Next/ })).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: /^Next/ })).toContainText('4 findings in 3 sections and exercises');
  await expect(page.locator('.rn-folds .katex')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Done/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: /^Steps and model usage/ })).toContainText('60 of 83 steps done');
  await expect(page.getByRole('button', { name: /^Earlier jobs of this book/ })).toContainText('13');

  const block = page.getByRole('region', { name: 'Next action' });
  await expect(block).toContainText('The job goes on by itself. Meanwhile 7 findings wait for your answer in Review.');
  await expect(block.getByRole('link', { name: 'Go to Review' })).toHaveAttribute('href', '/books/p1/review');
  await expect(accent(page)).toHaveCount(1);
});

test('Pause, and Stop with a question that says what it does', async ({ page }) => {
  await mockApi(page);
  await jobRoutes(page, fixing());
  const paused = await posts(page, /\/api\/runs\/r9\/pause$/, runOf({ status: 'pausing' }));
  const stopped = await posts(page, /\/api\/runs\/r9\/cancel$/, runOf({ status: 'cancelling' }));
  await page.goto('/books/p1/run/r9');
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect.poll(() => paused.length).toBe(1);
  await page.getByRole('button', { name: 'Stop the job' }).click();
  const dialog = page.getByRole('dialog', { name: 'Stop the job' });
  await expect(dialog).toContainText('Queued work is dropped, what is in work now is stopped too, finished work is kept, and the 11 findings that are left go back to Review.');
  await dialog.getByRole('button', { name: 'Keep running' }).click();
  await expect(dialog).toBeHidden();
  expect(stopped).toHaveLength(0);
  await page.getByRole('button', { name: 'Stop the job' }).click();
  await dialog.getByRole('button', { name: 'Stop the job' }).click();
  await expect.poll(() => stopped.length).toBe(1);
});

test('a finished job with one failure: Try again starts a new fix and goes to its page', async ({ page }) => {
  await mockApi(page);
  const job = jobView(runOf({ status: 'completed', fixesIssues: true, finishedAt: new Date().toISOString() }), {
    title: 'Fixing 39 findings', from: 'review', progress: { unit: 'finding', total: 39, done: 38, now: 0, queued: 0, failed: 1 },
    failed: [failed], done: partOf(done), steps: { done: 83, total: 83, byState: { succeeded: 83 } }, toAnswer: 7,
  });
  await jobRoutes(page, job);
  await jobRoutes(page, jobView(runOf({ id: 'r10', fixesIssues: true }), { title: 'Fixing 1 finding' }));
  await page.route(/\/api\/projects\/p1\/changes\?.*runId=r9/, (route) => route.fulfill({ json: { total: 40, items: [] } }));
  const answers = await posts(page, /\/api\/projects\/p1\/findings\/answer$/, { ids: ['x1-f1'], run: runOf({ id: 'r10' }), joined: false });
  await page.goto('/books/p1/run/r9');
  await expect(page.getByText('What the AI did in this job.')).toBeVisible();
  const card = page.getByRole('region', { name: 'This job' });
  await expect(card).toContainText('Done');
  await expect(card).toContainText('38 of 39 findings fixed');
  await expect(card).toContainText('1 could not be fixed.');
  await expect(card.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Next action' })).toContainText('The job is done: 38 findings fixed, 1 could not be fixed. The fixes you have not looked at yet are marked "Changed by AI" in Review and in the text, with Undo.');
  await expect(page.getByRole('region', { name: 'Next action' })).toContainText('7 findings wait for your answer.');
  await expect(accent(page)).toHaveCount(1);
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect.poll(() => answers).toEqual([{ answer: 'fix', ids: ['x1-f1'] }]);
  await expect(page).toHaveURL(/\/books\/p1\/run\/r10$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Fixing 1 finding' })).toBeVisible();
});

test('Try again runs the failed steps again when the job names them', async ({ page }) => {
  await mockApi(page);
  await jobRoutes(page, jobView(runOf({ status: 'completed', counts: { succeeded: 3, failed: 1 } }), {
    title: 'Writing the book', progress: { unit: 'section', total: 4, done: 3, now: 0, queued: 0, failed: 1 },
    failed: [pieceOf('x2', sectionPlace('2.1', 'Derivata'), { state: 'failed', reason: 'Codex is not signed in.', action: 'Run codex login in a terminal.', retryTaskIds: ['tk2'] })],
  }));
  const retries = await posts(page, /\/api\/runs\/r9\/retry$/, runOf());
  await page.goto('/books/p1/run/r9');
  await expect(page.getByRole('region', { name: 'Did not work' })).toContainText('Codex is not signed in. Run codex login in a terminal.');
  await expect(page.getByRole('link', { name: /Open in Review/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Try again/ }).click();
  await expect.poll(() => retries).toEqual([{ taskIds: ['tk2'] }]);
});

test('a job that waits for the author offers Continue and Skip, and Continue is the one filled button', async ({ page }) => {
  await mockApi(page);
  const waiting = { taskId: 'g1', reason: 'The first chapter is written.', action: 'Read it, then continue.', kind: 'author' as const, retryAt: null };
  await jobRoutes(page, jobView(runOf({ kind: 'generate', status: 'waiting', waiting, counts: { waiting_for_user: 1, succeeded: 4, queued: 9 } }), {
    progress: { unit: 'section', total: 14, done: 4, now: 0, queued: 10, failed: 0 },
    waiting: [pieceOf('g1', null, { state: 'waiting', title: 'Approval of the first chapter', reason: waiting.reason, action: waiting.action, waitingTaskId: 'g1' })],
  }));
  const resolved = await posts(page, /\/api\/tasks\/g1\/resolve$/);
  await page.goto('/books/p1/run/r9');
  await expect(page.getByRole('region', { name: 'This job' })).toContainText('Waits for you');
  await expect(page.getByRole('region', { name: 'This job' })).toContainText('4 of 14 sections written');
  // Nothing goes on before the answer, so nothing is called queued.
  await expect(page.getByRole('region', { name: 'This job' })).toContainText('10 wait for you');
  await expect(page.getByRole('region', { name: 'This job' })).not.toContainText('in the queue');
  const gate = page.getByRole('region', { name: 'Waiting for you' });
  await expect(gate).toContainText('Approval of the first chapter');
  await expect(gate).toContainText('The first chapter is written.');
  await expect(gate).toContainText('Continue lets the job go on.');
  await expect(accent(page)).toHaveText('Continue');
  await expect(page.getByRole('region', { name: 'Next action' })).toContainText('The job waits for your answer above.');
  await gate.getByRole('button', { name: 'Skip' }).click();
  await gate.getByRole('button', { name: 'Continue' }).click();
  await expect.poll(() => resolved).toEqual([{ decision: 'skip' }, { decision: 'continue' }]);
});

test('steps that wait for one reason say it once, Continue goes to all of them and a refusal is said', async ({ page }) => {
  await mockApi(page);
  const reason = 'Codex CLI is not installed.';
  const action = 'Install the CLI or pick another model in Connections, then press Continue.';
  const step = (id: string, title: string, why = reason) => pieceOf(id, null, { state: 'waiting', title, reason: why, action, waitingTaskId: id });
  const waiting = { taskId: 'c1', reason, action, kind: 'author' as const, retryAt: null };
  await jobRoutes(page, jobView(runOf({ kind: 'review', status: 'waiting', waiting, counts: { waiting_for_user: 4 } }), {
    waiting: [step('c1', 'Chapter 1: Misure'), step('c2', 'Chapter 2: Cinematica'), step('x', 'Chapter 3: Dinamica', 'Claude Code CLI is not installed.'), step('c4', 'Chapter 4: Lavoro')],
  }));
  const asked: string[] = [];
  await page.route(/\/api\/tasks\/\w+\/resolve$/, (route) => {
    const id = /tasks\/(\w+)\//.exec(route.request().url())![1]!;
    asked.push(`${id} ${route.request().postDataJSON().decision}`);
    return id === 'c2'
      ? route.fulfill({ status: 409, json: { error: { code: 'not_waiting', message: 'This step is not waiting for you any more.', action: 'Reload to see its current state.' } } })
      : route.fulfill({ json: {} });
  });
  await page.goto('/books/p1/run/r9');
  const box = page.getByRole('region', { name: 'Waiting for you' });
  await expect(box.getByRole('heading', { name: '3 steps wait for the same reason' })).toBeVisible();
  await expect(box.getByText(reason, { exact: true })).toHaveCount(1);
  await expect(box.getByRole('listitem')).toHaveText(['Chapter 1: MisureSkip', 'Chapter 2: CinematicaSkip', 'Chapter 4: LavoroSkip']);
  await expect(box.getByRole('button', { name: 'Continue' })).toHaveCount(2);
  await box.getByRole('button', { name: 'Continue' }).first().click();
  await expect(page.locator('.ui-toast')).toContainText('2 steps continue. 1 of 3 did not: This step is not waiting for you any more. Reload to see its current state.');
  expect(asked).toEqual(['c1 continue', 'c2 continue', 'c4 continue']);
  await box.getByRole('button', { name: 'Skip Chapter 4: Lavoro' }).click();
  await expect.poll(() => asked.at(-1)).toBe('c4 skip');
  await noSideways(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await noSideways(page);
});

test('a provider limit says when it resets and asks nothing', async ({ page }) => {
  await mockApi(page);
  const waiting = { taskId: 't-q', reason: 'Claude: usage limit reached.', action: '', kind: 'quota' as const, retryAt: new Date(Date.now() + 3 * 3600_000).toISOString() };
  await jobRoutes(page, jobView(runOf({ kind: 'generate', waiting, counts: { retry_wait: 1, succeeded: 2 } })));
  await page.goto('/books/p1/run/r9');
  await expect(page.getByRole('region', { name: 'This job' })).toContainText('Waits for a provider limit');
  const limit = page.getByRole('region', { name: 'Waiting for a provider limit' });
  await expect(limit).toContainText(/The provider limit resets (today|tomorrow) at \d\d:\d\d/);
  await expect(limit).toContainText('Claude: usage limit reached.');
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Skip' })).toHaveCount(0);
});

test('a stopped job says what is left, and an old ?run= link still opens it', async ({ page }) => {
  await mockApi(page);
  await jobRoutes(page, jobView(runOf({ status: 'cancelled', fixesIssues: true, counts: { succeeded: 27, cancelled: 12 } }), {
    title: 'Fixing 39 findings', progress: { unit: 'finding', total: 39, done: 27, now: 0, queued: 0, failed: 0 }, toAnswer: 19,
  }));
  await page.goto('/books/p1/run?run=r9');
  const card = page.getByRole('region', { name: 'This job' });
  await expect(card).toContainText('Stopped');
  await expect(card).toContainText('12 not fixed.');
  await expect(page.getByRole('button', { name: 'Stop the job' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pause' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Next action' })).toContainText('The job was stopped. 12 findings are not fixed and wait in Review. 27 findings stay fixed.');
});

test('a failed job offers Retry as the next action', async ({ page }) => {
  await mockApi(page);
  await jobRoutes(page, jobView(runOf({ kind: 'generate', status: 'failed', counts: { succeeded: 9, failed: 1, cancelled: 2 } }), {
    progress: { unit: 'section', total: 12, done: 9, now: 0, queued: 0, failed: 1 },
  }));
  const retries = await posts(page, /\/api\/runs\/r9\/retry$/, runOf());
  await page.goto('/books/p1/run/r9');
  const block = page.getByRole('region', { name: 'Next action' });
  await expect(block).toContainText('The job failed. 3 of 12 sections are not done.');
  await expect(accent(page)).toHaveText('Retry failed');
  await block.getByRole('button', { name: 'Retry failed' }).click();
  await expect.poll(() => retries).toEqual([{}]);
});

test('each fold and "Show more" download their list only when asked', async ({ page }) => {
  await mockApi(page);
  const earlier = runOf({ id: 'r8', kind: 'prepare', status: 'completed', title: 'Map topics' });
  const seen = await jobRoutes(page, fixing(), {
    pieces: { done }, runs: [runOf(), earlier],
    tasks: [{ id: 'tk2', runId: 'r9', kind: 'draft', label: 'Fix 9.4', state: 'failed', attempts: 2, provider: 'codex', error: { message: 'Codex is not signed in.' }, waitReason: null, resourceId: null, applied: null, startedAt: null, finishedAt: null }],
    usage: [{ provider: 'claude', model: 'claude-sonnet-5', role: 'editor', calls: 8, failed: 0, inputTokens: 31200, outputTokens: 9800, cachedInputTokens: null }],
  });
  const retries = await posts(page, /\/api\/runs\/r9\/retry$/, runOf());
  await page.goto('/books/p1/run/r9');
  await expect(page.getByRole('region', { name: 'This job' })).toBeVisible();
  const asked = (path: RegExp) => seen.filter((p) => path.test(p)).length;
  expect(asked(/\/api\/runs\/r9$/)).toBe(0);
  expect(asked(/\/pieces$/)).toBe(0);
  expect(asked(/\/projects\/p1\/runs$/)).toBe(0);

  await page.getByRole('button', { name: /^Done/ }).click();
  const list = page.locator('.rn-folds .pt-fold').nth(1);
  await expect(list.getByRole('listitem')).toHaveCount(10);
  expect(asked(/\/pieces$/)).toBe(0);
  await list.getByRole('button', { name: 'Show more' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(25);
  await expect(list.getByRole('button', { name: 'Show more' })).toBeFocused();
  await list.getByRole('button', { name: 'Show more' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(42);
  await expect(list.getByRole('button', { name: 'Show more' })).toHaveCount(0);

  await page.getByRole('button', { name: /^Steps and model usage/ }).click();
  const steps = page.getByRole('region', { name: 'Steps' });
  await expect(steps).toContainText('Codex is not signed in.');
  await expect(steps).toContainText('attempt 2');
  await expect(page.getByRole('region', { name: 'Model calls of this job' })).toContainText('claude-sonnet-5');
  await steps.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => retries).toEqual([{ taskIds: ['tk2'] }]);

  await page.getByRole('button', { name: /^Earlier jobs of this book/ }).click();
  const link = page.getByRole('link', { name: /Map topics/ });
  await expect(link).toHaveAttribute('href', '/books/p1/run/r8');
  await expect(page.locator('.rn-run')).toHaveCount(1);
});

test('an open list follows the job while the page asks by itself, also when the job ends', async ({ page }) => {
  // The mock API closes the event stream at once, so only the poll of the job brings news.
  await mockApi(page);
  const finished = done.slice(0, 12);
  let status: 'running' | 'completed' = 'running';
  await jobRoutes(page, () => jobView(runOf({ fixesIssues: true, status }), { done: partOf(finished) }), { pieces: { done: finished } });
  await page.goto('/books/p1/run/r9');
  await page.getByRole('button', { name: /^Done/ }).click();
  const list = page.locator('.rn-folds .pt-fold').filter({ has: page.getByRole('button', { name: /^Done/ }) });
  await list.getByRole('button', { name: 'Show more' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(12);

  finished.push(...done.slice(12, 15));
  await expect(list.getByRole('listitem')).toHaveCount(15, { timeout: 15_000 });

  finished.push(...done.slice(15, 30));
  status = 'completed';
  await expect(list.getByRole('listitem')).toHaveCount(25, { timeout: 15_000 });
  await list.getByRole('button', { name: 'Show more' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(30);
});

test('without an id the page shows the job that has not ended, and an unknown id says so calmly', async ({ page }) => {
  await mockApi(page);
  const old = runOf({ id: 'r8', status: 'completed', createdAt: new Date().toISOString() });
  await jobRoutes(page, fixing(), { runs: [old, runOf({ status: 'paused' })] });
  await page.goto('/books/p1/run');
  await expect(page.getByRole('heading', { level: 1, name: 'Fixing 39 findings' })).toBeVisible();
  await page.route(/\/api\/runs\/nope\/job$/, (route) => route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'Run not found.' } } }));
  await page.goto('/books/p1/run/nope');
  await expect(page.getByRole('heading', { level: 1, name: 'This job is not there' })).toBeVisible();
  await expect(page.locator('.rn-run').first()).toHaveAttribute('href', '/books/p1/run/r8');
});

test('on a phone nothing scrolls sideways and the buttons are tall enough to touch', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  const long = fixing();
  long.title = 'Fixing 39 findings in the chapters about combinatorial and sequential networks';
  long.now[0]!.place = sectionPlace('7.2', 'Flip-flopDeRegistriAScorrimentoConUnNomeMoltoLungoSenzaSpaziDaNessunaParte $\\sum_{i=0}^{n-1} a_i \\cdot 2^i + \\int_0^1 f(x)\\,dx$', 's72');
  await jobRoutes(page, long, { pieces: { done } });
  await page.goto('/books/p1/run/r9');
  await expect(page.getByRole('region', { name: 'In work now' })).toBeVisible();
  await page.getByRole('button', { name: /^Done/ }).click();
  await noSideways(page);
  for (const target of [page.getByRole('button', { name: 'Stop the job' }), page.getByRole('button', { name: /Try again/ }), page.getByRole('link', { name: /Open in Review/ })]) {
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});

test('a link to an older job opens that job while a newer one is running, and a link to the other one changes the page', async ({ page }) => {
  await mockApi(page);
  const waiting = runOf({ id: 'r8', status: 'running', createdAt: '2026-12-30T08:00:00.000Z' });
  await jobRoutes(page, fixing(), { runs: [waiting, runOf({ fixesIssues: true })] });
  await page.route(/\/api\/runs\/r8\/job$/, (route) => route.fulfill({ json: jobView(waiting, { title: 'Rewriting 1.1', earlier: 1, progress: { unit: 'section', total: 1, done: 0, now: 0, queued: 1, failed: 0 } }) }));
  await page.goto('/books/p1/run/r8');
  await expect(page.getByRole('heading', { level: 1, name: 'Rewriting 1.1' })).toBeVisible();
  await page.getByRole('button', { name: /^Earlier jobs of this book/ }).click();
  await page.locator('.rn-run[href="/books/p1/run/r9"]').click();
  await expect(page).toHaveURL(/\/run\/r9$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Fixing 39 findings' })).toBeVisible();
});
