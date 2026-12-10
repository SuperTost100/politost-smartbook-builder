// Writes the `current` arm: each manifest item's published section, read from politost-books at origin/main without
// checking anything out, plus Q/context.json (book title and prerequisite titles for the prompts) and the normalised arms.
//   npm run eval:quality:current [-- --q <dir>] [--books <repo>] [--ref origin/main]
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_BOOKS, DEFAULT_Q, contextPath, loadManifest, normalisedPath, type Contexts } from './items.ts';
import { writeNormalised } from './normalise.ts';

const HEADING = /^## p\d+ \| (.*)$/;
const key = (s: string) => s.normalize('NFC').trim().toLowerCase();

/** Titles of a chapter's sections, in order. */
export function sectionTitles(chapter: string): string[] {
  return chapter.split('\n').flatMap((line) => {
    const m = HEADING.exec(line);
    return m ? [m[1].trim()] : [];
  });
}

/** The block from the section's "## pN | Title" heading to the next "## p" heading, matched by title. */
export function extractSection(chapter: string, title: string): string | null {
  const lines = chapter.split('\n');
  const start = lines.findIndex((line) => {
    const m = HEADING.exec(line);
    return m !== null && key(m[1]) === key(title);
  });
  if (start < 0) return null;
  let end = lines.findIndex((line, i) => i > start && /^## p\d+/.test(line));
  if (end < 0) end = lines.length;
  return `${lines.slice(start, end).join('\n').trim()}\n`;
}

function main(argv: string[]) {
  const value = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const q = value('q') ?? DEFAULT_Q;
  const books = value('books') ?? DEFAULT_BOOKS;
  const ref = value('ref') ?? 'origin/main';
  const git = (...args: string[]) => execFileSync('git', ['-C', books, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const items = loadManifest(q);
  const contexts: Contexts = { booksCommit: git('rev-parse', '--short', ref).trim(), items: {} };
  const meta = new Map<string, { title: string; chapters: { number: number; title: string; file: string }[] }>();
  mkdirSync(join(q, 'arms/current'), { recursive: true });
  let failed = 0;
  for (const item of items) {
    if (!meta.has(item.book)) meta.set(item.book, JSON.parse(git('show', `${ref}:books/${item.book}/smartbook.json`)));
    const book = meta.get(item.book)!;
    const chapter = book.chapters.find((c) => c.number === item.chapter);
    if (!chapter) throw new Error(`${item.id}: chapter ${item.chapter} is not in ${item.book}.`);
    const text = git('show', `${ref}:books/${item.book}/chapters/${chapter.file}`);
    const section = extractSection(text, item.title);
    if (!section) {
      console.error(`${item.id}: no section titled "${item.title}" in ${chapter.file}.`);
      // An older extraction would otherwise still be read by the report and the other layers.
      rmSync(join(q, 'arms/current', `${item.id}.md`), { force: true });
      rmSync(normalisedPath(q, 'current', item), { force: true });
      failed++;
      continue;
    }
    writeFileSync(join(q, 'arms/current', `${item.id}.md`), section);
    const titles = sectionTitles(text);
    const earlier = titles.slice(0, titles.findIndex((t) => key(t) === key(item.title))).filter((t) => key(t) !== 'introduzione');
    contexts.items[item.id] = {
      bookTitle: book.title,
      prerequisites: [...book.chapters.filter((c) => c.number < item.chapter).map((c) => c.title), ...earlier],
    };
  }
  writeFileSync(contextPath(q), `${JSON.stringify(contexts, null, 1)}\n`);
  const n = writeNormalised(q, items);
  console.log(`current arm: ${items.length - failed} of ${items.length} sections from politost-books ${ref} (${contexts.booksCommit}); normalised files: ${n.written} written, ${n.unchanged} unchanged.`);
  if (failed) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
