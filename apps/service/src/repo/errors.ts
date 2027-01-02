import { HttpError } from '../server.ts';

export const notFound = (what: string) => new HttpError(404, 'not_found', `${what} was not found. It may have been deleted.`, 'Reload the page.');
export const badInput = (message: string, action?: string, item?: string) => new HttpError(400, 'invalid', message, action, item);
/**
 * A delete refused while a task works on what it would remove: cancelling only asks the task to stop, and a task that is
 * still running writes files and rows after the delete.
 */
export const runActive = (what: 'book' | 'source') =>
  new HttpError(409, 'run_active', `The builder is working on this ${what} right now.`, `Cancel the run, wait until it shows Cancelled, then delete the ${what}.`);
/** A write over a version that is not the latest. The screens keep what the author typed and load the latest by themselves, so the advice never says to reload the page: that would lose the typed text. */
export const conflict = (message: string, action = 'Try again once the latest version has loaded.', item?: string) =>
  new HttpError(409, 'conflict', message, action, item);
/**
 * Refuses an action on a file whose text is not read. Waiting helps only a file still being read: nothing reads a file
 * whose reading failed again by itself, so the author is told to replace it.
 */
export const notReady = (status: string, what: string) => status === 'failed'
  ? new HttpError(409, 'not_ready', `This file could not be read, so ${what}.`, 'Delete it, then add the file again. A Word or PowerPoint file can go in as PDF instead.')
  : new HttpError(409, 'not_ready', `This file has not been read yet, so ${what}.`, 'Wait until its text is read, then try again.');
