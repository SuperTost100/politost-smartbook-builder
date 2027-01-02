import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { IssueSeverity } from '@smartbuilder/domain';
import { ApiRequestError, api, errorText } from '../../lib/api';
import { qk, reviewKeys, useContents, useFindings } from '../../lib/queries';
import { readable } from '../../lib/readable';
import { Dialog } from '../../components/Dialog';
import { MathText } from '../../components/MathText';
import { useToast } from '../../components/Toast';
import './finding.css';

const SEVERITIES: [IssueSeverity, string][] = [
  ['major', 'Major: wrong or not clear'],
  ['minor', 'Minor: wording or style'],
  ['blocker', 'Must fix: wrong enough to mislead the reader'],
];

/** A sentence picked in the Manuscript: the section and the quote are given, and the author only says what is wrong. */
export interface FindingTarget { nodeId: string; quote: string; /** The selection ran past this sentence. */ several: boolean }

type Errors = { section?: string; quote?: string; message?: string; form?: string };

/**
 * "Report a problem": files a finding of source `filed` on a section, and with "Add and fix now" sends it to the AI as Fix
 * does on the Review screen, so it joins the fix job when one is going. Without a target (the Review page) the author picks the section and pastes the sentence.
 */
export function FindingDialog({ open, onClose, pid, target }: { open: boolean; onClose: () => void; pid: string; target?: FindingTarget | null }) {
  const qc = useQueryClient();
  const toast = useToast();
  const contents = useContents(pid).data;
  const numbers = contents?.formulaNumbers;
  const fixJob = useFindings(pid, false, open).data?.fixJob;
  const id = useId();
  const [nodeId, setNodeId] = useState('');
  const [quote, setQuote] = useState('');
  const [message, setMessage] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const [severity, setSeverity] = useState<IssueSeverity>('major');
  const [errors, setErrors] = useState<Errors>({});
  const sectionRef = useRef<HTMLSelectElement>(null);
  const quoteRef = useRef<HTMLTextAreaElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setNodeId(''); setQuote(''); setMessage(''); setSuggestion(''); setSeverity('major'); setErrors({});
    requestAnimationFrame(() => (target ? messageRef : sectionRef).current?.focus());
  }, [open, target]);

  const file = useMutation({
    mutationFn: async (fix: boolean) => {
      const issue = await api('POST /api/projects/:id/issues', {
        params: { id: pid },
        body: { nodeId: target?.nodeId ?? nodeId, quote: target?.quote ?? quote.trim(), message: message.trim(), suggestion: suggestion.trim() || undefined, severity },
      });
      if (!fix) return null;
      try {
        return { res: await api('POST /api/projects/:id/findings/answer', { params: { id: pid }, body: { answer: 'fix', ids: [issue.id] } }), why: '' };
      } catch (e) {
        return { res: null, why: `The fix did not start: ${errorText(e)}` };
      }
    },
    onSuccess: (fix) => {
      for (const queryKey of [reviewKeys.overview(pid), reviewKeys.lists(pid), qk.issues(pid), qk.project(pid), qk.contents(pid), ['section', pid], qk.runs(pid)]) void qc.invalidateQueries({ queryKey });
      if (!fix) toast('Added to Review.');
      else if (fix.res) toast(fix.res.joined ? 'Added to Review and to the fix job.' : 'Added to Review. The AI is fixing it.', fix.res.run ? { action: { label: 'See the job', to: `/books/${pid}/run/${fix.res.run.id}` } } : undefined);
      else toast(`Added to Review. ${fix.why}`, { tone: 'danger' });
      onClose();
    },
    onError: (e) => {
      // The service checks the quote against the section as it is now, and keeps the reason; what the author typed stays.
      if (e instanceof ApiRequestError && (e.code === 'quote_not_found' || e.code === 'quote_ambiguous')) {
        // From the Manuscript the sentence cannot be edited here, so a sentence in two places is filed from Review instead.
        const action = target && e.code === 'quote_ambiguous' ? 'Change one of the two sentences in the text first, or use Add a finding on the Review page and paste this sentence with the one that follows it in the same paragraph.' : e.action ?? '';
        setErrors({ quote: `${e.message} ${action}`.trim() });
        if (!target) quoteRef.current?.focus();
      } else if (!target && e instanceof ApiRequestError && e.item === 'nodeId') {
        setErrors({ section: `${e.message} ${e.action ?? ''}`.trim() });
        sectionRef.current?.focus();
      } else setErrors({ form: errorText(e) });
    },
  });

  const submit = (fix: boolean) => {
    const next: Errors = {};
    if (!target && !nodeId) next.section = 'Choose the section the sentence is in.';
    if (!target && !quote.trim()) next.quote = 'Paste the sentence the problem is in.';
    if (!message.trim()) next.message = 'Say what is wrong before adding it.';
    setErrors(next);
    if (next.section) sectionRef.current?.focus();
    else if (next.quote) quoteRef.current?.focus();
    else if (next.message) messageRef.current?.focus();
    else file.mutate(fix);
  };

  const err = (key: keyof Errors) => errors[key] ? <p id={`${id}-${key}-error`} className="fn-error" role="alert">{errors[key]}</p> : null;
  const described = (key: keyof Errors, hint?: string) => [errors[key] && `${id}-${key}-error`, hint].filter(Boolean).join(' ') || undefined;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Report a problem"
      holdEscape={file.isPending}
      footer={<>
        <button type="button" className="ui-btn" onClick={onClose} disabled={file.isPending}>Cancel</button>
        <button type="button" className="ui-btn" onClick={() => submit(false)} disabled={file.isPending}>{file.isPending && !file.variables && <span className="ui-spinner" />}Add to Review</button>
        <button type="button" className="ui-btn ui-btn--accent" onClick={() => submit(true)} disabled={file.isPending}>{file.isPending && file.variables && <span className="ui-spinner" />}Add and fix now</button>
      </>}
    >
      <div className="ui-stack">
        {target ? (
          <div className="ui-field">
            <span className="ui-field__label" id={`${id}-quote`}>Sentence</span>
            <blockquote className="fn-quote" aria-labelledby={`${id}-quote`}><MathText text={readable(target.quote, numbers)} /></blockquote>
            {target.several && <span className="ui-field__hint">Your selection runs over more than one sentence. The finding is filed on the first one.</span>}
            {err('quote')}
          </div>
        ) : (
          <>
            <div className="ui-field">
              <label className="ui-field__label" htmlFor={`${id}-section`}>Section</label>
              <select ref={sectionRef} id={`${id}-section`} className="ui-select" value={nodeId} onChange={(e) => { setNodeId(e.target.value); setErrors((x) => ({ ...x, section: undefined, quote: undefined })); }} aria-invalid={!!errors.section} aria-describedby={described('section')}>
                <option value="">Choose a section</option>
                {(contents?.chapters ?? []).map((c) => (
                  <optgroup key={c.chapterId} label={`${c.number} ${c.title}`}>
                    {c.sections.map((s, i) => <option key={s.sectionId} value={s.sectionId} disabled={!s.drafted}>{`${c.number}.${i + 1} ${s.title}${s.drafted ? '' : ' (no text yet)'}`}</option>)}
                  </optgroup>
                ))}
              </select>
              {err('section')}
            </div>
            <div className="ui-field">
              <label className="ui-field__label" htmlFor={`${id}-sentence`}>Sentence</label>
              <textarea ref={quoteRef} id={`${id}-sentence`} className="ui-textarea" rows={3} value={quote} placeholder="Paste one sentence from the section" onChange={(e) => { setQuote(e.target.value); setErrors((x) => ({ ...x, quote: undefined })); }} aria-invalid={!!errors.quote} aria-describedby={described('quote', `${id}-sentence-hint`)} />
              <span id={`${id}-sentence-hint`} className="ui-field__hint">One sentence of the section's current text, or two that follow each other. The fix works where this text is.</span>
              {err('quote')}
            </div>
          </>
        )}
        <div className="ui-field">
          <label className="ui-field__label" htmlFor={`${id}-message`}>What is wrong</label>
          <textarea ref={messageRef} id={`${id}-message`} className="ui-textarea" rows={3} value={message} onChange={(e) => { setMessage(e.target.value); setErrors((x) => ({ ...x, message: undefined })); }} aria-invalid={!!errors.message} aria-describedby={described('message')} />
          {err('message')}
        </div>
        <div className="ui-field">
          <label className="ui-field__label" htmlFor={`${id}-suggestion`}>Suggestion <span className="fn-optional">(optional)</span></label>
          <textarea id={`${id}-suggestion`} className="ui-textarea" rows={2} value={suggestion} onChange={(e) => setSuggestion(e.target.value)} />
        </div>
        <div className="ui-field">
          <label className="ui-field__label" htmlFor={`${id}-severity`}>How serious</label>
          <select id={`${id}-severity`} className="ui-select" value={severity} onChange={(e) => setSeverity(e.target.value as IssueSeverity)}>
            {SEVERITIES.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
          </select>
        </div>
        <p className="ui-field__hint">{fixJob ? 'Add and fix now adds the finding to the fix job that is going.' : 'Add and fix now sends the passage and what you wrote here to the AI.'}</p>
        {errors.form && <div className="ui-banner ui-banner--danger" role="alert">{errors.form}</div>}
      </div>
    </Dialog>
  );
}
