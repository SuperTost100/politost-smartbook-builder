// Runs inside a worker_thread: all CPU-bound mupdf work lives here so the API event loop stays free.
// Keep this file free of non-erasable TypeScript syntax (enums, parameter properties).
import { parentPort, workerData } from 'node:worker_threads';
import { readFileSync, writeFileSync } from 'node:fs';
import * as mupdf from 'mupdf';
import { classifyPage, classifyPages, cleanText, repairAccents } from './quality.ts';
import { locateSpan } from './match.ts';
import { pageLinks } from './links.ts';
import { printedOffset, selectParts, type PageLines } from './excerpt.ts';
import type { NamedPart } from './links.ts';
import type { WorkerJob, ExtractedPdf, RenderedPage, OutlineFlat, PageLinks, Selection } from './pdf-types.ts';

mupdf.setLog(null);

const { job, flag } = workerData as { job: WorkerJob; flag: Int32Array };
const cancelled = () => Atomics.load(flag, 0) !== 0;

function openPdf(file: string): mupdf.Document {
  const doc = mupdf.Document.openDocument(readFileSync(file), 'application/pdf');
  if (doc.needsPassword()) throw new Error('This PDF is password protected. Remove the password and upload it again.');
  return doc;
}

function flattenOutline(doc: mupdf.Document): OutlineFlat[] {
  const out: OutlineFlat[] = [];
  let items: ReturnType<mupdf.Document['loadOutline']> = null;
  try { items = doc.loadOutline(); } catch { items = null; }
  const total = doc.countPages();
  const walk = (list: NonNullable<typeof items>, level: number) => {
    for (const it of list) {
      let page = typeof it.page === 'number' ? it.page : -1;
      if (page < 0 && it.uri) {
        try { page = doc.resolveLink(it.uri); } catch { page = -1; }
      }
      const title = (it.title ?? '').replace(/\s+/g, ' ').trim();
      if (title && page >= 0 && page < total) out.push({ title, level, page });
      if (it.down?.length) walk(it.down, level + 1);
    }
  };
  if (items) walk(items, 1);
  return out;
}

function extract(file: string): ExtractedPdf {
  const doc = openPdf(file);
  const n = doc.countPages();
  const read: { label: string; text: string }[] = [];
  let wide = 0;
  for (let i = 0; i < n; i++) {
    if (cancelled()) throw new Error('cancelled');
    let raw = '';
    let label = '';
    try {
      const page = doc.loadPage(i);
      const [x0, y0, x1, y1] = page.getBounds();
      if (x1 - x0 > y1 - y0) wide++;
      label = (page.getLabel() ?? '').trim();
      raw = page.toStructuredText('').asText();
      page.destroy();
    } catch {
      raw = '';
    }
    read.push({ label: label || String(i + 1), text: cleanText(raw) });
  }
  // Classified together: a font that swaps glyphs breaks every page it is used on, so
  // what one page shows decides how the quieter pages of the same file are read.
  const classes = classifyPages(read.map((p) => p.text));
  const pages: ExtractedPdf['pages'] = read.map((p, i) => ({
    idx: i, label: p.label, text: repairAccents(p.text), quality: classes[i].quality, score: Number(classes[i].signals.score.toFixed(2)),
  }));
  return { pages, outline: flattenOutline(doc), slides: n > 0 && wide / n > 0.5 };
}

interface CharBox { quad: mupdf.Quad }

function render(file: string, idx: number, scale: number, highlight: string | undefined): RenderedPage {
  const doc = openPdf(file);
  if (idx < 0 || idx >= doc.countPages()) throw new Error(`Page ${idx} is outside the document (${doc.countPages()} pages).`);
  const page = doc.loadPage(idx);
  const matrix = mupdf.Matrix.scale(scale, scale);
  let rects: mupdf.Rect[] = [];

  if (highlight) {
    // Build the page text from the char stream so offsets map straight to quads.
    const st = page.toStructuredText('');
    let text = '';
    const boxes: (CharBox | null)[] = [];
    st.walk({
      beginLine() {},
      onChar(c, _origin, _font, _size, quad) {
        for (let k = 0; k < c.length; k++) { text += c[k]; boxes.push(k === 0 ? { quad } : null); }
      },
      endLine() { text += '\n'; boxes.push(null); },
    });
    const hit = locateSpan(text, highlight);
    if (hit) rects = lineRects(boxes, hit.start, hit.end);
  }

  const bounds = page.getBounds();
  const device0 = mupdf.Rect.transform(bounds, matrix);
  const bbox: mupdf.Rect = [Math.floor(device0[0]), Math.floor(device0[1]), Math.ceil(device0[2]), Math.ceil(device0[3])];
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, bbox, false);
  pixmap.clear(255);
  const dev = new mupdf.DrawDevice(matrix, pixmap);
  page.run(dev, mupdf.Matrix.identity);
  if (rects.length) {
    const path = new mupdf.Path();
    for (const r of rects) path.rect(r[0], r[1], r[2], r[3]);
    // Multiply keeps dark text dark; the reader's bookmark gold 244,185,66 at 45 % tints the paper.
    dev.beginGroup(bounds, mupdf.ColorSpace.DeviceRGB, true, false, 'Multiply', 1);
    dev.fillPath(path, false, mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, [244 / 255, 185 / 255, 66 / 255], 0.45);
    dev.endGroup();
  }
  dev.close();
  const png = pixmap.asPNG();
  return { png: new Uint8Array(png), width: pixmap.getWidth(), height: pixmap.getHeight(), highlighted: rects.length > 0 };
}

/** One rectangle per text line covering the matched characters. */
function lineRects(boxes: (CharBox | null)[], start: number, end: number): mupdf.Rect[] {
  const rects: mupdf.Rect[] = [];
  let cur: mupdf.Rect | null = null;
  const flush = () => { if (cur) rects.push(cur); cur = null; };
  for (let i = start; i < Math.min(end, boxes.length); i++) {
    const b = boxes[i];
    if (!b) { if (i < boxes.length && boxes[i] === null && cur === null) continue; continue; }
    const q = b.quad;
    const x0 = Math.min(q[0], q[2], q[4], q[6]), x1 = Math.max(q[0], q[2], q[4], q[6]);
    const y0 = Math.min(q[1], q[3], q[5], q[7]), y1 = Math.max(q[1], q[3], q[5], q[7]);
    if (cur) {
      const midNew = (y0 + y1) / 2;
      const sameLine = midNew > cur[1] && midNew < cur[3] && x0 < cur[2] + 40;
      if (!sameLine) flush();
    }
    cur = cur ? [Math.min(cur[0], x0), Math.min(cur[1], y0), Math.max(cur[2], x1), Math.max(cur[3], y1)] : [x0, y0, x1, y1];
  }
  flush();
  return rects;
}

/**
 * The words under each link rectangle. A word belongs to a link when it overlaps the rectangle: converted slides often
 * draw the rectangle a little narrower than the text, so a glyph-by-glyph test would cut words in half.
 */
function anchors(page: mupdf.Page, groups: mupdf.Rect[][]): string[] {
  const out = groups.map(() => [] as string[]);
  if (!groups.length) return [];
  let word = '';
  let box = [Infinity, Infinity, -Infinity, -Infinity];
  const flush = () => {
    if (word.trim()) {
      const cy = (box[1] + box[3]) / 2;
      groups.forEach((rects, i) => {
        if (rects.some((r) => box[2] >= r[0] - 2 && box[0] <= r[2] + 2 && cy >= r[1] - 3 && cy <= r[3] + 3)) out[i].push(word.trim());
      });
    }
    word = '';
    box = [Infinity, Infinity, -Infinity, -Infinity];
  };
  page.toStructuredText('').walk({
    beginLine() {},
    onChar(c, _origin, _font, _size, quad) {
      if (/\s/.test(c)) return flush();
      word += c;
      box = [Math.min(box[0], quad[0], quad[4]), Math.min(box[1], quad[1], quad[3]), Math.max(box[2], quad[2], quad[6]), Math.max(box[3], quad[5], quad[7])];
    },
    endLine() { flush(); },
  });
  return out.map((w) => w.join(' '));
}

/** Link annotations and printed addresses of every page. Internal links (to a page of the same file) are not links to read. */
function links(file: string): PageLinks[] {
  const doc = openPdf(file);
  const out: PageLinks[] = [];
  for (let i = 0; i < doc.countPages(); i++) {
    if (cancelled()) throw new Error('cancelled');
    try {
      const page = doc.loadPage(i);
      // A link drawn over several lines is one annotation per line, all with the same address.
      const byUri = new Map<string, mupdf.Rect[]>();
      for (const l of page.getLinks()) {
        if (!l.isExternal() || !/^(https?|mailto):/i.test(l.getURI())) continue;
        byUri.set(l.getURI(), [...(byUri.get(l.getURI()) ?? []), l.getBounds()]);
      }
      const words = anchors(page, [...byUri.values()]);
      const raw = page.toStructuredText('').asText();
      const garbled = classifyPage(cleanText(raw)).quality === 'garbled';
      const found = pageLinks([...byUri.keys()].map((uri, k) => ({ uri, anchor: words[k] })), raw, garbled);
      if (found.length) out.push({ page: i, links: found });
      page.destroy();
    } catch {
      // A page mupdf cannot read has no links to offer; its text extraction reports the problem.
    }
  }
  return out;
}

function hasPageLabels(doc: mupdf.Document): boolean {
  const pdf = doc.asPDF();
  if (!pdf) return false;
  try { return !pdf.getTrailer().get('Root').get('PageLabels').isNull(); } catch { return false; }
}

/** Every page as lines of text, with the top of each line as a share of the page height (0 is the top edge). */
function pageLines(doc: mupdf.Document): PageLines[] {
  const out: PageLines[] = [];
  for (let i = 0; i < doc.countPages(); i++) {
    if (cancelled()) throw new Error('cancelled');
    const lines: string[] = [];
    const tops: number[] = [];
    let label = String(i + 1);
    try {
      const page = doc.loadPage(i);
      label = (page.getLabel() ?? '').trim() || label;
      const [, y0, , y1] = page.getBounds();
      let line = '';
      let top = 0;
      page.toStructuredText('').walk({
        beginLine(bbox) { line = ''; top = (bbox[1] - y0) / Math.max(1, y1 - y0); },
        onChar(c) { line += c; },
        endLine() { if (line.trim()) { lines.push(line); tops.push(top); } },
      });
      page.destroy();
    } catch { /* an unreadable page has no lines */ }
    out.push({ idx: i, label, lines, tops });
  }
  return out;
}

function select(file: string, parts: NamedPart[]): Selection {
  const doc = openPdf(file);
  const pages = pageLines(doc);
  const labels = hasPageLabels(doc);
  const ranges = selectParts(pages, flattenOutline(doc), parts, labels);
  return { pageCount: pages.length, offset: printedOffset(pages, labels), ranges };
}

function subset(file: string, pages: number[], offset: number, out: string): { pages: number } {
  const doc = openPdf(file).asPDF();
  if (!doc) throw new Error('This document is not a PDF.');
  doc.rearrangePages(pages);
  // One label run per block of consecutive pages, so the pages keep the numbers printed on them.
  for (let k = 0; k < pages.length; k++) {
    if (k === 0 || pages[k] !== pages[k - 1] + 1) doc.setPageLabels(k, 'D', '', Math.max(1, pages[k] + offset));
  }
  writeFileSync(out, doc.saveToBuffer('garbage,compress').asUint8Array());
  return { pages: pages.length };
}

try {
  if (job.op === 'extract') parentPort!.postMessage({ ok: true, value: extract(job.file) });
  else if (job.op === 'links') parentPort!.postMessage({ ok: true, value: links(job.file) });
  else if (job.op === 'select') parentPort!.postMessage({ ok: true, value: select(job.file, job.parts) });
  else if (job.op === 'subset') parentPort!.postMessage({ ok: true, value: subset(job.file, job.pages, job.offset, job.out) });
  else parentPort!.postMessage({ ok: true, value: render(job.file, job.idx, job.scale, job.highlight) });
} catch (err) {
  parentPort!.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) });
}
