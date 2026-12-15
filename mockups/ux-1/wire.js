/* UX round 1 wireframes. One state object, two directions that draw it differently. */
(() => {
  'use strict';

  const FILE = '2. Mazali_economia_creativa_2026.pdf';
  const FILE_H = FILE.replace(/_/g, '_<wbr>');
  const IMG = [2, 6, 7, 10, 11, 15, 16, 17, 18, 19, 20, 21];
  const GARB = [1, 3, 4];
  const NEED = [...GARB, ...IMG].sort((a, b) => a - b);
  const IDS = [1, 2, 3, 4, 5];
  const ROLES = ['Theory', 'Exercises', 'Exams', 'Mixed'];

  const TOPICS = [
    "Crisi dell'idea istituzionalizzata di cultura",
    'Definizioni europee di industrie culturali e creative',
    'Il modello italiano (Libro Bianco sulla Creatività)',
    'Il rapporto Io sono Cultura',
    'Creative class (Florida)',
    'Creative cities e le 3 T',
    'Lavoro creativo digitale',
  ];

  const LINKS = {
    1: { slide: 4, where: 'Behind the words "base giuridica del programma Europa creativa"', url: 'eur-lex.europa.eu/legal-content/IT/TXT/?uri=COM:2018:366:FIN', guess: "The builder's guess: a citation of a legal text, not study material." },
    2: { slide: 4, where: 'Behind the words "sistema statistico europeo (ESS)-net Cultura"', url: 'ec.europa.eu/eurostat/cros/content/essnet-generalities_en', guess: "The builder's guess: a citation of a project page, not study material." },
    3: { slide: 4, where: 'Printed at the bottom of the slide', url: 'culture.ec.europa.eu/it/cultural-and-creative-sectors', bad: 'h#ps://culture.ec.europa.eu/it/cultural-and-crea5ve-sectors/...', guess: "The builder's guess: study material, because the slide gives this page as the source of its text." },
    4: { slide: 22, where: 'Printed on the slide', url: 'symbola.net/ricerca/io-sono-cultura-2023/', guess: "The builder's guess: study material, because the slide names paragraphs to study from this report." },
    5: { slide: 24, where: 'Printed on the slide', url: 'en.wikipedia.org/wiki/Creative_class', guess: "The builder's guess: study material, because the page is about the topic of the slide." },
  };
  const SLIDE_NOTE = {
    4: 'Economia creativa',
    22: 'Names what to study: 3.5 Cinema p. 158, 3.6 Televisione e digital p. 166, 3.7 Animazione p. 172, 3.9 Videogiochi p. 182',
    24: 'Creative class',
  };

  const WIKI = 'Creative class, Wikipedia (linked on slide 24)';
  const CH = [
    { n: 1, t: 'Industrie culturali e creative', s: [
      { t: "La crisi dell'idea istituzionalizzata di cultura", sl: [1, 3] },
      { t: 'Definizioni europee a confronto', sl: [4, 8], pg: 'culture.ec.europa.eu (linked on slide 4)' },
      { t: 'Il modello italiano', sl: [9, 11] },
      { t: 'Il rapporto Io sono Cultura', sl: [12, 22] },
      { t: 'Approfondimento: il cinema', sl: [22, 22], doc: true },
    ] },
    { n: 2, t: 'Classe creativa e città', s: [
      { t: 'La creative class: concetto e occupazioni', sl: [23, 24], pg: WIKI },
      { t: 'Creative cities, luoghi e stili di vita', sl: [25, 25], pg: WIKI },
      { t: 'Le critiche alla teoria', pg: WIKI },
      { t: 'Il lavoro creativo digitale', sl: [26, 27] },
    ] },
    { n: 3, t: 'Economia dei media', s: [
      { t: 'Gli strumenti di base: costi e ricavi' }, { t: 'I beni informativi' },
      { t: 'Costi fissi ed economie di scala' }, { t: 'Fissare il prezzo di un bene informativo' },
    ] },
    { n: 4, t: 'Piattaforme e mercati a due versanti', s: [
      { t: "Che cos'è una piattaforma digitale" }, { t: 'Effetti di rete' },
      { t: 'I prezzi nei mercati a due versanti' }, { t: 'Concentrazione e potere delle piattaforme' },
    ] },
    { n: 5, t: 'Modelli di business dei media digitali', s: [
      { t: 'Il modello pubblicitario' }, { t: 'Il modello ad abbonamento' },
      { t: 'Il modello freemium' }, { t: 'Modelli ibridi e analisi di un caso' },
    ] },
  ];
  const NOSRC = [3, 4, 5];

  const DEC = [
    'Pick the structure: A, a numbered path with one job and one next action per screen, or B, a home that lists the open points of every stage and keeps the other screens as tools.',
    'New book asks six things (title, course, language, kind of course with "Humanities and social sciences", how the exam works, the course program) and keeps everything else under "More options" with defaults.',
    'Adding a file only reads its text and finds its links on this computer, and AI reading, the upload to NotebookLM and Map topics wait for your click on a button that says what is sent where.',
    'Every slide and link shows what really happened to it: read, text garbled, needs AI reading, or could not be read with the reason and the time of the next retry.',
    'Linked pages are read one level deep, with one exception: when a page is only a cover that offers a document, the document is offered under the link, with "only the pages the slide names" as the default and "the whole report" as the other choice.',
    'When a linked page no longer exists, the builder looks for an archived copy and asks before it uses it.',
    'When a site blocks automated readers, you open the page, save it as PDF and add the file to that link, so it stays tied to its slide.',
    'The step that turns the read sources into the list of topics has one name, "Map topics", on its button, while it runs and in its result.',
    'The outline shows under each section which slides and linked pages it comes from, states the total (9 of 21 sections have source material) and offers three choices for the rest: add sources, allow outside material for those sections, or remove them.',
    'The outline can be approved only when every section has source material or one of the three choices.',
    'Outline edits are saved as you type, so leaving the page loses nothing.',
    'On the phone a slide opens as its own screen with its state, image, text and links, and the long lists stay short because the 27 slides are a grid and the outline chapters fold.',
  ];

  const SCREENS = {
    a: [
      ['new', 'new', 'New book'],
      ['sources', 'start', 'Sources, no files'],
      ['sources', 'choose', 'Sources, choose links'],
      ['sources', 'reading', 'Sources, reading'],
      ['sources', 'after', 'Sources, after reading'],
      ['sources', 'mapped', 'Sources, topics mapped'],
      ['slide', 'choose', 'Slide detail, before AI'],
      ['slide', 'after', 'Slide detail, after AI'],
      ['outline', 'mapped', 'Outline, not generated'],
      ['outline', 'outline', 'Outline, draft'],
    ],
    b: [
      ['new', 'new', 'New book'],
      ['home', 'start', 'Home, new book'],
      ['sources', 'start', 'Sources, no files'],
      ['home', 'choose', 'Home, deck added'],
      ['sources', 'choose', 'Sources, choose links'],
      ['sources', 'reading', 'Sources, reading'],
      ['sources', 'after', 'Sources, after reading'],
      ['home', 'after', 'Home, after reading'],
      ['slide', 'choose', 'Slide detail, before AI'],
      ['slide', 'after', 'Slide detail, after AI'],
      ['outline', 'mapped', 'Outline, not generated'],
      ['outline', 'outline', 'Outline, draft'],
      ['home', 'outline', 'Home, outline drafted'],
    ],
  };

  let S;
  let timers = [];
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const D = (n) => `<button type="button" class="dm" data-act="dec" data-n="${n}" aria-label="Decision ${n}">D${n}</button>`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function fresh() {
    return {
      dir: 'a', screen: 'new', slide: 4, back: 'sources',
      created: false, hasDeck: false,
      slides: 'idle', s17: 'failed', one: [],
      links: { 1: { t: false, p: 'idle', fix: null }, 2: { t: false, p: 'idle', fix: null }, 3: { t: true, p: 'idle', fix: null }, 4: { t: true, p: 'idle', fix: null }, 5: { t: true, p: 'idle', fix: null } },
      linksStarted: false, doc: 'offer', docPick: 'pages',
      topics: 'none', outline: 'none', ch: { 3: 'none', 4: 'none', 5: 'none' }, edit: null,
      keep: {}, open: { more: false, ch1: true, ch2: false, ch3: true, ch4: false, ch5: false, slidesB: false, doneB: false, pdf4: false },
    };
  }
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }
  function later(ms, fn) { timers.push(setTimeout(() => { fn(); render(); }, ms)); }

  function preset(m) {
    const dir = S ? S.dir : 'a';
    clearTimers();
    S = fresh();
    S.dir = dir;
    if (m === 'new') return;
    S.created = true;
    if (m === 'start') return;
    S.hasDeck = true;
    if (m === 'choose') return;
    S.linksStarted = true;
    for (const i of IDS) { S.links[i].t = true; S.links[i].p = m === 'reading' ? 'reading' : 'done'; }
    S.slides = m === 'reading' ? 'reading' : 'done';
    if (m === 'reading' || m === 'after') return;
    S.topics = 'done';
    if (m === 'mapped') return;
    S.outline = 'draft';
  }

  /* ---------- what the state means ---------- */
  const todo = () => (S.slides === 'idle' ? NEED.filter((n) => !S.one.includes(n)) : []);
  function slideState(n) {
    if (!NEED.includes(n)) return 'read';
    if (S.one.includes(n)) return 'ai';
    if (S.slides === 'idle') return GARB.includes(n) ? 'garbled' : 'image';
    if (S.slides === 'reading') return 'reading';
    return n === 17 && S.s17 === 'failed' ? 'failed' : 'ai';
  }
  const all27 = () => Array.from({ length: 27 }, (_, i) => i + 1);
  const withState = (st) => all27().filter((n) => slideState(n) === st);
  const readCount = () => all27().filter((n) => ['read', 'ai'].includes(slideState(n))).length;
  function outcome(i) {
    const l = S.links[i];
    if (l.p !== 'done') return l.p;
    if (l.fix === 'skipped') return 'skipped';
    if (i === 1) return l.fix === 'upload' ? 'read' : 'failed';
    if (i === 2) return l.fix === 'archive' ? 'read' : 'failed';
    return 'read';
  }
  const tickedIdle = () => IDS.filter((i) => S.links[i].t && S.links[i].p === 'idle');
  const anyReading = () => S.slides === 'reading' || IDS.some((i) => S.links[i].p === 'reading');
  const failedOpen = () => IDS.filter((i) => outcome(i) === 'failed');
  const docWaiting = () => outcome(4) === 'read' && S.doc === 'offer';
  const docRead = () => outcome(4) === 'read' && (S.doc === 'pages' || S.doc === 'all');
  const pagesRead = () => IDS.filter((i) => outcome(i) === 'read').length;
  const s17Failed = () => slideState(17) === 'failed';
  const srcOpen = () => failedOpen().length + (docWaiting() ? 1 : 0) + (s17Failed() ? 1 : 0);
  const undecided = () => NOSRC.filter((n) => S.ch[n] === 'none').length * 4;
  function moment() {
    if (!S.created) return 'new';
    if (!S.hasDeck) return 'start';
    if (S.outline !== 'none') return 'outline';
    if (S.topics === 'done') return 'mapped';
    if (anyReading()) return 'reading';
    if (S.slides === 'done' || S.linksStarted) return 'after';
    return 'choose';
  }
  function runs(arr) {
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      let j = i;
      while (arr[j + 1] === arr[j] + 1) j++;
      if (j - i >= 2) { out.push(`${arr[i]} to ${arr[j]}`); i = j; } else out.push(String(arr[i]));
    }
    return out.join(', ');
  }
  const slidesLabel = (a, b) => (a === b ? `Slide ${a}` : b === a + 1 ? `Slides ${a} and ${b}` : `Slides ${a} to ${b}`);

  /* ---------- small form helpers that remember their value ---------- */
  const kv = (k, d) => (k in S.keep ? S.keep[k] : d);
  const sel = (k, opts, d, attrs = '') => `<select data-keep="${k}" ${attrs}>${opts.map((o) => `<option${kv(k, d) === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  const chk = (k, d) => `<input type="checkbox" data-keep="${k}"${kv(k, d) ? ' checked' : ''}>`;
  const txt = (k, d, attrs = '') => `<input type="text" data-keep="${k}" value="${esc(kv(k, d))}" ${attrs}>`;
  const radios = (k, opts, d) => opts.map((o) => `<label class="ck in" style="min-height:var(--tap)"><input type="radio" name="${k}" data-keep="${k}" value="${esc(o)}"${kv(k, d) === o ? ' checked' : ''}> ${esc(o)}</label>`).join('');
  const det = (key, cls, summary, body) => `<details class="${cls}" data-open="${key}"${S.open[key] ? ' open' : ''}><summary>${summary}</summary>${body}</details>`;

  /* ---------- shared pieces ---------- */
  function topicsList() {
    return `<ul class="topics">${TOPICS.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
  }

  function slideMap(current) {
    const label = { read: 'read', ai: 'read with AI', garbled: 'text garbled', image: 'needs AI reading', reading: 'reading', failed: 'could not be read' };
    return `<div class="map" role="group" aria-label="The 27 slides">${all27().map((n) => {
      const st = slideState(n);
      return `<button type="button" class="cell s-${st}" data-act="slide" data-n="${n}"${current === n ? ' aria-current="true"' : ''} aria-label="Slide ${n}, ${label[st]}">${n}</button>`;
    }).join('')}</div>`;
  }
  function legend() {
    const items = [
      ['read', 'Read', readCount()],
      ['garbled', 'Text garbled', withState('garbled').length],
      ['image', 'Image, needs AI reading', withState('image').length],
      ['reading', 'Reading with AI', withState('reading').length],
      ['failed', 'Could not be read', withState('failed').length],
    ].filter((x) => x[2] > 0);
    return `<ul class="legend">${items.map(([c, l, n]) => `<li><span class="sw s-${c}"></span>${l}: ${n}</li>`).join('')}</ul>`;
  }
  function slideNotes() {
    const img = withState('image'), garb = withState('garbled');
    const li = [];
    if (img.length) li.push(`<li><b>${plural(img.length, 'slide is an image', 'slides are images')} of tables and charts</b> (${runs(img)}). The PDF has no text for ${img.length === 1 ? 'it' : 'them'}.</li>`);
    if (garb.length) li.push(`<li><b>${plural(garb.length, 'slide has', 'slides have')} garbled text</b> (${runs(garb)}). The PDF stores the letters wrongly, for example <span class="mono">I se%ori culturali e crea.vi</span>, so the text can't be used as it is.</li>`);
    if (s17Failed()) li.push(`<li><b>Slide 17 could not be read:</b> Claude's usage limit was reached. The builder retries by itself at 14:30.<div class="rowb"><button type="button" class="btn sm" data-act="retry17">Retry now</button><button type="button" class="lnk" data-act="slide" data-n="17">Open slide 17</button></div></li>`);
    return li.length ? `<ul class="notes">${li.join('')}</ul>` : '';
  }
  function slideLine() {
    const r = readCount();
    if (S.slides === 'reading') return `<b>Reading ${plural(withState('reading').length, 'slide', 'slides')} with AI.</b> ${r} of 27 are read so far.`;
    if (r === 27) return '<b>All 27 slides read.</b>';
    return `<b>${r} of 27 slides read.</b> ${plural(27 - r, 'slide', 'slides')} can't be used yet.`;
  }

  function linkRow(i, ctx) {
    const L = LINKS[i], l = S.links[i], o = outcome(i);
    const origin = ctx === 'b' ? `<div class="mut">On <button type="button" class="lnk" data-act="slide" data-n="${L.slide}">slide ${L.slide}</button> of "${FILE_H}"</div>` : '';
    const repaired = i === 3 && o === 'read';
    const url = `<div class="url">${esc(i === 3 && !repaired ? L.bad : L.url)}</div>${origin}`;
    const garbNote = i === 3 && !repaired ? `<div class="mut">The address is garbled in the PDF text. The builder repairs it from the slide image when it reads this link.</div>` : '';
    const srcctl = `<div class="srcctl"><span>Source tied to slide ${L.slide}</span><label class="inl">Role ${sel('role-l' + i, ROLES, 'Theory', `aria-label="Role of this linked page"`)}</label><label class="ck in">${chk('inc-l' + i, true)} Include</label></div>`;
    let top = '', body = '';

    if (o === 'idle' && !S.linksStarted) {
      top = `<label class="ck"><input type="checkbox" data-act="tick" data-i="${i}"${l.t ? ' checked' : ''}><b>${esc(L.where)}</b></label>`;
      return `<li class="lk"><div class="lk-top">${top}</div><div class="lk-b ind">${url}<div class="mut">${L.guess}</div>${garbNote}</div></li>`;
    }
    if (o === 'idle') {
      top = `<span class="tag dash">Not chosen</span><b>${esc(L.where)}</b>`;
      body = `${url}${garbNote}<div class="rowb"><button type="button" class="btn sm" data-act="readLink" data-i="${i}">Read this link</button></div>`;
    } else if (o === 'reading') {
      top = `<span class="tag">Reading</span><b>${esc(L.where)}</b>`;
      body = `${url}<div class="bar" role="progressbar" aria-label="Reading this link"></div>`;
    } else if (o === 'skipped') {
      top = `<span class="tag dash">Left out</span><b>${esc(L.where)}</b>`;
      body = `${url}<div class="rowb"><button type="button" class="btn sm" data-act="fix" data-i="${i}" data-k="">Put back</button></div>`;
    } else if (o === 'failed' && i === 1) {
      top = `<span class="tag inv">Could not be read</span><b>${esc(L.where)}</b>${D(7)}`;
      body = `${url}<div><b>Why:</b> EUR-Lex blocks automated readers, so the builder got no text.</div><div><b>What you can do:</b> open the page, save it as PDF and add the file to this link. It stays tied to slide 4.</div>
        <div class="rowb"><button type="button" class="btn sm" data-act="mock" data-msg="Mockup: this opens eur-lex.europa.eu in a new tab.">Open the page</button><button type="button" class="btn sm" data-act="fix" data-i="1" data-k="upload">Add the saved PDF</button><button type="button" class="btn sm" data-act="fix" data-i="1" data-k="skipped">Leave it out</button></div>`;
    } else if (o === 'failed' && i === 2) {
      top = `<span class="tag inv">Could not be read</span><b>${esc(L.where)}</b>${D(6)}`;
      body = `${url}<div><b>Why:</b> the page no longer exists (error 404).</div><div><b>What you can do:</b> an archived copy from 11 March 2023 exists on the Internet Archive. Use it?</div>
        <div class="rowb"><button type="button" class="btn sm" data-act="fix" data-i="2" data-k="archive">Use the archived copy</button><button type="button" class="btn sm" data-act="mock" data-msg="Mockup: this opens the archived copy in a new tab.">Look at it first</button><button type="button" class="btn sm" data-act="fix" data-i="2" data-k="skipped">Leave it out</button></div>`;
    } else if (i === 1) {
      top = `<span class="tag">Read</span><b>${esc(L.where)}</b>`;
      body = `${url}<div>Read from your file <span class="mono">COM-2018-366.pdf</span>, 38 pages.</div>${srcctl}`;
    } else if (i === 2) {
      top = `<span class="tag">Read</span><b>${esc(L.where)}</b>`;
      body = `${url}<div>Read from the archived copy of 11 March 2023, 640 words. The book cites it as an archived page.</div>${srcctl}`;
    } else if (i === 3) {
      top = `<span class="tag">Read</span><b>Settori culturali e creativi</b><span class="mut">1,150 words</span>`;
      body = `${url}<div class="mut">The address was garbled in the PDF text (<span class="mono">${esc(L.bad)}</span>), so the builder repaired it from the slide image.</div>${srcctl}`;
    } else if (i === 5) {
      top = `<span class="tag">Read</span><b>Creative class, Wikipedia</b><span class="mut">4,300 words</span>`;
      body = `${url}${srcctl}`;
    } else if (S.doc === 'offer') {
      top = `<span class="tag inv">Waits for your choice</span><b>Io sono Cultura 2023, Fondazione Symbola</b>`;
      body = `${url}
        <div class="offer">
          <p><b>This page is only a cover.</b> It has 140 words and offers a document: <b>Io sono Cultura 2023</b> (PDF, 286 pages). ${D(5)}</p>
          <fieldset><legend>What should the builder read from the document?</legend>
            <label class="ck"><input type="radio" name="docpick-${ctx}" data-act="docPick" value="pages"${S.docPick === 'pages' ? ' checked' : ''}><span><b>Only the pages slide 22 names</b> (proposed): 3.5 Cinema p. 158, 3.6 Televisione e digital p. 166, 3.7 Animazione p. 172, 3.9 Videogiochi p. 182. About 26 pages.</span></label>
            <label class="ck"><input type="radio" name="docpick-${ctx}" data-act="docPick" value="all"${S.docPick === 'all' ? ' checked' : ''}><span><b>The whole report</b>, 286 pages.</span></label>
          </fieldset>
          <div class="rowb"><button type="button" class="btn sm" data-act="docRead">Read the document</button><button type="button" class="btn sm" data-act="docSkip">Leave it out</button></div>
          <p class="mut">Links inside linked pages are not followed. A document offered by a cover page is the one exception.</p>
        </div>`;
    } else if (S.doc === 'skipped') {
      top = `<span class="tag">Read</span><b>Io sono Cultura 2023, Fondazione Symbola</b><span class="mut">cover page only, 140 words</span>`;
      body = `${url}<div>The document it offers was left out. <button type="button" class="lnk" data-act="docChange">Choose again</button></div>${srcctl}`;
    } else {
      top = `<span class="tag">Read</span><b>Io sono Cultura 2023, Fondazione Symbola</b>`;
      body = `${url}<div>${S.doc === 'pages' ? 'Read from the document: paragraphs 3.5, 3.6, 3.7 and 3.9, 26 of 286 pages.' : 'Read from the document: the whole report, 286 pages.'} <button type="button" class="lnk" data-act="docChange">Change</button></div>${srcctl}`;
    }
    return `<li class="lk"><div class="lk-top">${top}</div><div class="lk-b">${body}</div></li>`;
  }

  function dropzone(first) {
    return `<section class="drop">
      <h2>${first ? 'Add your course material' : 'Add more material'}</h2>
      <p>Notes, slides and past exams as PDF, DOCX, PPTX or Markdown.</p>
      <p>${D(3)} Adding a file reads its text and finds its links on this computer. Nothing is sent to an AI model or to NotebookLM until you click a button that says so.</p>
      <div class="rowb">
        <label class="inl">Role of new files ${sel('role-new', ROLES, 'Theory')}</label>
        <button type="button" class="btn${first ? ' pri' : ''}" data-act="addDeck">Choose files</button>
        <button type="button" class="btn" data-act="mock" data-msg="Mockup: adding a link by hand opens the same dialog as today.">Add a link by hand</button>
      </div>
      ${first ? `<p class="wnote">Mockup note: Choose files adds the deck ${FILE}.</p>` : ''}
    </section>`;
  }

  /* ---------- the new-book form, shared by both directions ---------- */
  function formView() {
    const program = 'Modulo 1. Industrie culturali e creative: definizioni e perimetro\nModulo 2. Classe creativa e città creative\nModulo 3. Economia dei media: costi, ricavi, beni informativi\nModulo 4. Piattaforme e mercati a due versanti\nModulo 5. Modelli di business dei media digitali';
    const more = `<div class="more-in">
      <div><p class="grp-t">About the book</p>
        <div class="fld"><label for="f-auth">Authors</label>${txt('authors', 'Tost', 'id="f-auth"')}</div>
        <div class="fld"><label for="f-slug">File name</label>${txt('slug', 'industrie-creative-digitali', 'id="f-slug"')}<p class="hint">Names the exported file. Lowercase letters, digits and hyphens.</p></div>
      </div>
      <div><p class="grp-t">Readers</p>
        <div class="fld"><label for="f-aud">Who reads the book</label>${txt('aud', '', 'id="f-aud" placeholder="Secondo anno, nessuna base di economia"')}</div>
        <div class="fld"><label for="f-goal">What they need it for</label>${txt('goal', '', 'id="f-goal" placeholder="Passare l\'orale"')}</div>
      </div>
      <div><p class="grp-t">What goes in the book</p>
        <label class="ck">${chk('outside', false)}<span><b>Use verified outside material</b><br><span class="mut">Lets the writer explain beyond your sources when the claim can be verified. Off keeps the book to your material.</span></span></label>
        <label class="ck">${chk('figures', true)}<span><b>Figures</b><br><span class="mut">Tables and diagrams where the text is hard to follow without one.</span></span></label>
        <label class="ck">${chk('graphs', false)}<span><b>Graphs of functions</b><br><span class="mut">Off for this kind of course.</span></span></label>
        <label class="ck">${chk('code', false)}<span><b>Code examples</b><br><span class="mut">Examples in Python or MATLAB that the reader can run. Off for this kind of course.</span></span></label>
        <div class="fld"><span class="lab">Sections outside the course program</span><div class="opts">${radios('offprog', ['Remove them', 'Keep them with a note'], 'Remove them')}</div></div>
      </div>
      <div><p class="grp-t">Practice</p>
        <div class="fld"><label for="f-q1">Questions per topic</label><input type="number" id="f-q1" class="num" data-keep="q1" value="${esc(kv('q1', 3))}" min="0"></div>
        <div class="fld"><label for="f-q2">Questions per topic that exams ask often</label><input type="number" id="f-q2" class="num" data-keep="q2" value="${esc(kv('q2', 6))}" min="0"></div>
      </div>
      <div><p class="grp-t">Approvals</p>
        <label class="ck">${chk('gate1', true)}<span><b>Wait for my approval of the outline</b><br><span class="mut">Nothing is written before you approve it.</span></span></label>
        <label class="ck">${chk('gate2', true)}<span><b>Wait for my approval of chapter 1</b><br><span class="mut">The other chapters are written after you approve the first.</span></span></label>
      </div>
      <div><p class="grp-t">AI usage</p>
        <div class="fld"><span class="lab">When Claude usage runs out</span><div class="opts">${radios('fallback', ['Continue on the fallback model', 'Pause until it resets'], 'Continue on the fallback model')}</div><p class="hint">The fallback model is set in Connections. Pausing keeps one voice for the whole book.</p></div>
        <div class="fld"><label for="f-rev">Reviewer reads per chapter</label><input type="number" id="f-rev" class="num" data-keep="rev" value="${esc(kv('rev', 2))}" min="1" max="4"><p class="hint">Each extra read finds more errors and uses more of your Claude usage.</p></div>
      </div>
    </div>`;
    return `<div class="form">
      <div class="fld"><label for="f-title">Title</label>${txt('title', 'Industrie creative digitali', 'id="f-title"')}</div>
      <div class="row2">
        <div class="fld"><label for="f-course">Course or module</label>${txt('course', 'Economia dei media', 'id="f-course"')}</div>
        <div class="fld"><span class="lab">Book language</span><div class="opts">${radios('lang', ['Italian', 'English', 'Other'], 'Italian')}</div></div>
      </div>
      <div class="fld"><label for="f-kind">Kind of course ${D(2)}</label>
        ${sel('kind', ['Humanities and social sciences', 'Mathematics', 'Physics', 'Chemistry', 'Electronics', 'Computer science', 'Mechanics', 'Other'], 'Humanities and social sciences', 'id="f-kind"')}
        <p class="hint">It sets which figures the writer may draw and what the practice questions look like. For humanities and social sciences that means tables and diagrams, no function plots, no code examples, and open questions.</p>
      </div>
      <div class="fld"><span class="lab">How the exam works</span>
        <div class="opts">
          <label class="ck in" style="min-height:var(--tap)">${chk('ex-w', false)} Written, exercises</label>
          <label class="ck in" style="min-height:var(--tap)">${chk('ex-o', false)} Written, open questions</label>
          <label class="ck in" style="min-height:var(--tap)">${chk('ex-m', false)} Multiple choice</label>
          <label class="ck in" style="min-height:var(--tap)">${chk('ex-or', true)} Oral</label>
          <label class="ck in" style="min-height:var(--tap)">${chk('ex-p', false)} Project or paper</label>
        </div>
        <label class="subl" for="f-exam">Anything else about the exam (optional)</label>
        <textarea id="f-exam" rows="2" data-keep="exam">${esc(kv('exam', "Una domanda per modulo e l'analisi di un caso di studio"))}</textarea>
      </div>
      <div class="fld"><label for="f-prog">Course program (optional)</label>
        <textarea id="f-prog" rows="6" data-keep="prog">${esc(kv('prog', program))}</textarea>
        <p class="hint">Paste the syllabus or the list of exam topics. The outline follows it, and the finished book is checked against it. It is sent to Claude together with your sources when you click Map topics, and you can add it later in Setup.</p>
      </div>
      ${det('more', 'more', '<b>More options</b><span class="mut">Authors, readers, figures, practice, approvals and AI usage. The defaults follow the kind of course.</span>', more)}
    </div>`;
  }

  /* ---------- direction A ---------- */
  function srcStatus() {
    if (!S.created) return 'After setup';
    if (!S.hasDeck) return 'No files yet';
    if (anyReading()) return 'Reading';
    if (S.topics === 'running') return 'Map topics is running';
    const ts = todo().length, tl = S.linksStarted ? 0 : 5;
    if (ts || tl) return [ts ? plural(ts, 'slide', 'slides') : '', tl ? `${tl} links` : ''].filter(Boolean).join(' and ') + ' wait';
    const o = srcOpen();
    if (S.topics === 'done') return o ? `Done, ${plural(o, 'point', 'points')} open` : 'Done';
    return 'Topics not mapped';
  }
  function outStatus() {
    if (S.topics !== 'done') return 'After Map topics';
    if (S.outline === 'none') return 'Not generated';
    if (S.outline === 'running') return 'Generating';
    if (S.outline === 'approved') return 'Approved';
    return undecided() ? `${undecided()} sections need a choice` : 'Waits for your approval';
  }
  function chromeA(cur) {
    const names = ['Setup', 'Sources', 'Outline', 'Write', 'Review', 'Export'];
    const st = [S.created ? 'Done' : 'Fill this in', srcStatus(), outStatus(), 'After the outline', 'After writing', 'After review'];
    const go = ['new', 'sources', 'outline'];
    const can = [true, S.created, S.created && S.topics === 'done', false, false, false];
    const done = [S.created, S.topics === 'done', S.outline === 'approved', false, false, false];
    const items = names.map((nm, i) => {
      const cls = i + 1 === cur ? 'cur' : done[i] ? 'done' : can[i] ? '' : 'locked';
      const inner = `<span class="n">${i + 1}</span><span><span class="nm">${nm}</span><span class="st">${st[i]}</span></span>`;
      return `<li class="${cls}">${can[i] ? `<button type="button" class="step" data-act="go" data-s="${go[i]}"${i + 1 === cur ? ' aria-current="step"' : ''}>${inner}</button>` : `<span class="step" aria-disabled="true">${inner}</span>`}</li>`;
    }).join('');
    return `<header class="top"><div class="top-in"><span class="brand">Smart Builder</span><span class="book">${S.created ? esc(kv('title', 'Industrie creative digitali')) : 'New book'}</span></div></header>
      <nav class="path" aria-label="The steps of this book">
        <div class="path-h">${D(1)}</div>
        <ol>${items}</ol>
        <p class="path-now"><b>Step ${cur} of 6, ${names[cur - 1]}:</b> ${st[cur - 1].charAt(0).toLowerCase() + st[cur - 1].slice(1)}.</p>
      </nav>`;
  }
  const headA = (n, title, job) => `<div class="head"><p class="kick">Step ${n} of 6</p><h1>${title}</h1><p class="job">${job}</p></div>`;
  const endA = (n, text, actions, wide = '') => `<section class="end" aria-label="Where step ${n} stands"><div class="end-t">${text}</div>${actions ? `<div class="end-a">${actions}</div>` : ''}${wide ? `<div class="wide">${wide}</div>` : ''}</section>`;

  function newA() {
    const end = S.created
      ? endA(1, '<p><b>Setup is done.</b> Changes apply to everything written after you save them.</p>', '<button type="button" class="btn pri" data-act="save">Save and go back to Sources</button>')
      : endA(1, '<p><b>Creating the book saves these answers on this computer.</b> Nothing is sent to an AI model yet.</p><p>Next: step 2, Sources.</p>', '<button type="button" class="btn pri" data-act="create">Create book</button>');
    return `${chromeA(1)}<main class="page narrow">${headA(1, S.created ? 'Setup' : 'New book', 'Tell the builder which course this book is for.')}${formView()}${end}</main>`;
  }

  function endSourcesA() {
    const ts = todo().length, tl = S.linksStarted ? 0 : tickedIdle().length;
    if (anyReading()) {
      const rs = withState('reading').length, rl = IDS.filter((i) => S.links[i].p === 'reading').length;
      const what = [rs ? plural(rs, 'slide', 'slides') : '', rl ? plural(rl, 'link', 'links') : ''].filter(Boolean).join(' and ');
      return endA(2, `<p><b>Reading ${what}.</b> You can leave this page, and the reading goes on.</p><div class="bar" role="progressbar" aria-label="Reading" style="margin-top:8px"></div>`,
        '<button type="button" class="btn" disabled>Reading</button>', '<p class="wnote">Mockup note: the reading ends by itself after a few seconds when you started it with the button. <button type="button" class="lnk" data-act="finishRead">Show the result now</button></p>');
    }
    if (ts || tl) {
      const label = 'Read ' + [ts ? plural(ts, 'slide', 'slides') : '', tl ? plural(tl, 'link', 'links') : ''].filter(Boolean).join(' and ');
      const sends = [ts ? `sends the images of ${plural(ts, 'slide', 'slides')} to Claude` : '', tl ? `opens the ${plural(tl, 'ticked link', 'ticked links')}` : ''].filter(Boolean).join(' and ');
      const first = S.slides === 'idle' && !S.linksStarted && !S.one.length ? '1 deck added. Nothing has left this computer.' : 'Some material is still unread.';
      return endA(2, `<p><b>${first}</b></p><p>${D(3)} The button ${sends}. Nothing goes to NotebookLM yet.</p>`, `<button type="button" class="btn pri" data-act="readAll">${label}</button>`);
    }
    const o = srcOpen();
    if (S.topics === 'none') {
      const f = failedOpen().length, nc = IDS.filter((i) => outcome(i) === 'idle').length;
      const sum = `${readCount()} of 27 slides read. ${pagesRead()} of 5 links read${f ? `, ${f} could not be read` : ''}${nc ? `, ${nc} not chosen` : ''}.${docWaiting() ? ' 1 document waits for your choice.' : ''}`;
      return endA(2, `<p><b>${sum}</b></p>${o ? `<p>You can settle the ${plural(o, 'open point', 'open points')} above now or after Map topics.</p>` : ''}<p>${D(8)} Map topics lists the topics of the course from every included source. It sends their text to Claude and uploads the files to NotebookLM.</p>`,
        '<button type="button" class="btn pri" data-act="mapTopics">Map topics</button>');
    }
    if (S.topics === 'running') {
      return endA(2, '<p><b>Map topics is running.</b> It reads 1 deck and the linked pages you included.</p><div class="bar" role="progressbar" aria-label="Map topics is running" style="margin-top:8px"></div>', '<button type="button" class="btn" disabled>Map topics is running</button>');
    }
    return endA(2, `<p><b>Map topics finished: 7 topics found in 1 deck and ${plural(pagesRead(), 'linked page', 'linked pages')}.</b> ${D(8)}</p>${o ? `<p>${plural(o, 'point is', 'points are')} still open above. Run Map topics again after you settle ${o === 1 ? 'it' : 'them'}.</p>` : ''}<p>Next: step 3, Outline.</p>`,
      '<button type="button" class="btn pri" data-act="go" data-s="outline">Go to Outline</button><button type="button" class="btn sm" data-act="mapTopics">Map topics again</button>', topicsList());
  }

  function sourcesA() {
    const head = headA(2, 'Sources', 'Add your course material and check what the builder could read.');
    if (!S.hasDeck) {
      return `${chromeA(2)}<main class="page">${head}${dropzone(true)}${endA(2, '<p><b>No material yet.</b> This step goes on when the first file is added.</p>', '')}</main>`;
    }
    const groups = [4, 22, 24].map((sn) => {
      const ids = IDS.filter((i) => LINKS[i].slide === sn);
      return `<div class="grp nest"><div class="grp-h"><b>Slide ${sn}</b><span class="mut">${esc(SLIDE_NOTE[sn])}</span><button type="button" class="lnk sp" data-act="slide" data-n="${sn}">Open slide ${sn}</button></div><ul>${ids.map((i) => linkRow(i, 'a')).join('')}</ul></div>`;
    }).join('');
    const linkIntro = S.linksStarted
      ? 'Each page that was read is a source of its own, tied to the slide that links it. Links inside these pages are not followed.'
      : 'Tick the links the builder should read. The ones that look like study material are ticked already, and nothing is opened before you confirm. Links inside the linked pages are not followed.';
    const deck = `<section class="card">
      <div class="deck-h"><div><h2>${FILE_H}</h2><p class="mut">PDF, 27 slides, 5.1 MB</p></div>
        <div class="deck-ctl"><label class="inl">Role ${sel('role-deck', ROLES, 'Theory')}</label><label class="ck in">${chk('inc-deck', true)} Include</label></div></div>
      <div class="sub"><h3>Slides ${D(4)}</h3><p>${slideLine()} Open a slide to see what the builder got from it.</p>${slideMap()}${legend()}${slideNotes()}</div>
      <div class="sub"><h3>Links found in this deck (5)</h3><p class="mut">${linkIntro}</p>
        ${!S.linksStarted ? '<p class="wnote" style="margin-top:8px">Mockup note: links 1 and 2 are not ticked because they look like citations. Tick them to see a blocked site and a dead link after reading.</p>' : ''}
        ${groups}</div>
    </section>`;
    const add = `<div class="more-add rowb" style="margin-top:16px"><button type="button" class="btn sm" data-act="mock" data-msg="Mockup: this round has one deck, so nothing is added.">Add more files</button><button type="button" class="btn sm" data-act="mock" data-msg="Mockup: adding a link by hand opens the same dialog as today.">Add a link by hand</button></div>`;
    return `${chromeA(2)}<main class="page">${head}${deck}${add}${endSourcesA()}</main>`;
  }

  /* ---------- direction B ---------- */
  function openPoints() {
    const p = [];
    if (!S.hasDeck) {
      p.push({ stage: 'Sources', t: 'No sources yet', d: 'Add your notes, slides and past exams. Adding a file sends nothing to an AI model.', btn: 'Add sources', act: 'go', arg: 'sources' });
      return p;
    }
    const ts = todo(), img = withState('image').length, garb = withState('garbled').length;
    if (ts.length) p.push({ stage: 'Sources', t: `${plural(ts.length, 'slide', 'slides')} not read yet`, d: `${img} are images of tables and charts and ${garb} have garbled text. Reading sends their images to Claude.`, btn: 'Read with AI', act: 'readSlides', more: ['See the slides', 'go', 'sources'], mark: 4 });
    if (S.slides === 'reading') p.push({ stage: 'Sources', t: `Reading ${plural(withState('reading').length, 'slide', 'slides')} with AI`, d: 'The row leaves this list when the reading ends.', busy: true });
    if (!S.linksStarted) p.push({ stage: 'Sources', t: '5 links to choose', d: `Found in the deck. ${tickedIdle().length} are ticked because they look like study material, and nothing is opened before you confirm.`, btn: 'Choose links', act: 'go', arg: 'sources' });
    const rl = IDS.filter((i) => S.links[i].p === 'reading').length;
    if (rl) p.push({ stage: 'Sources', t: `Reading ${plural(rl, 'link', 'links')}`, d: 'The row leaves this list when the reading ends.', busy: true });
    const f = failedOpen();
    if (f.length) p.push({ stage: 'Sources', t: `${plural(f.length, 'link', 'links')} could not be read`, d: [f.includes(1) ? 'EUR-Lex blocks automated readers.' : '', f.includes(2) ? 'The ESS-net page no longer exists, and an archived copy is available.' : ''].filter(Boolean).join(' '), btn: 'See what you can do', act: 'go', arg: 'sources' });
    if (docWaiting()) p.push({ stage: 'Sources', t: '1 document waits for your choice', d: 'The page linked on slide 22 is only a cover. It offers the report Io sono Cultura 2023, 286 pages.', btn: 'Choose pages', act: 'go', arg: 'sources', mark: 5 });
    if (s17Failed()) p.push({ stage: 'Sources', t: '1 slide could not be read', d: "Slide 17: Claude's usage limit was reached. The builder retries by itself at 14:30.", btn: 'Retry now', act: 'retry17', more: ['Open slide 17', 'slide', 17] });
    if (S.topics === 'none') p.push({ stage: 'Sources', t: 'Topics not mapped yet', d: `Map topics lists the topics of the course from every included source. It sends their text to Claude and uploads the files to NotebookLM.${ts.length ? ` The ${ts.length} unread slides would be left out.` : ''}`, btn: 'Map topics', act: 'mapTopics', mark: 8 });
    if (S.topics === 'running') p.push({ stage: 'Sources', t: 'Map topics is running', d: 'It reads 1 deck and the linked pages you included.', busy: true });
    if (S.topics === 'done' && S.outline === 'none') p.push({ stage: 'Outline', t: 'No outline yet', d: '7 topics and the 5 items of the course program are ready. Generating sends them to Claude.', btn: 'Generate outline', act: 'genOutline' });
    if (S.outline === 'running') p.push({ stage: 'Outline', t: 'Generating the outline', d: 'The row leaves this list when the outline is ready.', busy: true });
    if (S.outline === 'draft') {
      const u = undecided();
      if (u) p.push({ stage: 'Outline', t: `${u} sections have no source`, d: `They come only from the course program, and your sources say nothing about them. You can add sources, allow outside material or remove them.`, btn: 'Decide', act: 'go', arg: 'outline', mark: 9 });
      p.push({ stage: 'Outline', t: 'Outline waits for your approval', d: `5 chapters and 21 sections. Nothing is written before you approve it.`, btn: 'Review outline', act: 'go', arg: 'outline' });
    }
    if (S.outline === 'approved') p.push({ stage: 'Manuscript', t: 'Chapters not written yet', d: 'The outline is approved. Writing is drawn in the next mockup round.', btn: 'Start writing', off: true });
    return p;
  }
  function chromeB(cur) {
    const n = S.created ? openPoints().filter((x) => !x.busy).length : 0;
    const tab = (id, nm, extra = '') => `<button type="button" class="tab" data-act="go" data-s="${id}"${cur === id ? ' aria-current="page"' : ''}>${nm}${extra}</button>`;
    const nav = S.created ? `<nav class="bnav" aria-label="Book">
        ${tab('home', 'Home', `<span class="cnt">${n}</span>`)}${tab('sources', 'Sources')}${tab('outline', 'Outline')}
        <span class="tab off">Manuscript</span><span class="tab off">Practice</span><span class="tab off">Review</span><span class="tab off">Export</span>
      </nav>` : '';
    const back = S.created && cur !== 'home' ? `<div class="bback"><button type="button" class="btn sm" data-act="go" data-s="home">&lsaquo; Home, ${plural(n, 'open point', 'open points')}</button></div>` : '';
    return `<header class="top"><div class="top-in"><span class="brand">Smart Builder</span><span class="book">${S.created ? esc(kv('title', 'Industrie creative digitali')) : 'New book'}</span>${nav}${back}</div></header>`;
  }

  function newB() {
    const act = S.created
      ? '<button type="button" class="btn pri" data-act="save">Save changes</button><span class="mut">Changes apply to everything written after you save them.</span>'
      : '<button type="button" class="btn pri" data-act="create">Create book</button><span class="mut">Saves these answers on this computer and opens the home of the book. Nothing is sent to an AI model yet.</span>';
    return `${chromeB('new')}<main class="page narrow"><div class="head"><h1>${S.created ? 'Book setup' : 'New book'}</h1><p class="job">Tell the builder which course this book is for.</p></div>${formView()}<div class="rowb" style="margin-top:20px">${act}</div></main>`;
  }

  function homeB() {
    const pts = openPoints();
    const act = pts.filter((x) => !x.busy);
    const stage = S.outline === 'approved' ? 'Manuscript' : S.topics === 'done' ? 'Outline' : 'Sources';
    const firstAct = pts.findIndex((x) => !x.busy);
    const rows = pts.map((x, i) => {
      const btn = x.busy ? '<div class="bar" role="progressbar" aria-label="In progress"></div>'
        : `<button type="button" class="btn${i === firstAct ? ' pri' : ''}" data-act="${x.act || ''}"${x.arg ? ` data-s="${x.arg}"` : ''}${x.off ? ' disabled' : ''}>${x.btn}</button>${x.more ? `<button type="button" class="lnk" data-act="${x.more[1]}" data-s="${x.more[2]}" data-n="${x.more[2]}">${x.more[0]}</button>` : ''}`;
      return `<li class="pt"><div><div class="pt-top"><span>${x.stage}</span>${i === firstAct ? '<span class="tag inv">Next</span>' : ''}${x.busy ? '<span class="tag">Running</span>' : ''}${x.mark ? D(x.mark) : ''}</div><h3>${x.t}</h3><p>${x.d}</p></div><div class="pt-a">${btn}</div></li>`;
    }).join('');
    const done = ['Book set up: Italian, humanities and social sciences, oral exam, course program added'];
    if (S.hasDeck) done.push('1 deck added: 27 slides and 5 links found on this computer');
    if (S.slides === 'done' || S.one.length) done.push(`${readCount()} of 27 slides read`);
    if (pagesRead()) done.push(`${plural(pagesRead(), 'linked page', 'linked pages')} read`);
    if (docRead()) done.push(S.doc === 'pages' ? 'Io sono Cultura 2023: 26 pages read' : 'Io sono Cultura 2023: whole report read');
    if (S.topics === 'done') done.push('Map topics finished: 7 topics found');
    if (S.outline === 'draft' || S.outline === 'approved') done.push('Outline generated: 5 chapters, 21 sections');
    if (S.outline === 'approved') done.push('Outline approved');
    const removed = NOSRC.filter((n) => S.ch[n] === 'removed').length;
    const srcSum = !S.hasDeck ? 'No files yet' : `1 deck, ${readCount()} of 27 slides read, ${pagesRead()} of 5 links read${S.topics === 'done' ? ', 7 topics mapped' : ', topics not mapped'}`;
    const outSum = S.outline === 'none' ? 'Not generated' : S.outline === 'running' ? 'Generating' : `${S.outline === 'approved' ? 'Approved' : 'Draft'}: ${5 - removed} chapters, ${21 - removed * 4} sections, 9 with source material`;
    const stageRow = (nm, sum, btn) => `<li class="stage"><span class="nm">${nm}</span><span class="sum mut">${sum}</span>${btn}</li>`;
    const later = '<span class="later mut">Later round</span>';
    return `${chromeB('home')}<main class="page">
      <div class="head"><h1>${esc(kv('title', 'Industrie creative digitali'))} ${D(1)}</h1><p class="mut">${esc(kv('course', 'Economia dei media'))}, ${esc(kv('lang', 'Italian'))}, ${esc(kv('kind', 'Humanities and social sciences')).toLowerCase()}</p>
        <p class="statep"><b>The book is at the ${stage} stage.</b> ${act.length > 1 ? `It has ${act.length} open points, and the most urgent comes first.` : act.length ? 'It has 1 open point.' : 'Nothing is open.'}</p></div>
      <div class="sec-h"><h2>Open points (${act.length})</h2></div>
      <ol class="pts">${rows}</ol>
      ${det('doneB', 'donebox', `Done so far (${done.length})`, `<ul>${done.map((x) => `<li>${x}</li>`).join('')}</ul>`)}
      <div class="sec-h"><h2>Stages</h2><span class="mut">Where each stage of the book stands.</span></div>
      <ul class="stages">
        ${stageRow('Setup', 'Italian, humanities and social sciences, oral exam, course program added', '<button type="button" class="btn sm" data-act="go" data-s="new">Edit</button>')}
        ${stageRow('Sources', srcSum, '<button type="button" class="btn sm" data-act="go" data-s="sources">Open</button>')}
        ${stageRow('Outline', outSum, '<button type="button" class="btn sm" data-act="go" data-s="outline">Open</button>')}
        ${stageRow('Manuscript', 'Not started', later)}${stageRow('Practice', 'Not started', later)}${stageRow('Review', 'Not started', later)}${stageRow('Export', 'Not started', later)}
      </ul>
    </main>`;
  }

  function sourcesB() {
    const top = `<div class="tool-h"><h1>Sources</h1></div>`;
    if (!S.hasDeck) return `${chromeB('sources')}<main class="page">${top}${dropzone(true)}</main>`;
    const ts = todo().length;
    const files = `<section class="card">
      <div class="card-h"><h2>Files (1)</h2><button type="button" class="btn sm" data-act="mock" data-msg="Mockup: this round has one deck, so nothing is added.">Add files</button></div>
      <div class="card-b stack">
        <div><h3>${FILE_H}</h3><p class="mut">PDF, 27 slides, 5.1 MB</p></div>
        <p>${slideLine()} ${D(4)}</p>
        ${ts ? `<div class="rowb"><button type="button" class="btn" data-act="readSlides">Read ${plural(ts, 'slide', 'slides')} with AI</button><span class="mut">Sends their images to Claude.</span></div>` : ''}
        ${S.slides === 'reading' ? '<div class="bar" role="progressbar" aria-label="Reading slides"></div>' : ''}
        ${slideNotes()}
        ${det('slidesB', 'fold', 'Show the 27 slides', `${slideMap()}${legend()}`)}
        <div class="srcctl"><label class="inl">Role ${sel('role-deck', ROLES, 'Theory')}</label><label class="ck in">${chk('inc-deck', true)} Include</label></div>
        <p class="mut">${D(3)} Adding a file reads its text and finds its links on this computer. Nothing is sent until you click a button that says so.</p>
      </div></section>`;
    const by = (fn) => IDS.filter(fn);
    const groups = [];
    const g = (title, ids, extra = '') => { if (ids.length) groups.push(`<div class="bg-h"><h3>${title} (${ids.length})</h3>${extra}</div><div class="grp" style="margin-top:8px"><ul>${ids.map((i) => linkRow(i, 'b')).join('')}</ul></div>`); };
    g('Could not be read', by((i) => outcome(i) === 'failed'));
    g('Waits for your choice', by((i) => i === 4 && docWaiting()));
    if (!S.linksStarted) {
      const n = tickedIdle().length;
      g('To choose', by((i) => outcome(i) === 'idle'), `<button type="button" class="btn pri" data-act="readLinks"${n ? '' : ' disabled'}>${n ? `Read ${plural(n, 'ticked link', 'ticked links')}` : 'Tick a link to read it'}</button>`);
    }
    g('Reading', by((i) => outcome(i) === 'reading'));
    if (S.linksStarted) g('Not chosen', by((i) => outcome(i) === 'idle'));
    g('Read', by((i) => outcome(i) === 'read' && !(i === 4 && docWaiting())));
    g('Left out', by((i) => outcome(i) === 'skipped'));
    const intro = S.linksStarted
      ? 'Grouped by what each link needs from you. A page that was read is a source of its own, tied to the slide that links it, and links inside it are not followed.'
      : 'The builder found these links in your files. The ones that look like study material are ticked already, and nothing is opened before you confirm.';
    const links = `<section class="card">
      <div class="card-h"><h2>Links (5)</h2><button type="button" class="btn sm" data-act="mock" data-msg="Mockup: adding a link by hand opens the same dialog as today.">Add a link by hand</button></div>
      <div class="card-b"><p class="mut" style="margin-bottom:12px">${intro}</p>
      ${!S.linksStarted ? '<p class="wnote" style="margin-bottom:12px">Mockup note: links 1 and 2 are not ticked because they look like citations. Tick them to see a blocked site and a dead link after reading.</p>' : ''}
      ${anyReading() ? '<p class="wnote" style="margin-bottom:12px">Mockup note: the reading ends by itself after a few seconds when you started it with a button. <button type="button" class="lnk" data-act="finishRead">Show the result now</button></p>' : ''}
      ${groups.join('')}</div></section>`;
    let topics;
    if (S.topics === 'none') topics = `<div class="rowb" style="justify-content:space-between"><div style="flex:1 1 320px"><h2>Topics not mapped yet ${D(8)}</h2><p class="mut">Map topics lists the topics of the course from every included source. It sends their text to Claude and uploads the files to NotebookLM.</p></div><button type="button" class="btn" data-act="mapTopics">Map topics</button></div>`;
    else if (S.topics === 'running') topics = `<h2>Map topics is running</h2><div class="bar" role="progressbar" aria-label="Map topics is running" style="margin-top:8px"></div>`;
    else topics = `<div class="rowb" style="justify-content:space-between"><div style="flex:1 1 320px"><h2>Map topics finished: 7 topics ${D(8)}</h2><p class="mut">Found in 1 deck and ${plural(pagesRead(), 'linked page', 'linked pages')}. Run it again after you add or fix a source.</p></div><div class="rowb"><button type="button" class="btn sm" data-act="mapTopics">Map topics again</button><button type="button" class="btn sm" data-act="go" data-s="outline">Open the outline</button></div></div>${topicsList()}`;
    return `${chromeB('sources')}<main class="page">${top}<div class="bcols">${files}${links}</div><section class="card" style="padding:16px;margin-top:16px">${topics}</section></main>`;
  }

  /* ---------- slide detail, both directions ---------- */
  function slideView() {
    const n = S.slide, st = slideState(n);
    const backTo = S.dir === 'a' && S.back === 'home' ? 'sources' : S.back;
    const backName = { sources: 'Sources', home: 'Home', outline: 'Outline' }[backTo];
    let state;
    const readBtn = `<div class="rowb"><button type="button" class="btn" data-act="readOne" data-n="${n}">Read this slide with AI</button><span class="mut">Sends the image of slide ${n} to Claude.</span></div>`;
    if (st === 'read') state = '<div><span class="tag">Read</span></div><p>The text comes from the PDF and reads correctly.</p>';
    else if (st === 'garbled') state = `<div><span class="tag inv">Text garbled</span> ${D(4)}</div><p>The PDF stores the letters of this slide wrongly, so the text below can't be used as it is. Reading with AI takes the text from the slide image instead.</p>${readBtn}`;
    else if (st === 'image') state = `<div><span class="tag inv">Needs AI reading</span> ${D(4)}</div><p>This slide is an image of a table or chart, and the PDF has no text for it. Without AI reading the book can't use it.</p>${readBtn}`;
    else if (st === 'reading') state = '<div><span class="tag">Reading</span></div><p>The builder is reading this slide with AI.</p><div class="bar" role="progressbar" aria-label="Reading this slide"></div>';
    else if (st === 'failed') state = `<div><span class="tag inv">Could not be read</span> ${D(4)}</div><p><b>Why:</b> Claude's usage limit was reached. The builder retries by itself at 14:30.</p><div class="rowb"><button type="button" class="btn" data-act="retry17">Retry now</button></div>`;
    else state = `<div><span class="tag">Read with AI</span> ${D(4)}</div><p>The text comes from the slide image.${GARB.includes(n) ? ' The garbled PDF text is not used.' : ''}</p>`;

    let thumb, text;
    if (n === 4) {
      thumb = `<div class="thumb"><div class="th-t">ECONOMIA CREATIVA</div><ul>
        <li>I settori culturali e creativi comprendono tutti i settori le cui attività si basano su valori culturali o altre espressioni artistiche, individuali o collettive, e sono definiti nella <u>base giuridica del programma Europa creativa</u>.</li>
        <li>Il sostegno a questi settori si basa sui dati elaborati da Eurostat nell'ambito del <u>sistema statistico europeo (ESS)-net Cultura</u> e sul suo lavoro di ulteriore coordinamento e armonizzazione delle statistiche relative ai settori culturali e creativi.</li>
        <li>D'altro canto, le industrie culturali e creative si concentrano sulle fasi successive della catena del valore, comprese la produzione e la diffusione delle attività industriali e manifatturiere.</li></ul>
        <div class="th-u">(https://culture.ec.europa.eu/it/cultural-and-creative-sectors/...)</div></div>`;
      const raw = `<p>ECONOMIA CREATIVA</p><p>I se%ori culturali e crea.vi comprendono tu4 i se%ori le cui a4vità si basano su valori culturali o altre espressioni ar.s.che, individuali o colle4ve, e sono defini. nella base giuridica del programma Europa crea.va.</p><p>Il sostegno a ques. se%ori si basa sui da. elabora. da Eurostat nell'ambito del sistema sta.s.co europeo (ESS)-net Cultura e sul suo lavoro di ulteriore coordinamento e armonizzazione delle sta.s.che rela.ve ai se%ori culturali e crea.vi.</p><p>D'altro canto, le industrie culturali e crea.ve si concentrano sulle fasi successive della catena del valore, comprese la produzione e la diffusione delle a4vità industriali e manifa%uriere.</p><p>(h#ps://culture.ec.europa.eu/it/cultural-and-crea5ve-sectors/...)</p>`;
      const clean = `<p>ECONOMIA CREATIVA</p><p>I settori culturali e creativi comprendono tutti i settori le cui attività si basano su valori culturali o altre espressioni artistiche, individuali o collettive, e sono definiti nella base giuridica del programma Europa creativa.</p><p>Il sostegno a questi settori si basa sui dati elaborati da Eurostat nell'ambito del sistema statistico europeo (ESS)-net Cultura e sul suo lavoro di ulteriore coordinamento e armonizzazione delle statistiche relative ai settori culturali e creativi.</p><p>D'altro canto, le industrie culturali e creative si concentrano sulle fasi successive della catena del valore, comprese la produzione e la diffusione delle attività industriali e manifatturiere.</p><p>(https://culture.ec.europa.eu/it/cultural-and-creative-sectors/...)</p>`;
      text = st === 'ai'
        ? `<p class="pane-t">Text the builder uses</p><div class="textbox">${clean}</div>${det('pdf4', 'fold', 'Show the garbled PDF text', `<div class="textbox raw">${raw}</div>`)}`
        : `<p class="pane-t">Text from the PDF, garbled</p><div class="textbox raw">${raw}</div>`;
    } else {
      const isImg = IMG.includes(n);
      thumb = `<div class="thumb ph"><span>${isImg ? 'Slide image: table or chart' : 'Slide image'}</span></div>`;
      const bars = '<div class="bars"><i style="width:92%"></i><i style="width:78%"></i><i style="width:85%"></i><i style="width:40%"></i></div>';
      if (st === 'image' || st === 'failed' || st === 'reading') text = `<p class="pane-t">Text the builder uses</p><div class="textbox"><p class="mut">No text yet.</p></div>`;
      else if (st === 'garbled') text = `<p class="pane-t">Text from the PDF, garbled</p><div class="textbox raw"><p>${n === 1 ? 'Industrie crea.ve digitali. Economia crea.va' : 'La crisi dell\'idea is.tuzionalizzata di cultura'}</p>${bars}</div>`;
      else text = `<p class="pane-t">Text the builder uses</p><div class="textbox">${bars}<p class="wnote">Mockup note: the text of this slide is not written out.</p></div>`;
    }
    const ids = IDS.filter((i) => LINKS[i].slide === n);
    const links = ids.length ? `<section class="card" style="margin-top:16px"><div class="sub" style="border-top:0"><h3>Links on this slide (${ids.length})</h3>${!S.linksStarted ? '<p class="mut">Tick them here or in Sources. They are read from Sources.</p>' : ''}<div class="grp"><ul>${ids.map((i) => linkRow(i, 'slide')).join('')}</ul></div></div></section>` : '';
    const chrome = S.dir === 'a' ? chromeA(2) : chromeB('sources');
    return `${chrome}<main class="page">
      <div class="sd-h"><div><button type="button" class="lnk" data-act="go" data-s="${backTo}">&lsaquo; Back to ${backName}</button><h1 style="margin-top:6px">Slide ${n} of 27 ${D(12)}</h1><p class="mut">${FILE_H}</p></div>
        <div class="sd-nav"><button type="button" class="btn sm" data-act="slideNav" data-n="${n - 1}"${n === 1 ? ' disabled' : ''}>&lsaquo; Slide ${Math.max(1, n - 1)}</button><button type="button" class="btn sm" data-act="slideNav" data-n="${n + 1}"${n === 27 ? ' disabled' : ''}>Slide ${Math.min(27, n + 1)} &rsaquo;</button></div></div>
      <section class="card sd-state">${state}</section>
      <div class="sd-cols"><div><p class="pane-t">Slide</p><div class="thumbw">${thumb}</div></div><div>${text}</div></div>
      ${links}
    </main>`;
  }

  /* ---------- outline, both directions ---------- */
  function coverage() {
    const u = undecided();
    const outside = NOSRC.filter((n) => S.ch[n] === 'outside'), removed = NOSRC.filter((n) => S.ch[n] === 'removed'), none = NOSRC.filter((n) => S.ch[n] === 'none');
    const total = 21 - removed.length * 4;
    const lines = [];
    if (u) lines.push(`<p><b>${u} sections in ${none.length === 1 ? 'chapter' : 'chapters'} ${listAnd(none)} come only from the course program.</b> Your sources say nothing about them, so the writer would have nothing to write from.</p>`);
    if (outside.length) lines.push(`<p>${outside.length * 4} sections in ${outside.length === 1 ? 'chapter' : 'chapters'} ${listAnd(outside)} may use verified outside material, and the book marks them.</p>`);
    if (removed.length) lines.push(`<p>${removed.length * 4} sections were removed with ${removed.length === 1 ? 'chapter' : 'chapters'} ${listAnd(removed)}.</p>`);
    const choices = u ? `<div><p style="margin-bottom:8px">Choose for all ${u} here, or chapter by chapter below:</p><div class="rowb">
        <button type="button" class="btn sm" data-act="chAll" data-k="add">Add sources for them</button>
        <button type="button" class="btn sm" data-act="chAll" data-k="outside">Allow outside material for them</button>
        <button type="button" class="btn sm" data-act="chAll" data-k="removed">Remove them</button></div></div>` : '';
    return `<section class="card cov"><p class="big">9 of ${total} sections have source material. ${D(9)}</p>${lines.join('')}${choices}
      <p class="small">Course program: ${5 - removed.length} of 5 items have a chapter${removed.length ? `, so ${plural(removed.length, 'item is', 'items are')} missing from the book` : ''}. Topics: 7 of 7 are in a section.</p></section>`;
  }
  const listAnd = (a) => (a.length <= 1 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

  function chapter(c) {
    const st = S.ch[c.n];
    if (st === 'removed') return `<div class="chap gone"><span><s>${c.n}. ${esc(c.t)}</s> Removed from the outline with its 4 sections.</span><button type="button" class="btn sm" data-act="ch" data-n="${c.n}" data-k="none">Put back</button></div>`;
    const nosrc = NOSRC.includes(c.n);
    const meta = !nosrc ? `${c.s.length} sections, all with source material` : st === 'outside' ? '4 sections, outside material allowed' : '4 sections, no source material';
    let choice = '';
    if (nosrc && st === 'none') choice = `<div class="chap-choice"><p><b>These 4 sections have no source material.</b> They come from item ${c.n} of the course program.</p><div class="rowb">
      <button type="button" class="btn sm" data-act="ch" data-n="${c.n}" data-k="add">Add sources</button>
      <button type="button" class="btn sm" data-act="ch" data-n="${c.n}" data-k="outside">Allow outside material</button>
      <button type="button" class="btn sm" data-act="ch" data-n="${c.n}" data-k="removed">Remove chapter</button></div></div>`;
    if (nosrc && st === 'outside') choice = `<div class="chap-choice"><p><b>Outside material is allowed for these 4 sections.</b> The writer may use verified material from outside your sources, and the book marks these sections.</p><div class="rowb"><button type="button" class="btn sm" data-act="ch" data-n="${c.n}" data-k="none">Undo</button></div></div>`;
    const secs = c.s.map((s, j) => {
      const id = `${c.n}.${j + 1}`, key = `s-${c.n}-${j + 1}`;
      const title = kv(key, s.t);
      let src;
      if (nosrc) src = st === 'outside' ? '<div class="src">Source: verified outside material, marked in the book.</div>' : '<div class="src none"><span class="tag inv">No source</span> It comes only from the course program.</div>';
      else {
        const parts = [];
        if (s.sl) parts.push(`<button type="button" class="lnk" data-act="slide" data-n="${s.sl[0]}" data-back="outline">${slidesLabel(s.sl[0], s.sl[1])}</button>`);
        if (s.pg) parts.push(esc(s.pg));
        if (s.doc) parts.push(docRead() ? `Io sono Cultura 2023, ${S.doc === 'pages' ? 'paragraph 3.5' : 'whole report'} (linked on slide 22)` : 'the report the slide names has not been read yet');
        src = `<div class="src">Source: ${parts.join(', ')}</div>`;
      }
      const head = S.edit === key
        ? `<div class="sec-ed"><input type="text" data-keep="${key}" value="${esc(title)}" aria-label="Title of section ${id}"><button type="button" class="btn sm" data-act="edit" data-k="">Done</button></div>`
        : `<span class="stt">${esc(title)}</span><span class="sec-ctl">${sel('depth-' + key, ['Standard', 'Deep'], 'Standard', `aria-label="Depth of section ${id}"`)}<button type="button" class="btn sm" data-act="edit" data-k="${key}" aria-label="Edit the title of section ${id}">Edit</button></span>`;
      return `<li class="sec"><span class="sn">${id}</span>${head}${src}</li>`;
    }).join('');
    return det('ch' + c.n, 'chap', `<span class="cn">${c.n}</span><span class="ct">${esc(c.t)}</span><span class="mut">${meta}</span>${nosrc && st === 'none' ? '<span class="tag inv">No source</span>' : ''}${c.n === 1 ? D(12) : ''}`, `<div class="chap-b">${choice}<ul>${secs}</ul></div>`);
  }

  function outlineBody() {
    if (S.topics !== 'done') return S.dir === 'a' ? '' : `<section class="card cov"><p class="big">The outline needs the topics first.</p><p>Map topics runs from Sources. It lists the topics the outline is built from.</p><div class="rowb"><button type="button" class="btn" data-act="go" data-s="sources">Go to Sources</button></div></section>`;
    if (S.outline === 'none') return S.dir === 'a' ? '' : `<section class="card cov"><p class="big">No outline yet.</p><p>The builder proposes chapters and sections from the 7 mapped topics and the 5 items of the course program. Generating sends them to Claude.</p><div class="rowb"><button type="button" class="btn pri" data-act="genOutline">Generate outline</button></div></section>`;
    if (S.outline === 'running') return `<section class="card cov"><p class="big">Generating the outline.</p><div class="bar" role="progressbar" aria-label="Generating the outline"></div></section>`;
    return `${coverage()}
      <p class="mut" style="margin-top:14px">${D(11)} Changes are saved as you type.</p>
      ${CH.map(chapter).join('')}
      <p class="wnote" style="margin-top:14px">Mockup note: chapter titles, objectives, reordering, adding sections and the notation box work as today and are not drawn.</p>`;
  }
  function outlineA() {
    const u = undecided();
    let end = '';
    if (S.topics !== 'done') end = endA(3, '<p><b>This step opens after Map topics.</b> Map topics runs from Sources and lists the topics the outline is built from.</p>', '<button type="button" class="btn pri" data-act="go" data-s="sources">Go to Sources</button>');
    else if (S.outline === 'none') end = endA(3, '<p><b>No outline yet.</b> The builder proposes chapters and sections from the 7 mapped topics and the 5 items of the course program.</p><p>Generating sends them to Claude. After that you check the proposal and approve it.</p>', '<button type="button" class="btn pri" data-act="genOutline">Generate outline</button>');
    else if (S.outline === 'running') end = endA(3, '<p><b>Generating the outline.</b></p>', '<button type="button" class="btn" disabled>Generating</button>');
    else if (S.outline === 'draft') end = endA(3, u ? `<p><b>The outline is not approved, and ${u} sections still need a choice.</b> ${D(10)}</p><p>Approving opens step 4, Write. Nothing is written before that.</p>` : '<p><b>Every section has source material or a choice.</b> ' + D(10) + '</p><p>Approving opens step 4, Write. Nothing is written before that.</p>',
      `<button type="button" class="btn pri" data-act="approve"${u ? ' disabled' : ''}>Approve outline</button><button type="button" class="btn sm" data-act="genOutline">Generate again</button>`);
    else end = endA(3, `<p><b>Outline approved: ${5 - NOSRC.filter((n) => S.ch[n] === 'removed').length} chapters, ${21 - NOSRC.filter((n) => S.ch[n] === 'removed').length * 4} sections.</b></p><p>Next: step 4, Write, which is drawn in the next mockup round.</p>`, '<button type="button" class="btn pri" disabled>Go to Write</button><button type="button" class="btn sm" data-act="unapprove">Back to editing</button>');
    return `${chromeA(3)}<main class="page narrow" style="max-width:900px">${headA(3, 'Outline', 'Check the chapters and sections the builder proposes, then approve them.')}${outlineBody()}${end}</main>`;
  }
  function outlineB() {
    const u = undecided();
    let acts = '';
    if (S.outline === 'draft') acts = `<div class="rowb"><button type="button" class="btn sm" data-act="genOutline">Generate again</button><button type="button" class="btn pri" data-act="approve"${u ? ' disabled' : ''}>Approve outline</button></div>`;
    if (S.outline === 'approved') acts = `<div class="rowb"><span class="tag">Approved</span><button type="button" class="btn sm" data-act="unapprove">Back to editing</button></div>`;
    const why = S.outline === 'draft' ? `<p class="mut" style="margin-bottom:12px">${D(10)} ${u ? `You can approve once the ${u} sections without a source have a choice.` : 'Every section has source material or a choice, so the outline can be approved.'} Nothing is written before you approve.</p>` : '';
    return `${chromeB('outline')}<main class="page narrow" style="max-width:900px"><div class="tool-h"><h1>Outline</h1>${acts}</div>${why}${outlineBody()}</main>`;
  }

  /* ---------- render and events ---------- */
  function view() {
    const a = S.dir === 'a';
    if (S.screen === 'new') return a ? newA() : newB();
    if (S.screen === 'home') return homeB();
    if (S.screen === 'sources') return a ? sourcesA() : sourcesB();
    if (S.screen === 'slide') return slideView();
    return a ? outlineA() : outlineB();
  }
  function currentEntry() {
    const list = SCREENS[S.dir], m = moment();
    let i = list.findIndex((e) => e[0] === S.screen && e[1] === m);
    if (i < 0) {
      const same = list.map((e, k) => [e, k]).filter(([e]) => e[0] === S.screen);
      const order = ['new', 'start', 'choose', 'reading', 'after', 'mapped', 'outline'];
      const mi = order.indexOf(m);
      let best = same[0];
      for (const x of same) if (order.indexOf(x[0][1]) <= mi) best = x;
      i = best ? best[1] : 0;
    }
    return i;
  }
  function render(top) {
    const y = window.scrollY;
    $('#app').innerHTML = view();
    document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.dir === S.dir)));
    const list = SCREENS[S.dir], i = currentEntry();
    $('#scr').innerHTML = list.map((e, k) => `<option value="${k}"${k === i ? ' selected' : ''}>${k + 1}. ${e[2]}</option>`).join('');
    history.replaceState(null, '', `#${S.dir}/${S.screen}/${moment()}`);
    window.scrollTo(0, top ? 0 : y);
  }
  function go(screen) {
    if (S.dir === 'a' && screen === 'home') screen = 'sources';
    S.screen = screen;
    S.edit = null;
    render(true);
  }
  function jump(k) {
    const e = SCREENS[S.dir][k];
    if (!e) return;
    preset(e[1]);
    S.screen = e[0];
    S.slide = 4;
    render(true);
  }
  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { t.hidden = true; }, 3200);
  }
  function openDec(n) {
    const dlg = $('#decisions');
    $('#dec-list').innerHTML = DEC.map((d, i) => `<li id="dec-${i + 1}"${n === i + 1 ? ' class="hit"' : ''}><span class="dn">D${i + 1}</span><span>${esc(d)}</span></li>`).join('');
    if (!dlg.open) dlg.showModal();
    if (n) $(`#dec-${n}`).scrollIntoView({ block: 'center' });
  }
  function startSlides() { if (S.slides === 'idle') { S.slides = 'reading'; later(2600, () => { if (S.slides === 'reading') S.slides = 'done'; }); } }
  function startLinks(ids) {
    if (!ids.length) return;
    S.linksStarted = true;
    ids.forEach((i) => { S.links[i].p = 'reading'; });
    later(2200, () => ids.forEach((i) => { if (S.links[i].p === 'reading') S.links[i].p = 'done'; }));
  }

  const ACT = {
    create() { S.created = true; go(S.dir === 'a' ? 'sources' : 'home'); return true; },
    save() { toast('Saved.'); go(S.dir === 'a' ? 'sources' : 'home'); return true; },
    go(el) { go(el.dataset.s); return true; },
    addDeck() { if (S.hasDeck) toast('Mockup: this round has one deck, so nothing is added.'); S.hasDeck = true; },
    tick(el) { S.links[el.dataset.i].t = el.checked; },
    readAll() { const ids = S.linksStarted ? [] : tickedIdle(); startSlides(); startLinks(ids); },
    readSlides() { startSlides(); },
    readLinks() { startLinks(tickedIdle()); },
    readLink(el) { const i = Number(el.dataset.i); S.links[i].t = true; startLinks([i]); },
    readOne(el) { const n = Number(el.dataset.n); if (!S.one.includes(n)) S.one.push(n); },
    retry17() { S.s17 = 'read'; toast('Slide 17 was read.'); },
    finishRead() { clearTimers(); if (S.slides === 'reading') S.slides = 'done'; IDS.forEach((i) => { if (S.links[i].p === 'reading') S.links[i].p = 'done'; }); },
    fix(el) { S.links[el.dataset.i].fix = el.dataset.k || null; },
    docPick(el) { S.docPick = el.value; },
    docRead() { S.doc = S.docPick; },
    docSkip() { S.doc = 'skipped'; },
    docChange() { S.doc = 'offer'; },
    mapTopics() { S.topics = 'running'; later(1800, () => { S.topics = 'done'; }); },
    genOutline() { S.outline = 'running'; S.ch = { 3: 'none', 4: 'none', 5: 'none' }; later(1600, () => { S.outline = 'draft'; }); if (S.screen !== 'outline') { go('outline'); return true; } },
    ch(el) { return setCh([Number(el.dataset.n)], el.dataset.k); },
    chAll(el) { return setCh(NOSRC.filter((n) => S.ch[n] === 'none'), el.dataset.k); },
    approve() { S.outline = 'approved'; },
    unapprove() { S.outline = 'draft'; },
    edit(el) { S.edit = el.dataset.k || null; },
    slide(el) { S.slide = Number(el.dataset.n); S.back = el.dataset.back || (S.screen === 'slide' ? S.back : S.screen); go('slide'); return true; },
    slideNav(el) { S.slide = Math.min(27, Math.max(1, Number(el.dataset.n))); render(true); return true; },
    dec(el) { openDec(Number(el.dataset.n)); return true; },
    decisions() { openDec(0); return true; },
    closeDec() { $('#decisions').close(); return true; },
    mock(el) { toast(el.dataset.msg); return true; },
    prev() { const i = currentEntry(); jump((i - 1 + SCREENS[S.dir].length) % SCREENS[S.dir].length); return true; },
    next() { const i = currentEntry(); jump((i + 1) % SCREENS[S.dir].length); return true; },
  };
  function setCh(ns, k) {
    if (k === 'add') {
      toast(`Add files or links for ${ns.length === 1 ? 'chapter' : 'chapters'} ${listAnd(ns)}, then run Map topics again.`);
      go('sources');
      return true;
    }
    ns.forEach((n) => { S.ch[n] = k; });
    if (S.outline === 'approved') S.outline = 'draft';
  }

  document.addEventListener('click', (ev) => {
    const dirBtn = ev.target.closest('[data-dir]');
    if (dirBtn) {
      const d = dirBtn.dataset.dir;
      if (d === S.dir) return;
      S.dir = d;
      if (d === 'a' && S.screen === 'home') S.screen = S.outline !== 'none' ? 'outline' : S.created ? 'sources' : 'new';
      if (d === 'b' && S.screen === 'sources' && !S.hasDeck) S.screen = 'home';
      render(true);
      return;
    }
    const el = ev.target.closest('[data-act]');
    if (!el || el.disabled) {
      if (ev.target.id === 'decisions') {
        const r = ev.target.getBoundingClientRect();
        const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
        if (!inside) ev.target.close();
      }
      return;
    }
    if (el.matches('input[type="radio"]')) return;
    const fn = ACT[el.dataset.act];
    if (!fn) return;
    if (el.tagName === 'BUTTON' && el.closest('summary')) ev.preventDefault();
    const handled = fn(el);
    if (!handled) render();
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.id === 'scr') { jump(Number(el.value)); return; }
    if (el.dataset.act === 'docPick') { S.docPick = el.value; return; }
    if (el.dataset.keep) S.keep[el.dataset.keep] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
  });
  document.addEventListener('input', (ev) => {
    const el = ev.target;
    if (el.dataset.keep && el.type !== 'checkbox' && el.type !== 'radio') S.keep[el.dataset.keep] = el.value;
  });
  document.addEventListener('toggle', (ev) => {
    const k = ev.target.dataset && ev.target.dataset.open;
    if (k) S.open[k] = ev.target.open;
  }, true);

  function fromHash() {
    const [d, s, m] = location.hash.replace('#', '').split('/');
    S = null;
    preset(['new', 'start', 'choose', 'reading', 'after', 'mapped', 'outline'].includes(m) ? m : 'new');
    S.dir = d === 'b' ? 'b' : 'a';
    S.screen = ['new', 'home', 'sources', 'slide', 'outline'].includes(s) ? s : 'new';
    if (S.dir === 'a' && S.screen === 'home') S.screen = 'sources';
    if (!S.created) S.screen = 'new';
    render(true);
  }
  window.addEventListener('hashchange', fromHash);

  const bar = $('#mbar');
  const setBar = () => document.documentElement.style.setProperty('--bar-h', `${bar.offsetHeight}px`);
  new ResizeObserver(setBar).observe(bar);
  setBar();
  fromHash();
})();
