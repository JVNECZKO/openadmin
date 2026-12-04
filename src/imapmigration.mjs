// IMAP migration planning and transport preview.
import net from 'node:net';
import tls from 'node:tls';
import dns from 'node:dns/promises';

export function planImapMigration({ sourceHost = '', sourceUser = '', destination = '', ownedAddresses = [] } = {}) {
  const host = String(sourceHost).trim().toLowerCase();
  const user = String(sourceUser).trim().toLowerCase();
  const dest = String(destination).trim().toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return { ok: false, error: 'Nieprawidłowy host źródłowy' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(user)) return { ok: false, error: 'Nieprawidłowy adres źródłowy' };
  if (!ownedAddresses.map((value) => String(value).toLowerCase()).includes(dest)) return { ok: false, error: 'Skrzynka docelowa nie należy do konta' };
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return { ok: false, error: 'Host źródłowy nie może być lokalny' };
  return { ok: true, plan: { sourceHost: host, sourceUser: user, destination: dest, protocol: 'IMAP', tls: true } };
}

function probe(host, port, secure, timeout = 2500) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => { if (settled) return; settled = true; resolve(result); };
    const socket = secure
      ? tls.connect({ host, port, servername: host, rejectUnauthorized: true })
      : net.connect({ host, port });
    socket.setTimeout(timeout);
    socket.on('connect', () => {
      const banner = (chunk) => { const text = String(chunk || '').split('\n')[0].slice(0, 160); done({ ok: true, port, secure, banner: text }); socket.destroy(); };
      socket.once('data', banner);
    });
    socket.on('timeout', () => { socket.destroy(); done({ ok: false, port, error: 'timeout' }); });
    socket.on('error', (error) => done({ ok: false, port, error: error.code || error.message }));
  });
}

function privateIp(ip) {
  return /^(?:10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|0\.|::1$|fc|fd|fe80)/i.test(String(ip || ''));
}

export async function previewImapTransport(host) {
  let addresses = [];
  try { addresses = await dns.lookup(String(host), { all: true }); } catch { return { host, reachable: false, error: 'Nie można rozwiązać hosta źródłowego', imaps: { ok: false }, imap: { ok: false } }; }
  if (addresses.some((entry) => privateIp(entry.address))) return { host, reachable: false, error: 'Host źródłowy wskazuje adres prywatny — zablokowano SSRF', imaps: { ok: false }, imap: { ok: false } };
  const [imaps, imap] = await Promise.all([probe(host, 993, true), probe(host, 143, false)]);
  return { host, imaps, imap, reachable: imaps.ok || imap.ok, note: 'Sprawdzono tylko TCP/TLS i banner; dane logowania są weryfikowane dopiero przez imapsync.' };
}

export function migrationArgs(plan, { passwordFile = '', ssl = true } = {}) {
  if (!passwordFile) throw new Error('Brak pliku hasła dla imapsync');
  return ['--host1', plan.sourceHost, '--user1', plan.sourceUser, '--passfile1', String(passwordFile),
    '--host2', 'localhost', '--user2', plan.destination.split('@')[0], '--password2', '*',
    '--ssl1', ssl ? '1' : '0', '--syncinternaldates', '--no-modulesversion'];
}
