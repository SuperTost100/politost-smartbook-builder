import type { QuestionCheck } from '@smartbuilder/domain';

/** What a check is called under a figure, a graph or a code example. The same method is a different thing on each. */
const NAMES: Record<'figure' | 'graph' | 'ide', Partial<Record<QuestionCheck['method'], string>>> = {
  figure: { lint: 'How it was made', independent: 'Compared with the text' },
  graph: { numeric: 'Curve values', lint: 'Graph data', source: 'Compared with the section', independent: 'Second check' },
  ide: { numeric: 'Test run' },
};

/** Details the service stores in its own terms, in the author's words. The stored text stays as it is. */
const DETAILS: Record<string, string> = {
  'Plot rendered from a validated spec.': 'The builder drew this plot from a description that passed its checks.',
};

export const checkText = (c: Pick<QuestionCheck, 'method' | 'detail'>, of: keyof typeof NAMES) => ({ name: NAMES[of][c.method] ?? 'Check', detail: DETAILS[c.detail] ?? c.detail });
