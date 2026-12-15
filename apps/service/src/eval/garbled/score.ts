// Scoring of one labelled document for the garbled-text measurement (run.ts).

export interface Tally { caught: number; missed: number; flagged: number; passed: number }

/**
 * Adds the labelled pages of one document to an arm's tally and returns the pages it got wrong. A labelled page the
 * database does not have (the extraction failed, or stored fewer pages) is not scored, so it counts neither as a miss
 * nor as a pass; it is returned as absent for the report to list apart.
 */
export function tallyDocument(
  t: Tally, labels: { garbled: number[]; clean: number[] }, present: (page: number) => boolean, garbled: (page: number) => boolean,
): { missed: number[]; flagged: number[]; absent: number[] } {
  const out = { missed: [] as number[], flagged: [] as number[], absent: [] as number[] };
  for (const n of labels.garbled) {
    if (!present(n)) out.absent.push(n);
    else if (garbled(n)) t.caught++;
    else { t.missed++; out.missed.push(n); }
  }
  for (const n of labels.clean) {
    if (!present(n)) out.absent.push(n);
    else if (garbled(n)) { t.flagged++; out.flagged.push(n); }
    else t.passed++;
  }
  return out;
}
