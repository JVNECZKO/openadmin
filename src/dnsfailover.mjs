// DNS failover readiness: local BIND plus secondary SOA probes.
import crypto from 'node:crypto';
import { setting, setSetting, nowIso, get, audit } from './db.mjs';
import { encryptSecret, decryptSecret } from './secrets.mjs';
import { safeFetch } from './outbound.mjs';
import { registrarConfig, applyFailoverDelegation } from './registrar.mjs';
import { systemProvider } from './providers/index.mjs';
import { testNode, listNodes } from './dnscluster.mjs';

export function assessDnsFailover({ localOk = false, peers = [], now = Date.now() } = {}) {
  const healthyPeers = peers.filter((peer) => peer.ok);
  const ready = healthyPeers.length > 0;
  const active = !localOk && ready;
  const state = localOk ? 'healthy' : active ? 'degraded' : 'critical';
  return {
    state,
    localOk: !!localOk,
    ready,
    active,
    healthyPeers: healthyPeers.length,
    totalPeers: peers.length,
    summary: localOk
      ? `Primary BIND odpowiada; ${healthyPeers.length}/${peers.length} secondary gotowych`
      : ready
        ? `Primary BIND nie odpowiada, ale ${healthyPeers.length} secondary serwuje strefę`
        : 'Primary i wszystkie secondary są niedostępne',
    checkedAt: new Date(now).toISOString(),
    peers: Array.isArray(peers) ? peers : [],
  };
}

export function storedFailoverState() {
  try { return JSON.parse(setting('dns_cluster_health', '') || 'null'); } catch { return null; }
}

export function failoverConfig() {
  let raw = {};
  try { raw = JSON.parse(setting('dns_failover_config', '') || '{}') || {}; } catch { raw = {}; }
  return { enabled: !!raw.enabled, url: String(raw.url || ''), allow_private: !!raw.allow_private, secret_set: !!raw.secret };
}

export function saveFailoverConfig(input = {}, actor = 'admin') {
  const current = (() => { try { return JSON.parse(setting('dns_failover_config', '') || '{}') || {}; } catch { return {}; } })();
  const url = String(input.url || '').trim();
  if (url && !/^https?:\/\//i.test(url)) return { ok: false, error: 'Webhook failover musi być HTTP(S)' };
  const secret = String(input.secret || '').trim() ? encryptSecret(String(input.secret).trim()) : current.secret;
  if (input.enabled && !url) return { ok: false, error: 'Podaj URL webhooka przed włączeniem failover' };
  setSetting('dns_failover_config', JSON.stringify({ enabled: !!input.enabled, url, allow_private: !!input.allow_private, secret }));
  try { audit(actor, 'admin', 'dns.failover.configure', url ? new URL(url).host : 'disabled', ''); } catch { /* best effort */ }
  return { ok: true };
}

export function buildFailoverEvent(state, previous = null) {
  const target = state.peers?.find((peer) => peer.ok) || null;
  return {
    event: state.active ? 'dns.failover.activate' : state.state === 'critical' ? 'dns.failover.critical' : state.state === 'healthy' ? 'dns.failover.healthy' : 'dns.failover.degraded',
    at: new Date().toISOString(),
    previous: previous?.state || null,
    state: state.state,
    recommendation: target ? { point_ns_to: target.host, secondary: target.name } : null,
    local_ok: !!state.localOk,
    healthy_secondaries: state.healthyPeers || 0,
  };
}

async function dispatchFailoverWebhook(event, { fetchImpl = safeFetch } = {}) {
  const config = failoverConfig();
  if (!config.enabled || !config.url) return { ok: true, skipped: true };
  const body = JSON.stringify(event);
  const headers = { 'Content-Type': 'application/json', 'X-OpenAdmin-Event': event.event };
  try {
    const secret = (() => { try { return decryptSecret(JSON.parse(setting('dns_failover_config', '') || '{}').secret || '') || ''; } catch { return ''; } })();
    if (secret) headers['X-OpenAdmin-Signature'] = `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
    const response = await fetchImpl(config.url, { method: 'POST', headers, body, allowPrivate: config.allow_private, maxBytes: 1024 * 1024, timeoutMs: 10000 });
    return response.ok ? { ok: true } : { ok: false, error: `Webhook HTTP ${response.status}` };
  } catch (error) { return { ok: false, error: error.message || 'Webhook failover nie odpowiada' }; }
}

export async function checkDnsFailover({ probe = testNode } = {}) {
  const nodes = listNodes().filter((node) => node.enabled);
  let localOk = false;
  try {
    const service = systemProvider().serviceStatus('bind9') || systemProvider().serviceStatus('named');
    localOk = String(service?.status || '').toLowerCase() === 'running' && service?.simulated !== true;
  } catch { localOk = false; }
  // In sandbox the host service is simulated; the peer probe is still real.
  if (systemProvider().id !== 'linux') localOk = false;
  const peers = [];
  for (const node of nodes) {
    const result = await Promise.resolve(probe(node));
    peers.push({ host: node.host, name: node.name, ok: !!result.ok, error: result.ok ? '' : (result.output || result.error || 'brak SOA') });
  }
  const previous = storedFailoverState();
  const state = assessDnsFailover({ localOk, peers });
  let delegation = null;
  const transition = state.state !== previous?.state;
  const target = peers.find((peer) => peer.ok);
  if (state.active && transition && target && registrarConfig().auto_failover) {
    delegation = await applyFailoverDelegation({ secondary: target.host, primaryNs: setting('ns2', '') });
  }
  const webhook = transition || state.active
    ? await dispatchFailoverWebhook({ ...buildFailoverEvent(state, previous), delegation })
    : null;
  setSetting('dns_cluster_health', JSON.stringify({ ...state, peers, webhook, delegation, nodes: nodes.map((n) => ({ id: n.id, name: n.name, host: n.host })) }));
  if (state.state !== 'healthy') {
    try {
      const admin = get("SELECT id FROM users WHERE level = 'admin' ORDER BY id LIMIT 1");
      if (admin) {
        const { addNotification } = await import('./notifications.mjs');
        addNotification({
          userId: admin.id,
          level: state.state === 'critical' ? 'danger' : 'warn',
          title: state.state === 'critical' ? 'DNS: brak dostępnego nameservera' : 'DNS: failover aktywny',
          body: state.summary,
          link: '/admin/dns-cluster',
          event: 'dns',
          dedupeKey: `dns.failover.${state.state}`,
          dedupeWindowMs: 6 * 3600000,
        });
      }
    } catch { /* notification best effort */ }
  }
  return state;
}
