import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { DEFAULT_ROUTES } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { newId, now } from '../db/db.ts';
import { resetConnectionsCache, resetLlmState, setFunnel } from '../llm/index.ts';
import { FakeFunnel, makeCtx, seedProject, usageOf, written } from '../llm/testkit.ts';
import { headRevision } from '../pipeline/util.ts';
import { platformDataDir } from '../config.ts';
import { assertNotLiveDataDir, claimRedraftTarget, parseStudentArg, redraftSections, studentInput } from './redraft.ts';

let fake: FakeFunnel;
let kit: ReturnType<typeof makeCtx>;
let ctx: AppContext;
let outDir: string;
const P = 'p1';

beforeEach(() => {
  fake = new FakeFunnel();
  setFunnel(fake);
  resetLlmState();
  resetConnectionsCache();
  kit = makeCtx();
  ctx = kit.ctx;
  ctx.saveSettings({ routes: DEFAULT_ROUTES });
  seedProject(ctx, P);
  ctx.db.run(`UPDATE projects SET options = '{"selfCheck":true,"studentCheck":true,"figures":false,"reviewSamples":1}' WHERE id = ?`, P);
  outDir = mkdtempSync(join(tmpdir(), 'sb-redraft-out-'));
});

afterEach(() => {
  setFunnel(null);
  kit.cleanup();
  rmSync(outDir, { recursive: true, force: true });
});

test('assertNotLiveDataDir refuses missing path, default live folder, subdirectories and symlinks to it, and allows scratch folders', () => {
  assert.throws(() => assertNotLiveDataDir(undefined), /--data-dir is required/);
  assert.throws(() => assertNotLiveDataDir(''), /--data-dir is required/);
  assert.throws(() => assertNotLiveDataDir(platformDataDir()), /Refusing to run redraft on the live data folder/);
  assert.throws(() => assertNotLiveDataDir(join(platformDataDir(), 'sub')), /Refusing to run redraft on the live data folder/);

  // Simulate a live folder and a symlink pointing at it.
  const fakeLive = mkdtempSync(join(tmpdir(), 'sb-live-'));
  const linkDir = mkdtempSync(join(tmpdir(), 'sb-link-'));
  const link = join(linkDir, 'alias');
  symlinkSync(fakeLive, link);
  try {
    assert.throws(() => assertNotLiveDataDir(fakeLive, [fakeLive]), /Refusing to run redraft on the live data folder/);
    assert.throws(() => assertNotLiveDataDir(link, [fakeLive]), /Refusing to run redraft on the live data folder/);
    assert.throws(() => assertNotLiveDataDir(join(link, 'nested'), [fakeLive]), /Refusing to run redraft on the live data folder/);
    const ok = assertNotLiveDataDir(outDir, [fakeLive]);
    assert.equal(ok, outDir);
  } finally {
    rmSync(fakeLive, { recursive: true, force: true });
    rmSync(linkDir, { recursive: true, force: true });
  }
});

test('claimRedraftTarget refuses a folder a running service holds and an id that is a path, and takes a free folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-target-'));
  try {
    assert.match(String(claimRedraftTarget({ dataDir: dir }, ['s1', '../../escape'])), /"..\/..\/escape" is not a section id/);
    // The parent process stands for a service that is running on the folder.
    writeFileSync(join(dir, 'service.pid'), String(process.ppid));
    assert.match(String(claimRedraftTarget({ dataDir: dir }, ['s1'])), new RegExp(`process ${process.ppid}\\) is using`));
    rmSync(join(dir, 'service.pid'));
    const claimed = claimRedraftTarget({ dataDir: dir }, ['s1', 'a-b_c']);
    assert.equal(typeof claimed, 'object');
    assert.equal(readFileSync(join(dir, 'service.pid'), 'utf8'), String(process.pid));
    (claimed as { release: () => void }).release();
    assert.equal(existsSync(join(dir, 'service.pid')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('redraftSections runs one chapter teaching plan per chapter, skips sections without evidence, and writes md + json outputs', async () => {
  const outline = {
    chapters: [{
      id: 'c1', slug: 'cap-1', title: 'Calcolo differenziale', objectives: ['Derivate'], prerequisites: ['Limiti'],
      sections: [
        { id: 's1', title: 'Derivata', objectives: ['Calcolare derivate'], topicIds: ['t1'], depth: 'standard', subsections: [] },
        { id: 's2', title: 'Senza evidenza', objectives: ['Altro'], topicIds: [], depth: 'standard', subsections: [] },
        { id: 's3', title: 'Teoremi', objectives: ['Rolle e Lagrange'], topicIds: ['t2'], depth: 'standard', subsections: [] },
      ],
    }],
    exclusions: [], notation: 'Derivata $f\'(x)$.',
  };
  ctx.db.insert('outline_revisions', { id: 'o1', project_id: P, outline, origin: 'human', note: '', created_at: now(), approved_at: now() });
  ctx.db.run(`UPDATE projects SET outline_rev_id = 'o1' WHERE id = ?`, P);
  ctx.db.insert('evidence_packets', { id: 'e1', project_id: P, node_id: 's1', provider: 'local', query: 'q', answer: 'a', notes: [], created_at: now() });
  ctx.db.insert('evidence_packets', { id: 'e3', project_id: P, node_id: 's3', provider: 'local', query: 'q', answer: 'a', notes: [], created_at: now() });

  const plan = {
    thread: 'La parabola $x^2$.',
    notation: [{ symbol: "f'(x_0)", meaning: 'derivata in $x_0$' }],
    sections: [
      { sectionId: 's1', opening: 'Come trovare la pendenza di $x^2$ in $1$?', owns: ['definizione di derivata'], uses: ['limiti'], anchorExample: '$x^2$ in $1$', examExample: null, misconceptions: ['Confondere continuità e derivabilità'], figureIdea: null },
      { sectionId: 's3', opening: 'Una funzione che parte e torna a zero ha tangente orizzontale?', owns: ['Rolle', 'Lagrange'], uses: ['definizione di derivata'], anchorExample: '$x^2$ su $[-1,1]$', examExample: null, misconceptions: ['Applicare Rolle a $|x|$'], figureIdea: null },
    ],
  };
  const live = (id: string, answer: () => { text: string; usage: ReturnType<typeof usageOf> }) => () => { fake.live.add(id); return { ...answer(), sessionId: id }; };
  const s1First = 'Quanto vale la pendenza di $x^2$ in $1$?\n\n:::formula{key="derivata-def" label="Derivata"}\n$$f\'(x_0) = \\lim_{h\\to 0}\\frac{f(x_0+h)-f(x_0)}{h}$$\n:::\n\nFine della sezione.';
  const s1Patched = 'Quanto vale la pendenza di $x^2$ in $1$?\n\nIl rapporto incrementale misura la pendenza media su un tratto di ampiezza $h$.\n\n:::formula{key="derivata-def" label="Derivata"}\n$$f\'(x_0) = \\lim_{h\\to 0}\\frac{f(x_0+h)-f(x_0)}{h}$$\n:::\n\nFine della sezione.';
  const s3Body = 'Una curva continua che parte e torna alla stessa quota ha un punto a tangente orizzontale.\n\nPer Rolle esiste $c$ con $f\'(c) = 0$.';

  fake.next(
    // 1. chapter.plan (once for c1)
    () => ({ structured: plan as never, text: JSON.stringify(plan), usage: usageOf(50, 30) }),
    // 2. s1: draft, self-check OK, student finds 1 stuck point, writer patches
    live('w1', written({ markdown: s1First, summary: 'Definita la derivata.' })),
    () => ({ text: 'OK', usage: usageOf(10, 2) }),
    () => ({ structured: { stuckPoints: [{ block: 2, quote: 'f\'(x_0)', kind: 'unmotivated', question: 'Che cosa rappresenta il rapporto prima del limite?' }] } as never, text: '{}', usage: usageOf(20, 15) }),
    () => ({ structured: { stuckPoints: [], clearBecause: 'Ho letto tutto.' } as never, text: '{}', usage: usageOf(20, 5) }),
    written({ markdown: s1Patched, summary: 'Definita la derivata.' }),
    // 3. s3: draft, self-check OK, student finds 0 stuck points
    live('w3', written({ markdown: s3Body, summary: 'Teoremi di Rolle e Lagrange.' })),
    () => ({ text: 'OK', usage: usageOf(10, 2) }),
    () => ({ structured: { stuckPoints: [], clearBecause: 'Ho rifatto il passaggio da Rolle a $f\'(c) = 0$.' } as never, text: '{}', usage: usageOf(20, 5) }),
    () => ({ structured: { stuckPoints: [], clearBecause: 'Ho letto tutto.' } as never, text: '{}', usage: usageOf(20, 5) }),
  );

  const summary = await redraftSections(ctx, { projectId: P, nodeIds: ['s3', 's2', 's1'], outDir });
  assert.equal(summary.chapters.length, 1, 'chapter plan runs once even for two sections in the same chapter');
  assert.equal(summary.sections.length, 3);
  const byId = new Map(summary.sections.map((s) => [s.nodeId, s]));
  assert.equal(byId.get('s2')!.skipped, 'no stored evidence packet');
  assert.equal(byId.get('s1')!.selfCheck, 'ok');
  assert.equal(byId.get('s1')!.studentCheck, 'patched');
  assert.equal(byId.get('s1')!.studentStuckPoints?.length, 1);
  assert.equal(byId.get('s3')!.studentCheck, 'ok');
  assert.equal(headRevision(ctx, P, 's1')!.markdown, s1Patched);
  assert.equal(headRevision(ctx, P, 's2'), null, 'skipped section was not written');
  assert.equal(headRevision(ctx, P, 's3')!.markdown, s3Body);

  // Outputs written to outDir.
  assert.ok(existsSync(join(outDir, 's1.md')));
  assert.ok(existsSync(join(outDir, 's1.json')));
  assert.ok(existsSync(join(outDir, 's3.md')));
  assert.ok(!existsSync(join(outDir, 's2.md')));
  assert.equal(readFileSync(join(outDir, 's1.md'), 'utf8').trim(), s1Patched);
  const results = JSON.parse(readFileSync(join(outDir, 'results.json'), 'utf8'));
  assert.ok(results.chapterPlans.c1);
  assert.equal(results.sections.s1.studentCheck, 'patched');
  assert.equal(results.sections.s2.skipped, 'no stored evidence packet');
  assert.ok(results.sections.s1.calls.some((c: { role: string }) => c.role === 'writer'));
  assert.ok(results.sections.s1.calls.some((c: { role: string }) => c.role === 'student'));
});

test('--student takes off or provider/model[/effort], and becomes the draft task input', () => {
  assert.equal(parseStudentArg('off'), 'off');
  assert.deepEqual(parseStudentArg('codex/gpt-6-luna/medium'), { provider: 'codex', model: 'gpt-6-luna', effort: 'medium' });
  assert.deepEqual(parseStudentArg('codex/gpt-6.1-terra'), { provider: 'codex', model: 'gpt-6.1-terra' });
  assert.match(String(parseStudentArg('gpt-6-luna')), /provider\/model/);
  assert.match(String(parseStudentArg('a/b/c/d')), /provider\/model/);
  assert.deepEqual(studentInput('off'), { studentCheck: false });
  assert.deepEqual(studentInput({ provider: 'codex', model: 'gpt-6.1-terra' }), { studentRoute: { provider: 'codex', model: 'gpt-6.1-terra' } });
  assert.deepEqual(studentInput(undefined), {});
});
