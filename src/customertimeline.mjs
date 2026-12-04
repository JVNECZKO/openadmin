// Per-customer audit timeline for the reseller who owns the account.
import { all } from './db.mjs';

const CATEGORY = [
  [/^(?:domain|dns|ssl)\./, 'Domena i DNS'],
  [/^(?:email|mail)\./, 'Poczta'],
  [/^(?:backup|restore)\./, 'Kopie zapasowe'],
  [/^(?:database|db)\./, 'Bazy danych'],
  [/^(?:user|account)\./, 'Konto'],
  [/^(?:login|logout|session|2fa|passkey|api)(?:\.|$)/, 'Bezpieczeństwo'],
  [/^(?:ticket|support)\./, 'Wsparcie'],
  [/^(?:billing|invoice|payment|paypal)\./, 'Rozliczenia'],
  [/^(?:file|ftp|webdisk)\./, 'Pliki'],
];

export function timelineCategory(action) {
  const found = CATEGORY.find(([pattern]) => pattern.test(String(action || '')));
  return found ? found[1] : 'Inne';
}

export function customerTimeline(user, { limit = 50 } = {}) {
  const domains = all('SELECT name FROM domains WHERE user_id = ? ORDER BY name', user.id).map((row) => row.name);
  const targets = [user.username, `user:${user.username}`, ...domains, ...domains.map((name) => `domain:${name}`)];
  const placeholders = targets.map(() => '?').join(',');
  const rows = all(`SELECT id, actor, level, action, target, ip, created_at FROM audit_log
                    WHERE target IN (${placeholders}) OR actor = ? OR target LIKE ?
                    ORDER BY id DESC LIMIT ?`,
    ...targets, user.username, `${user.username}:%`, Math.max(1, Math.min(200, Number(limit) || 50)));
  return rows.map((row) => ({ ...row, category: timelineCategory(row.action) }));
}

export function timelineSummary(rows) {
  const byCategory = {};
  for (const row of rows) byCategory[row.category] = (byCategory[row.category] || 0) + 1;
  return { total: rows.length, byCategory, actors: [...new Set(rows.map((row) => row.actor).filter(Boolean))] };
}
