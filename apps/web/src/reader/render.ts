// Adapted from politost-smartbook (AGPL-3.0)
import {
  buildFormulaIndex,
  parseChapterMarkdown,
  parseExercises,
  preprocessContent,
  type Chapter,
  type Exercise,
  type FormulaRef,
} from '@politost/content-core';
import { formulaLabel } from '@smartbuilder/content/plaintext';

/** The word of a box's label. The reader writes them in Italian whatever the book's language, and the preview shows what it shows. */
export const BOX_WORDS = {
  definition: 'Definizione', theorem: 'Teorema', proposition: 'Proposizione', corollary: 'Corollario', lemma: 'Lemma',
  proof: 'Dimostrazione', example: 'Esempio', mistake: 'Errore tipico', remark: 'Osservazione',
} as const;

export interface PreparedSnippet {
  /** Content ready for ContentFlow (formula and image markers, hover refs). */
  content: string;
  formulas: FormulaRef[];
}

// The reader's parser draws an image only when it has alt text, and shows the block's markup otherwise. A figure whose alt text is still
// to be written (a check blocks the export until it is) gets a stand-in here, so the author sees the picture in the builder.
const NO_ALT = /(:::image\{[^}\n]*?\balt=)""/g;
const altStandIn = (markdown: string) => markdown.replace(NO_ALT, '$1"Figure without alt text"');

/**
 * Runs a Markdown fragment through the reader's own parser by giving it a throwaway paragraph header,
 * so formulas, images and refs resolve exactly as in the reader.
 *
 * The parser trims a paragraph, which takes the spaces off its first line. In a chapter that happens only to the first block
 * of a section, so `afterOtherBlocks` puts them back for any other block: an indented "   :::remark" is then text here, as
 * the reader shows it, and not a box.
 */
export function prepareSnippet(markdown: string, chapterNumber = 0, afterOtherBlocks = true): PreparedSnippet {
  const ch = parseChapterMarkdown(`## p0 | x\n${altStandIn(markdown)}`, chapterNumber);
  const content = ch.paragraphs[0]?.content ?? '';
  const indent = afterOtherBlocks ? /^[ \t]*/.exec(markdown)![0] : '';
  return { content: preprocessContent(indent && content && !/^\s/.test(content) ? indent + content : content), formulas: ch.formulas };
}

export function formulaMap(formulas: Iterable<FormulaRef>, base?: Map<string, FormulaRef>): Map<string, FormulaRef> {
  const m = new Map(base ?? []);
  for (const f of formulas) m.set(f.id, f);
  return m;
}

/** Whole compiled chapter -> paragraphs and chapter-wide formula index. */
export function parseCompiledChapter(markdown: string, number: number): { chapter: Chapter; index: Map<string, FormulaRef> } {
  const chapter = parseChapterMarkdown(altStandIn(markdown), number);
  return { chapter, index: buildFormulaIndex([chapter]) };
}

export function formulaIndexFromCompiled(compiledSections: string[], chapterNumber: number): Map<string, FormulaRef> {
  const index = new Map<string, FormulaRef>();
  for (const md of compiledSections) {
    for (const f of parseChapterMarkdown(md, chapterNumber).formulas) index.set(f.id, f);
  }
  return index;
}

export function exercisesIn(markdown: string): Exercise[] {
  if (!/^:::exercise/m.test(markdown)) return [];
  return parseExercises(markdown);
}

/**
 * The editor shows the source dialect, where formulas carry a symbolic key. For a preview only,
 * give each key a number so the reader parser accepts it: the one the book gives it when `numbers` has it, else a provisional one.
 */
export function previewSource(markdown: string, numbers?: Record<string, string>): string {
  const keys = new Map<string, string>();
  const idFor = (key: string) => {
    let id = keys.get(key);
    if (!id) { id = numbers && Object.hasOwn(numbers, key) ? numbers[key] : `0.${keys.size + 1}`; keys.set(key, id); }
    return id;
  };
  return markdown
    .replace(/:::formula\{(.*)\}[ \t]*$/gm, (full, attrs: string) => {
      const key = /\bkey="([^"]+)"/.exec(attrs)?.[1];
      const label = /\blabel="([^"]*)"/.exec(attrs)?.[1] ?? '';
      return key ? `:::formula{id="${idFor(key)}" label="${formulaLabel(label)}"}` : full;
    })
    .replace(/\{\{formula:@([^}]+)\}\}/g, (_, key: string) => `{{formula:${idFor(key.trim())}}}`);
}
