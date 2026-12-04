import type { ChapterView } from '@smartbuilder/domain';
import { mapSection } from './blocks.ts';

const FORMULA_KEY = /^:::formula\{[^}\n]*?\bkey="([^"\n]+)"/;
const FORMULA_ID = /^:::formula\{[^}\n]*?\bid="([^"\n]+)"/;

/**
 * The number the reader shows for each formula key of the book ("decibel" → "1.11"). The compiler writes a numbered
 * formula's source block `:::formula{key=…}` as `:::formula{id="1.11"}` in the same place, so the two are read side by side
 * in each section whose compiled text lines up with its source.
 */
export function formulaNumbers(chapters: ChapterView[] | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of chapters ?? []) {
    for (const s of c.sections) {
      const mapped = mapSection(s);
      if (!mapped.aligned) continue;
      for (const b of mapped.blocks) {
        const key = b.kind === 'formula' ? FORMULA_KEY.exec(b.source)?.[1] : undefined;
        const id = key && b.compiled ? FORMULA_ID.exec(b.compiled)?.[1] : undefined;
        if (key && id) out.set(key, id);
      }
    }
  }
  return out;
}

/** Maths and code, which keep their text as written. */
const LITERAL = /(\$\$[\s\S]*?\$\$|\$[^$\n]*\$|`[^`\n]*`)/;

/**
 * Source text (a quote, a History line) as the author reads it: a formula reference as the number the reader shows, or
 * "(formula)" when the number is not known here, a link as its text, and an image left out. Maths stays for MathText.
 */
export function readable(text: string, numbers?: Map<string, string>): string {
  return text.split(LITERAL).map((part, i) => (i % 2 ? part : part
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '')
    .replace(/\[([^\]\n]*)\]\([^)\s]*\)/g, '$1')
    .replace(/\{\{formula:@([^}\n]+)\}\}/g, (_, key: string) => `(${numbers?.get(key) ?? 'formula'})`)
    .replace(/\{\{formula:(\d+(?:\.\d+)*)\}\}/g, '($1)'))).join('');
}
