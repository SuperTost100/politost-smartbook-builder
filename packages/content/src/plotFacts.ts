import { compileExpr } from './expr.ts';
import { axisSamples, findJump, plotArea, type PlotSpec } from './plot.ts';

const SAMPLES = 1200;
/** How far a point may be from a curve, as a part of the height or the width of the plot, and still be on it: the line is about this thick. */
const ON_CURVE = 0.006;

/** A number a model reads easily: four significant digits, no float noise. */
const num = (v: number) => (Math.abs(v) < 1e-12 ? '0' : String(Number(v.toPrecision(4))));
const at = (x: number, y: number) => `(${num(x)}, ${num(y)})`;
const named = (kind: string, n: number, label: string | undefined) => `${kind} ${n}${label ? ` "${label}"` : ''}`;

interface Curve { name: string; f: (x: number) => number; from: number; to: number; xs: number[]; ys: number[] }

/** The stretches of x where `test` holds, as [first, last] sample. */
function stretches(xs: number[], test: (i: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= xs.length; i++) {
    const on = i < xs.length && test(i);
    if (on && start < 0) start = i;
    if (!on && start >= 0) { out.push([xs[start], xs[i - 1]]); start = -1; }
  }
  return out;
}
const listed = (parts: [number, number][]) => parts.slice(0, 4).map(([a, b]) => (a === b ? `x = ${num(a)}` : `x from ${num(a)} to ${num(b)}`)).join(', ');

/**
 * What a plot shows, computed from its spec and written as lines a model can compare with a text: the values of each curve, its
 * highest and lowest points, where it leaves the plot, where curves meet, and which curve each point is on. A model that
 * reads only the expressions works these out in its head and gets them wrong.
 */
export function plotFacts(spec: PlotSpec): string[] {
  const [x0, x1] = spec.xRange;
  const [y0, y1] = spec.yRange;
  const share = heightShare(spec);
  const out: string[] = [];

  out.push(`x axis${spec.xLabel ? ` "${spec.xLabel}"` : ''}: ${num(x0)} to ${num(x1)}${spec.xScale === 'log' ? ', logarithmic' : ''}. y axis${spec.yLabel ? ` "${spec.yLabel}"` : ''}: ${num(y0)} to ${num(y1)}${spec.yScale === 'log' ? ', logarithmic' : ''}.`);
  const stretch = unitStretch(spec);
  if (stretch !== null) {
    out.push(unitsLookEqual(spec)
      ? 'One unit is equally long on both axes, so angles and circles look as they are.'
      : `One unit on the y axis is ${num(stretch)} times as long as one on the x axis: a circle looks like an ellipse, and a line of slope 1 is drawn at ${num((Math.atan(stretch) * 180) / Math.PI)}°.`);
  }

  const drawn = spec.functions.map((_, i) => curveOf(spec, i));
  drawn.forEach((curve, i) => {
    const fn = spec.functions[i];
    out.push(...(curve ? curveFacts(curve, fn, spec, share) : [`${named('Curve', i + 1, fn.label)}: y = ${fn.expr}. Nothing of it is drawn: its domain is outside the x axis.`]));
  });
  const curves = drawn.filter((c): c is Curve => c !== null);
  out.push(...holes(spec, drawn));

  for (let i = 0; i < curves.length; i++) for (let j = i + 1; j < curves.length; j++) out.push(...meetings(curves[i], curves[j], y0, y1));

  (spec.points ?? []).forEach((p, i) => {
    const where = p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1 ? ' It is outside the plot, so it is not drawn.' : '';
    const beside = curves.filter((c) => p.x >= c.from - 1e-9 * (x1 - x0) && p.x <= c.to + 1e-9 * (x1 - x0)).map((c) => {
      const y = c.f(p.x);
      if (!Number.isFinite(y)) return `${c.name} has no value there`;
      if (!isOn(c, p, spec)) return `it is NOT on ${c.name}, which is at y = ${num(y)} there${share(y, p.y) < 0.1 ? ` (${p.y > y ? 'the point is visibly above it' : 'the point is visibly below it'})` : ''}`;
      return `it is on ${c.name}${place(c, p.x, x1 - x0)}`;
    });
    out.push(`${named('Point', i + 1, p.label)} at ${at(p.x, p.y)}, ${p.open ? 'open (not part of the graph)' : 'filled'}: ${beside.join('; ') || 'no curve is drawn at that x'}.${where}`);
  });
  (spec.asymptotes ?? []).forEach((a, i) => out.push(`${named('Dashed straight line', i + 1, a.label)}: ${a.kind === 'vertical' ? 'x' : 'y'} = ${num(a.value)}${a.kind === 'vertical' ? (a.value < x0 || a.value > x1 ? ' (outside the plot)' : '') : (a.value < y0 || a.value > y1 ? ' (outside the plot)' : '')}.`));
  (spec.annotations ?? []).forEach((a) => out.push(`Text "${a.text}" at ${at(a.x, a.y)}.`));
  return out;
}

/** A height difference as a part of the height of the plot. */
function heightShare(spec: PlotSpec): (a: number, b: number) => number {
  const ty = spec.yScale === 'log' ? Math.log10 : (v: number) => v;
  return (a, b) => Math.abs(ty(a) - ty(b)) / (ty(spec.yRange[1]) - ty(spec.yRange[0]));
}

/** How long one unit of the y axis is, in units of the x axis. Null when an axis is logarithmic. */
function unitStretch(spec: PlotSpec): number | null {
  if (spec.xScale === 'log' || spec.yScale === 'log') return null;
  const { width, height } = plotArea(spec);
  return (height / (spec.yRange[1] - spec.yRange[0])) / (width / (spec.xRange[1] - spec.xRange[0]));
}
/** Whether angles and circles look as they are: a stretch under 5% cannot be seen. */
export const unitsLookEqual = (spec: PlotSpec) => { const s = unitStretch(spec); return s === null || Math.abs(s - 1) < 0.05; };

/** The widest a range may get for equal units. Past it the drawing would be a thin strip in the middle of the plot. */
const WIDEN_MAX = 4;
/** Whether widening one range makes the units equal and still leaves a drawing one can read. */
export const canEqualizeUnits = (spec: PlotSpec) => { const s = unitStretch(spec); return s !== null && s < WIDEN_MAX && s > 1 / WIDEN_MAX; };

/** Curve `i` as the plot draws it, or null when its domain is outside the x axis. */
function curveOf(spec: PlotSpec, i: number): Curve | null {
  const fn = spec.functions[i];
  const c = compileExpr(fn.expr, ['x']);
  const from = Math.max(spec.xRange[0], fn.domain?.[0] ?? spec.xRange[0]);
  const to = Math.min(spec.xRange[1], fn.domain?.[1] ?? spec.xRange[1]);
  if (!c.ok || from >= to) return null;
  const f = (x: number) => c.evaluate({ x });
  const xs = axisSamples(from, to, SAMPLES, spec.xScale);
  return { name: named('Curve', i + 1, fn.label), f, from, to, xs, ys: xs.map(f) };
}

/** The stretches where a formula drawn in two pieces is not drawn although it has values: a hole somebody left, not a pole. */
function holes(spec: PlotSpec, drawn: (Curve | null)[]): string[] {
  const out: string[] = [];
  drawn.forEach((a, i) => drawn.forEach((b, j) => {
    if (!a || !b || spec.functions[i].expr !== spec.functions[j].expr || a.to >= b.from) return;
    const [from, to] = [a.to, b.from];
    const least = 0.01 * (spec.xRange[1] - spec.xRange[0]);
    const between = drawn.flatMap((c, k) => (c && k !== i && k !== j && c.from < to && c.to > from ? [{ c, same: spec.functions[k].expr === spec.functions[i].expr }] : []));
    // More of the same formula lies between them: the holes before and after it are the ones to look at.
    if (between.some((p) => p.same)) return;
    // The other branches of a function defined by cases (a square wave) may fill it, one after the other.
    let reach = from;
    const gaps: [number, number][] = [];
    for (const { c } of between.filter((p) => p.c.from >= from - 1e-9 && p.c.to <= to + 1e-9).sort((p, q) => p.c.from - q.c.from)) {
      if (c.from > reach) gaps.push([reach, c.from]);
      reach = Math.max(reach, c.to);
    }
    gaps.push([reach, to]);
    for (const [g0, g1] of gaps.filter(([g0, g1]) => g1 - g0 >= least)) {
      const values = axisSamples(g0, g1, 20, spec.xScale).filter((x) => Number.isFinite(a.f(x)) && a.f(x) >= spec.yRange[0] && a.f(x) <= spec.yRange[1]);
      if (values.length > 10) out.push(`${a.name} and ${b.name} are pieces of the same formula, and nothing of it is drawn between x = ${num(g0)} and x = ${num(g1)}, although it has values there.`);
    }
  }));
  return out;
}

/** Whether a point lies on a curve to the thickness of its line, up and down or sideways: on a steep curve a rounded x moves a point sideways. */
function isOn(c: Curve, p: { x: number; y: number }, spec: PlotSpec): boolean {
  const share = heightShare(spec);
  // Sideways means along the axis as it is drawn: a step on a logarithmic axis multiplies x.
  const width = spec.xRange[1] - spec.xRange[0];
  const aside = (sign: 1 | -1) => (spec.xScale === 'log' ? p.x * (spec.xRange[1] / spec.xRange[0]) ** (sign * ON_CURVE) : p.x + sign * ON_CURVE * width);
  const [left, right] = [Math.max(c.from, aside(-1)), Math.min(c.to, aside(1))];
  const near = [p.x, left, right].map(c.f).filter(Number.isFinite);
  return near.some((y) => share(y, p.y) <= ON_CURVE) || (near.length === 3 && (near[1] - p.y) * (near[2] - p.y) < 0 && !findJump(c.f, left, right));
}

/** How much of a curve may be cut off before the program reports it by itself. */
const CUT_MAX = 0.3;

/**
 * What is almost always a slip and needs no reading to see: a point that misses every curve by a little, a hole between two
 * pieces of one formula, and a curve cut off so far that a third of it or its turning point is out of sight.
 */
export function plotSlips(spec: PlotSpec): string[] {
  const share = heightShare(spec);
  const drawn = spec.functions.map((_, i) => curveOf(spec, i));
  const curves = drawn.filter((c): c is Curve => c !== null);
  const points = (spec.points ?? []).flatMap((p, i) => {
    // A point on the x axis marks an instant or a position there.
    if (p.y === 0) return [];
    const beside = curves.filter((c) => p.x >= c.from && p.x <= c.to);
    if (beside.some((c) => isOn(c, p, spec))) return [];
    const off = beside.map((c) => ({ c, y: c.f(p.x) })).filter(({ y }) => Number.isFinite(y)).map((o) => ({ ...o, gap: share(o.y, p.y) })).sort((a, b) => a.gap - b.gap)[0];
    return off && off.gap < 0.04 ? [`${named('Point', i + 1, p.label)} at ${at(p.x, p.y)} is beside ${off.c.name}, which is at y = ${num(off.y)} there.`] : [];
  });
  const cuts = curves.flatMap((c) => ([1, -1] as const).flatMap((sign) => {
    const cut = cutOff(c, spec, sign);
    return cut && (cut.part > CUT_MAX || cut.turn) ? [`${c.name} is ${cutText(cut, sign)}.`] : [];
  }));
  return [...points, ...holes(spec, drawn), ...cuts];
}

/** Where on its curve a point is: at an end of it, or beside its highest or lowest point without being there. */
function place(c: Curve, x: number, width: number): string {
  if (Math.abs(x - c.from) < 1e-3 * width) return ', at its start';
  if (Math.abs(x - c.to) < 1e-3 * width) return ', at its end';
  for (const [name, sign] of [['highest', 1], ['lowest', -1]] as const) {
    // The nearest turning point of the curve within a tenth of the width.
    let best: number | null = null;
    for (let i = 1; i < c.xs.length - 1; i++) {
      if (sign * (c.ys[i] - c.ys[i - 1]) >= 0 && sign * (c.ys[i] - c.ys[i + 1]) > 0 && (best === null || Math.abs(c.xs[i] - x) < Math.abs(best - x))) best = c.xs[i];
    }
    if (best === null || Math.abs(best - x) > 0.1 * width) continue;
    return Math.abs(best - x) <= 2e-3 * width ? `, at a ${name} point of it` : `, but not at the ${name} point nearby, which is at x = ${num(best)}`;
  }
  return ', and the curve goes on past it on both sides';
}

function curveFacts(c: Curve, fn: PlotSpec['functions'][number], spec: PlotSpec, share: (a: number, b: number) => number): string[] {
  const [y0, y1] = spec.yRange;
  const { xs, ys } = c;
  const facts: string[] = [];
  const picks = axisSamples(c.from, c.to, 8, spec.xScale);
  facts.push(`values ${picks.map((x) => { const y = c.f(x); return `${num(x)} → ${Number.isFinite(y) ? num(y) : 'none'}`; }).join(', ')}`);

  const finite = ys.map((y, i) => [xs[i], y] as const).filter(([, y]) => Number.isFinite(y));
  if (!finite.length) return [`${c.name}: y = ${fn.expr} has no value anywhere it is drawn.`];
  const high = finite.reduce((a, b) => (b[1] > a[1] ? b : a));
  const low = finite.reduce((a, b) => (b[1] < a[1] ? b : a));
  facts.push(`highest ${at(...high)}, lowest ${at(...low)}`);
  for (const sign of [1, -1] as const) {
    const cut = cutOff(c, spec, sign);
    if (cut) facts.push(cutText(cut, sign));
  }
  const none = stretches(xs, (i) => !Number.isFinite(ys[i]));
  if (none.length) facts.push(`no value for ${listed(none)}`);

  const zeros: number[] = [];
  const jumps: string[] = [];
  for (let i = 1; i < xs.length; i++) {
    const [a, b] = [ys[i - 1], ys[i]];
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const jump = share(Math.max(a, y0), Math.max(b, y0)) > 0.02 ? findJump(c.f, xs[i - 1], xs[i]) : null;
    if (jump) jumps.push(`x = ${num((jump[0] + jump[1]) / 2)} (from ${num(a)} to ${num(b)})`);
    else if (a === 0 || a * b < 0) zeros.push(a === 0 ? xs[i - 1] : xs[i - 1] - (a * (xs[i] - xs[i - 1])) / (b - a));
  }
  if (ys.at(-1) === 0) zeros.push(xs.at(-1)!);
  // A curve that lies on the axis for a stretch has no zeros worth listing.
  if (zeros.length && zeros.length <= 12) facts.push(`y = 0 at x = ${zeros.map(num).join(', ')}`);
  if (jumps.length) facts.push(`jumps at ${jumps.slice(0, 8).join(', ')}. The plot leaves a gap at a jump, and only the points listed below mark which value is taken`);
  if (finite.length === xs.length && !jumps.length && spec.xScale !== 'log') {
    const area = (y: (i: number) => number) => num(xs.slice(1).reduce((s, x, i) => s + ((y(i) + y(i + 1)) / 2) * (x - xs[i]), 0));
    const integral = low[1] < 0 ? `integral ${area((i) => ys[i])} (what is below y = 0 counts as negative), ` : '';
    facts.push(`${integral}area between it and y = 0: ${area((i) => Math.abs(ys[i]))}`);
  }
  return [`${c.name}: y = ${fn.expr}, drawn ${fn.style === 'dashed' ? 'dashed ' : ''}for x from ${num(c.from)} to ${num(c.to)}${fn.domain ? '' : ' (the whole axis)'}. ${facts.map((f) => f[0].toUpperCase() + f.slice(1)).join('. ')}.`];
}

/** What the top (sign 1) or the bottom (-1) of the plot hides of a curve: where, how much of it, and a highest or lowest point it turns at. */
function cutOff(c: Curve, spec: PlotSpec, sign: 1 | -1): { where: [number, number][]; part: number; turn: [number, number] | null } | null {
  const edge = spec.yRange[sign > 0 ? 1 : 0];
  const share = heightShare(spec);
  const out = (i: number) => sign * (c.ys[i] - edge) > 0 && !(spec.yScale === 'log' && c.ys[i] <= 0) && share(c.ys[i], edge) > ON_CURVE;
  const where = stretches(c.xs, out);
  if (!where.length) return null;
  // At a pole the largest sample is no turning point: the next one is on the other side of the plot.
  const turn = c.xs.findIndex((_, i) => i > 0 && i < c.xs.length - 1 && [i - 1, i, i + 1].every((k) => out(k) && Number.isFinite(c.ys[k])) && sign * (c.ys[i] - c.ys[i - 1]) >= 0 && sign * (c.ys[i] - c.ys[i + 1]) > 0
    && !findJump(c.f, c.xs[i - 1], c.xs[i]) && !findJump(c.f, c.xs[i], c.xs[i + 1]));
  return { where, part: c.xs.filter((_, i) => out(i)).length / c.xs.length, turn: turn > 0 ? [c.xs[turn], c.ys[turn]] : null };
}
const cutText = (cut: NonNullable<ReturnType<typeof cutOff>>, sign: 1 | -1) =>
  `cut off ${sign > 0 ? 'above the top' : 'below the bottom'} of the plot for ${listed(cut.where)} (${cut.part < 0.01 ? 'under 1' : Math.round(cut.part * 100)}% of the curve${cut.turn ? `, with its ${sign > 0 ? 'highest' : 'lowest'} point at ${at(...cut.turn)}` : ''})`;

function meetings(a: Curve, b: Curve, y0: number, y1: number): string[] {
  const from = Math.max(a.from, b.from);
  const to = Math.min(a.to, b.to);
  const touch = 1e-3 * (y1 - y0);
  if (from > to) return [];
  if (from === to) {
    const [ya, yb] = [a.f(from), b.f(from)];
    if (!Number.isFinite(ya) || !Number.isFinite(yb)) return [];
    return [Math.abs(ya - yb) <= touch ? `${a.name} and ${b.name} join at ${at(from, ya)}.` : `${a.name} and ${b.name} do not join: at x = ${num(from)} they are at ${num(ya)} and ${num(yb)}.`];
  }
  const d = (x: number) => a.f(x) - b.f(x);
  const xs = Array.from({ length: SAMPLES + 1 }, (_, i) => from + ((to - from) * i) / SAMPLES);
  const ds = xs.map(d);
  // Where they lie on each other, and not only touch closely. Two ways to write one formula differ by the last digits of a float.
  const noise = 1e-12 * Math.max(Math.abs(y0), Math.abs(y1), y1 - y0);
  const same = stretches(xs, (i) => Math.abs(ds[i]) <= noise).filter(([p, q]) => q - p > 0.05 * (to - from));
  const drawnApart = xs.some((x, i) => Math.abs(ds[i]) > noise || (Number.isNaN(ds[i]) && Number.isFinite(a.f(x)) !== Number.isFinite(b.f(x))));
  if (same.length && !drawnApart) return [`${a.name} and ${b.name} are the same line where both are drawn.`];
  const found: number[] = [];
  for (let i = 0; i < xs.length; i++) {
    if (!Number.isFinite(ds[i])) continue;
    if (ds[i] === 0) { found.push(xs[i]); continue; }
    if (i && Number.isFinite(ds[i - 1]) && ds[i - 1] * ds[i] < 0) {
      let [lo, hi] = [xs[i - 1], xs[i]];
      for (let k = 0; k < 50; k++) { const mid = (lo + hi) / 2; if (d(mid) * ds[i - 1] > 0) lo = mid; else hi = mid; }
      // The sign also changes across a pole or a jump, where the curves are still apart.
      if (Math.abs(d(hi)) <= touch) found.push(hi);
    }
  }
  const apart = found.filter((x) => !same.some(([p, q]) => x >= p && x <= q));
  return [
    ...(same.length ? [`${a.name} and ${b.name} are the same line for ${listed(same)}, and differ elsewhere.`] : []),
    ...(apart.length && apart.length <= 12 ? [`${a.name} and ${b.name} meet at ${apart.map((x) => at(x, a.f(x))).join(', ')}.`] : []),
  ];
}

/** The spec with one range widened, around its middle, until one unit is equally long on both axes. Unchanged when that cannot be done (canEqualizeUnits). */
export function withEqualUnits(spec: PlotSpec): PlotSpec {
  if (!canEqualizeUnits(spec)) return spec;
  const widen = ([lo, hi]: [number, number], span: number): [number, number] => {
    const extra = (span - (hi - lo)) / 2;
    // Rounded to a small part of the span and not of the number: the range 999999.6 to 1000001.4 is not 1000000 to 1000000.
    const decimals = Math.min(100, Math.max(0, 5 - Math.floor(Math.log10(span))));
    return [Number((lo - extra).toFixed(decimals)), Number((hi + extra).toFixed(decimals))];
  };
  let out = spec;
  // Another y range can have longer numbers beside the axis, which make the plot narrower, so the result is measured again.
  for (let i = 0; i < 4; i++) {
    const { width, height } = plotArea(out);
    const dx = out.xRange[1] - out.xRange[0];
    const dy = out.yRange[1] - out.yRange[0];
    const wanted = (dy * width) / height;
    if (Math.abs(dx / wanted - 1) < 0.005) break;
    // A curve with no domain fills the axis, so a widened x axis would draw more of it: its domain becomes the range it had.
    out = dx < wanted
      ? { ...out, xRange: widen(out.xRange, wanted), functions: out.functions.map((f) => ({ ...f, domain: f.domain ?? spec.xRange })) }
      : { ...out, yRange: widen(out.yRange, (dx * height) / width) };
  }
  return out;
}
