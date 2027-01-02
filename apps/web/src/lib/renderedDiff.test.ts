import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { bothSides, markedChanges } from './renderedDiff.ts';

const { document } = new JSDOM('').window;
const dom = (html: string) => { const d = document.createElement('div'); d.innerHTML = html; return d as unknown as Element; };
/** The text with [+new+] and [-old-]. */
const shown = (e: Element) => e.innerHTML.replace(/<ins class="df-add">/g, '[+').replace(/<\/ins>/g, '+]').replace(/<del class="df-del">/g, '[-').replace(/<\/del>/g, '-]');
const marked = (a: string, b: string) => shown(markedChanges(dom(a), dom(b)).root);

test('whole words are compared, words next to each other share a mark, and an old word stands before the one that replaced it', () => {
  assert.equal(
    marked('<p>Questa sezione fissa le operazioni e i simboli che useremo ovunque.</p>', '<p>Questa sezione fissa le operazioni tra insiemi e i simboli logici che useremo ovunque: i quantificatori.</p>'),
    '<p>Questa sezione fissa le operazioni [+tra insiemi+] e i simboli [+logici+] che useremo [-ovunque.-] [+ovunque: i quantificatori.+]</p>');
  assert.equal(marked('<p>Uno due.</p>', '<p>Uno due.</p>'), '<p>Uno due.</p>');
  assert.equal(marked('<p>Prima parola</p>', '<p>parola</p>'), '<p>[-Prima-] parola</p>');
});

test('a formula is one word, bold and structure stay, and nothing of the reader\'s own drawing is compared', () => {
  const math = (tex: string) => `<span class="katex"><span class="katex-mathml"><math><annotation encoding="application/x-tex">${tex}</annotation></math></span><span class="katex-html" aria-hidden="true">${tex} drawn</span></span>`;
  const out = markedChanges(dom(`<p>Vale <strong>sempre</strong> ${math('x&lt;4')} qui</p>`), dom(`<p>Vale <strong>spesso</strong> ${math('x&lt;5')} qui</p>`)).root;
  assert.equal(out.querySelectorAll('ins .katex').length, 1);
  assert.equal(out.querySelectorAll('del .katex').length, 1);
  assert.equal(out.querySelector('del strong')?.textContent, 'sempre');
  assert.equal(marked('<details><summary><svg></svg>Dimostrazione</summary><p>Ovvio.</p></details>', '<details><summary><svg></svg>Dimostrazione</summary><p>Segue.</p></details>').includes('<details open="">'), true);
});

test('words that opened a paragraph go in front of it, and those that ended one stay at its end', () => {
  assert.equal(marked('<p>Uno.</p><p>Due tre.</p>', '<p>Uno.</p><p>tre.</p>'), '<p>Uno.</p><p>[-Due-] tre.</p>');
  assert.equal(marked('<p>Uno due.</p><p>Tre.</p>', '<p>Uno</p><p>Tre.</p>'), '<p>Uno [-due.-]</p><p>Tre.</p>');
});

test('before and after keep their own words and leave the passages they were made from alone', () => {
  const [a, b] = [dom('<p id="x">Uno due tre</p>'), dom('<p>Uno quattro tre</p>')];
  const s = bothSides(a, b);
  assert.deepEqual([shown(s.before), shown(s.after)], ['<p>Uno [-due-] tre</p>', '<p>Uno [+quattro+] tre</p>']);
  assert.equal(a.innerHTML, '<p id="x">Uno due tre</p>');
});
