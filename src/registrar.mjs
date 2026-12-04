// Registrar delegation updates (Porkbun and GoDaddy) for DNS failover.
import { all, setting, setSetting, audit } from './db.mjs';
import { encryptSecret, decryptSecret } from './secrets.mjs';
import { safeFetch } from './outbound.mjs';

const KEY = 'registrar_config';
const PROVIDERS = ['porkbun', 'godaddy'];

export function registrarConfig() {
  let raw = {};
  try { raw = JSON.parse(setting(KEY, '') || '{}') || {}; } catch { raw = {}; }
  return {
    provider: PROVIDERS.includes(raw.provider) ? raw.provider : 'porkbun',
    api_key: String(raw.api_key || ''),
    secret_set: !!raw.secret,
    auto_failover: !!raw.auto_failover,
    configured: !!raw.secret && !!raw.api_key,
  };
}

export function saveRegistrarConfig(input = {}, actor = 'admin') {
  const current = (() => { try { return JSON.parse(setting(KEY, '') || '{}') || {}; } catch { return {}; } })();
  const provider = PROVIDERS.includes(input.provider) ? input.provider : 'porkbun';
  const apiKey = String(input.api_key || current.api_key || '').trim();
  const secret = String(input.secret || '').trim() ? encryptSecret(String(input.secret).trim()) : current.secret;
  if (input.auto_failover && (!apiKey || !secret)) return { ok: false, error: 'Do automatycznego failoveru potrzebne są dane API rejestratora' };
  setSetting(KEY, JSON.stringify({ provider, api_key: apiKey, secret, auto_failover: !!input.auto_failover }));
  try { audit(actor, 'admin', 'registrar.configure', provider, ''); } catch { /* best effort */ }
  return { ok: true, provider, auto_failover: !!input.auto_failover };
}

function creds() {
  try {
    const raw = JSON.parse(setting(KEY, '') || '{}') || {};
    return { provider: PROVIDERS.includes(raw.provider) ? raw.provider : 'porkbun', apiKey: String(raw.api_key || ''), secret: decryptSecret(raw.secret || '') || '', auto_failover: !!raw.auto_failover };
  } catch { return { provider: 'porkbun', apiKey: '', secret: '', auto_failover: false }; }
}

export function normalizeNameservers(list) {
  const names = (Array.isArray(list) ? list : String(list || '').split(/[\s,]+/))
    .map((value) => String(value || '').trim().toLowerCase())
    .filter((value) => /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(value));
  return [...new Set(names)].slice(0, 4);
}

export async function updateRegistrarNs(domain, nameservers, { fetchImpl = safeFetch, config = null } = {}) {
  const host = String(domain || '').trim().toLowerCase();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(host)) return { ok: false, error: 'Nieprawidłowa domena' };
  const ns = normalizeNameservers(nameservers);
  if (ns.length < 2) return { ok: false, error: 'Rejestrator wymaga co najmniej dwóch nameserverów' };
  const c = config || creds();
  if (!c.apiKey || !c.secret) return { ok: false, error: 'Rejestrator nie jest skonfigurowany' };
  try {
    let response;
    if (c.provider === 'porkbun') {
      response = await fetchImpl(`https://api.porkbun.com/api/json/v3/domain/updateNs/${encodeURIComponent(host)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apikey: c.apiKey, secretapikey: c.secret, ns }), timeoutMs: 15000, maxBytes: 256 * 1024,
      });
    } else {
      response = await fetchImpl(`https://api.godaddy.com/v1/domains/${encodeURIComponent(host)}`, {
        method: 'PATCH', headers: { Authorization: `sso-key ${c.apiKey}:${c.secret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ nameServers: ns }), timeoutMs: 15000, maxBytes: 256 * 1024,
      });
    }
    const body = await response.text().catch(() => '');
    if (!response.ok) return { ok: false, error: `Rejestrator HTTP ${response.status}: ${body.slice(0, 160)}` };
    return { ok: true, provider: c.provider, domain: host, nameservers: ns };
  } catch (error) { return { ok: false, error: error.message || 'Rejestrator nie odpowiada' }; }
}

/** One failover action per domain; returns detailed results, never throws. */
export async function applyFailoverDelegation({ secondary, primaryNs = '', fetchImpl = safeFetch, domains = all('SELECT name FROM domains ORDER BY name').map((row) => row.name) } = {}) {
  const target = normalizeNameservers([secondary]);
  if (!target.length) return { ok: false, error: 'Brak zdrowego secondary do delegacji', results: [] };
  const ns = normalizeNameservers([target[0], primaryNs]);
  if (ns.length < 2) return { ok: false, error: 'Brak drugiego nameservera do delegacji', results: [] };
  const results = [];
  for (const domain of domains) results.push({ domain, ...(await updateRegistrarNs(domain, ns, { fetchImpl })) });
  return { ok: results.every((result) => result.ok), results, nameservers: ns };
}
