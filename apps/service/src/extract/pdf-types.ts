import type { PageQuality } from '@smartbuilder/domain';
import type { FoundLink, NamedPart } from './links.ts';
import type { PartRange } from './excerpt.ts';

export interface OutlineFlat { title: string; level: number; /** 0-based */ page: number }

export interface ExtractedPage { idx: number; label: string; text: string; quality: PageQuality; score: number }

/** slides: most pages are wider than tall, as a deck exported from PowerPoint or Keynote. */
export interface ExtractedPdf { pages: ExtractedPage[]; outline: OutlineFlat[]; slides: boolean }

export interface RenderedPage { png: Uint8Array; width: number; height: number; highlighted: boolean }

/** The links of one page that has any. `page` is 0-based. */
export interface PageLinks { page: number; links: FoundLink[] }

/** What "only the pages the slide names" reads from a document: the range of each named part. */
export interface Selection { pageCount: number; offset: number; ranges: PartRange[] }

export type WorkerJob =
  | { op: 'extract'; file: string }
  | { op: 'render'; file: string; idx: number; scale: number; highlight?: string }
  | { op: 'links'; file: string }
  | { op: 'select'; file: string; parts: NamedPart[] }
  /** Writes a PDF of the given pages (0-based, ascending) to `out`, labelled with their printed numbers (index + offset). */
  | { op: 'subset'; file: string; pages: number[]; offset: number; out: string };
