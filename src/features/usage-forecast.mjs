// Admin capacity forecast and weekly operational digest.
import { all } from '../db.mjs';
import { limitsFor } from '../auth.mjs';
import { usageSeries } from '../core/access.mjs';
import { formatBytes } from '../util.mjs';
import { html as h } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert, emptyState } from '../ui/components.mjs';
import { forecastAccount, daysLabel, digestText } from '../usageforecast.mjs';
import { addNotification } from '../notifications.mjs';

const A = '/admin/usage-forecast';

function rowsForUsers() {
  const users = all("SELECT id, username, package FROM users WHERE level = 'user' ORDER BY username");
  return users.map((user) => {
    const limits = limitsFor(user);
    const series = usageSeries(user.username, 30);
    const forecast = forecastAccount({
      series,
      diskLimitMB: limits.disk_mb,
      bandwidthLimitMB: limits.bandwidth_mb,
    });
    return {
      username: user.username,
      package: user.package,
      rows: series.length,
      diskUsed: forecast.disk.used,
      diskLimit: forecast.disk.limit,
      diskPct: forecast.disk.percent,
      bandwidthUsed: forecast.bandwidth.used,
      bandwidthLimit: forecast.bandwidth.limit,
      bandwidthPct: forecast.bandwidth.percent,
      diskDays: forecast.disk.daysLeft,
      bandwidthDays: forecast.bandwidth.daysLeft,
      severity: forecast.severity,
      atRisk: forecast.atRisk,
      forecast,
    };
  });
}

function riskBadge(severity) {
  const map = { critical: ['krytyczne', 'danger'], high: ['wysokie', 'danger'], watch: ['obserwuj', 'warn'], ok: ['niskie', 'ok'], unlimited: ['bez limitu', 'muted'] };
  return badge(map[severity]?.[0] || severity, map[severity]?.[1] || 'muted');
}

function capacityBody(rows) {
  const risky = rows.filter((row) => row.atRisk);
  return h`
    ${risky.length ? alert(`Prognoza: ${risky.length} kont może wyczerpać limit. Sprawdź dysk i transfer przed końcem okresu.`, risky.some((row) => row.severity === 'critical') ? 'danger' : 'warn') : alert('Żadne konto nie zbliża się do limitu na podstawie ostatnich 7 dni.', 'ok')}
    ${rows.length ? table({
      columns: [
        { label: 'Konto', render: (r) => h`<span class="cell-strong">${r.username}</span><span class="cell-sub">${r.package || 'default'} · ${r.rows} dni pomiaru</span>` },
        { label: 'Dysk', render: (r) => h`<span>${formatBytes(r.diskUsed)}</span><span class="cell-sub">${r.diskPct}% limitu</span>` },
        { label: 'Transfer', render: (r) => h`<span>${formatBytes(r.bandwidthUsed)}</span><span class="cell-sub">${r.bandwidthPct}% limitu</span>` },
        { label: 'Do limitu', render: (r) => h`<span class="small">Dysk: ${daysLabel(r.diskDays)}<br>Transfer: ${daysLabel(r.bandwidthDays)}</span>` },
        { label: 'Ryzyko', render: (r) => riskBadge(r.severity) },
      ],
      rows,
      empty: 'Brak kont użytkowników.',
    }) : emptyState('Brak kont użytkowników do prognozowania.')}`;
}

export function register(router) {
  router.get(A, (ctx) => {
    const rows = rowsForUsers();
    const digest = digestText(rows);
    const body = h`
      ${card('Prognoza limitów', capacityBody(rows), { sub: 'Średnia z 7 dni; dysk według przyrostu, transfer według dziennego zużycia' })}
      ${card('Tygodniowy raport', h`<p class="small muted">Raport gotowy do wysłania administratorowi. Automatyczne wysyłanie nie jest włączone w tej wersji — użyj przycisku, aby zapisać digest w powiadomieniach.</p>
        <pre class="code-block small">${digest}</pre>
        <form method="post" action="${A}/digest" class="inline mt-12"><input type="hidden" name="_csrf" value="${ctx.csrf}"><button class="btn btn-primary" type="submit">Wyślij digest do powiadomień</button></form>`)}
    `;
    return page(ctx, { title: 'Prognoza limitów', subtitle: `Tygodniowy raport pojemności · ${new Date().toLocaleDateString('pl-PL')}`, body });
  });

  router.post(`${A}/digest`, (ctx) => {
    const rows = rowsForUsers();
    const risky = rows.filter((row) => row.atRisk);
    addNotification({
      userId: ctx.user.id,
      level: risky.some((row) => row.severity === 'critical') ? 'danger' : risky.length ? 'warn' : 'info',
      title: 'Tygodniowy raport pojemności',
      body: digestText(rows).slice(0, 1800),
      link: A,
      event: 'quota',
      dedupeKey: 'capacity.weekly',
      dedupeWindowMs: 6 * 86400000,
    });
    return ctx.redirect(`${A}?flash=${encodeURIComponent('Digest zapisany w powiadomieniach')}`);
  });
}
