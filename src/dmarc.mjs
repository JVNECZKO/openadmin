// DMARC aggregate (rua) XML parser and summary. No XML parser dependency.
import zlib from 'node:zlib';

export function decodeDmarcPayload(payload) {
  const value = String(payload || '').trim();
  if (value.startsWith('<')) return value;
  try {
    const buffer = Buffer.from(value, 'base64');
    if (buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) return zlib.gunzipSync(buffer).toString('utf8');
    if (value.startsWith('PK')) return null;
  } catch { /* fall through */ }
  return value;
}

export function parseDmarcReport(xml) {
  const text = decodeDmarcPayload(xml);
  if (!text) return { ok: false, error: 'Nieobsługiwany format — wklej XML lub base64 gzip' };
  if (!text || !/<feedback>/i.test(text)) return { ok: false, error: 'To nie wygląda na raport DMARC XML' };
  const pick = (source, tag) => {
    const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(source);
    return match ? match[1].trim() : '';
  };
  const metadata = pick(text, 'report_metadata');
  const policyBlock = pick(text, 'policy_published');
  const records = [...text.matchAll(/<record>([\s\S]*?)<\/record>/gi)].map((match) => {
    const row = match[1];
    const auth = pick(row, 'auth_results');
    const dkim = pick(auth, 'dkim');
    const spf = pick(auth, 'spf');
    const source = pick(row, 'source_ip');
    const count = Number(pick(row, 'count')) || 0;
    const disposition = pick(row, 'disposition');
    const dkimResult = (pick(dkim, 'result') || '').toLowerCase();
    const spfResult = (pick(spf, 'result') || '').toLowerCase();
    return {
      source_ip: source,
      count,
      disposition,
      dkim: dkimResult,
      spf: spfResult,
      pass: dkimResult === 'pass' || spfResult === 'pass',
      header_from: pick(row, 'header_from'),
    };
  });
  if (!records.length) return { ok: false, error: 'Raport nie zawiera rekordów' };
  return {
    ok: true,
    report: {
      report_id: pick(metadata, 'report_id').slice(0, 200),
      org_name: pick(metadata, 'org_name').slice(0, 200),
      date_begin: pick(metadata, 'date_begin'),
      date_end: pick(metadata, 'date_end'),
      domain: pick(policyBlock, 'domain').toLowerCase(),
      policy: pick(policyBlock, 'p').toLowerCase(),
      records,
    },
  };
}

export function summarizeDmarc(records = []) {
  const total = records.reduce((sum, row) => sum + (Number(row.count) || 0), 0);
  const passed = records.filter((row) => row.pass).reduce((sum, row) => sum + (Number(row.count) || 0), 0);
  const sources = new Map();
  for (const row of records) {
    if (!row.source_ip) continue;
    const current = sources.get(row.source_ip) || { source_ip: row.source_ip, count: 0, pass: 0, fail: 0 };
    const count = Number(row.count) || 0;
    current.count += count;
    if (row.pass) current.pass += count; else current.fail += count;
    sources.set(row.source_ip, current);
  }
  const recommendations = [];
  if (total && passed / total < 0.95) recommendations.push('Skuteczność poniżej 95% — sprawdź źródła fail i skonfiguruj SPF/DKIM dla legalnych nadawców.');
  if (records.some((row) => row.disposition === 'none' && !row.pass)) recommendations.push('Część wiadomości bez autoryzacji nie została odrzucona (p=none); rozważ quarantine/reject po analizie.');
  if (sources.size && [...sources.values()].some((row) => row.fail > 0)) recommendations.push('Sprawdź największe źródła fail — mogą to być legalne aplikacje lub podszywanie się.');
  return {
    total,
    passed,
    failed: total - passed,
    pass_rate: total ? Math.round((passed / total) * 1000) / 10 : null,
    recommendations,
    sources: [...sources.values()].sort((a, b) => b.fail - a.fail || b.count - a.count).slice(0, 10),
  };
}
