// DNS cluster nodes: BIND transfer policy and zone replication over SSH.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { all, get, run, setting, setSetting, nowIso, audit } from './db.mjs';
import { encryptSecret, decryptSecret } from './secrets.mjs';
import { zoneDir, deployZones } from './dns.mjs';

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$|^(?:\d{1,3}\.){3}\d{1,3}$/i;
const USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;
const SAFE_DIR = /^\/[A-Za-z0-9._/-]{1,200}$/;

function safeAbsolutePath(value) {
  const pathValue = String(value || '');
  if (!pathValue.startsWith('/') || !/^\/[A-Za-z0-9._/-]+$/.test(pathValue)) return false;
  return !pathValue.split('/').some((segment) => segment === '..');
}

export function tsigState() {
  try {
    const raw = JSON.parse(setting('dns_tsig', '') || 'null') || {};
    return { name: String(raw.name || ''), algorithm: ['hmac-sha256', 'hmac-sha512', 'hmac-sha1'].includes(raw.algorithm) ? raw.algorithm : 'hmac-sha256', secret_set: !!raw.secret };
  } catch { return { name: '', algorithm: 'hmac-sha256', secret_set: false }; }
}

export function saveTsig(input = {}, actor = 'admin') {
  const name = String(input.name || '').trim();
  const algorithm = ['hmac-sha256', 'hmac-sha512', 'hmac-sha1'].includes(input.algorithm) ? input.algorithm : 'hmac-sha256';
  const incoming = String(input.secret || '').trim();
  if (!name && !incoming) { run("DELETE FROM settings WHERE key = 'dns_tsig'"); try { deployZones(); } catch { /* best effort */ } return { ok: true }; }
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(name)) return { ok: false, error: 'Nieprawidłowa nazwa klucza TSIG' };
  const existing = (() => { try { return JSON.parse(setting('dns_tsig', '') || 'null') || {}; } catch { return {}; } })();
  const secret = incoming ? encryptSecret(incoming) : existing.secret;
  if (!secret) return { ok: false, error: 'Podaj sekret TSIG (base64)' };
  setSetting('dns_tsig', JSON.stringify({ name, algorithm, secret }));
  try { deployZones(); } catch { /* configuration remains saved */ }
  try { audit(actor, 'admin', 'dns.tsig.save', name, ''); } catch { /* best effort */ }
  return { ok: true };
}

export function listNodes() {
  return all('SELECT * FROM dns_cluster_nodes ORDER BY id');
}

export function saveNode(input = {}, actor = 'admin') {
  const name = String(input.name || '').trim().slice(0, 80);
  const host = String(input.host || '').trim().toLowerCase();
  const sshUser = String(input.ssh_user || 'root').trim();
  const keyPath = String(input.key_path || '').trim();
  const remoteDir = String(input.remote_dir || '/var/named').trim();
  if (!name) return { ok: false, error: 'Nazwa jest wymagana' };
  if (!HOST.test(host)) return { ok: false, error: 'Nieprawidłowy host/IP węzła' };
  if (!USER.test(sshUser)) return { ok: false, error: 'Nieprawidłowy użytkownik SSH' };
  if (keyPath && (!safeAbsolutePath(keyPath) || !fs.existsSync(keyPath))) return { ok: false, error: 'Klucz SSH musi być istniejącą ścieżką bezwzględną bez spacji i ..' };
  if (!SAFE_DIR.test(remoteDir) || !safeAbsolutePath(remoteDir)) return { ok: false, error: 'Nieprawidłowy katalog zdalny (bez ..)' };
  let result;
  if (input.id) {
    result = run('UPDATE dns_cluster_nodes SET name=?,host=?,ssh_user=?,key_path=?,remote_dir=?,enabled=? WHERE id=?',
      name, host, sshUser, keyPath, remoteDir, input.enabled === '0' ? 0 : 1, Number(input.id));
  } else {
    result = run('INSERT INTO dns_cluster_nodes(name,host,ssh_user,key_path,remote_dir,enabled,created_at) VALUES(?,?,?,?,?,?,?)',
      name, host, sshUser, keyPath, remoteDir, 1, nowIso());
  }
  const peers = all('SELECT host FROM dns_cluster_nodes WHERE enabled = 1').map((row) => ({ host: row.host }));
  setSetting('dns_cluster_peers', JSON.stringify(peers));
  try { deployZones(); } catch { /* configuration remains saved */ }
  try { audit(actor, 'admin', 'dns.cluster.save', host, ''); } catch { /* best effort */ }
  return { ok: true, id: Number(input.id || result.lastInsertRowid) };
}

export function deleteNode(id, actor = 'admin') {
  const node = get('SELECT * FROM dns_cluster_nodes WHERE id = ?', Number(id));
  if (!node) return { ok: false, error: 'Nie znaleziono węzła' };
  run('DELETE FROM dns_cluster_nodes WHERE id = ?', node.id);
  const peers = all('SELECT host FROM dns_cluster_nodes WHERE enabled = 1').map((row) => ({ host: row.host }));
  setSetting('dns_cluster_peers', JSON.stringify(peers));
  try { deployZones(); } catch { /* best effort */ }
  try { audit(actor, 'admin', 'dns.cluster.delete', node.host, ''); } catch { /* best effort */ }
  return { ok: true };
}

function firstZone() {
  return get('SELECT name FROM domains ORDER BY name LIMIT 1')?.name || '';
}

export function testNode(node) {
  const domain = firstZone();
  if (!domain) return { ok: false, error: 'Brak strefy do sprawdzenia' };
  const dig = spawnSync('dig', ['+short', '+time=3', '+tries=1', 'SOA', domain, `@${node.host}`], { encoding: 'utf8', timeout: 6000 });
  const soa = (dig.stdout || '').trim();
  const ok = dig.status === 0 && !!soa;
  run('UPDATE dns_cluster_nodes SET last_test_at = ?, last_status = ? WHERE id = ?', nowIso(), ok ? `ok: ${soa.split('\n')[0].slice(0, 120)}` : `fail: ${(dig.stderr || 'brak SOA').trim().slice(0, 120)}`, node.id);
  return { ok, domain, output: soa || (dig.stderr || '').trim() };
}

export function syncNode(node) {
  if (!node.key_path || !fs.existsSync(node.key_path)) return { ok: false, error: 'Węzeł nie ma dostępnego klucza SSH' };
  writeSecondaryConf();
  const target = `${node.ssh_user}@${node.host}:${node.remote_dir.replace(/\/+$/, '')}/`;
  const ssh = `ssh -i ${node.key_path} -o BatchMode=yes -o StrictHostKeyChecking=accept-new`;
  const rsync = spawnSync('rsync', ['-az', '--delete', '-e', ssh, `${zoneDir()}/`, target], { encoding: 'utf8', timeout: 120000 });
  if (rsync.status !== 0) {
    const output = (rsync.stderr || rsync.stdout || 'rsync failed').trim().slice(0, 500);
    run('UPDATE dns_cluster_nodes SET last_test_at = ?, last_status = ? WHERE id = ?', nowIso(), `sync fail: ${output.slice(0, 120)}`, node.id);
    return { ok: false, error: output };
  }
  const reload = spawnSync('ssh', ['-i', node.key_path, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', `${node.ssh_user}@${node.host}`, 'rndc', 'reload'], { encoding: 'utf8', timeout: 30000 });
  const ok = reload.status === 0;
  run('UPDATE dns_cluster_nodes SET last_test_at = ?, last_status = ? WHERE id = ?', nowIso(), ok ? 'sync ok' : `sync reload fail: ${(reload.stderr || '').trim().slice(0, 100)}`, node.id);
  return ok ? { ok: true, output: 'Zone files copied; remote rndc reload succeeded' } : { ok: false, error: (reload.stderr || 'remote rndc reload failed').trim() };
}

export function renderSecondaryConf({ primaryIp = setting('server_ip', '127.0.0.1'), dir = '/var/named', domains = all('SELECT name FROM domains ORDER BY name').map((row) => row.name), tsig = null } = {}) {
  const key = tsig || (() => {
    try {
      const raw = JSON.parse(setting('dns_tsig', '') || 'null');
      if (!raw?.name) return null;
      return { name: raw.name, algorithm: raw.algorithm || 'hmac-sha256', secret: decryptSecret(raw.secret || '') };
    } catch { return null; }
  })();
  const keyStanza = key?.secret ? `key "${key.name}" {\n    algorithm ${key.algorithm};\n    secret "${key.secret}";\n};\n\n` : '';
  const zones = domains.map((name) => `zone "${name}" {\n    type slave;\n    masters { ${primaryIp}; };\n    file "${path.join(dir, `${name}.db`)}";\n    allow-notify { ${primaryIp}; };${key?.secret ? `\n    allow-transfer { key "${key.name}"; };` : ''}\n};`).join('\n');
  return `// Generated by OpenAdmin — secondary BIND configuration\n// Include this file from the secondary named.conf.\n${keyStanza}${zones}\n`;
}

export function writeSecondaryConf() {
  const file = path.join(zoneDir(), 'named.conf.openadmin-secondary');
  fs.writeFileSync(file, renderSecondaryConf({ dir: '/var/named' }), { mode: 0o640 });
  return file;
}

export function clusterState() {
  const nodes = listNodes();
  return {
    nodes,
    primary: setting('server_name', 'localhost'),
    transferConfigured: (() => { try { return JSON.parse(setting('dns_cluster_peers', '[]')).length; } catch { return 0; } })(),
    reachable: nodes.filter((node) => String(node.last_status || '').startsWith('ok')).length,
    mode: nodes.length ? 'primary-with-secondaries' : 'standalone',
  };
}
