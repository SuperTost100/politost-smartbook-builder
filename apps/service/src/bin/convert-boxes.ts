// Box conversion of a book written before boxes existed:
//   npm run convert-boxes -- --project <id> [--chapter <n>] [--write] [--data-dir <dir>]
// Every bold-label statement of the book's sections ("**Definizione** (palla). …", "**Teorema 8.1** …", "*Dimostrazione.*",
// "**Esempio svolto.**", "**Errore tipico 9.1**: …", "**Osservazione chiave.**") becomes a box. A box written before this
// version that a figure cut short or that ends mid-sentence is decided again and can only grow. Code finds the labels and writes the
// boxes; where a statement ends is decided by code when it can, else by two Sonnet calls that see the numbered blocks and
// answer with a block number, and by gpt-6.1-sol when they disagree (the box is then "uncertain"). Without --write it prints
// what it would do and writes nothing but its cache of decisions and the usage log. --write saves each converted section as
// a new revision (shown in History), and an uncertain box opens an issue on its section.
// The decisions are cached in <data dir>/convert-boxes/<project>.json by section revision and block text, so --write after
// a dry run pays nothing again for the sections that did not change since, and writes for them what the dry run showed. A
// section whose guard fails is left as it is.
// Safe while the service runs, as check-graphs: the model calls take minutes, so no lock is held while they run; each
// section is written in one short transaction and only if it and the other texts of its chapter are still the revisions
// this run planned from, so an edit made meanwhile is never overwritten (the section is listed as changed, and a new run
// converts it). A model that reaches its usage limit
// stops the run; the decisions made so far stay in the cache.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, paths } from '../config.ts';
import { createContext } from '../context.ts';
import { fileCache, planConversion, writeConversion, type SectionPlan, type WriteResult } from '../pipeline/boxConvert.ts';
import { getProject } from '../repo/index.ts';

const KINDS = ['definition', 'theorem', 'proposition', 'corollary', 'lemma', 'proof', 'example', 'mistake', 'remark'];

/**
 * The report of a plan: per chapter, the new statements by kind and how their ends were decided, the boxes decided again and
 * what happens to them, the labels left as they are with the reason, and the sections the guard refused.
 */
export function formatPlan(plans: SectionPlan[], titles: Map<number, string>): string {
  const out: string[] = [];
  const total = { found: 0, code: 0, agreement: 0, uncertain: 0, redecided: 0, extended: 0, skipped: 0, refused: 0, sections: 0 };
  for (const chapter of [...new Set(plans.map((p) => p.chapter))].sort((a, b) => a - b)) {
    const ps = plans.filter((p) => p.chapter === chapter);
    const fresh = ps.flatMap((p) => p.statements.filter((x) => !p.repairs.has(x.statement.line)));
    const repaired = ps.flatMap((p) => p.statements.filter((x) => p.repairs.has(x.statement.line)).map((x) => ({ x, r: p.repairs.get(x.statement.line)!, p })));
    const by = (k: string) => fresh.filter((x) => (x.statement.to.kind ?? x.statement.to.box) === k).length;
    const how = (h: string) => fresh.filter((x) => x.decision.how === h).length;
    const uncertain = fresh.filter((x) => x.decision.uncertain).length;
    const extended = repaired.filter(({ x, r }) => x.decision.end > r.oldEnd);
    const skipped = ps.flatMap((p) => p.skipped.map((s) => ({ ...s, title: p.title })));
    const refused = ps.filter((p) => p.refused.length);
    out.push(`Chapter ${chapter}: ${titles.get(chapter) ?? ''}`);
    out.push(`  ${fresh.length} statements to convert${fresh.length ? `: ${KINDS.filter(by).map((k) => `${k} ${by(k)}`).join(', ')}` : ''}`);
    if (fresh.length) out.push(`  ends decided by code ${how('code')}, by two agreeing answers ${how('agreement')}, uncertain ${uncertain}`);
    if (repaired.length) {
      const reason = (r: string) => repaired.filter((y) => y.r.reason === r).length;
      out.push(`  ${repaired.length} boxes decided again (${reason('figure')} cut by a figure, ${reason('sentence')} ending mid-sentence): ${extended.length} grow, ${repaired.length - extended.length} stay as they are, ${extended.filter(({ x }) => x.decision.uncertain).length} uncertain`);
      for (const { x, r, p } of extended) out.push(`    ${p.title}, line ${x.statement.line + 1}: grows by ${x.decision.end - r.oldEnd} blocks${x.decision.uncertain ? ', uncertain' : ''}`);
    }
    for (const p of ps) for (const x of p.statements.filter((y) => y.decision.uncertain)) {
      const at = x.decision.end - x.statement.block + 1;
      out.push(x.decision.next && x.decision.next !== 'new'
        ? `  uncertain: ${p.title}, line ${x.statement.line + 1}: worked example ends at block ${at}, the check reads block ${at + 1} as a ${x.decision.next}`
        : `  uncertain: ${p.title}, line ${x.statement.line + 1}: answers end at blocks ${x.decision.answers!.map((a) => a - x.statement.block + 1).join(' and ')}, box ends at ${at}`);
    }
    if (skipped.length) {
      out.push(`  ${skipped.length} labels left as they are:`);
      const reasons = [...new Set(skipped.map((s) => s.reason))];
      for (const r of reasons) {
        const of = skipped.filter((s) => s.reason === r);
        out.push(`    ${r} (${of.length}):`);
        for (const s of of) out.push(`      ${s.title}, line ${s.line + 1}: ${s.text}`);
      }
    }
    for (const p of refused) out.push(`  not converted, the guard refused it: ${p.title}`, ...p.refused.map((r) => `    ${r}`));
    out.push('');
    total.found += fresh.length; total.code += how('code'); total.agreement += how('agreement'); total.uncertain += uncertain + extended.filter(({ x }) => x.decision.uncertain).length;
    total.redecided += repaired.length; total.extended += extended.length;
    total.skipped += skipped.length; total.refused += refused.length; total.sections += ps.filter((p) => p.converted).length;
  }
  out.push(`Book: ${total.found} statements to convert and ${total.redecided} boxes decided again (${total.extended} grow), in ${total.sections} sections to write; new ends by code ${total.code}, by agreement ${total.agreement}; uncertain ${total.uncertain}; ${total.skipped} labels left as they are; ${total.refused} sections refused by the guard.`);
  return out.join('\n');
}

export function formatWrite(r: WriteResult): string {
  const lines = [`Wrote ${r.written.length} sections and opened ${r.issues} issues for uncertain boxes.`];
  if (r.stale.length) lines.push(`${r.stale.length} sections changed after they were read and were left as they are. Run the command again to convert them.`);
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const value = (name: string) => { const i = args.indexOf(`--${name}`); const v = i >= 0 ? args[i + 1] : undefined; return v && !v.startsWith('--') ? v : undefined; };
  const projectId = value('project');
  // --chapter without a positive whole number is refused: read as absent, it would convert the whole book.
  const chapter = args.includes('--chapter') ? Number(value('chapter')) : undefined;
  if (!projectId || (chapter !== undefined && !(Number.isInteger(chapter) && chapter > 0))) {
    console.log('Usage: npm run convert-boxes -- --project <id> [--chapter <n>] [--write] [--data-dir dir]');
    process.exit(1);
  }
  const config = parseArgs(args);
  if (!existsSync(paths.db(config))) {
    console.error(`No database in ${config.dataDir}.`);
    process.exit(1);
  }
  const ctx = createContext(config);
  const write = args.includes('--write');
  try {
    getProject(ctx, projectId);
    const cache = fileCache(join(config.dataDir, 'convert-boxes', `${projectId}.json`));
    const plans = await planConversion(ctx, projectId, { chapter, cache, onProgress: (m) => console.error(m) });
    const titles = new Map(plans.map((p) => [p.chapter, ''] as [number, string]));
    const outline = ctx.db.get<{ outline: string }>('SELECT o.outline FROM projects p JOIN outline_revisions o ON o.id = p.outline_rev_id WHERE p.id = ?', projectId);
    if (outline) JSON.parse(outline.outline).chapters.forEach((c: { title: string }, i: number) => titles.set(i + 1, c.title));
    console.log(formatPlan(plans, titles));
    if (write) console.log(`\n${formatWrite(writeConversion(ctx, projectId, plans))}`);
    else console.log('\nDry run: nothing written. --write saves these conversions.');
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  } finally {
    ctx.db.close();
  }
}
