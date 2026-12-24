// @smartbuilder/content — pure functions shared by the service and the web app.
// Source dialect -> reader Markdown compilation, quality lints, plot rendering, .ptsb packaging.
import './nodeDom.ts';
export * from './types.ts';
export * from './compile.ts';
export * from './lint.ts';
export * from './plot.ts';
export * from './plotFacts.ts';
export * from './ink.ts';
export * from './blocks.ts';
export * from './ptsb.ts';
export * from './verify.ts';
export * from './graphLint.ts';
export * from './graphFormat.ts';
export * from './decompile.ts';
export * from './sanitize.ts';
export * from './patch.ts';
export * from './displayMath.ts';
export * from './format.ts';
export { ALLOWED_FUNCTIONS } from './expr.ts';
/** The book format's SVG rules, which export applies to every SVG asset. nodeDom gives them a DOMParser in Node. */
export { svgAssetErrors } from '@politost/content-core';
export { captionText, captionToPlain, formulaLabel, rawNotation } from './plaintext.ts';
export { chemistryPlain, chemistryText, figureFiles, type ChemistryChange } from './chemistry.ts';
export * from './boxConvert.ts';
export { placeQuote, type QuotePlace } from './sentences.ts';
export { parseAttrs } from './scan.ts';
