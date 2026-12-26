import type { SectionEntry } from '@smartbuilder/domain';

export type SectionStatus = 'not-started' | 'drafting' | 'drafted' | 'issues' | 'proposal';

export const STATUS_LABEL: Record<SectionStatus, string> = {
  'not-started': 'Not started',
  drafting: 'Drafting',
  drafted: 'Drafted',
  issues: 'Has open issues',
  proposal: 'AI proposal waiting',
};

export function sectionStatus(s: SectionEntry, drafting: boolean): SectionStatus {
  if (s.proposal) return 'proposal';
  if (s.openIssues > 0) return 'issues';
  if (drafting) return 'drafting';
  return s.drafted ? 'drafted' : 'not-started';
}
