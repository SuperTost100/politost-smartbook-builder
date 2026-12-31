import { memo, useEffect, useRef } from 'react';
import { renderInlineFragment } from '@politost/content-core';
import type { QuestionList, QuestionNeed, QuestionRow } from '@smartbuilder/domain';
import { AiWorking, ChangedByAi, InQueue } from '../../components/Path';
import { DifficultyTag } from '../../reader/DifficultyTag';
import { plural } from '../../lib/format';
import { NEED_BADGE, PAGE_SIZE, questionLabel, STATUS_LABEL, STATUS_TONE } from './model';
import { statementPreview } from './preview';

// The list renders each statement's formulas once: a question that comes back into the list, or a list that renders again on
// a selection, reuses the HTML. shortcut: the cache only grows, which is a few hundred KB for a book of 1,000 questions.
// A preview without a formula is shown as text, which skips the renderer for most statements of a book copied from exams.
const previewHtml = new Map<string, string>();
const StatementPreview = memo(function StatementPreview({ statement }: { statement: string }) {
  const text = statementPreview(statement);
  if (!text) return <span className="pr-row__text"><em className="ui-muted">Empty statement</em></span>;
  if (!text.includes('$') && !text.includes('\\(')) return <span className="pr-row__text ui-serif">{text}</span>;
  let html = previewHtml.get(text);
  if (html === undefined) { html = renderInlineFragment(text); previewHtml.set(text, html); }
  return <span className="pr-row__text ui-serif" dangerouslySetInnerHTML={{ __html: html }} />;
});

/** One question on one line. `narrow` is the list beside an open question: it keeps only the marks that say what is wrong or going on. */
function Row({ q, current, narrow, hide, onOpen }: { q: QuestionRow; current: boolean; narrow: boolean; hide?: QuestionNeed; onOpen: (id: string) => void }) {
  const doing = q.busy === 'now' ? <AiWorking /> : q.busy === 'queued' ? <InQueue /> : null;
  return (
    <li>
      <button type="button" className="pr-row" data-qid={q.id} aria-current={current || undefined} onClick={() => onOpen(q.id)}>
        <span className="ui-mono pr-row__id" title={questionLabel(q)}>{questionLabel(q)}</span>
        <StatementPreview statement={q.statement} />
        <span className="pr-row__tags">
          {doing}
          {q.changedByAi && <ChangedByAi />}
          {!narrow && <span className={`ui-badge${STATUS_TONE[q.status]}`}>{STATUS_LABEL[q.status]}</span>}
          {!narrow && <span className="ui-badge">{q.origin}</span>}
          {!narrow && <DifficultyTag level={q.difficulty} />}
          {q.needs.filter((n) => n !== hide).map((n) => <span key={n} className="ui-badge ui-badge--warning">{NEED_BADGE[n]}</span>)}
        </span>
      </button>
    </li>
  );
}

/** `hide` is the reason the whole list is filtered by, which the narrow list doesn't repeat on every row. */
export function Rows({ list, openId = null, narrow = false, hide, onOpen }: { list: QuestionList | undefined; openId?: string | null; narrow?: boolean; hide?: QuestionNeed; onOpen: (id: string) => void }) {
  const ul = useRef<HTMLUListElement>(null);
  // The list beside a question scrolls on its own, so the open row is brought into view without moving the page.
  useEffect(() => {
    const box = ul.current;
    const row = narrow ? box?.querySelector<HTMLElement>('[aria-current]') : null;
    if (!box || !row) return;
    const a = box.getBoundingClientRect(), b = row.getBoundingClientRect();
    if (b.top < a.top || b.bottom > a.bottom) box.scrollTop += b.top - a.top - (a.height - b.height) / 2;
  }, [narrow, openId, list]);
  if (!list) return <div className="ui-skeleton pr-rows__wait" aria-label="Loading questions" />;
  return <ul className="pr-rows" ref={ul}>{list.items.map((q) => <Row key={q.id} q={q} current={q.id === openId} narrow={narrow} hide={hide} onOpen={onOpen} />)}</ul>;
}

export function Pager({ total, page, onPage }: { total: number; page: number; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages === 1) return null;
  const go = (to: number) => { if (to >= 1 && to <= pages) onPage(to); };
  return (
    <nav className="pr-pager" aria-label="Pages of the list">
      <span className="pr-pager__range">{(page - 1) * PAGE_SIZE + 1} to {Math.min(total, page * PAGE_SIZE)} of {plural(total, 'question')}</span>
      {/* aria-disabled, not disabled: the button pressed keeps keyboard focus on the last page. */}
      <button type="button" className="ui-btn ui-btn--sm" aria-disabled={page <= 1 || undefined} onClick={() => go(page - 1)}>Previous</button>
      <span className="pr-pager__at">Page {page} of {pages}</span>
      <button type="button" className="ui-btn ui-btn--sm" aria-disabled={page >= pages || undefined} onClick={() => go(page + 1)}>Next</button>
    </nav>
  );
}
