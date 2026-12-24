// The figure tasks: redraw a drawn figure and draw a new one, with scripted model answers and the real renderer.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { DEFAULT_ROUTES } from '@smartbuilder/domain';
import { ensureFigurePackages, missingFigurePackages } from '../../../../scripts/fetch-figure-packages.mjs';
import { resetConnectionsCache, resetLlmState, setFunnel } from '../llm/index.ts';
import { FakeFunnel, makeCtx, seedProject, usageOf } from '../llm/testkit.ts';
import { newId, now } from '../db/db.ts';
import { TaskError, type TaskContext } from '../queue/queue.ts';
import { buildFigures, commitFigures, type FigureRequest } from '../figures/materialize.ts';
import { copyAsset, saveFigureDetails, swapSrc, writeFigureRevision } from '../figures/author.ts';
import { renderEditedDrawing } from '../figures/drawing/edit.ts';
import { currentHead, getAsset, listAssets, listRevisions, saveHuman } from '../repo/index.ts';
import { figureNotes } from '../figures/historyNote.ts';
import { activeRedraw, figureDraw, figurePlot, figureRedraw, startRedraw } from './figureEdit.ts';

const P = 'p1';
const N = 'n1node00';
const GOOD = '#circle(radius: 8pt)';
const GOOD_2 = '#rect(width: 20pt, height: 10pt)';
const say = (text: string) => () => ({ text, usage: usageOf(10, 10) });

let fake: FakeFunnel;
let kit: ReturnType<typeof makeCtx>;
const ctx = () => kit.ctx;

beforeEach(async () => {
  if (missingFigurePackages().length) await ensureFigurePackages();
  fake = new FakeFunnel();
  setFunnel(fake);
  resetLlmState();
  resetConnectionsCache();
  kit = makeCtx();
  kit.ctx.saveSettings({ routes: DEFAULT_ROUTES });
  seedProject(kit.ctx, P);
});
afterEach(() => {
  setFunnel(null);
  kit.cleanup();
});

function task(kind: string, input: Record<string, unknown>, abort = new AbortController()): TaskContext {
  const runId = newId();
  ctx().db.insert('runs', { id: runId, project_id: P, kind: 'figure', status: 'running', snapshot: {}, created_at: now() });
  const id = newId();
  ctx().db.insert('tasks', { id, run_id: runId, project_id: P, kind, label: 'x', key: `${kind}:${id}`, input, state: 'running', pool: 'illustrator', attempts: 1, max_attempts: 2, created_at: now() });
  return { task: { id, runId, projectId: P, kind, key: `${kind}:${id}`, label: 'x', input, attempts: 1 }, signal: abort.signal, deps: {}, enqueue: () => [], progress: () => undefined, setProvider: () => undefined };
}

/** A section with a drawn figure made through the real build path, between two paragraphs. */
async function sectionWithDrawing() {
  fake.next(say(GOOD), say('OK'));
  const figure = { key: 'cerchio', kind: 'drawing', caption: 'Un cerchio', alt: 'Un cerchio', drawing: { shows: 'A circle.', family: 'sketch' } } as unknown as FigureRequest;
  const built = await buildFigures(ctx(), { projectId: P, nodeId: N, language: 'it', figures: [figure], photos: false });
  const file = built.renames.get('cerchio')!;
  const md = `Primo.\n\n:::image{src="assets/${file}" alt="Un cerchio" caption="Un cerchio"}\n:::\n\nSecondo.`;
  ctx().db.tx(() => { commitFigures(ctx(), { projectId: P, nodeId: N, built, markdown: md, replace: false, replaced: [] }); });
  const head = saveHuman(ctx(), P, N, md, null);
  fake.calls.length = 0;
  return { assetId: built.assets[0].id, file, head };
}

const sourceOf = (id: string) => (getAsset(ctx(), id).spec as { source: string }).source;

describe('redraw task', () => {
  test('the redrawn figure is a new asset the text points at, and the earlier revision still shows the earlier drawing', async () => {
    const { assetId, file, head } = await sectionWithDrawing();
    fake.next(say(GOOD_2), say('OK'));
    const out = await figureRedraw(ctx(), task('figure.redraw', { nodeId: N, assetId, instruction: 'Use a rectangle.' })) as { assetId: string; revId: string };
    const now = currentHead(ctx(), P, N)!;
    assert.equal(now.id, out.revId);
    assert.equal(now.origin, 'ai');
    assert.ok(!now.markdown.includes(`assets/${file}"`));
    assert.equal(sourceOf(out.assetId), GOOD_2);
    assert.ok(now.markdown.includes(`assets/${getAsset(ctx(), out.assetId).filename}"`));
    // History: the first revision names the first asset, which still has its first source.
    const first = listRevisions(ctx(), P, N).find((r) => r.id === head.id)!;
    assert.ok(first.markdown.includes(`assets/${file}"`));
    assert.equal(sourceOf(assetId), GOOD);
    assert.match(fake.calls[0].prompt, /asks for this change: Use a rectangle\./);
  });

  test('a redraw that runs again after its revision was committed returns that revision, with no warning, and draws nothing', async () => {
    const { assetId } = await sectionWithDrawing();
    fake.next(say(GOOD_2), say('OK'));
    const t = task('figure.redraw', { nodeId: N, assetId, instruction: 'Use a rectangle.' });
    const first = await figureRedraw(ctx(), t) as { revId: string };
    fake.calls.length = 0;
    const again = await figureRedraw(ctx(), t) as { revId: string; warning?: string };
    assert.equal(again.warning, undefined);
    assert.equal(again.revId, first.revId);
    assert.equal(fake.calls.length, 0);
  });

  test('a redraw of a figure the author rendered gets the rendered source, not the one the figure was first drawn with, and is told to keep the rest', async () => {
    const { assetId } = await sectionWithDrawing();
    // The author renders an edit in the figure dialog: a copy with the new source, and the text points at it (routes/figures.ts).
    const copy = copyAsset(ctx(), getAsset(ctx(), assetId));
    const rendered = await renderEditedDrawing(ctx(), copy.id, GOOD_2);
    assert.ok(rendered.ok);
    writeFigureRevision(ctx(), P, N, (md) => swapSrc(md, getAsset(ctx(), assetId).filename, copy.filename));
    fake.next(say(GOOD_2), say('OK'));
    // The dialog names the asset the text shows now, which is the copy.
    await figureRedraw(ctx(), task('figure.redraw', { nodeId: N, assetId: copy.id, instruction: 'Make it bigger.' }));
    const prompt = fake.calls[0].prompt;
    assert.ok(prompt.includes(`The figure is drawn by this source now:\n${GOOD_2}\n`), 'the prompt carries the rendered source');
    assert.ok(!prompt.includes(GOOD), 'and not the first one');
    assert.match(prompt, /Everything the instruction does not mention stays exactly as in the current source: the same elements, positions, labels and values\./);
  });

  test('a redraw tells the model that the source is the author\'s truth where the description is older, in the first prompt and in the look turn', async () => {
    const { assetId } = await sectionWithDrawing();
    fake.next(say(GOOD_2), say('OK'));
    await figureRedraw(ctx(), task('figure.redraw', { nodeId: N, assetId, instruction: 'Make it bigger.' }));
    const [first, look] = fake.calls.map((c) => c.prompt);
    const rule = /where the description and the source disagree, the source is what the author wants/;
    assert.match(first, rule);
    assert.match(look, rule);
    assert.match(look, /Check it against the brief/);
  });

  test('the look turn of a new drawing has no such rule, because there is no author source to keep', async () => {
    fake.next(say(GOOD), say('OK'));
    const figure = { key: 'cerchio', kind: 'drawing', caption: 'Un cerchio', alt: 'Un cerchio', drawing: { shows: 'A circle.', family: 'sketch' } } as unknown as FigureRequest;
    await buildFigures(ctx(), { projectId: P, nodeId: N, language: 'it', figures: [figure], photos: false });
    assert.ok(!fake.calls.some((c) => /the source is what the author wants/.test(c.prompt)));
  });

  test('the usage rows of a redraw carry its run and task', async () => {
    const { assetId } = await sectionWithDrawing();
    ctx().db.run('DELETE FROM usage'); // the setup drew the first figure outside any run
    fake.next(say(GOOD_2), say('OK'));
    const t = task('figure.redraw', { nodeId: N, assetId, instruction: 'Use a rectangle.' });
    await figureRedraw(ctx(), t);
    const rows = ctx().db.all<{ role: string; run_id: string | null; task_id: string | null }>("SELECT role, run_id, task_id FROM usage WHERE role = 'illustrator'");
    assert.ok(rows.length >= 2, 'the drawing and the look turn');
    for (const r of rows) assert.deepEqual([r.run_id, r.task_id], [t.task.runId, t.task.id]);
  });

  test('History says what each figure action did: a caption, a render, a redraw with its instruction and model', async () => {
    const { assetId } = await sectionWithDrawing();
    const first = currentHead(ctx(), P, N)!;
    const caption = saveFigureDetails(ctx(), P, N, getAsset(ctx(), assetId), { caption: 'Un cerchio più grande' }, first.id)!;
    const shownNow = () => listAssets(ctx(), P).find((a) => currentHead(ctx(), P, N)!.markdown.includes(`assets/${a.filename}"`))!;
    const copy = copyAsset(ctx(), shownNow());
    assert.ok((await renderEditedDrawing(ctx(), copy.id, GOOD_2)).ok);
    const render = writeFigureRevision(ctx(), P, N, (md) => swapSrc(md, shownNow().filename, copy.filename))!;
    fake.next(say(GOOD), say('OK'));
    await figureRedraw(ctx(), task('figure.redraw', { nodeId: N, assetId: shownNow().id, instruction: 'Make the capacitor label C bigger' }));
    const redraw = currentHead(ctx(), P, N)!;
    const notes = figureNotes(ctx(), P, listRevisions(ctx(), P, N));
    assert.equal(notes.get(first.id), undefined);
    assert.equal(notes.get(caption.id), 'Figure "Un cerchio": caption changed to "Un cerchio più grande"');
    assert.equal(notes.get(render.id), 'Figure "Un cerchio più grande": source rendered');
    assert.equal(notes.get(redraw.id), 'Figure "Un cerchio più grande": redrawn: "Make the capacitor label C bigger"');
    assert.ok(redraw.model, 'the revision names the model that drew it');
  });

  test('a redraw that never compiles fails the task with the reason, keeps the figure and leaves no copy', async () => {
    const { assetId, head } = await sectionWithDrawing();
    fake.next(say('#circle('), say('#circle('), say('#circle('));
    await assert.rejects(figureRedraw(ctx(), task('figure.redraw', { nodeId: N, assetId, instruction: 'Make it smaller.' })), (e: unknown) => e instanceof TaskError && e.kind === 'input' && e.message.length > 0);
    assert.equal(currentHead(ctx(), P, N)!.id, head.id);
    assert.equal(listAssets(ctx(), P).length, 1);
  });

  test('text saved while the model worked is kept: the new picture goes into the head as it is then', async () => {
    const { assetId } = await sectionWithDrawing();
    fake.next((_input) => {
      const h = currentHead(ctx(), P, N)!;
      saveHuman(ctx(), P, N, `${h.markdown}\n\nTerzo, scritto dall'autore.`, h.id);
      return { text: GOOD_2, usage: usageOf(10, 10) };
    }, say('OK'));
    await figureRedraw(ctx(), task('figure.redraw', { nodeId: N, assetId, instruction: 'Use a rectangle.' }));
    const now = currentHead(ctx(), P, N)!;
    assert.match(now.markdown, /Terzo, scritto dall'autore\./);
    assert.ok(now.markdown.includes('-r'), 'the figure points at the redrawn copy');
  });

  test('a figure removed while the model worked is not put back', async () => {
    const { assetId, file } = await sectionWithDrawing();
    fake.next((_input) => {
      const h = currentHead(ctx(), P, N)!;
      saveHuman(ctx(), P, N, h.markdown.replace(/:::image\{[^}]*\}\n:::\n\n/, ''), h.id);
      return { text: GOOD_2, usage: usageOf(10, 10) };
    }, say('OK'));
    const out = await figureRedraw(ctx(), task('figure.redraw', { nodeId: N, assetId, instruction: 'x' })) as { skipped?: string; warning?: string };
    assert.match(out.skipped ?? '', /left the text/);
    assert.match(out.warning ?? '', /^The new drawing was not used, because /, 'the run carries a warning, so the dialog does not say "Redrawn"');
    assert.ok(!currentHead(ctx(), P, N)!.markdown.includes(':::image'));
    assert.equal(listAssets(ctx(), P).length, 1, 'the copy was deleted');
    assert.ok(file);
  });

  test('a caption saved while the model worked is kept: the redraw is dropped instead of putting the old caption back', async () => {
    const { assetId } = await sectionWithDrawing();
    let saved = '';
    fake.next((_input) => {
      const h = currentHead(ctx(), P, N)!;
      saved = saveFigureDetails(ctx(), P, N, getAsset(ctx(), assetId), { caption: 'Caption from another tab' }, h.id)!.id;
      return { text: GOOD_2, usage: usageOf(10, 10) };
    }, say('OK'));
    const out = await figureRedraw(ctx(), task('figure.redraw', { nodeId: N, assetId, instruction: 'Use a rectangle.' })) as { skipped?: string; warning?: string };
    assert.match(out.skipped ?? '', /changed or left the text/);
    assert.match(out.warning ?? '', /^The new drawing was not used, because /);
    const now = currentHead(ctx(), P, N)!;
    assert.equal(now.id, saved);
    assert.match(now.markdown, /caption="Caption from another tab"/);
    assert.equal(listAssets(ctx(), P).length, 2, 'the original and the caption copy, no redraw copy');
  });

  test('an edited description is saved with the redraw and the model gets it', async () => {
    const { assetId } = await sectionWithDrawing();
    fake.next(say(GOOD_2), say('OK'));
    const out = await figureRedraw(ctx(), task('figure.redraw', { nodeId: N, assetId, instruction: 'Use a rectangle.', shows: 'A rectangle of 20 by 10 pt.' })) as { assetId: string };
    assert.equal((getAsset(ctx(), out.assetId).spec as { shows: string }).shows, 'A rectangle of 20 by 10 pt.');
    assert.equal((getAsset(ctx(), assetId).spec as { shows: string }).shows, 'A circle.', 'the earlier asset keeps its description');
    assert.match(fake.calls[0].prompt, /A rectangle of 20 by 10 pt\./);
  });

  test('a redraw cancelled during the look turn commits nothing and leaves no copy', async () => {
    const { assetId, head } = await sectionWithDrawing();
    const abort = new AbortController();
    fake.next(say(GOOD_2), (_input) => { abort.abort(new Error('cancelled')); return { text: GOOD, usage: usageOf(10, 10) }; });
    await assert.rejects(figureRedraw(ctx(), task('figure.redraw', { nodeId: N, assetId, instruction: 'x' }, abort)));
    assert.equal(currentHead(ctx(), P, N)!.id, head.id);
    assert.equal(listAssets(ctx(), P).length, 1);
  });

  test('a second request for the same figure joins the redraw that is running', async () => {
    const { assetId } = await sectionWithDrawing();
    const a = startRedraw(ctx(), P, { nodeId: N, assetId, caption: 'Un cerchio', instruction: 'one' });
    const b = startRedraw(ctx(), P, { nodeId: N, assetId, caption: 'Un cerchio', instruction: 'two' });
    assert.equal(a.id, b.id);
    assert.equal(activeRedraw(ctx(), P, assetId), a.id);
    await ctx().queue.stop();
  });
});

describe('draw task', () => {
  test('the new figure goes in after the block the author chose, found again by its text when the section changed', async () => {
    const head = saveHuman(ctx(), P, N, 'Primo.\n\nSecondo.\n\nTerzo.', null);
    fake.next(say(GOOD), say('OK'));
    const t = task('figure.draw', { nodeId: N, afterBlock: 1, anchor: 'Secondo.', description: 'A circle with a radius of 8 pt.', caption: 'Figura 9: Un cerchio' });
    // The author saves a new first paragraph while the illustrator draws: block 1 is now another block.
    fake.calls.length = 0;
    saveHuman(ctx(), P, N, 'Nuovo.\n\nPrimo.\n\nSecondo.\n\nTerzo.', head.id);
    const out = await figureDraw(ctx(), t) as { assetId: string };
    const blocks = currentHead(ctx(), P, N)!.markdown.split('\n\n');
    assert.deepEqual(blocks.map((b) => b.slice(0, 8)), ['Nuovo.', 'Primo.', 'Secondo.', ':::image', 'Terzo.']);
    const asset = getAsset(ctx(), out.assetId);
    assert.equal(asset.origin, 'generated-svg');
    assert.equal(asset.caption, 'Un cerchio', 'the number is the builder\'s');
    assert.equal((asset.spec as { shows: string }).shows, 'A circle with a radius of 8 pt.');
    assert.match(blocks[3], /caption="Un cerchio"/);
    assert.equal(currentHead(ctx(), P, N)!.origin, 'ai');
  });

  test('a figure is not inserted when the block the author chose was removed while it was drawn, and the drawing is discarded', async () => {
    const head = saveHuman(ctx(), P, N, 'A.\n\nB.\n\nC.', null);
    fake.next(say(GOOD), say('OK'));
    const t = task('figure.draw', { nodeId: N, afterBlock: 1, anchor: 'B.', blocks: 3, description: 'A circle.', caption: 'Un cerchio' });
    const removed = saveHuman(ctx(), P, N, 'A.\n\nC.', head.id);
    await assert.rejects(figureDraw(ctx(), t), (e: unknown) => e instanceof TaskError && e.kind === 'input' && /removed/.test(e.message));
    assert.equal(currentHead(ctx(), P, N)!.id, removed.id, 'the text is as the author left it');
    assert.equal(listAssets(ctx(), P).length, 0, 'no drawing is kept');
  });

  test('a block the author corrected while the figure was drawn still gets the figure after it', async () => {
    const head = saveHuman(ctx(), P, N, 'A.\n\nB.\n\nC.', null);
    fake.next(say(GOOD), say('OK'));
    const t = task('figure.draw', { nodeId: N, afterBlock: 1, anchor: 'B.', blocks: 3, description: 'A circle.', caption: 'Un cerchio' });
    saveHuman(ctx(), P, N, 'A.\n\nB corrected.\n\nC.', head.id);
    await figureDraw(ctx(), t);
    assert.deepEqual(currentHead(ctx(), P, N)!.markdown.split('\n\n').map((b) => b.slice(0, 8)), ['A.', 'B correc', ':::image', 'C.']);
  });

  test('a drawing described without a caption gets no alt text, because the description is English and the author writes the alt text in the book\'s language; a caption becomes the alt text', async () => {
    saveHuman(ctx(), P, N, 'Primo.', null);
    fake.next(say(GOOD), say('OK'));
    await figureDraw(ctx(), task('figure.draw', { nodeId: N, afterBlock: 0, anchor: 'Primo.', description: 'A voltage divider with two resistors R1 and R2.', caption: '' }));
    const bare = listAssets(ctx(), P)[0];
    assert.equal(bare.alt, '');
    assert.match(currentHead(ctx(), P, N)!.markdown, /alt=""/);
    fake.next(say(GOOD), say('OK'));
    await figureDraw(ctx(), task('figure.draw', { nodeId: N, afterBlock: 0, anchor: 'Primo.', description: 'A circle.', caption: 'Figura 2: Un cerchio' }));
    assert.equal(listAssets(ctx(), P).find((a) => a.id !== bare.id)!.alt, 'Un cerchio');
  });

  test('a drawing that never compiles fails the task with the illustrator\'s reason and adds nothing', async () => {
    const head = saveHuman(ctx(), P, N, 'Primo.', null);
    fake.next(say('#circle('), say('#circle('), say('#circle('));
    await assert.rejects(figureDraw(ctx(), task('figure.draw', { nodeId: N, afterBlock: 0, anchor: 'Primo.', description: 'x', caption: '' })), (e: unknown) => e instanceof TaskError && e.kind === 'input');
    assert.equal(currentHead(ctx(), P, N)!.id, head.id);
    assert.equal(listAssets(ctx(), P).length, 0);
  });

  test('a task that runs again after its revision was committed returns that revision and draws nothing', async () => {
    saveHuman(ctx(), P, N, 'Primo.', null);
    fake.next(say(GOOD), say('OK'));
    const t = task('figure.draw', { nodeId: N, afterBlock: 0, anchor: 'Primo.', description: 'A circle.', caption: '' });
    const first = await figureDraw(ctx(), t) as { revId: string };
    fake.calls.length = 0;
    const again = await figureDraw(ctx(), t) as { revId: string; reused?: boolean };
    assert.equal(again.revId, first.revId);
    assert.equal(fake.calls.length, 0);
    assert.equal(listAssets(ctx(), P).length, 1);
  });

  test('a usage limit of the illustrator reaches the queue as a quota error, so the task can wait', async () => {
    const head = saveHuman(ctx(), P, N, 'Primo.', null);
    fake.next(() => new Error('429 rate limit exceeded, try again later'));
    await assert.rejects(figureDraw(ctx(), task('figure.draw', { nodeId: N, afterBlock: 0, anchor: 'Primo.', description: 'x', caption: '' })), (e: unknown) => e instanceof TaskError && e.kind !== 'input');
    assert.equal(currentHead(ctx(), P, N)!.id, head.id);
  });

  test('a drawing cancelled during the look turn commits nothing and stores no file', async () => {
    const head = saveHuman(ctx(), P, N, 'Primo.', null);
    const abort = new AbortController();
    fake.next(say(GOOD), (_input) => { abort.abort(new Error('cancelled')); return { text: GOOD_2, usage: usageOf(10, 10) }; });
    await assert.rejects(figureDraw(ctx(), task('figure.draw', { nodeId: N, afterBlock: 0, anchor: 'Primo.', description: 'x', caption: '' }, abort)));
    assert.equal(currentHead(ctx(), P, N)!.id, head.id);
    assert.equal(listAssets(ctx(), P).length, 0);
  });
});

describe('figure.plot: correcting a plot that does not match its text', () => {
  const plot = (expr: string) => ({ xRange: [0, 2], yRange: [0, 8], xLabel: 'x', yLabel: null, functions: [{ expr, label: 'f', domain: null, style: null }], points: null, asymptotes: null });
  /** A corrected spec: a request with the texts placed in the plot. */
  const correction = (expr: string) => ({ ...plot(expr), annotations: null });
  const json = (data: unknown) => () => ({ structured: data as never, text: JSON.stringify(data), usage: usageOf(10, 10) });
  /** The two comparisons made of each plot, with the same answer. */
  const says = (...problems: string[]) => [0, 1].map(() => json({ comparisons: [], geometric: false, problems }));
  const fixed = (o: Record<string, unknown> = {}, real = true) => json({ verdicts: [{ index: 1, real, reason: '' }], equalUnits: false, plot: null, caption: null, alt: null, textIsWrong: null, ...o });
  /** A section with a plot of x^3 where the text says x^2, and the open issue about it. */
  async function sectionWithPlot() {
    const figure = { key: 'curva', kind: 'plot', caption: 'La curva', alt: 'Una curva', plot: plot('x^3') } as unknown as FigureRequest;
    const built = await buildFigures(ctx(), { projectId: P, nodeId: N, language: 'it', figures: [figure], photos: false });
    const file = built.renames.get('curva')!;
    const md = `La funzione è $x^2$.\n\n:::image{src="assets/${file}" alt="Una curva" caption="La curva"}\n:::\n\nFine.`;
    ctx().db.tx(() => { commitFigures(ctx(), { projectId: P, nodeId: N, built, markdown: md, replace: false, replaced: [] }); });
    const head = saveHuman(ctx(), P, N, md, null);
    ctx().db.insert('review_issues', { id: 'v1', project_id: P, node_id: N, source: 'verification', severity: 'major', category: 'plot', quote: 'La curva', figure: file, message: 'The plot does not match the text. It is x^3.', suggestion: '', status: 'open', resolution: '', created_at: now() });
    return { assetId: built.assets[0].id, file, head, md };
  }
  const run = () => task('figure.plot', { nodeId: N, issueId: 'v1' });
  const issue = () => ctx().db.get<{ status: string; resolution: string }>(`SELECT status, resolution FROM review_issues WHERE id = 'v1'`)!;

  test('the corrected plot goes in as a new asset, the old revision keeps its own, and the issue closes', async () => {
    const { assetId, file, head } = await sectionWithPlot();
    fake.next(fixed({ plot: correction('x^2'), caption: 'La parabola' }), ...says());
    const t = run();
    const r = await figurePlot(ctx(), t) as { assetId: string; revId: string };
    assert.match(fake.calls[0].prompt, /1\. The plot does not match the text\. It is x\^3\./);
    assert.notEqual(r.assetId, assetId);
    const next = getAsset(ctx(), r.assetId);
    assert.equal((next.spec as { functions: { expr: string }[] }).functions[0].expr, 'x^2');
    assert.equal(next.caption, 'La parabola');
    const now_ = currentHead(ctx(), P, N)!;
    assert.equal(now_.id, r.revId);
    assert.match(now_.markdown, new RegExp(`assets/${next.filename}"[^}]*caption="La parabola"`));
    assert.ok(head.markdown.includes(file));
    assert.equal((getAsset(ctx(), assetId).spec as { functions: { expr: string }[] }).functions[0].expr, 'x^3');
    assert.equal(issue().status, 'fixed');
    // A retry of the task finds its own revision and asks nothing.
    const calls = fake.calls.length;
    assert.deepEqual(await figurePlot(ctx(), t), { revId: r.revId, reused: true });
    assert.equal(fake.calls.length, calls);
  });

  test('a problem that is not real closes the issue and leaves the plot', async () => {
    const { md } = await sectionWithPlot();
    fake.next(fixed({}, false));
    assert.deepEqual(await figurePlot(ctx(), run()), { skipped: 'the plot matches the text' });
    assert.equal(issue().status, 'fixed');
    assert.equal(currentHead(ctx(), P, N)!.markdown, md);
  });

  test('when no correction passes, the plot stays, the issue stays open and says what to do', async () => {
    const { md } = await sectionWithPlot();
    fake.next(fixed({ plot: correction('x^4') }), ...says('x^4'), fixed({ plot: correction('x^5') }), ...says('x^5'));
    const r = await figurePlot(ctx(), run()) as { warning: string };
    assert.match(r.warning, /The plot "La curva" was not corrected/);
    assert.deepEqual([issue().status, /Change the figure or remove it/.test(issue().resolution)], ['open', true]);
    assert.equal(currentHead(ctx(), P, N)!.markdown, md);
    assert.equal(listAssets(ctx(), P).length, 1);
  });

  test('a figure the author removed meanwhile keeps their version, and the unused correction is deleted', async () => {
    const { head } = await sectionWithPlot();
    fake.next(() => { saveHuman(ctx(), P, N, 'La funzione è $x^2$.', head.id); return fixed({ plot: correction('x^2') })(); }, ...says());
    const r = await figurePlot(ctx(), run()) as { skipped: string };
    assert.match(r.skipped, /left the text while it was being corrected/);
    assert.equal(currentHead(ctx(), P, N)!.markdown, 'La funzione è $x^2$.');
    assert.equal(listAssets(ctx(), P).length, 1);
  });

  const right = [fixed({}, false)];
  const corrected = [fixed({ plot: correction('x^2') }), ...says()];
  const uncorrected = [fixed({ plot: correction('x^4') }), ...says('x^4'), fixed({ plot: correction('x^5') }), ...says('x^5')];
  for (const [what, [first, ...rest]] of [['right', right], ['corrected', corrected], ['not corrected', uncorrected]] as const) {
    test(`an issue the author settles meanwhile keeps their decision and their plot (${what})`, async () => {
      const { md } = await sectionWithPlot();
      fake.next(() => { ctx().db.run(`UPDATE review_issues SET status = 'dismissed', resolution = 'mine'`); return first(); }, ...rest);
      assert.deepEqual(await figurePlot(ctx(), run()), { skipped: 'the author settled the issue while the plot was being corrected' });
      assert.deepEqual({ ...issue() }, { status: 'dismissed', resolution: 'mine' });
      assert.equal(currentHead(ctx(), P, N)!.markdown, md);
      assert.equal(listAssets(ctx(), P).length, 1);
    });

    test(`a result about a text the author changed meanwhile is not used, and the issue stays open with the reason (${what})`, async () => {
      const { head, md } = await sectionWithPlot();
      const theirs = md.replace('x^2', 'x^4');
      fake.next(() => { saveHuman(ctx(), P, N, theirs, head.id); return first(); }, ...rest);
      const r = await figurePlot(ctx(), run()) as { warning: string };
      assert.match(r.warning, /the section changed while the plot was being corrected/);
      assert.equal(issue().status, 'open');
      assert.match(issue().resolution, /The section changed/);
      assert.equal(currentHead(ctx(), P, N)!.markdown, theirs);
    });
  }

  test('of two plots with one caption, the one the issue names is corrected', async () => {
    const { file, head, md } = await sectionWithPlot();
    const other = 'altra.svg';
    ctx().db.insert('assets', { id: 'altra', project_id: P, node_id: N, filename: other, mime: 'image/svg+xml', path: 'x', origin: 'plot', spec: { ...plot('x^2'), yLabel: undefined, functions: [{ expr: 'x^2' }], points: [], asymptotes: [] }, caption: 'La curva', alt: 'a', checks: [], created_at: now() });
    saveHuman(ctx(), P, N, `:::image{src="assets/${other}" alt="a" caption="La curva"}\n:::\n\n${md}`, head.id);
    fake.next(fixed({ plot: correction('x^2') }), ...says());
    await figurePlot(ctx(), run());
    const text = currentHead(ctx(), P, N)!.markdown;
    assert.ok(text.includes(other) && !text.includes(file));
  });

  test('a cancelled correction changes nothing', async () => {
    const { md } = await sectionWithPlot();
    const abort = new AbortController();
    fake.next(fixed({ plot: correction('x^2') }), () => { abort.abort(new Error('cancelled')); return says()[0](); }, says()[1]);
    await assert.rejects(figurePlot(ctx(), task('figure.plot', { nodeId: N, issueId: 'v1' }, abort)));
    assert.equal(currentHead(ctx(), P, N)!.markdown, md);
    assert.equal(listAssets(ctx(), P).length, 1);
    assert.equal(issue().status, 'open');
  });

  test('an issue the author settled, or whose plot is gone, asks no model', async () => {
    const { head } = await sectionWithPlot();
    ctx().db.run(`UPDATE review_issues SET status = 'dismissed'`);
    assert.deepEqual(await figurePlot(ctx(), run()), { skipped: 'the author settled the issue' });
    ctx().db.run(`UPDATE review_issues SET status = 'open'`);
    saveHuman(ctx(), P, N, 'Solo testo.', head.id);
    assert.deepEqual(await figurePlot(ctx(), run()), { skipped: 'the plot is not in the text any more' });
    assert.equal(issue().status, 'fixed');
    assert.equal(fake.calls.length, 0);
  });
});
