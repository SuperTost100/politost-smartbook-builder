import { useMemo } from 'react';
import { diffBlocks, diffWords, type BlockRow } from '../../lib/diff';

function Words({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => diffWords(before, after), [before, after]);
  return parts.map((p, i) => (p.type === 'eq' ? <span key={i}>{p.text}</span> : p.type === 'del' ? <del key={i} className="df-del">{p.text}</del> : <ins key={i} className="df-add">{p.text}</ins>));
}

/** The source of two texts compared, for a draft in the editor: changed passages only, with runs of unchanged ones collapsed. */
export function DiffList({ before, after }: { before: string[]; after: string[] }) {
  const rows = useMemo(() => diffBlocks(before, after), [before, after]);
  const items = useMemo(() => {
    const out: ({ row: BlockRow } | { skipped: number })[] = [];
    for (const r of rows) {
      if (r.kind !== 'same') { out.push({ row: r }); continue; }
      const last = out[out.length - 1];
      if (last && 'skipped' in last) last.skipped++; else out.push({ skipped: 1 });
    }
    return out;
  }, [rows]);
  if (rows.every((r) => r.kind === 'same')) return <div className="dl-list"><div className="dl-skip">No differences</div></div>;
  return (
    <div className="dl-list">
      {items.map((it, i) => {
        if ('skipped' in it) return <div key={i} className="dl-skip">{it.skipped} unchanged {it.skipped === 1 ? 'passage' : 'passages'}</div>;
        const r = it.row;
        return (
          <div key={i} className="dl-row">
            {r.kind === 'changed' ? <Words before={r.before!} after={r.after!} /> : r.kind === 'removed' ? <del className="df-del">{r.before}</del> : <ins className="df-add">{r.after}</ins>}
          </div>
        );
      })}
    </div>
  );
}
