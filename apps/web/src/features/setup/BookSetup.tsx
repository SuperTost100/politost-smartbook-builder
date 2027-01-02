// Setup of a book: one line per group with its current values, the fields when the line opens. The form lives here, so a
// line that closes or another that opens loses nothing.
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useBlocker, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../../lib/api';
import { qk, useProject } from '../../lib/queries';
import { useDocumentTitle } from '../../lib/hooks';
import { useToast } from '../../components/Toast';
import { ConfirmDialog, Dialog } from '../../components/Dialog';
import { AiWorking, Fold, NextBlock, StepHead } from '../../components/Path';
import NewBook, { type Carried } from './NewBook';
import { ProgramFields, useProgramForm } from './ProgramCard';
import {
  FIELD_LABEL, NEW_DRAFT, changedFields, changedLines, compareStored, draftFrom, fillDraft, keysOf, lineSummary, problemsOf, programSummary, setupValues, shown,
  valuesOf, withFields, withoutFields, type Draft, type LineId, type Problem, type SetupPatch, type SetupValues, type StaleField,
} from './form';
import {
  AboutFields, ApprovalFields, AreaField, ContentFields, ExamFields, LanguageField, PracticeFields, ReaderFields, SubjectField, TitleField, UsageFields, formOf,
} from './fields';
import './setup.css';

/** `/new` and `/books/:id/settings`. Each book keeps its own form. */
export default function BookSetup() {
  const { id } = useParams();
  return id ? <Setup key={id} pid={id} /> : <NewBook key="new" />;
}

function Setup({ pid }: { pid: string }) {
  useDocumentTitle('Setup');
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const project = useProject(pid);
  const carried = location.state as Carried | null;

  const [draft, setDraft] = useState<Draft>(NEW_DRAFT);
  const f = formOf(draft, setDraft);
  // The book as this form loaded or saved it: a save sends only what differs from it.
  const [loaded, setLoaded] = useState<SetupValues | null>(null);
  const program = useProgramForm(pid, carried?.program);
  const [open, setOpen] = useState<ReadonlySet<LineId>>(() => new Set(carried?.program ? ['program'] : []));
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  // Fields saved elsewhere since this form loaded that the form changed too. The save waits for the author's choice.
  const [conflict, setConflict] = useState<{ fields: StaleField[]; stored: SetupValues; patch: SetupPatch } | null>(null);

  useEffect(() => {
    // A refetch on its way is waited for, so the form never loads a book older than the last save.
    const p = project.isFetching ? undefined : project.data;
    if (!p || loaded) return;
    const values = setupValues(p);
    setLoaded(values);
    setDraft(draftFrom(values));
  }, [project.data, project.isFetching, loaded]);

  const current = valuesOf(draft);
  const lines = loaded ? changedLines(loaded, draft) : [];
  const unsaved = lines.length > 0 || program.dirty;
  const problems: Problem[] = [...problemsOf(draft), ...program.problems];

  const save = useMutation({
    mutationFn: async (patch: SetupPatch) => {
      if (keysOf(patch).length) {
        const p = await api('PATCH /api/projects/:id', { params: { id: pid }, body: patch });
        // The sent fields take the saved values as their baseline. The others keep theirs, so a value another tab saved
        // meanwhile is still caught by the check.
        setLoaded((b) => withFields(b!, setupValues(p), keysOf(patch)));
        void qc.invalidateQueries({ queryKey: qk.projects });
        void qc.invalidateQueries({ queryKey: qk.project(pid) });
      }
      try { await program.save(); }
      catch (e) { throw new Error(`The course program was not saved. ${errorText(e)}`); }
    },
    onSuccess: () => {
      toast('Setup saved');
      setTried(false);
      // What New book carried over is saved: a reload must not bring it back.
      if (carried) navigate(location.pathname, { replace: true, state: null });
    },
    onError: (e) => setError(errorText(e)),
  });

  // Before an edit is saved, the form reads the stored book: a field this form changed that another tab saved since it loaded
  // is not overwritten without asking, and the other fields saved since are taken over.
  // shortcut: the check and the save are two requests, so a save landing between them is not caught; fine for one author.
  const check = useMutation({
    // `sent` is the form as submitted: the patch is made from it, and a field typed into after that keeps its text.
    mutationFn: (_sent: SetupValues) => api('GET /api/projects/:id', { params: { id: pid } }),
    onSuccess: (p, sent) => {
      const patch = changedFields(loaded!, sent);
      const stored = setupValues(p);
      const { stale, settled, refreshed } = compareStored(loaded!, stored, patch);
      setDraft((d) => fillDraft(d, stored, refreshed, sent));
      // A field another tab already saved with the author's value is neither asked about nor sent.
      setLoaded(withFields(loaded!, stored, [...refreshed, ...settled]));
      const toSend = withoutFields(patch, settled);
      if (stale.length) setConflict({ fields: stale, stored, patch: toSend });
      else save.mutate(toSend);
    },
    onError: (e) => setError(errorText(e)),
  });
  const busy = check.isPending || save.isPending;
  // The error of a save stopped by a program removed or saved elsewhere goes once the author has chosen what to do.
  useEffect(() => { if (!program.removed && !program.changed) setError(null); }, [program.removed, program.changed]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    // Save stays enabled while the stored book is read, so it keeps focus and gets it back when the dialog closes.
    if (!loaded || busy || program.writing || !unsaved) return;
    setTried(true);
    const first = problems[0];
    if (first) {
      // A field with an error may sit in a closed line: it opens, and the field takes the focus.
      setOpen((s) => new Set([...s, first.line]));
      requestAnimationFrame(() => document.getElementById(first.control)?.focus());
      return;
    }
    if (keysOf(changedFields(loaded, current)).length) check.mutate(current);
    else save.mutate({});
  };
  const keepMine = () => { const c = conflict!; setConflict(null); save.mutate(c.patch); };
  const reload = () => {
    const c = conflict!;
    setConflict(null);
    const keys = c.fields.map((x) => x.key);
    setDraft((d) => fillDraft(d, c.stored, keys));
    setLoaded((b) => withFields(b!, c.stored, keys));
  };
  const discard = () => { setDraft(draftFrom(loaded!)); program.discard(); setError(null); setTried(false); };

  // Leaving with changes not saved asks first. Another line, another query or the same page is not leaving.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => unsaved && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  if (project.error) return <div className="ui-page ui-page--narrow"><div className="ui-banner ui-banner--danger" role="alert">{errorText(project.error)}</div></div>;
  if (!loaded) return <div className="ui-page ui-page--narrow"><div className="ui-skeleton" style={{ height: 300 }} /></div>;

  const atStart = project.data?.stage === 'sources' || project.data?.stage === 'mapping';
  const toggle = (line: LineId) => (on: boolean) => setOpen((s) => { const next = new Set(s); if (on) next.add(line); else next.delete(line); return next; });
  const badge = (line: LineId) => {
    if (tried && problems.some((p) => p.line === line)) return <span className="ui-badge ui-badge--danger">Needs a fix</span>;
    if (line === 'program' ? program.dirty : lines.includes(line)) return <span className="ui-badge ui-badge--warning">Unsaved changes</span>;
    if (line === 'program' && program.parsing) return <AiWorking />;
    return undefined;
  };
  const line = (id: LineId, title: string, meta: ReactNode, children: ReactNode) => (
    <Fold key={id} id={`su-line-${id}`} title={title} meta={meta} badge={badge(id)} open={open.has(id)} onToggle={toggle(id)}>{children}</Fold>
  );
  const summary = (id: Exclude<LineId, 'program'>) => lineSummary(id, current);
  const programMeta = program.error ? 'Could not be loaded' : program.loading ? 'Loading…' : !program.program && program.dirty ? 'Not saved yet' : programSummary(program.program);

  return (
    <form className="ui-page ui-page--narrow su-form" onSubmit={submit} noValidate>
      <StepHead step="setup" lede="What the builder knows about this course. Open a line to change it." />
      {carried && program.dirty && (
        <div className="ui-banner ui-banner--danger" role="alert">
          <div className="ui-banner__body">
            <span className="ui-banner__title">The book was created, but its course program was not saved</span>
            <span>{carried.error} The text is in the Course program line below. Press Save changes to try again.</span>
          </div>
        </div>
      )}

      <section className="ui-card su-group" aria-labelledby="su-six">
        <h2 id="su-six" className="ui-panel-title su-group__title">The six answers</h2>
        {line('title', 'Title', summary('title'), <TitleField f={f} bare />)}
        {line('subject', 'Course or module', summary('subject'), <SubjectField f={f} bare />)}
        {line('language', 'Book language', summary('language'), <LanguageField f={f} bare />)}
        {line('area', 'Kind of course', summary('area'), <AreaField f={f} bare />)}
        {line('exam', 'How the exam works', summary('exam'), <ExamFields f={f} bare />)}
        {line('program', 'Course program', programMeta, <ProgramFields f={program} busy={busy} />)}
      </section>

      <section className="ui-card su-group" aria-labelledby="su-more">
        <h2 id="su-more" className="ui-panel-title su-group__title">More options</h2>
        {line('about', 'About the book', summary('about'), <AboutFields f={f} />)}
        {line('readers', 'Readers', summary('readers'), <ReaderFields f={f} />)}
        {line('content', 'What goes in the book', summary('content'), <ContentFields f={f} />)}
        {line('practice', 'Practice', summary('practice'), <PracticeFields f={f} />)}
        {line('approvals', 'Approvals', summary('approvals'), <ApprovalFields f={f} />)}
        {line('usage', 'AI usage', summary('usage'), <UsageFields f={f} />)}
      </section>

      {error && <div className="ui-banner ui-banner--danger" role="alert"><div className="ui-banner__body"><span className="ui-banner__title">Setup was not saved</span><span>{error} Your changes are still here.</span></div></div>}

      <NextBlock
        action={unsaved || !atStart ? <>
          <button type="submit" className="ui-btn ui-btn--accent" disabled={!unsaved || save.isPending || program.writing}>Save changes</button>
          {unsaved && <button type="button" className="ui-btn" disabled={busy || program.writing} onClick={discard}>Discard changes</button>}
        </> : <Link className="ui-btn ui-btn--accent" to={`/books/${pid}/sources`}>Go to Sources</Link>}
      >
        {unsaved || !atStart ? (
          <p><strong>{unsaved ? 'You have unsaved changes.' : 'Setup is done.'}</strong> Changes apply to everything written after you save them. What is already written stays as it is.</p>
        ) : (
          <p><strong>Setup is done.</strong> Next: step 2, Sources.</p>
        )}
        {tried && problems[0] && <p className="su-bad" role="alert">{problems[0].message}</p>}
      </NextBlock>

      <Dialog
        open={!!conflict}
        onClose={() => setConflict(null)}
        title={conflict?.fields.length === 1 ? 'This field was saved elsewhere' : 'These fields were saved elsewhere'}
        footer={
          <>
            <button type="button" className="ui-btn" onClick={() => setConflict(null)}>Cancel</button>
            <button type="button" className="ui-btn" onClick={reload}>Reload</button>
            <button type="button" className="ui-btn ui-btn--accent" onClick={keepMine}>Keep mine</button>
          </>
        }
      >
        {conflict?.fields.length === 1
          ? <p>Another tab or window saved this field after you opened Setup. Keep mine saves your value over the saved one. Reload puts the saved value in the form and keeps your other changes.</p>
          : <p>Another tab or window saved these fields after you opened Setup. Keep mine saves your values over the saved ones. Reload puts the saved values in the form and keeps your other changes.</p>}
        <div className="ui-table-wrap">
          <table className="ui-table su-conflict">
            <thead><tr><th>Field</th><th>Saved now</th><th>Yours</th></tr></thead>
            <tbody>
              {conflict?.fields.map((x) => <tr key={x.key}><th scope="row">{FIELD_LABEL[x.key]}</th><td className="ui-wrap">{shown(x.key, x.stored)}</td><td className="ui-wrap">{shown(x.key, x.mine)}</td></tr>)}
            </tbody>
          </table>
        </div>
      </Dialog>

      <ConfirmDialog
        open={blocker.state === 'blocked'}
        title="Leave without saving?"
        message="Your changes to Setup are not saved. If you leave now, they are lost."
        confirmLabel="Leave"
        cancelLabel="Stay"
        danger
        onClose={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()}
      />
    </form>
  );
}
