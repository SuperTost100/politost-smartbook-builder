import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api, errorText } from '../../lib/api';
import { Dialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { useUnsavedWarning } from '../../lib/hooks';
import { useRouteLabel } from '../sources/data';
import { modelsPhrase } from '../sources/model';
import { Passage } from './Passage';
import { useRefresh } from './useRefresh';

export interface RewriteTarget {
  nodeId: string;
  /** One passage of the section, by its source. Without it the whole section is written again. */
  selection?: string;
  /** What was asked before, to be put in other words. */
  instruction?: string;
  /** "Ask for changes to chapter 1": the parts of the chapter to choose from, by name. */
  chapter?: { number: number; parts: { id: string; name: string }[] };
}

/** Asks the AI to write a passage, a section or a part of chapter 1 again, with what the author wants changed. */
export function RegenerateDialog({ pid, target, onClose }: { pid: string; target: RewriteTarget | null; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefresh(pid);
  const writer = modelsPhrase([useRouteLabel('writer')]) || 'the AI';
  const [instruction, setInstruction] = useState('');
  const [part, setPart] = useState('');
  const [error, setError] = useState<string | null>(null);
  // What was typed for the same passage comes back; another one starts empty.
  const last = useRef('');
  useEffect(() => {
    if (!target) return;
    setPart(target.nodeId); setError(null);
    const key = `${target.nodeId}\n${target.selection ?? ''}\n${!!target.chapter}`;
    if (target.instruction !== undefined) setInstruction(target.instruction); else if (key !== last.current) setInstruction('');
    last.current = key;
  }, [target]);
  const { selection, chapter } = target ?? {};
  useUnsavedWarning(!!target && !!instruction.trim() && instruction !== target.instruction);
  const title = chapter ? `Ask for changes to chapter ${chapter.number}` : selection ? 'Rewrite with AI' : 'Regenerate section';
  const go = useMutation({
    mutationFn: () => api('POST /api/projects/:id/sections/:nodeId/regenerate', { params: { id: pid, nodeId: chapter ? part : target!.nodeId }, body: { instruction: instruction.trim() || undefined, selection } }),
    onSuccess: (run) => { toast(selection ? 'The AI is rewriting the passage' : 'The AI is rewriting the section', { action: { label: 'See the job', to: `/books/${pid}/run/${run.id}` } }); setInstruction(''); refresh(); onClose(); },
    onError: (e) => setError(errorText(e)),
  });
  const submit = () => {
    if (!selection && !instruction.trim()) { setError('Say what to change first.'); return; }
    go.mutate();
  };
  return (
    <Dialog
      open={!!target}
      onClose={onClose}
      title={title}
      footer={<><button type="button" className="ui-btn" onClick={onClose}>Cancel</button><button type="submit" form="rg-form" className="ui-btn ui-btn--accent" disabled={go.isPending}>{go.isPending ? 'Starting…' : selection ? 'Rewrite with AI' : chapter ? 'Send to the AI' : 'Regenerate section'}</button></>}
    >
      <form id="rg-form" className="ui-stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {selection && <div className="rg-sel"><Passage source={selection} /></div>}
        {chapter && (
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="rg-part">Section</label>
            <select id="rg-part" className="ui-select" value={part} onChange={(e) => setPart(e.target.value)}>{chapter.parts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          </div>
        )}
        <div className="ui-field">
          <label className="ui-field__label" htmlFor="rg-inst">What to change {selection && <span className="ui-muted">(optional)</span>}</label>
          <textarea id="rg-inst" className="ui-textarea" rows={3} autoFocus aria-required={!selection} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="Explain the limit with an example before the definition" />
        </div>
        <p className="ui-muted">
          This sends {selection ? 'the passage, the rest of its section' : 'the section'} and its source notes to {writer}. The new text replaces the current one when it passes the checks, marked with what changed and an Undo. If you edit the section while the AI writes, the new text waits for your choice instead.
        </p>
        {chapter && <p className="ui-muted">The rest of the book stays stopped until you approve chapter {chapter.number}.</p>}
        {error && <div className="ui-banner ui-banner--danger" role="alert">{error}</div>}
      </form>
    </Dialog>
  );
}
