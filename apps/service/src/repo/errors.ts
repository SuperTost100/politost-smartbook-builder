import { HttpError } from '../server.ts';

export const notFound = (what: string) => new HttpError(404, 'not_found', `${what} was not found. It may have been deleted.`, 'Reload the page.');
export const badInput = (message: string, action?: string, item?: string) => new HttpError(400, 'invalid', message, action, item);
/**
 * A delete refused while a task works on what it would remove: cancelling only asks the task to stop, and a task that is
 * still running writes files and rows after the delete.
 */
export const runActive = (what: 'book' | 'source') =>
  new HttpError(409, 'run_active', `The builder is working on this ${what} right now.`, `Cancel the run, wait until it shows Cancelled, then delete the ${what}.`);
export const conflict = (message: string, action = 'Reload to see the latest version, then reapply your edit.', item?: string) =>
  new HttpError(409, 'conflict', message, action, item);
