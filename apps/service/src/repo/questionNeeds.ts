import type { QuestionNeeds } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';

/** How many questions of the book need a look, by reason. */
export function questionNeeds(_ctx: AppContext, _projectId: string): QuestionNeeds {
  return { garbled: 0, noSolution: 0, noTopic: 0, removedTopic: 0 };
}
