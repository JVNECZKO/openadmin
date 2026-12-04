// Static site audit for the hosted page. It deliberately reports proxy
// metrics instead of pretending to be a browser Lighthouse run.
import { safeFetch } from './outbound.mjs';

function countTags(html, tag) {
  return (String(html).match(new RegExp(`<${tag}\\b`, 'gi')) || []).length;
}

function attrs(tag) {
  const out = {};
  for (const match of String(tag).matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(["'])(.*?)\2/g)) out[match[1].toLowerCase()] = match[3];
  return out;
}

export function auditHtml(html, { url = '', headers = {}, elapsedMs = 0, bytes = 0 } = {}) {
  const body = String(html || '');
  const checks = [];
  const add = (id, label, status, detail, fix = '') => checks.push({ id, label, status, detail, fix });
  const head = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(body)?.[1] || '';
  const scripts = [...body.matchAll(/<script\b[^>]*>/gi)].map((m) => m[0]);
  const styles = [...body.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).filter((tag) => /rel\s*=\s*["']?stylesheet/i.test(tag));
  const images = [...body.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const missingAlt = images.filter((tag) => !Object.prototype.hasOwnProperty.call(attrs(tag), 'alt')).length;
  const blockingScripts = scripts.filter((tag) => !/\b(?:defer|async|type\s*=\s*["']module["'])/i.test(tag)).length;
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1]?.trim() || '';
  const lang = attrs(/<html\b[^>]*>/i.exec(body)?.[0] || '').lang || '';
  const h1 = countTags(body, 'h1');
  const viewport = /<meta\b[^>]*name\s*=\s*["']viewport["'][^>]*>/i.test(head);
  const encoding = headers['content-encoding'] || headers['Content-Encoding'] || '';
  const cache = headers['cache-control'] || headers['Cache-Control'] || '';
  const type = String(headers['content-type'] || headers['Content-Type'] || '');
  const inlineStyles = (body.match(/\sstyle\s*=/gi) || []).length;

  add('type', 'Content-Type HTML', /text\/html/i.test(type) ? 'pass' : 'warn', type || 'brak nagłówka Content-Type', 'Ustaw Content-Type: text/html; charset=utf-8.');
  add('title', 'Tytuł strony', title.length >= 10 && title.length <= 70 ? 'pass' : 'warn', title ? `${title.length} znaków: ${title}` : 'Brak <title>', 'Dodaj unikalny tytuł 10–70 znaków.');
  add('lang', 'Język dokumentu', /^[a-z]{2}(?:-[A-Z]{2})?$/.test(lang) ? 'pass' : 'warn', lang || 'Brak atrybutu lang', 'Dodaj <html lang="pl"> lub odpowiedni język.');
  add('h1', 'Jeden nagłówek H1', h1 === 1 ? 'pass' : h1 === 0 ? 'warn' : 'warn', `${h1} nagłówków H1`, 'Użyj dokładnie jednego H1 opisującego stronę.');
  add('viewport', 'Meta viewport', viewport ? 'pass' : 'fail', viewport ? 'Obecna' : 'Brak meta viewport', 'Dodaj <meta name="viewport" content="width=device-width, initial-scale=1">.');
  add('images', 'Alt obrazów', missingAlt === 0 ? 'pass' : 'warn', images.length ? `${missingAlt}/${images.length} bez alt` : 'Brak obrazów', 'Dodaj opisowy alt lub alt="" dla dekoracji.');
  add('blocking', 'Skrypty blokujące', blockingScripts === 0 ? 'pass' : blockingScripts > 2 ? 'fail' : 'warn', `${blockingScripts} skryptów bez defer/async`, 'Dodaj defer/async lub przenieś skrypty na koniec body.');
  add('styles', 'Arkusze w <head>', styles.length <= 3 ? 'pass' : 'warn', `${styles.length} arkuszy linkowanych`, 'Ogranicz liczbę blokujących arkuszy CSS.');
  add('compression', 'Kompresja odpowiedzi', /gzip|br|deflate|zstd/i.test(encoding) ? 'pass' : 'warn', encoding || 'Brak Content-Encoding', 'Włącz gzip/brotli dla HTML/CSS/JS.');
  add('cache', 'Nagłówki cache', cache ? 'pass' : 'warn', cache || 'Brak Cache-Control', 'Ustaw Cache-Control dla zasobów statycznych i HTML.');
  add('inline-style', 'Style inline', inlineStyles === 0 ? 'pass' : inlineStyles <= 10 ? 'warn' : 'fail', `${inlineStyles} atrybutów inline style`, 'Przenieś style do arkusza CSS.');

  const failed = checks.filter((check) => check.status === 'fail').length;
  const warned = checks.filter((check) => check.status === 'warn').length;
  const passed = checks.filter((check) => check.status === 'pass').length;
  const score = Math.max(0, Math.round(100 - failed * 18 - warned * 6));
  return {
    ok: true,
    url,
    checks,
    counts: { passed, warned, failed },
    score,
    grade: score >= 85 ? 'dobra' : score >= 60 ? 'do poprawy' : 'krytyczna',
    metrics: {
      status: Number(headers.__status || 200),
      responseMs: Math.round(Number(elapsedMs) || 0),
      bytes: Number(bytes) || Buffer.byteLength(body),
      images: images.length,
      scripts: scripts.length,
      stylesheets: styles.length,
    },
    note: 'To statyczny audyt HTML i metryk transportu, nie Lighthouse/Core Web Vitals. Pole responseMs obejmuje pobranie odpowiedzi.',
  };
}

export async function runSiteAudit(domain, { scheme = 'https', fetchImpl = safeFetch } = {}) {
  const host = String(domain || '').trim();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return { ok: false, error: 'Nieprawidłowa domena do audytu' };
  const url = `${scheme === 'http' ? 'http' : 'https'}://${host}/`;
  const started = process.hrtime.bigint();
  let response;
  try {
    response = await fetchImpl(url, { method: 'GET', timeoutMs: 15000, maxBytes: 2 * 1024 * 1024, headers: { 'User-Agent': 'OpenAdmin-SiteAudit/1.0', Accept: 'text/html' } });
  } catch (error) {
    return { ok: false, error: `Nie można pobrać strony: ${error.message}` };
  }
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  if (!response.ok) return { ok: false, error: `Strona odpowiedziała HTTP ${response.status}` };
  const headers = Object.fromEntries(response.headers?.entries?.() || []);
  headers.__status = response.status;
  return auditHtml(response.body.toString('utf8'), { url, headers, elapsedMs, bytes: response.body.length });
}
