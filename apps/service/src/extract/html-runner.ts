import { Worker } from 'node:worker_threads';
import { ExtractError } from './errors.ts';
import { abortError } from './pdf-runner.ts';

const WORKER_URL = new URL('./html-worker.ts', import.meta.url);

/**
 * A 50 MB page converts in about 2 s; a crafted one could hold the thread for hours. A worker holds its own copy of the page,
 * and a 43 MiB page took about 1.4 GiB, so only `concurrency` conversions run at once and the rest wait for a slot. The time
 * limit starts when a conversion gets its slot. Tests lower both.
 */
export const htmlLimits = { timeoutMs: 10_000, concurrency: 2 };

/** Worker threads alive now, and the most at once since a test last reset it. */
export const htmlWorkers = { live: 0, peak: 0 };

let active = 0;
const waiting: (() => void)[] = [];

function acquire(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  if (active < htmlLimits.concurrency) {
    active++;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const take = () => { signal?.removeEventListener('abort', onAbort); resolve(); };
    const onAbort = () => { waiting.splice(waiting.indexOf(take), 1); reject(abortError()); };
    signal?.addEventListener('abort', onAbort, { once: true });
    waiting.push(take);
  });
}

/** Hands the slot to the next waiting conversion, or frees it. */
function release() {
  const next = waiting.shift();
  if (next) next();
  else active--;
}

/**
 * htmlToMarkdown in a fresh worker thread, stopped after `timeoutMs`, so a page with a tag that opens and never closes
 * cannot block the event loop. Every page from the network goes through here. Unlike the PDF worker, this one runs only
 * JavaScript, so terminating it in the middle is safe.
 */
export async function htmlToMarkdownInWorker(html: string, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<{ title: string; markdown: string }> {
  await acquire(opts.signal);
  return convert(html, opts.signal, opts.timeoutMs ?? htmlLimits.timeoutMs);
}

/** Holds the slot until the worker has exited, not only until the caller has its answer: a stopped worker still has the page in memory. */
function convert(html: string, signal: AbortSignal | undefined, timeoutMs: number): Promise<{ title: string; markdown: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      release();
      return reject(abortError());
    }
    let worker: Worker;
    try {
      worker = new Worker(WORKER_URL, { workerData: { html } });
    } catch (err) {
      release();
      return reject(err);
    }
    htmlWorkers.peak = Math.max(htmlWorkers.peak, ++htmlWorkers.live);
    worker.once('exit', () => htmlWorkers.live--);
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      void worker.terminate().then(release, release);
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
