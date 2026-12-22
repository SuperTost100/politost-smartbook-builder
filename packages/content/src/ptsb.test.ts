import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPtsb, readPtsbManifest } from '@politost/content-core';
import { strFromU8, unzipSync } from 'fflate';
import { compileBook, MAX_SVG_DEPTH, svgDepth } from './compile.ts';
import { fixtureBook } from './fixtures.ts';
import { packPtsb, readBackPtsb } from './ptsb.ts';

const CREATED = '2026-03-04T05:06:07.000Z';

test('compile -> pack -> readBack round trip is ok', () => {
  const book = compileBook(fixtureBook());
  assert.deepEqual(book.findings.filter((f) => f.severity === 'blocker'), []);
  const bytes = packPtsb(book, { createdAt: CREATED });
  const back = readBackPtsb(bytes, book);
  assert.deepEqual(back, { ok: true, errors: [], warnings: [] });
});

test('ptsb.json manifest', () => {
  const bytes = packPtsb(compileBook(fixtureBook()), { createdAt: CREATED });
  assert.deepEqual(readPtsbManifest(bytes), {
    formatVersion: 1, packageType: 'smartbook', encrypted: false, access: 'public', createdAt: CREATED, producer: 'politost-smart-builder/0.8.0-alpha',
  });
  const entries = unzipSync(bytes);
  assert.ok('ptsb.json' in entries && 'smartbook.json' in entries && 'assets/fig-vel.svg' in entries);
  assert.ok(strFromU8(entries['chapters/01-cinematica.md']).startsWith('---\nchapter: 1'));
});

test('content-core reads the package: chapters, exercises, lab, graphs, assets', () => {
  const bundle = readPtsb(packPtsb(compileBook(fixtureBook()), { createdAt: CREATED }));
  assert.equal(bundle.config.id, 'fisica-demo');
  assert.deepEqual(Object.keys(bundle.chapterFiles).sort(), ['01-cinematica.md', '02-dinamica.md']);
  assert.equal(bundle.ide.length, 1);
  assert.equal(bundle.grafici.length, 1);
  assert.deepEqual(Object.keys(bundle.assets), ['assets/fig-vel.svg']);
  assert.deepEqual(bundle.warnings, []);
});

test('packing is deterministic for a given createdAt', () => {
  const book = compileBook(fixtureBook());
  assert.deepEqual(packPtsb(book, { createdAt: CREATED }), packPtsb(book, { createdAt: CREATED }));
});

test('readBackPtsb reports differences against the compiled book', () => {
  const book = compileBook(fixtureBook());
  const bytes = packPtsb(book, { createdAt: CREATED });

  const changed = { ...book, files: { ...book.files, 'chapters/02-dinamica.md': `${book.files['chapters/02-dinamica.md'] as string}\nExtra.\n` } };
  const r1 = readBackPtsb(bytes, changed);
  assert.equal(r1.ok, false);
  assert.ok(r1.errors.some((e) => /02-dinamica\.md/.test(e)));

  const extraAsset = { ...book, files: { ...book.files, 'assets/altro.png': new Uint8Array([1, 2, 3]) } };
  assert.ok(readBackPtsb(bytes, extraAsset).errors.some((e) => /asset names differ/.test(e)));

  const missingChapter = { ...book, files: { ...book.files } };
  missingChapter.files['chapters/03-nuovo.md'] = '---\nchapter: 3\ntitle: N\n---\n\n## p1 | A\n\nB\n';
  assert.ok(readBackPtsb(bytes, missingChapter).errors.some((e) => /chapter files differ/.test(e)));
});

test('readBackPtsb fails cleanly on an invalid package', () => {
  const book = compileBook(fixtureBook());
  const r = readBackPtsb(new Uint8Array([1, 2, 3, 4]), book);
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /readPtsb failed/);

  // A book with a reader-level error (unpaired bold) packs but does not read back.
  const input = fixtureBook();
  input.chapters[1].sections[0].markdown += '\n\nUn **grassetto aperto.';
  const bad = compileBook(input);
  assert.ok(bad.findings.some((f) => f.severity === 'blocker' && f.rule === 'content-core'), 'content-core error is a blocker');
  const rb = readBackPtsb(packPtsb(bad), bad);
  assert.equal(rb.ok, false);
});

const deepSvg = (levels: number) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg">${'<g>'.repeat(levels)}${'</g>'.repeat(levels)}</svg>`);

test('svgDepth counts XML nesting: comments, CDATA, instructions and quoted attributes do not hide it', () => {
  const nest = (n: number) => '<g>'.repeat(n) + '</g>'.repeat(n);
  assert.equal(svgDepth(`<svg>${nest(3)}<rect x="1"/></svg>`), 4);
  assert.equal(svgDepth(`<svg><!--${'</g>'.repeat(500)}-->${nest(300)}</svg>`), 301, 'closing tags in a comment');
  assert.equal(svgDepth(`<svg><style><![CDATA[${'</g>'.repeat(500)}]]></style>${nest(300)}</svg>`), 301, 'closing tags in CDATA');
  assert.equal(svgDepth(`<svg><?x ${'</g>'.repeat(500)}?>${nest(300)}</svg>`), 301, 'closing tags in an instruction');
  assert.equal(svgDepth(`<svg><style><![CDATA[<!--]]></style>${nest(300)}</svg>`), 301, 'a comment opener inside CDATA is text');
  assert.equal(svgDepth(`<svg><!--<![CDATA[-->${nest(300)}</svg>`), 301, 'a CDATA opener inside a comment is text');
  assert.equal(svgDepth(`<svg><?x <!-- ?>${nest(300)}</svg>`), 301, 'a comment opener inside an instruction is text');
  assert.equal(svgDepth(`<svg>${'<g a="/>">'.repeat(300)}${'</g>'.repeat(300)}</svg>`), 301, 'a quoted "/>" does not self-close');
  assert.equal(svgDepth(`<svg>${'<g a=">">'.repeat(5)}${'</g>'.repeat(5)}</svg>`), 6, 'a quoted ">" does not end the tag');
});

test('a figure nested deeper than MAX_SVG_DEPTH blocks the export and the read-back without being parsed', () => {
  const input = fixtureBook();
  input.assets = [{ ...input.assets[0], bytes: deepSvg(MAX_SVG_DEPTH) }];
  const book = compileBook(input);
  assert.ok(book.findings.some((f) => f.severity === 'blocker' && /fig-vel\.svg nests elements more than 200 levels/.test(f.message)));
  const back = readBackPtsb(packPtsb(book, { createdAt: CREATED }), book);
  assert.equal(back.ok, false);
  assert.match(back.errors.join('\n'), /fig-vel\.svg nests elements more than 200 levels/);

  const ok = fixtureBook();
  ok.assets = [{ ...ok.assets[0], bytes: deepSvg(MAX_SVG_DEPTH - 1) }];
  assert.ok(!compileBook(ok).findings.some((f) => /levels deep/.test(f.message)), '200 levels, the svg element included, pass');
});
