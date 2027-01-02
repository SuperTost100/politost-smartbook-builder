import type { AiChange, DecideChangesResult } from '@smartbuilder/domain';
import type { AppContext } from '../context.ts';

export interface ChangeFilter { state?: AiChange['state']; runId?: string; nodeId?: string; questionId?: string; issueId?: string; offset?: number; limit?: number }

export function listChanges(_ctx: AppContext, _projectId: string, _filter: ChangeFilter = {}): { total: number; items: AiChange[] } {
  return { total: 0, items: [] };
}

export function decideChanges(_ctx: AppContext, _projectId: string, _what: { action: 'undo' | 'keep'; ids?: string[]; runId?: string }): DecideChangesResult {
  return { done: [], refused: [] };
}
