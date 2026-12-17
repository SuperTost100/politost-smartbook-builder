import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { paths, resolveDataPath, toDataPath, type Config } from '../config.ts';
import { createContext, relativizeStoredPaths } from '../context.ts';
import { now } from '../db/db.ts';
import { extractResource, renderPageImage, storeResource } from '../extract/index.ts';
import { makePdf } from '../extract/testkit.ts';
import { assetFile, deleteAsset, getExport, insertExport, storeAsset } from '../repo/index.ts';

const config = (dataDir: string): Config => ({ dataDir, host: '127.0.0.1', port: 0, lan: false, dev: false, webDist: '', version: 'test' });
const SCRIPT = join(import.meta.dirname, 'backup.ts');
const run = (...args: string[]) => execFileSync(process.execPath, ['--import', 'tsx', SCRIPT, ...args], { cwd: join(import.meta.dirname, '..', '..'), stdio: 'pipe' });

test('a backup restored into another data directory serves its assets, pages and exports from there', async () => {
  const root = mkdtempSync(join(tmpdir(), 'sb-restore-'));
  const a = join(root, 'a');
  const b = join(root, 'b');
  mkdirSync(a);
  const ctxA = createContext(config(a));
  ctxA.db.run(`INSERT INTO projects (id, slug, title, subject, language, created_at, updated_at) VALUES ('p1', 'p1', 'T', 'S', 'it', ?, ?)`, now(), now());
  const resourceId = await storeResource(ctxA, 'p1', { filename: 'a.pdf', bytes: makePdf([['Pagina uno']]), role: 'theory' });
  await extractResource(ctxA, resourceId, new AbortController().signal);
  const asset = storeAsset(ctxA, 'p1', { filename: 'fig.svg', bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>'), origin: 'imported' });
  mkdirSync(paths.exports(ctxA.config, 'p1'), { recursive: true });
  const exportFile = join(paths.exports(ctxA.config, 'p1'), 'book.ptsb');
  writeFileSync(exportFile, 'zip');
  const exp = insertExport(ctxA, { projectId: 'p1', filename: 'book.ptsb', path: exportFile, sha256: 'x', size: 3, approved: false, report: { ok: true, errors: [], warnings: [], lint: [] } });

  // Stored paths are relative to the data directory.
  for (const t of ['resources', 'assets', 'exports']) assert.ok(!ctxA.db.get<{ path: string }>(`SELECT path FROM ${t}`)!.path.startsWith('/'), t);

  const archive = join(root, 'backup.tar.gz');
  run('backup', archive, '--data-dir', a);
  ctxA.db.close();
  rmSync(a, { recursive: true, force: true });
  run('restore', archive, '--data-dir', b);

  const ctxB = createContext(config(b));
  try {
    const png = await renderPageImage(ctxB, resourceId, 0);
    assert.deepEqual([...png.subarray(1, 4)], [80, 78, 71]);
    const f = assetFile(ctxB, asset.id);
    assert.ok(f.path.startsWith(b), f.path);
    assert.ok(existsSync(f.path));
    assert.ok(getExport(ctxB, exp.id).path.startsWith(b));
    assert.ok(existsSync(getExport(ctxB, exp.id).path));
    deleteAsset(ctxB, asset.id);
    assert.equal(existsSync(f.path), false);
  } finally {
    ctxB.db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a backup taken while the service writes keeps the archive when files only changed, and fails when one could not be read; the snapshot always goes', () => {
  const root = mkdtempSync(join(tmpdir(), 'sb-backup-'));
  const data = join(root, 'data');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  mkdirSync(data);
  const ctx = createContext(config(data));
  ctx.db.run(`INSERT INTO projects (id, slug, title, subject, language, created_at, updated_at) VALUES ('p1', 'p1', 'T', 'S', 'it', ?, ?)`, now(), now());
  ctx.db.run(`INSERT INTO resources (id, project_id, kind, role, filename, sha256, path, created_at) VALUES ('r1', 'p1', 'pdf', 'theory', 'a.pdf', 's1', 'projects/p1/resources/a.pdf', ?)`, now());
  ctx.db.close();
  const pdf = join(data, 'projects', 'p1', 'resources', 'a.pdf');
  mkdirSync(join(data, 'projects', 'p1', 'resources'), { recursive: true });
  writeFileSync(pdf, 'pdf');
  // When it writes the archive, this tar can first delete a file, as the service would while it runs. Then it writes the real
  // archive and prints the message with the status the test asks for, in Italian unless the backup asked for the C locale.
  const realTar = execFileSync('sh', ['-c', 'command -v tar']).toString().trim();
  writeFileSync(join(bin, 'tar'), [
    '#!/bin/sh',
    `case " $* " in *" -czf "*) ;; *) exec "${realTar}" "$@" ;; esac`,
    '[ -n "$FAKE_TAR_REMOVE" ] && rm -f "$FAKE_TAR_REMOVE"',
    `"${realTar}" "$@" || exit $?`,
    '[ "$LC_ALL" = C ] || FAKE_TAR_MESSAGE="tar: messaggio tradotto"',
    '[ -n "$FAKE_TAR_MESSAGE" ] && echo "$FAKE_TAR_MESSAGE" >&2',
    'exit ${FAKE_TAR_STATUS:-0}',
    '',
  ].join('\n'));
  chmodSync(join(bin, 'tar'), 0o755);
  const backup = (archive: string, status: number, message: string, remove = '') => execFileSync(process.execPath, ['--import', 'tsx', SCRIPT, 'backup', archive, '--data-dir', data], {
    cwd: join(import.meta.dirname, '..', '..'), stdio: 'pipe',
    env: { ...process.env, LANG: 'it_IT.UTF-8', LC_ALL: 'it_IT.UTF-8', PATH: `${bin}:${process.env.PATH}`, FAKE_TAR_STATUS: String(status), FAKE_TAR_MESSAGE: message, FAKE_TAR_REMOVE: remove },
  });
  const snapshotGone = () => assert.deepEqual(existsSync(join(data, 'tmp')) ? readdirSync(join(data, 'tmp')) : [], [], 'the snapshot is removed');
  try {
    // The archive holds every source and the database, so only its owner can read it, whatever the umask: here it replaces
    // a private backup under a umask that leaves new files readable by everyone.
    const changed = join(root, 'changed.tar.gz');
    writeFileSync(changed, 'an older backup', { mode: 0o600 });
    const umask = process.umask(0o022);
    try {
      backup(changed, 1, 'tar: projects/p1/pages/0.png: file changed as we read it');
    } finally {
      process.umask(umask);
    }
    assert.notEqual(readFileSync(changed, 'utf8'), 'an older backup');
    assert.equal(statSync(changed).mode & 0o777, 0o600);
    snapshotGone();
    // bsdtar, the tar of macOS, exits 1 too when it cannot read a source file: that archive misses data the database needs.
    // A file at the old fixed snapshot name, as another backup running at the same time would have it, is not this run's to remove.
    writeFileSync(join(data, 'backup-snapshot.sqlite'), 'another run');
    assert.throws(() => backup(join(root, 'unreadable.tar.gz'), 1, 'tar: projects/p1/resources/a.pdf: Couldn\'t open: Permission denied'));
    snapshotGone();
    assert.ok(existsSync(join(data, 'backup-snapshot.sqlite')), 'the other run keeps its snapshot');
    assert.throws(() => backup(join(root, 'broken.tar.gz'), 2, 'tar: Error is not recoverable: exiting now'));
    snapshotGone();
    // A source deleted after the database snapshot: tar only says its folder changed, but the archive lacks a file the database names.
    // The output name holds an archive another backup finished meanwhile: this run fails without touching it.
    const removed = join(root, 'removed.tar.gz');
    writeFileSync(removed, 'the other backup');
    assert.throws(() => backup(removed, 1, 'tar: projects/p1/resources: file changed as we read it', pdf), /projects\/p1\/resources\/a\.pdf/);
    assert.equal(readFileSync(removed, 'utf8'), 'the other backup');
    assert.deepEqual(readdirSync(root).filter((f) => f.startsWith('removed.tar.gz.')), [], 'the incomplete archive is removed');
    snapshotGone();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('absolute paths from before relative storage are converted once; paths outside the data directory stay', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sb-rel-'));
  const ctx = createContext(config(dir));
  try {
    ctx.db.run(`INSERT INTO projects (id, slug, title, subject, language, created_at, updated_at) VALUES ('p1', 'p1', 'T', 'S', 'it', ?, ?)`, now(), now());
    const inside = join(dir, 'projects', 'p1', 'resources', 'x.pdf');
    ctx.db.run(`INSERT INTO resources (id, project_id, kind, role, filename, sha256, path, created_at) VALUES ('r1', 'p1', 'pdf', 'theory', 'x.pdf', 's1', ?, ?)`, inside, now());
    ctx.db.run(`INSERT INTO resources (id, project_id, kind, role, filename, sha256, path, created_at) VALUES ('r2', 'p1', 'pdf', 'theory', 'y.pdf', 's2', '/elsewhere/y.pdf', ?)`, now());
    ctx.db.run(`DELETE FROM settings WHERE key = 'paths_relative'`);
    relativizeStoredPaths(ctx.db, ctx.config);
    const paths2 = Object.fromEntries(ctx.db.all<{ id: string; path: string }>('SELECT id, path FROM resources').map((r) => [r.id, r.path]));
    assert.equal(paths2.r1, 'projects/p1/resources/x.pdf');
    assert.equal(paths2.r2, '/elsewhere/y.pdf');
    assert.equal(resolveDataPath(ctx.config, paths2.r1), inside);
    assert.equal(resolveDataPath(ctx.config, paths2.r2), '/elsewhere/y.pdf');
    assert.equal(toDataPath(ctx.config, inside), paths2.r1);
    // Guarded by a settings key: a second pass changes nothing.
    ctx.db.run(`UPDATE resources SET path = ? WHERE id = 'r1'`, inside);
    relativizeStoredPaths(ctx.db, ctx.config);
    assert.equal(ctx.db.get<{ path: string }>(`SELECT path FROM resources WHERE id = 'r1'`)!.path, inside);
  } finally {
    ctx.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
