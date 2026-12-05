// Disaster-recovery exercise register.
import { all, run, nowIso } from './db.mjs';

export function recordDrExercise({ runId, filename = '', ok = false, verified = false, entries = 0, error = '', actor = 'system' } = {}) {
  const r = run('INSERT INTO dr_exercises(run_id,filename,ok,verified,entries,error,actor,created_at) VALUES(?,?,?,?,?,?,?,?)',
    Number(runId) || null, String(filename || '').slice(0, 300), ok ? 1 : 0, verified ? 1 : 0, Number(entries) || 0, String(error || '').slice(0, 500), String(actor || 'system'), nowIso());
  run('DELETE FROM dr_exercises WHERE id NOT IN (SELECT id FROM dr_exercises ORDER BY id DESC LIMIT 500)');
  return { ok: true, id: Number(r.lastInsertRowid) };
}

export function drHistory(limit = 20) {
  return all('SELECT * FROM dr_exercises ORDER BY id DESC LIMIT ?', Math.max(1, Math.min(100, Number(limit) || 20)));
}

export function drStatus({ now = Date.now(), maxAgeDays = 90 } = {}) {
  const last = drHistory(1)[0] || null;
  const ageDays = last ? Math.floor((now - new Date(last.created_at).getTime()) / 86400000) : null;
  return {
    last,
    lastAt: last?.created_at || null,
    ageDays,
    due: !last || ageDays > maxAgeDays,
    maxAgeDays,
    lastOk: last ? !!last.ok && !!last.verified : false,
  };
}


export function drCsv(rows = drHistory(100)) {
  const escape = (value) => {
    const text = String(value ?? '');
    return `"${(/^[\t\r\n ]*[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  };
  return ['id,run_id,filename,ok,verified,entries,error,actor,created_at', ...rows.map((row) => [row.id, row.run_id, row.filename, row.ok, row.verified, row.entries, row.error, row.actor, row.created_at].map(escape).join(','))].join('\n') + '\n';
}
