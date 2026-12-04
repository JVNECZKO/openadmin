// Maintenance window for panel updates. Pure helpers keep scheduling rules
// deterministic and testable; the UI gate lives in the update center.
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const DEFAULT_UPDATE_WINDOW = Object.freeze({ enabled: false, start: '02:00', end: '04:00', timezone: 'UTC' });

function validTimezone(timezone) {
  try { new Intl.DateTimeFormat('en-GB', { timeZone: timezone }).format(new Date()); return true; }
  catch { return false; }
}

export function normalizeUpdateWindow(input = {}) {
  const enabled = input.enabled === true || input.enabled === '1' || input.enabled === 'on';
  const start = String(input.start || DEFAULT_UPDATE_WINDOW.start).trim();
  const end = String(input.end || DEFAULT_UPDATE_WINDOW.end).trim();
  const timezone = String(input.timezone || DEFAULT_UPDATE_WINDOW.timezone).trim();
  if (!TIME.test(start) || !TIME.test(end)) return { ok: false, error: 'Godziny okna muszą mieć format HH:MM' };
  if (start === end) return { ok: false, error: 'Początek i koniec okna nie mogą być takie same' };
  if (!validTimezone(timezone)) return { ok: false, error: 'Nieprawidłowa strefa czasowa IANA' };
  return { ok: true, value: { enabled, start, end, timezone } };
}

function minutes(value) {
  const match = TIME.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
}

function localMinutes(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return hour * 60 + minute;
}

/** State of a daily maintenance window. A disabled window never blocks. */
export function updateWindowState(input, now = new Date()) {
  const normalized = normalizeUpdateWindow(input);
  if (!normalized.ok) return { ok: false, enabled: false, open: true, error: normalized.error };
  const window = normalized.value;
  if (!window.enabled) return { ok: true, enabled: false, open: true, window, label: 'Okno wyłączone — aktualizacja dozwolona' };
  const current = localMinutes(now, window.timezone);
  const start = minutes(window.start);
  const end = minutes(window.end);
  const open = start < end ? current >= start && current < end : current >= start || current < end;
  return {
    ok: true,
    enabled: true,
    open,
    window,
    label: open ? `Okno otwarte do ${window.end} (${window.timezone})` : `Poza oknem — następne otwarcie ${window.start} (${window.timezone})`,
  };
}
