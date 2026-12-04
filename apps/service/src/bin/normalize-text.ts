// Mechanical text repair: npm run normalize-text -- --project <id> [--dry-run] [--include-hand-edits] [--data-dir <dir>]
// Runs the formatter (`formatModelText`) on the model-written text of a project, without a model: tool-call markup goes, function
// names KaTeX lacks are rewritten, every heading of a section becomes ###, and display math gets its layout (no blank line
// inside $$, display math separated from inline math).
// A section whose current text the author wrote or edited by hand, and a question the author edited, are left alone and counted,
// unless --include-hand-edits is given. --dry-run changes nothing and lists what a real run would change.
// A section taken out of the outline keeps its text for Put back but is not in the book, and the author cannot save it, so it
// is left alone too (by every pass, --chemistry included).
// --chemistry is for chemistry books only: a chemical formula written with plain digits ("MgCl2", "Zn2+") becomes inline maths
// in the sections' prose ($\mathrm{MgCl_2}$) and Unicode in the alt and caption of their figures (MgCl₂, Zn²⁺). Each change
// is printed, before and after. A figure whose caption or alt changes gets a copy with the new text, as an author's edit does,
// so an earlier revision keeps its own. Questions are not changed by it.
// Safe while the service runs: the database is in WAL mode and each section is one short transaction.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chemistryPlain, chemistryText, figureFiles, formatModelText } from '@smartbuilder/content';
import type { Asset } from '@smartbuilder/domain';
import { parseArgs, paths } from '../config.ts';
import { createContext, type AppContext } from '../context.ts';
import { findSection, loadOutline, outlineNodeIds } from '../pipeline/util.ts';
import { copyAsset, swapSrc } from '../figures/author.ts';
import { currentHead, currentHeads, getProject, getQuestion, listAssets, listQuestions, repairHead, repairQuestionText } from '../repo/index.ts';
import { relint } from '../routes/views.ts';

export interface NormalizeResult {
  /** Sections (and chapter introductions) changed, or that a dry run would change. */
  sections: number;
  questions: number;
  /** Sections and questions with hand edits that were left alone, whether or not they would have changed. */
  handEdited: number;
  /** What changed, one line each: the title of a section, "Introduction of <chapter>", or "Question <number>". */
  changed: string[];
  /** With `chemistry` only: each formula changed, before and after, as "<section>, line 4: MgCl2 -> $\mathrm{MgCl_2}$". */
  formulas?: string[];
}

/** The caption and alt of a figure with their formulas in Unicode, and the changes, or null when nothing changes. */
function figureFormulas(asset: Asset): { caption: string; alt: string; changes: string[] } | null {
  const caption = chemistryPlain(asset.caption);
  const alt = chemistryPlain(asset.alt);
  const changes = [...caption.changes.map((c) => `caption: ${c.before} -> ${c.after}`), ...alt.changes.map((c) => `alt: ${c.before} -> ${c.after}`)];
  return changes.length ? { caption: caption.text, alt: alt.text, changes } : null;
}

/** Rewrites the sections (and chapter introductions) and the questions of a project that the formatter changes. */
export function normalizeText(ctx: AppContext, projectId: string, opts: { dryRun?: boolean; handEdits?: boolean; chemistry?: boolean } = {}): NormalizeResult {
  getProject(ctx, projectId);
  const outline = loadOutline(ctx, projectId, true)?.outline;
  const nameOf = (nodeId: string) => {
    const found = outline && findSection(outline, nodeId);
    if (found) return `${found.chapter.title}: ${found.section.title}`;
    const chapter = outline?.chapters.find((c) => c.id === nodeId);
    return chapter ? `Introduction of ${chapter.title}` : nodeId;
  };
  const out: NormalizeResult = { sections: 0, questions: 0, handEdited: 0, changed: [], ...(opts.chemistry ? { formulas: [] } : {}) };
  // Without an outline every text counts, as for the book's formula keys.
  const inBook = outlineNodeIds(ctx, projectId);
  // The running service can save a hand edit at any time, so each text is checked and written in one transaction.
  for (const nodeId of currentHeads(ctx, projectId).keys()) {
    if (inBook && !inBook.has(nodeId)) continue;
    const formulas: string[] = [];
    const result = ctx.db.tx(() => {
      const head = currentHead(ctx, projectId, nodeId);
      if (!head) return 'none';
      if (head.origin === 'human' && !opts.handEdits) return 'hand';
      let text = formatModelText(head.markdown);
      if (opts.chemistry) {
        const chem = chemistryText(text);
        text = chem.text;
        for (const c of chem.changes) formulas.push(`line ${c.line}: ${c.before} -> ${c.after}`);
        // The asset record's caption and alt win over the block's attributes in the export, so they change too, on a copy.
        const assets = new Map(listAssets(ctx, projectId).map((a) => [a.filename, a]));
        for (const filename of figureFiles(text)) {
          const asset = assets.get(filename);
          const fixed = asset && figureFormulas(asset);
          if (!asset || !fixed) continue;
          for (const c of fixed.changes) formulas.push(`figure ${filename}, ${c}`);
          if (opts.dryRun) continue;
          const copy = copyAsset(ctx, asset, { keepDate: true });
          ctx.db.update('assets', copy.id, { caption: fixed.caption, alt: fixed.alt });
          text = swapSrc(text, filename, copy.filename);
        }
      }
      // A figure whose record changes is pointed at its copy, so a dry run counts the section as changed too.
      if (opts.dryRun ? text === head.markdown && !formulas.some((f) => f.startsWith('figure ')) : !repairHead(ctx, projectId, nodeId, () => text)) return 'none';
      return 'changed';
    });
    if (result === 'hand') { out.handEdited++; continue; }
    if (result === 'none') continue;
    if (!opts.dryRun) relint(ctx, projectId, nodeId);
    out.sections++;
    out.changed.push(nameOf(nodeId));
    out.formulas?.push(...formulas.map((f) => `${nameOf(nodeId)}, ${f}`));
  }
  const format = (text: string) => formatModelText(text, { kind: 'question' });
  for (const q of listQuestions(ctx, projectId)) {
    const result = ctx.db.tx(() => {
      const edited = ctx.db.get<{ edited_at: string | null }>('SELECT edited_at FROM questions WHERE id = ?', q.id)?.edited_at != null;
      if (edited && !opts.handEdits) return 'hand';
      const cur = getQuestion(ctx, q.id);
      return (opts.dryRun ? [cur.statement, cur.hint, cur.solution].some((t) => format(t) !== t) : repairQuestionText(ctx, q.id, format)) ? 'changed' : 'none';
    });
    if (result === 'hand') { out.handEdited++; continue; }
    if (result === 'none') continue;
    out.questions++;
    out.changed.push(`Question ${q.number ?? q.id.slice(0, 8)}`);
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const projectId = args[args.indexOf('--project') + 1];
  if (!args.includes('--project') || !projectId || projectId.startsWith('--')) {
    console.log('Usage: npm run normalize-text -- --project <id> [--dry-run] [--include-hand-edits] [--chemistry] [--data-dir dir]');
    process.exit(1);
  }
  const config = parseArgs(args);
  if (!existsSync(paths.db(config))) {
    console.error(`No database in ${config.dataDir}.`);
    process.exit(1);
  }
  const ctx = createContext(config);
  try {
    const dryRun = args.includes('--dry-run');
    const r = normalizeText(ctx, projectId, { dryRun, handEdits: args.includes('--include-hand-edits'), chemistry: args.includes('--chemistry') });
    for (const line of r.changed) console.log(`${dryRun ? 'Would change' : 'Changed'}: ${line}`);
    for (const line of r.formulas ?? []) console.log(`Formula: ${line}`);
    if (r.formulas) console.log(`${dryRun ? 'Would change' : 'Changed'} ${r.formulas.length} formulas.`);
    console.log(`${dryRun ? 'Would change' : 'Changed'} ${r.sections} sections and ${r.questions} questions.`);
    if (r.handEdited) console.log(`Left ${r.handEdited} hand-edited sections and questions alone. --include-hand-edits includes them.`);
  } finally {
    ctx.db.close();
  }
}
