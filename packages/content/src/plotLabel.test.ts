import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelRuns, labelSvg, labelWidth } from './plotLabel.ts';

/** A label with its indices in ‹› and its exponents in «». */
const drawn = (label: string) => labelRuns(label).map((r) => (r.kind === 'n' ? r.text : r.kind === 'sub' ? `‹${r.text}›` : `«${r.text}»`)).join('');

test('labelRuns: indices and exponents, with their brackets gone', () => {
  for (const [label, want] of [
    ['x^10', 'x«10»'], ['x^2+2, x<=1', 'x«2»+2, x≤1'], ['e^{-0.3t} cos(2t)', 'e«−0.3t» cos(2t)'], ['1-e^-(t-2)', '1-e«−(t−2)»'], ['1/T (K^-1)', '1/T (K«−1»)'],
    ['η = 1 − 1/r^(γ−1)', 'η = 1 − 1/r«γ−1»'], ['f_s^max / (mg)', 'f‹s›«max» / (mg)'], ['v_{max} t', 'v‹max› t'], ['r₁, v_θ,1', 'r₁, v‹θ,1›'],
    ['x_bar = 2', 'x̄ = 2'], ['x^0.5', 'x«0.5»'], ['x^2,5', 'x«2,5»'], ['x^2, x^3', 'x«2», x«3»'], ['pK_a1', 'pK‹a1›'], ['e^(-x^2)', 'e«−x²»'], ['k_H p_i', 'k‹H› p‹i›'], ['(E_a/R)(1/T)', '(E‹a›/R)(1/T)'],
  ]) assert.equal(drawn(label), want, label);
});

test('labelRuns: bare indices and chemical formulas', () => {
  for (const [label, want] of [
    ['x0, f(x0)', 'x‹0›, f(x‹0›)'], ['m2 / m1', 'm‹2› / m‹1›'], ['v/v0', 'v/v‹0›'], ['v1,fin = v2,in', 'v‹1,fin› = v‹2,in›'], ['(x0,y0)', '(x‹0›,y‹0›)'], ['θ1 = 30°', 'θ‹1› = 30°'],
    ['[CO2]0 = [H2]0', '[CO‹2›]‹0› = [H‹2›]‹0›'], ['H2O', 'H‹2›O'], ['AsH3', 'AsH‹3›'], ['Pila Cu2+/Cu', 'Pila Cu«2+»/Cu'], ['Ca^2+', 'Ca«2+»'], ['S^2-', 'S«2−»'],
    ['F/(m1+m2)', 'F/(m‹1›+m‹2›)'], ['(m1-m2)/(m1+m2)', '(m‹1›-m‹2›)/(m‹1›+m‹2›)'], ['f(m2)', 'f(m‹2›)'], ['2H2 + O2 -> 2H2O', '2H‹2› + O‹2› -> 2H‹2›O'], ['Al2(SO4)3', 'Al‹2›(SO‹4›)‹3›'],
    ['SO42-', 'SO‹4›«2−»'], ['PO43-', 'PO‹4›«3−»'], ['NH4+', 'NH‹4›«+»'], ['OH-', 'OH«−»'], ['Cl- e Na+', 'Cl«−» e Na«+»'], ['2 H+', '2 H«+»'], ['H+ (aq)', 'H«+» (aq)'], ['m2/s1', 'm‹2›/s‹1›'], ['[Cu(NH3)4]2+', '[Cu(NH‹3›)‹4›]«2+»'], ['N2O4 <=> 2NO2', 'N‹2›O‹4› ⇌ 2NO‹2›'],
  ]) assert.equal(drawn(label), want, label);
});

test('labelRuns: Greek letters and signs written by name', () => {
  for (const [label, want] of [
    ['Ae^(-gamma t)', 'Ae«−γ t»'], ['cos^2(phi)', 'cos«2»(φ)'], ['Delta G (kJ/mol)', 'ΔG (kJ/mol)'], ['E = h\\nu - \\Phi', 'E = hν - Φ'], ['x = -pi/2', 'x = -π/2'],
    ['lambda_1', 'λ‹1›'], ['sqrt(|x|)', '√(|x|)'], ['radice di (2gh)', '√(2gh)'], ['m2 >> m1', 'm‹2› ≫ m‹1›'], ['$K_c$', 'K‹c›'],
  ]) assert.equal(drawn(label), want, label);
});

test('labelRuns: words, units and numbers stay as they are', () => {
  for (const label of ['pressione (N/m2)', 'area (m2)', 'portata (m3/s)', 'a (m/s2)', 'V (m3/mol)', 'Q = 2 m3/s', 'portata m3/s', '10 m2', 'x-2', 'V+', 'F+ 1', 'F- G', 'F+ (x)', '\\constructor', 'pressione (psi)', 'costo ($)', 'PM10', 'acciaio S235', 'età', 'chi', 'Fase2', 't = 20 s', 'p = 1,10 V', '(0,1)', 'e²', 'v₀ = 10 m/s', 'spin', 'a_', '^', 'x^()', 'x_{', '2x', 'sin x', "x'(t*)"]) assert.equal(drawn(label), label);
});

test('labelSvg: every shift is undone, the text is escaped, and scripts take less room', () => {
  assert.equal(labelSvg('x^2 < y_1', 10), 'x<tspan dy="-3.8" font-size="7.2">2</tspan><tspan dy="3.8"> &lt; y</tspan><tspan dy="2.2" font-size="7.2">1</tspan>');
  assert.equal(labelSvg('a & "b"', 12), 'a &amp; &quot;b&quot;');
  assert.ok(labelWidth('v_{max}', 12) < labelWidth('vmax', 12));
});

test('labelRuns: a long label with many open brackets is read in linear time', () => {
  const start = performance.now();
  labelRuns('^('.repeat(100));
  labelRuns('_{'.repeat(100));
  assert.ok(performance.now() - start < 200);
});
