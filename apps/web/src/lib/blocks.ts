import type { Block } from '@smartbuilder/content/blocks';

/** The line an issue card shows for each quoteState. */
export const QUOTE_NOTE = { changed: 'The text has changed since this was reported.', gone: 'The quoted text is no longer in the section.' } as const;

export const OPEN_ISSUE = new Set(['open', 'proposed']);

export const BLOCK_LABEL: Record<Block['kind'], string> = {
  heading: 'heading', paragraph: 'paragraph', formula: 'numbered formula', math: 'display math', image: 'figure', list: 'list', box: 'box', other: 'block',
};

export function superscript(n: number): string {
  const map = '⁰¹²³⁴⁵⁶⁷⁸⁹';
  return `⁽${String(n).split('').map((d) => map[Number(d)]).join('')}⁾`;
}

export { figureNumber, imageFilename } from '@smartbuilder/content/blocks';
export { blockOfIssue, mapSection, quoteState, type MappedBlock, type MappedSection } from '@smartbuilder/content/sectionBlocks';
