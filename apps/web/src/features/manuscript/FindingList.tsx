import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { isGraphNote, type IssueSeverity, type ReviewIssue } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { plural } from '../../lib/format';
import { readable } from '../../lib/readable';
import { InQueue, AiWorking } from '../../components/Path';
import { MathText } from '../../components/MathText';
import { useToast } from '../../components/Toast';
import { useReading } from './Passage';
import { useRefresh } from './useRefresh';

const SEVERITY: Record<IssueSeverity, [label: string, tone: string]> = {
  blocker: ['Must fix', 'ui-badge--danger'], major: ['Major', 'ui-badge--warning'], minor: ['Minor', ''],
};
const RANK: Record<IssueSeverity, number> = { blocker: 0, major: 1, minor: 2 };

/** The open findings of a passage, or of the section as a whole, with the three answers. `quoteNotes`: a line for each finding whose quote changed or left the text. */
export function FindingList({ findings, quoteNotes, whole = false }: { findings: ReviewIssue[]; quoteNotes: Map<string, string>; whole?: boolean }) {
  const { pid, numbers } = useReading();
  const toast = useToast();
  const refresh = useRefresh(pid);
  const onError = (e: unknown) => toast(errorText(e), { tone: 'danger' });
  const fix = useMutation({
    mutationFn: (id: string) => api('POST /api/projects/:id/issues/fix', { params: { id: pid }, body: { issueIds: [id] } }),
    onSuccess: (run) => { toast('The AI is fixing it. The passage then shows what changed.', { action: { label: 'See the job', to: `/books/${pid}/run/${run.id}` } }); refresh(); },
    onError,
  });
  const answer = useMutation({
    mutationFn: (v: { id: string; status: 'accepted' | 'dismissed' }) => api('PATCH /api/issues/:iid', { params: { iid: v.id }, body: { status: v.status } }),
    onSuccess: (_, v) => { toast(v.status === 'accepted' ? 'Finding accepted as it is' : 'Finding dismissed'); refresh(); },
    onError,
  });
  const busy = fix.isPending || answer.isPending;
  return (
    <section className="ms-findings" aria-label={whole ? 'Findings about the whole section' : 'Findings of this passage'} onClick={(e) => e.stopPropagation()}>
      <p className="ms-findings__n">{plural(findings.length, 'finding')}{whole ? ' about the section as a whole' : ''}</p>
      <ul>
        {[...findings].sort((a, b) => RANK[a.severity] - RANK[b.severity]).map((i) => (
          <li key={i.id}>
            <p className="ms-finding__msg"><span className={`ui-badge ${SEVERITY[i.severity][1]}`}>{SEVERITY[i.severity][0]}</span> {/* A message of the checks quotes the source ($$, :::), so it is not maths. */}{i.source === 'lint' ? i.message : <MathText text={readable(i.message, numbers)} />}</p>
            {i.quote && <blockquote className="ev-quote ev-quote--small"><MathText text={readable(i.quote, numbers)} /></blockquote>}
            {quoteNotes.has(i.id) && <p className="ms-finding__gone">{quoteNotes.get(i.id)}</p>}
            {i.suggestion && <p className="ui-muted"><strong>Suggestion:</strong> <MathText text={readable(i.suggestion, numbers)} /></p>}
            <div className="ui-row">
              {i.fixing ? <AiWorking /> : (
                <>
                  {/* A graph note is about a drawing beside the text, which its own page draws again. */}
                  {isGraphNote(i.category)
                    ? <Link to={`/books/${pid}/extras?tab=graphs`} className="ui-btn ui-btn--sm">Open the graph</Link>
                    : i.status === 'proposed' ? <span className="ui-badge ui-badge--warning">A rewrite waits for you</span>
                      : <button type="button" className="ui-btn ui-btn--accent ui-btn--sm" onClick={() => fix.mutate(i.id)} disabled={busy}>Fix</button>}
                  <button type="button" className="ui-btn ui-btn--sm" onClick={() => answer.mutate({ id: i.id, status: 'accepted' })} disabled={busy}>Accept as it is</button>
                  <button type="button" className="ui-btn ui-btn--sm" onClick={() => answer.mutate({ id: i.id, status: 'dismissed' })} disabled={busy}>Dismiss</button>
                </>
              )}
              <Link className="ms-finding__link" to={`/books/${pid}/review?finding=${i.id}`}>See it in Review</Link>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A passage that an unfinished job holds. */
export interface Lock { state: 'now' | 'queued'; runId: string | null; title: string | null }

export function LockNote({ pid, lock }: { pid: string; lock: Lock }) {
  return (
    <div className="ms-lock" role="note">
      <p className="ui-row">
        {lock.state === 'now' ? <AiWorking /> : <InQueue />}
        {lock.title && <strong>{lock.title}</strong>}
        {lock.runId && <Link to={`/books/${pid}/run/${lock.runId}`}>See the job</Link>}
      </p>
      <p className="ui-muted">This passage is locked until the AI is done with it. The rest of the section can still be edited.</p>
    </div>
  );
}
