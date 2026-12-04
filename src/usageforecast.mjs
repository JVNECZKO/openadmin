// Usage forecasting and weekly capacity digest helpers.
const DAY = 86400000;

function finite(value) { return Number.isFinite(Number(value)) ? Number(value) : 0; }

function average(values) {
  const list = values.map(finite).filter((value) => value >= 0);
  return list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : 0;
}

function riskFor(percent, projectedPercent) {
  if (percent >= 100 || projectedPercent >= 100) return 'critical';
  if (percent >= 85 || projectedPercent >= 85) return 'high';
  if (percent >= 70 || projectedPercent >= 70) return 'watch';
  return 'ok';
}

/**
 * Forecast one quota from current usage plus daily history.
 * `limit=0` means unlimited. `daysLeft` is null when growth is flat/negative.
 */
export function forecastQuota({ used, limit, history = [], horizonDays = 30, projectMode = 'additive' } = {}) {
  const current = Math.max(0, finite(used));
  const max = Math.max(0, finite(limit));
  const values = history.map(finite).filter((value) => value >= 0);
  const recent = values.slice(-7);
  const daily = average(recent);
  const projected = projectMode === 'rate' ? daily * horizonDays : current + daily * horizonDays;
  const percent = max > 0 ? Math.round((current / max) * 1000) / 10 : 0;
  const projectedPercent = max > 0 ? Math.round((projected / max) * 1000) / 10 : 0;
  let daysLeft = null;
  if (max > 0 && daily > 0) daysLeft = Math.max(0, Math.ceil((max - current) / daily));
  return { used: current, limit: max, percent, daily, projected, projectedPercent, daysLeft, risk: max > 0 ? riskFor(percent, projectedPercent) : 'unlimited' };
}

/** Build disk/bandwidth forecasts from a usage series ordered oldest→newest. */
export function forecastAccount({ series = [], diskLimitMB = 0, bandwidthLimitMB = 0 } = {}) {
  const rows = Array.isArray(series) ? series : [];
  const latest = rows[rows.length - 1] || {};
  const diskDeltas = rows.slice(1).map((row, index) => finite(row.disk_mb) - finite(rows[index].disk_mb));
  const disk = forecastQuota({ used: latest.disk_mb, limit: diskLimitMB, history: diskDeltas, horizonDays: 30 });
  const bandwidth30 = rows.slice(-30).reduce((sum, row) => sum + finite(row.bandwidth_mb), 0);
  const bandwidth = forecastQuota({ used: bandwidth30, limit: bandwidthLimitMB, history: rows.map((row) => row.bandwidth_mb), horizonDays: 30, projectMode: 'rate' });
  const risks = [disk.risk, bandwidth.risk].filter((risk) => ['critical', 'high', 'watch'].includes(risk));
  const severity = risks.includes('critical') ? 'critical' : risks.includes('high') ? 'high' : risks.includes('watch') ? 'watch' : 'ok';
  return { disk, bandwidth, severity, atRisk: severity !== 'ok' };
}

export function daysLabel(days) {
  if (days === null || days === undefined) return 'brak trendu';
  if (days <= 0) return 'limit już osiągnięty';
  return `~${days} dni`;
}

export function digestText(rows, { generatedAt = new Date() } = {}) {
  const risky = rows.filter((row) => row.atRisk);
  const lines = [
    `Tygodniowy raport pojemności OpenAdmin — ${generatedAt.toISOString().slice(0, 10)}`,
    `Konta: ${rows.length}, zagrożone: ${risky.length}`,
  ];
  for (const row of risky.sort((a, b) => (a.disk.percent + a.bandwidth.percent) < (b.disk.percent + b.bandwidth.percent) ? 1 : -1)) {
    const parts = [];
    if (row.disk.risk !== 'ok' && row.disk.risk !== 'unlimited') parts.push(`dysk ${row.disk.percent}% (${daysLabel(row.disk.daysLeft)})`);
    if (row.bandwidth.risk !== 'ok' && row.bandwidth.risk !== 'unlimited') parts.push(`transfer ${row.bandwidth.percent}% (${daysLabel(row.bandwidth.daysLeft)})`);
    lines.push(`- ${row.username}: ${parts.join(', ') || 'blisko limitu'}`);
  }
  if (!risky.length) lines.push('Brak kont zagrożonych wyczerpaniem limitów.');
  return lines.join('\n');
}

export { DAY };
