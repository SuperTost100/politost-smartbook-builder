import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { OutlineChapter, OutlineSection, ProgramItem, Resource, Topic } from '@smartbuilder/domain';
import { chapterMeta, mergeSections, move, newSection, sectionSources, type SourceStanding } from '../../lib/outline';
import { newId, slugify } from '../../lib/format';
import { Icon } from '../../components/Icon';
import { Fold } from '../../components/Path';
import { listAnd, unitOf } from '../sources/model';
import { focusLater, Lines, onReorderKey, ProgramPicker, TopicPicker } from './fields';

/** What every row needs to know about the book. */
export interface OutlineContext {
  pid: string;
  topics: Topic[];
  topicById: Map<string, Topic>;
  /** Sources the book uses, in the order of Sources. */
  resources: Resource[];
  programItems: ProgramItem[];
  /** False until the program has loaded once: before that every assigned item would look removed. */
  programKnown: boolean;
  /** Most sections teach an item of the program, so one without any is worth a note. A program added after the outline is linked nowhere yet. */
  programLinked: boolean;
  /** Null until the sources and the topics are known. */
  standing: SourceStanding | null;
  /** The id of the chapter or section whose fields are open. */
  editing: string | null;
  setEditing: (id: string | null) => void;
  /** True while an approved outline is only shown. */
  readOnly: boolean;
  allowOutside: (ids: string[], allow?: boolean) => void;
  /** `from` is the card the button is in, which decides where focus goes. */
  remove: (ids: string[], from?: 'standing') => void;
  /** Moves focus on when a choice was made and its buttons are gone. */
  chosen: (ids: string[], from?: 'standing') => void;
}

const DEPTH: Record<OutlineSection['depth'], string> = { brief: 'Brief', standard: 'Standard', deep: 'Deep' };
const num = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** The three choices for sections no source covers. `all` names them when the buttons stand for more than one. */
export function SourceChoice({ ctx, ids, removeLabel, small, them, from }: { ctx: OutlineContext; ids: string[]; removeLabel: string; small?: boolean; them?: boolean; from?: 'standing' }) {
  const cls = `ui-btn${small ? ' ui-btn--sm' : ''}`;
  const more = them ? ' for them' : '';
  return (
    <div className="ui-row">
      <Link className={cls} to={`/books/${ctx.pid}/sources`}>Add sources{more}</Link>
      <button type="button" className={cls} onClick={() => { ctx.allowOutside(ids); ctx.chosen(ids, from); }}>Allow outside material{more}</button>
      <button type="button" className={cls} onClick={() => ctx.remove(ids, from)}>{removeLabel}</button>
    </div>
  );
}

export function ChapterFold({ ctx, chapter, index, count, open, onToggle, takenSlugs, onChange, onMove, onDelete }: {
  ctx: OutlineContext; chapter: OutlineChapter; index: number; count: number; open: boolean; onToggle: (open: boolean) => void; takenSlugs: string[];
  onChange: (c: OutlineChapter) => void; onMove: (d: -1 | 1) => void; onDelete: () => void;
}) {
  const { standing, readOnly } = ctx;
  const n = index + 1;
  const openIds = standing ? chapter.sections.filter((s) => standing.open.has(s.id)).map((s) => s.id) : [];
  const whole = openIds.length === chapter.sections.filter((s) => s.role !== 'exam-guide').length;
  const setSections = (sections: OutlineSection[]) => onChange({ ...chapter, sections });
  const add = () => { const s = newSection(); setSections([...chapter.sections, s]); ctx.setEditing(s.id); focusLater(`ol-sec-${s.id}`); };
  const editing = ctx.editing === chapter.id && !readOnly;

  const retitle = (title: string) => {
    // The short name follows the title until the author writes one, and never repeats another chapter's.
    const auto = chapter.slug === '' || chapter.slug.replace(/-\d+$/, '') === slugify(chapter.title) || chapter.slug === slugify(chapter.title);
    let slug = auto ? slugify(title) || `chapter-${n}` : chapter.slug;
    for (let k = 2; auto && takenSlugs.includes(slug); k++) slug = `${slugify(title) || `chapter-${n}`}-${k}`;
    onChange({ ...chapter, title, slug });
  };

  return (
    <Fold
      id={`ol-chapter-${chapter.id}`}
      open={open}
      onToggle={onToggle}
      title={<span className="ol-fold-title"><span className="ol-fold-num">{n}</span> <span>{chapter.title || 'Untitled chapter'}</span></span>}
      meta={standing ? <>{chapterMeta(chapter, standing)}{openIds.length > 0 && <span className="ui-badge ui-badge--warning ol-nosource">No source</span>}</> : num(chapter.sections.length, 'section')}
    >
      {!readOnly && openIds.length > 1 && (
        <div className="ol-choice">
          <p><strong>{whole ? `These ${openIds.length} sections have no source material.` : `${openIds.length} sections here have no source material.`}</strong> {whyBare(chapter.sections.filter((s) => openIds.includes(s.id)))}</p>
          <SourceChoice ctx={ctx} ids={openIds} removeLabel={whole ? 'Remove chapter' : 'Remove them'} small />
        </div>
      )}
      {!readOnly && (editing ? (
        <div className="ol-edit">
          <div className="ui-field">
            <label className="ui-field__label" htmlFor={`ol-ch-${chapter.id}`}>Title of chapter {n}</label>
            <input id={`ol-ch-${chapter.id}`} className="ui-input" value={chapter.title} onChange={(e) => retitle(e.target.value)} onKeyDown={(e) => onReorderKey(e, onMove)} />
          </div>
          <Lines id={`ol-obj-${chapter.id}`} label="Objectives" value={chapter.objectives} onChange={(objectives) => onChange({ ...chapter, objectives })} />
          <div className="ui-field">
            <label className="ui-field__label" htmlFor={`ol-slug-${chapter.id}`}>Short name</label>
            <input id={`ol-slug-${chapter.id}`} className="ui-input ui-input--mono ol-slug" value={chapter.slug} onChange={(e) => onChange({ ...chapter, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} />
            <span className="ui-field__hint">Names the chapter’s file in the exported book.</span>
          </div>
          <div className="ui-row ol-actions">
            <button type="button" className="ui-btn ui-btn--sm" disabled={index === 0} onClick={() => onMove(-1)}><Icon name="arrow-up" />Move up</button>
            <button type="button" className="ui-btn ui-btn--sm" disabled={index === count - 1} onClick={() => onMove(1)}><Icon name="arrow-down" />Move down</button>
            <button type="button" className="ui-btn ui-btn--sm ui-btn--danger" onClick={onDelete}><Icon name="trash" />Delete chapter</button>
            <button type="button" className="ui-btn ui-btn--sm ol-done" onClick={() => ctx.setEditing(null)}>Done</button>
          </div>
        </div>
      ) : (
        <div className="ui-row">
          <button type="button" className="ui-btn ui-btn--sm" onClick={() => { ctx.setEditing(chapter.id); focusLater(`ol-ch-${chapter.id}`); }} aria-label={`Edit chapter ${n}`}>Edit chapter</button>
        </div>
      ))}
      {readOnly && chapter.objectives.length > 0 && <p className="ui-muted ol-hint">Objectives: {chapter.objectives.join('; ')}</p>}
      <ol className="ol-sections">
        {chapter.sections.map((s, si) => (
          <SectionRow
            key={s.id}
            ctx={ctx}
            section={s}
            label={`${n}.${si + 1}`}
            index={si}
            count={chapter.sections.length}
            onChange={(next) => setSections(chapter.sections.map((x, i) => (i === si ? next : x)))}
            onMove={(d) => { setSections(move(chapter.sections, si, d)); focusLater(`ol-sec-${s.id}`); }}
            onMerge={(dir) => { const into = chapter.sections[si + dir]; setSections(mergeSections(chapter.sections, si, si + dir)); ctx.setEditing(into.id); focusLater(`ol-sec-${into.id}`); }}
            canMerge={(dir) => s.role === 'content' && chapter.sections[si + dir]?.role === 'content'}
          />
        ))}
      </ol>
      {!readOnly && <button type="button" className="ui-btn ui-btn--sm ol-add" onClick={add}><Icon name="plus" />Add section</button>}
    </Fold>
  );
}

/** Where sections without a source come from, as far as the outline tells. */
export function whyBare(sections: OutlineSection[]): string {
  const one = sections.length === 1;
  if (sections.length > 0 && sections.every((s) => s.programItems.length)) return one ? 'It comes only from the course program.' : 'They come only from the course program.';
  if (sections.every((s) => !s.topicIds.length)) return one ? 'No topic is linked to it.' : 'No topic is linked to them.';
  return one ? 'No source of the book covers it.' : 'No source of the book covers them.';
}

function SectionRow({ ctx, section, label, index, count, onChange, onMove, onMerge, canMerge }: {
  ctx: OutlineContext; section: OutlineSection; label: string; index: number; count: number;
  onChange: (s: OutlineSection) => void; onMove: (d: -1 | 1) => void; onMerge: (dir: -1 | 1) => void; canMerge: (dir: -1 | 1) => boolean;
}) {
  const { readOnly, standing } = ctx;
  const guide = section.role === 'exam-guide';
  const editing = ctx.editing === section.id && !readOnly;
  const needsChoice = !!standing?.open.has(section.id);
  return (
    <li className="ol-section">
      <div className={`ol-section__head${readOnly ? ' is-read' : ''}`}>
        <span className="ol-num">{label}</span>
        <h4 className="ol-section__title">{section.title || 'Untitled section'}</h4>
        {readOnly ? <span className="ui-muted ol-depth-text">{DEPTH[section.depth]}</span> : (
          <div className="ol-section__ctl">
            <select className="ui-select ui-select--sm ol-depth" aria-label={`Depth of section ${label}`} value={section.depth} onChange={(e) => onChange({ ...section, depth: e.target.value as OutlineSection['depth'] })}>
              {Object.entries(DEPTH).map(([v, name]) => <option key={v} value={v}>{name}</option>)}
            </select>
            <button type="button" id={`ol-edit-${section.id}`} className="ui-btn ui-btn--sm ol-edit-btn" aria-expanded={editing} aria-label={editing ? `Close section ${label}` : `Edit section ${label}`} onClick={() => { ctx.setEditing(editing ? null : section.id); if (!editing) focusLater(`ol-sec-${section.id}`); }}>{editing ? 'Done' : 'Edit'}</button>
          </div>
        )}
      </div>
      <div className="ol-section__info">
        {guide ? <p>Written from the exam questions of the chapter.</p> : <Sources ctx={ctx} section={section} />}
        {!guide && ctx.programLinked && !section.programItems.length && <p>No item of the course program.</p>}
        {needsChoice && !readOnly && <SourceChoice ctx={ctx} ids={[section.id]} removeLabel="Remove" small />}
      </div>
      {editing && <SectionFields ctx={ctx} section={section} label={label} index={index} count={count} guide={guide} onChange={onChange} onMove={onMove} onMerge={onMerge} canMerge={canMerge} />}
    </li>
  );
}

/** "Source: Lezione 3.pdf, slides 1 to 3", each range a link to its first page. */
function Sources({ ctx, section }: { ctx: OutlineContext; section: OutlineSection }) {
  const [all, setAll] = useState(false);
  const { standing } = ctx;
  if (!standing) return null;
  if (!standing.covered.has(section.id)) {
    if (section.outside) return <p>Outside material is allowed for this section.</p>;
    if (!standing.open.has(section.id)) return <p>No source. The book allows outside material.</p>;
    return <p><span className="ui-badge ui-badge--warning">No source</span> {whyBare([section])}</p>;
  }
  const ranges = sectionSources(section, ctx.topicById, ctx.resources);
  const files = [...new Set(ranges.map((r) => r.resource))];
  const shown = all || files.length <= 4 ? files : files.slice(0, 3);
  return (
    <p>
      {files.length === 1 ? 'Source: ' : 'Sources: '}
      {shown.map((r, i) => <span key={r.id}>{i > 0 && '; '}<FileRanges ctx={ctx} resource={r} ranges={ranges.filter((x) => x.resource === r)} /></span>)}
      {shown.length < files.length && <>; <button type="button" className="ui-btn ui-btn--link ol-more" onClick={() => setAll(true)}>and {files.length - shown.length} more files</button></>}
      {section.outside && '. Outside material is allowed too.'}
    </p>
  );
}

function FileRanges({ ctx, resource: r, ranges }: { ctx: OutlineContext; resource: Resource; ranges: { from: number; to: number }[] }) {
  const parent = r.linkedFrom ? ctx.resources.find((x) => x.id === r.linkedFrom!.resourceId) : undefined;
  const linked = parent ? ` (linked on ${unitOf(parent)} ${r.linkedFrom!.page + 1}${ctx.resources.length > 2 ? ` of ${parent.filename}` : ''})` : '';
  // Only these kinds have pages to open.
  if (!['pdf', 'docx', 'pptx'].includes(r.kind)) return <span className="ui-wrap">{r.filename}{linked}</span>;
  const unit = unitOf(r);
  const one = ranges.length === 1 && ranges[0].from === ranges[0].to;
  return (
    <span className="ui-wrap">
      {r.filename}, {one ? unit : `${unit}s`}{' '}
      {ranges.map((x, i) => (
        <span key={x.from}>{i > 0 && (i === ranges.length - 1 ? ' and ' : ', ')}<Link to={`/books/${ctx.pid}/sources/${r.id}/${unit}s/${x.from + 1}`}>{x.from === x.to ? x.from + 1 : `${x.from + 1} to ${x.to + 1}`}</Link></span>
      ))}
      {linked}
    </span>
  );
}

function SectionFields({ ctx, section, label, index, count, guide, onChange, onMove, onMerge, canMerge }: {
  ctx: OutlineContext; section: OutlineSection; label: string; index: number; count: number; guide: boolean;
  onChange: (s: OutlineSection) => void; onMove: (d: -1 | 1) => void; onMerge: (dir: -1 | 1) => void; canMerge: (dir: -1 | 1) => boolean;
}) {
  const setSubs = (subsections: OutlineSection['subsections']) => onChange({ ...section, subsections });
  const bare = !guide && !!ctx.standing && !ctx.standing.covered.has(section.id);
  return (
    <div className="ol-edit">
      <div className="ui-field">
        <label className="ui-field__label" htmlFor={`ol-sec-${section.id}`}>Title of section {label}</label>
        <input id={`ol-sec-${section.id}`} className="ui-input" value={section.title} onChange={(e) => onChange({ ...section, title: e.target.value })} onKeyDown={(e) => onReorderKey(e, onMove)} />
      </div>
      {guide && <p className="ui-muted ol-hint">Closes the chapter: how often the exam asks its topics, the kinds of exercise, a method for each and the usual mistakes.</p>}
      <Lines id={`ol-sobj-${section.id}`} label="Objectives" value={section.objectives} onChange={(objectives) => onChange({ ...section, objectives })} />
      {!guide && <TopicPicker topics={ctx.topics} value={section.topicIds} onChange={(topicIds) => onChange({ ...section, topicIds })} id={section.id} />}
      {!guide && ctx.programKnown && (ctx.programItems.length > 0 || section.programItems.length > 0) && <ProgramPicker items={ctx.programItems} value={section.programItems} onChange={(programItems) => onChange({ ...section, programItems })} id={section.id} />}
      <div className="ol-subs">
        <div className="ui-field__label ol-small-label">Subsections</div>
        {section.subsections.map((sub, i) => (
          <div key={sub.id} className="ol-sub">
            <input className="ui-input ui-input--sm" aria-label={`Subsection ${i + 1} title`} value={sub.title} onChange={(e) => setSubs(section.subsections.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} onKeyDown={(e) => onReorderKey(e, (d) => setSubs(move(section.subsections, i, d)))} />
            <button type="button" className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" aria-label={`Move subsection ${i + 1} up`} disabled={i === 0} onClick={() => setSubs(move(section.subsections, i, -1))}><Icon name="arrow-up" /></button>
            <button type="button" className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" aria-label={`Move subsection ${i + 1} down`} disabled={i === section.subsections.length - 1} onClick={() => setSubs(move(section.subsections, i, 1))}><Icon name="arrow-down" /></button>
            <button type="button" className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm ui-btn--danger" aria-label={`Delete subsection ${i + 1}`} onClick={() => setSubs(section.subsections.filter((_, k) => k !== i))}><Icon name="trash" /></button>
          </div>
        ))}
        <button type="button" className="ui-btn ui-btn--sm ui-btn--ghost ol-add" onClick={() => setSubs([...section.subsections, { id: newId('ss'), title: 'New subsection', objectives: [] }])}><Icon name="plus" />Add subsection</button>
      </div>
      {(bare || section.outside) && (
        <label className="ui-check">
          <input type="checkbox" checked={!!section.outside} onChange={(e) => ctx.allowOutside([section.id], e.target.checked)} />
          <span>Allow outside material for this section. The writer then uses standard textbook material.</span>
        </label>
      )}
      <div className="ui-row ol-actions">
        <button type="button" className="ui-btn ui-btn--sm" aria-label={`Move section ${label} up`} disabled={index === 0} onClick={() => onMove(-1)}><Icon name="arrow-up" />Move up</button>
        <button type="button" className="ui-btn ui-btn--sm" aria-label={`Move section ${label} down`} disabled={index === count - 1} onClick={() => onMove(1)}><Icon name="arrow-down" />Move down</button>
        {!guide && <button type="button" className="ui-btn ui-btn--sm" disabled={!canMerge(-1)} onClick={() => onMerge(-1)}><Icon name="merge" />Merge into previous</button>}
        {!guide && <button type="button" className="ui-btn ui-btn--sm" disabled={!canMerge(1)} onClick={() => onMerge(1)}><Icon name="merge" />Merge into next</button>}
        <button type="button" className="ui-btn ui-btn--sm ui-btn--danger" onClick={() => ctx.remove([section.id])}><Icon name="trash" />Remove section</button>
        <button type="button" className="ui-btn ui-btn--sm ol-done" onClick={() => ctx.setEditing(null)}>Done</button>
      </div>
    </div>
  );
}

/** "chapter 3", "chapters 3, 4 and 5". */
export const chapterList = (ns: number[]) => `${ns.length === 1 ? 'chapter' : 'chapters'} ${listAnd(ns.map(String))}`;
