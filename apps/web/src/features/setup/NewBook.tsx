// New book: the questions of the course on one screen, everything else in one fold that already has defaults.
import { useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../../lib/api';
import { qk } from '../../lib/queries';
import { useDocumentTitle } from '../../lib/hooks';
import { useToast } from '../../components/Toast';
import { Fold, NextBlock, StepHead } from '../../components/Path';
import { useRouteLabel } from '../sources/data';
import { modelsPhrase } from '../sources/model';
import { NEW_DRAFT, problemsOf, validUrl, valuesOf, type Draft } from './form';
import { AboutFields, ApprovalFields, AreaField, ContentFields, ExamFields, LanguageField, PracticeFields, ReaderFields, Full, SubjectField, TitleField, UsageFields, formOf } from './fields';
import './setup.css';

/** What New book hands to Setup when the book was created and its course program was not saved. */
export interface Carried { program: { text: string; url: string }; error: string }

/** The lines of New book that sit inside "More options": a problem in one opens it. */
const IN_MORE = new Set(['about', 'readers', 'content', 'practice', 'approvals', 'usage', 'program-url']);

export default function NewBook() {
  useDocumentTitle('New book');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const model = modelsPhrase([useRouteLabel('planner')]) || 'the AI model';
  const [draft, setDraft] = useState<Draft>(NEW_DRAFT);
  const f = formOf(draft, setDraft);
  const [program, setProgram] = useState({ text: '', url: '' });
  const [more, setMore] = useState(false);
  // Problems are named only once Create was pressed; a number field says its own at once.
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urlBad = program.url.trim() !== '' && !validUrl(program.url.trim());
  const problems = [...problemsOf(draft), ...(urlBad ? [{ line: 'program-url', control: 'su-program-url', message: 'Fix the course guide address.' }] : [])];

  // Set from the first Create until the request fails, so a double click or a second Enter makes one book only. A ref,
  // because both can arrive before the pending state has rendered.
  const creating = useRef(false);
  const create = useMutation({
    mutationFn: async () => {
      const book = await api('POST /api/projects', { body: valuesOf(draft) });
      const text = program.text;
      const url = program.url.trim();
      if (!text.trim() && !url) return { book, failed: null };
      // The book exists now: a failure here must not lose what was pasted, so it travels to the book's Setup.
      try {
        await api('PUT /api/projects/:id/program', { params: { id: book.id }, body: { text, url: url || null, read: false } });
        return { book, failed: null };
      } catch (e) {
        return { book, failed: { program: { text, url }, error: errorText(e) } satisfies Carried };
      }
    },
    onSuccess: ({ book, failed }) => {
      void qc.invalidateQueries({ queryKey: qk.projects });
      toast('Book created');
      // The new book takes the place of the New book form in the history, so Back goes to where the author was before and
      // cannot offer the filled form again.
      if (failed) navigate(`/books/${book.id}/settings`, { replace: true, state: failed });
      else navigate(`/books/${book.id}/sources`, { replace: true });
    },
    onError: (e) => { creating.current = false; setError(errorText(e)); },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (creating.current) return;
    setTried(true);
    const first = problems[0];
    if (first) {
      if (IN_MORE.has(first.line)) setMore(true);
      requestAnimationFrame(() => document.getElementById(first.control)?.focus());
      return;
    }
    creating.current = true;
    create.mutate();
  };

  return (
    <form className="ui-page ui-page--narrow su-form" onSubmit={submit} noValidate>
      <StepHead step="setup" title="New book" lede="Tell the builder which course this book is for." />

      <TitleField f={f} autoFocus />
      <div className="su-two">
        <SubjectField f={f} />
        <LanguageField f={f} />
      </div>
      <AreaField f={f} />
      <ExamFields f={f} />
      <div className="ui-field">
        <label className="ui-field__label" htmlFor="su-program-text">Course program (optional)</label>
        <textarea id="su-program-text" className="ui-textarea su-program-text" rows={6} value={program.text} onChange={(e) => setProgram((p) => ({ ...p, text: e.target.value }))} aria-describedby="su-program-hint" maxLength={60_000} />
        <Full value={program.text} max={60_000} />
        <p id="su-program-hint" className="ui-field__hint">Paste the syllabus or the list of exam topics. The outline follows it, and the finished book is checked against it. When you click Map topics, it is sent to {model}. You can also add it later in Setup.</p>
      </div>

      <div className="su-more">
        <Fold title="More options" meta="Authors, file name, readers, figures, practice, approvals and AI usage. Each has a default you can leave." level={2} open={more} onToggle={setMore}>
          <h3 className="su-subhead">About the book</h3>
          <AboutFields f={f} />
          <div className="ui-field">
            <label className="ui-field__label" htmlFor="su-program-url">Course guide address</label>
            <input id="su-program-url" className="ui-input" type="url" inputMode="url" value={program.url} onChange={(e) => setProgram((p) => ({ ...p, url: e.target.value }))} aria-invalid={urlBad} aria-describedby="su-program-url-hint" maxLength={2000} />
            <Full value={program.url} max={2000} />
            <span id="su-program-url-hint" className={`ui-field__hint${urlBad ? ' su-bad' : ''}`}>{urlBad ? 'Use a full address that starts with https://.' : 'Optional. The page of the course guide, read together with the course program.'}</span>
          </div>
          <h3 className="su-subhead">Readers</h3>
          <ReaderFields f={f} />
          <h3 className="su-subhead">What goes in the book</h3>
          <ContentFields f={f} />
          <h3 className="su-subhead">Practice</h3>
          <PracticeFields f={f} />
          <h3 className="su-subhead">Approvals</h3>
          <ApprovalFields f={f} />
          <h3 className="su-subhead">AI usage</h3>
          <UsageFields f={f} />
        </Fold>
      </div>

      {error && <div className="ui-banner ui-banner--danger" role="alert"><div className="ui-banner__body"><span className="ui-banner__title">The book was not created</span><span>{error}</span></div></div>}

      <NextBlock
        action={<>
          <button type="submit" className="ui-btn ui-btn--accent" disabled={create.isPending}>Create book</button>
          <button type="button" className="ui-btn" onClick={() => navigate('/')}>Cancel</button>
        </>}
      >
        <p><strong>Creating the book saves these answers on this computer.</strong> Nothing is sent to an AI model yet.</p>
        <p>Next: step 2, Sources.</p>
        {tried && problems[0] && <p className="su-bad" role="alert">{problems[0].message}</p>}
      </NextBlock>
    </form>
  );
}
