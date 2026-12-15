// Measures the garbled-text check against the pages labelled in labels.json.
//
//   npm run eval:garbled -- --db <path to smartbuilder.sqlite> [--baseline <module>]
//
// The database is opened read-only. "Before" is the quality stored in the database,
// which is what the app shows today; --baseline adds a column for any module that
// exports classifyPage (for example an older copy of extract/quality.ts). "After" is
// classifyPages from extract/quality.ts run over every page of each document, because
// the new check decides per document. The stored text has had repairAccents applied,
// which the extractor does after classifying, so a few pages can differ slightly.
// Pages read from Markdown or a web page are never classified (the app stores them as
// good), so every arm gives those the stored verdict.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { classifyPages } from '../../extract/quality.ts';
import { tallyDocument, type Tally } from './score.ts';

interface LabelledDoc { sha: string; kind: string; garbled: number[]; clean: number[] }
type Verdict = (page: number) => boolean;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dbPath = arg('--db');
if (!dbPath) {
  console.error('Usage: npm run eval:garbled -- --db <smartbuilder.sqlite> [--baseline <module exporting classifyPage>]');
  process.exit(2);
}
const baselinePath = arg('--baseline');
const baseline = baselinePath
  ? ((await import(pathToFileURL(resolve(baselinePath)).href)) as { classifyPage(t: string): { quality: string } }).classifyPage
  : undefined;

const labels = JSON.parse(readFileSync(new URL('./labels.json', import.meta.url), 'utf8')) as { documents: LabelledDoc[] };
const db = new DatabaseSync(dbPath, { readOnly: true });

const arms = ['stored', ...(baseline ? ['baseline'] : []), 'after'] as const;
const totals: Record<string, Tally> = Object.fromEntries(arms.map((a) => [a, { caught: 0, missed: 0, flagged: 0, passed: 0 }]));
const misses: string[] = [];
const absent: string[] = [];
let missingDocs = 0;

for (const doc of labels.documents) {
  const res = db.prepare('SELECT id, kind FROM resources WHERE sha256 LIKE ? LIMIT 1').get(`${doc.sha}%`) as { id: string; kind: string } | undefined;
  if (!res) { missingDocs++; console.warn(`not in this database: ${doc.sha} (${doc.kind})`); continue; }
  const pages = db.prepare('SELECT idx, text, quality FROM pages WHERE resource_id = ? ORDER BY idx').all(res.id) as { idx: number; text: string; quality: string }[];
  const classified = ['pdf', 'docx', 'pptx'].includes(res.kind);
  const after = classified ? classifyPages(pages.map((p) => p.text)) : pages.map((p) => ({ quality: p.quality }));
  const byPage = new Map(pages.map((p, i) => [p.idx + 1, { stored: p.quality, text: p.text, after: after[i].quality }]));
  const verdicts: Record<string, Verdict> = {
    stored: (n) => byPage.get(n)?.stored === 'garbled',
    after: (n) => byPage.get(n)?.after === 'garbled',
  };
  if (baseline) verdicts.baseline = classified ? (n) => baseline(byPage.get(n)?.text ?? '').quality === 'garbled' : verdicts.stored;

  for (const arm of arms) {
    const wrong = tallyDocument(totals[arm], doc, (n) => byPage.has(n), verdicts[arm]);
    if (arm !== 'after') continue;
    for (const n of wrong.missed) misses.push(`missed  ${doc.sha} p${n} (${doc.kind})`);
    for (const n of wrong.flagged) misses.push(`flagged ${doc.sha} p${n} (${doc.kind})`);
    for (const n of wrong.absent) absent.push(`${doc.sha} p${n} (${doc.kind})`);
  }
}

const garbledCount = labels.documents.reduce((s, d) => s + d.garbled.length, 0);
const cleanCount = labels.documents.reduce((s, d) => s + d.clean.length, 0);
console.log(`Labelled set: ${garbledCount} garbled pages, ${cleanCount} clean pages, ${labels.documents.length} documents${missingDocs ? ` (${missingDocs} not found)` : ''}.\n`);
console.log('arm        recall              false positives');
for (const arm of arms) {
  const t = totals[arm];
  const recall = t.caught + t.missed ? (100 * t.caught) / (t.caught + t.missed) : 0;
  console.log(`${arm.padEnd(10)} ${`${t.caught}/${t.caught + t.missed} (${recall.toFixed(1)}%)`.padEnd(19)} ${t.flagged}/${t.flagged + t.passed}`);
}
if (absent.length) console.log(`\nLabelled pages this database does not have, left out of the scores:\n${absent.join('\n')}`);
if (misses.length) console.log(`\nErrors of the current check:\n${misses.join('\n')}`);
