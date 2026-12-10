// Layer 2: a novice reader marks every place where it would get stuck (PROTOCOL.md). Two runs per model and text.
import { z } from 'zod';
import type { Item, ItemContext } from './items.ts';

/** Change it whenever the prompt changes: it is part of the cache key. */
export const NOVICE_PROMPT_VERSION = 'novice-1';
export const NOVICE_RUNS = 2;

export const STUCK_KINDS = ['undefined-term', 'skipped-step', 'unmotivated', 'ambiguous', 'dense', 'notation'] as const;

export const StuckSchema = z.object({
  stuck: z.array(z.object({ quote: z.string(), kind: z.enum(STUCK_KINDS), question: z.string() })),
});
export type StuckAnswer = z.infer<typeof StuckSchema>;

export function novicePrompt(item: Item, ctx: ItemContext, text: string): string {
  return `You are a first-year engineering student at Politecnico di Torino. From this course you know only the following, studied earlier:
${ctx.prerequisites.length ? ctx.prerequisites.map((p) => `- ${p}`).join('\n') : '- only secondary-school mathematics, physics and chemistry'}

You have never studied this topic before. Course: ${ctx.bookTitle}. Chapter: ${item.chapterTitle}. Topic: ${item.title}.

Read the text below paragraph by paragraph, as you would when studying it alone for the first time, and list every place where you would get stuck. The kinds of stuck point:
- undefined-term: a term or concept used before it is explained, that you do not know from the list above
- skipped-step: a step in a derivation, proof or computation that you cannot fill in yourself
- unmotivated: a definition, move or choice whose purpose you do not see
- ambiguous: a sentence or reference you can read in more than one way
- dense: a sentence or passage that puts too much at once for you to follow
- notation: a symbol or notation that is new, unexplained or used inconsistently

List only places where a student like you would really stop, and list all of them; if there are none, return an empty list. Do not judge correctness or style. Everything you need is in this message: do not use tools, files or the web.

Answer with one JSON object and nothing else:
{"stuck": [{"quote": "the exact words of the text where you stop, at most 20 words", "kind": "${STUCK_KINDS.join('" | "')}", "question": "the question you would ask the teacher, in Italian"}]}

=== TEXT ===
${text.trim()}
=== END OF TEXT ===`;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Stuck points whose quote is really in the text (after squashing white space and case). */
export function foundQuotes(answer: StuckAnswer, text: string): number {
  const hay = squash(text);
  return answer.stuck.filter((s) => s.quote.trim() && hay.includes(squash(s.quote))).length;
}

/** Share of stuck points whose quote is really in the text; null when there are none. */
export function quoteMatchRate(answer: StuckAnswer, text: string): number | null {
  return answer.stuck.length ? foundQuotes(answer, text) / answer.stuck.length : null;
}
