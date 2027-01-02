import { useEffect, useId, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { IssueSeverity } from '@smartbuilder/domain';
import { ApiRequestError, api, errorText } from '../../lib/api';
import { BLOCK_LABEL, type MappedBlock } from '../../lib/blocks';
import { readable } from '../../lib/readable';
import { MathText } from '../../components/MathText';
import { useToast } from '../../components/Toast';
import { modelsPhrase } from '../sources/model';
import { useRouteLabel } from '../sources/data';
import { useReading } from './Passage';
import { sentencesOf, type Pick } from './useSentencePick';
import { useRefresh } from './useRefresh';

const SEVERITIES: [IssueSeverity, string][] = [['blocker', 'Must fix: must not be published'], ['major', 'Major: wrong or misleading'], ['minor', 'Minor: wording or style']];

interface ReportText { message: string; suggestion: string; severity: IssueSeverity }
const NO_REPORT: ReportText = { message: '', suggestion: '', severity: 'major' };
/** What the author typed and has not filed, by book and section. It lives outside the page, so no move inside the app loses it. */
const typed = new Map<string, ReportText>();
// Closing or reloading the tab would lose it, also while the form is closed, so the browser asks first.
window.addEventListener('beforeunload', (e) => { if ([...typed.values()].some((t) => t.message.trim() || t.suggestion.trim())) e.preventDefault(); });

/** "Report a problem" under a passage: files a finding on one sentence of it and, with "Add and fix now", sends it to the AI. */
export function ReportPanel({ block, pick, onPick, onClose }: { block: MappedBlock; pick: Pick; onPick: (p: Pick) => void; onClose: () => void }) {
  const { pid, nodeId, numbers } = useReading();
  const toast = useToast();
  const refresh = useRefresh(pid);
  const id = useId();
  const editor = modelsPhrase([useRouteLabel('editor')]) || 'the AI';
  const writer = modelsPhrase([useRouteLabel('writer')]) || 'the AI';
  const key = `${pid}/${nodeId}`;
  const [kept] = useState(() => typed.get(key) ?? NO_REPORT);
  const [message, setMessage] = useState(kept.message);
  const [suggestion, setSuggestion] = useState(kept.suggestion);
  const [severity, setSeverity] = useState(kept.severity);
  useEffect(() => { typed.set(key, { message, suggestion, severity }); }, [key, message, suggestion, severity]);
  const [errors, setErrors] = useState<{ quote?: string; message?: string; form?: string }>({});
  const messageRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { messageRef.current?.focus({ preventScroll: true }); messageRef.current?.closest('.ms-panel')?.scrollIntoView({ block: 'nearest' }); }, []);
  useEffect(() => { setErrors((e) => ({ ...e, quote: undefined })); }, [pick.quote]);

  const sentences = sentencesOf(block.source);
  const at = sentences.indexOf(pick.quote);
  const file = useMutation({
    mutationFn: async (fix: boolean) => {
      const issue = await api('POST /api/projects/:id/issues', { params: { id: pid }, body: { nodeId, quote: pick.quote, message: message.trim(), suggestion: suggestion.trim() || undefined, severity } });
      if (!fix) return { issue, run: null, joined: false, why: '' };
      // The finding is filed whatever happens to the fix, so a fix that cannot start is said and nothing is lost.
      try { return { issue, ...await api('POST /api/projects/:id/findings/answer', { params: { id: pid }, body: { answer: 'fix', ids: [issue.id] } }), why: '' }; }
      catch (e) { return { issue, run: null, joined: false, why: errorText(e) }; }
    },
    onSuccess: ({ issue, run, joined, why }) => {
      if (run) toast(joined ? 'Added to Review and to the fix job.' : 'Added to Review. The AI is fixing it.', { action: { label: 'See the job', to: `/books/${pid}/run/${run.id}` } });
      else toast(why ? `Added to Review. The fix did not start: ${why}` : 'Added to Review', { tone: why ? 'danger' : undefined, action: { label: 'See it in Review', to: `/books/${pid}/review?finding=${issue.id}` } });
      refresh();
      typed.delete(key);
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiRequestError && e.code === 'quote_ambiguous') setErrors({ quote: 'This sentence is in the section twice, so a fix would not know which one to change. Choose another sentence, or change one of the two first.' });
      else if (e instanceof ApiRequestError && e.code === 'quote_not_found') setErrors({ quote: `${e.message} Select the sentence again.` });
      else setErrors({ form: errorText(e) });
    },
  });
  const submit = (fix: boolean) => {
    if (!message.trim()) { setErrors({ message: 'Say what is wrong before adding it.' }); messageRef.current?.focus(); return; }
    setErrors({});
    file.mutate(fix);
  };

  return (
    <form className="ms-panel" aria-label="Report a problem" onSubmit={(e) => { e.preventDefault(); submit(false); }}>
      <div className="ms-panel__head"><h3>Report a problem</h3><button type="button" className="ui-btn ui-btn--sm" onClick={onClose} disabled={file.isPending}>Close</button></div>
      <div className="ui-field">
        <span className="ui-field__label" id={`${id}-quote`}>{sentences.length ? 'Sentence' : 'Passage'}</span>
        {sentences.length
          ? <blockquote className="ms-quote" aria-labelledby={`${id}-quote`} aria-live="polite"><MathText text={readable(pick.quote, numbers)} /></blockquote>
          : <p className="ms-quote" aria-labelledby={`${id}-quote`}>The whole {BLOCK_LABEL[block.kind] === 'block' ? 'passage' : BLOCK_LABEL[block.kind]} above.</p>}
        {sentences.length > 1 && (
          <span className="ui-field__hint">
            {pick.several ? 'Your selection runs over more than one sentence, and the finding goes on the first. ' : ''}Select other words in the passage to report a different sentence, or{' '}
            <button type="button" className="ui-btn ui-btn--link" onClick={() => onPick({ quote: sentences[(at + 1) % sentences.length], several: false })}>take the next one</button>.
          </span>
        )}
        {errors.quote && <p className="ms-error" role="alert">{errors.quote}</p>}
      </div>
      <div className="ui-field">
        <label className="ui-field__label" htmlFor={`${id}-message`}>What is wrong</label>
        <textarea ref={messageRef} id={`${id}-message`} className="ui-textarea" rows={3} value={message} onChange={(e) => { setMessage(e.target.value); setErrors((x) => ({ ...x, message: undefined })); }} aria-invalid={!!errors.message} aria-describedby={errors.message ? `${id}-message-error` : undefined} />
        {errors.message && <p id={`${id}-message-error`} className="ms-error" role="alert">{errors.message}</p>}
      </div>
      <div className="ui-field">
        <label className="ui-field__label" htmlFor={`${id}-suggestion`}>Suggestion <span className="ui-muted">(optional)</span></label>
        <textarea id={`${id}-suggestion`} className="ui-textarea" rows={2} value={suggestion} onChange={(e) => setSuggestion(e.target.value)} />
      </div>
      <div className="ui-field">
        <label className="ui-field__label" htmlFor={`${id}-severity`}>How serious</label>
        <select id={`${id}-severity`} className="ui-select ms-panel__select" value={severity} onChange={(e) => setSeverity(e.target.value as IssueSeverity)}>
          {SEVERITIES.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
        </select>
      </div>
      {errors.form && <div className="ui-banner ui-banner--danger" role="alert">{errors.form}</div>}
      <div className="ui-row">
        <button type="button" className="ui-btn ui-btn--accent" onClick={() => submit(true)} disabled={file.isPending}>{file.isPending && file.variables && <span className="ui-spinner" />}Add and fix now</button>
        <button type="submit" className="ui-btn" disabled={file.isPending}>{file.isPending && !file.variables && <span className="ui-spinner" />}Add to Review</button>
      </div>
      <p className="ui-muted ms-panel__note">"Add and fix now" sends this section to {severity === 'blocker' ? writer : editor}. The fix is applied when it passes the checks, and the passage then shows what changed.</p>
    </form>
  );
}
