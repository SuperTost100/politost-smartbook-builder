// Manuscript read models: outline + current text + proposals + evidence + issues + compiled Markdown.
import { formatModelText, numberChapters, type ChapterInput } from '@smartbuilder/content';
import { figureNumber, imageFilename } from '@smartbuilder/content/blocks';
import { mapSection, quoteState } from '@smartbuilder/content/sectionBlocks';
import type { BookContents, EvidencePacket, Outline, PlacedFigure, SectionView } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';
import { HttpError } from '../server.ts';
import {
  activeIssuesByNode, currentHead, currentHeads, effectiveOutline, findNode, getProject, latestEvidenceByNode, pendingProposals, listAssets, publicLinkSources, replaceLintIssues,
} from '../repo/index.ts';
import { jobsByNode, newChangesByNode, rewritesWithoutText } from '../repo/nodeJobs.ts';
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

function viewOf(ctx: AppContext, projectId: string, outline: Outline, only: { chapterIndex: number; sectionIndex: number | null }): SectionView {
  const heads = currentHeads(ctx, projectId);
  const proposals = pendingProposals(ctx, projectId);
  const evidence = withLinkAddresses(latestEvidenceByNode(ctx, projectId), publicLinkSources(ctx, projectId));
  const issues = activeIssuesByNode(ctx, projectId);
  const { known, opts } = bookContext(ctx, projectId, outline, heads);
  const c = outline.chapters[only.chapterIndex];
  const compiled = compileSections(chapterInput(outline, only.chapterIndex, heads), known, opts, only.sectionIndex ?? -1);
  const s = only.sectionIndex === null ? null : c.sections[only.sectionIndex];
  const nodeId = s?.id ?? c.id;
  return {
    chapterId: c.id, sectionId: nodeId, title: s?.title ?? c.title, current: heads.get(nodeId) ?? null, proposal: proposals.get(nodeId) ?? null,
    evidence: evidence.get(nodeId) ?? null, issues: issues.get(nodeId) ?? [], compiled: s ? compiled.sections[s.id] ?? '' : compiled.intro,
    jobs: jobsByNode(ctx, projectId).get(nodeId) ?? [],
    withoutText: rewritesWithoutText(ctx, projectId, nodeId, heads.get(nodeId) ?? null),
    versions: ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM content_revisions WHERE project_id = ? AND node_id = ?', projectId, nodeId)!.n,
  };
}

/** The chapters and sections of the book without their text, for the screens that only list them. */
export function buildContents(ctx: AppContext, projectId: string): BookContents {
  const outline = outlineOf(ctx, projectId);
  if (!outline) return { chapters: [], formulaNumbers: {} };
  const heads = currentHeads(ctx, projectId);
  const proposals = pendingProposals(ctx, projectId);
  const issues = activeIssuesByNode(ctx, projectId);
  const jobs = jobsByNode(ctx, projectId);
  const changes = newChangesByNode(ctx, projectId);
  const hasText = (id: string) => !!heads.get(id)?.markdown.trim();
  // The job in work comes first in the list of a node. Undefined fields are left out of the answer.
  const marks = (id: string) => ({ job: jobs.get(id)?.[0].state, changes: changes.get(id) });
  const introMarks = (id: string) => {
    // An exercise's finding is filed under its chapter too, and a chapter without an introduction has no text a finding can be about.
    const findings = heads.has(id) ? issues.get(id)?.filter((x) => !x.questionId).length : 0;
    const m = { proposal: proposals.has(id) || undefined, openIssues: findings || undefined, ...marks(id) };
    return Object.values(m).some((v) => v !== undefined) ? m : undefined;
  };
  return {
    chapters: outline.chapters.map((c, i) => ({
      chapterId: c.id, number: i + 1, title: c.title, hasIntro: heads.has(c.id), hasText: hasText(c.id) || c.sections.some((s) => hasText(s.id)), intro: introMarks(c.id),
      sections: c.sections.map((s) => ({ sectionId: s.id, title: s.title, drafted: heads.has(s.id), proposal: proposals.has(s.id), openIssues: issues.get(s.id)?.length ?? 0, outside: s.outside || undefined, ...marks(s.id) })),
    })),
    formulaNumbers: bookNumbering(outline, heads, getProject(ctx, projectId).language).formulaNumbers,
  };
}

/** The source and compiled blocks of the introduction and of each section of the chapters that `wanted` accepts. */
function* mappedNodes(ctx: AppContext, projectId: string, wanted: (nodeIds: string[]) => boolean) {
  const outline = outlineOf(ctx, projectId);
  if (!outline) return;
  const heads = currentHeads(ctx, projectId);
  const { known, opts } = bookContext(ctx, projectId, outline, heads);
  for (const [i, c] of outline.chapters.entries()) {
    if (!wanted([c.id, ...c.sections.map((s) => s.id)])) continue;
    const compiled = compileSections(chapterInput(outline, i, heads), known, opts);
    for (const id of [c.id, ...c.sections.map((s) => s.id)]) {
      const current = heads.get(id);
      if (current) yield { nodeId: id, ...mapSection({ current, compiled: id === c.id ? compiled.intro : compiled.sections[id] ?? '' }) };
    }
  }
}

/** The figures the current text of the book shows. Where the compiled blocks do not line up with the source, the number is not known. An older copy of a figure, or one no text uses, is not a figure of the book. */
export function placedFigures(ctx: AppContext, projectId: string): PlacedFigure[] {
  const out: PlacedFigure[] = [];
  for (const { nodeId, blocks, aligned } of mappedNodes(ctx, projectId, () => true)) {
    for (const b of blocks) {
      const filename = b.kind === 'image' ? imageFilename(b.source) : null;
      if (filename) out.push({ nodeId, block: b.index, filename, number: aligned ? figureNumber(b.compiled) : null });
    }
  }
  return out;
}

/** The open and proposed issues of the text whose quote is no longer in their section as it was reported. */
export function issueQuotes(ctx: AppContext, projectId: string): Record<string, 'changed' | 'gone'> {
  const issues = activeIssuesByNode(ctx, projectId);
  const out: Record<string, 'changed' | 'gone'> = {};
  for (const { nodeId, blocks } of mappedNodes(ctx, projectId, (ids) => ids.some((id) => issues.has(id)))) {
    for (const issue of issues.get(nodeId) ?? []) {
      // An issue of an exercise quotes the exercise, not the chapter it is filed under.
      const state = issue.questionId ? null : quoteState(issue, blocks);
      if (state) out[issue.id] = state;
    }
  }
  return out;
}

export function buildSectionView(ctx: AppContext, projectId: string, nodeId: string): SectionView {
  const outline = requireOutline(ctx, projectId);
  const node = findNode(outline, nodeId);
  if (!node) throw new HttpError(404, 'not_found', 'This section is not in the outline.', 'Reload the page.');
  const sectionIndex = node.kind === 'section' ? outline.chapters[node.chapterIndex].sections.findIndex((s) => s.id === nodeId) : null;
  return viewOf(ctx, projectId, outline, { chapterIndex: node.chapterIndex, sectionIndex });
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

