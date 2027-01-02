import { coveredTopics, hasSourceMaterial, needsSourceChoice, type Outline, type OutlineChapter, type OutlineGoneNode, type OutlineSection, type ProgramItem, type RemovedOutlineNode, type Resource, type Topic } from '@smartbuilder/domain';
import { newId, slugify } from './format.ts';

export function emptyOutline(): Outline {
  return { chapters: [], exclusions: [], programExclusions: [], notation: '' };
}

export function newChapter(n: number): OutlineChapter {
  const title = `Chapter ${n}`;
  return { id: newId('c'), slug: slugify(title), title, objectives: [], prerequisites: [], sections: [] };
}

export function newSection(): OutlineSection {
  return { id: newId('s'), title: 'New section', objectives: [], topicIds: [], depth: 'standard', subsections: [], programItems: [], role: 'content' };
}

export function move<T>(list: T[], from: number, dir: -1 | 1): T[] {
  const to = from + dir;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Merge section `from` into `into`: topics, objectives and subsections are kept, the title is kept from the target. */
export function mergeSections(sections: OutlineSection[], from: number, into: number): OutlineSection[] {
  const a = sections[into];
  const b = sections[from];
  if (!a || !b || from === into) return sections;
  const merged: OutlineSection = {
    ...a,
    objectives: [...a.objectives, ...b.objectives.filter((o) => !a.objectives.includes(o))],
    topicIds: [...new Set([...a.topicIds, ...b.topicIds])],
    programItems: [...new Set([...a.programItems, ...b.programItems])],
    depth: rank(a.depth) >= rank(b.depth) ? a.depth : b.depth,
    subsections: [...a.subsections, { id: newId('ss'), title: b.title, objectives: b.objectives }, ...b.subsections],
    // Outside material allowed for either part stays allowed for the whole.
    ...(a.outside || b.outside ? { outside: true } : {}),
  };
  return sections.map((s, i) => (i === into ? merged : s)).filter((_, i) => i !== from);
}
const rank = (d: OutlineSection['depth']) => ({ brief: 0, standard: 1, deep: 2 })[d];

export interface TopicCoverage {
  topic: Topic;
  sections: { id: string; title: string; chapter: number; number: string }[];
  excludedReason: string | null;
}

export function coverage(outline: Outline, topics: Topic[]): TopicCoverage[] {
  const bySection = new Map<string, { id: string; title: string; chapter: number; number: string }[]>();
  // An exam guide teaches no topic of its own (the service reads its chapter's topics from the other sections).
  outline.chapters.forEach((c, ci) => c.sections.forEach((s, si) => { if (s.role !== 'exam-guide') s.topicIds.forEach((t) => bySection.set(t, [...(bySection.get(t) ?? []), { id: s.id, title: s.title, chapter: ci + 1, number: `${ci + 1}.${si + 1}` }])); }));
  const excl = new Map(outline.exclusions.map((e) => [e.topicId, e.reason]));
  return topics.map((topic) => ({ topic, sections: bySection.get(topic.id) ?? [], excludedReason: excl.get(topic.id) ?? null }));
}

export function sessionsPhrase(n: number, total: number): string {
  if (n === 0) return 'Not in any exam session';
  if (total >= n) return `Appears in ${n} of ${total} exam sessions`;
  return `Appears in ${n} exam ${n === 1 ? 'session' : 'sessions'}`;
}

export interface ProgramItemCoverage {
  item: ProgramItem;
  sections: { id: string; title: string; number: string }[];
  excludedReason: string | null;
}

/** Where each program item is taught, and which items the outline leaves out on purpose. */
export function programCoverage(outline: Outline, items: ProgramItem[]): ProgramItemCoverage[] {
  const bySection = new Map<string, { id: string; title: string; number: string }[]>();
  outline.chapters.forEach((c, ci) => c.sections.forEach((s, si) => s.programItems.forEach((k) => bySection.set(k, [...(bySection.get(k) ?? []), { id: s.id, title: s.title, number: `${ci + 1}.${si + 1}` }]))));
  const excl = new Map(outline.programExclusions.map((e) => [e.item, e.reason]));
  return items.map((item) => ({ item, sections: bySection.get(item.key) ?? [], excludedReason: excl.get(item.key) ?? null }));
}

// ---------- source material ----------

export interface SourceStanding {
  /** Sections some source of the book covers, exam guides included: they are written from the exam questions. */
  covered: Set<string>;
  /** Sections that still need one of the three choices. */
  open: Set<string>;
  total: number;
}

/** Which sections have source material and which need a choice, with the rule the service applies at the approval. */
export function sourceStanding(outline: Outline, topics: Topic[], inBook: ReadonlySet<string>, bookAllowsOutside: boolean): SourceStanding {
  const topicIds = coveredTopics(topics, inBook);
  const sections = outline.chapters.flatMap((c) => c.sections);
  return {
    covered: new Set(sections.filter((s) => hasSourceMaterial(s, topicIds)).map((s) => s.id)),
    open: new Set(sections.filter((s) => needsSourceChoice(s, topicIds, bookAllowsOutside)).map((s) => s.id)),
    total: sections.length,
  };
}

/** What a chapter's line says about its sections. */
export function chapterMeta(chapter: OutlineChapter, st: Pick<SourceStanding, 'covered'>): string {
  const n = chapter.sections.length;
  if (!n) return 'No sections yet';
  const count = `${n} ${n === 1 ? 'section' : 'sections'}`;
  const bare = chapter.sections.filter((s) => !st.covered.has(s.id));
  if (!bare.length) return n === 1 ? `${count}, with source material` : `${count}, all with source material`;
  // With the choice made, the line says what the writer will use instead.
  if (bare.every((s) => s.outside)) return `${count}, ${bare.length === n ? 'on' : `${bare.length} on`} outside material`;
  return bare.length === n ? `${count}, no source material` : `${count}, ${bare.length} without source material`;
}

export interface SectionSource { resource: Resource; from: number; to: number }

/** The pages each section comes from: the page ranges of its topics, joined where they touch, in the order of the files. 0-based. */
export function sectionSources(section: Pick<OutlineSection, 'topicIds'>, topics: ReadonlyMap<string, Topic>, resources: Resource[]): SectionSource[] {
  const ranges = section.topicIds.flatMap((id) => topics.get(id)?.sources ?? []);
  return resources.flatMap((resource) => {
    const joined: SectionSource[] = [];
    for (const r of ranges.filter((x) => x.resourceId === resource.id).sort((a, b) => a.pageFrom - b.pageFrom)) {
      const last = joined.at(-1);
      if (last && r.pageFrom <= last.to + 1) last.to = Math.max(last.to, r.pageTo);
      else joined.push({ resource, from: r.pageFrom, to: r.pageTo });
    }
    return joined;
  });
}

/** Takes sections out. A chapter goes with them when nothing but its exam guide is left, because the guide has no exam topics then. */
export function removeSections(outline: Outline, ids: ReadonlySet<string>): Outline {
  return {
    ...outline,
    chapters: outline.chapters.flatMap((c) => {
      if (!c.sections.some((s) => ids.has(s.id))) return [c];
      const left = c.sections.filter((s) => !ids.has(s.id));
      return left.some((s) => s.role !== 'exam-guide') ? [{ ...c, sections: left }] : [];
    }),
  };
}

/** Puts back what a removal took out, each at its old place, and keeps every edit made since. */
export function putBack(now: Outline, before: Outline, removed: Outline): Outline {
  const kept = new Set(removed.chapters.flatMap((c) => [c.id, ...c.sections.map((s) => s.id)]));
  const chapters = [...now.chapters];
  before.chapters.forEach((old, i) => {
    if (!kept.has(old.id)) { chapters.splice(Math.min(i, chapters.length), 0, old); return; }
    const at = chapters.findIndex((c) => c.id === old.id);
    if (at < 0) return;
    const sections = [...chapters[at].sections];
    old.sections.forEach((s, k) => { if (!kept.has(s.id)) sections.splice(Math.min(k, sections.length), 0, s); });
    chapters[at] = { ...chapters[at], sections };
  });
  return { ...now, chapters };
}

/**
 * Puts a section back that left the outline, under its old id, so its text and history come back with it. It goes after the
 * nearest section that stood before it and is still there. A chapter that left too comes back around it under its own old
 * id, because its introduction and questions belong to that id.
 */
export function putBackRemoved(o: Outline, n: RemovedOutlineNode): Outline {
  if (o.chapters.some((c) => c.id === n.nodeId || c.sections.some((s) => s.id === n.nodeId))) return o;
  const chapters = [...o.chapters];
  let at = chapters.findIndex((c) => c.id === n.chapter.id);
  if (at < 0) {
    const taken = new Set(chapters.map((c) => c.slug));
    let slug = n.chapter.slug;
    for (let k = 2; taken.has(slug); k++) slug = `${n.chapter.slug}-${k}`;
    at = Math.min(n.chapterIndex, chapters.length);
    chapters.splice(at, 0, { ...n.chapter, slug, sections: [] });
  }
  const { section } = n;
  if (!section) return { ...o, chapters };
  const sections = [...chapters[at].sections];
  const after = n.earlier.map((id) => sections.findIndex((s) => s.id === id)).find((i) => i >= 0) ?? -1;
  // The exam guide closes its chapter.
  const guide = sections.findIndex((s) => s.role === 'exam-guide');
  sections.splice(section.role === 'exam-guide' ? sections.length : Math.min(after + 1, guide < 0 ? sections.length : guide), 0, section);
  chapters[at] = { ...chapters[at], sections };
  // An item the section teaches again is no longer left out.
  return { ...o, chapters, programExclusions: o.programExclusions.filter((e) => !section.programItems.includes(e.item)) };
}

/** What one press of "Put it back" brings back: the section, or the chapter with its sections that are in the list too. */
export const comesBackWith = (n: RemovedOutlineNode, list: RemovedOutlineNode[]): RemovedOutlineNode[] => (n.section ? [n] : [n, ...list.filter((x) => x.section && x.chapter.id === n.nodeId)]);

/** "1.2 Limiti notevoli", or "Chapter 2, Derivate". */
export const goneName = (n: Pick<OutlineGoneNode, 'kind' | 'number' | 'title'>) => (n.kind === 'section' ? `${n.number} ${n.title}` : `Chapter ${n.number}, ${n.title}`);

/** What stops the outline from being saved, in words, or null. The service would refuse it with a message about the data. */
export function cannotSave(outline: Outline): string | null {
  const slugs = new Set<string>();
  for (const [i, c] of outline.chapters.entries()) {
    if (!/^[a-z0-9-]+$/.test(c.slug)) return `Chapter ${i + 1} has no short name.`;
    if (slugs.has(c.slug)) return `Two chapters have the short name "${c.slug}".`;
    slugs.add(c.slug);
  }
  return null;
}
