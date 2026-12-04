// RDAP domain status for transfer readiness. Public data only; no EPP secrets.
import { safeFetch } from './outbound.mjs';

const TRANSFER_BLOCKERS = ['clientTransferProhibited', 'serverTransferProhibited', 'pendingTransfer', 'redemptionPeriod', 'pendingDelete'];

export function parseRdap(json) {
  const statuses = Array.isArray(json?.status) ? json.status.map(String) : [];
  const events = Array.isArray(json?.events) ? json.events : [];
  const eventDate = (action) => events.find((event) => String(event.eventAction).toLowerCase() === action)?.eventDate || null;
  const entities = Array.isArray(json?.entities) ? json.entities : [];
  const registrar = entities
    .map((entity) => {
      const roles = Array.isArray(entity.roles) ? entity.roles : [];
      if (!roles.includes('registrar')) return null;
      const vcard = entity.vcardArray?.[1] || [];
      const fn = vcard.find((entry) => entry[0] === 'fn')?.[3];
      return fn ? String(fn) : (entity.handle ? String(entity.handle) : '');
    })
    .filter(Boolean)[0] || '';
  return {
    domain: String(json?.ldhName || '').toLowerCase(),
    statuses,
    registrar,
    expiration: eventDate('expiration'),
    lastChanged: eventDate('last changed'),
    transferLocked: statuses.some((status) => status.toLowerCase().includes('transferprohibited')),
    pendingTransfer: statuses.some((status) => status.toLowerCase() === 'pendingtransfer'),
    blockers: statuses.filter((status) => TRANSFER_BLOCKERS.includes(status)),
    ready: !statuses.some((status) => TRANSFER_BLOCKERS.includes(status)),
  };
}

export async function fetchDomainStatus(domain, { fetchImpl = safeFetch } = {}) {
  const host = String(domain || '').trim().toLowerCase();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(host)) return { ok: false, error: 'Nieprawidłowa domena' };
  try {
    const response = await fetchImpl(`https://rdap.org/domain/${encodeURIComponent(host)}`, { timeoutMs: 12000, maxBytes: 2 * 1024 * 1024, headers: { Accept: 'application/rdap+json' } });
    if (!response.ok) return { ok: false, error: `RDAP HTTP ${response.status}` };
    const json = JSON.parse(response.body.toString('utf8'));
    const result = parseRdap(json);
    if (result.domain && result.domain !== host) return { ok: false, error: 'RDAP zwrócił inną domenę' };
    return { ok: true, ...result, checkedAt: new Date().toISOString() };
  } catch (error) { return { ok: false, error: error.message || 'RDAP nie odpowiada' }; }
}
