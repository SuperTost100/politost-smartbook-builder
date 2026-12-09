// One normaliser for every arm, so no judge or metric can tell the arms apart by their markup (PROTOCOL.md, "Arms").
// Output: plain Markdown with $…$ maths, statements as Italian bold labels, figures as [Figura: caption], and no numbers
// of statements, formulas or figures, no ids, citation markers, links or section prefixes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ARMS, armSource, normalisedPath, type Item } from './items.ts';

const BOX_LABELS: Record<string, string> = {
  definition: 'Definizione',
  theorem: 'Teorema',
  proposition: 'Proposizione',
  corollary: 'Corollario',
  lemma: 'Lemma',
  proof: 'Dimostrazione',
  example: 'Esempio',
  mistake: 'Errore tipico',
  remark: 'Osservazione',
};

const FENCE_OPEN = /^:::([a-z][\w-]*)(?:\{(.*)\})?\s*$/;
const FENCE_CLOSE = /^:::\s*(?:\[\[[^\]]*\]\]\s*)*$/;

function attrs(raw: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, k, v] of (raw ?? '').matchAll(/([A-Za-z][\w-]*)="([^"]*)"/g)) out[k] ??= v;
  return out;
}

/** "Fig. 7.1 — La funzione…" → "La funzione…". */
export function stripFigureNumber(caption: string): string {
  return caption.replace(/^\s*(?:Fig\.|Figura|Figure)\s*\d+(?:[.,]\d+)*\s*[—–:.-]?\s*/i, '').trim();
}

const figure = (caption: string) => `[Figura: ${stripFigureNumber(caption)}]`;

/** Statement kinds a human text numbers ("Teorema 3.2", "l'Osservazione 10.1.3"): the number goes. */
const NUMBERED = /\b(Definizion[ei]|Teorem[ai]|Proposizion[ei]|Corollari[oi]|Lemm[ai]|Esempi?o?|Osservazion[ei]|Sezion[ei]|Capitol[oi]|Paragraf[oi]|Figur[ae]|Fig\.|Tabell[ae]|Esercizi?o?|Formul[ae]|Equazion[ei])\s+\d+(?:\.\d+)*(?:\s*(?:e|,)\s*\d+(?:\.\d+)+)*/gi;

/** The spans of a line outside $…$ maths, transformed by `fn`; maths is left alone. */
function outsideMath(line: string, fn: (prose: string) => string): string {
  return line.split(/(\$\$[\s\S]*?\$\$|\$[^$]*\$)/).map((part, i) => (i % 2 ? part : fn(part))).join('');
}

function inline(line: string, display: boolean): string {
  let s = line
    // Citation markers of the pipeline: [[n3]], [[n3,n7]].
    .replace(/\s*\[\[n[\w,\s]*\]\]/g, '')
    // Formula references: {{formula:7.3}}, {{formula:@key}}.
    .replace(/\{\{formula:[^}]*\}\}/g, '(formula)')
    // Equation numbers inside maths.
    .replace(/\s*\\tag\*?\{[^}]*\}/g, '');
  if (display) return s;
  s = outsideMath(s, (prose) => prose
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => figure(alt))
    .replace(/\[([^\]]*)\]\((?:ref:|https?:|#|\.{0,2}\/)[^)]*\)/g, '$1')
    // A human text's equation reference "(10.1.2)" reads like the builder's formula reference.
    .replace(/\(\d+\.\d+(?:\.\d+)*\)/g, '(formula)')
    .replace(NUMBERED, '$1')
    // A heading's own number: "### 10.1 Definizione" → "### Definizione".
    .replace(/^(#{1,6})\s+\d+(?:\.\d+)*\.?\s+/, '$1 '));
  // "**Teorema 3.2**" with the number gone leaves "**Teorema **".
  return s.replace(/\*\*(\p{L}[^*]*?)\s+\*\*/gu, '**$1**');
}

/**
 * Normalises one arm's text. Handles the builder's source format (:::boxes, :::formula, :::image, {{formula:…}},
 * [[nX]], ref: links, "## pN | Title") and passes human Markdown through, bold labels included. The section's own
 * "## pN | Title" heading is dropped, because the human passages have none.
 */
export function normalise(source: string): string {
  const text = source.replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
  const out: string[] = [];
  const fences: string[] = [];
  let label: string | null = null; // a box label waiting for the first line of its body
  let inDisplay = false;

  const emit = (line: string) => {
    if (label === null) {
      out.push(line);
      return;
    }
    if (line.trim() === '') return;
    // The label runs into a body that starts with prose; before maths, a list or a figure it stands on its own line.
    if (/^(\$\$|[-*+] |\d+\. |#|\||\[Figura)/.test(line.trim())) out.push(label, '', line);
    else out.push(`${label} ${line}`);
    label = null;
  };
  const flushLabel = () => {
    if (label !== null) out.push(label);
    label = null;
  };

  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (inDisplay) {
      emit(inline(line, true));
      if (trimmed.includes('$$')) inDisplay = false;
      continue;
    }
    if (/^##\s+p\d+\s*\|/.test(line)) continue;
    const open = FENCE_OPEN.exec(trimmed);
    if (open) {
      const name = open[1];
      const a = attrs(open[2]);
      fences.push(name);
      if (name === 'image') {
        emit(figure(a.caption || a.alt || ''));
      } else if (name in BOX_LABELS) {
        flushLabel();
        const word = BOX_LABELS[name === 'theorem' && a.kind && BOX_LABELS[a.kind] ? a.kind : name];
        const title = a.title?.trim();
        if (out.length && out[out.length - 1] !== '') out.push('');
        label = title ? `**${word}** (${inline(title, false)}).` : `**${word}.**`;
      }
      // :::formula and any other fence (hint, solution…): the body stays, the fence and its attributes go.
      continue;
    }
    if (FENCE_CLOSE.test(trimmed) && fences.length) {
      fences.pop();
      flushLabel(); // an empty box still shows its label
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    if (fences[fences.length - 1] === 'image') continue; // an image fence has no body
    if (trimmed.startsWith('$$') && !trimmed.slice(2).includes('$$')) inDisplay = true;
    emit(inline(line, inDisplay || /^\$\$.*\$\$[.,;:]?$/.test(trimmed)));
  }
  flushLabel();
  return `${out.join('\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

/**
 * Writes Q/arms-normalised/<arm>/<id>.md for every item and arm whose source exists, rewriting a file only when its
 * text changed. The small-student layer reads these files too, so all layers see the same text.
 */
export function writeNormalised(q: string, items: Item[]): { written: number; unchanged: number } {
  let written = 0;
  let unchanged = 0;
  for (const item of items) {
    for (const arm of ARMS) {
      const src = armSource(q, arm, item);
      if (!src) continue;
      const text = normalise(readFileSync(src, 'utf8'));
      const dest = normalisedPath(q, arm, item);
      if (existsSync(dest) && readFileSync(dest, 'utf8') === text) {
        unchanged++;
        continue;
      }
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, text);
      written++;
    }
  }
  return { written, unchanged };
}
