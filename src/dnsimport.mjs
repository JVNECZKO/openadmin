// DNS zone import adapters and a deterministic diff. Supports BIND text,
// Cloudflare API exports and Route53 list-resource-record-sets JSON.
import { parseZone } from './importer.mjs';
import { safeFetch } from './outbound.mjs';

export const SUPPORTED_TYPES = new Set(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'SRV', 'CAA', 'NS']);

export function normalizeName(name, domain) {
  let value = String(name || '').trim().replace(/\.$/, '');
  const zone = String(domain || '').trim().replace(/\.$/, '').toLowerCase();
  if (!value || value === '@') return '@';
  if (value.toLowerCase() === zone) return '@';
  if (value.toLowerCase().endsWith(`.${zone}`)) value = value.slice(0, -(zone.length + 1));
  value = value.replace(/\.$/, '');
  if (!value || value === '@') return '@';
  if (value.length > 253 || !/^[A-Za-z0-9_*.-]+$/.test(value) || value.split('.').includes('..')) throw new Error(`Nieprawidłowa nazwa rekordu: ${name}`);
  return value;
}

export function normalizeRecord(record, domain) {
  const type = String(record.type || '').toUpperCase();
  if (!SUPPORTED_TYPES.has(type)) return null;
  const name = normalizeName(record.name, domain);
  let value = String(record.value ?? '').trim();
  if (!value || value.length > 2048) throw new Error(`Nieprawidłowa wartość rekordu ${name} ${type}`);
  let priority = record.priority === undefined || record.priority === null || record.priority === '' ? null : Number(record.priority);
  if (priority !== null && (!Number.isInteger(priority) || priority < 0 || priority > 65535)) throw new Error(`Nieprawidłowy priorytet MX/SRV: ${record.priority}`);
  if (type === 'MX' && priority === null) {
    const match = /^(\d+)\s+(.+)$/.exec(value);
    if (match) { priority = Number(match[1]); value = match[2]; }
  }
  value = value.replace(/\.$/, '');
  return { name, type, value, priority, ttl: Math.max(60, Math.min(604800, Number(record.ttl) || 3600)) };
}

export function parseBindRecords(text, domain) {
  return parseZone(String(text || '')).map((record) => normalizeRecord(record, domain)).filter(Boolean);
}

export function recordsFromCloudflare(rows, domain) {
  return (Array.isArray(rows) ? rows : []).map((row) => normalizeRecord({
    name: row.name, type: row.type, value: row.content, priority: row.priority, ttl: row.ttl,
  }, domain)).filter(Boolean);
}

export function recordsFromRoute53(json, domain) {
  const sets = Array.isArray(json) ? json : json?.ResourceRecordSets;
  if (!Array.isArray(sets)) throw new Error('Oczekiwano JSON Route53 z ResourceRecordSets');
  const out = [];
  for (const set of sets) {
    if (set.AliasTarget) continue;
    const values = Array.isArray(set.ResourceRecords) ? set.ResourceRecords : [];
    for (const record of values) {
      const normalized = normalizeRecord({ name: set.Name, type: set.Type, value: record.Value, ttl: set.TTL }, domain);
      if (normalized) out.push(normalized);
    }
  }
  return out;
}

async function readJson(response) {
  try { return JSON.parse(response.body.toString('utf8')); }
  catch { throw new Error('Źródło zwróciło nieprawidłowy JSON'); }
}

export async function fetchCloudflareRecords({ token, domain, zoneId = '', fetchImpl = safeFetch }) {
  if (!/^[A-Za-z0-9_-]{20,}$/.test(String(token || ''))) throw new Error('Nieprawidłowy token Cloudflare');
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  let id = String(zoneId || '').trim();
  if (!id) {
    const lookup = await fetchImpl(`https://api.cloudflare.com/client/v4/zones?name=${encodeURIComponent(domain)}&per_page=50`, { headers, maxBytes: 2 * 1024 * 1024, timeoutMs: 20000 });
    const data = await readJson(lookup);
    if (!lookup.ok || !data.success || !data.result?.length) throw new Error(data.errors?.[0]?.message || 'Nie znaleziono strefy w Cloudflare');
    id = data.result[0].id;
  }
  const records = [];
  for (let page = 1; page <= 10; page++) {
    const response = await fetchImpl(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(id)}/dns_records?per_page=100&page=${page}`, { headers, maxBytes: 2 * 1024 * 1024, timeoutMs: 20000 });
    const data = await readJson(response);
    if (!response.ok || !data.success) throw new Error(data.errors?.[0]?.message || `Cloudflare HTTP ${response.status}`);
    records.push(...(data.result || []));
    const pages = Number(data.result_info?.total_pages || 1);
    if (page >= pages) break;
  }
  return recordsFromCloudflare(records, domain);
}

function group(records) {
  const map = new Map();
  for (const record of records) {
    const key = `${record.type}|${record.name}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(record);
  }
  return map;
}

function canonical(records) {
  return [...records].sort((a, b) => `${a.value}|${a.priority ?? ''}|${a.ttl}`.localeCompare(`${b.value}|${b.priority ?? ''}|${b.ttl}`));
}

export function diffRecords(existing = [], desired = []) {
  const current = group(existing);
  const wanted = group(desired);
  const keys = new Set([...current.keys(), ...wanted.keys()]);
  const rows = [];
  for (const key of [...keys].sort()) {
    const [type, name] = key.split('|');
    const before = canonical(current.get(key) || []);
    const after = canonical(wanted.get(key) || []);
    const beforeKey = JSON.stringify(before.map((r) => [r.value, r.priority, r.ttl]));
    const afterKey = JSON.stringify(after.map((r) => [r.value, r.priority, r.ttl]));
    if (beforeKey === afterKey) rows.push({ name, type, status: 'same', existing: before, desired: after });
    else if (!before.length) rows.push({ name, type, status: 'added', existing: before, desired: after });
    else if (!after.length) rows.push({ name, type, status: 'removed', existing: before, desired: after });
    else rows.push({ name, type, status: 'changed', existing: before, desired: after });
  }
  return {
    rows,
    counts: {
      same: rows.filter((row) => row.status === 'same').length,
      added: rows.filter((row) => row.status === 'added').length,
      changed: rows.filter((row) => row.status === 'changed').length,
      removed: rows.filter((row) => row.status === 'removed').length,
    },
  };
}
