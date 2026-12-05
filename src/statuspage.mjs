// Public status page and uptime history.
import { all, get, run, nowIso, setting } from './db.mjs';
import { config } from './config.mjs';
import { tcpProbe } from './health.mjs';
import { systemProvider } from './providers/index.mjs';
import { maintenanceState } from './maintenance.mjs';

const SERVICES = [
  { id: 'panel', label: 'Panel i API', description: 'Interfejs, REST API i logowanie' },
  { id: 'web', label: 'Serwer WWW', description: 'Strony klientów i vhosty' },
  { id: 'dns', label: 'DNS', description: 'Rozwiązywanie domen' },
  { id: 'mail', label: 'Poczta', description: 'SMTP, IMAP i webmail' },
  { id: 'database', label: 'Bazy danych', description: 'MariaDB / MySQL' },
];

export function statusServices() { return SERVICES; }

let summaryCache = { at: 0, value: null };
const BOOT_AT = new Date().toISOString();
export function invalidateStatusCache() { summaryCache = { at: 0, value: null }; }

function ensureTable() {
  run(`CREATE TABLE IF NOT EXISTS status_checks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service TEXT NOT NULL,
    status TEXT NOT NULL,
    latency_ms INTEGER,
    created_at TEXT NOT NULL
  )`);
  run('CREATE INDEX IF NOT EXISTS idx_status_checks_service_time ON status_checks(service, created_at)');
}

export function uptimePercent(rows) {
  const known = (rows || []).filter((row) => ['ok', 'degraded', 'down'].includes(row.status));
  if (!known.length) return null;
  const ok = known.filter((row) => row.status === 'ok').length;
  return Math.round((ok / known.length) * 1000) / 10;
}

export async function runStatusCheck({ probe = tcpProbe, provider = systemProvider() } = {}) {
  ensureTable();
  const sandbox = provider.id !== 'linux';
  const checks = [];
  for (const service of SERVICES) {
    if (service.id === 'panel') {
      checks.push({ ...service, status: 'ok', latency_ms: 0 });
      continue;
    }
    if (sandbox) {
      checks.push({ ...service, status: 'unknown', latency_ms: null });
      continue;
    }
    const ports = service.id === 'web' ? [80, 443] : service.id === 'dns' ? [53] : service.id === 'mail' ? [25, 993] : [3306];
    const started = Date.now();
    let ok = false;
    for (const port of ports) { if (await probe(port)) { ok = true; break; } }
    checks.push({ ...service, status: ok ? 'ok' : 'down', latency_ms: ok ? Date.now() - started : null });
  }
  invalidateStatusCache();
  for (const check of checks) run('INSERT INTO status_checks(service,status,latency_ms,created_at) VALUES(?,?,?,?)', check.id, check.status, check.latency_ms, nowIso());
  run("DELETE FROM status_checks WHERE created_at < ?", new Date(Date.now() - 120 * 86400000).toISOString());
  return { ok: true, checks };
}

export function statusSummary({ fresh = false } = {}) {
  if (!fresh && summaryCache.value && Date.now() - summaryCache.at < 5000) return summaryCache.value;
  ensureTable();
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const value = SERVICES.map((service) => {
    const rows = all('SELECT status,latency_ms,created_at FROM status_checks WHERE service = ? AND created_at >= ? ORDER BY id DESC LIMIT 500', service.id, since);
    const latest = rows[0] || (service.id === 'panel' ? { status: 'ok', latency_ms: 0, created_at: BOOT_AT } : null);
    const avg = rows.filter((row) => Number.isFinite(row.latency_ms)).map((row) => row.latency_ms);
    return {
      ...service,
      status: latest?.status || 'unknown',
      latency_ms: latest?.latency_ms ?? null,
      checked_at: latest?.created_at || null,
      uptime: uptimePercent(rows),
      samples: rows.length,
      avg_latency_ms: avg.length ? Math.round(avg.reduce((a, b) => a + b, 0) / avg.length) : null,
      daily: statusDaily(service.id, { days: 30 }),
    };
  });
  summaryCache = { at: Date.now(), value };
  return value;
}

export function buildDailyBuckets(rows = [], { days = 30, now = Date.now() } = {}) {
  const count = Math.max(1, Math.min(90, Number(days) || 30));
  const byDay = new Map((rows || []).map((row) => [row.day, row]));
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const day = new Date(now - i * 86400000).toISOString().slice(0, 10);
    const row = byDay.get(day);
    const percent = row ? Math.round((Number(row.ok) / Number(row.samples)) * 1000) / 10 : null;
    out.push({ day, samples: row ? Number(row.samples) : 0, uptime: percent, state: percent === null ? 'empty' : percent === 100 ? 'ok' : percent >= 95 ? 'warn' : 'down' });
  }
  return out;
}

export function statusDaily(service, { days = 30, now = Date.now() } = {}) {
  ensureTable();
  const since = new Date(now - (Math.max(1, Math.min(90, Number(days) || 30)) - 1) * 86400000).toISOString().slice(0, 10);
  const rows = all(`SELECT substr(created_at,1,10) day, COUNT(*) samples,
      SUM(CASE WHEN status = 'ok' THEN 1 ELSE 0 END) ok
    FROM status_checks WHERE service = ? AND substr(created_at,1,10) >= ? GROUP BY day ORDER BY day`, service, since);
  return buildDailyBuckets(rows, { days, now });
}

export function statusJson() {
  return {
    product: setting('brand_name', 'OpenAdmin'),
    services: statusSummary(),
    maintenance: (() => { const state = maintenanceState(); return { active: state.enabled, pending: state.pending, from: state.from || null, until: state.until || null, message: state.enabled ? state.message : (state.pending ? state.message : '') }; })(),
    incidents: listStatusIncidents({ limit: 5 }).map(({ id, title, body, severity, affected, started_at, resolved_at, active, updates }) => ({ id, title, body, severity, affected, started_at, resolved_at, active, updates: (updates || []).map(({ message, status, created_at }) => ({ message, status, created_at })) })),
    note: 'Sandbox checks only the panel; system services are unknown until OA_PROVIDER=linux.',
  };
}


function ensureIncidentTable() {
  run(`CREATE TABLE IF NOT EXISTS status_incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT,
    severity TEXT NOT NULL DEFAULT 'minor',
    affected TEXT NOT NULL DEFAULT '[]',
    started_at TEXT NOT NULL,
    resolved_at TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
  )`);
  run('CREATE INDEX IF NOT EXISTS idx_status_incidents_resolved ON status_incidents(resolved_at, id)');
}

export function createStatusIncident({ title, body = '', severity = 'minor', affected = [] } = {}, actor = 'admin') {
  ensureIncidentTable();
  const cleanTitle = String(title || '').trim().slice(0, 160);
  if (!cleanTitle) return { ok: false, error: 'Tytuł incydentu jest wymagany' };
  const level = ['minor', 'major', 'critical'].includes(severity) ? severity : 'minor';
  const services = (Array.isArray(affected) ? affected : String(affected || '').split(/[\s,]+/)).filter((item) => SERVICES.some((service) => service.id === item)).slice(0, 5);
  const r = run('INSERT INTO status_incidents(title,body,severity,affected,started_at,created_by,created_at) VALUES(?,?,?,?,?,?,?)',
    cleanTitle, String(body || '').slice(0, 2000), level, JSON.stringify(services), nowIso(), String(actor || 'admin'), nowIso());
  run('CREATE TABLE IF NOT EXISTS status_incident_updates (id INTEGER PRIMARY KEY AUTOINCREMENT, incident_id INTEGER NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT \'update\', created_at TEXT NOT NULL)');
  run('DELETE FROM status_incidents WHERE resolved_at IS NOT NULL AND id NOT IN (SELECT id FROM status_incidents ORDER BY id DESC LIMIT 500)');
  run('DELETE FROM status_incident_updates WHERE incident_id NOT IN (SELECT id FROM status_incidents)');
  return { ok: true, id: Number(r.lastInsertRowid) };
}

export function addStatusIncidentUpdate(id, { message = '', status = 'update' } = {}, actor = 'admin') {
  ensureIncidentTable();
  const row = get('SELECT * FROM status_incidents WHERE id = ?', Number(id));
  if (!row) return { ok: false, error: 'Nie znaleziono incydentu' };
  const text = String(message || '').trim().slice(0, 2000);
  if (!text) return { ok: false, error: 'Treść aktualizacji jest wymagana' };
  run('CREATE TABLE IF NOT EXISTS status_incident_updates (id INTEGER PRIMARY KEY AUTOINCREMENT, incident_id INTEGER NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT \'update\', created_at TEXT NOT NULL)');
  const normalized = ['update', 'monitoring', 'identified', 'resolved'].includes(status) ? status : 'update';
  run('INSERT INTO status_incident_updates(incident_id,message,status,created_at) VALUES(?,?,?,?)', row.id, text, normalized, nowIso());
  if (normalized === 'resolved') run('UPDATE status_incidents SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL', nowIso(), row.id);
  run('DELETE FROM status_incident_updates WHERE incident_id = ? AND id NOT IN (SELECT id FROM status_incident_updates WHERE incident_id = ? ORDER BY id DESC LIMIT 50)', row.id, row.id);
  return { ok: true, status: normalized };
}

export function incidentUpdates(id) {
  ensureIncidentTable();
  run('CREATE TABLE IF NOT EXISTS status_incident_updates (id INTEGER PRIMARY KEY AUTOINCREMENT, incident_id INTEGER NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT \'update\', created_at TEXT NOT NULL)');
  return all('SELECT * FROM status_incident_updates WHERE incident_id = ? ORDER BY id DESC LIMIT 20', Number(id));
}

export function resolveStatusIncident(id, actor = 'admin') {
  ensureIncidentTable();
  const row = get('SELECT * FROM status_incidents WHERE id = ?', Number(id));
  if (!row) return { ok: false, error: 'Nie znaleziono incydentu' };
  if (!row.resolved_at) run('UPDATE status_incidents SET resolved_at = ? WHERE id = ?', nowIso(), row.id);
  return { ok: true };
}

export function listStatusIncidents({ includeResolved = true, limit = 20 } = {}) {
  ensureIncidentTable();
  const where = includeResolved ? '1=1' : 'resolved_at IS NULL';
  return all(`SELECT * FROM status_incidents WHERE ${where} ORDER BY id DESC LIMIT ?`, Math.max(1, Math.min(100, Number(limit) || 20))).map((row) => ({
    ...row,
    updates: incidentUpdates(row.id),
    affected: (() => { try { return JSON.parse(row.affected || '[]'); } catch { return []; } })(),
    active: !row.resolved_at,
  }));
}
