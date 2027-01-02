import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HistoryRevision } from '@smartbuilder/domain';
import { changeSnippet, groupVersions, restoredNote } from './history.ts';

const rev = (id: string, markdown: string, o: Partial<HistoryRevision> = {}): HistoryRevision => ({
  id, projectId: 'p1', nodeId: 's1', kind: 'section', markdown, origin: 'human', model: null, parentRevId: null, restoredFromId: null,
  status: 'superseded', citations: {}, createdAt: '2026-12-03T10:15:00.000Z', figureNote: null, ...o,
});

const intro = 'Il limite di una successione descrive il comportamento dei termini quando l’indice cresce senza limite.';

test('each version shows what it changed, not the same first paragraph', () => {
  const a = rev('a', `${intro}\n\nSe $a_n \\to L$ allora ogni sottosuccessione tende a $L$.\n\nEsempio finale.`);
  const b = rev('b', `${intro}\n\nSe $a_n \\to L$ allora ogni sottosuccessione estratta tende a $L$.\n\nEsempio finale.`, { parentRevId: 'a' });
  const c = rev('c', `${intro}\n\nSe $a_n \\to L$ allora ogni sottosuccessione estratta tende a $L$.`, { parentRevId: 'b' });
  const revs = [c, b, a];
  // The first version has nothing to compare with: the start of its text.
  assert.equal(changeSnippet(a, revs), `${intro} Se $a_n \\to L$ allora ogni sottosuccessione tende a $L$. Esempio finale.`);
  assert.equal(changeSnippet(b, revs), '…$a_n \\to L$ allora ogni sottosuccessione estratta tende a $L$.');
  assert.equal(changeSnippet(c, revs), 'Removed: Esempio finale.');
  // A long formula before the change does not push the change out of the snippet.
  const long = `Vale $${'x+'.repeat(120)}1$ crescente.`;
  const g = rev('g', long.replace('crescente', 'decrescente'), { parentRevId: 'f' });
  assert.match(changeSnippet(g, [g, rev('f', long)]), /^… decrescente\.$/);
  // A change inside a formula starts the snippet at the formula; one longer than a snippet is cut as text. Otherwise the cut
  // never splits a formula, a reference or a link, so the snippet can be drawn.
  const inFormula = rev('h', long.replace('1$', '2$'), { parentRevId: 'f' });
  assert.match(changeSnippet(inFormula, [inFormula, rev('f', long)]), /^…\$x\+x\+.*…$/);
  const ref = `${'Parola '.repeat(24)}come in {{formula:@decibel}} e [la sezione](ref:section/s2) e altro testo ancora.`;
  assert.equal(changeSnippet(rev('r', ref), []), `${'Parola '.repeat(24)}come in …`);
});

test('a Restore shows what it changed against the text it replaced, not the unchanged first paragraph', () => {
  // Release check of 0.7.1-alpha: a Restore showed the start of the text, which it had not changed.
  const a = rev('a', `${intro}\n\nIl calcolo procede in tre passi.`);
  const b = rev('b', `${intro}\n\nIl calcolo procede in tre passi (modifica due).`, { parentRevId: 'a' });
  const c = rev('c', a.markdown, { parentRevId: 'b', restoredFromId: 'a' });
  assert.equal(changeSnippet(c, [c, b, a]), 'Il calcolo procede in tre passi.');
  const d = rev('d', intro, { parentRevId: 'c', restoredFromId: 'x' });
  assert.equal(changeSnippet(d, [d, c, b, a]), 'Removed: Il calcolo procede in tre passi.');
});

test('a snippet is plain text: a box reads as its label and title, and emphasis markers go, but not from maths or code', () => {
  const box = ':::definition{title="amplificatore operazionale ideale"}\nUn amplificatore è **ideale** se la sua impedenza è _infinita_ e $a_n \\to *$ e $b_n$.\n:::';
  assert.equal(changeSnippet(rev('a', box), []), 'Definizione (amplificatore operazionale ideale). Un amplificatore è ideale se la sua impedenza è infinita e $a_n \\to *$ e $b_n$.');
  assert.equal(changeSnippet(rev('t', ':::theorem{kind="proposition" id="2.1"}\nVale *sempre*.\n:::'), []), 'Proposizione. Vale sempre.');
  assert.equal(changeSnippet(rev('e', ':::example\nSi calcoli $x$.\n\n:::solution\nVale $x = 1$.\n:::\n:::'), []), 'Esempio. Si calcoli $x$. Svolgimento. Vale $x = 1$.');
  // The same line in code is text, as the reader shows it.
  assert.equal(changeSnippet(rev('k', ':::example\nSi scrive:\n\n```\n:::solution\n```\n:::'), []), 'Esempio. Si scrive: ``` :::solution ```');
  const parent = rev('p', 'Prima.\n\n:::remark\nUna nota.\n:::');
  assert.equal(changeSnippet(rev('q', 'Prima.', { parentRevId: 'p' }), [parent]), 'Removed: Osservazione. Una nota.');
  // Emphasis around a formula goes too, and the formula stays (CodeRabbit's review of #173).
  assert.equal(changeSnippet(rev('e', '**Per $x_1$ vale** e _con $y$_.'), []), 'Per $x_1$ vale e con $y$.');
  // Code keeps its underscores and asterisks (GPT Sol's review of #173).
  assert.equal(changeSnippet(rev('c', 'Il metodo `__init__` e il **costruttore** `a*b*c`.\n\n```\nx = __name__ * 2\n```'), []), 'Il metodo `__init__` e il costruttore `a*b*c`. ``` x = __name__ * 2 ```');
});

test('two Restores of versions written in the same minute name them with the seconds', () => {
  const a = rev('a', 'Uno.', { createdAt: '2026-12-03T10:15:07.000Z' });
  const b = rev('b', 'Due.', { createdAt: '2026-12-03T10:15:41.000Z' });
  const c = rev('c', 'Tre.', { createdAt: '2026-12-03T10:20:00.000Z' });
  const revs = [c, b, a];
  const first = restoredNote('a', revs);
  const second = restoredNote('b', revs);
  assert.notEqual(first, second);
  // The expected times are written in the machine's time zone, as the note writes them.
  const local = (iso: string, second: boolean) => new Date(iso).toLocaleString('en-GB', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...(second ? { second: '2-digit' } : {}) });
  assert.equal(first, `Restored the version of ${local(a.createdAt, true)}`);
  assert.equal(second, `Restored the version of ${local(b.createdAt, true)}`);
  assert.equal(restoredNote('c', revs), `Restored the version of ${local(c.createdAt, false)}`, 'a version alone in its minute keeps the short time');
  assert.equal(restoredNote('gone', revs), 'Restored an earlier version');
});

test('a figure in a snippet reads as its caption, and no ::: line shows as written', () => {
  const figure = (caption: string) => `:::image{src="assets/a.svg" alt="x"${caption}}\n:::`;
  assert.equal(changeSnippet(rev('i', figure(' caption="Il circuito di prova"')), []), 'Il circuito di prova');
  assert.equal(changeSnippet(rev('j', figure('')), []), 'Picture');
  assert.equal(changeSnippet(rev('f', ':::formula{key="v" label="Velocità"}\n$$v = s/t$$\n:::'), []), '$$v = s/t$$');
});

test('edits by hand in one sitting fold together, but never the version before the text in the book', () => {
  const at = (minute: number) => `2027-01-02T14:${String(minute).padStart(2, '0')}:00.000Z`;
  const ids = (revs: HistoryRevision[]) => groupVersions(revs).map((g) => g.map((r) => r.id));
  const old = [rev('c', 'c', { createdAt: at(16) }), rev('b', 'b', { createdAt: at(15) }), rev('a', 'a', { createdAt: at(1) }), rev('ai', 'x', { origin: 'ai', createdAt: at(0) })];
  // A delete is the text in the book now: the first Restore on screen is the version just before it.
  assert.deepEqual(ids([rev('deleted', 'd', { status: 'current', createdAt: at(17) }), ...old]), [['deleted'], ['c', 'b'], ['a'], ['ai']]);
  assert.deepEqual(ids([rev('back', 'c', { status: 'current', restoredFromId: 'c', createdAt: at(18) }), rev('deleted', 'd', { createdAt: at(17) }), ...old]), [['back'], ['deleted', 'c', 'b'], ['a'], ['ai']]);
});
