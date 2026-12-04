// Audit log export and signed webhook forwarding for SIEM integration.
import crypto from 'node:crypto';
import { all, get, setting, setSetting, audit } from './db.mjs';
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
  const escape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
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
