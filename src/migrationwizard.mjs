// Whole-hosting migration checklist with real local evidence.
import fs from 'node:fs';
import { all, get, run, nowIso, setting } from './db.mjs';

export function buildChecklist({ siteFiles = 0, databases = 0, mailboxes = 0, dnsRecords = 0, backupImports = 0, mailImports = 0, cutover = false } = {}) {
  const steps = [
    { key: 'site', label: 'Strona i pliki', done: siteFiles > 0, detail: siteFiles ? `${siteFiles} plików w docroot` : 'Brak plików w docroot — wgraj backup lub skopiuj stronę' },
    { key: 'database', label: 'Bazy danych', done: databases > 0, detail: databases ? `${databases} baz danych` : 'Brak baz — pomiń, jeśli strona ich nie używa' },
    { key: 'mail', label: 'Poczta', done: mailboxes > 0, detail: mailboxes ? `${mailboxes} skrzynek` : 'Brak skrzynek — dodaj je w Poczta' },
    { key: 'dns', label: 'Strefa DNS', done: dnsRecords > 0, detail: dnsRecords ? `${dnsRecords} rekordów` : 'Brak rekordów — utwórz strefę' },
    { key: 'backup', label: 'Import backupu', done: backupImports > 0, detail: backupImports ? `${backupImports} importów` : 'Opcjonalne: zaimportuj archiwum z poprzedniego hostingu' },
    { key: 'mail-import', label: 'Migracja IMAP', done: mailImports > 0, detail: mailImports ? `${mailImports} migracji` : 'Opcjonalne: przenieś skrzynki przez /user/imapsync' },
    { key: 'cutover', label: 'Przełączenie DNS', done: !!cutover, detail: cutover ? 'Potwierdzone przez użytkownika' : 'Ręczny krok: zmień delegację NS u rejestratora po testach' },
  ];
  return { steps, done: steps.filter((step) => step.done).length, total: steps.length };
}

export function migrationInputs(user, domain) {
  const d = get('SELECT * FROM domains WHERE username = ? AND name = ?', user.username, domain);
  if (!d) return null;
  let siteFiles = 0;
  try { siteFiles = fs.existsSync(d.docroot) ? fs.readdirSync(d.docroot).length : 0; } catch { siteFiles = 0; }
  const databases = Number(get('SELECT COUNT(*) AS n FROM databases WHERE user_id = ?', user.id).n || 0);
  const mailboxes = Number(get('SELECT COUNT(*) AS n FROM email_accounts WHERE domain = ?', domain).n || 0);
  const dnsRecords = Number(get('SELECT COUNT(*) AS n FROM dns_records r JOIN domains d ON d.id = r.domain_id WHERE d.name = ?', domain).n || 0);
  const backupImports = Number(get("SELECT COUNT(*) AS n FROM import_jobs WHERE (target = ? OR target LIKE ?) AND status IN ('completed','complete','done')", domain, `%${domain}%`).n || 0);
  const mailImports = Number(get("SELECT COUNT(*) AS n FROM imap_jobs WHERE username = ? AND dest LIKE ?", user.username, `%@${domain}`).n || 0);
  const plan = get('SELECT * FROM migration_plans WHERE username = ? AND domain = ?', user.username, domain);
  return { domain: d, siteFiles, databases, mailboxes, dnsRecords, backupImports, mailImports, cutover: !!plan?.cutover, plan };
}

export function saveMigrationPlan(user, input = {}) {
  const domain = String(input.domain || '').trim().toLowerCase();
  const d = get('SELECT * FROM domains WHERE username = ? AND name = ?', user.username, domain);
  if (!d) return { ok: false, error: 'Domena nie należy do konta' };
  run(`INSERT INTO migration_plans(user_id,username,domain,source_host,source_ip,source_ns,cutover,created_at,updated_at)
       VALUES(?,?,?,?,?,?,0,?,?)
       ON CONFLICT(username,domain) DO UPDATE SET source_host=excluded.source_host, source_ip=excluded.source_ip, source_ns=excluded.source_ns, updated_at=excluded.updated_at`,
    user.id, user.username, domain, String(input.source_host || '').slice(0, 200), String(input.source_ip || '').slice(0, 100), String(input.source_ns || '').slice(0, 300), nowIso(), nowIso());
  return { ok: true, domain };
}

export function setMigrationCutover(user, domain, value = true) {
  const d = get('SELECT * FROM domains WHERE username = ? AND name = ?', user.username, domain);
  if (!d) return { ok: false, error: 'Domena nie należy do konta' };
  run('UPDATE migration_plans SET cutover = ?, updated_at = ? WHERE username = ? AND domain = ?', value ? 1 : 0, nowIso(), user.username, domain);
  return { ok: true };
}
