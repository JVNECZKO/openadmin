// 3-2-1 backup readiness: three copies, two media, one offsite, plus a recent
// non-destructive restore test. Pure evaluation keeps the policy testable.
const HOUR = 3600000;

function privateHost(host) {
  const value = String(host || '').toLowerCase();
  return !value || value === 'localhost' || value === '127.0.0.1' || value === '::1'
    || /^(?:10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(value);
}

export function evaluateBackupReadiness({ runs = [], servers = [], restoreTest = null, localExists = true, now = Date.now(), freshnessHours = 48 } = {}) {
  const complete = (runs || []).filter((run) => run && ['complete', 'succeeded', 'ok'].includes(String(run.status)));
  const latest = complete[0] || null;
  const recent = latest ? complete.filter((run) => {
    const stamp = new Date(run.finished_at || run.started_at || run.created_at || 0).getTime();
    return Number.isFinite(stamp) && now - stamp <= 7 * 24 * HOUR;
  }) : [];
  const byId = new Map((servers || []).filter((server) => server && server.enabled !== 0).map((server) => [Number(server.id), server]));
  const remote = [...new Set(recent.map((run) => Number(run.server_id)).filter((id) => id && byId.has(id)))].map((id) => byId.get(id));
  const copies = (localExists && latest ? 1 : 0) + remote.length;
  const media = new Set(['local']);
  for (const server of remote) media.add(server.type);
  const offsite = remote.filter((server) => ['sftp', 's3'].includes(server.type) && !privateHost(server.host)).length;
  const latestAt = latest ? new Date(latest.finished_at || latest.started_at || latest.created_at || 0).getTime() : 0;
  const fresh = !!latest && Number.isFinite(latestAt) && now - latestAt <= freshnessHours * HOUR;
  const tested = !!(restoreTest && restoreTest.ok && restoreTest.verified && latest && Number(restoreTest.runId) === Number(latest.id));
  const requirements = [
    { key: 'copies', label: '3 kopie', ok: copies >= 3, detail: `${copies}/3 niezależnych lokalizacji` },
    { key: 'media', label: '2 nośniki', ok: media.size >= 2, detail: [...media].join(', ') || 'brak' },
    { key: 'offsite', label: '1 kopia offsite', ok: offsite >= 1, detail: offsite ? `${offsite} zdalna lokalizacja` : 'brak SFTP/S3 poza siecią lokalną' },
    { key: 'fresh', label: 'Świeży backup', ok: fresh, detail: latest ? `ostatni ${latest.finished_at || latest.started_at || '—'}` : 'brak zakończonego backupu' },
    { key: 'restore', label: 'Test przywracania', ok: tested, detail: restoreTest?.at ? `test ${restoreTest.at} (run #${restoreTest.runId})` : 'brak testu dla najnowszej kopii' },
  ];
  const passed = requirements.filter((item) => item.ok).length;
  return {
    ready: passed === requirements.length,
    score: Math.round((passed / requirements.length) * 100),
    copies,
    media: [...media],
    offsite,
    latest,
    fresh,
    tested,
    requirements,
  };
}
