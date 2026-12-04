// WordPress staging clones, snapshots and update rollback.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { config } from './config.mjs';
import { all, get, run, nowIso, setting } from './db.mjs';
import { userHome } from './paths.mjs';
import { dumpDatabase, importDatabase, createDatabase, createAccount, dropDatabase } from './mariadb.mjs';
import { ensureWpCli, wpCliPath } from './wordpress.mjs';

function inside(base, candidate) {
  const b = path.resolve(base);
  const c = path.resolve(candidate);
  return c.startsWith(b + path.sep);
}

export function wordpressRoot(username, row) {
  const home = userHome(username);
  const subpath = String(row.path || '/');
  if (subpath.split(/[\\/]+/).includes('..')) throw new Error('Katalog WordPress wykracza poza konto');
  const root = path.join(home, 'domains', row.domain, 'public_html', subpath === '/' ? '' : subpath.replace(/^\/+/, ''));
  if (!inside(home, root)) throw new Error('Katalog WordPress wykracza poza konto');
  return root;
}

function snapshotDir() {
  const dir = path.join(config.dataDir, 'wp-snapshots');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function copyTree(source, target) {
  fs.mkdirSync(target, { recursive: true });
  fs.cpSync(source, target, {
    recursive: true,
    force: false,
    errorOnExist: false,
    verbatimSymlinks: false,
    filter: (sourcePath) => {
      try { return !fs.lstatSync(sourcePath).isSymbolicLink(); } catch { return false; }
    },
  });
}

function replaceConfig(root, { dbName, dbUser, dbPass, url }) {
  const file = path.join(root, 'wp-config.php');
  if (!fs.existsSync(file)) throw new Error('Brak wp-config.php w katalogu staging');
  let text = fs.readFileSync(file, 'utf8');
  const quote = (value) => `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  text = text.replace(/(define\(\s*['"]DB_NAME['"]\s*,\s*)['"][^'"]*['"](\s*\);)/, `$1${quote(dbName)}$2`);
  text = text.replace(/(define\(\s*['"]DB_USER['"]\s*,\s*)['"][^'"]*['"](\s*\);)/, `$1${quote(dbUser)}$2`);
  text = text.replace(/(define\(\s*['"]DB_PASSWORD['"]\s*,\s*)['"][^'"]*['"](\s*\);)/, `$1${quote(dbPass)}$2`);
  if (url) {
    text = text.replace(/(define\(\s*['"]WP_HOME['"]\s*,\s*)['"][^'"]*['"](\s*\);)/, `$1${quote(url)}$2`);
    text = text.replace(/(define\(\s*['"]WP_SITEURL['"]\s*,\s*)['"][^'"]*['"](\s*\);)/, `$1${quote(url)}$2`);
  }
  fs.writeFileSync(file, text, { mode: 0o600 });
}

function createSnapshot(user, row, reason = 'manual') {
  const root = wordpressRoot(user.username, row);
  if (!fs.existsSync(root)) return { ok: false, error: 'Katalog WordPress nie istnieje' };
  const stamp = Date.now();
  const file = path.join(snapshotDir(), `wp-${row.id}-${stamp}.tar.gz`);
  const tar = spawnSync('tar', ['-czf', file, '-C', root, '.'], { encoding: 'utf8', timeout: 300000 });
  if (tar.status !== 0) return { ok: false, error: (tar.stderr || 'Nie udało się utworzyć snapshotu').trim() };
  const dump = row.db_name ? dumpDatabase(row.db_name) : { ok: false, error: 'Brak bazy WordPress' };
  let dbDump = null;
  if (dump.ok && dump.sql) {
    dbDump = file.replace(/\.tar\.gz$/, '.sql');
    fs.writeFileSync(dbDump, dump.sql, { mode: 0o600 });
  }
  const id = Number(run('INSERT INTO wordpress_snapshots(wordpress_id,user_id,root,files_path,db_name,db_dump,reason,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    row.id, user.id, root, file, row.db_name || '', dbDump || '', reason, 'ready', nowIso()).lastInsertRowid);
  return { ok: true, id, files: file, dbDump, warning: dump.ok ? '' : `DB dump skipped: ${dump.error}` };
}

function restoreSnapshot(snapshot) {
  if (!snapshot.files_path || !fs.existsSync(snapshot.files_path)) return { ok: false, error: 'Brak pliku snapshotu' };
  const tar = spawnSync('tar', ['-xzf', snapshot.files_path, '-C', snapshot.root], { encoding: 'utf8', timeout: 300000 });
  if (tar.status !== 0) return { ok: false, error: (tar.stderr || 'Nie udało się przywrócić plików').trim() };
  if (snapshot.db_dump && fs.existsSync(snapshot.db_dump)) {
    const imported = importDatabase(snapshot.db_name, fs.readFileSync(snapshot.db_dump, 'utf8'));
    if (!imported.ok) return { ok: false, error: `Pliki przywrócone, baza: ${imported.error}` };
  }
  run("UPDATE wordpress_snapshots SET status = 'rolled_back' WHERE id = ?", snapshot.id);
  return { ok: true };
}

export function createWordPressStaging(user, row) {
  const source = wordpressRoot(user.username, row);
  if (!fs.existsSync(source)) return { ok: false, error: 'Katalog WordPress nie istnieje' };
  const stamp = Date.now();
  const secret = crypto.randomBytes(9).toString('base64url');
  const stagingRoot = path.join(path.dirname(source), `staging-${stamp}-${secret}`);
  if (!inside(userHome(user.username), stagingRoot)) return { ok: false, error: 'Staging poza kontem' };
  const relative = path.relative(path.dirname(source), stagingRoot);
  const baseUrl = `http://${row.domain}`;
  const url = `${baseUrl}/${relative.split(path.sep).join('/')}/`;
  const warnings = [];
  try { copyTree(source, stagingRoot); } catch (error) { return { ok: false, error: `Kopia plików nie powiodła się: ${error.message}` }; }
  let dbName = null;
  let fatal = '';
  if (!row.db_name) fatal = 'Brak bazy źródłowej WordPress';
  if (!fatal) {
    const suffix = crypto.randomBytes(3).toString('hex');
    dbName = `${row.db_name}_stg_${suffix}`.slice(0, 60);
    const created = createDatabase(dbName);
    if (!created.ok) { fatal = `Baza staging nie powstała: ${created.error}`; }
    else {
      const dump = dumpDatabase(row.db_name);
      const imported = dump.ok ? importDatabase(dbName, dump.sql) : { ok: false, error: dump.error };
      if (!imported.ok) { fatal = `Dane staging nie zostały skopiowane: ${imported.error}`; dropDatabase(dbName); dbName = null; }
      else {
        const pass = crypto.randomBytes(16).toString('base64url');
        const account = createAccount(dbName, dbName, pass);
        if (!account.ok) fatal = `Konto bazy staging: ${account.error}`;
        if (!fatal) {
          try { replaceConfig(stagingRoot, { dbName, dbUser: dbName, dbPass: pass, url }); } catch (error) { fatal = `wp-config: ${error.message}`; }
        }
      }
    }
  }
  if (fatal) {
    try { fs.rmSync(stagingRoot, { recursive: true, force: true }); } catch { /* ignore */ }
    if (dbName) { try { dropDatabase(dbName); } catch { /* ignore */ } }
    return { ok: false, error: fatal, warnings };
  }
  const id = Number(run('INSERT INTO wordpress_staging(wordpress_id,user_id,source_root,staging_root,db_name,url,status,created_at) VALUES(?,?,?,?,?,?,?,?)',
    row.id, user.id, source, stagingRoot, dbName || '', url, 'ready', nowIso()).lastInsertRowid);
  return { ok: true, id, root: stagingRoot, url, dbName, warnings };
}

export function createWordPressSnapshot(user, row, reason = 'manual') { return createSnapshot(user, row, reason); }

export function updateWordPressWithRollback(user, row) {
  const php = (() => { try { return setting('php_cli', 'php'); } catch { return 'php'; } })();
  const cli = ensureWpCli();
  if (!cli.ok) return { ok: false, error: `WP-CLI niedostępny: ${cli.error}` };
  const snapshot = createSnapshot(user, row, 'update');
  if (!snapshot.ok) return { ok: false, error: snapshot.error };
  const args = (extra) => [cli.file, ...extra, `--path=${wordpressRoot(user.username, row)}`, '--allow-root'];
  const runWp = (extra) => spawnSync(php, args(extra), { encoding: 'utf8', timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
  const core = runWp(['core', 'update']);
  if (core.status !== 0) {
    const restored = restoreSnapshot({ ...snapshot, root: wordpressRoot(user.username, row) });
    return { ok: false, error: `Aktualizacja core nie powiodła się: ${(core.stderr || core.stdout || '').slice(0, 800)}`, rolledBack: restored.ok, snapshot: snapshot.id };
  }
  const plugins = runWp(['plugin', 'update', '--all']);
  if (plugins.status !== 0) {
    const restored = restoreSnapshot({ ...snapshot, root: wordpressRoot(user.username, row) });
    return { ok: false, error: `Aktualizacja wtyczek nie powiodła się: ${(plugins.stderr || plugins.stdout || '').slice(0, 800)}`, rolledBack: restored.ok, snapshot: snapshot.id };
  }
  return { ok: true, snapshot: snapshot.id, core: (core.stdout || '').trim().slice(0, 1200), plugins: (plugins.stdout || '').trim().slice(0, 1200), warning: snapshot.warning || '' };
}

export function listWordPressSnapshots(rowId) {
  return { snapshots: allSnapshots(rowId), staging: allStaging(rowId) };
}

function allSnapshots(rowId) { return all('SELECT * FROM wordpress_snapshots WHERE wordpress_id = ? ORDER BY id DESC', Number(rowId)); }
function allStaging(rowId) { return all('SELECT * FROM wordpress_staging WHERE wordpress_id = ? ORDER BY id DESC', Number(rowId)); }
