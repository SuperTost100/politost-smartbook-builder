// Runs inside a worker_thread: htmlToMarkdown has regexes that slow down on crafted markup, and a thread can be stopped.
import { parentPort, workerData } from 'node:worker_threads';
import { htmlToMarkdown } from './html.ts';

parentPort!.postMessage(htmlToMarkdown((workerData as { html: string }).html));
