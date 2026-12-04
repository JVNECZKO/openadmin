import test from 'node:test';
import assert from 'node:assert/strict';
import { updateRegistrarNs, normalizeNameservers } from '../src/registrar.mjs';

test('registrar NS normalization rejects invalid and deduplicates', () => {
  assert.deepEqual(normalizeNameservers(['NS1.Example.com', 'ns1.example.com', 'bad_value']), ['ns1.example.com']);
});

test('Porkbun NS update sends credentials in the JSON body and verifies response', async () => {
  let call;
  const result = await updateRegistrarNs('example.com', ['ns1.example.com', 'ns2.example.com'], {
    config: { provider: 'porkbun', apiKey: 'pk', secret: 'sk' },
    fetchImpl: async (url, init) => { call = { url, init }; return { ok: true, status: 200, text: async () => '{"status":"SUCCESS"}' }; },
  });
  assert.equal(result.ok, true);
  assert.match(call.url, /domain\/updateNs\/example\.com/);
  assert.deepEqual(JSON.parse(call.init.body), { apikey: 'pk', secretapikey: 'sk', ns: ['ns1.example.com', 'ns2.example.com'] });
});

test('GoDaddy NS update uses sso-key and refuses fewer than two nameservers', async () => {
  let call;
  const result = await updateRegistrarNs('example.com', ['ns1.example.com', 'ns2.example.com'], {
    config: { provider: 'godaddy', apiKey: 'key', secret: 'secret' },
    fetchImpl: async (url, init) => { call = { url, init }; return { ok: true, status: 200, text: async () => '' }; },
  });
  assert.equal(result.ok, true);
  assert.equal(call.init.headers.Authorization, 'sso-key key:secret');
  assert.deepEqual(JSON.parse(call.init.body).nameServers, ['ns1.example.com', 'ns2.example.com']);
  assert.equal((await updateRegistrarNs('example.com', ['ns1.example.com'], { config: { provider: 'porkbun', apiKey: 'a', secret: 'b' } })).ok, false);
});
