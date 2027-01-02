import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { ProjectSummary, SourcesState } from '@smartbuilder/domain';
import { api, errorText } from '../../lib/api';
import { qk, useProgram } from '../../lib/queries';
import { useFocusWhenLost } from '../../lib/hooks';
import { NextBlock, ProgressBar } from '../../components/Path';
import { useToast } from '../../components/Toast';
import { useEvidenceMode, useReading, useRouteLabel } from './data';
import { count, filesPhrase, inBook, isExtracting, listAnd, modelsPhrase, nextStep, onward, ownedByLink, pagesPhrase, programWaits, readLine, runState, totals, unreadOf, type Row } from './model';

/** The block at the end of the screen: where things stand and the one next action, with what it sends before the click. */
export function NextStep({ pid, files, rows, state, project }: { pid: string; files: Row[]; rows: Row[]; state: SourcesState; project: ProjectSummary | undefined }) {
  const toast = useToast();
  const qc = useQueryClient();
  const t = totals(files, rows);
  const run = state.mapRun;
  const step = nextStep({
    files: files.length, included: t.files, extracting: t.extracting, reading: t.reading + t.links.reading,
    unread: t.unread.pages + t.links.toOpen, topics: !!state.topics, outdated: project?.topicsOutdated === true, mapRun: run?.status ?? null,
  });
  // Read and Map topics give way to what they started.
  const started = useRef<HTMLParagraphElement>(null);
  useFocusWhenLost(started, step);
  const offersMap = step === 'unread' || step === 'map' || step === 'mapped' || step === 'outdated' || step === 'failed';
  const program = useProgram(offersMap ? pid : undefined).data;
  const evidence = useEvidenceMode();
  const vision = useRouteLabel('vision');
  const editor = useRouteLabel('editor');
  const bulk = useRouteLabel('bulk');
  const planner = useRouteLabel('planner');
  const reading = useReading(pid);
  const map = useMutation({
    mutationFn: () => api('POST /api/projects/:id/runs', { params: { id: pid }, body: { kind: 'prepare' } }),
    onSuccess: () => { for (const queryKey of [qk.sourcesState(pid), qk.runs(pid), qk.project(pid)]) void qc.invalidateQueries({ queryKey }); },
    onError: (e) => toast(errorText(e), { tone: 'danger' }),
  });

  const book = files.filter((x) => inBook(x.r));
  // The linked pages Map topics sends, counted with the service's rule: a page of a deck left out stays out.
  const linkedPages = rows.filter((x) => ownedByLink(x.r) && inBook(x.r)).length;
  const sent = listAnd([filesPhrase(book), linkedPages ? count(linkedPages, 'linked page') : '']);
  const models = modelsPhrase([editor, bulk]) || 'the AI models';
  const sends = (evidence === 'notebooklm'
    ? `It sends their text to ${models}, and uploads the files to NotebookLM.`
    : evidence === 'local'
      ? `It sends their text to ${models}. Evidence is searched on this computer, so nothing goes to NotebookLM.`
      : `It sends their text to ${models}, and the files to NotebookLM if evidence is read there.`)
    + (programWaits(program) ? ` It also sends the course program you saved with the book to ${modelsPhrase([planner]) || 'the AI model'}.` : '');
  const line = readLine(t, files);
  const starting = <><span className="ui-spinner" />Starting…</>;
  const mapButton = (label: string, accent: boolean) => (
    <button type="button" className={`ui-btn${accent ? ' ui-btn--accent' : ''}`} disabled={map.isPending} onClick={() => map.mutate()}>{map.isPending ? starting : label}</button>
  );
  const to = onward(project?.stage);
  const goOn = (accent: boolean) => <Link className={`ui-btn${accent ? ' ui-btn--accent' : ''}`} to={`/books/${pid}/${to.path}`}>Go to {to.name}</Link>;
  const openJob = run && <Link className="ui-btn" to={`/books/${pid}/run/${run.id}`}>Open the job</Link>;

  switch (step) {
    case 'empty':
      return <NextBlock><p><strong>No material yet.</strong> This step goes on when the first file is added.</p></NextBlock>;
    case 'left-out':
      return <NextBlock><p><strong>Every file is left out of the book.</strong> Include at least one to read it and map its topics.</p></NextBlock>;
    case 'extracting':
      return <NextBlock><p role="status"><span className="ui-spinner" /> <strong>Reading the text of {count(t.extracting, 'file')} on this computer.</strong> The next step appears when it has finished.</p></NextBlock>;
    case 'reading': {
      const what = listAnd([t.reading ? pagesPhrase(rows.filter((x) => x.s.reading).map((x) => ({ slides: x.r.slides, n: x.s.reading }))) : '', t.links.reading ? count(t.links.reading, 'link') : '']);
      return (
        <NextBlock action={<button type="button" className="ui-btn ui-btn--accent" disabled>Reading</button>}>
          <p role="status" ref={started} tabIndex={-1}><strong>Reading {what}.</strong> You can leave this page, and the reading goes on.</p>
        </NextBlock>
      );
    }
    case 'unread': {
      const unread = rows.filter((x) => inBook(x.r) && x.s.image.length + x.s.garbled.length > 0);
      const toOpen = t.links.toOpen;
      const pagesText = pagesPhrase(unread.map((x) => ({ slides: x.r.slides, n: unreadOf(x.s).length })));
      const phrase = listAnd([pagesText, toOpen ? count(toOpen, 'link') : '']);
      const one = t.unread.pages + toOpen === 1;
      // Nothing has been sent anywhere yet: no page read by a model, no link opened, no job.
      const untouched = !run && t.failed.pages === 0 && t.links.read + t.links.failed + t.links.choice === 0 && rows.every((x) => !x.r.pagesTranscribed);
      const readSends = listAnd([
        t.unread.pages ? `sends the images of ${pagesText} to ${modelsPhrase([vision]) || 'the vision model'}` : '',
        toOpen ? `opens the ${count(toOpen, 'ticked link')}` : '',
      ]);
      const all = () => reading.mutate({
        pages: unread.map((x) => ({ rid: x.r.id, idx: unreadOf(x.s) })),
        linksOf: book.filter((x) => x.s.links.toOpen > 0).map((x) => x.r.id),
      });
      return (
        <NextBlock action={<>
          <button type="button" className="ui-btn ui-btn--accent" disabled={reading.isPending} onClick={all}>{reading.isPending ? starting : `Read ${phrase}`}</button>
          {mapButton('Map topics anyway', false)}
        </>}>
          <p><strong>{untouched ? `${filesPhrase(book)} added. Nothing has left this computer.` : `${phrase} ${one ? 'is' : 'are'} still unread.`}</strong></p>
          <p>The button {readSends}. Nothing goes to NotebookLM yet.{toOpen ? ` An address that is garbled in the PDF is read from its slide image by the same model.` : ''}</p>
          <p>Map topics anyway leaves them out. {sends}</p>
        </NextBlock>
      );
    }
    case 'map': {
      const open = t.failed.pages + t.links.failed + t.links.choice;
      return (
        <NextBlock action={mapButton('Map topics', true)}>
          <p><strong>{line || `${filesPhrase(book)} read.`}</strong></p>
          {open > 0 && <p>You can settle the {count(open, 'open point')} above now or after Map topics.</p>}
          <p>Map topics lists the topics of the course from every included source. {sends}</p>
        </NextBlock>
      );
    }
    case 'mapping': {
      const name = run!.title ?? 'Map topics';
      const s = runState(name, run!);
      const progress = run!.progress;
      return (
        <NextBlock action={<>
          <button type="button" className="ui-btn ui-btn--accent" disabled>{s.title.slice(0, -1)}</button>
          {openJob}
        </>}>
          <p role="status" ref={started} tabIndex={-1}><strong>{s.title}</strong> {s.detail ?? `It reads ${sent}.`}</p>
          {s.moving && progress && progress.total > 0 && <ProgressBar done={progress.done} total={progress.total} label={name} />}
        </NextBlock>
      );
    }
    case 'failed':
      return (
        <NextBlock action={<>{mapButton('Map topics again', true)}{openJob}{state.topics && goOn(false)}</>}>
          <p><strong>Map topics {run!.status === 'failed' ? 'failed' : 'was cancelled'}.</strong> The job page shows which step stopped and why.</p>
          {line && <p>{line}</p>}
          <p>Map topics again reads the sources as they are now. {sends}</p>
        </NextBlock>
      );
    case 'outdated':
      return (
        <NextBlock action={<>{mapButton('Map topics again', true)}{goOn(false)}</>}>
          <p><strong>The topics are out of date.</strong> The sources changed after Map topics found these {count(state.topics!.count, 'topic')}.</p>
          {line && <p>{line}</p>}
          <p>Map topics again reads the sources as they are now. {sends}</p>
        </NextBlock>
      );
    case 'mapped': {
      const needs = rows.filter((x) => x.s.needsYou).length;
      const extracting = rows.filter((x) => isExtracting(x.r)).length;
      return (
        <NextBlock action={<>{goOn(true)}{mapButton('Map topics again', false)}</>}>
          <p><strong>{sent} {book.length + linkedPages === 1 ? 'is' : 'are'} in and the topics are mapped.</strong>
            {needs > 0 && ` ${count(needs, 'file still needs', 'files still need')} you. You can settle ${needs === 1 ? 'it' : 'them'} now or leave ${needs === 1 ? 'it' : 'them'}, because the book is written from the pages that were read.`}
          </p>
          {extracting > 0 && <p role="status">Reading the text of {count(extracting, 'file')} on this computer.</p>}
          {t.reading + t.links.reading > 0 && <p role="status">Reading {listAnd([t.reading ? count(t.reading, 'page') : '', t.links.reading ? count(t.links.reading, 'link') : ''])} now.</p>}
          <p>Next: step {to.step}, {to.name}.</p>
          <p className="ui-muted">Map topics again reads the sources as they are now. {sends}</p>
        </NextBlock>
      );
    }
  }
}
