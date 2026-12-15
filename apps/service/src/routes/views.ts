// Manuscript read models: outline + current text + proposals + evidence + issues + compiled Markdown.
import { formatModelText, numberChapters, type ChapterInput } from '@smartbuilder/content';
import type { ChapterView, EvidencePacket, Outline, SectionView } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { HttpError } from '../server.ts';
import {
  activeIssuesByNode, currentHead, currentHeads, effectiveOutline, findNode, getProject, latestEvidenceByNode, pendingProposals, listAssets, publicLinkSources, replaceLintIssues,
} from '../repo/index.ts';
import { deps } from './deps.ts';
import { outlineNodeIds, sectionRole } from '../pipeline/util.ts';

type Known = Record<string, { chapter: number; paragraph: number }>;
type CompileOpts = { language?: string; knownFormulas?: Record<string, string>; assets?: Set<string>; assetMeta?: Record<string, { caption?: string; alt?: string }> };

export function outlineOf(ctx: AppContext, projectId: string): Outline | null {
  return effectiveOutline(ctx, projectId)?.revision.outline ?? null;
}

export function requireOutline(ctx: AppContext, projectId: string): Outline {
  const o = outlineOf(ctx, projectId);
  if (!o) throw new HttpError(404, 'no_outline', 'There is no outline yet.', 'Build the outline first.');
  return o;
}

/** Chapter and paragraph number of every section and keyed formula, from the compiler's own numbering pass (introductions count as p1). */
export function bookNumbering(outline: Outline, heads: Map<string, { markdown: string }>, language: string) {
  return numberChapters(outline.chapters.map((_, i) => chapterInput(outline, i, heads)), language);
}

export function chapterInput(outline: Outline, index: number, heads: Map<string, { markdown: string }>): ChapterInput {
  const c = outline.chapters[index];
  return {
    id: c.id, slug: c.slug, number: index + 1, title: c.title, intro: heads.get(c.id)?.markdown ?? '',
    sections: c.sections.map((s) => ({ id: s.id, title: s.title, markdown: heads.get(s.id)?.markdown ?? '' })),
  };
}

function safeCompile(chapter: ChapterInput, known: Known, opts: CompileOpts): string | null {
  try {
    return deps.compileChapter(chapter, known, opts).markdown;
  } catch {
    return null;
  }
}

/**
 * Compiled Markdown per section with the numbers the section has in the book: the whole chapter is compiled once and cut at
 * its `## pN` headings, so every statement and formula has the number the preview and the export give it. Numbers depend
 * on the whole chapter, not only on the sections before: a box anywhere in it makes theorems, propositions, corollaries and
 * lemmas share one counter. `intro` is the compiled chapter introduction without the front matter, so its blocks are the
 * heading and then the introduction's own blocks, as for a section. When the whole chapter does
 * not compile, or its output has no heading for a section with text or a heading line the compiler did not write (a
 * repeated or unknown paragraph number), each section is compiled with the sections before it,
 * and a section whose compile failed maps to ''.
 */
export function compileSections(chapter: ChapterInput, known: Known, opts: CompileOpts, upTo = chapter.sections.length - 1): { intro: string; sections: Record<string, string> } {
  let whole: ReturnType<typeof deps.compileChapter> | null = null;
  try { whole = deps.compileChapter(chapter, known, opts); } catch { whole = null; }
  if (!whole) return compileSectionsInTurn(chapter, known, opts, upTo);
  const lines = whole.markdown.split('\n');
  const headingAt = new Map<number, number>();
  let repeated = false;
  lines.forEach((line, i) => {
    const m = /^## p(\d+) \|/.exec(line);
    if (!m) return;
    if (headingAt.has(Number(m[1]))) repeated = true;
    headingAt.set(Number(m[1]), i);
  });
  // A heading line the compiler did not write (one inside a section's code example, say) would cut a section in two.
  const paragraphs = new Set([1, ...Object.values(whole.sectionNumbers).map((n) => n.paragraph)]);
  if (repeated || [...headingAt.keys()].some((n) => !paragraphs.has(n))) return compileSectionsInTurn(chapter, known, opts, upTo);
  const starts = [...headingAt.values()].sort((a, b) => a - b);
  const startOf = (id: string) => { const n = whole!.sectionNumbers[id]?.paragraph; return n === undefined ? undefined : headingAt.get(n); };
  // Output that cannot be cut at a section with text (no heading for it) is read the old way.
  if (chapter.sections.some((x, i) => i <= upTo && x.markdown.trim() && startOf(x.id) === undefined)) return compileSectionsInTurn(chapter, known, opts, upTo);
  const firstSection = chapter.sections.map((x) => startOf(x.id)).find((i) => i !== undefined) ?? lines.length;
  const sections: Record<string, string> = {};
  for (let i = 0; i <= upTo && i < chapter.sections.length; i++) {
    const at = startOf(chapter.sections[i].id);
    const next = at === undefined ? undefined : starts.find((k) => k > at) ?? lines.length;
    sections[chapter.sections[i].id] = at === undefined ? '' : lines.slice(at, next).join('\n').trim();
  }
  return { intro: withoutFrontMatter(lines.slice(0, firstSection).join('\n')), sections };
}

/** The chapter file's `---` front matter is not part of the introduction: a block of it would shift every block after it. */
function withoutFrontMatter(markdown: string): string {
  return markdown.replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '').trim();
}

/** The fallback of compileSections: each section is the part that adding it to the sections before it appended. */
function compileSectionsInTurn(chapter: ChapterInput, known: Known, opts: CompileOpts, upTo: number): { intro: string; sections: Record<string, string> } {
  const introOut = safeCompile({ ...chapter, sections: [] }, known, opts) ?? '';
  const sections: Record<string, string> = {};
  let prev = introOut;
  for (let i = 0; i <= upTo && i < chapter.sections.length; i++) {
    const out = safeCompile({ ...chapter, sections: chapter.sections.slice(0, i + 1) }, known, opts);
    if (out === null) { sections[chapter.sections[i].id] = ''; continue; }
    sections[chapter.sections[i].id] = (out.startsWith(prev) ? out.slice(prev.length) : out).trim();
    prev = out;
  }
  return { intro: withoutFrontMatter(introOut), sections };
}

/** Reference context of the whole book: section and formula numbers of every chapter, and the known assets. */
export function bookContext(ctx: AppContext, projectId: string, outline: Outline, heads: Map<string, { markdown: string }>): { known: Known; opts: CompileOpts } {
  const language = getProject(ctx, projectId).language;
  const numbering = bookNumbering(outline, heads, language);
  const assets = listAssets(ctx, projectId);
  // The asset record is canonical for captions and alt text, so the preview shows what the export will contain.
  const assetMeta = Object.fromEntries(assets.map((a) => [`assets/${a.filename}`, { caption: a.caption, alt: a.alt }]));
  return { known: numbering.sectionNumbers, opts: { language, knownFormulas: numbering.formulaNumbers, assets: new Set(assets.map((a) => `assets/${a.filename}`)), assetMeta } };
}

/**
 * A quote from a page read from a public link shows that page's address in the section's references, as a quote that
 * outside research found on the web does. Done when the view is built, so the author's later change of `public` shows at once.
 */
function withLinkAddresses(packets: Map<string, EvidencePacket>, links: Map<string, { url: string; title: string }>): Map<string, EvidencePacket> {
  if (!links.size) return packets;
  for (const [node, p] of packets) {
    packets.set(node, { ...p, notes: p.notes.map((n) => {
      const link = n.resourceId && !n.url ? links.get(n.resourceId) : undefined;
      return link ? { ...n, url: link.url, title: link.title } : n;
    }) });
  }
  return packets;
}

function viewsFor(ctx: AppContext, projectId: string, outline: Outline, only?: { chapterIndex: number; sectionIndex: number | null }) {
  const heads = currentHeads(ctx, projectId);
  const proposals = pendingProposals(ctx, projectId);
  const evidence = withLinkAddresses(latestEvidenceByNode(ctx, projectId), publicLinkSources(ctx, projectId));
  const issues = activeIssuesByNode(ctx, projectId);
  const { known, opts } = bookContext(ctx, projectId, outline, heads);
  const view = (chapterId: string, nodeId: string, title: string, compiled: string): SectionView => ({
    chapterId, sectionId: nodeId, title, current: heads.get(nodeId) ?? null, proposal: proposals.get(nodeId) ?? null,
    evidence: evidence.get(nodeId) ?? null, issues: issues.get(nodeId) ?? [], compiled,
  });
  const out: { chapter: ChapterView; intro: SectionView }[] = [];
  outline.chapters.forEach((c, i) => {
    if (only && only.chapterIndex !== i) return;
    const compiled = compileSections(chapterInput(outline, i, heads), known, opts, only ? (only.sectionIndex ?? -1) : undefined);
    out.push({
      chapter: {
        chapterId: c.id, number: i + 1, title: c.title, intro: heads.get(c.id) ?? null,
        sections: c.sections.map((s) => view(c.id, s.id, s.title, compiled.sections[s.id] ?? '')),
      },
      intro: view(c.id, c.id, c.title, compiled.intro),
    });
  });
  return out;
}

export function buildManuscript(ctx: AppContext, projectId: string): ChapterView[] {
  const outline = outlineOf(ctx, projectId);
  if (!outline) return [];
  return viewsFor(ctx, projectId, outline).map((v) => v.chapter);
}

export function buildSectionView(ctx: AppContext, projectId: string, nodeId: string): SectionView {
  const outline = requireOutline(ctx, projectId);
  const node = findNode(outline, nodeId);
  if (!node) throw new HttpError(404, 'not_found', 'This section is not in the outline.', 'Reload the page.');
  const sectionIndex = node.kind === 'section' ? outline.chapters[node.chapterIndex].sections.findIndex((s) => s.id === nodeId) : null;
  const [v] = viewsFor(ctx, projectId, outline, { chapterIndex: node.chapterIndex, sectionIndex });
  return node.kind === 'chapter-intro' ? v.intro : v.chapter.sections[sectionIndex!];
}

export function previewChapter(ctx: AppContext, projectId: string, chapterId: string): { markdown: string; number: number; assets: Record<string, string> } {
  const outline = requireOutline(ctx, projectId);
  const index = outline.chapters.findIndex((c) => c.id === chapterId);
  if (index < 0) throw new HttpError(404, 'not_found', 'This chapter is not in the outline.', 'Reload the page.');
  const heads = currentHeads(ctx, projectId);
  const { known, opts } = bookContext(ctx, projectId, outline, heads);
  const markdown = safeCompile(chapterInput(outline, index, heads), known, opts) ?? '';
  const assets: Record<string, string> = {};
  // The compiled Markdown refers to figures as assets/<file>; the bare file name stays for older clients.
  for (const a of listAssets(ctx, projectId)) {
    assets[`assets/${a.filename}`] = `/api/assets/${a.id}/file`;
    assets[a.filename] = `/api/assets/${a.id}/file`;
  }
  return { markdown, number: index + 1, assets };
}

/** Keys of numbered formulas used anywhere in the project, so lints can tell a missing key from a known one. */
/** Re-runs the section lints for a node and replaces its open lint issues. A lint failure never blocks saving. */
/** `keepIds`: open lint issues a running fix still refers to keep their rows (see replaceLintIssues). */
export function relint(ctx: AppContext, projectId: string, nodeId: string, keepIds: string[] = []): void {
  const head = currentHead(ctx, projectId, nodeId);
  if (!head) return;
  try {
    const findings = deps.lintSection(head.markdown, { sectionId: nodeId, language: getProject(ctx, projectId).language, knownFormulaKeys: knownFormulaKeys(ctx, projectId), role: sectionRole(ctx, projectId, nodeId) });
    replaceLintIssues(ctx, projectId, nodeId, head.id, findings, keepIds, (quote) => formatModelText(quote));
  } catch {
    // The lints are advisory; the text is already saved.
  }
}

/** The formula keys the book defines: those of the chapters and sections in the outline, as the compiler numbers them. */
export function knownFormulaKeys(ctx: AppContext, projectId: string): Set<string> {
  const keys = new Set<string>();
  const inBook = outlineNodeIds(ctx, projectId);
  for (const [nodeId, rev] of currentHeads(ctx, projectId)) {
    if (inBook && !inBook.has(nodeId)) continue;
    for (const m of rev.markdown.matchAll(/:::formula\{[^}]*\bkey="([^"]+)"/g)) keys.add(m[1]);
  }
  return keys;
}

