import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressOfPrinted, coverOffer, defaultTick, isLoginPage, namedParts, normalizeAddress, pageLinks, printedAddresses, proseWords, repairFromTranscript } from './links.ts';
import { printedOffset, rangePages, selectParts, type PageLines } from './excerpt.ts';

// Synthetic text only: no slide of a real course is copied here.

test('printedAddresses finds printed addresses, trims what closes a sentence and joins one broken at a line end', () => {
  const text = [
    'Fonte: (https://it.example.org/wiki/Classe_creativa).',
    'Vedi anche www.example.edu/corso/lezione-3, e il rapporto',
    'https://reports.example.org/ricerca/rapporto-',
    '2024/indice.html',
    'Indirizzo garbled: (h#ps://cultura.example.eu/it/crea5ve-sectors)',
    'Not an address: matches://nothing and vhttps://x.example.org/a',
    'Ellipsis: https://long.example.org/a/b/...',
  ].join('\n');
  assert.deepEqual(printedAddresses(text), [
    'https://it.example.org/wiki/Classe_creativa',
    'www.example.edu/corso/lezione-3',
    'https://reports.example.org/ricerca/rapporto-2024/indice.html',
    'h#ps://cultura.example.eu/it/crea5ve-sectors',
    'https://long.example.org/a/b/',
  ]);
});

test('normalizeAddress accepts printable http(s) addresses with a real host and nothing else', () => {
  assert.equal(normalizeAddress('https://Example.org/a#part'), 'https://example.org/a');
  assert.equal(addressOfPrinted('www.example.edu/x'), 'https://www.example.edu/x');
  for (const bad of ['h#ps://example.org/a', 'ftp://example.org/a', 'https://exa mple.org', 'https://localhost/a', 'https://example.org/crea\u0000ve', 'https://example.org/caffè', 'https://user:pw@example.org/', 'https://example.1/a']) {
    assert.equal(normalizeAddress(bad), null, bad);
  }
});

test('pageLinks merges an annotation with the same printed address, joins one link drawn over two lines, and distrusts a garbled page', () => {
  const links = pageLinks(
    [
      { uri: 'https://law.example.eu/doc?id=COM%3A1', anchor: 'nella base giuridica' },
      { uri: 'https://law.example.eu/doc?id=COM%3A1#top', anchor: 'del programma' },
      { uri: 'https://stats.example.eu/page', anchor: 'https://stats.example.eu/page' },
      { uri: 'mailto:prof@example.edu', anchor: 'scrivetemi' },
      { uri: 'javascript:alert(1)', anchor: 'x' },
    ],
    'Testo. https://stats.example.eu/page e https://other.example.org/a',
    false,
  );
  assert.deepEqual(links, [
    { origin: 'annotation', address: 'https://law.example.eu/doc?id=COM%3A1', printed: '', anchor: 'nella base giuridica del programma' },
    { origin: 'annotation', address: 'https://stats.example.eu/page', printed: 'https://stats.example.eu/page', anchor: 'https://stats.example.eu/page' },
    { origin: 'annotation', address: 'mailto:prof@example.edu', printed: '', anchor: 'scrivetemi' },
    { origin: 'text', address: 'https://other.example.org/a', printed: 'https://other.example.org/a', anchor: '' },
  ]);
  const garbled = pageLinks([], 'I se%ori crea.vi https://cultura.example.eu/it/crea5ve', true);
  assert.deepEqual(garbled, [{ origin: 'text', address: null, printed: 'https://cultura.example.eu/it/crea5ve', anchor: '' }]);
});

test('defaultTick: printed study pages are ticked; citations, mail, social, login, home and personal pages are not', () => {
  const t = (address: string | null, origin: 'annotation' | 'text' = 'text', anchor = '', printed = address ?? '') => defaultTick({ origin, address, printed, anchor });
  assert.equal(t('https://it.example.org/wiki/Classe').ticked, true);
  assert.equal(t(null, 'text', '', 'h#ps://x.example.org/a').ticked, true, 'a garbled printed address is still printed on the slide');
  const citation = t('https://law.example.eu/doc', 'annotation', 'base giuridica', '');
  assert.equal(citation.ticked, false);
  assert.match(citation.guess, /a citation of a source, not study material/);
  assert.equal(t('https://stats.example.eu/page', 'annotation', 'https://stats.example.eu/page', '').ticked, true, 'a clickable address that is printed counts as printed');
  assert.equal(t('mailto:prof@example.edu', 'annotation', 'scrivetemi', '').ticked, false);
  assert.equal(t('https://www.youtube.com/watch?v=1').ticked, false);
  assert.equal(t('https://m.facebook.com/corso').ticked, false);
  const login = t('https://webeep.example.it/course/view.php?id=3');
  assert.deepEqual([login.ticked, login.needsLogin], [false, true]);
  assert.equal(t('https://portal.example.edu/login?next=/x').needsLogin, true);
  assert.equal(t('https://www.example.edu/').ticked, false, 'home page');
  assert.equal(t('https://www.example.edu/people/rossi').ticked, false, 'personal page');
  assert.equal(t('https://www.example.edu/~rossi/').ticked, false, 'personal page');
});

test('repairFromTranscript picks the transcript address closest to the garbled one, and none when nothing is close', () => {
  const transcript = 'Testo della slide.\n(https://cultura.example.eu/it/cultural-and-creative-sectors/cultural-and-creative-sectors)\nAltro: https://www.example.org/';
  assert.equal(
    repairFromTranscript('h#ps://cultura.example.eu/it/cultural-and-crea5ve-sectors/cultural-and-crea5ve-sectors', transcript),
    'https://cultura.example.eu/it/cultural-and-creative-sectors/cultural-and-creative-sectors',
  );
  assert.equal(repairFromTranscript('h#ps://cultura.example.eu/it/sectors', 'No address on this page.'), null);
  assert.equal(repairFromTranscript('h#ps://cultura.example.eu/it/sectors', 'Only https://completely.different.org/zzz/yyy/xxx'), null);
});

test('namedParts reads the paragraphs and chapters a slide names with their printed pages', () => {
  assert.deepEqual(namedParts('APPROFONDIRE: Musica (PARAGRAFO 2.4 P. 40) – «titolo»\nTeatro ((paragrafo 2.10 pag. 61)\nCap. 3, p. 80\nsection 4.1, page 102\nparagrafo 2.4 p. 40'), [
    { number: '2.4', printedPage: 40 }, { number: '2.10', printedPage: 61 }, { number: '3', printedPage: 80 }, { number: '4.1', printedPage: 102 },
  ]);
  assert.deepEqual(namedParts('Il 3.5% dei casi a p. 12'), []);
});

const prose = (n: number) => Array.from({ length: n }, (_, i) => `parola${i}`).join(' ');

test('coverOffer: a page with little prose that links a PDF on its own site offers it; a real page or a PDF elsewhere does not', () => {
  const cover = `<html><head><title>Rapporto 2024</title></head><body><h1>Rapporto 2024</h1><p>${prose(60)}</p>
    <a href="/wp/uploads/sintesi.pdf">Sintesi</a> <a class="btn" href="https://www.reports.example.org/wp/uploads/Rapporto-2024.pdf#p1"><span>Scarica la ricerca</span></a>
    <a href="https://other.example.com/x.pdf">altro</a></body></html>`;
  const md = `# Rapporto 2024\n\n${prose(60)}`;
  assert.deepEqual(coverOffer(cover, md, 'https://reports.example.org/ricerca/rapporto-2024/'), {
    url: 'https://www.reports.example.org/wp/uploads/Rapporto-2024.pdf', fileName: 'Rapporto-2024.pdf', linkText: 'Scarica la ricerca', coverWords: 60,
  });
  const article = `${md}\n\n${prose(200)}\n\n${prose(150)}`;
  assert.equal(proseWords(article), 410);
  assert.equal(coverOffer(cover, article, 'https://reports.example.org/ricerca/rapporto-2024/'), null, 'enough prose of its own');
  assert.equal(coverOffer('<a href="https://other.example.com/x.pdf">Scarica</a><a href="x.html">Leggi', md, 'https://reports.example.org/'), null, 'only another site has the PDF');
  assert.equal(coverOffer('<a href="broken', md, 'https://reports.example.org/'), null, 'broken markup ends the scan');
});

test('coverOffer decodes the entities of an address, so a query with &amp; keeps its parameters', () => {
  const offer = coverOffer('<a href="/download.pdf?a=1&amp;token=abc">Scarica</a>', 'Rapporto', 'https://reports.example.org/');
  assert.equal(offer?.url, 'https://reports.example.org/download.pdf?a=1&token=abc');
});

test('coverOffer scans hostile markup in linear time: many unclosed or unfinished <a tags', () => {
  const n = 500_000;
  for (const body of [`<p>Study</p>${'<a'.repeat(n)}>`, `<p>Study</p>${'<a '.repeat(n)}>`, `<p>Study</p>${'<a href="x.pdf">'.repeat(n / 10)}`]) {
    const started = performance.now();
    coverOffer(body, 'Study', 'https://reports.example.org/');
    const ms = performance.now() - started;
    assert.ok(ms < 1000, `${body.slice(12, 30)}... took ${Math.round(ms)} ms`);
  }
});

// ---------- named parts to pages ----------

/** A report whose printed page number is idx + 10, with headings of parts 1.1 to 1.4 and a footnote that starts with a number. */
function report(): PageLines[] {
  const pages: PageLines[] = Array.from({ length: 40 }, (_, idx) => ({ idx, label: String(idx + 1), lines: [String(idx + 10), 'Testo corrente della pagina.', 'Altro testo.'], tops: [0.02, 0.2, 0.5] }));
  const heading = (idx: number, n: string, top = 0.05) => { pages[idx].lines.splice(1, 0, n, 'Titolo della parte'); pages[idx].tops!.splice(1, 0, top, top + 0.02); };
  heading(5, '1.1');
  heading(12, '1.2');
  heading(18, '1.3', 0.6); // starts in the lower part of its page, which it shares with the end of 1.2
  heading(25, '1.4');
  heading(30, '2');
  pages[14].lines.push('2 Nota a piè di pagina, che non è un titolo');
  pages[14].tops!.push(0.9);
  return pages;
}

test('printedOffset reads the page numbers printed on the pages, and falls back to labels or to 1', () => {
  assert.equal(printedOffset(report(), false), 10);
  assert.equal(printedOffset(report().map((p) => ({ ...p, lines: ['senza numeri'] })), false), 1);
  assert.equal(printedOffset(report().map((p) => ({ ...p, label: String(p.idx + 3) })), true), 3);
});

test('selectParts finds each named part from its printed page and its heading, and ends it at the next heading', () => {
  const ranges = selectParts(report(), [], [{ number: '1.2', printedPage: 22 }, { number: '1.4', printedPage: 35 }, { number: '1.1', printedPage: 14 }], false);
  assert.deepEqual(ranges, [
    { number: '1.2', printedPage: 22, from: 12, to: 18, found: 'heading' }, // the footnote "2 Nota" on page 14 is not chapter 2
    { number: '1.4', printedPage: 35, from: 25, to: 29, found: 'heading' }, // ends where chapter 2 starts
    { number: '1.1', printedPage: 14, from: 5, to: 11, found: 'heading' }, // the heading is found a page away from where the number points
  ]);
  assert.deepEqual(rangePages(ranges).length, 7 + 5 + 7);
});

test('selectParts prefers the bookmarks, and guesses ten pages when no heading is found', () => {
  const outline = [{ title: '1.2 Musica', level: 2, page: 12 }, { title: '1.2.1 Dettaglio', level: 3, page: 14 }, { title: '1.3 Teatro', level: 2, page: 17 }];
  assert.deepEqual(selectParts(report(), outline, [{ number: '1.2', printedPage: 22 }], false), [{ number: '1.2', printedPage: 22, from: 12, to: 16, found: 'outline' }]);
  assert.deepEqual(selectParts(report(), [], [{ number: '7.7', printedPage: 20 }], false), [{ number: '7.7', printedPage: 20, from: 10, to: 19, found: 'page' }]);
});

test('selectParts does not take the bookmark of a sub-part for the part, and accepts punctuation after the number', () => {
  const onlyChild = [{ title: '1.2.1 Dettaglio', level: 3, page: 14 }, { title: '1.3 Teatro', level: 2, page: 17 }];
  assert.deepEqual(selectParts(report(), onlyChild, [{ number: '1.2', printedPage: 22 }], false), [{ number: '1.2', printedPage: 22, from: 12, to: 18, found: 'heading' }]);
  const punctuated = [{ title: '1.2: Musica', level: 2, page: 12 }, { title: '1.3) Teatro', level: 2, page: 17 }];
  assert.deepEqual(selectParts(report(), punctuated, [{ number: '1.2', printedPage: 22 }], false), [{ number: '1.2', printedPage: 22, from: 12, to: 16, found: 'outline' }]);
});

test('isLoginPage: a login address or a password field on a page with little prose; a member login form beside real prose is not', () => {
  const form = '<form method="post" action="/wp-login.php"><input type="text" name="log"><input type=password name="pwd"></form>';
  const prose = Array.from({ length: 4 }, (_, i) => Array.from({ length: 30 }, (_, j) => `parola${i}x${j}`).join(' ')).join('\n\n');
  assert.equal(isLoginPage('https://site.example.org/articolo', form, 'Accedi\n\nNome utente'), true);
  assert.equal(isLoginPage('https://site.example.org/articolo', form, prose), false);
  assert.equal(isLoginPage('https://site.example.org/articolo', '<p>testo</p>', 'Accedi'), false);
  assert.equal(isLoginPage('https://webeep.example.it/course/view.php', '<p>testo</p>', prose), true);
});

test('isLoginPage stays fast on a body of unclosed input tags', () => {
  const started = performance.now();
  assert.equal(isLoginPage('https://a.example.org/x', '<input '.repeat(60_000), ''), false);
  assert.ok(performance.now() - started < 1500, 'the password-field search must not be quadratic');
});

test('coverOffer finds the PDF after letters whose lower case is longer', () => {
  const offer = coverOffer('<p>İİİİ</p><a href="/x.pdf">Download</a>', 'İİİİ', 'https://reports.example.org/cover/');
  assert.equal(offer?.url, 'https://reports.example.org/x.pdf');
});
