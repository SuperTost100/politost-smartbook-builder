// Backup: npm run backup -- <out.tar.gz>     Restore: npm run restore -- <backup.tar.gz> --data-dir <empty folder>
// The database snapshot uses VACUUM INTO, which is consistent even while the service runs.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs, paths } from '../config.ts';

const args = process.argv.slice(2);
const command = args[0];
const target = args[1] && !args[1].startsWith('--') ? args[1] : undefined;
const config = parseArgs(args.slice(target ? 2 : 1));

/**
 * GNU tar exits 1 when a file changed while it was read, which happens to page images and files the service rewrites during
 * a run: the archive has a copy from just before or after. Any other message with status 1 (a file it could not read, a file
 * removed before it was read) means a file the database needs may be missing, so only this one is a warning.
 */
const CHANGED = /: file changed as we read it$/;

if (command === 'backup') {
  const out = resolve(target ?? `smartbuilder-backup-${new Date().toISOString().slice(0, 10)}.tar.gz`);
  // Each run has its own folder for the snapshot, so two backups at once never remove each other's.
  mkdirSync(paths.tmp(config), { recursive: true });
  const snapshotDir = mkdtempSync(join(paths.tmp(config), 'backup-'));
  const snapshot = join(snapshotDir, 'backup-snapshot.sqlite');
  try {
    const db = new DatabaseSync(paths.db(config));
    try {
      db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
    } finally {
      db.close();
    }
    const projects = existsSync(join(config.dataDir, 'projects')) ? ['-C', config.dataDir, 'projects'] : [];
    // writeAtomic's temporary files are renamed away while tar runs, and they are never part of the data.
    execFileSync('tar', ['--exclude=*.tmp', '-czf', out, '-C', snapshotDir, 'backup-snapshot.sqlite', ...projects], { stdio: ['ignore', 'inherit', 'pipe'] });
    console.log(`Backup written to ${out}`);
  } catch (err) {
    const { status, stderr } = err as { status?: number; stderr?: Buffer };
    const lines = (stderr?.toString() ?? '').split('\n').map((l) => l.trim()).filter((l) => l && !/^tar: Exiting with failure status/.test(l));
    if (lines.length) console.error(lines.join('\n'));
    if (status !== 1 || !lines.length || !lines.every((l) => CHANGED.test(l))) throw err;
    console.warn(`Backup written to ${out}. Some files changed while they were read, because the service was working: the archive has a copy from just before or after the change.`);
  } finally {
    rmSync(snapshotDir, { recursive: true, force: true });
  }
} else if (command === 'restore') {
  if (!target) throw new Error('Give the backup file to restore.');
  mkdirSync(config.dataDir, { recursive: true });
  if (readdirSync(config.dataDir).some((f) => f !== 'tmp' && f !== 'scratch')) {
    console.error(`${config.dataDir} is not empty. Restore into an empty folder with --data-dir, or move the current data away first.`);
    process.exit(1);
  }
  execFileSync('tar', ['-xzf', resolve(target), '-C', config.dataDir], { stdio: 'inherit' });
  renameSync(join(config.dataDir, 'backup-snapshot.sqlite'), paths.db(config));
  console.log(`Restored into ${config.dataDir}. Start with: npm start -- --data-dir "${config.dataDir}"`);
} else {
  console.log('Usage: npm run backup -- [file.tar.gz] [--data-dir dir]\n       npm run restore -- <file.tar.gz> --data-dir <empty dir>');
}
