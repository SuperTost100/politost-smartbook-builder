import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import type { EvidenceNote, Resource } from '@smartbuilder/domain';
import { ApiRequestError, api, apiUrl, errorText } from '../../lib/api';
import { qk } from '../../lib/queries';
import { plural } from '../../lib/format';
import { readable } from '../../lib/readable';
import { Fold } from '../../components/Path';
import { useToast } from '../../components/Toast';
import { ContentFlow } from '../../reader/ContentFlow';
import { webHost } from './ChangeCard';
import { useReading } from './Passage';
import { useRefresh } from './useRefresh';
import './evidence.css';

export interface Cite { n: number; note: EvidenceNote }

/** NotebookLM writes math as \\( … \\) and \\[ … \\]; the reader renderer expects $ … $ and $$ … $$. */
const texDelimiters = (text: string) => text
  .replace(/\\{1,2}\[([\s\S]+?)\\{1,2}\]/g, (_, m) => `$$${m}$$`)
  .replace(/\\{1,2}\(([\s\S]+?)\\{1,2}\)/g, (_, m) => `$${m}$`);

/**
 * The source notes a passage cites. `resources` is undefined until the source list has loaded: a note cannot tell a Markdown
 * file from a PDF before that. `gathered`: the notes of the whole section, for a passage that cites none of them.
 */
export function SourcesPanel({ name, quote, cites, resources, focusNote, gathered, onClose }: {
  name: string; quote: string; cites: Cite[]; resources: Resource[] | undefined; focusNote?: string; gathered: number; onClose: () => void;
}) {
  const open = focusNote ?? cites[0]?.note.id;
  return (
    <section className="ms-panel" aria-label={`Sources of ${name}`}>
      <div className="ms-panel__head"><h3>Sources of {name}</h3><button type="button" className="ui-btn ui-btn--sm" onClick={onClose}>Close</button></div>
      {cites.length === 0 ? (
        <p className="ui-muted">This passage cites no source.{gathered ? ` The section has ${plural(gathered, 'source note')}, and this passage uses none of them.` : ''} If it states a fact from your material, report it, or edit it.</p>
      ) : (
        <p className="ui-muted">This passage cites {plural(cites.length, 'source note')}. "Quote found in the source" means the builder found these words in your file. It does not say that they support the passage.</p>
      )}
      {/* The key opens the note of the number that was pressed, also when the panel is open already. */}
      {cites.map((c) => <Note key={`${c.note.id}:${focusNote === c.note.id}`} cite={c} quote={quote} resources={resources} open={c.note.id === open} />)}
    </section>
  );
}

function Note({ cite: { n, note }, quote, resources, open }: { cite: Cite; quote: string; resources: Resource[] | undefined; open: boolean }) {
  const { pid, nodeId } = useReading();
  const toast = useToast();
  const refresh = useRefresh(pid);
  const resource = resources?.find((r) => r.id === note.resourceId);
  const located = note.page !== null && !!note.resourceId;
  const pages = useQuery({ queryKey: qk.pages(note.resourceId ?? ''), queryFn: () => api('GET /api/resources/:rid/pages', { params: { rid: note.resourceId! } }), enabled: located, staleTime: 60_000 });
  const page = located ? pages.data?.find((p) => p.idx === note.page)?.label ?? String((note.page ?? 0) + 1) : null;
  // Markdown files and saved web links are text only: there is no page to draw, so nothing is requested and no retry is offered.
  const textOnly = resource?.kind === 'md' || resource?.kind === 'url';
  const where = note.url ? note.title || webHost(note.url) : located ? `${resource?.filename ?? 'source'}, page ${page}` : 'No page found for this quote';
  const [sent, setSent] = useState(false);

  const wrong = useMutation({
    mutationFn: () => api('POST /api/projects/:id/issues', { params: { id: pid }, body: { nodeId, quote, severity: 'major', message: `The source cited here does not say this: note ${n}, ${where}. It quotes "${note.quote.length > 300 ? `${note.quote.slice(0, 300)}…` : note.quote}"` } }),
    onSuccess: (issue) => { setSent(true); toast('Added to Review as a finding', { action: { label: 'See it in Review', to: `/books/${pid}/review?finding=${issue.id}` } }); refresh(); },
    onError: (e) => toast(e instanceof ApiRequestError && e.code === 'quote_ambiguous' ? 'This sentence is in the section twice, so the finding cannot point at one of them. Change one of the two first.' : errorText(e), { tone: 'danger' }),
  });

  return (
    <Fold
      level={4}
      defaultOpen={open}
      title={<><span className="ms-source-n">{n}</span> {where}</>}
      badge={<span className={`ui-badge ${note.verified ? 'ui-badge--success' : 'ui-badge--warning'}`}>{note.verified ? 'Quote found in the source' : 'Quote not found in the source'}</span>}
    >
      {note.claim && <div className="ev-claim"><ContentFlow content={texDelimiters(note.claim)} /></div>}
      <blockquote className="ev-quote">{readable(note.quote)}</blockquote>
      {located && resources && !textOnly && <PageImage note={note} label={`Page ${page} of ${resource?.filename ?? 'the source'}, with the quoted lines marked`} />}
      {located && textOnly && <p className="ui-muted">This kind of source has no page picture.</p>}
      <div className="ui-row">
        {note.url ? <a className="ui-btn ui-btn--sm" href={note.url} target="_blank" rel="noopener noreferrer">Open the page</a>
          : located && !textOnly && <Link className="ui-btn ui-btn--sm" to={`/books/${pid}/sources/${note.resourceId}/pages/${note.page! + 1}`}>Open the page</Link>}
        {sent ? <span className="ui-badge" role="status">Sent to Review</span> : <button type="button" className="ui-btn ui-btn--sm" onClick={() => wrong.mutate()} disabled={wrong.isPending}>This source doesn't say this</button>}
      </div>
    </Fold>
  );
}

function PageImage({ note, label }: { note: EvidenceNote; label: string }) {
  const [state, setState] = useState<'loading' | 'in' | 'failed'>('loading');
  const [tries, setTries] = useState(0);
  if (state === 'failed') {
    return (
      <div className="ev-page__fail">
        <span>The page image did not load.</span>
        <button type="button" className="ui-btn ui-btn--sm" onClick={() => { setState('loading'); setTries((t) => t + 1); }}>Try again</button>
      </div>
    );
  }
  return (
    <figure className="ev-page">
      {state === 'loading' && <div className="ev-page__wait ui-skeleton" aria-hidden="true" />}
      <img
        className={`ev-img${state === 'in' ? ' is-in' : ''}`}
        src={apiUrl('GET /api/resources/:rid/pages/:idx/image', { params: { rid: note.resourceId!, idx: note.page! }, query: { scale: 1.5, highlight: note.quote.slice(0, 700), t: tries || undefined } })}
        alt={label} onLoad={() => setState('in')} onError={() => setState('failed')}
      />
    </figure>
  );
}
