// Links found in a deck, through the API: discovery on this computer, the default ticks, every state a link can reach,
// the author's actions on them, and what removing a deck or restarting does. The network and the vision model are fakes.
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import * as mupdf from 'mupdf';
import type { ResourceLink } from '@smartbuilder/domain';
import { createContext } from '../context.ts';
import { newId, now } from '../db/db.ts';
import { extractResource, storeResource } from '../extract/index.ts';
import { HttpStatusError, type FetchedPage } from '../extract/safe-fetch.ts';
import { makePdf } from '../extract/testkit.ts';
import { setEvidenceDeps } from '../evidence/index.ts';
import { linkDeps, linksIdle } from '../pipeline/links.ts';
import { readingIdle } from '../pipeline/pageReading.ts';
import { failInterruptedReadings, linkFilesDir, repairLinksOnPage } from '../repo/links.ts';
import { installFakes, multipart, projectWithOutline, startApp, type TestApp } from './testkit.ts';

/** A deck of slides: lines of text from the top, and clickable links drawn over whole lines (0-based line numbers). */
function makeDeck(slides: { lines: string[]; links?: { line: number; uri: string }[] }[]): Buffer {
  const doc = mupdf.Document.openDocument(makePdf(slides.map((s) => s.lines)), 'application/pdf').asPDF()!;
  slides.forEach((s, i) => {
    const page = doc.loadPage(i) as mupdf.PDFPage;
    // makePdf writes 14 pt text from y = 82 (top-left origin) with an 18 pt leading.
    for (const l of s.links ?? []) page.createLink([70, 82 + 18 * l.line - 12, 560, 82 + 18 * l.line + 4], l.uri);
  });
  return Buffer.from(doc.saveToBuffer('compress').asUint8Array());
}

const DECK = makeDeck([
  { lines: ['Fonti europee', 'Definiti nella base giuridica del programma'], links: [{ line: 1, uri: 'https://law.example.eu/doc?id=1' }] },
  { lines: ['Statistiche', 'Dati del sistema statistico europeo'], links: [{ line: 1, uri: 'https://stats.example.eu/gone' }] },
  { lines: ['Settori culturali', '(h#ps://cultura.example.eu/it/settori-crea5vi)'] },
  { lines: ['Approfondire: Musica (paragrafo 1.2 p. 22), Teatro (paragrafo 1.4 p. 35)', 'https://reports.example.org/ricerca/rapporto/'] },
  { lines: ['Classe creativa', 'https://it.example.org/wiki/Classe', 'Materiali: https://portal.example.edu/login'] },
  { lines: ['Lettura', 'https://slow.example.org/articolo'] },
]);

/** A 40-page report whose printed page number is the page index + 10, with headings of parts 1.1 to 1.4 and chapter 2. */
const REPORT = makePdf(Array.from({ length: 40 }, (_, idx) => {
  const heading: Record<number, string> = { 5: '1.1', 12: '1.2', 18: '1.3', 25: '1.4', 30: '2' };
  return [String(idx + 10), ...(heading[idx] ? [heading[idx], 'Titolo della parte'] : []), `Testo della pagina stampata ${idx + 10}.`];
}));

const prose = (topic: string) => Array.from({ length: 12 }, (_, i) => `<p>${Array.from({ length: 40 }, (_, j) => `${topic}${i}x${j}`).join(' ')}</p>`).join('');
// Many sites put a member login form in the header of every page, real content included.
const LOGIN_WIDGET = `<form class="login" method="post" action="/wp-login.php"><input type="text" name="log"><input type="password" name="pwd"></form>`;
const html = (title: string, body: string) => Buffer.from(`<html><head><title>${title}</title></head><body>${body}</body></html>`);
const page = (body: Buffer, contentType = 'text/html; charset=utf-8', status = 200): FetchedPage => ({ finalUrl: '', status, contentType, body, redirects: [] });

const SAVED = makePdf([['Copia salvata della pagina, testo del regolamento europeo.']]);
const LOGIN_COPY = makePdf([['Materiali del corso salvati dal portale.']]);
const GUIDE = makePdf([['Guida allo studio, capitolo unico.']]);
const FIRST = makePdf([['Dispensa caricata dal docente prima della lezione.']]);

const RESPONSES: Record<string, () => FetchedPage> = {
  'https://law.example.eu/doc?id=1': () => page(html('', '<script>challenge()</script>'), 'text/html', 202),
  'https://cultura.example.eu/it/settori-creativi': () => page(html('Settori culturali e creativi', prose('cultura'))),
  'https://reports.example.org/ricerca/rapporto/': () => page(html('Rapporto 2024', `${LOGIN_WIDGET}<h1>Rapporto 2024</h1><p>Il rapporto annuale in breve.</p><a class="btn" href="/uploads/Rapporto-2024.pdf"><span>Scarica la ricerca</span></a>`)),
  'https://reports.example.org/uploads/Rapporto-2024.pdf': () => page(REPORT, 'application/pdf'),
  'https://it.example.org/wiki/Classe': () => page(html('Classe creativa', LOGIN_WIDGET + prose('classe'))),
  'https://archive.org/wayback/available?url=https%3A%2F%2Fstats.example.eu%2Fgone': () => page(Buffer.from(JSON.stringify({ archived_snapshots: { closest: { available: true, status: '200', timestamp: '20230311120000', url: 'http://web.archive.org/web/20230311120000/https://stats.example.eu/gone' } } })), 'application/json'),
  'https://web.archive.org/web/20230311120000id_/https://stats.example.eu/gone': () => page(html('ESSnet Cultura', prose('archivio'))),
  'https://shared.example.org/pagina': () => page(html('Pagina condivisa', prose('condivisa'))),
  'https://docs.example.org/guida.pdf': () => page(GUIDE, 'application/pdf'),
  'https://docs.example.org/prima.pdf': () => page(FIRST, 'application/pdf'),
  'https://late.example.org/articolo': () => page(html('Articolo', prose('tardi'))),
  'https://latecover.example.org/rapporto/': () => page(html('Rapporto', '<h1>Rapporto</h1><p>In breve.</p><a href="/doc.pdf">Scarica il rapporto</a>')),
  'https://latecover.example.org/doc.pdf': () => page(REPORT, 'application/pdf'),
  'https://public.example.org/a': () => page(html('Pagina pubblica', prose('pubblica'))),
  'https://merge.example.org/x': () => page(html('Approfondimento', prose('unito'))),
  // A short address that redirects to a video.
  'https://short.example.org/v': () => ({ ...page(html('Video - YouTube', prose('menu'))), finalUrl: 'https://www.youtube.com/watch?v=abc' }),
};
const ERRORS: Record<string, number> = {
  'https://stats.example.eu/gone': 404, 'https://portal.example.edu/login': 401, 'https://slow.example.org/articolo': 429, 'https://blocked.example.org/p': 403,
};
/** Addresses whose answer waits until the test opens the gate. */
const gates = new Map<string, Promise<void>>();

/** The vision model's answer for a slide image. */
const visionAnswer = (text: string) => ({ text, data: undefined, route: { provider: 'fake', model: 'vision' }, fallback: false, usage: { inputTokens: 1, outputTokens: 1 } });
/** The vision model reads the garbled address correctly from the slide image. */
const VISION = {
  renderPageImage: async () => Buffer.from('png'),
  runRole: (async () => visionAnswer('Settori culturali\n(https://cultura.example.eu/it/settori-creativi)')) as never,
};

let t: TestApp;
let fakes: ReturnType<typeof installFakes>;
const fetched: string[] = [];
const restoreFetch = linkDeps.fetch;
let projectId: string;
let deckId: string;

before(async () => {
  t = await startApp();
  // The real store, so files are written and read; startRun stays fake, so no model runs.
  fakes = installFakes({ storeResource });
  linkDeps.fetch = async (url) => {
    fetched.push(url);
    await gates.get(url);
    if (ERRORS[url]) throw new HttpStatusError(ERRORS[url]);
    const r = RESPONSES[url];
    if (!r) throw new Error(`unexpected fetch of ${url}`);
    const answer = r();
    return { ...answer, finalUrl: answer.finalUrl || url };
  };
  setEvidenceDeps(VISION);
  projectId = (await projectWithOutline(t, 'links')).projectId;
  const up = multipart({ role: 'theory' }, [{ name: 'file', filename: 'Lezione 2.pdf', type: 'application/pdf', data: DECK }]);
  deckId = (await t.req('POST', `/api/projects/${projectId}/resources`, up.payload, up.headers)).body[0].id;
  await extractResource(t.ctx, deckId, new AbortController().signal);
});
after(async () => {
  linkDeps.fetch = restoreFetch;
  setEvidenceDeps();
  fakes.restore();
  await t.close();
});

const links = async (): Promise<ResourceLink[]> => (await t.req('GET', `/api/projects/${projectId}/links`)).body;
const byAddress = async (part: string) => (await links()).find((l) => (l.address ?? l.printed).includes(part))!;

describe('links found in a deck', () => {
  it('finds clickable links and printed addresses per slide, on this computer, with the default ticks', async () => {
    const all = await links();
    assert.deepEqual(all.map((l) => [l.pageLabel, l.origin, l.address, l.ticked, l.state]), [
      ['1', 'annotation', 'https://law.example.eu/doc?id=1', false, 'found'],
      ['2', 'annotation', 'https://stats.example.eu/gone', false, 'found'],
      ['3', 'text', null, true, 'unreadable'],
      ['4', 'text', 'https://reports.example.org/ricerca/rapporto/', true, 'found'],
      ['5', 'text', 'https://it.example.org/wiki/Classe', true, 'found'],
      ['5', 'text', 'https://portal.example.edu/login', false, 'found'],
      ['6', 'text', 'https://slow.example.org/articolo', true, 'found'],
    ]);
    assert.equal(all[0].anchor, 'Definiti nella base giuridica del programma');
    assert.match(all[0].guess, /citation/);
    assert.equal(all[2].printed, 'h#ps://cultura.example.eu/it/settori-crea5vi');
    assert.equal(all[5].needsLogin, true);
    assert.deepEqual(fetched, [], 'nothing is opened before the author confirms');
  });

  it('does not duplicate links when the same deck is added or read again', async () => {
    const up = multipart({ role: 'theory' }, [{ name: 'file', filename: 'copia.pdf', type: 'application/pdf', data: DECK }]);
    const again = await t.req('POST', `/api/projects/${projectId}/resources`, up.payload, up.headers);
    assert.equal(again.body[0].duplicate, true);
    await extractResource(t.ctx, deckId, new AbortController().signal);
    assert.equal((await links()).length, 7);
    const rescan = await t.req('POST', `/api/resources/${deckId}/links/scan`);
    assert.equal(rescan.status, 200);
    assert.equal(rescan.body.length, 7);
  });

  it('finds the links of a deck read before links were found when the list is asked for', async () => {
    t.ctx.db.run('DELETE FROM resource_links');
    t.ctx.db.run(`UPDATE resources SET meta = json_remove(meta, '$.linksScannedAt') WHERE id = ?`, deckId);
    assert.equal((await links()).length, 7);
  });

  it('reads the ticked links: repairs the garbled address from the slide image, offers the document of a cover page, records each failure', async () => {
    const started = await t.req('POST', `/api/projects/${projectId}/links/read`, {});
    assert.deepEqual(started.body.map((l: ResourceLink) => [l.pageLabel, l.state]), [['3', 'reading'], ['4', 'reading'], ['5', 'reading'], ['6', 'reading']]);
    await linksIdle(projectId);
    const all = await links();

    const repaired = all.find((l) => l.pageLabel === '3')!;
    assert.deepEqual([repaired.state, repaired.address, repaired.repaired, repaired.readFrom, repaired.public], ['read', 'https://cultura.example.eu/it/settori-creativi', true, 'page', true]);
    assert.equal(repaired.publicUrl, 'https://cultura.example.eu/it/settori-creativi');
    const transcript = t.ctx.db.get<{ transcript: string }>('SELECT transcript FROM pages WHERE resource_id = ? AND idx = 2', deckId)!.transcript;
    assert.match(transcript, /settori-creativi/, 'the vision reading is stored as the slide transcript');

    const child = (await t.req('GET', `/api/projects/${projectId}/resources`)).body.find((r: { id: string }) => r.id === repaired.childId);
    assert.deepEqual([child.kind, child.role, child.status, child.url], ['url', 'theory', 'ready', 'https://cultura.example.eu/it/settori-creativi']);
    assert.deepEqual(child.linkedFrom, { linkId: repaired.id, resourceId: deckId, page: 2 });

    const cover = all.find((l) => l.pageLabel === '4')!;
    assert.equal(cover.state, 'offered');
    assert.equal(cover.childId, null, 'nothing is a source before the choice');
    assert.equal(cover.offer!.url, 'https://reports.example.org/uploads/Rapporto-2024.pdf');
    assert.equal(cover.offer!.pageCount, 40);
    assert.deepEqual(cover.offer!.parts.map((p) => [p.number, p.printedPage, p.from, p.to, p.found]), [['1.2', 22, 12, 17, 'heading'], ['1.4', 35, 25, 29, 'heading']]);
    assert.equal(cover.offer!.namedPages, 11);

    const slow = all.find((l) => l.pageLabel === '6')!;
    assert.deepEqual([slow.state, slow.httpStatus], ['failed', 429]);
    assert.match(slow.reason!, /slow down/);
    assert.ok(!fetched.includes('https://law.example.eu/doc?id=1'), 'links that are not ticked are not opened');
  });

  it('opens the ticked links of the files it is given, and never ticks one', async () => {
    const other = newId();
    const rows = [['ticked', deckId, 1], ['unticked', deckId, 0], ['elsewhere', other, 1]] as const;
    t.ctx.db.insert('resources', { id: other, project_id: projectId, kind: 'md', role: 'theory', filename: 'other.md', sha256: other, size: 1, path: 'x', status: 'ready', created_at: now(), meta: { linksScannedAt: now() } });
    for (const [key, resourceId, ticked] of rows) t.ctx.db.insert('resource_links', { id: `by-file-${key}`, project_id: projectId, resource_id: resourceId, page: 0, key, origin: 'annotation', address: 'mailto:a@example.org', printed: key, ticked, state: 'found', created_at: now(), updated_at: now() });
    try {
      const mine = () => t.ctx.db.all<{ id: string; ticked: number; state: string }>(`SELECT id, ticked, state FROM resource_links WHERE id LIKE 'by-file-%' ORDER BY id`).map((l) => [l.id.slice(8), l.ticked, l.state]);
      const res = await t.req('POST', `/api/projects/${projectId}/links/read`, { resourceIds: [deckId] });
      assert.deepEqual(res.body.filter((l: ResourceLink) => l.id.startsWith('by-file-')).map((l: ResourceLink) => l.id), ['by-file-ticked']);
      await linksIdle(projectId);
      assert.deepEqual(mine(), [['elsewhere', 1, 'found'], ['ticked', 1, 'failed'], ['unticked', 0, 'found']]);
    } finally {
      t.ctx.db.run(`DELETE FROM resource_links WHERE id LIKE 'by-file-%'`);
      t.ctx.db.run('DELETE FROM resources WHERE id = ?', other);
    }
  });

  it('reads a link the author picks: a site that blocks readers, a dead page with an archived copy, a login page', async () => {
    const pick = await Promise.all(['law.example.eu', 'stats.example.eu', 'portal.example.edu'].map(byAddress));
    const started = await t.req('POST', `/api/projects/${projectId}/links/read`, { linkIds: pick.map((l) => l.id) });
    assert.ok(started.body.every((l: ResourceLink) => l.ticked && l.state === 'reading'));
    await linksIdle(projectId);

    const blocked = await byAddress('law.example.eu');
    assert.deepEqual([blocked.state, blocked.httpStatus, blocked.needsLogin], ['blocked', 202, false]);
    assert.match(blocked.reason!, /status 202.*save it as PDF/);

    const dead = await byAddress('stats.example.eu');
    assert.deepEqual([dead.state, dead.httpStatus], ['dead', 404]);
    assert.deepEqual(dead.archive, { url: 'https://web.archive.org/web/20230311120000/https://stats.example.eu/gone', capturedAt: '2023-03-11T12:00:00Z' });
    assert.match(dead.reason!, /11 March 2023/);
    assert.ok(!fetched.some((u) => u.startsWith('https://web.archive.org')), 'the archived copy waits for the author');

    const login = await byAddress('portal.example.edu');
    assert.deepEqual([login.state, login.needsLogin], ['blocked', true]);
  });

  it('does not read a video the author picks: its page has a player and the site\'s menus, not what the video says', async () => {
    const id = newId();
    t.ctx.db.insert('resource_links', { id, project_id: projectId, resource_id: deckId, page: 0, key: 'video', origin: 'annotation', address: 'https://www.youtube.com/watch?v=abc', ticked: 0, state: 'found', created_at: now(), updated_at: now() });
    const before = fetched.length;
    await t.req('POST', `/api/projects/${projectId}/links/read`, { linkIds: [id] });
    await linksIdle(projectId);
    const video = (await links()).find((l) => l.id === id)!;
    assert.deepEqual([video.state, video.childId], ['failed', null]);
    assert.match(video.reason!, /a video, and the builder reads only text/);
    assert.equal(fetched.length, before, 'nothing was fetched');
    t.ctx.db.run('DELETE FROM resource_links WHERE id = ?', id);

    const short = newId();
    t.ctx.db.insert('resource_links', { id: short, project_id: projectId, resource_id: deckId, page: 0, key: 'short', origin: 'annotation', address: 'https://short.example.org/v', ticked: 0, state: 'found', created_at: now(), updated_at: now() });
    await t.req('POST', `/api/projects/${projectId}/links/read`, { linkIds: [short] });
    await linksIdle(projectId);
    const redirected = (await links()).find((l) => l.id === short)!;
    assert.deepEqual([redirected.state, redirected.childId], ['failed', null], 'a redirect to a video is not read either');
    assert.match(redirected.reason!, /a video/);
    t.ctx.db.run('DELETE FROM resource_links WHERE id = ?', short);
  });

  it('reads an archived copy only once the author accepts it, and the references show the archive address', async () => {
    const dead = await byAddress('stats.example.eu');
    assert.equal((await t.req('POST', `/api/links/${dead.id}/archive`)).body.state, 'reading');
    await linksIdle(projectId);
    const read = await byAddress('stats.example.eu');
    assert.deepEqual([read.state, read.readFrom, read.public], ['read', 'archive', true]);
    assert.equal(read.publicUrl, 'https://web.archive.org/web/20230311120000/https://stats.example.eu/gone');
    const twice = await t.req('POST', `/api/links/${read.id}/archive`);
    assert.equal(twice.status, 409);
  });

  it('ties the author\'s saved file to a link: public when the address asked for no login', async () => {
    for (const [part, bytes, isPublic] of [['law.example.eu', SAVED, true], ['portal.example.edu', LOGIN_COPY, false]] as const) {
      const link = await byAddress(part);
      const up = multipart({}, [{ name: 'file', filename: 'salvata.pdf', type: 'application/pdf', data: bytes }]);
      assert.equal((await t.req('POST', `/api/links/${link.id}/file`, up.payload, up.headers)).body.state, 'reading');
      await linksIdle(projectId);
      const read = await byAddress(part);
      assert.deepEqual([read.state, read.readFrom, read.public, !!read.childId], ['read', 'upload', isPublic, true], part);
      assert.equal(read.publicUrl, isPublic ? read.address : null);
    }
    const wrong = multipart({}, [{ name: 'file', filename: 'foto.png', type: 'image/png', data: Buffer.from([1, 2, 3]) }]);
    assert.equal((await t.req('POST', `/api/links/${(await byAddress('slow.example.org')).id}/file`, wrong.payload, wrong.headers)).status, 400);
  });

  it('applies the document choice: only the named parts with their printed page numbers, then the whole document instead', async () => {
    const cover = await byAddress('reports.example.org');
    await t.req('POST', `/api/links/${cover.id}/document`, { choice: 'named' });
    await linksIdle(projectId);
    const named = await byAddress('reports.example.org');
    assert.deepEqual([named.state, named.readFrom, named.offer!.choice, named.publicUrl], ['read', 'document', 'named', 'https://reports.example.org/uploads/Rapporto-2024.pdf']);
    const pages = (await t.req('GET', `/api/resources/${named.childId}/pages`)).body;
    assert.deepEqual(pages.map((p: { label: string }) => p.label), ['22', '23', '24', '25', '26', '27', '35', '36', '37', '38', '39']);
    const first = (await t.req('GET', `/api/resources/${named.childId}/pages/0`)).body;
    assert.match(first.text, /Testo della pagina stampata 22/);

    await t.req('POST', `/api/links/${cover.id}/document`, { choice: 'whole' });
    await linksIdle(projectId);
    const whole = await byAddress('reports.example.org');
    assert.equal((await t.req('GET', `/api/resources/${whole.childId}/pages`)).body.length, 40);
    assert.equal((await t.req('GET', `/api/resources/${named.childId}/pages`)).status, 404, 'the source of the earlier choice is gone');

    await t.req('POST', `/api/links/${cover.id}/document`, { choice: 'none' });
    await linksIdle(projectId);
    const coverOnly = await byAddress('reports.example.org');
    assert.deepEqual([coverOnly.readFrom, coverOnly.offer!.choice, coverOnly.publicUrl], ['cover', 'none', 'https://reports.example.org/ricerca/rapporto/']);
  });

  it('shows a public linked page\'s address in the section references, and stops when the author makes it private', async () => {
    const wiki = await byAddress('it.example.org');
    assert.equal(wiki.state, 'read');
    t.ctx.db.insert('evidence_packets', {
      id: newId(), project_id: projectId, node_id: 's1', provider: 'local', query: 'q', answer: '', created_at: now(),
      notes: [{ id: 'n1', quote: 'classe0x1', resourceId: wiki.childId, page: 0, verified: true, claim: 'c' }, { id: 'n2', quote: 'x', resourceId: deckId, page: 0, verified: true, claim: 'c' }],
    });
    const notes = async () => (await t.req('GET', `/api/projects/${projectId}/sections/s1`)).body.evidence.notes;
    const shown = await notes();
    assert.deepEqual([shown[0].url, shown[0].title, shown[0].page], ['https://it.example.org/wiki/Classe', 'Classe creativa', 0]);
    assert.equal(shown[1].url, undefined, 'a quote from the deck itself has no address');

    const priv = await t.req('PATCH', `/api/links/${wiki.id}`, { public: false });
    assert.deepEqual([priv.body.public, priv.body.publicUrl], [false, null]);
    assert.equal((await notes())[0].url, undefined);
  });

  it('un-ticking a read link removes its source and sets it back to found', async () => {
    const wiki = await byAddress('it.example.org');
    const res = await t.req('PATCH', `/api/links/${wiki.id}`, { ticked: false });
    assert.deepEqual([res.body.state, res.body.ticked, res.body.childId], ['found', false, null]);
    assert.equal((await t.req('GET', `/api/resources/${wiki.childId}/pages`)).status, 404);
  });

  it('turns a reading the builder did not finish before a restart into a failure to retry, only when the service starts', async () => {
    const slow = await byAddress('slow.example.org');
    t.ctx.db.run(`UPDATE resource_links SET state = 'reading' WHERE id = ?`, slow.id);
    // A diagnostic command opens the same data while the service runs: the reading goes on.
    const restarted = createContext(t.ctx.config);
    try {
      const row = () => restarted.db.get<{ state: string; reason: string }>('SELECT state, reason FROM resource_links WHERE id = ?', slow.id)!;
      assert.equal(row().state, 'reading');
      failInterruptedReadings(restarted);
      assert.equal(row().state, 'failed');
      assert.match(row().reason, /stopped while reading/);
    } finally {
      restarted.db.close();
    }
  });

  it('removing the deck removes its links, the sources read from them and the files they kept', async () => {
    const before = await links();
    const children = before.map((l) => l.childId).filter(Boolean);
    assert.ok(children.length >= 4);
    const dir = linkFilesDir(t.ctx, projectId);
    assert.ok(existsSync(join(dir, (await byAddress('reports.example.org')).id)));
    assert.equal((await t.req('DELETE', `/api/resources/${deckId}`)).status, 200);
    assert.deepEqual(await links(), []);
    const left = (await t.req('GET', `/api/projects/${projectId}/resources`)).body;
    assert.deepEqual(left, [], 'every source read from a link went with the deck');
    assert.ok(!existsSync(join(dir, before[3].id)));
  });
});

describe('links that share a source, late results and the owner\'s choices', () => {
  let pid: string;
  const decks: Record<string, string> = {};

  async function addDeck(filename: string, data: Buffer): Promise<string> {
    const up = multipart({ role: 'theory' }, [{ name: 'file', filename, type: 'application/pdf', data }]);
    const id = (await t.req('POST', `/api/projects/${pid}/resources`, up.payload, up.headers)).body[0].id;
    await extractResource(t.ctx, id, new AbortController().signal);
    return id;
  }
  const linksOf = async (deck: string): Promise<ResourceLink[]> => (await t.req('GET', `/api/projects/${pid}/links`)).body.filter((l: ResourceLink) => l.resourceId === deck);
  const link = async (id: string): Promise<ResourceLink> => (await t.req('GET', `/api/projects/${pid}/links`)).body.find((l: ResourceLink) => l.id === id);
  const sources = async (): Promise<{ id: string; status: string; filename: string; url: string | null; linkedFrom: unknown; fromLink: boolean }[]> => (await t.req('GET', `/api/projects/${pid}/resources`)).body;
  const hasSource = async (id: string) => (await sources()).some((r) => r.id === id);
  const read = async (ids: string[]) => { await t.req('POST', `/api/projects/${pid}/links/read`, { linkIds: ids }); await linksIdle(pid); };
  const untick = (id: string) => t.req('PATCH', `/api/links/${id}`, { ticked: false });
  const attach = async (id: string, filename: string, data: Buffer) => {
    const up = multipart({}, [{ name: 'file', filename, type: 'application/pdf', data }]);
    await t.req('POST', `/api/links/${id}/file`, up.payload, up.headers);
    await linksIdle(pid);
  };
  /** Holds the answer for an address until the returned function is called, and waits until the reader asked for it. */
  const hold = (url: string) => {
    let open!: () => void;
    gates.set(url, new Promise<void>((r) => { open = r; }));
    return {
      asked: async () => { while (!fetched.includes(url)) await new Promise((r) => setTimeout(r, 5)); },
      open: () => { gates.delete(url); open(); },
    };
  };

  before(async () => {
    pid = (await projectWithOutline(t, 'links-2')).projectId;
    decks.a = await addDeck('A.pdf', makeDeck([{ lines: ['Lezione A', 'https://shared.example.org/pagina'] }]));
    decks.b = await addDeck('B.pdf', makeDeck([{ lines: ['Lezione B', 'https://shared.example.org/pagina'] }]));
  });

  it('a source two links read goes only when neither of them uses it any more, in either order of unticking', async () => {
    const [la] = await linksOf(decks.a);
    const [lb] = await linksOf(decks.b);
    for (const [first, second] of [[la, lb], [lb, la]]) {
      await read([la.id]);
      await read([lb.id]);
      const child = (await link(la.id)).childId!;
      assert.equal((await link(lb.id)).childId, child, 'the second link uses the source the first one created');
      await untick(first.id);
      assert.ok(await hasSource(child), 'the other link still uses it');
      await untick(second.id);
      assert.equal(await hasSource(child), false, `gone after unticking ${second === la ? 'A' : 'B'} last`);
    }
  });

  it('a source the links of two decks read goes with the second deck removed', async () => {
    const [la] = await linksOf(decks.a);
    const [lb] = await linksOf(decks.b);
    await read([la.id]);
    await read([lb.id]);
    const child = (await link(la.id)).childId!;
    await t.req('DELETE', `/api/resources/${decks.a}`);
    assert.ok(await hasSource(child), 'deck B still uses it');
    await t.req('DELETE', `/api/resources/${decks.b}`);
    assert.equal(await hasSource(child), false);
  });

  it('a source the owner also uploads himself stays when the link that read it is unticked', async () => {
    const deck = await addDeck('Guida.pdf', makeDeck([{ lines: ['Guida', 'https://docs.example.org/guida.pdf'] }]));
    const [l] = await linksOf(deck);
    await read([l.id]);
    const child = (await link(l.id)).childId!;
    assert.equal((await sources()).find((r) => r.id === child)?.fromLink, true);
    const up = multipart({ role: 'theory' }, [{ name: 'file', filename: 'guida.pdf', type: 'application/pdf', data: GUIDE }]);
    const again = (await t.req('POST', `/api/projects/${pid}/resources`, up.payload, up.headers)).body[0];
    assert.deepEqual([again.id, again.duplicate], [child, true]);
    assert.equal((await sources()).find((r) => r.id === child)?.fromLink, false, 'the owner\'s own source from then on');
    await untick(l.id);
    const kept = (await sources()).find((r) => r.id === child);
    assert.ok(kept, 'the owner\'s own upload stays');
    assert.equal(kept.linkedFrom, null);
  });

  it('a file the owner added before a link read the same content stays his: tied to the link, and not created by it', async () => {
    const up = multipart({ role: 'theory' }, [{ name: 'file', filename: 'dispensa.pdf', type: 'application/pdf', data: FIRST }]);
    const own = (await t.req('POST', `/api/projects/${pid}/resources`, up.payload, up.headers)).body[0].id;
    const deck = await addDeck('Prima.pdf', makeDeck([{ lines: ['Dispensa', 'https://docs.example.org/prima.pdf'] }]));
    const [l] = await linksOf(deck);
    await read([l.id]);
    assert.equal((await link(l.id)).childId, own, 'the link reads the file the owner added');
    const r = (await sources()).find((x) => x.id === own)!;
    assert.deepEqual([!!r.linkedFrom, r.fromLink], [true, false]);
  });

  it('drops what a reading brings back after the owner removed the deck, and leaves no files of the link', async () => {
    for (const url of ['https://late.example.org/articolo', 'https://latecover.example.org/rapporto/']) {
      const deck = await addDeck(`${url.length}.pdf`, makeDeck([{ lines: ['Lettura tardiva', url] }]));
      const [l] = await linksOf(deck);
      const before = (await sources()).filter((r) => r.id !== deck).map((r) => r.id);
      const gate = hold(url);
      await t.req('POST', `/api/projects/${pid}/links/read`, { linkIds: [l.id] });
      await gate.asked();
      await t.req('DELETE', `/api/resources/${deck}`);
      gate.open();
      await linksIdle(pid);
      assert.deepEqual((await sources()).map((r) => r.id), before, url);
      assert.ok(!existsSync(join(linkFilesDir(t.ctx, pid), l.id)), url);
    }
  });

  it('keeps the source a link has when the file meant to replace it cannot be read', async () => {
    const deck = await addDeck('Bloccata.pdf', makeDeck([{ lines: ['Pagina bloccata', 'https://blocked.example.org/p'] }]));
    const [l] = await linksOf(deck);
    await attach(l.id, 'salvata.pdf', makePdf([['Copia salvata della pagina bloccata.']]));
    const good = await link(l.id);
    assert.deepEqual([good.state, good.readFrom], ['read', 'upload']);
    await attach(l.id, 'rotta.pdf', Buffer.from('%PDF-1.4\nthis is not really a pdf'));
    const after = await link(l.id);
    assert.deepEqual([after.state, after.childId, after.readFrom], ['read', good.childId, 'upload']);
    assert.match(after.reason!, /earlier one stays/);
    const all = await sources();
    assert.equal(all.find((r) => r.id === good.childId)?.status, 'ready');
    assert.ok(!all.some((r) => r.filename === 'rotta.pdf'), 'the file that could not be read is gone');
  });

  it('keeps the owner\'s choice to hide an address through a reading in progress and a new file', async () => {
    const deck = await addDeck('Pubblica.pdf', makeDeck([{ lines: ['Pagina pubblica', 'https://public.example.org/a'] }]));
    const [l] = await linksOf(deck);
    const gate = hold('https://public.example.org/a');
    await t.req('POST', `/api/projects/${pid}/links/read`, { linkIds: [l.id] });
    await gate.asked();
    assert.equal((await t.req('PATCH', `/api/links/${l.id}`, { public: false })).body.public, false);
    gate.open();
    await linksIdle(pid);
    const done = await link(l.id);
    assert.deepEqual([done.state, done.public, done.publicUrl], ['read', false, null]);
    await attach(l.id, 'pubblica.pdf', makePdf([['Copia salvata della pagina pubblica.']]));
    const replaced = await link(l.id);
    assert.deepEqual([replaced.readFrom, replaced.public], ['upload', false]);
  });

  it('after an address is repaired, a link the owner has not touched gets the tick of the new address; his own tick stays', async () => {
    const deck = await addDeck('Video.pdf', makeDeck([
      { lines: ['Video', 'h#ps://www.youtube.com/watch?v=abc123'] },
      { lines: ['Altro video', 'h#ps://www.youtube.com/watch?v=def456'] },
    ]));
    const [first, second] = await linksOf(deck);
    assert.deepEqual([first.state, first.ticked, second.ticked], ['unreadable', true, true]);
    await t.req('PATCH', `/api/links/${second.id}`, { ticked: true });
    repairLinksOnPage(t.ctx, deck, 0, 'Video\nhttps://www.youtube.com/watch?v=abc123');
    repairLinksOnPage(t.ctx, deck, 1, 'Altro video\nhttps://www.youtube.com/watch?v=def456');
    const [a, b] = await linksOf(deck);
    assert.deepEqual([a.address, a.state, a.ticked], ['https://www.youtube.com/watch?v=abc123', 'found', false]);
    assert.match(a.guess, /video site/);
    assert.deepEqual([b.address, b.ticked], ['https://www.youtube.com/watch?v=def456', true]);
  });

  it('a link that failed because its address could not be read becomes a normal link when a later reading repairs it', async () => {
    const deck = await addDeck('Fallito.pdf', makeDeck([{ lines: ['Video', 'h#ps://www.youtube.com/watch?v=xyz789'] }]));
    const [l] = await linksOf(deck);
    t.ctx.db.run(`UPDATE resource_links SET state = 'failed', reason = 'The address is garbled.' WHERE id = ?`, l.id);
    repairLinksOnPage(t.ctx, deck, 0, 'Video\nhttps://www.youtube.com/watch?v=xyz789');
    const [after] = await linksOf(deck);
    assert.deepEqual([after.address, after.state, after.reason], ['https://www.youtube.com/watch?v=xyz789', 'found', null]);
  });

  it('asks to replace a file whose reading failed, instead of waiting for it, before finding its links', async () => {
    const deck = await addDeck('Rotto.pdf', makeDeck([{ lines: ['Pagina', 'https://broken.example.org/a'] }]));
    t.ctx.db.run(`UPDATE resources SET status = 'failed' WHERE id = ?`, deck);
    const res = await t.req('POST', `/api/resources/${deck}/links/scan`);
    assert.equal(res.status, 409);
    assert.match(res.body.error.message, /could not be read/);
    assert.match(res.body.error.action, /add the file again/);
  });

  it('a garbled address that turns out to be another link of the slide is read through that link', async () => {
    const deck = await addDeck('Unito.pdf', makeDeck([{ lines: ['Read more', 'h#ps://merge.example.org/x'], links: [{ line: 0, uri: 'https://merge.example.org/x' }] }]));
    const all = await linksOf(deck);
    const printed = all.find((l) => l.state === 'unreadable')!;
    const annotation = all.find((l) => l.origin === 'annotation')!;
    assert.equal(annotation.ticked, false);
    t.ctx.db.run('UPDATE pages SET transcript = ? WHERE resource_id = ? AND idx = 0', 'Read more\nhttps://merge.example.org/x', deck);
    await read([printed.id]);
    const after = await linksOf(deck);
    assert.deepEqual(after.map((l) => [l.id, l.state, l.ticked, !!l.childId]), [[annotation.id, 'read', true, true]]);
  });

  it('keeps the owner\'s choice on a garbled link when it merges into another link of the slide', async () => {
    const deck = await addDeck('Privato.pdf', makeDeck([{ lines: ['Read more', 'h#ps://merge.example.org/x'], links: [{ line: 0, uri: 'https://merge.example.org/x' }] }]));
    const printed = (await linksOf(deck)).find((l) => l.state === 'unreadable')!;
    const patched = await t.req('PATCH', `/api/links/${printed.id}`, { public: false });
    assert.equal(patched.status, 200);
    t.ctx.db.run('UPDATE pages SET transcript = ? WHERE resource_id = ? AND idx = 0', 'Read more\nhttps://merge.example.org/x', deck);
    await read([printed.id]);
    const [after] = await linksOf(deck);
    assert.deepEqual([after.state, after.public, after.publicUrl], ['read', false, null]);
  });
});

describe('the slide image of a garbled address', () => {
  let pid: string;
  let deck: string;
  const garbled = async () => (await t.req('GET', `/api/projects/${pid}/links`)).body.find((l: ResourceLink) => l.page === 2) as ResourceLink;

  before(async () => {
    pid = (await projectWithOutline(t, 'links-3')).projectId;
    const up = multipart({ role: 'theory' }, [{ name: 'file', filename: 'Lezione 3.pdf', type: 'application/pdf', data: DECK }]);
    deck = (await t.req('POST', `/api/projects/${pid}/resources`, up.payload, up.headers)).body[0].id;
    await extractResource(t.ctx, deck, new AbortController().signal);
  });
  after(() => setEvidenceDeps(VISION));

  it('is sent to the vision model once when the author reads the slide and its garbled link together', async () => {
    let calls = 0;
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    setEvidenceDeps({ ...VISION, runRole: (async () => { calls++; await gate; return visionAnswer('Settori culturali\n(https://cultura.example.eu/it/settori-creativi)'); }) as never });
    const link = await garbled();
    assert.equal(link.state, 'unreadable');
    await t.req('POST', `/api/resources/${deck}/pages/read`, { pages: [2] });
    while (!calls) await new Promise((r) => setTimeout(r, 5));
    await t.req('POST', `/api/projects/${pid}/links/read`, { linkIds: [link.id] });
    // Time for the link reading to reach the slide image while the page reading still waits for the model.
    await new Promise((r) => setTimeout(r, 100));
    open();
    await readingIdle(pid);
    await linksIdle(pid);
    assert.equal(calls, 1);
    const done = await garbled();
    assert.deepEqual([done.state, done.address], ['read', 'https://cultura.example.eu/it/settori-creativi']);
  });

  it('that does not show the address either leaves the link failed, with the reason, and a new reading does not call the model again', async () => {
    let calls = 0;
    setEvidenceDeps({ ...VISION, runRole: (async () => { calls++; return visionAnswer('Settori culturali\n[illeggibile]'); }) as never });
    t.ctx.db.run('UPDATE pages SET transcript = NULL WHERE resource_id = ? AND idx = 2', deck);
    t.ctx.db.run(`UPDATE resource_links SET state = 'unreadable', address = NULL, child_id = NULL WHERE resource_id = ? AND page = 2`, deck);
    const link = await garbled();
    await t.req('POST', `/api/projects/${pid}/links/read`, { linkIds: [link.id] });
    await linksIdle(pid);
    const failed = await garbled();
    assert.deepEqual([failed.state, failed.address, calls], ['failed', null, 1]);
    assert.match(failed.reason!, /does not show it clearly either/);
    await t.req('POST', `/api/projects/${pid}/links/read`, { linkIds: [link.id] });
    await linksIdle(pid);
    assert.deepEqual([(await garbled()).state, calls], ['failed', 1]);
  });
});
