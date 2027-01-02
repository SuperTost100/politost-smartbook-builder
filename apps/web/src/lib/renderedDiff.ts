// Compares two rendered passages by whole words and marks what changed in the rendered text, so the author reads the book
// and not its source. A formula, a picture and a listing are one word each.
import { diffSeq } from './diff.ts';

interface Token { key: string; node: Text | Element; block: Element | null }

const WHOLE = '.katex, img, pre, .sb-fref, button.sb-link';
/** Drawn by the reader around the text (icons, "Mostra"), so neither side has it as words. */
const NOT_TEXT = 'svg, [aria-hidden="true"]:not(.katex *), .sb-box-fold-act, .katex-mathml';
const BLOCK = 'p, li, h2, h3, h4, blockquote, figcaption, td, th, .sb-box-head, .content-math, .sb-formula';

const keyOf = (el: Element) => (el.matches('img') ? `img:${el.getAttribute('src')}` : el.matches('.katex') ? `math:${el.querySelector('annotation')?.textContent ?? el.textContent}` : `${el.tagName}:${el.textContent}`);

/** The words of a rendered passage in order. Each text node is split, so that a word is a node of its own. */
function tokensOf(root: Element): Token[] {
  const out: Token[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      let text = node as Text;
      const block = text.parentElement?.closest(BLOCK) ?? null;
      for (;;) {
        const m = /\S+/.exec(text.data);
        if (!m) return;
        const word = m.index ? text.splitText(m.index) : text;
        const rest = word.data.length > m[0].length ? word.splitText(m[0].length) : null;
        out.push({ key: m[0], node: word, block });
        if (!rest) return;
        text = rest;
      }
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (el.matches(WHOLE)) { out.push({ key: keyOf(el), node: el, block: el.closest(BLOCK) }); return; }
    if (el.matches(NOT_TEXT)) return;
    for (const child of [...el.childNodes]) walk(child);
  };
  walk(root);
  return out;
}

function copyOf(source: Element): Element {
  const root = source.cloneNode(true) as Element;
  // A change inside a proof or a solution has to be seen, and an id is on the page once.
  root.querySelectorAll('details').forEach((d) => d.setAttribute('open', ''));
  root.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
  root.querySelectorAll('[aria-labelledby], [aria-describedby]').forEach((e) => { e.removeAttribute('aria-labelledby'); e.removeAttribute('aria-describedby'); });
  root.querySelectorAll('[tabindex]').forEach((e) => e.removeAttribute('tabindex'));
  return root;
}

const mark = (doc: Document, tag: 'ins' | 'del') => { const e = doc.createElement(tag); e.className = tag === 'ins' ? 'df-add' : 'df-del'; return e; };

/** Wraps the tokens in marks; marks with only a space between them become one. */
function wrap(tokens: Token[], tag: 'ins' | 'del') {
  for (const { node } of tokens) {
    const m = mark(node.ownerDocument!, tag);
    node.replaceWith(m);
    m.append(node);
    const space = m.previousSibling;
    const before = space?.nodeType === 3 && !(space as Text).data.trim() ? space.previousSibling : space;
    if (before?.nodeType === 1 && (before as Element).tagName === m.tagName) {
      if (space !== before) (before as Element).append(space!);
      (before as Element).append(...m.childNodes);
      m.remove();
    }
  }
}

/** A word that left the text, with the bold or italic it had. */
function removedWord(t: Token): Node {
  let node: Node = t.node.cloneNode(true);
  for (let el = t.node.parentElement; el && el !== t.block; el = el.parentElement) {
    if (!/^(STRONG|EM|CODE)$/.test(el.tagName)) continue;
    const outer = el.cloneNode(false);
    outer.appendChild(node);
    node = outer;
  }
  return node;
}

const isMark = (n: Node | null): n is Element => n?.nodeType === 1 && /^(INS|DEL)$/.test((n as Element).tagName);
/** The outermost node of a token after it was marked. */
const placeOf = (t: Token): ChildNode => (isMark(t.node.parentNode) ? t.node.parentNode : t.node);

export interface MarkedPassage { root: Element; changes: number }

/** The new passage with its new words marked and the words that left it put back, struck through, where they were. */
export function markedChanges(before: Element, after: Element): MarkedPassage {
  const a = copyOf(before);
  const root = copyOf(after);
  const old = tokensOf(a);
  const now = tokensOf(root);
  const ops = diffSeq(old, now, (x, y) => x.key === y.key);
  const added: Token[] = [];
  const gone: { words: Token[]; prev: Token | null; next: Token | null; starts: boolean }[] = [];
  let i = 0; let j = 0; let lastOld: Token | null = null; let inRun = false;
  for (const op of ops) {
    if (op.type === 'del') {
      if (inRun) gone[gone.length - 1].words.push(old[i]);
      else gone.push({ words: [old[i]], prev: now[j - 1] ?? null, next: now[j] ?? null, starts: !!lastOld && lastOld.block !== old[i].block });
      inRun = true;
      lastOld = old[i++];
      continue;
    }
    inRun = false;
    if (op.type === 'eq') lastOld = old[i++];
    else added.push(now[j]);
    j++;
  }
  wrap(added, 'ins');
  const doc = root.ownerDocument;
  for (const g of gone) {
    const m = mark(doc, 'del');
    g.words.forEach((w, k) => m.append(...(k ? [doc.createTextNode(' ')] : []), removedWord(w)));
    // Words that opened a paragraph go in front of what opens it now; the others follow the word they followed.
    if (g.next && (g.starts || !g.prev)) placeOf(g.next).before(m, doc.createTextNode(' '));
    else if (g.prev) placeOf(g.prev).after(doc.createTextNode(' '), m);
    else root.append(m);
  }
  return { root, changes: added.length + gone.length };
}

/** Both passages, the old one with the words that left it marked and the new one with its new words marked. */
export function bothSides(before: Element, after: Element): { before: Element; after: Element } {
  const a = copyOf(before);
  const b = copyOf(after);
  const old = tokensOf(a);
  const now = tokensOf(b);
  const left: Token[] = []; const added: Token[] = [];
  let i = 0; let j = 0;
  for (const op of diffSeq(old, now, (x, y) => x.key === y.key)) {
    if (op.type === 'del') left.push(old[i++]);
    else if (op.type === 'add') added.push(now[j++]);
    else { i++; j++; }
  }
  wrap(left, 'del');
  wrap(added, 'ins');
  return { before: a, after: b };
}
