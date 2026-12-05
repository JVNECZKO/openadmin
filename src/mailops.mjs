// Mail Operations Center: queue, delivery events, address diagnostics,
// filters, routing, remote SMTP and deliverability settings.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { config } from './config.mjs';
import { all, get, run, nowIso, setting, audit } from './db.mjs';
import { getJson, setJson } from './json.mjs';
import { which, sh, isRoot, readManaged, writeManaged, backupFile, serviceReload } from './sys.mjs';
import { encryptSecret, decryptSecret } from './secrets.mjs';

export function eximBin() {
  return which('exim4') || which('exim') || '';
}

/**
 * Strip Exim log syntax and return a real mailbox address, or null. Never
 * returns `''`, `':'`, a local delivery path or an `undefined` placeholder,
 * because callers render these values directly.
 */
export function normalizeAddress(value) {
  if (value === null || value === undefined) return null;
  let text = String(value).trim();
  if (!text) return null;
  const angle = /<([^<>]*)>/.exec(text);
  if (angle) text = angle[1].trim();
  text = text.replace(/^[<"'([]+|[>"')\]]+$/g, '').trim();
  text = text.replace(/[,;:]+$/, '').trim();
  if (!text || text === ':' || text === '<>' || text === 'null' || text === 'undefined') return null;
  if (/[/\\]/.test(text)) return null; // /var/mail/mail is a delivery path, not an address
  if (/[=<>"\s]/.test(text)) return null; // R=..., T=..., id=..., angle syntax
  if (text.split('@').length !== 2) return null;
  if (!/^[^@<>:\s]+@[^@<>:\s]+$/.test(text)) return null;
  return text;
}

/** Extract every plausible address from a log payload, preserving order. */
export function extractAddresses(value) {
  const text = String(value ?? '');
  const found = [];
  const push = (candidate) => {
    const address = normalizeAddress(candidate);
    if (address && !found.includes(address)) found.push(address);
  };
  for (const match of text.matchAll(/<([^<>]*)>/g)) push(match[1]);
  for (const token of text.split(/[\s,;]+/)) push(token);
  return found;
}

/**
 * Parse one Exim mainlog line into envelope fields. Fixtures cover received,
 * bounce (`<>`), local delivery, retry/deferred and empty-sender rows.
 */
export function parseEximLine(line) {
  const raw = String(line ?? '').trim();
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:[.,]\d+)?\s+(\S+)\s+(<=|=>|==|\*\*|->|>>)\s*(.*)$/.exec(raw);
  if (!match) return null;
  const [, date, time, messageId, marker, rest] = match;
  const payload = rest.trim();
  const addresses = extractAddresses(payload);
  const fromMatch = /(?:^|\s)from\s+(?:<([^>]*)>|(\S+))/i.exec(payload);
  const forMatch = /(?:^|\s)for\s+(?:<([^>]*)>|(\S+))/i.exec(payload);
  const bounce = marker === '<=' && /(?:^|\s)<>/.test(payload);
  const pathMatch = /(?:^|\s)(\/[^\s<>]+)/.exec(payload);
  const transport = /(?:^|\s)T=(\S+)/.exec(payload)?.[1] || null;
  const router = /(?:^|\s)R=(\S+)/.exec(payload)?.[1] || null;
  const localDelivery = !!pathMatch
    || /(?:^|\s)(?:R|T)=(?:local|maildir|dovecot|openadmin|lmtp)/i.test(payload);
  const retry = marker === '==' || /\b(?:defer|deferred|retry|timed out|try again)\b/i.test(payload);
  const status = marker === '<='
    ? 'received'
    : marker === '**'
      ? 'failed'
      : marker === '=='
        ? 'deferred'
        : marker === '->' || marker === '>>'
          ? 'relayed'
          : 'delivered';

  let sender = null;
  let recipient = null;
  if (marker === '<=') {
    sender = normalizeAddress(fromMatch?.[1] || fromMatch?.[2]) || (bounce ? null : (addresses[0] || null));
    recipient = normalizeAddress(forMatch?.[1] || forMatch?.[2])
      || (addresses.length > 1 ? addresses[addresses.length - 1] : null);
    if (bounce) sender = null;
  } else {
    recipient = normalizeAddress(forMatch?.[1] || forMatch?.[2]) || (addresses[0] || null);
  }

  const primary = recipient || sender || '';
  const domain = primary.includes('@') && primary.split('@').length === 2 ? primary.split('@')[1] : '';
  return {
    timestamp: `${date} ${time}`,
    createdAt: `${date}T${time}Z`,
    messageId,
    marker,
    status,
    sender,
    recipient,
    domain,
    bounce,
    localDelivery,
    deliveryPath: pathMatch?.[1] || null,
    retry,
    transport,
    router,
    reason: payload.slice(0, 400),
    addressParse: bounce ? 'bounce' : recipient || sender ? 'ok' : 'unparsed',
    raw,
  };
}

/** Parse one `exim -bp` summary line without pretending paths are addresses. */
export function parseEximQueueLine(line) {
  const raw = String(line ?? '').trim();
  const match = /^\s*(\S+)\s+(\S+)\s+(\S{6,})\s+(.*)$/.exec(raw);
  if (!match) return null;
  const rest = match[4];
  const sender = normalizeAddress(/<([^>]+)>/.exec(rest)?.[1]) || null;
  const marker = /(\*\*|==|=>|->)\s*(.+?)(?::\s*(.*))?$/.exec(rest);
  const addresses = extractAddresses(rest).filter((address) => address !== sender);
  const recipient = normalizeAddress(marker?.[2]) || addresses[0] || null;
  return {
    id: match[3],
    age: match[1],
    size: match[2],
    sender,
    recipient,
    status: marker?.[1] === '**' ? 'failed' : marker?.[1] === '==' ? 'deferred' : marker?.[1] === '=>' ? 'delivered' : 'queued',
    reason: marker?.[3]?.trim() || '',
    raw,
  };
}

export function queueList() {
  if (config.provider === 'linux' && eximBin()) {
    const r = sh(eximBin(), ['-bp'], { timeout: 20000 });
    if (r.ok) {
      const rows = [];
      for (const line of r.stdout.split('\n')) {
        const row = parseEximQueueLine(line);
        if (row) rows.push(row);
      }
      if (rows.length) return { ok: true, simulated: false, rows };
    }
  }
  const rows = all('SELECT * FROM mail_queue ORDER BY id DESC LIMIT 100').map((r) => ({
    id: String(r.id),
    age: r.created_at,
    size: '—',
    sender: normalizeAddress(r.sender),
    recipient: normalizeAddress(r.recipient),
    status: r.status || 'queued',
    reason: r.error || '',
    db: true,
  }));
  return { ok: true, simulated: config.provider !== 'linux', rows };
}

export function queueAction(id, action) {
  if (action === 'retry' && config.provider === 'linux' && eximBin()) {
    const r = sh(eximBin(), ['-M', id], { timeout: 30000 });
    return { ok: r.ok, output: r.stdout || r.stderr || (r.ok ? 'Message retried' : 'Retry failed') };
  }
  if (action === 'delete' && config.provider === 'linux' && eximBin()) {
    const r = sh(eximBin(), ['-Mrm', id], { timeout: 30000 });
    return { ok: r.ok, output: r.stdout || r.stderr || (r.ok ? 'Message removed' : 'Remove failed') };
  }
  const row = get('SELECT * FROM mail_queue WHERE id = ?', Number(id));
  if (!row) return { ok: false, error: 'Not found' };
  if (action === 'delete') run('DELETE FROM mail_queue WHERE id = ?', row.id);
  else run("UPDATE mail_queue SET status = 'queued', attempts = attempts + 1 WHERE id = ?", row.id);
  return { ok: true, simulated: true, output: `Queue ${action} simulated` };
}

function logPath() {
  for (const p of ['/var/log/exim4/mainlog', '/var/log/exim/mainlog', '/var/log/mail.log']) if (fs.existsSync(p)) return p;
  return '';
}

export function syncMailEvents({ maxLines = 2000, logFile = null } = {}) {
  const file = logFile || (config.provider === 'linux' ? logPath() : '');
  if (!file) return { ok: true, inserted: 0, output: 'Brak logu Exima (sandbox lub inny MTA)' };
  let text = '';
  try {
    const stat = fs.statSync(file);
    const size = Math.min(stat.size, 4 * 1024 * 1024);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size);
    fs.readSync(fd, buf, 0, size, Math.max(0, stat.size - size));
    fs.closeSync(fd);
    text = buf.toString('utf8');
  } catch (e) { return { ok: false, error: e.message, inserted: 0 }; }
  const lines = text.split('\n').filter(Boolean).slice(-maxLines);
  let inserted = 0;
  let unparsed = 0;
  for (const line of lines) {
    const parsed = parseEximLine(line);
    if (!parsed) continue;
    if (get('SELECT id FROM mail_events WHERE raw = ? LIMIT 1', line)) continue;
    if (parsed.addressParse === 'unparsed') unparsed++;
    const reason = parsed.addressParse === 'unparsed'
      ? `Nie udało się sparsować adresu: ${parsed.reason}`.slice(0, 400)
      : parsed.reason;
    run('INSERT INTO mail_events(message_id, domain, sender, recipient, status, reason, raw, created_at) VALUES(?,?,?,?,?,?,?,?)',
      parsed.messageId,
      parsed.domain || '',
      parsed.status === 'received' ? parsed.sender : null,
      parsed.recipient,
      parsed.status,
      reason,
      line,
      parsed.createdAt);
    inserted++;
  }
  return { ok: true, inserted, unparsed, output: `${inserted} new event(s)${unparsed ? `, ${unparsed} unparsed address(es)` : ''}` };
}

function digAt(name, type, server) {
  const args = ['+short', '+time=2', '+tries=1', type, name, ...(server ? [`@${server}`] : [])];
  const r = spawnSync('dig', args, { encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? r.stdout.trim().split('\n').filter(Boolean) : [];
}

function dig(name, type) {
  const local = config.provider === 'linux' ? digAt(name, type, '127.0.0.1') : [];
  return local.length ? local : digAt(name, type, null);
}

function port(host, p, timeout = 2500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port: p });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeout, () => done(false));
    socket.on('connect', () => done(true));
    socket.on('error', () => done(false));
  });
}


/**
 * Assess SPF, DKIM and DMARC from already-resolved TXT records. Keeping this
 * pure makes the deliverability rules testable without DNS or a live server.
 */
export function buildDeliveryTrend(rows = [], { days = 30, now = Date.now() } = {}) {
  const count = Math.max(1, Math.min(90, Number(days) || 30));
  const byDay = new Map();
  for (const row of rows || []) {
    const day = String(row.day || row.created_at || '').slice(0, 10);
    if (!day) continue;
    const entry = byDay.get(day) || { delivered: 0, failed: 0, deferred: 0 };
    if (['delivered', 'failed', 'deferred'].includes(row.status)) entry[row.status] += Number(row.count) || 1;
    byDay.set(day, entry);
  }
  const out = [];
  for (let i = count - 1; i >= 0; i--) {
    const day = new Date(now - i * 86400000).toISOString().slice(0, 10);
    const entry = byDay.get(day) || { delivered: 0, failed: 0, deferred: 0 };
    const total = entry.delivered + entry.failed + entry.deferred;
    out.push({ day, ...entry, total, failure_rate: total ? Math.round((entry.failed / total) * 1000) / 10 : null });
  }
  return out;
}

export function deliveryTrend(domain, { days = 30 } = {}) {
  const since = new Date(Date.now() - (Math.max(1, Math.min(90, Number(days) || 30)) - 1) * 86400000).toISOString().slice(0, 10);
  const rows = all(`SELECT substr(created_at,1,10) day, status, COUNT(*) count FROM mail_events
    WHERE domain = ? AND substr(created_at,1,10) >= ? GROUP BY day, status ORDER BY day`, String(domain || '').trim().toLowerCase(), since);
  return buildDeliveryTrend(rows, { days });
}

export function recordMailAuth(result) {
  if (!result?.ok || !result.email) return null;
  const domain = String(result.email).split('@')[1];
  const byId = Object.fromEntries((result.checks || []).map((check) => [check.id, check]));
  const r = run('INSERT INTO mail_auth_history(domain,score,grade,spf,dkim,dmarc,checked_at) VALUES(?,?,?,?,?,?,?)',
    domain, Number(result.score) || 0, String(result.grade || ''), byId.spf?.ok ? 1 : 0, byId.dkim?.ok ? 1 : 0, byId.dmarc?.ok ? 1 : 0, nowIso());
  run('DELETE FROM mail_auth_history WHERE domain = ? AND id NOT IN (SELECT id FROM mail_auth_history WHERE domain = ? ORDER BY id DESC LIMIT 200)', domain, domain);
  return Number(r.lastInsertRowid);
}

export function mailAuthHistory(domain, limit = 20) {
  if (!domain) return all('SELECT * FROM mail_auth_history ORDER BY id DESC LIMIT ?', Math.max(1, Math.min(100, Number(limit) || 20)));
  return all('SELECT * FROM mail_auth_history WHERE domain = ? ORDER BY id DESC LIMIT ?', String(domain), Math.max(1, Math.min(100, Number(limit) || 20)));
}

export function assessMailAuthentication(domain, { spfRecords = [], dkimRecords = [], dmarcRecords = [] } = {}) {
  const checks = [];
  const recommendations = [];
  const add = (id, label, ok, detail, hint = '') => checks.push({ id, label, ok, detail, hint });
  const txt = (values) => (Array.isArray(values) ? values : []).map((v) => String(v || '').replace(/^"|"$/g, ''));
  const spf = txt(spfRecords).filter((v) => /^v=spf1(?:\s|$)/i.test(v));
  if (!spf.length) {
    add('spf', 'SPF', false, 'Brak rekordu SPF', 'Dodaj TXT: v=spf1 a mx ~all');
    recommendations.push('Dodaj rekord SPF z mechanizmami wysyłających serwerów.');
  } else if (spf.length > 1) {
    add('spf', 'SPF', false, `Znaleziono ${spf.length} rekordy SPF — tylko jeden jest dozwolony`, 'Scal mechanizmy do jednego rekordu TXT.');
    recommendations.push('Scal wiele rekordów SPF w jeden; wiele rekordów powoduje permerror.');
  } else {
    const value = spf[0];
    const hasAll = /\s(?:[-~+?]?all)(?:\s|$)/i.test(value);
    const strict = /\s-all(?:\s|$)/i.test(value);
    const soft = /\s~all(?:\s|$)/i.test(value);
    add('spf', 'SPF', hasAll, value, hasAll ? '' : 'Rekord SPF nie ma mechanizmu all (np. ~all).');
    if (!hasAll) recommendations.push('Zakończ rekord SPF mechanizmem ~all lub -all.');
    else if (!strict) recommendations.push(soft ? 'Po wdrożeniu wszystkich nadawców zmień ~all na -all.' : 'Rozważ twarde zakończenie -all po wdrożeniu nadawców.');
    const lookups = (value.match(/\b(?:include|a|mx|ptr|exists|redirect)\b/gi) || []).length;
    if (lookups > 10) {
      add('spf-lookups', 'Limit odwołań SPF', false, `${lookups} odwołań — limit DNS to 10`, 'Uprość SPF lub użyj include z mniejszą liczbą odwołań.');
      recommendations.push('Zmniejsz liczbę odwołań SPF do maksymalnie 10.');
    } else {
      add('spf-lookups', 'Limit odwołań SPF', true, `${lookups}/10 odwołań DNS`);
    }
  }

  const dkim = txt(dkimRecords);
  const dkimValue = dkim.find((v) => /^v=DKIM1(?:\s|;|$)/i.test(v)) || dkim[0] || '';
  const dkimKey = /(?:^|;)\s*p=([^;]+)/i.exec(dkimValue)?.[1]?.trim() || '';
  add('dkim', 'DKIM', !!dkimValue && !!dkimKey && dkimKey !== '', dkimValue ? dkimValue.slice(0, 140) : 'Brak rekordu default._domainkey', dkimKey ? '' : 'Wygeneruj i opublikuj klucz DKIM (Poczta → DKIM).');
  if (!dkimValue || !dkimKey) recommendations.push('Wygeneruj i opublikuj klucz DKIM dla domyślnego selektora.');

  const dmarc = txt(dmarcRecords).find((v) => /^v=DMARC1(?:\s*;|$)/i.test(v)) || '';
  const policy = /(?:^|;)\s*p=(none|quarantine|reject)\b/i.exec(dmarc)?.[1]?.toLowerCase() || '';
  const hasRua = /(?:^|;)\s*rua=mailto:/i.test(dmarc);
  add('dmarc', 'DMARC', !!dmarc && !!policy, dmarc.slice(0, 140) || 'Brak rekordu _dmarc', dmarc ? (policy ? '' : 'Rekord DMARC nie ma poprawnej polityki p=.') : 'Dodaj TXT _dmarc: v=DMARC1; p=quarantine');
  if (!dmarc) recommendations.push('Dodaj DMARC z polityką quarantine lub reject i adresem raportowym rua.');
  else if (policy === 'none') recommendations.push('Zmień politykę DMARC z none na quarantine po analizie raportów.');
  else if (!hasRua) recommendations.push('Dodaj rua=mailto: do DMARC, aby otrzymywać raporty.');
  add('dmarc-reports', 'Raporty DMARC', hasRua, hasRua ? 'Adres rua skonfigurowany' : 'Brak rua=mailto:', hasRua ? '' : 'Dodaj rua=mailto:postmaster@' + domain);
  if (!hasRua) recommendations.push('Skonfiguruj raporty zbiorcze DMARC (rua).');

  const graded = checks.filter((c) => !c.skipped);
  const score = graded.length ? Math.round((graded.filter((c) => c.ok).length / graded.length) * 100) : 0;
  return { domain, checks, recommendations: [...new Set(recommendations)], score };
}

function privateAddress(ip) {
  return /^(?:10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|0\.|::1$|fc|fd|fe80)/i.test(String(ip || ''));
}

/** Query DNSBL/RBL zones for the panel's sending IP. Empty answers mean clean. */
export function checkRbl(ip, zones = [], { digFn = dig } = {}) {
  const address = String(ip || '').trim();
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(address) || privateAddress(address)) {
    return { skipped: true, reason: 'Brak publicznego adresu IP do sprawdzenia RBL', listed: [], zones: [] };
  }
  const reversed = address.split('.').reverse().join('.');
  const listed = [];
  const checked = [];
  for (const zone of zones.map((z) => String(z || '').trim()).filter(Boolean).slice(0, 12)) {
    const answers = digFn(`${reversed}.${zone}`, 'A') || [];
    checked.push(zone);
    if (answers.some((answer) => /^127\.0\.0\.\d+$/.test(String(answer)))) listed.push(zone);
  }
  return { skipped: false, listed, zones: checked, reason: listed.length ? `Adres na ${listed.length} listach RBL` : 'Brak trafień RBL' };
}

export async function diagnose(address) {
  const email = String(address || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'Nieprawidłowy adres e-mail' };
  const [local, domain] = email.split('@');
  const checks = [];
  const add = (id, label, ok, detail, hint = '') => checks.push({ id, label, ok, detail, hint });
  const d = get('SELECT * FROM domains WHERE name = ?', domain);
  add('domain', 'Domena w panelu', !!d, d ? `dokument root: ${d.docroot}` : 'Domena nie jest obsługiwana przez ten panel', d ? '' : 'Dodaj domenę w panelu, jeśli ma tu działać poczta.');
  const mx = dig(domain, 'MX');
  add('mx', 'Rekord MX', mx.length > 0, mx.join(' ') || 'Brak MX', mx.length ? '' : 'Dodaj MX: 10 mail.' + domain);
  const auth = assessMailAuthentication(domain, {
    spfRecords: dig(domain, 'TXT'),
    dkimRecords: dig(`default._domainkey.${domain}`, 'TXT'),
    dmarcRecords: dig(`_dmarc.${domain}`, 'TXT'),
  });
  for (const check of auth.checks) checks.push(check);
  const mailbox = get('SELECT * FROM email_accounts WHERE domain = ? AND local_part = ?', domain, local);
  add('mailbox', 'Skrzynka w panelu', !!mailbox, mailbox ? `quota ${mailbox.quota_mb || '∞'} MB` : 'Nie znaleziono skrzynki', mailbox ? '' : 'Utwórz skrzynkę w Poczta → Dodaj pocztę.');
  const rbl = config.provider === 'linux'
    ? checkRbl(setting('server_ip', ''), mailSettings().rbl)
    : { skipped: true, reason: 'RBL pominięto w trybie sandbox', listed: [], zones: [] };
  if (rbl.skipped) checks.push({ id: 'rbl', label: 'RBL / reputacja IP', ok: true, skipped: true, detail: rbl.reason, hint: '' });
  else checks.push({ id: 'rbl', label: 'RBL / reputacja IP', ok: rbl.listed.length === 0, detail: rbl.reason, hint: rbl.listed.length ? 'Poproś o delisting i usuń źródło spamu.' : '' });
  const recommendations = [...auth.recommendations];
  if (!rbl.skipped && rbl.listed.length) recommendations.push('Wyślij wniosek o delisting z list: ' + rbl.listed.join(', ') + '.');
  if (config.provider === 'linux') {
    const host = d ? setting('server_ip', '127.0.0.1') : domain;
    const [imap, smtp, submission] = await Promise.all([port(host, 993), port(host, 25), port(host, 587)]);
    add('imap', 'IMAP 993', imap, imap ? 'port otwarty' : 'brak połączenia', imap ? '' : 'Sprawdź Dovecot i firewall.');
    add('smtp', 'SMTP 25', smtp, smtp ? 'port otwarty' : 'brak połączenia', smtp ? '' : 'Sprawdź Exim i firewall.');
    add('submission', 'SMTP 587', submission, submission ? 'port otwarty' : 'brak połączenia', submission ? '' : 'Sprawdź Exim (submission) i firewall.');
  } else {
    add('network', 'Porty 993/25/587', true, 'Pominięto w trybie sandbox', 'Sprawdź na serwerze produkcyjnym.');
  }
  const graded = checks.filter((c) => !c.skipped);
  const score = graded.length ? Math.round((graded.filter((c) => c.ok).length / graded.length) * 100) : 0;
  return { ok: true, email, domain, checks, recommendations, score, grade: score >= 85 ? 'dobra' : score >= 60 ? 'do poprawy' : 'krytyczna', rbl };
}

export function mailSettings() {
  return getJson('mail_ops_settings', {
    rbl: ['zen.spamhaus.org', 'bl.spamcop.net'],
    greylisting: false,
    greylist_delay: 300,
    sender_blacklist: [],
    country_filter: false,
  });
}

export function saveMailSettings(body, actor = 'admin') {
  const cur = mailSettings();
  const rbl = String(body.rbl || '')
    .split(/[\s,]+/).map((x) => x.trim()).filter((x) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(x));
  const cfg = {
    ...cur,
    rbl: rbl.length ? rbl : cur.rbl,
    greylisting: !!body.greylisting,
    greylist_delay: Math.min(3600, Math.max(60, Number(body.greylist_delay || 300))),
    sender_blacklist: String(body.sender_blacklist || '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean),
    country_filter: !!body.country_filter,
  };
  setJson('mail_ops_settings', cfg);
  applyEximSettings();
  audit(actor, 'admin', 'mail.settings.save', `rbl=${cfg.rbl.length}`, '');
  return { ok: true, cfg };
}

export function applyEximSettings() {
  if (config.provider !== 'linux') return { ok: true, simulated: true, output: 'Exim settings written to sandbox' };
  if (!isRoot()) return { ok: false, error: 'Root privileges required' };
  if (!eximBin()) return { ok: false, error: 'Exim is not installed' };
  const cfg = mailSettings();
  const base = '/etc/exim4';
  const macro = path.join(base, 'conf.d', 'main', '99_openadmin_macros');
  const acl = path.join(base, 'openadmin_rcpt.acl');
  const dataAcl = path.join(base, 'openadmin_data.acl');
  const blocked = all('SELECT domain FROM blacklist_domains').map((r) => r.domain);
  const lines = [];
  if (cfg.rbl.length) lines.push(`CHECK_RCPT_IP_DNSBLS = ${cfg.rbl.join(' : ')}`);
  lines.push(`CHECK_RCPT_LOCAL_ACL_FILE = ${acl}`);
  lines.push(`CHECK_DATA_LOCAL_ACL_FILE = ${dataAcl}`);
  fs.mkdirSync(path.dirname(macro), { recursive: true });
  backupFile(macro);
  fs.writeFileSync(macro, `# Managed by OpenAdmin\n${lines.join('\n')}\n`, { mode: 0o644 });
  const senders = [...blocked, ...cfg.sender_blacklist].join(' : ');
  fs.writeFileSync(acl, `# Managed by OpenAdmin\n${senders ? `deny message = Sender domain blocked by OpenAdmin\n     senders = ${senders}\n` : ''}`, { mode: 0o644 });
  fs.writeFileSync(dataAcl, '# Managed by OpenAdmin\n', { mode: 0o644 });
  const validate = sh(eximBin(), ['-bV'], { timeout: 15000 });
  if (!validate.ok) return { ok: false, error: `Exim validation failed: ${validate.stderr || validate.error}` };
  const upd = sh('update-exim4.conf', [], { timeout: 30000 });
  const parsed = sh(eximBin(), ['-bP'], { timeout: 30000 });
  if (!upd.ok || !parsed.ok) return { ok: false, error: `Exim config: ${upd.stderr || parsed.stderr || parsed.error}` };
  const reload = sh('systemctl', ['reload', 'exim4']);
  return { ok: reload.ok, output: [upd.stdout, reload.stdout].filter(Boolean).join(' ') || 'Exim configuration applied', error: !reload.ok ? reload.stderr : '' };
}

export function listFilters() {
  return all('SELECT * FROM mail_filters ORDER BY created_at DESC');
}

export function addFilter(body, actor = 'admin') {
  const kind = ['sender_domain', 'country', 'rbl'].includes(body.kind) ? body.kind : 'sender_domain';
  const value = String(body.value || '').trim();
  if (!value) return { ok: false, error: 'Wartość jest wymagana' };
  run('INSERT INTO mail_filters(domain, kind, value, action, enabled, created_at) VALUES(?,?,?,?,?,?)',
    ctxDomain(body.domain), kind, value, String(body.action || 'reject'), 1, nowIso());
  applyEximSettings();
  audit(actor, 'admin', 'mail.filter.add', `${kind}:${value}`, '');
  return { ok: true };
}

function ctxDomain(value) {
  return String(value || '').trim() || null;
}

export function removeFilter(id, actor = 'admin') {
  run('DELETE FROM mail_filters WHERE id = ?', Number(id));
  applyEximSettings();
  audit(actor, 'admin', 'mail.filter.remove', String(id), '');
  return { ok: true };
}

export function listRoutes() {
  return all('SELECT * FROM mail_routing ORDER BY domain');
}

export function saveRoute(body, actor = 'admin') {
  const domain = String(body.domain || '').trim();
  if (!domain) return { ok: false, error: 'Domena jest wymagana' };
  const router = ['local', 'remote', 'split'].includes(body.router) ? body.router : 'local';
  const target = String(body.target || '').trim();
  if (router !== 'local' && !target) return { ok: false, error: 'Podaj host dla routingu zdalnego' };
  run(`INSERT INTO mail_routing(domain, router, target, split, enabled, updated_at) VALUES(?,?,?,?,?,?)
       ON CONFLICT(domain) DO UPDATE SET router=excluded.router, target=excluded.target, split=excluded.split, enabled=excluded.enabled, updated_at=excluded.updated_at`,
    domain, router, target || null, router === 'split' ? 1 : 0, 1, nowIso());
  applyRouting();
  audit(actor, 'admin', 'mail.route.save', `${domain}:${router}`, '');
  return { ok: true };
}

export function applyRouting() {
  if (config.provider !== 'linux') return { ok: true, simulated: true };
  const rows = all("SELECT * FROM mail_routing WHERE enabled = 1 AND router IN ('remote','split')");
  const file = '/etc/exim4/conf.d/router/99_openadmin_routing';
  const lines = ['# Managed by OpenAdmin'];
  for (const r of rows) {
    const [host, port] = String(r.target || '').split(':');
    lines.push(`openadmin_route_${r.domain.replace(/[^a-z0-9]/gi, '_')}:`);
    lines.push('  driver = manualroute');
    lines.push(`  domains = ${r.domain}`);
    lines.push(`  route_list = * ${host}${port ? `::${port}` : ''}`);
    lines.push('  transport = openadmin_remote_smtp');
    lines.push('  no_more');
    lines.push('');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  backupFile(file);
  fs.writeFileSync(file, lines.join('\n'), { mode: 0o644 });
  sh('update-exim4.conf');
  const val = sh(eximBin(), ['-bP'], { timeout: 30000 });
  if (!val.ok) return { ok: false, error: val.stderr || val.error };
  const rel = sh('systemctl', ['reload', 'exim4']);
  return { ok: rel.ok, output: rel.stdout || 'Routing applied' };
}

export function listRemoteSmtp() {
  return all('SELECT * FROM remote_smtp ORDER BY created_at DESC');
}

export async function saveRemoteSmtp(body, actor = 'admin') {
  const host = String(body.host || '').trim();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return { ok: false, error: 'Nieprawidłowy host SMTP' };
  const port = Math.min(65535, Math.max(1, Number(body.port || 587)));
  if (!body.id) {
    run('INSERT INTO remote_smtp(name, host, port, username, password_enc, tls, enabled, created_at) VALUES(?,?,?,?,?,?,?,?)',
      String(body.name || host), host, port, String(body.username || ''), body.password ? encryptSecret(String(body.password)) : null, body.tls ? 1 : 0, 0, nowIso());
  } else {
    if (body.password) run('UPDATE remote_smtp SET name=?, host=?, port=?, username=?, password_enc=?, tls=? WHERE id=?', String(body.name || host), host, port, String(body.username || ''), encryptSecret(String(body.password)), body.tls ? 1 : 0, Number(body.id));
    else run('UPDATE remote_smtp SET name=?, host=?, port=?, username=?, tls=? WHERE id=?', String(body.name || host), host, port, String(body.username || ''), body.tls ? 1 : 0, Number(body.id));
  }
  audit(actor, 'admin', 'mail.remote_smtp.save', host, '');
  const tested = await testRemoteSmtp({ host, port });
  return { ok: true, tested };
}

export function testRemoteSmtp({ host, port }) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port: Number(port) });
    const done = (ok, detail) => { s.destroy(); resolve({ ok, detail }); };
    s.setTimeout(5000, () => done(false, 'timeout'));
    s.on('connect', () => done(true, 'TCP connection established'));
    s.on('error', (e) => done(false, e.message));
  });
}

export async function activateRemoteSmtp(id, actor = 'admin') {
  const row = get('SELECT * FROM remote_smtp WHERE id = ?', Number(id));
  if (!row) return { ok: false, error: 'Not found' };
  const test = await testRemoteSmtp(row);
  if (!test.ok) return { ok: false, error: `Test połączenia nie powiódł się: ${test.detail}` };
  run('UPDATE remote_smtp SET enabled = CASE WHEN id = ? THEN 1 ELSE 0 END', row.id);
  if (config.provider !== 'linux') return { ok: true, simulated: true, output: 'Remote SMTP selected in sandbox' };
  if (!isRoot()) return { ok: false, error: 'Root privileges required' };
  if (!eximBin()) return { ok: false, error: 'Exim is not installed' };
  const conf = '/etc/exim4/update-exim4.conf.conf';
  if (!fs.existsSync(conf)) return { ok: false, error: 'Brak /etc/exim4/update-exim4.conf.conf' };
  backupFile(conf);
  let text = fs.readFileSync(conf, 'utf8');
  text = /^dc_smarthost=.*$/m.test(text) ? text.replace(/^dc_smarthost=.*$/m, `dc_smarthost='[${row.host}]:${row.port}'`) : text + `\ndc_smarthost='[${row.host}]:${row.port}'\n`;
  fs.writeFileSync(conf, text, { mode: 0o644 });
  if (row.username && row.password_enc) {
    const passFile = '/etc/exim4/passwd.client';
    const pass = decryptSecret(row.password_enc);
    const lines = fs.existsSync(passFile) ? fs.readFileSync(passFile, 'utf8').split('\n').filter((l) => l && !l.startsWith(`${row.host}:`)) : [];
    lines.push(`${row.host}:${row.username}:${pass}`);
    fs.writeFileSync(passFile, lines.join('\n') + '\n', { mode: 0o640 });
    sh('chown', ['root:Debian-exim', passFile]);
  }
  const upd = sh('update-exim4.conf');
  const rel = sh('systemctl', ['reload', 'exim4']);
  audit(actor, 'admin', 'mail.remote_smtp.activate', row.host, '');
  return { ok: upd.ok && rel.ok, output: [upd.stdout, rel.stdout].filter(Boolean).join(' ') || 'Remote SMTP activated', error: !upd.ok ? upd.stderr : (!rel.ok ? rel.stderr : '') };
}

export function greylistingSupport() {
  const rspamd = !!which('rspamc');
  const postgrey = !!which('postgrey');
  return { supported: rspamd || postgrey, rspamd, postgrey };
}

export function listEvents({ domain = '', status = '', limit = 100 } = {}) {
  const where = [];
  const params = [];
  if (domain) { where.push('domain = ?'); params.push(domain); }
  if (status) { where.push('status = ?'); params.push(status); }
  return all(`SELECT * FROM mail_events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`, ...params, Number(limit));
}

export function eventStats() {
  return all("SELECT status, COUNT(*) n FROM mail_events WHERE created_at > ? GROUP BY status", new Date(Date.now() - 86400000).toISOString());
}

export function blacklist() {
  return all('SELECT * FROM blacklist_domains ORDER BY domain');
}

export function addBlacklist(domain, actor = 'admin') {
  const d = String(domain || '').trim().toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return { ok: false, error: 'Nieprawidłowa domena' };
  run('INSERT OR IGNORE INTO blacklist_domains(domain, reason, created_at) VALUES(?,?,?)', d, 'panel', nowIso());
  applyEximSettings();
  audit(actor, 'admin', 'mail.blacklist.add', d, '');
  return { ok: true };
}

export function removeBlacklist(id) {
  run('DELETE FROM blacklist_domains WHERE id = ?', Number(id));
  applyEximSettings();
  return { ok: true };
}


/** One queue reading shared by Health, Action Center and Automation. */
export function mailQueueSnapshot() {
  const result = queueList();
  if (!result || result.ok === false) {
    return { ok: false, error: result?.error || 'Kolejka poczty jest niedostępna', total: 0, failed: 0, deferred: 0, queued: 0, rows: [], source: 'unavailable' };
  }
  const rows = Array.isArray(result.rows) ? result.rows : [];
  const counts = rows.reduce((acc, row) => {
    const key = row.status || 'queued';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  return {
    ok: true,
    total: rows.length,
    failed: counts.failed || 0,
    deferred: counts.deferred || 0,
    queued: counts.queued || 0,
    rows,
    simulated: !!result.simulated || rows.some((row) => row.db),
    source: result.simulated || rows.some((row) => row.db) ? 'panel queue' : 'Exim queue',
  };
}

export function mailOverview() {
  const q = mailQueueSnapshot();
  const stats = Object.fromEntries(eventStats().map((r) => [r.status, r.n]));
  return {
    queue: q.total,
    deferred: q.deferred,
    failed: q.failed,
    delivered: stats.delivered || 0,
    events: Object.values(stats).reduce((a, b) => a + b, 0),
    simulated: q.simulated,
    exim: !!eximBin(),
  };
}
