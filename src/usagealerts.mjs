// Per-account threshold alerts derived from real usage rows and package limits.
import { all, get, setting, setSetting, audit } from './db.mjs';
import { limitsFor } from './auth.mjs';
import { addNotification } from './notifications.mjs';

const KEY = 'usage_alert_thresholds';
export const DEFAULT_THRESHOLDS = { disk: 85, bandwidth: 90, mailbox: 85 };

export function usageThresholds() {
  try { return { ...DEFAULT_THRESHOLDS, ...(JSON.parse(setting(KEY, '') || '{}') || {}) }; }
  catch { return { ...DEFAULT_THRESHOLDS }; }
}

export function saveUsageThresholds(input = {}, actor = 'admin') {
  const clean = {};
  for (const key of Object.keys(DEFAULT_THRESHOLDS)) {
    const value = Number(input[key]);
    if (!Number.isFinite(value) || value < 50 || value > 100) return { ok: false, error: `Próg ${key} musi wynosić 50–100%` };
    clean[key] = Math.round(value);
  }
  setSetting(KEY, JSON.stringify(clean));
  try { audit(actor, 'admin', 'usage.thresholds', JSON.stringify(clean), ''); } catch { /* best effort */ }
  return { ok: true, thresholds: clean };
}

export function accountUsage(user) {
  const domains = all('SELECT disk_mb FROM domains WHERE user_id = ?', user.id);
  const usage = get('SELECT COALESCE(SUM(bandwidth_mb),0) bw, COALESCE(SUM(disk_mb),0) disk FROM usage_daily WHERE username = ? AND day >= date(\'now\', \'-30 day\')', user.username);
  const mail = get(`SELECT COALESCE(SUM(e.used_mb),0) used, COALESCE(SUM(e.quota_mb),0) quota
    FROM email_accounts e JOIN domains d ON d.id = e.domain_id WHERE d.user_id = ?`, user.id);
  const diskUsed = Math.max(Number(usage?.disk) || 0, domains.reduce((sum, row) => sum + (Number(row.disk_mb) || 0), 0));
  return {
    disk: { used: diskUsed, limit: Number(limitsFor(user).disk_mb) || 0 },
    bandwidth: { used: Number(usage?.bw) || 0, limit: Number(limitsFor(user).bandwidth_mb) || 0 },
    mailbox: { used: Number(mail?.used) || 0, limit: Number(mail?.quota) || 0 },
  };
}

export function evaluateUsage(usage, thresholds = DEFAULT_THRESHOLDS) {
  const alerts = [];
  for (const key of ['disk', 'bandwidth', 'mailbox']) {
    const metric = usage[key] || { used: 0, limit: 0 };
    const limit = Number(metric.limit) || 0;
    const used = Number(metric.used) || 0;
    if (!limit || !Number.isFinite(limit)) continue;
    const percent = Math.round((used / limit) * 1000) / 10;
    if (percent >= Number(thresholds[key] || DEFAULT_THRESHOLDS[key])) {
      alerts.push({ key, percent, used, limit, severity: percent >= 95 ? 'danger' : 'warn' });
    }
  }
  return alerts;
}

export async function runUsageAlerts() {
  const thresholds = usageThresholds();
  const users = all("SELECT * FROM users WHERE level IN ('user','reseller') AND suspended = 0 ORDER BY id");
  let sent = 0; const results = [];
  for (const user of users) {
    const usage = accountUsage(user);
    const alerts = evaluateUsage(usage, thresholds);
    results.push({ username: user.username, alerts });
    for (const alert of alerts) {
      const label = alert.key === 'disk' ? 'Dysk' : alert.key === 'bandwidth' ? 'Transfer' : 'Skrzynki pocztowe';
      const result = addNotification({
        userId: user.id,
        level: alert.severity,
        title: `${label}: ${alert.percent}% limitu`,
        body: `${label} wykorzystane ${alert.used} z ${alert.limit} (${alert.percent}%). Sprawdź użycie i zwiększ pakiet lub posprzątaj dane.`,
        link: '/user/statistics',
        event: 'quota',
        dedupeKey: `usage.alert.${user.id}.${alert.key}`,
        dedupeWindowMs: 24 * 3600000,
      });
      if (!result.deduplicated) sent++;
    }
  }
  return { ok: true, checked: users.length, sent, results };
}
