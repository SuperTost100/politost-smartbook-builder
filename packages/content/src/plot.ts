import { z } from 'zod';
import { compileExpr } from './expr.ts';
import { INK_MARKER } from './ink.ts';
import { labelSvg, labelWidth } from './plotLabel.ts';

/** An axis is linear unless it is logarithmic: then ticks, samples and positions follow the exponent. */
export type AxisScale = 'linear' | 'log';

/** Declarative function plot rendered to SVG deterministically. A function with no label is the rest of the labelled one before it. */
export interface PlotSpec { title?: string; xRange: [number, number]; yRange: [number, number]; xScale?: AxisScale; yScale?: AxisScale; xLabel?: string; yLabel?: string;
  functions: { expr: string; label?: string; domain?: [number, number]; style?: 'solid' | 'dashed' }[];
  points?: { x: number; y: number; label?: string; open?: boolean }[];
  asymptotes?: { kind: 'vertical' | 'horizontal'; value: number; label?: string }[];
  annotations?: { x: number; y: number; text: string }[]; }

const num = z.number().finite();
const range = z.tuple([num, num]).refine(([a, b]) => a < b, { message: 'must be [min, max] with min < max' });
const text = z.string().max(200);

const plotSpecSchema = z.object({
  title: text.optional(),
  xRange: range,
  yRange: range,
  xScale: z.enum(['linear', 'log']).optional(),
  yScale: z.enum(['linear', 'log']).optional(),
  xLabel: text.optional(),
  yLabel: text.optional(),
  functions: z
    .array(
      z.object({
        expr: z.string().min(1).max(400),
        label: text.optional(),
        domain: range.optional(),
        style: z.enum(['solid', 'dashed']).optional(),
      }),
    )
    .max(8),
  points: z.array(z.object({ x: num, y: num, label: text.optional(), open: z.boolean().optional() })).max(100).optional(),
  asymptotes: z.array(z.object({ kind: z.enum(['vertical', 'horizontal']), value: num, label: text.optional() })).max(20).optional(),
  annotations: z.array(z.object({ x: num, y: num, text })).max(30).optional(),
});

export function validatePlotSpec(spec: unknown): { ok: true; spec: PlotSpec } | { ok: false; errors: string[] } {
  const parsed = plotSpecSchema.safeParse(spec);
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.') || '(spec)'}: ${i.message}`) };
  }
  const value = parsed.data as PlotSpec;
  const errors: string[] = [];
  for (const [axis, scale, [lo, hi]] of [['xRange', value.xScale, value.xRange], ['yRange', value.yScale, value.yRange]] as const) {
    if (scale === 'log' && lo <= 0) errors.push(`${axis}: must be positive on a log axis, got [${lo}, ${hi}]; use a range such as [1, 1000] or set the scale to "linear"`);
  }
  if (!value.functions.length && !value.points?.length) errors.push('functions: at least one function or point is required');
  value.functions.forEach((f, i) => {
    const c = compileExpr(f.expr, ['x']);
    if (!c.ok) errors.push(`functions.${i}.expr: ${c.error}`);
  });
  return errors.length ? { ok: false, errors } : { ok: true, spec: value };
}

// ---------------------------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------------------------

const W = 640;
const H = 400;
const M = { left: 58, right: 24, top: 38, bottom: 52 };
const X1 = W - M.right;
const Y0 = M.top;
const Y1 = H - M.bottom;
const COLORS = ['#C2410C', '#1D4ED8', '#15803D'];
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const SAMPLES = 800;

interface Box { x0: number; y0: number; x1: number; y1: number }
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function f2(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

function niceStep(span: number, target: number): number {
  const raw = span / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return nice * mag;
}

function ticks(min: number, max: number, target: number): { values: number[]; step: number } {
  const step = niceStep(max - min, target);
  const values: number[] = [];
  const first = Math.ceil(min / step - 1e-9);
  for (let i = first; i * step <= max + step * 1e-9; i++) values.push(Number((i * step).toPrecision(12)));
  return { values, step };
}

function fmtTick(v: number, step: number): string {
  if (Math.abs(v) < step * 1e-9) return '0';
  const abs = Math.abs(v);
  if (abs >= 1e6 || abs < 1e-4) return v.toExponential(1).replace('e+', 'e');
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return v.toFixed(Math.min(decimals, 8)).replace(/\.?0+$/, (m) => (m.startsWith('.') ? '' : m));
}

/** The value an axis maps a number through before it is laid out: the number itself, or its exponent. */
const axisTransform = (scale: AxisScale | undefined) => (scale === 'log' ? Math.log10 : (v: number) => v);

/** `n + 1` sample positions from lo to hi: evenly spaced on a linear axis, evenly in the exponent on a log axis. */
export function axisSamples(lo: number, hi: number, n: number, scale: AxisScale | undefined): number[] {
  if (scale !== 'log') return Array.from({ length: n + 1 }, (_, k) => lo + ((hi - lo) * k) / n);
  const a = Math.log10(lo);
  const b = Math.log10(hi);
  return Array.from({ length: n + 1 }, (_, k) => (k === 0 ? lo : k === n ? hi : 10 ** (a + ((b - a) * k) / n)));
}

/** A tick on a log axis at mantissa * 10^exp; `labelled` ticks get a number, the others are light grid lines. */
export interface LogTick { value: number; mantissa: number; exp: number; labelled: boolean }

/** Below this many pixels per decade the minor ticks at 2 to 9 crowd each other, so they are left out. */
const MIN_MINOR_PX = 50;

/**
 * Ticks of a log axis between min and max (both positive). Every power of ten is a labelled tick, thinned to every
 * k-th power when there would be more than `target` labels. Minor ticks at 2 to 9 times a power of ten are added when a
 * decade is at least `MIN_MINOR_PX` wide and no power is skipped. A range that holds fewer than two powers of ten also
 * labels the 2 and 5 positions, so the axis is never a single number.
 */
export function logTicks(min: number, max: number, target: number, pxPerDecade: number): LogTick[] {
  const lo = Math.log10(min);
  const hi = Math.log10(max);
  const e0 = Math.ceil(lo - 1e-9);
  const e1 = Math.floor(hi + 1e-9);
  const every = Math.max(1, Math.ceil((e1 - e0 + 1) / target));
  const sparse = e1 - e0 + 1 < 2;
  const out: LogTick[] = [];
  for (let exp = Math.floor(lo); exp <= Math.ceil(hi); exp++) {
    for (let mantissa = 1; mantissa <= 9; mantissa++) {
      const value = Number((mantissa * 10 ** exp).toPrecision(12));
      if (value < min * (1 - 1e-9) || value > max * (1 + 1e-9)) continue;
      const labelled = (mantissa === 1 && ((exp % every) + every) % every === 0) || (sparse && (mantissa === 2 || mantissa === 5));
      if (labelled || (every === 1 && pxPerDecade >= MIN_MINOR_PX && mantissa > 1)) out.push({ value, mantissa, exp, labelled });
    }
  }
  return out;
}

/** "10" or "2×10" followed by a raised exponent, as SVG text content. A raised tspan works in every renderer, unlike baseline-shift. */
function powerLabel(mantissa: number, exp: number): string {
  return `${mantissa === 1 ? '10' : `${mantissa}×10`}<tspan dy="-4" font-size="8.5">${String(exp).replace('-', '−')}</tspan>`;
}

/** The ticks of an axis: a position and its label as SVG text, null for a minor line. */
function axisTicks(scale: AxisScale | undefined, min: number, max: number, target: number, length: number): { value: number; label: string | null }[] {
  if (scale === 'log') {
    return logTicks(min, max, target, length / (Math.log10(max) - Math.log10(min)))
      .map((t) => ({ value: t.value, label: t.labelled ? powerLabel(t.mantissa, t.exp) : null }));
  }
  const t = ticks(min, max, target);
  return t.values.map((value) => ({ value, label: esc(fmtTick(value, t.step)) }));
}

/** The part of the y range a curve has to cross between two samples before it is checked for a jump. */
const MIN_JUMP = 0.02;

/**
 * The two sides of a jump between a and b, such as an integer for floor(x), or null for a curve that is only steep: there
 * the difference shrinks with the interval, while at a jump it stays.
 */
export function findJump(f: (x: number) => number, a: number, b: number): [number, number] | null {
  let fa = f(a);
  let fb = f(b);
  const whole = Math.abs(fb - fa);
  const seen: number[] = [];
  for (let i = 1; i <= 36; i++) {
    const mid = (a + b) / 2;
    const fm = f(mid);
    if (!Number.isFinite(fm)) return null;
    if (Math.abs(fm - fa) > Math.abs(fb - fm)) { b = mid; fb = fm; } else { a = mid; fa = fm; }
    if (i % 12 === 0) seen.push(Math.abs(fb - fa));
  }
  // The value the difference is heading for (Aitken's extrapolation): 0 where the curve converges, even as slowly as
  // abs(x)^0.02 does at 0, and the height of the jump otherwise.
  const [d1, d2, d3] = seen;
  const bend = d1 + d3 - 2 * d2;
  const limit = Math.abs(bend) > whole * 1e-9 ? (d1 * d3 - d2 ** 2) / bend : d3;
  return limit > whole / 4 ? [a, b] : null;
}

/** The left edge of the plot in pixels: long numbers beside the axis push it to the right, so they stay clear of the axis title. */
function leftEdge(s: PlotSpec, yTicks: { label: string | null }[]): number {
  return Math.max(M.left, s.yLabel ? Math.max(0, ...yTicks.map((t) => labelWidth((t.label ?? '').replace(/<[^>]*>/g, ''), 11))) + 32 : 0);
}

/** The size in pixels of the area the curves of this plot are drawn in. */
export function plotArea(s: PlotSpec): { width: number; height: number } {
  return { width: X1 - leftEdge(s, axisTicks(s.yScale, ...s.yRange, 6, Y1 - Y0)), height: Y1 - Y0 };
}

export function renderPlotSvg(spec: PlotSpec): string {
  const checked = validatePlotSpec(spec);
  if (!checked.ok) throw new Error(`Invalid plot spec: ${checked.errors.join('; ')}`);
  const s = checked.spec;
  const [xmin, xmax] = s.xRange;
  const [ymin, ymax] = s.yRange;
  // Every position goes through these, so points, asymptotes, labels and curves share one transform on a log axis.
  const tx = axisTransform(s.xScale);
  const ty = axisTransform(s.yScale);
  const yTicks = axisTicks(s.yScale, ymin, ymax, 6, Y1 - Y0);
  const X0 = leftEdge(s, yTicks);
  const inPlot = (b: Box) => b.x0 >= X0 + 2 && b.x1 <= X1 - 2 && b.y0 >= Y0 + 2 && b.y1 <= Y1 - 2;
  const xTicks = axisTicks(s.xScale, xmin, xmax, 8, X1 - X0);
  const px = (x: number) => X0 + ((tx(x) - tx(xmin)) / (tx(xmax) - tx(xmin))) * (X1 - X0);
  const py = (y: number) => Y1 - ((ty(y) - ty(ymin)) / (ty(ymax) - ty(ymin))) * (Y1 - Y0);

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" font-family="${FONT}" ${INK_MARKER}>`);
  // The accessible name is the <title> only: an aria-label attribute with a backslash (LaTeX, a SMILES stereo bond) breaks the book format's SVG rules.
  out.push(`<title>${esc(s.title ?? 'Plot')}</title>`);
  out.push(`<defs><clipPath id="plot-area"><rect x="${f2(X0)}" y="${Y0}" width="${f2(X1 - X0)}" height="${Y1 - Y0}"/></clipPath></defs>`);

  // grid + tick labels
  for (const [stroke, major] of [['#E5E7EB', false], ['#D1D5DB', true]] as const) {
    out.push(`<g stroke="${stroke}" stroke-width="1" shape-rendering="crispEdges">`);
    for (const t of xTicks) if ((t.label !== null) === major) out.push(`<line x1="${f2(px(t.value))}" y1="${Y0}" x2="${f2(px(t.value))}" y2="${Y1}"/>`);
    for (const t of yTicks) if ((t.label !== null) === major) out.push(`<line x1="${f2(X0)}" y1="${f2(py(t.value))}" x2="${X1}" y2="${f2(py(t.value))}"/>`);
    out.push('</g>');
  }
  out.push(`<rect x="${f2(X0)}" y="${Y0}" width="${f2(X1 - X0)}" height="${Y1 - Y0}" fill="none" stroke="#9CA3AF" stroke-width="1" shape-rendering="crispEdges"/>`);

  // axes through zero when visible
  out.push('<g stroke="#374151" stroke-width="1.5" shape-rendering="crispEdges">');
  if (ymin < 0 && ymax > 0) out.push(`<line x1="${f2(X0)}" y1="${f2(py(0))}" x2="${X1}" y2="${f2(py(0))}"/>`);
  if (xmin < 0 && xmax > 0) out.push(`<line x1="${f2(px(0))}" y1="${Y0}" x2="${f2(px(0))}" y2="${Y1}"/>`);
  out.push('</g>');

  out.push(`<g font-size="11" fill="#4B5563">`);
  for (const t of xTicks) if (t.label !== null) out.push(`<text x="${f2(px(t.value))}" y="${Y1 + 16}" text-anchor="middle">${t.label}</text>`);
  for (const t of yTicks) if (t.label !== null) out.push(`<text x="${f2(X0 - 8)}" y="${f2(py(t.value) + 4)}" text-anchor="end">${t.label}</text>`);
  out.push('</g>');

  // labels
  if (s.title) out.push(`<text x="${W / 2}" y="22" text-anchor="middle" font-size="15" font-weight="600" fill="#111827">${labelSvg(s.title, 15)}</text>`);
  if (s.xLabel) out.push(`<text x="${f2((X0 + X1) / 2)}" y="${H - 12}" text-anchor="middle" font-size="13" fill="#111827">${labelSvg(s.xLabel, 13)}</text>`);
  if (s.yLabel) out.push(`<text transform="translate(16 ${(Y0 + Y1) / 2}) rotate(-90)" text-anchor="middle" font-size="13" fill="#111827">${labelSvg(s.yLabel, 13)}</text>`);

  // asymptotes
  out.push('<g clip-path="url(#plot-area)" stroke="#6B7280" stroke-width="1.25" stroke-dasharray="6 4" fill="none">');
  for (const a of s.asymptotes ?? []) {
    if (a.kind === 'vertical') {
      if (a.value < xmin || a.value > xmax) continue;
      out.push(`<line x1="${f2(px(a.value))}" y1="${Y0}" x2="${f2(px(a.value))}" y2="${Y1}"/>`);
    } else {
      if (a.value < ymin || a.value > ymax) continue;
      out.push(`<line x1="${f2(X0)}" y1="${f2(py(a.value))}" x2="${X1}" y2="${f2(py(a.value))}"/>`);
    }
  }
  out.push('</g>');
  const lineLabels: Box[] = [];
  for (const a of s.asymptotes ?? []) {
    if (!a.label) continue;
    const w = labelWidth(a.label, 11);
    if (a.kind === 'vertical' && a.value >= xmin && a.value <= xmax) {
      // To the right of its line, or to the left where the right side has no room and the left has.
      const x = px(a.value);
      const left = x + 4 + w > X1 && x - 4 - w >= X0;
      const box = { x0: left ? x - 4 - w : x + 4, y0: Y0 + 2, x1: left ? x - 4 : x + 4 + w, y1: Y0 + 15 };
      // Two lines close together: the second label goes a row lower.
      while (lineLabels.some((l) => overlaps(box, l)) && box.y1 + 14 < Y1) { box.y0 += 14; box.y1 += 14; }
      lineLabels.push(box);
      out.push(`<text x="${f2(left ? x - 4 : x + 4)}" y="${box.y1 - 3}"${left ? ' text-anchor="end"' : ''} font-size="11" fill="#4B5563">${labelSvg(a.label, 11)}</text>`);
    } else if (a.kind === 'horizontal' && a.value >= ymin && a.value <= ymax) {
      const y = py(a.value) - 5;
      lineLabels.push({ x0: X1 - 4 - w, y0: y - 10, x1: X1 - 4, y1: y + 3 });
      out.push(`<text x="${X1 - 4}" y="${f2(y)}" text-anchor="end" font-size="11" fill="#4B5563">${labelSvg(a.label, 11)}</text>`);
    }
  }

  // curves
  const yspan = ty(ymax) - ty(ymin);
  const drawn: [number, number][] = [];
  // A curve with no label in the style of the labelled one before it is the rest of that curve (the lower half of a
  // circle, the next period of a square wave), so it keeps its colour.
  const colors: string[] = [];
  let used = 0;
  let rest = false;
  s.functions.forEach((f, i) => {
    const prev = s.functions[i - 1];
    rest = !f.label && !!prev && (prev.style ?? 'solid') === (f.style ?? 'solid') && (rest || !!prev.label);
    colors.push(rest ? colors[i - 1] : COLORS[used++ % COLORS.length]);
  });
  out.push('<g clip-path="url(#plot-area)" fill="none" stroke-width="2.25" stroke-linejoin="round" stroke-linecap="round">');
  s.functions.forEach((f, i) => {
    const c = compileExpr(f.expr, ['x']);
    if (!c.ok) return;
    const lo = Math.max(xmin, f.domain?.[0] ?? xmin);
    const hi = Math.min(xmax, f.domain?.[1] ?? xmax);
    if (!(lo <= hi)) return;
    const segs: string[] = [];
    let cur: string[] = [];
    let prevX = lo;
    let prevY: number | null = null;
    const at = (x: number, y: number) => `${f2(px(x))} ${f2(Math.max(-1e5, Math.min(1e5, py(y))))}`;
    const flush = () => {
      if (cur.length > 1) segs.push(`M${cur.join('L')}`);
      cur = [];
    };
    for (const x of axisSamples(lo, hi, SAMPLES, s.xScale)) {
      const y = c.evaluate({ x });
      if (!Number.isFinite(y) || (s.yScale === 'log' && y <= 0)) {
        flush();
        prevY = null;
        continue;
      }
      if (prevY !== null && Math.abs(ty(y) - ty(prevY)) > yspan) flush(); // jump across the asymptote
      else if (prevY !== null && Math.abs(ty(y) - ty(prevY)) > yspan * MIN_JUMP) {
        const jump = findJump((v) => ty(c.evaluate({ x: v })), prevX, x);
        if (jump) {
          // Both branches reach the jump, with nothing drawn between them.
          cur.push(at(jump[0], c.evaluate({ x: jump[0] })));
          flush();
          cur.push(at(jump[1], c.evaluate({ x: jump[1] })));
        }
      }
      cur.push(at(x, y));
      drawn.push([px(x), py(y)]);
      prevX = x;
      prevY = y;
    }
    flush();
    if (!segs.length) return;
    const dash = f.style === 'dashed' ? ' stroke-dasharray="7 5"' : '';
    out.push(`<path d="${segs.join('')}" stroke="${colors[i]}"${dash}/>`);
  });
  out.push('</g>');

  // legend box: in the corner with no line label where the curves cross least, so it hides as little as possible
  const labelled = s.functions.map((f, i) => ({ f, i })).filter(({ f }) => f.label);
  let legend: Box | null = null;
  let legendSize = 12;
  if (labelled.length) {
    const longest = Math.max(...labelled.map(({ f }) => labelWidth(f.label!, 1)));
    // A label wider than the plot is drawn smaller instead of running out of its box.
    legendSize = Math.min(12, (X1 - X0 - 12 - 44) / longest);
    const w = longest * legendSize + 44;
    const h = labelled.length * 16 + 8;
    const corners: Box[] = [
      { x0: X1 - 6 - w, y0: Y0 + 6, x1: X1 - 6, y1: Y0 + 6 + h },
      { x0: X0 + 6, y0: Y0 + 6, x1: X0 + 6 + w, y1: Y0 + 6 + h },
      { x0: X1 - 6 - w, y0: Y1 - 6 - h, x1: X1 - 6, y1: Y1 - 6 },
      { x0: X0 + 6, y0: Y1 - 6 - h, x1: X0 + 6 + w, y1: Y1 - 6 },
    ];
    const crossings = (b: Box) => (lineLabels.some((l) => overlaps(b, l)) ? SAMPLES * 8 : 0) + drawn.filter(([x, y]) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1).length;
    legend = corners.reduce((best, b) => (crossings(b) < crossings(best) ? b : best));
  }

  // points; each label goes beside its point where it stays inside the plot and clear of the other labels and points
  const visible = (s.points ?? []).filter((p) => p.x >= xmin && p.x <= xmax && p.y >= ymin && p.y <= ymax);
  const taken: Box[] = visible.map((p) => ({ x0: px(p.x) - 5, y0: py(p.y) - 5, x1: px(p.x) + 5, y1: py(p.y) + 5 })).concat(lineLabels);
  if (legend) taken.push(legend);
  for (const p of visible) {
    const cx = px(p.x);
    const cy = py(p.y);
    const fill = p.open ? '#FFFFFF' : '#111827';
    out.push(`<circle cx="${f2(cx)}" cy="${f2(cy)}" r="4.5" fill="${fill}" stroke="#111827" stroke-width="1.75"/>`);
    if (!p.label) continue;
    const w = labelWidth(p.label, 12);
    const spots = [[cx + 8, cy - 8], [cx - 8 - w, cy - 8], [cx + 8, cy + 18], [cx - 8 - w, cy + 18]].map(([x, y]) => ({ x0: x, y0: y - 11, x1: x + w, y1: y + 3 }));
    const box = spots.find((b) => inPlot(b) && !taken.some((t) => overlaps(b, t))) ?? spots.find(inPlot) ?? spots[0];
    taken.push(box);
    out.push(`<text x="${f2(box.x0)}" y="${f2(box.y1 - 3)}" font-size="12" fill="#111827">${labelSvg(p.label, 12)}</text>`);
  }

  // annotations
  for (const a of s.annotations ?? []) {
    if (a.x < xmin || a.x > xmax || a.y < ymin || a.y > ymax) continue;
    out.push(`<text x="${f2(px(a.x))}" y="${f2(py(a.y))}" font-size="12" fill="#111827">${labelSvg(a.text, 12)}</text>`);
  }

  // legend
  if (legend) {
    let y = legend.y0 + 17;
    out.push(`<g font-size="${f2(legendSize)}" fill="#111827">`);
    out.push(`<rect x="${f2(legend.x0)}" y="${f2(legend.y0)}" width="${f2(legend.x1 - legend.x0)}" height="${f2(legend.y1 - legend.y0)}" fill="#FFFFFF" fill-opacity="0.92" stroke="#D1D5DB"/>`);
    for (const { f, i } of labelled) {
      const dash = f.style === 'dashed' ? ' stroke-dasharray="5 3"' : '';
      out.push(`<line x1="${f2(legend.x0 + 8)}" y1="${y - 4}" x2="${f2(legend.x0 + 30)}" y2="${y - 4}" stroke="${colors[i]}" stroke-width="2.25"${dash}/>`);
      out.push(`<text x="${f2(legend.x0 + 36)}" y="${y}">${labelSvg(f.label!, legendSize)}</text>`);
      y += 16;
    }
    out.push('</g>');
  }

  out.push('</svg>');
  return `${out.join('\n')}\n`;
}
