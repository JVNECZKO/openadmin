// Audit log export and signed webhook forwarding for SIEM integration.
import crypto from 'node:crypto';
import { all, get, run, setting, setSetting, audit, nowIso } from './db.mjs';
import { encryptSecret, decryptSecret } from './secrets.mjs';
import { safeFetch } from './outbound.mjs';

const CONFIG_KEY = 'audit_export';

export function auditRows({ afterId = 0, limit = 200, since = '', action = '', level = '', q = '' } = {}) {
  const clauses = ['id > ?'];
  const params = [Number(afterId) || 0];
  if (since) { clauses.push('created_at >= ?'); params.push(String(since)); }
  if (action) { clauses.push('action LIKE ?'); params.push(`%${String(action)}%`); }
  if (level) { clauses.push('level = ?'); params.push(String(level)); }
  if (q) { clauses.push('(actor LIKE ? OR target LIKE ? OR ip LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  return all(`SELECT id, actor, level, action, target, ip, created_at FROM audit_log WHERE ${clauses.join(' AND ')} ORDER BY id ASC LIMIT ?`, ...params, Math.max(1, Math.min(1000, Number(limit) || 200)));
}

export function auditLatestRows({ limit = 200, since = '', action = '', level = '', q = '' } = {}) {
  const clauses = ['1=1'];
  const params = [];
  if (since) { clauses.push('created_at >= ?'); params.push(String(since)); }
  if (action) { clauses.push('action LIKE ?'); params.push(`%${String(action)}%`); }
  if (level) { clauses.push('level = ?'); params.push(String(level)); }
  if (q) { clauses.push('(actor LIKE ? OR target LIKE ? OR ip LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  return all(`SELECT id, actor, level, action, target, ip, created_at FROM audit_log WHERE ${clauses.join(' AND ')} ORDER BY id DESC LIMIT ?`, ...params, Math.max(1, Math.min(1000, Number(limit) || 200)));
}

export function auditJsonl(rows) {
  return (rows || []).map((row) => JSON.stringify(row)).join('\n') + ((rows || []).length ? '\n' : '');
}

export function auditCsv(rows) {
  const escape = (value) => {
    const text = String(value ?? '');
    return `"${(/^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  };
  return ['id,actor,level,action,target,ip,created_at', ...(rows || []).map((row) => [row.id, row.actor, row.level, row.action, row.target, row.ip, row.created_at].map(escape).join(','))].join('\n') + '\n';
}

export function exportConfig() {
  let stored = {};
  try { stored = JSON.parse(setting(CONFIG_KEY, '') || '{}') || {}; } catch { stored = {}; }
  return {
    enabled: !!stored.enabled,
    url: String(stored.url || ''),
    allow_private: !!stored.allow_private,
    secret_set: !!stored.secret,
  };
}

export function saveExportConfig(input = {}, actor = 'admin') {
  const current = (() => { try { return JSON.parse(setting(CONFIG_KEY, '') || '{}') || {}; } catch { return {}; } })();
  const url = String(input.url || '').trim();
  if (url && !/^https?:\/\//i.test(url)) return { ok: false, error: 'Webhook musi być adresem HTTP(S)' };
  const secret = String(input.secret || '').trim() ? encryptSecret(String(input.secret).trim()) : current.secret;
  if (input.enabled && !url) return { ok: false, error: 'Podaj URL webhooka przed włączeniem eksportu' };
  setSetting(CONFIG_KEY, JSON.stringify({ enabled: !!input.enabled, url, allow_private: !!input.allow_private, secret }));
  try { audit(actor, 'admin', 'audit.export.configure', url ? new URL(url).host : 'disabled', ''); } catch { /* best effort */ }
  return { ok: true };
}

export function signAuditPayload(secret, body) {
  return crypto.createHmac('sha256', String(secret || '')).update(body).digest('hex');
}

export async function forwardAuditBatch({ fetchImpl = safeFetch } = {}) {
  const config = exportConfig();
  if (!config.enabled || !config.url) return { ok: true, skipped: true, count: 0 };
  const cursor = Number(setting('audit_export_last_id', '0')) || 0;
  const rows = auditRows({ afterId: cursor, limit: 200 });
  if (!rows.length) return { ok: true, count: 0, cursor };
  const body = auditJsonl(rows);
  const secret = (() => { try { return decryptSecret(JSON.parse(setting(CONFIG_KEY, '') || '{}').secret || '') || ''; } catch { return ''; } })();
  const headers = { 'Content-Type': 'application/x-ndjson', 'X-OpenAdmin-Event': 'audit.batch' };
  if (secret) headers['X-OpenAdmin-Signature'] = `sha256=${signAuditPayload(secret, body)}`;
  let response;
  try {
    response = await fetchImpl(config.url, { method: 'POST', headers, body, allowPrivate: config.allow_private, maxBytes: 2 * 1024 * 1024, timeoutMs: 15000 });
  } catch (error) {
    return { ok: false, count: 0, cursor, error: error.message || 'Webhook nie odpowiada' };
  }
  if (!response.ok) return { ok: false, count: 0, cursor, error: `Webhook HTTP ${response.status}` };
  setSetting('audit_export_last_id', String(rows[rows.length - 1].id));
  return { ok: true, count: rows.length, cursor: rows[rows.length - 1].id };
}

export async function testAuditWebhook({ fetchImpl = safeFetch } = {}) {
  const config = exportConfig();
  if (!config.url) return { ok: false, error: 'Webhook nie jest skonfigurowany' };
  const body = JSON.stringify({ event: 'audit.test', at: new Date().toISOString(), product: 'OpenAdmin' });
  const secret = (() => { try { return decryptSecret(JSON.parse(setting(CONFIG_KEY, '') || '{}').secret || '') || ''; } catch { return ''; } })();
  const headers = { 'Content-Type': 'application/json', 'X-OpenAdmin-Event': 'audit.test' };
  if (secret) headers['X-OpenAdmin-Signature'] = `sha256=${signAuditPayload(secret, body)}`;
  try {
    const response = await fetchImpl(config.url, { method: 'POST', headers, body, allowPrivate: config.allow_private, maxBytes: 1024 * 1024, timeoutMs: 10000 });
    return response.ok ? { ok: true, status: response.status } : { ok: false, error: `Webhook HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, error: error.message || 'Webhook nie odpowiada' };
  }
}


const RETENTION_KEY = 'audit_retention_days';
const REPLAY_TABLE = `CREATE TABLE IF NOT EXISTS audit_replays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL UNIQUE,
  from_id INTEGER NOT NULL,
  to_id INTEGER NOT NULL,
  count INTEGER NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL
)`;

export function auditRetentionDays() {
  const days = Number(setting(RETENTION_KEY, '365'));
  return Number.isFinite(days) && days >= 7 ? Math.min(3650, Math.floor(days)) : 365;
}

export function saveRetentionDays(days, actor = 'admin') {
  const value = Math.floor(Number(days));
  if (!Number.isFinite(value) || value < 7 || value > 3650) return { ok: false, error: 'Retencja musi wynosić 7–3650 dni' };
  setSetting(RETENTION_KEY, String(value));
  try { audit(actor, 'admin', 'audit.retention.configure', `${value}d`, ''); } catch { /* best effort */ }
  return { ok: true, days: value };
}

/** Count/delete audit rows older than retention, never ahead of the exported watermark. */
export function purgeOldAudit({ apply = false } = {}) {
  const days = auditRetentionDays();
  const cutoff = new Date(Date.now() - days * 86400000).toISOString();
  const cursor = Number(setting('audit_export_last_id', '0')) || 0;
  const maxId = cursor > 0 ? cursor : null;
  const where = `created_at < ?${maxId ? ' AND id <= ?' : ''}`;
  const params = maxId ? [cutoff, maxId] : [cutoff];
  const count = Number(get(`SELECT COUNT(*) AS n FROM audit_log WHERE ${where}`, ...params).n || 0);
  if (apply && count) run(`DELETE FROM audit_log WHERE ${where}`, ...params);
  if (apply) try { audit('system', 'system', 'audit.retention.purge', `${count} rows older than ${days}d`, ''); } catch { /* best effort */ }
  return { ok: true, days, cutoff, count, deleted: apply ? count : 0, watermark: cursor };
}

/** Replay an explicit id range; a batch id lets the SIEM deduplicate retries. */
export async function replayAuditRange({ fromId, toId, fetchImpl = safeFetch } = {}) {
  run(REPLAY_TABLE);
  const from = Number(fromId) || 0;
  const to = Number(toId) || 0;
  if (from < 1 || to < from || to - from > 999) return { ok: false, error: 'Zakres musi mieć 1–1000 zdarzeń i from ≤ to' };
  const config = exportConfig();
  if (!config.enabled || !config.url) return { ok: false, error: 'Włącz i skonfiguruj webhook SIEM' };
  const rows = all('SELECT id, actor, level, action, target, ip, created_at FROM audit_log WHERE id >= ? AND id <= ? ORDER BY id ASC LIMIT 1000', from, to);
  if (!rows.length) return { ok: false, error: 'Brak zdarzeń w wybranym zakresie' };
  const batchId = crypto.randomUUID();
  const body = auditJsonl(rows);
  const secret = (() => { try { return decryptSecret(JSON.parse(setting(CONFIG_KEY, '') || '{}').secret || '') || ''; } catch { return ''; } })();
  const headers = { 'Content-Type': 'application/x-ndjson', 'X-OpenAdmin-Event': 'audit.replay', 'X-OpenAdmin-Batch': batchId };
  if (secret) headers['X-OpenAdmin-Signature'] = `sha256=${signAuditPayload(secret, body)}`;
  let status = 'failed'; let error = '';
  try {
    const response = await fetchImpl(config.url, { method: 'POST', headers, body, allowPrivate: config.allow_private, maxBytes: 2 * 1024 * 1024, timeoutMs: 15000 });
    if (response.ok) status = 'sent'; else error = `Webhook HTTP ${response.status}`;
  } catch (exception) { error = exception.message || 'Webhook nie odpowiada'; }
  run('INSERT INTO audit_replays(batch_id, from_id, to_id, count, status, error, created_at) VALUES(?,?,?,?,?,?,?)',
    batchId, rows[0].id, rows[rows.length - 1].id, rows.length, status, error.slice(0, 300), nowIso());
  return status === 'sent' ? { ok: true, batchId, count: rows.length, from: rows[0].id, to: rows[rows.length - 1].id } : { ok: false, error, batchId };
}

export function auditReplays(limit = 10) {
  run(REPLAY_TABLE);
  return all('SELECT * FROM audit_replays ORDER BY id DESC LIMIT ?', Math.max(1, Math.min(50, Number(limit) || 10)));
}
