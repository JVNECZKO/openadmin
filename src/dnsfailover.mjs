// DNS failover readiness: local BIND plus secondary SOA probes.
import { setting, setSetting, nowIso, all, get } from './db.mjs';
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
  };
}

export function storedFailoverState() {
  try { return JSON.parse(setting('dns_cluster_health', '') || 'null'); } catch { return null; }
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
  const state = assessDnsFailover({ localOk, peers });
  setSetting('dns_cluster_health', JSON.stringify({ ...state, peers, nodes: nodes.map((n) => ({ id: n.id, name: n.name, host: n.host })) }));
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
          dedupeKey: `dns.failover.${state.state}`,
          dedupeWindowMs: 6 * 3600000,
        });
      }
    } catch { /* notification best effort */ }
  }
  return state;
}
