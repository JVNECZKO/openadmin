import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDmarcReport, summarizeDmarc } from '../src/dmarc.mjs';

const XML = `<feedback>
 <report_metadata><org_name>google.com</org_name><report_id>r1</report_id><date_begin>1700000000</date_begin><date_end>1700086400</date_end></report_metadata>
 <policy_published><domain>example.com</domain><p>quarantine</p></policy_published>
 <record><row><source_ip>203.0.113.5</source_ip><count>10</count><policy_evaluated><disposition>none</disposition></policy_evaluated></row><auth_results><dkim><result>pass</result></dkim><spf><result>pass</result></spf></auth_results></record>
 <record><row><source_ip>198.51.100.9</source_ip><count>3</count><policy_evaluated><disposition>quarantine</disposition></policy_evaluated></row><auth_results><dkim><result>fail</result></dkim><spf><result>fail</result></spf></auth_results></record>
</feedback>`;

test('DMARC XML parser extracts policy, records and pass/fail summary', () => {
  const parsed = parseDmarcReport(XML);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.report.domain, 'example.com');
  assert.equal(parsed.report.org_name, 'google.com');
  assert.equal(parsed.report.records.length, 2);
  const summary = summarizeDmarc(parsed.report.records);
  assert.equal(summary.total, 13);
  assert.equal(summary.passed, 10);
  assert.equal(summary.failed, 3);
  assert.equal(summary.pass_rate, 76.9);
  assert.equal(summary.sources[0].source_ip, '198.51.100.9');
  assert.equal(parseDmarcReport('<html>no</html>').ok, false);
});

test('DMARC parser accepts base64 gzip payloads', async () => {
  const zlib = await import('node:zlib');
  const encoded = zlib.gzipSync(Buffer.from(XML)).toString('base64');
  const parsed = parseDmarcReport(encoded);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.report.records.length, 2);
});
