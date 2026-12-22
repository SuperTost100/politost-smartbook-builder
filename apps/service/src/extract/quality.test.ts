import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPage, classifyPages } from './quality.ts';

// Synthetic pages written for these tests: they imitate the shapes found in real course files
// without copying any of them.
const PROSE = [
  'Il corso presenta i concetti principali della materia e mostra come applicarli a casi reali.',
  'Ogni capitolo comincia con una breve introduzione, poi passa agli esempi e chiude con gli esercizi.',
  'Gli studenti lavorano in gruppo su un progetto che raccoglie dati, li analizza e ne discute i risultati.',
  'La valutazione tiene conto della relazione scritta, della presentazione orale e della partecipazione.',
  'Le lezioni si tengono in aula il martedì e il giovedì, mentre il laboratorio si svolge il venerdì.',
].join('\n');

test('clean prose is good', () => {
  assert.equal(classifyPage(PROSE).quality, 'good');
});

test('words broken by substituted glyphs make the page garbled', () => {
  const page = `${PROSE}\nLa conEgurazione del se%ore dipende dalla crea4vità e dalla qualiEca delle persone.\nIl modello deEnisce i conEni del mercato.`;
  assert.equal(classifyPage(page).quality, 'garbled');
});

test('base64 data in the text layer makes the page garbled', () => {
  const page = `${PROSE}\nQk1vZGVsbG9EaUVzZW1waW8xMjM0NTY3ODkw iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB4Q== R0lGODlhAQABAIAAAP8AAP8AAAAAACwAAAAAAQ1`;
  assert.equal(classifyPage(page).quality, 'garbled');
});

test('code with camelCase names and digits inside names stays good', () => {
  // A handout page: prose around a short listing, as course notes print them.
  const page = [
    PROSE,
    'Esempio di script per tracciare una funzione:',
    'x = linspace(0, 2*pi, 100);',
    'yValues = sin(x) .* exp(-x);',
    'plot(x, yValues, \'r--\');',
    'disp([\'Massimo: \', num2str(max(yValues))]);',
    'maxIter = 50; tolRel = 1e-6;',
    'for k = 1:maxIter',
    '  xNew = x - f(x) / df(x);',
    'end',
    'Lo script stampa il valore massimo e si ferma dopo cinquanta iterazioni.',
  ].join('\n');
  assert.equal(classifyPage(page).quality, 'good');
  assert.equal(classifyPages([page, page, page])[0].quality, 'good');
});

test('code whose identifiers hold digits other than 2, or member access between dots, stays good', () => {
  const page = [
    PROSE,
    'const utf8encode = encoder;',
    'const utf8decode = decoder;',
    'const sha1digest = hasher;',
    'const input = data;',
    'const output = input;',
    'const width = frame.x.length;',
  ].join('\n');
  assert.equal(classifyPage(page).quality, 'good');
  // A word broken by the font is still found next to the code.
  assert.equal(classifyPage(`${page}\nIl se%ore e i se%ori delle imprese.`).quality, 'garbled');
});

test('a function name written twice in prose stays good, and one capital in two different words is garbled', () => {
  const named = `${PROSE}\nLa rete si allena con trainNetwork, che riceve i dati e le opzioni.\nAlla fine trainNetwork restituisce la rete allenata.`;
  assert.equal(classifyPage(named).quality, 'good');
  const broken = `${PROSE}\nLa conEgurazione resta la stessa.\nLa qualiEca dei lavoratori conta.`;
  assert.equal(classifyPage(broken).quality, 'garbled');
});

test('a list with dashes on their own lines stays good', () => {
  const items = ['la domanda di beni culturali', 'le imprese creative del territorio', 'il ruolo delle istituzioni pubbliche', 'le politiche di sostegno', 'la formazione dei lavoratori', 'il turismo legato agli eventi'];
  const page = `I temi del corso sono questi:\n${items.map((i) => `-\n${i.charAt(0).toUpperCase()}${i.slice(1)}`).join('\n')}`;
  assert.equal(classifyPage(page).quality, 'good');
});

test('one odd word is good alone but garbled in a file whose font breaks words', () => {
  const quiet = `${PROSE}\nLa conEgurazione scelta resta la stessa per tutto il semestre.`;
  assert.equal(classifyPages([PROSE, quiet, PROSE])[1].quality, 'good');
  const broken = `${PROSE}\nIl se%ore crea4vo cresce, e la qualiEca dei lavoratori conta.`;
  const out = classifyPages([broken, broken, broken, quiet]);
  assert.deepEqual(out.map((p) => p.quality), ['garbled', 'garbled', 'garbled', 'garbled']);
});

test('a file whose prose never holds fi, ff or fl marks long pages without them as garbled', () => {
  // The same prose with the ligatures dropped, as a font that loses them would leave it.
  const lost = [
    'La deinizione del problema richiede eicienza e una veriica attenta dei dati raccolti nel corso del progetto.',
    'Le dierenze tra i due metodi sono signiicative, e la conigurazione inale dipende dal lusso dei materiali.',
    'Il coeiciente misurato in laboratorio conferma la teoria, mentre la supericie del campione resta uniforme.',
  ].join('\n');
  const long = Array.from({ length: 8 }, () => `${PROSE}\n${lost}`).join('\n');
  const out = classifyPages(Array.from({ length: 4 }, () => long));
  assert.ok(out.every((p) => p.quality === 'garbled'));

  const kept = lost.replace('deinizione', 'definizione').replace('eicienza', 'efficienza').replace('veriica', 'verifica')
    .replace('dierenze', 'differenze').replace('signiicative', 'significative').replace('conigurazione', 'configurazione')
    .replace('inale', 'finale').replace('lusso', 'flusso').replace('coeiciente', 'coefficiente').replace('supericie', 'superficie');
  const fine = Array.from({ length: 8 }, () => `${PROSE}\n${kept}`).join('\n');
  assert.ok(classifyPages(Array.from({ length: 4 }, () => fine)).every((p) => p.quality === 'good'));
});

test('formulas written as text and tables of short cells stay good', () => {
  const formulas = `${PROSE}\nLa legge dei gas dice che P = k T, quindi Pa/Ta = Pb/Tb a volume costante.\nLa reazione H2O + CO2 → H2CO3 avviene in soluzione acquosa.`;
  assert.equal(classifyPage(formulas).quality, 'good');
  const table = 'Tabella 3. Simboli dei grafici\nColore\nSignificato\nSimbolo\nSignificato\nr\nrosso\no\ncerchio\nb\nblu\nx\ncroce\ng\nverde\n+\npiù';
  assert.equal(classifyPage(`${PROSE}\n${table}`).quality, 'good');
});
