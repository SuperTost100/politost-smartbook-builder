import { useId, useState, type ReactNode } from 'react';
import { STEPS, STEP_LABEL, type StepId } from '@smartbuilder/domain';
import { useBookId } from '../lib/hooks';
import { useProject } from '../lib/queries';
import { waitsForAuthor } from '../lib/stage';
import { Icon } from './Icon';
import './path.css';

/** The head of a step's screen: "Step 5 of 6", the name (or `title`, as in "New book"), one line that says what the screen is for, and its switch or actions on the right. */
export function StepHead({ step, title, lede, children }: { step: StepId; title?: string; lede: string; children?: ReactNode }) {
  return (
    <div className="ui-page__head">
      <div>
        <p className="pt-stepno">Step {STEPS.indexOf(step) + 1} of {STEPS.length}</p>
        <h1 className="ui-screen-title">{title ?? STEP_LABEL[step]}</h1>
        <p className="ui-lede">{lede}</p>
      </div>
      {children && <div className="ui-page__actions">{children}</div>}
    </div>
  );
}

/**
 * The block that ends every screen of a book: where things stand and the one next action. `children` is the text, the first
 * sentence in <strong>; `action` holds the one filled button and, after it, at most two plain ones.
 */
export function NextBlock({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <section className="pt-next" aria-label="Next action">
      <div className="pt-next__text">{children}</div>
      {action && <div className="pt-next__actions">{action}</div>}
    </section>
  );
}

/** Whether something is open. It opens each time `openFor` takes a new value, also after it was closed, and stays closed once closed. */
export function useOpenFor(openFor: string | null | undefined, initial = false) {
  const [open, setOpen] = useState(initial || !!openFor);
  const [last, setLast] = useState(openFor);
  if (openFor !== last) { setLast(openFor); if (openFor) setOpen(true); }
  return [open, setOpen] as const;
}

/** One line that opens in place. The content is mounted only while it is open, so a query inside it runs when the author opens the line. */
export function Fold({ title, meta, badge, children, defaultOpen = false, openFor, open: controlled, onToggle, id, level = 3 }: {
  title: ReactNode; meta?: ReactNode; badge?: ReactNode; children: ReactNode; defaultOpen?: boolean; openFor?: string | null; open?: boolean; onToggle?: (open: boolean) => void; id?: string; level?: 2 | 3 | 4;
}) {
  const [own, setOwn] = useOpenFor(openFor, defaultOpen);
  const open = controlled ?? own;
  const body = useId();
  const Heading = `h${level}` as 'h3';
  return (
    <section className={`pt-fold${open ? ' is-open' : ''}`} id={id}>
      <Heading className="pt-fold__head">
        <button type="button" className="pt-fold__btn" aria-expanded={open} aria-controls={open ? body : undefined} onClick={() => { setOwn(!open); onToggle?.(!open); }}>
          <Icon name={open ? 'chevron-down' : 'chevron-right'} size={16} />
          <span className="pt-fold__title">{title}</span>
          {badge}
          {meta && <span className="pt-fold__meta">{meta}</span>}
        </button>
      </Heading>
      {open && <div className="pt-fold__body" id={body}>{children}</div>}
    </section>
  );
}

/** The states with one name on every screen. */
export function AiWorking({ children }: { children?: ReactNode }) {
  return <span className="ui-badge ui-badge--accent"><span className="ui-spinner" aria-hidden="true" />{children ?? 'AI working'}</span>;
}
/** What a job has not started yet. While the job waits for the author, so does everything left in it. */
export function InQueue() {
  const run = useProject(useBookId()).data?.activeRun;
  return run && waitsForAuthor(run) ? <WaitsForYou /> : <span className="ui-badge pt-queued">in the queue</span>;
}
export const WaitsForYou = ({ children }: { children?: ReactNode }) => <span className="ui-badge ui-badge--warning">{children ?? 'Waits for you'}</span>;
export const ChangedByAi = () => <span className="ui-badge ui-badge--info">Changed by AI</span>;

/** Done out of total, with the value in words for screen readers. */
export function ProgressBar({ done, total, label }: { done: number; total: number; label: string }) {
  return (
    <div className="pt-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={`${done} of ${total}`}>
      <span style={{ width: `${total ? Math.min(100, (100 * done) / total) : 0}%` }} />
    </div>
  );
}
