import { Link } from 'react-router-dom';
import './write-switch.css';

/** The two halves of Write: the text by chapter, and the questions. */
export function WriteSwitch({ pid, view, questions }: { pid: string; view: 'chapters' | 'questions'; questions?: number }) {
  return (
    <nav className="ui-tabs wr-switch" aria-label="Write">
      <Link className="ui-tab" to={`/books/${pid}/manuscript`} aria-current={view === 'chapters' ? 'page' : undefined}>Chapters</Link>
      <Link className="ui-tab" to={`/books/${pid}/practice`} aria-current={view === 'questions' ? 'page' : undefined}>Questions{questions === undefined ? '' : ` (${questions})`}</Link>
    </nav>
  );
}
