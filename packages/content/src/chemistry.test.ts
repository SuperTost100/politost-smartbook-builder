import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chemistryPlain, chemistryText, figureFiles } from './chemistry.ts';
import { lintSection } from './lint.ts';

const prose = (md: string) => chemistryText(md).text;

test('a chemical formula with plain digits in prose becomes inline maths in the book\'s convention', () => {
  // Chimica di base writes $\mathrm{H_2O}$, $\mathrm{SO_4^{2-}}$, $\mathrm{Na^+}$.
  assert.equal(prose('Il cloruro MgCl2 e AlCl3 si sciolgono.'), 'Il cloruro $\\mathrm{MgCl_2}$ e $\\mathrm{AlCl_3}$ si sciolgono.');
  assert.equal(prose('Gli ioni Zn2+ e PO4^3- formano il sale Ca3(PO4)2.'), 'Gli ioni $\\mathrm{Zn^{2+}}$ e $\\mathrm{PO_4^{3-}}$ formano il sale $\\mathrm{Ca_3(PO_4)_2}$.');
  assert.equal(prose('Lo ione NH4+ e lo ione H3O+, poi Na+ e Cl-.'), 'Lo ione $\\mathrm{NH_4^+}$ e lo ione $\\mathrm{H_3O^+}$, poi $\\mathrm{Na^+}$ e $\\mathrm{Cl^-}$.');
  assert.equal(prose('Il glucosio C6H12O6 e lo ione SO42- (scritto SO4^{2-}) o Pb^{2+} e K^+.'), 'Il glucosio $\\mathrm{C_6H_{12}O_6}$ e lo ione $\\mathrm{SO_4^{2-}}$ (scritto $\\mathrm{SO_4^{2-}}$) o $\\mathrm{Pb^{2+}}$ e $\\mathrm{K^+}$.');
  assert.equal(prose('La **CO2** gassosa, CO2(g), e il quarzo, tetraedri (SiO4)^4-.'), 'La **$\\mathrm{CO_2}$** gassosa, $\\mathrm{CO_2(g)}$, e il quarzo, tetraedri $\\mathrm{(SiO_4)^{4-}}$.');
  assert.equal(prose("L'etene H2C=CH2 e (CO2) fra parentesi."), "L'etene $\\mathrm{H_2C=CH_2}$ e ($\\mathrm{CO_2}$) fra parentesi.");
  assert.equal(prose('### Diagrammi di stato di H2O e CO2'), '### Diagrammi di stato di $\\mathrm{H_2O}$ e $\\mathrm{CO_2}$');
  // TeX written outside maths, and a coefficient.
  assert.equal(prose('Lo ione ammonio NH_4^+ e Hg_2^{2+}; poi 2H2O e 3CO2.'), 'Lo ione ammonio $\\mathrm{NH_4^+}$ e $\\mathrm{Hg_2^{2+}}$; poi $2\\,\\mathrm{H_2O}$ e $3\\,\\mathrm{CO_2}$.');
  // A diatomic molecule of an element is a formula; a reaction keeps its operators.
  assert.equal(prose('2 H2 + O2 danno acqua, e F2 e Cl2 sono gas.'), '2 $\\mathrm{H_2}$ + $\\mathrm{O_2}$ danno acqua, e $\\mathrm{F_2}$ e $\\mathrm{Cl_2}$ sono gas.');
});

test('text that is not a chemical formula is left alone', () => {
  for (const md of [
    'La domanda D2 e la D1, poi il punto T1 e T2.',
    'Configurazione 1s2 2s2 2p6 e 3d5, [Ne]3s1.',
    'A pH 7 la soluzione è neutra; Ka e Kb, pKa.',
    'Si veda la sezione 2.3 e il paragrafo 4.1.',
    'La diluizione C1V1 = C2V2 e le pressioni P1 e P2, il volume V2.',
    'Foto: Wikimedia Commons, CC0. Traduzione di Gb89.2.',
    'Il modello AX3E e AX2E2, e la notazione VSEPR.',
    'I metalli del gruppo 1A e 2A, il 4He e le costanti K_a, K_w, E_a.',
    'Il ferro Fe(III) e il legame S-F, il gruppo -OH e NaCl.',
    'Una funzione f2 e x2, poi B2 come etichetta e C2 come domanda.',
    'Il file `CO2.svg` e il codice `H2O = 1`.',
    'In formula $H2O$ resta, e $$CO2$$ anche.',
    'Il link [vedi](ref:section/H2O) e {{formula:@co2-bilancio}}.',
  ]) assert.equal(prose(md), md, md);
  const block = ':::formula{key="h2o" label="H2O"}\n$$CO2$$\n:::';
  assert.equal(prose(block), block);
  assert.equal(prose(':::theorem{title="Legge di H2O"}\nTesto.\n:::'), ':::theorem{title="Legge di H2O"}\nTesto.\n:::', 'a box title is an attribute, not prose');
  assert.equal(prose('```\nH2O = 1\n```'), '```\nH2O = 1\n```');
});

test('an indexed quantity on a line holds back only the tokens made of its own letters, and a file name is no formula', () => {
  assert.equal(prose('A T1, H2O e CO2.'), 'A T1, $\\mathrm{H_2O}$ e $\\mathrm{CO_2}$.');
  assert.equal(prose('Con C1V1 = C2V2 si diluisce, e si libera CO2.'), 'Con C1V1 = C2V2 si diluisce, e si libera $\\mathrm{CO_2}$.');
  assert.equal(prose('Il file CO2.svg mostra la molecola.'), 'Il file CO2.svg mostra la molecola.');
  assert.equal(chemistryPlain('Figura in CO2.png').text, 'Figura in CO2.png');
  assert.equal(prose('Si libera CO2.'), 'Si libera $\\mathrm{CO_2}$.');
});

test('an element written twice is a formula when the sentence is about molecular orbitals', () => {
  assert.equal(prose('Il diagramma MO di B2 mostra due elettroni spaiati.'), 'Il diagramma MO di $\\mathrm{B_2}$ mostra due elettroni spaiati.');
  assert.equal(prose('Lo ione C2 compare nella domanda.'), 'Lo ione C2 compare nella domanda.');
});

test('in the alt and caption of a figure a formula becomes Unicode subscripts and superscripts', () => {
  const img = ':::image{src="assets/a-h2o2.svg" alt="Precipitato di PbI2 e H2O2" caption="Ione solfato SO4 2- (SO4^2-), Mn2+, H3O+ e NH4+"}\n:::';
  assert.equal(prose(img), ':::image{src="assets/a-h2o2.svg" alt="Precipitato di PbI₂ e H₂O₂" caption="Ione solfato SO₄²⁻ (SO₄²⁻), Mn²⁺, H₃O⁺ e NH₄⁺"}\n:::');
  assert.equal(chemistryPlain('Etilene (H2C=CH2), CO2(g), Ca3(PO4)2, foto CC0').text, 'Etilene (H₂C=CH₂), CO₂(g), Ca₃(PO₄)₂, foto CC0');
  assert.equal(chemistryPlain('Diagramma MO di B2, stati T1 e T2').text, 'Diagramma MO di B₂, stati T1 e T2');
  assert.equal(chemistryPlain('La reazione Fe + 2H+ → Fe2+ + H2').text, 'La reazione Fe + 2H⁺ → Fe²⁺ + H₂');
});

test('every change is listed with its line, and the text is lint-clean and stable after the change', () => {
  const md = 'Il sale MgCl2.\n\n:::image{src="assets/x.svg" alt="NH4+" caption="C"}\n:::\n\nE poi Zn2+.';
  const r = chemistryText(md);
  assert.deepEqual(r.changes.map((c) => [c.line, c.before, c.after]), [[1, 'MgCl2', '$\\mathrm{MgCl_2}$'], [3, 'NH4+', 'NH₄⁺'], [6, 'Zn2+', '$\\mathrm{Zn^{2+}}$']]);
  assert.equal(chemistryText(r.text).text, r.text);
  assert.deepEqual(lintSection(r.text, { sectionId: 's', language: 'it' }).filter((f) => f.severity !== 'minor'), []);
});

test('review of #171: a plus sign that joins two species of a reaction stays a plus sign', () => {
  assert.equal(prose('La combustione CH4+ O2 → CO2+ H2O libera calore.'), 'La combustione $\\mathrm{CH_4}$+ $\\mathrm{O_2}$ → $\\mathrm{CO_2}$+ $\\mathrm{H_2O}$ libera calore.');
  assert.equal(chemistryPlain('CH4+ 2O2 → CO2+ 2H2O').text, 'CH₄+ 2O₂ → CO₂+ 2H₂O');
  for (const arrow of ['$→$', '$\\rightarrow$', '$\\to$']) assert.equal(chemistryPlain(`CH4+ O2 ${arrow} CO2+ H2O`).text, `CH₄+ O₂ ${arrow} CO₂+ H₂O`, 'the arrow may be a formula');
  assert.equal(chemistryText('NH4+ Cl- con `->` nel codice').text, '$\\mathrm{NH_4^+}$ $\\mathrm{Cl^-}$ con `->` nel codice');
  assert.match(chemistryText('N2+ 3H2 <=> 2NH3').text, /^\$\\mathrm\{N_2\}\$\+ /, '<=> is an arrow, not a tag');
  // An ion keeps its charge, in a reaction too, and outside one a list of ions is a list of ions.
  assert.equal(chemistryPlain('Fe + 2H+ → Fe2+ + H2').text, 'Fe + 2H⁺ → Fe²⁺ + H₂');
  assert.equal(chemistryPlain('NH4+ Cl- in soluzione').text, 'NH₄⁺ Cl⁻ in soluzione');
});

test('review of #171: the number after a bracketed complex is its charge', () => {
  assert.equal(chemistryPlain('Ferricianuro [Fe(CN)6]3- e [Cu(NH3)4]2+').text, 'Ferricianuro [Fe(CN)₆]³⁻ e [Cu(NH₃)₄]²⁺');
  assert.equal(prose('Lo ione [Fe(CN)6]3- è stabile.'), 'Lo ione $\\mathrm{[Fe(CN)_6]^{3-}}$ è stabile.');
});

test('review of #171: an image line inside fenced code is code', () => {
  const md = '```\n:::image{src="assets/x.svg" alt="H2O" caption="CO2"}\n:::\n```';
  assert.equal(prose(md), md);
  assert.deepEqual(figureFiles(md), []);
  assert.deepEqual(figureFiles(`${md}\n\n:::image{src="assets/y.svg" alt="H2O"}\n:::`), ['y.svg']);
});
