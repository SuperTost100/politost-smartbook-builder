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
import { failInterruptedReadings, linkFilesDir } from '../repo/links.ts';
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

const RESPONSES: Record<string, () => FetchedPage> = {
  'https://law.example.eu/doc?id=1': () => page(html('', '<script>challenge()</script>'), 'text/html', 202),
  'https://cultura.example.eu/it/settori-creativi': () => page(html('Settori culturali e creativi', prose('cultura'))),
  'https://reports.example.org/ricerca/rapporto/': () => page(html('Rapporto 2024', `${LOGIN_WIDGET}<h1>Rapporto 2024</h1><p>Il rapporto annuale in breve.</p><a class="btn" href="/uploads/Rapporto-2024.pdf"><span>Scarica la ricerca</span></a>`)),
  'https://reports.example.org/uploads/Rapporto-2024.pdf': () => page(REPORT, 'application/pdf'),
  'https://it.example.org/wiki/Classe': () => page(html('Classe creativa', LOGIN_WIDGET + prose('classe'))),
  'https://archive.org/wayback/available?url=https%3A%2F%2Fstats.example.eu%2Fgone': () => page(Buffer.from(JSON.stringify({ archived_snapshots: { closest: { available: true, status: '200', timestamp: '20230311120000', url: 'http://web.archive.org/web/20230311120000/https://stats.example.eu/gone' } } })), 'application/json'),
  'https://web.archive.org/web/20230311120000id_/https://stats.example.eu/gone': () => page(html('ESSnet Cultura', prose('archivio'))),
};
const ERRORS: Record<string, number> = { 'https://stats.example.eu/gone': 404, 'https://portal.example.edu/login': 401, 'https://slow.example.org/articolo': 429 };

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
    if (ERRORS[url]) throw new HttpStatusError(ERRORS[url]);
    const r = RESPONSES[url];
    if (!r) throw new Error(`unexpected fetch of ${url}`);
    return { ...r(), finalUrl: url };
  };
  // The vision model reads the garbled address correctly from the slide image.
  setEvidenceDeps({
    renderPageImage: async () => Buffer.from('png'),
    runRole: (async () => ({ text: 'Settori culturali\n(https://cultura.example.eu/it/settori-creativi)', data: undefined, route: { provider: 'fake', model: 'vision' }, fallback: false, usage: { inputTokens: 1, outputTokens: 1 } })) as never,
  });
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
