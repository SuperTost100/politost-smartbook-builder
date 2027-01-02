// The course program of an existing book. Its state lives in the page (useProgramForm), so closing its line loses nothing,
// and the list of items is mounted only while the line is open.
import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { CourseProgram, ExamFormat, ProgramItem } from '@smartbuilder/domain';
import { api, describeError, errorText } from '../../lib/api';
import { qk, useProgram, useProject, useRun } from '../../lib/queries';
import { newId, plural, runCounts, timeAgo } from '../../lib/format';
import { Icon } from '../../components/Icon';
import { ConfirmDialog } from '../../components/Dialog';
import { useToast } from '../../components/Toast';
import { useRouteLabel } from '../sources/data';
import { Full } from './fields';
import { modelsPhrase } from '../sources/model';
import { EMPTY_PROGRAM, PROOFS_LABEL, adoptProgram, keyedRows, programAsText, programClash, programDraftOf, programEdits, takeParts, validUrl, withKeys, type Problem, type ProgramDraft, type ProgramParts } from './form';

const PROOFS = Object.entries(PROOFS_LABEL) as [ExamFormat['proofs'], string][];

interface State {
  /** The program as the service last sent it, and the editor. */
  saved: ProgramDraft;
  draft: ProgramDraft;
  /** What the edits were typed over: a save says so, and is refused when something else was saved since. */
  base: ProgramDraft;
  adopted: boolean;
  /** The version the author did not keep after two windows saved the program. It stays until Setup is left. */
  aside?: { program: ProgramDraft; parts: ProgramParts };
  /** The program was removed elsewhere while its list had edits here. They stay until the author chooses. */
  removed?: boolean;
}

const REMOVED = 'It was removed somewhere else. Open the Course program line and choose what to do with your edits.';
const CHANGED = 'It was saved somewhere else. Open the Course program line and choose which version to keep.';

/** `carried` is what New book could not save: the text and address show up as unsaved. */
export function useProgramForm(pid: string, carried?: { text: string; url: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const query = useProgram(pid);
  const project = useProject(pid);
  const program = query.data ?? null;
  const [state, setState] = useState<State>(() => ({ saved: EMPTY_PROGRAM, draft: carried ? { ...EMPTY_PROGRAM, ...carried } : EMPTY_PROGRAM, base: EMPTY_PROGRAM, adopted: false }));

  useEffect(() => {
    if (query.data === undefined) return;
    const next = programDraftOf(query.data);
    setState((s) => {
      // A removed program takes its text with it only when the list was left alone: edits of the list stay with their text.
      const removed = !query.data && programEdits(s.saved, s.draft).items;
      return { ...s, saved: next, draft: removed ? s.draft : adoptProgram(s.saved, s.draft, next), base: adoptProgram(s.saved, s.draft, next, s.base), adopted: true, removed };
    });
  }, [query.data]);

  const { draft, saved, base, adopted, removed = false, aside } = state;
  const edits = programEdits(saved, draft);
  // A removed program is asked about on its own.
  const clash = program && !removed ? programClash(base, saved, draft) : { input: false, items: false };
  const changed = clash.input || clash.items;
  const set = useCallback((patch: Partial<ProgramDraft>) => setState((s) => ({ ...s, draft: { ...s.draft, ...patch } })), []);
  const setRow = (rid: string, patch: Partial<ProgramItem>) => setState((s) => ({ ...s, draft: { ...s.draft, rows: s.draft.rows.map((r) => (r.rid === rid ? { ...r, ...patch } : r)) } }));
  /**
   * Takes `p` as the saved program. The editor keeps what differs from `sent`, which is what the author changed after the
   * request left. `wrote` are the parts the request stored, so later edits of them are typed over `p`.
   */
  const settle = (p: CourseProgram | null, sent: (s: State) => ProgramDraft, wrote: ProgramParts) => {
    const next = programDraftOf(p);
    setState((s) => ({ ...s, saved: next, draft: adoptProgram(sent(s), s.draft, next), base: takeParts(adoptProgram(sent(s), s.draft, next, s.base), next, wrote), adopted: true, removed: false }));
  };

  const run = project.data?.activeRun;
  const programRun = run && run.kind === 'program' && !['completed', 'failed', 'cancelled'].includes(run.status) ? run : null;
  const detail = useRun(programRun?.id);

  const refresh = () => { void qc.invalidateQueries({ queryKey: qk.program(pid) }); void qc.invalidateQueries({ queryKey: qk.project(pid) }); void qc.invalidateQueries({ queryKey: qk.runs(pid) }); };

  const input = (d: ProgramDraft) => ({ text: d.text, url: d.url.trim() || null });
  const list = (d: ProgramDraft) => ({ items: d.rows.map(({ rid: _rid, ...item }) => item), examFormat: d.exam });
  // A save that edits the program on screen says so, and the service refuses it when that program was removed meanwhile.
  const existing = !!program || undefined;
  const gone = (e: unknown) => { const yes = describeError(e).code === 'program_removed'; if (yes) qc.setQueryData(qk.program(pid), null); return yes; };
  /** The service refused a save because another one came first: that version is fetched, so the author can see it. */
  const moved = async (e: unknown) => {
    const yes = describeError(e).code === 'program_changed';
    if (yes) qc.setQueryData(qk.program(pid), await api('GET /api/projects/:id/program', { params: { id: pid } }));
    return yes;
  };
  const read = useMutation({
    mutationFn: (sent: ProgramDraft) => api('PUT /api/projects/:id/program', { params: { id: pid }, body: { ...input(sent), existing, base: input(base) } }),
    onSuccess: (r, sent) => {
      qc.setQueryData(qk.program(pid), r.program);
      // The author confirmed that the reading replaces the list, so their edits of it go now.
      settle(r.program, (s) => ({ ...s.draft, text: sent.text, url: sent.url }), { input: true, items: false });
      toast('Reading the course program', { action: { label: 'Open job', to: `/books/${pid}/run` } });
      refresh();
    },
    onError: async (e) => { gone(e); toast(errorText(e), { tone: 'danger' }); await moved(e); },
  });
  const remove = useMutation({
    mutationFn: (_sent: ProgramDraft) => api('DELETE /api/projects/:id/program', { params: { id: pid } }),
    onSuccess: (_, sent) => {
      qc.setQueryData(qk.program(pid), null);
      settle(null, (s) => ({ ...s.draft, text: sent.text, url: sent.url }), { input: true, items: false });
      toast('Course program removed');
      refresh();
    },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  const loading = !adopted && !query.error;
  const parsing = program?.status === 'parsing';
  const dirty = edits.input || edits.items;
  const urlBad = draft.url.trim() !== '' && !validUrl(draft.url.trim());
  const nothing = !draft.text.trim() && !draft.url.trim();
  const missingTitle = draft.rows.some((r) => !r.title.trim());

  const problems: Problem[] = [];
  const problem = (control: string, message: string) => problems.push({ line: 'program', control, message });
  if (removed && dirty) problem('pg-restore', 'Choose what to do with the edits of the removed course program.');
  if (edits.input && urlBad) problem('pg-url', 'Fix the course guide address.');
  else if (edits.input && nothing && program) problem('pg-text', 'The program has no text and no address. To take it away, open the line and press Remove program.');
  if (edits.items && missingTitle) problem('pg-items', 'Every program item needs a title.');
  const long = edits.items ? draft.rows.findIndex((r) => r.proofs.some((l) => l.trim().length > 300)) : -1;
  if (long >= 0) problem(`pg-p-${draft.rows[long]!.rid}`, `A proof of item ${long + 1} is over 300 characters. Shorten that line.`);
  // What keeps the edits from being written over another version.
  const invalid = problems.length > 0;
  if (changed) problem('pg-clash', 'Choose which version of the course program to keep.');

  /**
   * Saves what was edited, without asking any model to read it. The text goes first, so the items saved after it keep the
   * status of a read program. The fields stay open during the save, so each answer replaces only what was sent.
   */
  const save = async (bringBack = false, over?: ProgramDraft) => {
    if (!dirty && !bringBack) return;
    if (removed && !bringBack) throw new Error(REMOVED);
    if (changed && !over) throw new Error(CHANGED);
    const sent = draft;
    const from = over ?? base;
    const refused = async (e: unknown): Promise<never> => {
      if (gone(e) && edits.items) throw new Error(REMOVED);
      throw await moved(e) ? new Error(CHANGED) : e;
    };
    let stored = program;
    if (edits.input && nothing) setState((s) => ({ ...s, saved: { ...s.saved, text: sent.text, url: sent.url }, base: { ...s.base, text: sent.text, url: sent.url } }));
    else if (edits.input) {
      const r = await api('PUT /api/projects/:id/program', { params: { id: pid }, body: { ...input(sent), read: false, existing, base: input(from) } }).catch(refused);
      qc.setQueryData(qk.program(pid), r.program);
      stored = r.program;
      // A program brought back is this request's own: its empty list is not a change made elsewhere.
      settle(r.program, (s) => ({ ...s.saved, text: sent.text, url: sent.url }), { input: true, items: bringBack });
    }
    const items = edits.items && (stored || bringBack) ? { items: withKeys(sent.rows, stored?.items ?? []), examFormat: sent.exam } : null;
    if (items) {
      const p = await api('PUT /api/projects/:id/program/items', { params: { id: pid }, body: { ...items, existing: !!stored || undefined, base: bringBack ? undefined : list(from) } }).catch(refused);
      qc.setQueryData(qk.program(pid), p);
      const keyed = (rows: ProgramDraft['rows']) => keyedRows(rows, sent.rows, items.items);
      setState((s) => ({ ...s, draft: { ...s.draft, rows: keyed(s.draft.rows) } }));
      settle(p, () => ({ ...sent, rows: keyed(sent.rows) }), { input: false, items: true });
    }
    refresh();
  };
  const restore = useMutation({
    mutationFn: () => save(true),
    onSuccess: () => toast('Course program saved'),
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  const over = useMutation({
    mutationFn: () => {
      const seen = takeParts(base, saved, clash);
      setState((s) => ({ ...s, base: seen, aside: { program: saved, parts: clash } }));
      return save(false, seen);
    },
    onSuccess: () => toast('Course program saved'),
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });
  /** The other version goes into the fields, and what was typed there is set aside. */
  const takeTheirs = () => setState((s) => ({ ...s, draft: takeParts(s.draft, s.saved, clash), base: takeParts(s.base, s.saved, clash), aside: { program: s.draft, parts: clash } }));
  /** Swaps the fields with the version set aside, so neither is lost. */
  const putBack = () => setState((s) => (s.aside ? { ...s, draft: takeParts(s.draft, s.aside.program, s.aside.parts), aside: { ...s.aside, program: s.draft } } : s));

  return {
    pid, program, draft, saved, loading, parsing, dirty, urlBad, nothing, missingTitle, problems, read, remove, save, set, setRow, removed, restore,
    changed, clash, invalid, over, takeTheirs, aside, putBack,
    /** A removal, a return or a chosen version of the program is on its way: a save of the page waits for it. */
    writing: remove.isPending || restore.isPending || over.isPending,
    /** Back to the saved program. */
    discard: () => setState((s) => ({ ...s, draft: s.saved, base: s.saved, removed: false })),
    error: query.error,
    taskNow: (detail.data?.tasks ?? []).find((t) => t.state === 'running')?.label,
    counts: programRun ? runCounts(programRun) : null,
  };
}
export type ProgramForm = ReturnType<typeof useProgramForm>;

/** `busy`: a save of the page is running, which writes the program too. */
export function ProgramFields({ f, busy }: { f: ProgramForm; busy: boolean }) {
  const { pid, program, draft, loading, parsing, urlBad } = f;
  const model = modelsPhrase([useRouteLabel('planner')]) || 'the AI model';
  const [confirmRead, setConfirmRead] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const { rows, exam } = draft;
  // Rows with edits stay on screen also when the saved program has none yet, as after a return that failed halfway.
  const showItems = f.removed || (!!program && !parsing && (program.status === 'ready' || program.items.length > 0 || rows.length > 0));
  const locked = loading || parsing;
  const readDisabled = locked || f.nothing || urlBad || f.read.isPending || f.changed;
  const startRead = () => { if (rows.length > 0) setConfirmRead(true); else f.read.mutate(draft); };
  // Enter in a field must not save the whole page; in the address field it reads the program.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      if (e.target.id === 'pg-url' && !readDisabled) startRead();
    }
  };

  return (
    <div className="pg-fields" onKeyDown={onKeyDown}>
      <p className="ui-field__hint">Paste the program from the PoliTo course guide, or give its address. The builder reads it into the list of topics the exam can ask, and the outline follows that list.</p>
      {loading && (
        <div className="ui-banner ui-banner--info" role="status">
          <span className="ui-spinner pg-spin" aria-hidden="true" />
          <div className="ui-banner__body">
            <span className="ui-banner__title">Loading the saved program</span>
            <span>The fields fill in when it arrives.</span>
          </div>
        </div>
      )}
      <div className="ui-field">
        <label className="ui-field__label" htmlFor="pg-text">Program text</label>
        <textarea id="pg-text" className="ui-textarea pg-text" rows={6} disabled={locked} value={draft.text} onChange={(e) => f.set({ text: e.target.value })} placeholder={'Programma\n1. Successioni e serie numeriche …\n\nModalità d’esame\nProva scritta di 2 ore, orale facoltativo …'} maxLength={60_000} />
        <Full value={draft.text} max={60_000} />
        <span className="ui-field__hint">Include the exam rules ("Modalità d’esame") when the guide has them. They set how much weight proofs get.</span>
      </div>
      <div className="ui-field">
        <label className="ui-field__label" htmlFor="pg-url">Course guide address</label>
        <input id="pg-url" className="ui-input" type="url" inputMode="url" disabled={locked} value={draft.url} onChange={(e) => f.set({ url: e.target.value })} placeholder="https://didattica.polito.it/pls/portal30/gap.pkg_guide.viewGap?…" aria-invalid={urlBad} aria-describedby="pg-url-hint" maxLength={2000} />
        <Full value={draft.url} max={2000} />
        <span id="pg-url-hint" className={`ui-field__hint${urlBad ? ' su-bad' : ''}`}>{urlBad ? 'Use a full address that starts with https://.' : 'Optional. The page is read together with the text above.'}</span>
      </div>

      <div className="ui-row">
        <button type="button" className="ui-btn" onClick={startRead} disabled={readDisabled}>
          {parsing ? <><span className="ui-spinner" />Reading…</> : program && program.items.length ? 'Read again' : 'Read program'}
        </button>
        <span className="ui-muted pg-when">Sends the text and the page to {model}.{program?.parsedAt && !parsing ? ` Last read ${timeAgo(program.parsedAt)}.` : ''}</span>
        {program && (
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm ui-btn--danger pg-remove" onClick={() => setConfirmRemove(true)} disabled={parsing || busy || f.writing || f.read.isPending}><Icon name="trash" />Remove program</button>
        )}
      </div>

      {parsing && (
        <div className="ui-banner ui-banner--info" role="status">
          <span className="ui-spinner pg-spin" aria-hidden="true" />
          <div className="ui-banner__body">
            <span className="ui-banner__title">Reading the program</span>
            <span>{f.taskNow ? `${f.taskNow}. ` : ''}{f.counts && f.counts.total ? `${f.counts.done} of ${plural(f.counts.total, 'step')} done. ` : ''}The list appears here when it is ready. <Link className="ui-btn ui-btn--link" to={`/books/${pid}/run`}>Open job</Link></span>
          </div>
        </div>
      )}
      {program?.status === 'failed' && (
        <div className="ui-banner ui-banner--danger" role="alert">
          <Icon name="alert" size={16} />
          <div className="ui-banner__body">
            <span className="ui-banner__title">The program could not be read</span>
            <span>{program.error ?? 'The service gave no reason.'} Check the text or the address and read it again.</span>
          </div>
        </div>
      )}
      {program?.status === 'idle' && program.items.length > 0 && <p className="ui-field__hint">The text was changed after the list was read from it. Press Read again to update the list.</p>}
      {f.error && <div className="ui-banner ui-banner--danger" role="alert">{errorText(f.error)}</div>}
      {f.removed && (
        <div className="ui-banner ui-banner--warning" role="alert">
          <div className="ui-banner__body">
            <span className="ui-banner__title">The course program was removed somewhere else</span>
            <span>Your edits are still here and are not saved.</span>
            <div className="ui-banner__actions">
              <button type="button" id="pg-restore" className="ui-btn ui-btn--sm" disabled={busy || f.writing} onClick={() => f.restore.mutate()}>Bring it back with my edits</button>
              <button type="button" className="ui-btn ui-btn--sm" disabled={busy || f.writing} onClick={f.discard}>Discard my edits</button>
            </div>
          </div>
        </div>
      )}

      {f.changed && !busy && !f.writing && (
        <div id="pg-clash" tabIndex={-1} className="ui-banner ui-banner--warning" role="alert">
          <div className="ui-banner__body">
            <span className="ui-banner__title">The course program was saved somewhere else</span>
            <span>Your edits are still in the fields and are not saved. Load the other version, or save yours over it.</span>
            <textarea className="ui-textarea" rows={6} readOnly aria-label="The other version" value={programAsText(f.saved, f.clash)} />
            <div className="ui-banner__actions">
              <button type="button" className="ui-btn ui-btn--sm" onClick={f.takeTheirs}>Load the other version</button>
              <button type="button" className="ui-btn ui-btn--sm" disabled={f.invalid} onClick={() => f.over.mutate()}>Save my version over it</button>
            </div>
          </div>
        </div>
      )}
      {f.aside && (
        <div className="ui-banner ui-banner--info">
          <div className="ui-banner__body">
            <span className="ui-banner__title">The version you did not keep</span>
            <span>It stays here until you leave Setup.</span>
            <textarea className="ui-textarea" rows={6} readOnly aria-label="The version you did not keep" value={programAsText(f.aside.program, f.aside.parts)} />
            <div className="ui-banner__actions">
              <button type="button" className="ui-btn ui-btn--sm" disabled={busy || f.writing} onClick={f.putBack}>Put it back in the fields</button>
            </div>
          </div>
        </div>
      )}

      {showItems && (
        <>
          <hr className="pg-rule" />
          <div className="pg-items-head">
            <h4 className="pg-sub">Program items <span className="ui-muted">({rows.length})</span></h4>
            <p className="ui-field__hint">The outline gives every item a section, or leaves it out with a reason. Keep the program’s own wording in the details.</p>
          </div>
          {rows.length === 0 && <p className="ui-muted">No items were found. Add them by hand or change the text and read it again.</p>}
          <ol className="pg-items" id="pg-items" tabIndex={-1}>
            {rows.map((r, k) => (
              <li key={r.rid} className="pg-item">
                <div className="pg-item__top">
                  <span className="pg-num ui-mono">{k + 1}</span>
                  <input className="ui-input pg-item__title" aria-label={`Title of item ${k + 1}`} value={r.title} onChange={(e) => f.setRow(r.rid, { title: e.target.value })} aria-invalid={!r.title.trim()} placeholder="Title" maxLength={300} />
                  <button type="button" className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm ui-btn--danger" aria-label={`Remove item ${k + 1}`} onClick={() => f.set({ rows: rows.filter((x) => x.rid !== r.rid) })}><Icon name="trash" /></button>
                </div>
                <Full value={r.title} max={300} />
                <div className="pg-item__body">
                  <div className="ui-field">
                    <label className="ui-field__label pg-small" htmlFor={`pg-d-${r.rid}`}>Details</label>
                    <textarea id={`pg-d-${r.rid}`} className="ui-textarea pg-lines" rows={2} value={r.details} onChange={(e) => f.setRow(r.rid, { details: e.target.value })} maxLength={2000} />
                    <Full value={r.details} max={2000} />
                  </div>
                  <div className="ui-field">
                    <label className="ui-field__label pg-small" htmlFor={`pg-p-${r.rid}`}>Proofs asked</label>
                    <textarea
                      id={`pg-p-${r.rid}`} className="ui-textarea pg-lines" rows={2} value={r.proofs.join('\n')}
                      onChange={(e) => f.setRow(r.rid, { proofs: e.target.value.split('\n') })}
                      onBlur={(e) => f.setRow(r.rid, { proofs: e.target.value.split('\n').map((l) => l.trim()).filter(Boolean) })}
                    />
                    <span className="ui-field__hint">One theorem per line. Leave empty when no proof is asked.</span>
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <button type="button" className="ui-btn ui-btn--sm pg-add" onClick={() => f.set({ rows: [...rows, { rid: newId('pi'), key: '', title: '', details: '', proofs: [] }] })}><Icon name="plus" />Add item</button>

          <hr className="pg-rule" />
          <h4 className="pg-sub">Exam format</h4>
          <fieldset className="su-fieldset">
            <legend className="ui-field__label">Parts</legend>
            <div className="ui-row su-choices">
              <label className="ui-check"><input type="checkbox" checked={exam.written} onChange={(e) => f.set({ exam: { ...exam, written: e.target.checked } })} />Written</label>
              <label className="ui-check"><input type="checkbox" checked={exam.oral} onChange={(e) => f.set({ exam: { ...exam, oral: e.target.checked } })} />Oral</label>
            </div>
          </fieldset>
          <fieldset className="su-fieldset">
            <legend className="ui-field__label">Proofs at the exam</legend>
            <div className="ui-row su-choices" role="radiogroup" aria-label="Proofs at the exam">
              {PROOFS.map(([value, label]) => (
                <label key={value} className="ui-check"><input type="radio" name="pg-proofs" checked={exam.proofs === value} onChange={() => f.set({ exam: { ...exam, proofs: value } })} />{label}</label>
              ))}
            </div>
            <p className="ui-field__hint">With proofs asked, sections give the complete proof and mark it. With none, the weight goes to methods and worked exercises.</p>
          </fieldset>
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="pg-summary">Summary</label>
            <textarea id="pg-summary" className="ui-textarea" rows={3} value={exam.summary} onChange={(e) => f.set({ exam: { ...exam, summary: e.target.value } })} placeholder="Parts, length, what is allowed, how it is graded" maxLength={3000} />
            <Full value={exam.summary} max={3000} />
          </div>
          {f.missingTitle && <p className="ui-field__hint su-bad">Every item needs a title.</p>}
        </>
      )}

      <ConfirmDialog
        open={confirmRead}
        title="Read the program again"
        message="The list and the exam format below are replaced by a fresh reading, including your edits. Items whose title stays the same keep their key, so sections that use them stay linked."
        confirmLabel="Read again"
        onClose={() => setConfirmRead(false)}
        onConfirm={() => { setConfirmRead(false); f.read.mutate(draft); }}
      />
      <ConfirmDialog
        open={confirmRemove}
        title="Remove the course program"
        message="The book goes back to planning from the sources alone. Sections keep their text. The links between sections and program items are dropped the next time you save the outline."
        confirmLabel="Remove program"
        danger
        busy={f.remove.isPending}
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => f.remove.mutate(draft, { onSettled: () => setConfirmRemove(false) })}
      />
    </div>
  );
}
