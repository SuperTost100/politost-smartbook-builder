// content-core checks every SVG with a DOMParser, which Node lacks; without one it refuses every SVG asset.
// Imported first by the Node-only modules that validate (compile.ts, ptsb.ts). The web app has its own window.
import { JSDOM } from 'jsdom';

(globalThis as { window?: unknown }).window ??= new JSDOM('').window;
