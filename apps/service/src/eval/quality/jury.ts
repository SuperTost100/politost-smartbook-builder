// Layer 1: a blind pairwise jury. Each pair is judged in both orders, each in a fresh session (PROTOCOL.md).
import { z } from 'zod';
import type { Item, ItemContext } from './items.ts';

/** Change it whenever the prompt changes: it is part of the cache key. */
export const JURY_PROMPT_VERSION = 'jury-1';

export const CRITERIA = {
  intuition: 'Intuition before formalism: it shows why and what the idea means (a picture, a simple case, a physical meaning) before the formal statement.',
  steps: 'Every step shown: derivations and worked examples leave no gap a beginner cannot fill alone.',
  misconceptions: 'Misconceptions handled: it names the mistakes students typically make here and shows why they are wrong.',
  exam: 'Ready for exam exercises: after reading it, the student can solve the typical exercises on these objectives (methods, worked examples of that kind).',
  flow: 'Flow and readability: a clear order, sentences a student can follow, terms and symbols explained before they are used.',
  correctness: 'Correctness: statements, hypotheses, formulas and numbers are right and precise.',
} as const;
export type Criterion = keyof typeof CRITERIA;
export const CRITERION_KEYS = Object.keys(CRITERIA) as Criterion[];

const Winner = z.enum(['A', 'B', 'tie']);
export type Winner = z.infer<typeof Winner>;

const CriterionVerdict = z.object({ quoteA: z.string(), quoteB: z.string(), winner: Winner });

export const VerdictSchema = z.object({
  criteria: z.object(Object.fromEntries(CRITERION_KEYS.map((k) => [k, CriterionVerdict])) as Record<Criterion, typeof CriterionVerdict>),
  overall: Winner,
  confidence: z.number().min(0).max(1),
  reason: z.string().optional(),
});
export type Verdict = z.infer<typeof VerdictSchema>;

export function juryPrompt(item: Item, ctx: ItemContext, textA: string, textB: string): string {
  const shape = `{"criteria": {${CRITERION_KEYS.map((k) => `"${k}": {"quoteA": "…", "quoteB": "…", "winner": "A" | "B" | "tie"}`).join(', ')}}, "overall": "A" | "B" | "tie", "confidence": 0.0-1.0, "reason": "one or two sentences"}`;
  return `You are an experienced university teacher. You must choose which of two texts to give to a first-year engineering student at Politecnico di Torino, who will study this topic alone from it. The student knows only the prerequisites listed below and nothing else of this course.

Course: ${ctx.bookTitle}. Chapter: ${item.chapterTitle}. Topic: ${item.title}.

After reading, the student must be able to:
${item.objectives.map((o) => `- ${o}`).join('\n')}

What the student already knows (titles of the earlier parts of the course):
${ctx.prerequisites.length ? ctx.prerequisites.map((p) => `- ${p}`).join('\n') : '- only secondary-school mathematics, physics and chemistry'}

Compare Text A and Text B on these six criteria:
${CRITERION_KEYS.map((k, i) => `${i + 1}. ${k}: ${CRITERIA[k]}`).join('\n')}

Rules:
- A longer text wins only when its extra material helps this student learn the objectives. Do not prefer a text because it is longer or covers more; padding, digressions and material beyond the objectives count against a text when they make it harder to study.
- Both texts are in Italian and were brought to the same plain format: judge what they teach and how, not their formatting.
- For each criterion, quote a short exact passage (at most 25 words) from each text that supports your judgement, then name the winner: "A", "B" or "tie". Use "tie" only when the texts are really equal on that criterion.
- Then give the overall verdict, the text you would give to the student ("tie" only if you truly cannot choose), and your confidence from 0 to 1.
- Everything you need is in this message. Do not use tools, files or the web.

Answer with one JSON object and nothing else, in this shape:
${shape}

=== TEXT A ===
${textA.trim()}
=== END OF TEXT A ===

=== TEXT B ===
${textB.trim()}
=== END OF TEXT B ===`;
}

/** The score of the candidate arm in one judged order: 1 win, 0.5 tie, 0 loss. */
export function candidateScore(winner: Winner, candidateIsA: boolean): number {
  if (winner === 'tie') return 0.5;
  return (winner === 'A') === candidateIsA ? 1 : 0;
}

/**
 * Both orders of one pair by one judge. The score is the mean of the two orders, so a verdict that flips with the
 * order counts as a tie; `flip` is true when the two orders chose opposite texts.
 */
export function combineOrders(first: number, second: number): { score: number; flip: boolean } {
  return { score: (first + second) / 2, flip: (first === 1 && second === 0) || (first === 0 && second === 1) };
}

/**
 * The open variant: no criteria, no rubric, no word about length or objectives. It checks that the standard verdicts do
 * not come from a rubric that mirrors how the pipeline writes. Its own version keeps its answers apart in the cache.
 */
export const OPEN_PROMPT_VERSION = 'jury-open-1';

export const OpenVerdictSchema = z.object({ winner: Winner, reason: z.string(), quoteA: z.string(), quoteB: z.string() });
export type OpenVerdict = z.infer<typeof OpenVerdictSchema>;

export function openJuryPrompt(item: Item, ctx: ItemContext, textA: string, textB: string): string {
  return `Two texts teach the same topic to a first-year engineering student who knows only these prerequisites. Which one should the student study from to understand the topic and pass the exam? Answer A, B or tie, with a short reason and one quote from each.

Course: ${ctx.bookTitle}. Topic: ${item.title}.

Prerequisites:
${ctx.prerequisites.length ? ctx.prerequisites.map((p) => `- ${p}`).join('\n') : '- only secondary-school mathematics, physics and chemistry'}

Everything you need is in this message. Do not use tools, files or the web. Answer with one JSON object and nothing else, in this shape:
{"winner": "A" | "B" | "tie", "reason": "…", "quoteA": "…", "quoteB": "…"}

=== TEXT A ===
${textA.trim()}
=== END OF TEXT A ===

=== TEXT B ===
${textB.trim()}
=== END OF TEXT B ===`;
}

/**
 * The register prompt of amendment 5: a professor choosing the textbook of a first-year engineering course, judging whether
 * the text reads as a university book. Its own version and its own cache folder (jury-register) keep its answers apart.
 */
export const REGISTER_PROMPT_VERSION = 'jury-register-1';

export const REGISTER_CRITERIA = {
  register: 'Register of a university text: complete, connected sentences that carry the reasoning; not conversational, not chopped into short sentences, not a school handout.',
  terms: 'Precision of terms: the technical vocabulary is exact and used consistently.',
  hypotheses: 'Statements with their full hypotheses: definitions and theorems say exactly when they hold.',
  rigour: 'Rigour of proofs and derivations: each step follows from the previous ones and nothing is asserted without reason.',
  learnable: 'A serious student can still learn from it: the text remains a usable study text for a motivated first-year student.',
} as const;
export type RegisterCriterion = keyof typeof REGISTER_CRITERIA;
export const REGISTER_KEYS = Object.keys(REGISTER_CRITERIA) as RegisterCriterion[];

export const RegisterVerdictSchema = z.object({
  criteria: z.object(Object.fromEntries(REGISTER_KEYS.map((k) => [k, CriterionVerdict])) as Record<RegisterCriterion, typeof CriterionVerdict>),
  overall: Winner,
  confidence: z.number().min(0).max(1),
  reason: z.string().optional(),
});
export type RegisterVerdict = z.infer<typeof RegisterVerdictSchema>;

export function registerJuryPrompt(item: Item, ctx: ItemContext, textA: string, textB: string): string {
  const shape = `{"criteria": {${REGISTER_KEYS.map((k) => `"${k}": {"quoteA": "…", "quoteB": "…", "winner": "A" | "B" | "tie"}`).join(', ')}}, "overall": "A" | "B" | "tie", "confidence": 0.0-1.0, "reason": "one or two sentences"}`;
  return `You are a university professor choosing the textbook for a first-year engineering course at Politecnico di Torino. Two texts cover the same topic; decide which one you would adopt as the course textbook for it.

Course: ${ctx.bookTitle}. Chapter: ${item.chapterTitle}. Topic: ${item.title}.

The text must cover:
${item.objectives.map((o) => `- ${o}`).join('\n')}

Compare Text A and Text B on these five criteria:
${REGISTER_KEYS.map((k, i) => `${i + 1}. ${k}: ${REGISTER_CRITERIA[k]}`).join('\n')}

Rules:
- Both texts are in Italian and were brought to the same plain format: judge how they are written and what they state, not their formatting.
- Do not prefer a text because it is longer or because it is shorter.
- For each criterion, quote a short exact passage (at most 25 words) from each text that supports your judgement, then name the winner: "A", "B" or "tie". Use "tie" only when the texts are really equal on that criterion.
- Then give the overall verdict, the text you would adopt ("tie" only if you truly cannot choose), and your confidence from 0 to 1.
- Everything you need is in this message. Do not use tools, files or the web.

Answer with one JSON object and nothing else, in this shape:
${shape}

=== TEXT A ===
${textA.trim()}
=== END OF TEXT A ===

=== TEXT B ===
${textB.trim()}
=== END OF TEXT B ===`;
}
