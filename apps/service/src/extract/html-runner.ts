import { Worker } from 'node:worker_threads';
import { ExtractError } from './errors.ts';
import { abortError } from './pdf-runner.ts';

const WORKER_URL = new URL('./html-worker.ts', import.meta.url);

/** A 50 MB page converts in about 2 s; a crafted one could hold the thread for hours. Tests lower it. */
export const htmlLimits = { timeoutMs: 10_000 };

/**
 * htmlToMarkdown in a fresh worker thread, stopped after `timeoutMs`, so a page with a tag that opens and never closes
 * cannot block the event loop. Every page from the network goes through here. Unlike the PDF worker, this one runs only
 * JavaScript, so terminating it in the middle is safe.
 */
export function htmlToMarkdownInWorker(html: string, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<{ title: string; markdown: string }> {
  const { signal, timeoutMs = htmlLimits.timeoutMs } = opts;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const worker = new Worker(WORKER_URL, { workerData: { html } });
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new ExtractError(
      'The builder stopped reading that page because its markup took too long to turn into text.', 400, 'url_slow',
      'Open it in a browser, save it as PDF and upload that.'))), timeoutMs);
    const onAbort = () => finish(() => reject(abortError()));
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.once('message', (value: { title: string; markdown: string }) => finish(() => resolve(value)));
    worker.once('error', (err) => finish(() => reject(err)));
    worker.once('exit', (code) => finish(() => reject(new Error(`HTML worker exited with code ${code}`))));
  });
}
