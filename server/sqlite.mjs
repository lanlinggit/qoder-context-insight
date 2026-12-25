import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let sqliteModule;
let sqliteLoaded = false;

export function loadSqlite() {
  if (sqliteLoaded) return sqliteModule;
  sqliteLoaded = true;
  try {
    const prev = process.emitWarning;
    process.emitWarning = function filteredWarning(warning, ...rest) {
      const opts = rest[0];
      const type = typeof opts === 'object' && opts ? opts.type : opts;
      const name = typeof warning === 'object' && warning ? warning.name : undefined;
      if ((type === 'ExperimentalWarning' || name === 'ExperimentalWarning') && String(warning).includes('SQLite')) return;
      return prev.call(process, warning, ...rest);
    };
    try {
      sqliteModule = require('node:sqlite');
    } finally {
      process.emitWarning = prev;
    }
  } catch {
    sqliteModule = null;
  }
  return sqliteModule;
}

export function sqliteAvailable() {
  return Boolean(loadSqlite()?.DatabaseSync);
}

function isWalWithoutWal(dbPath) {
  const { openSync, readSync, closeSync } = require('node:fs');
  let fd;
  try {
    fd = openSync(dbPath, 'r');
    const header = Buffer.alloc(20);
    if (readSync(fd, header, 0, 20, 0) < 20) return false;
    if (header.toString('latin1', 0, 16) !== 'SQLite format 3\0') return false;
    const walMode = header[18] === 2 || header[19] === 2;
    return walMode && !existsSync(`${dbPath}-wal`);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function openDb(dbPath, readOnly) {
  const mod = loadSqlite();
  if (!mod?.DatabaseSync) throw new Error('node:sqlite is not available in this Node runtime');
  const db = new mod.DatabaseSync(dbPath, { readOnly });
  try {
    db.exec('PRAGMA busy_timeout = 3000');
    if (!readOnly) db.exec('PRAGMA query_only = ON');
  } catch {
    // pragma failures are non-fatal for read queries
  }
  return db;
}

function run(dbPath, readOnly, fn) {
  const db = openDb(dbPath, readOnly);
  try {
    return fn(db);
  } finally {
    try {
      db.close();
    } catch {
      // ignore close errors
    }
  }
}

function withSnapshot(dbPath, fn) {
  const { mkdtempSync, copyFileSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { basename, join } = require('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'qci-sqlite-'));
  const target = join(dir, basename(dbPath));
  try {
    copyFileSync(dbPath, target);
    for (const suffix of ['-wal', '-shm']) {
      const src = `${dbPath}${suffix}`;
      if (existsSync(src)) copyFileSync(src, `${target}${suffix}`);
    }
    return run(target, false, fn);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }
}

function isLockError(err) {
  return Boolean(err) && typeof err.message === 'string' && /locked|busy|unable to open|not a database/i.test(err.message);
}

export function withReadOnlyDb(dbPath, fn) {
  if (!existsSync(dbPath)) return { ok: false, missing: true, error: 'database not found' };
  try {
    if (isWalWithoutWal(dbPath)) return { ok: true, value: withSnapshot(dbPath, fn) };
    try {
      return { ok: true, value: run(dbPath, true, fn) };
    } catch (err) {
      if (!isLockError(err)) throw err;
      return { ok: true, value: withSnapshot(dbPath, fn) };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
