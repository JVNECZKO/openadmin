// Domain expiry state shared by the domains list and the renewal automation.
const DAY = 86400000;

export function parseExpiry(value) {
  if (!value) return null;
  const text = String(value).trim();
  const date = new Date(text.length === 10 ? `${text}T12:00:00Z` : text);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function daysUntil(value, now = Date.now()) {
  const date = parseExpiry(value);
  if (!date) return null;
  return Math.ceil((date.getTime() - now) / DAY);
}

export function renewalState(expiresAt, { autoRenew = false, now = Date.now() } = {}) {
  const days = daysUntil(expiresAt, now);
  if (days === null) return { days: null, status: 'unset', label: 'Brak daty ważności', tone: 'muted' };
  if (days < 0) return { days, status: 'expired', label: `Wygasła ${Math.abs(days)} dni temu`, tone: 'danger' };
  if (days <= 7) return { days, status: 'critical', label: autoRenew ? `Odnowienie za ${days} dni (auto)` : `Wygasa za ${days} dni`, tone: 'danger' };
  if (days <= 30) return { days, status: 'warning', label: autoRenew ? `Odnowienie za ${days} dni (auto)` : `Wygasa za ${days} dni`, tone: 'warn' };
  return { days, status: 'ok', label: `Ważna ${days} dni`, tone: 'ok' };
}

export function renewalCandidates(domains, { now = Date.now(), withinDays = 30 } = {}) {
  return (domains || []).map((domain) => ({ domain, state: renewalState(domain.expires_at, { autoRenew: !!domain.auto_renew, now }) }))
    .filter((item) => item.state.days !== null && item.state.days <= withinDays)
    .sort((a, b) => a.state.days - b.state.days);
}
