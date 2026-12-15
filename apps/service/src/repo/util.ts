// Shared row helpers. Rows are loosely typed here and mapped to domain types by each repo module.
export type Rec = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const bool = (v: unknown) => v === 1 || v === true || v === 1n;
export const nullable = <T>(v: unknown): T | null => (v === null || v === undefined ? null : (v as T));
export const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/**
 * SQL condition on the resources row `r` for a source the book uses: included, and for a source that exists only because
 * a link created it, tied to a link in an included file. The Sources screen shows a page read from a link under its deck,
 * so leaving the deck out leaves its linked pages out too. Every run picks its sources with this condition, and the
 * Sources screen counts what Map topics sends with Resource.inBook, which the service works out with it as well.
 */
export const inBookSql = (r: string) =>
  `(${r}.included = 1 AND (${r}.from_link = 0 OR EXISTS (SELECT 1 FROM resource_links ib_l JOIN resources ib_f ON ib_f.id = ib_l.resource_id WHERE ib_l.child_id = ${r}.id AND ib_f.included = 1)))`;
