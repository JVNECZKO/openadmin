// Scheduled maintenance mode with a public message and automatic expiry.
import { setting, setSetting, audit } from './db.mjs';

const KEY = 'maintenance_mode';

export function maintenanceState() {
  let raw = {};
  try { raw = JSON.parse(setting(KEY, '') || '{}') || {}; } catch { raw = {}; }
  const until = raw.until ? new Date(raw.until) : null;
  const expired = !!(until && Number.isFinite(until.getTime()) && until <= new Date());
  return {
    enabled: !!raw.enabled && !expired,
    configured: !!raw.enabled,
    expired,
    until: raw.until || '',
    message: String(raw.message || 'Trwają planowane prace serwisowe. Wróć za chwilę.'),
    allow_admin: raw.allow_admin !== false,
  };
}

export function saveMaintenance(input = {}, actor = 'admin') {
  const enabled = !!input.enabled;
  const untilRaw = String(input.until || '').trim();
  let until = '';
  if (untilRaw) {
    const date = new Date(untilRaw);
    if (!Number.isFinite(date.getTime())) return { ok: false, error: 'Nieprawidłowa data zakończenia prac' };
    until = date.toISOString();
  }
  const message = String(input.message || '').trim().slice(0, 500) || 'Trwają planowane prace serwisowe. Wróć za chwilę.';
  const allowAdmin = input.allow_admin === '1';
  setSetting(KEY, JSON.stringify({ enabled, until, message, allow_admin: allowAdmin }));
  try { audit(actor, 'admin', 'maintenance.update', enabled ? `on until ${until || 'manual'}` : 'off', ''); } catch { /* best effort */ }
  return { ok: true, enabled, until };
}

export function isAdminBypass(user) {
  return user?.level === 'admin';
}
