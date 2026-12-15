// Collaborators of the routes. Defaults are the real modules; tests replace them with overrideDeps().
import { compileBook, compileChapter, lintSection, packPtsb, readBackPtsb } from '@smartbuilder/content';
import { renderPageImage, storeResource } from '../extract/index.ts';
import { renderEditedDrawing } from '../figures/drawing/edit.ts';
import { fetchChosenPhoto, searchStockPhotos } from '../figures/stock.ts';
import { startDraw, startRedraw } from '../pipeline/figureEdit.ts';
import { transcribePage } from '../evidence/index.ts';
import { getConnections, probeRole } from '../llm/index.ts';
import { startRun } from '../pipeline/runs.ts';
import { extractFiles } from '../pipeline/files.ts';
import { readPages } from '../pipeline/pageReading.ts';

export interface RouteDeps {
  storeResource: typeof storeResource;
  renderPageImage: typeof renderPageImage;
  transcribePage: typeof transcribePage;
  startRun: typeof startRun;
  /** Reads added files on this computer, in the background. */
  extractFiles: typeof extractFiles;
  /** Reads pages with the vision model, in the background. */
  readPages: typeof readPages;
  startRedraw: typeof startRedraw;
  startDraw: typeof startDraw;
  renderEditedDrawing: typeof renderEditedDrawing;
  searchStockPhotos: typeof searchStockPhotos;
  fetchChosenPhoto: typeof fetchChosenPhoto;
  getConnections: typeof getConnections;
  probeRole: typeof probeRole;
  compileBook: typeof compileBook;
  compileChapter: typeof compileChapter;
  lintSection: typeof lintSection;
  packPtsb: typeof packPtsb;
  readBackPtsb: typeof readBackPtsb;
  /** Called after the shutdown response was sent. */
  shutdown: () => void;
}

export const deps: RouteDeps = {
  storeResource, renderPageImage, transcribePage, startRun, extractFiles, readPages, startRedraw, startDraw, renderEditedDrawing, searchStockPhotos, fetchChosenPhoto, getConnections, probeRole,
  compileBook, compileChapter, lintSection, packPtsb, readBackPtsb,
  shutdown: () => { process.kill(process.pid, 'SIGTERM'); },
};

/** Replaces some collaborators and returns a function that restores the previous ones. */
export function overrideDeps(patch: Partial<RouteDeps>): () => void {
  const before = { ...deps };
  Object.assign(deps, patch);
  return () => { Object.assign(deps, before); };
}
