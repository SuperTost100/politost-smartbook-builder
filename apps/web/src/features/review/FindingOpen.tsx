// One finding in full: where it is, the quote as in the book, what is wrong, what Fix does, and the answers.
import { Link } from 'react-router-dom';
import { textWithMathToPlain } from '@politost/content-core';
import { SEVERITY_LABEL, type Asset, type FindingDetail, type FindingsOverview, type IssueSeverity } from '@smartbuilder/domain';
import { apiUrl, errorText } from '../../lib/api';
import { useAssets, useEnrichments, useFinding } from '../../lib/queries';
import { figureOfIssue, graphHref } from '../../lib/figureIssue';
import { QUOTE_NOTE } from '../../lib/blocks';
import { MathText } from '../../components/MathText';
import { TextWithMath } from '../../reader/TextWithMath';
import { pieceName, sentence, textLink, whenText } from '../run/jobText';
import type { Answer } from './answer';
import { STATE_WORD } from './findingText';
import { Passage } from './Passage';

const TONE: Record<IssueSeverity, string> = { blocker: ' ui-badge--danger', major: ' ui-badge--warning', minor: '' };
export const SeverityBadge = ({ severity }: { severity: IssueSeverity }) => <span className={`ui-badge${TONE[severity]}`}>{SEVERITY_LABEL[severity]}</span>;

interface Props {
  pid: string;
  id: string;
  fixJob: FindingsOverview['fixJob'];
  numbers: Record<string, string> | undefined;
  busy: boolean;
  onAnswer: (a: Answer) => void;
}

export function FindingOpen({ id, ...p }: Props) {
  const q = useFinding(id);
  if (q.data) return <Detail f={q.data} {...p} />;
  if (q.error) {
    return (
      <div className="rv-open">
        <p className="rv-error" role="alert">{errorText(q.error)}</p>
        <button type="button" className="ui-btn ui-btn--sm rv-start" onClick={() => void q.refetch()}>Try again</button>
      </div>
    );
  }
  return <div className="rv-open" aria-busy="true" aria-label="Loading the finding"><div className="ui-skeleton" style={{ height: 20, width: '45%' }} /><div className="ui-skeleton" style={{ height: 72 }} /><div className="ui-skeleton" style={{ height: 40 }} /></div>;
}

function Detail({ pid, f, fixJob, numbers, busy, onAnswer }: Omit<Props, 'id'> & { f: FindingDetail }) {
  const { name, where } = pieceName({ place: f.place, title: '' });
  const link = textLink(pid, { place: f.place, findings: [f] });
  const say = (answer: Answer['answer']) => onAnswer({ answer, ids: [f.id] });
  const waits = f.status === 'open' && !f.fixing;
  const stopping = fixJob?.status === 'cancelling';
  const drawn = f.kind === 'figure' || f.kind === 'plot';
  const graphs = useEnrichments(pid, f.kind === 'graph-note').data ?? [];
  const graph = graphHref(pid, f.issue, graphs);
  return (
    <div className="rv-open">
      <div className="rv-open__head">
        <strong className="ui-wrap"><MathText text={name} />{where && <span className="rv-where"> <MathText text={where} /></span>}</strong>
        <SeverityBadge severity={f.severity} />
        <span className="ui-muted">Found by {f.foundBy} {whenText(f.createdAt)}</span>
        {link && <Link className="rv-link" to={link}>Open in the text</Link>}
        {f.kind === 'graph-note' && <Link className="rv-link" to={graph}>{graph.includes('&graph=') ? 'Open the graph in Extras' : 'Open the graphs in Extras'}</Link>}
      </div>
      <div className="rv-body">
        <div className="rv-body__text">
          {f.quote && <blockquote className="rv-quote"><Passage source={f.quote} numbers={numbers} /></blockquote>}
          {f.quoteState && <p className="rv-gone">{QUOTE_NOTE[f.quoteState]}</p>}
          {/* The text rules name delimiters such as "$$", so their message is shown as written. The other messages may hold formulas. */}
          <p className="rv-say"><strong>What is wrong.</strong> {f.issue.source === 'lint' ? f.message : <MathText text={f.message} />}</p>
          {f.issue.suggestion && <p className="rv-say"><strong>Suggested.</strong> <MathText text={f.issue.suggestion} /></p>}
          {f.outcome && <p className="rv-say"><strong>What happened.</strong> <MathText text={sentence(f.outcome)} /></p>}
          {waits && <p className="rv-say"><strong>{f.fix ? 'What Fix does.' : 'What you can do.'}</strong> {f.fix ?? f.hand}</p>}
          {waits && f.fix && f.hand && <p className="rv-say">{f.hand}</p>}
        </div>
        {drawn && <Drawing pid={pid} f={f} link={link} />}
      </div>
      {f.fixing ? (
        <p className="ui-muted rv-say">The fix job has this finding, so it takes no other answer now. {f.runId && <Link to={`/books/${pid}/run/${f.runId}`}>See the job</Link>}</p>
      ) : (
        <div className="ui-row rv-answers">
          {waits && f.fix && <button type="button" className="ui-btn ui-btn--accent" disabled={busy || stopping} onClick={() => say('fix')}>{fixJob ? 'Add to the fix job' : 'Fix'}</button>}
          {(waits || f.status === 'proposed') && <button type="button" className="ui-btn" disabled={busy} onClick={() => say('accepted')}>Accept as it is</button>}
          {(waits || f.status === 'proposed') && <button type="button" className="ui-btn" disabled={busy} onClick={() => say('dismissed')}>Dismiss</button>}
          {(waits || f.status === 'proposed') && <button type="button" className="ui-btn ui-btn--link rv-hand" disabled={busy} onClick={() => say('fixed')}>I fixed it by hand</button>}
          {!waits && f.status !== 'proposed' && <><span className="ui-muted">{STATE_WORD[f.status]}.</span><button type="button" className="ui-btn" disabled={busy} onClick={() => say('open')}>Open it again</button></>}
          {f.status === 'proposed' && link && <span className="ui-muted">The new text waits for Apply or Discard in the section.</span>}
          {waits && f.fix && stopping && <span className="ui-muted">The fix job is stopping. Fix works again when it has ended.</span>}
        </div>
      )}
    </div>
  );
}

/** The drawing a finding is about, on the book's figure plate. Asked for only when a finding about a drawing is open. */
function Drawing({ pid, f, link }: { pid: string; f: FindingDetail; link: string | null }) {
  const figure: Asset | null = figureOfIssue(f.issue, useAssets(pid).data ?? []);
  if (!figure) return null;
  const name = figure.caption.trim() || figure.alt.trim() || figure.filename;
  const picture = (
    <>
      <span className="sb-figure-frame rv-fig"><img src={apiUrl('GET /api/assets/:assetId/file', { params: { assetId: figure.id } })} alt={figure.alt || figure.filename} loading="lazy" /></span>
      <small className="ui-wrap"><TextWithMath text={name} /></small>
    </>
  );
  return link ? <Link className="rv-thumb" to={link} aria-label={`Open the section with the figure: ${textWithMathToPlain(name)}`}>{picture}</Link> : <div className="rv-thumb">{picture}</div>;
}
