// Scheduled maintenance mode with a public message and automatic expiry.
import { setting, setSetting, audit, nowIso } from './db.mjs';

const KEY = 'maintenance_mode';

export function maintenanceWindowState(raw = {}, now = Date.now()) {
  const enabled = !!raw.enabled;
  const from = raw.from ? new Date(raw.from).getTime() : null;
  const until = raw.until ? new Date(raw.until).getTime() : null;
  const current = Number(now);
  const expired = !!(until && Number.isFinite(until) && until <= current);
  const pending = !!(enabled && from && Number.isFinite(from) && from > current);
  return { enabled, active: enabled && !expired && !pending, expired, pending, from: Number.isFinite(from) ? new Date(from).toISOString() : '', until: Number.isFinite(until) ? new Date(until).toISOString() : '' };
}

export function maintenanceState(now = Date.now()) {
  let raw = {};
  try { raw = JSON.parse(setting(KEY, '') || '{}') || {}; } catch { raw = {}; }
  const window = maintenanceWindowState(raw, now);
  return {
    enabled: window.active,
    configured: window.enabled,
    expired: window.expired,
    pending: window.pending,
    from: window.from,
    until: window.until,
    started_at: String(raw.started_at || ''),
    message: String(raw.message || 'Trwają planowane prace serwisowe. Wróć za chwilę.'),
    allow_admin: raw.allow_admin !== false,
  };
}

export function saveMaintenance(input = {}, actor = 'admin') {
  const enabled = !!input.enabled;
  let current = {};
  try { current = JSON.parse(setting(KEY, '') || '{}') || {}; } catch { current = {}; }
  const fromRaw = String(input.from || '').trim();
  let from = '';
  if (fromRaw) {
    const start = new Date(fromRaw);
    if (!Number.isFinite(start.getTime())) return { ok: false, error: 'Nieprawidłowa data rozpoczęcia prac' };
    from = start.toISOString();
  }
  const untilRaw = String(input.until || '').trim();
  let until = '';
  if (untilRaw) {
    const date = new Date(untilRaw);
    if (!Number.isFinite(date.getTime())) return { ok: false, error: 'Nieprawidłowa data zakończenia prac' };
    until = date.toISOString();
  }
  if (from && until && new Date(from) >= new Date(until)) return { ok: false, error: 'Początek prac musi być przed końcem' };
  const message = String(input.message || '').trim().slice(0, 500) || 'Trwają planowane prace serwisowe. Wróć za chwilę.';
  const allowAdmin = input.allow_admin === '1';
  const startedAt = enabled ? (current.started_at || from || nowIso()) : '';
  setSetting(KEY, JSON.stringify({ enabled, from, until, message, allow_admin: allowAdmin, started_at: startedAt }));
  try { audit(actor, 'admin', 'maintenance.update', enabled ? `on until ${until || 'manual'}` : 'off', ''); } catch { /* best effort */ }
  return { ok: true, enabled, from, until };
}

export function isAdminBypass(user) {
  return user?.level === 'admin';
}
