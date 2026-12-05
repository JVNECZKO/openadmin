// Service availability alerts for critical panel infrastructure.
import { get, setting, setSetting } from './db.mjs';
import { systemProvider } from './providers/index.mjs';
import { addNotification } from './notifications.mjs';

export const DEFAULT_SERVICES = ['nginx', 'apache2', 'bind9', 'exim4', 'mariadb', 'php8.3-fpm'];

export function serviceList() {
  try {
    const raw = JSON.parse(setting('service_alert_services', '') || '[]');
    return Array.isArray(raw) && raw.length ? raw.map(String) : [...DEFAULT_SERVICES];
  } catch { return [...DEFAULT_SERVICES]; }
}

export function evaluateServiceTransition(previous = {}, current = {}) {
  const alerts = [];
  for (const [service, status] of Object.entries(current)) {
    const before = previous[service];
    if (before === 'running' && status !== 'running') alerts.push({ service, from: before, to: status, severity: 'danger' });
    else if (before && before !== 'running' && status === 'running') alerts.push({ service, from: before, to: status, severity: 'ok' });
  }
  return alerts;
}

export async function runServiceAlerts({ provider = systemProvider() } = {}) {
  if (provider.id !== 'linux') return { ok: true, skipped: true, reason: 'sandbox — usługi systemowe symulowane', alerts: [] };
  const services = serviceList();
  const previous = (() => { try { return JSON.parse(setting('service_alert_state', '') || '{}') || {}; } catch { return {}; } })();
  const current = {};
  for (const service of services) {
    try {
      const status = provider.serviceStatus(service);
      current[service] = String(status?.status || 'unknown').toLowerCase();
    } catch { current[service] = 'unknown'; }
  }
  const alerts = evaluateServiceTransition(previous, current);
  for (const alert of alerts) {
    const admin = get("SELECT id FROM users WHERE level = 'admin' ORDER BY id LIMIT 1");
    addNotification({
      userId: admin?.id || null,
      level: alert.severity,
      title: alert.severity === 'danger' ? `Usługa ${alert.service} nie działa` : `Usługa ${alert.service} wróciła`,
      body: `${alert.service}: ${alert.from} → ${alert.to}`,
      link: '/admin/health',
      event: 'system',
      dedupeKey: `service.alert.${alert.service}.${alert.to}`,
      dedupeWindowMs: 30 * 60000,
    });
  }
  setSetting('service_alert_state', JSON.stringify(current));
  return { ok: true, skipped: false, checked: services.length, alerts, current };
}

export function serviceAlertState() {
  try { return JSON.parse(setting('service_alert_state', '') || '{}') || {}; } catch { return {}; }
}
