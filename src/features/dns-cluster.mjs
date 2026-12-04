// Admin DNS cluster: primary transfer policy, secondary sync and health.
import { html as h, formatDate } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert, kvList, field, form } from '../ui/components.mjs';
import { listNodes, saveNode, deleteNode, testNode, syncNode, clusterState, tsigState, saveTsig, renderSecondaryConf } from '../dnscluster.mjs';
import { storedFailoverState, checkDnsFailover, failoverConfig, saveFailoverConfig } from '../dnsfailover.mjs';

const A = '/admin/dns-cluster';

export function register(router) {
  router.get(A, (ctx) => {
    const state = clusterState();
    const failover = storedFailoverState();
    const failoverConfigState = failoverConfig();
    const tsig = tsigState();
    const body = h`
      ${alert('Primary BIND otrzymuje allow-transfer/also-notify dla węzłów. Secondary musi mieć własną strefę typu slave i BIND; panel synchronizuje pliki stref przez rsync/SSH oraz weryfikuje SOA. Przełączanie NS przy awarii odbywa się po stronie rejestratora/DNS — panel nie przepisuje delegacji bez potwierdzenia.', 'info')}
      ${card('Stan klastra', kvList([
        ['Tryb', state.mode],
        ['Primary', state.primary],
        ['Węzły', String(state.nodes.length)],
        ['Ostatnio zdrowe', String(state.reachable)],
        ['Transfer policy', state.transferConfigured ? `${state.transferConfigured} adresów` : 'brak węzłów'],
      ]), { sub: 'Replikacja plików stref + health SOA' })}
      ${card('Failover readiness', h`
        ${failover ? alert(failover.summary, failover.state === 'healthy' ? 'ok' : failover.state === 'degraded' ? 'warn' : 'danger') : alert('Nie sprawdzono jeszcze stanu BIND/secondary. Uruchom kontrolę failover.', 'info')}
        ${failover ? kvList([['Stan', failover.state], ['Primary', failover.localOk ? 'odpowiada' : 'brak odpowiedzi'], ['Zdrowe secondary', `${failover.healthyPeers}/${failover.totalPeers}`], ['Ostatnia kontrola', failover.checkedAt]]) : ''}
        <form method="post" action="${A}/failover" class="inline mt-12"><input type="hidden" name="_csrf" value="${ctx.csrf}"><button class="btn btn-secondary" type="submit">Sprawdź failover teraz</button></form>
      `, { sub: 'BIND + SOA każdego secondary; alert trafia do administratora' })}
      ${card('TSIG transferu stref', h`<form method="post" action="${A}/tsig" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="tsig-name">Nazwa klucza</label><input id="tsig-name" name="name" value="${tsig.name}" placeholder="openadmin-transfer"></div>
          <div class="field"><label class="field-label" for="tsig-alg">Algorytm</label><select id="tsig-alg" name="algorithm"><option value="hmac-sha256" ${tsig.algorithm === 'hmac-sha256' ? 'selected' : ''}>hmac-sha256</option><option value="hmac-sha512" ${tsig.algorithm === 'hmac-sha512' ? 'selected' : ''}>hmac-sha512</option><option value="hmac-sha1" ${tsig.algorithm === 'hmac-sha1' ? 'selected' : ''}>hmac-sha1</option></select></div>
          <div class="field field-full"><label class="field-label" for="tsig-secret">Sekret base64</label><input id="tsig-secret" name="secret" type="password" placeholder="${tsig.secret_set ? 'sekret zapisany — wpisz nowy, aby zmienić' : 'sekret TSIG'}" autocomplete="new-password"><p class="field-help">Zapisany jako zaszyfrowany; trafia do named.conf z uprawnieniami 0640.</p></div>
        </div>
        <div class="form-actions"><button class="btn btn-secondary" type="submit">Zapisz TSIG</button><a class="btn btn-ghost" href="${A}/secondary-config">Pobierz named.conf secondary</a></div>
      </form>`, { sub: 'allow-transfer używa klucza zamiast listy IP; sync kopiuje też named.conf secondary' })}
      ${card('Webhook failover', h`<form method="post" action="${A}/failover/config" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="fo-url">URL kontrolera failover</label><input id="fo-url" name="url" type="url" value="${failoverConfigState.url}" placeholder="https://dns-controller.example/switch"></div>
          <div class="field"><label class="field-label" for="fo-secret">Sekret HMAC</label><input id="fo-secret" name="secret" type="password" placeholder="${failoverConfigState.secret_set ? 'sekret zapisany — wpisz nowy' : 'opcjonalny sekret'}" autocomplete="new-password"></div>
        </div>
        <div class="field field-full"><label class="check-field"><input type="checkbox" name="enabled" value="1" ${failoverConfigState.enabled ? 'checked' : ''}> <span>Wysyłaj zdarzenia failover do kontrolera</span></label></div>
        <div class="field field-full"><label class="check-field"><input type="checkbox" name="allow_private" value="1" ${failoverConfigState.allow_private ? 'checked' : ''}> <span>Zezwól na prywatny adres kontrolera</span></label></div>
        <div class="form-actions"><button class="btn btn-secondary" type="submit">Zapisz webhook</button></div>
      </form>`, { sub: 'Panel wykrywa awarię i wysyła podpisane zdarzenie; przełączenie NS wykonuje kontroler/rejestrator' })}
      ${card('Dodaj secondary DNS', form([
        field({ name: 'name', label: 'Nazwa', required: true, placeholder: 'dns2.example.com' }),
        field({ name: 'host', label: 'Host / IP', required: true, placeholder: '203.0.113.20' }),
        field({ name: 'ssh_user', label: 'Użytkownik SSH', value: 'root' }),
        field({ name: 'key_path', label: 'Ścieżka klucza SSH', placeholder: '/root/.ssh/dns2', help: 'Klucz musi istnieć na panelu i być czytelny dla procesu.' }),
        field({ name: 'remote_dir', label: 'Katalog stref na secondary', value: '/var/named' }),
      ], { action: `${A}/nodes`, csrf: ctx.csrf, submit: 'Dodaj i włącz transfer' }))}
      ${card('Węzły', state.nodes.length ? table({
        columns: [
          { label: 'Nazwa', render: (node) => h`<span class="cell-strong">${node.name}</span><span class="cell-sub">${node.host} · ${node.remote_dir}</span>` },
          { label: 'Status', render: (node) => node.last_status ? badge(node.last_status.slice(0, 42), node.last_status.startsWith('ok') || node.last_status.startsWith('sync ok') ? 'ok' : 'danger') : badge('nieznany', 'muted') },
          { label: 'Test', render: (node) => node.last_test_at ? formatDate(node.last_test_at, { time: true }) : '—' },
        ],
        rows: state.nodes,
        actions: [
          { label: 'Test SOA', form: (node) => `${A}/${node.id}/test`, icon: 'check' },
          { label: 'Synchronizuj strefy', form: (node) => `${A}/${node.id}/sync`, icon: 'refresh', confirm: (node) => `Skopiować strefy na ${node.host} i przeładować BIND?` },
          { label: 'Usuń', form: (node) => `${A}/${node.id}/delete`, icon: 'trash', danger: true, confirm: (node) => `Usunąć ${node.name} z klastra?` },
        ],
        empty: 'Brak secondary DNS.',
      }) : '<p class="small muted">Brak secondary DNS — konfiguracja podstawowa.</p>', { padded: false })}
      ${alert('Synchronizacja używa rsync z kluczem SSH i zdalnego `rndc reload`. Wymaga zainstalowanego rsync/SSH i stref slave na secondary. Nie jest to automatyczny failover rejestratora.', 'warn')}
    `;
    return page(ctx, { title: 'Klaster DNS', subtitle: 'Replikacja stref i gotowość secondary', body, wide: true });
  });

  router.get(`${A}/secondary-config`, (ctx) => {
    const conf = renderSecondaryConf({ dir: ctx.query.dir || '/var/named' });
    ctx.res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': 'attachment; filename="named.conf.openadmin-secondary"',
      'Cache-Control': 'no-store',
    });
    ctx.res.end(conf);
    return { handled: true };
  });

  router.post(`${A}/tsig`, (ctx) => {
    const result = saveTsig(ctx.body, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'TSIG zapisany' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/failover/config`, (ctx) => {
    const result = saveFailoverConfig(ctx.body, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Webhook failover zapisany' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/failover`, async (ctx) => {
    const state = await checkDnsFailover();
    return ctx.redirect(`${A}?flash=${encodeURIComponent(state.summary)}${state.state === 'healthy' ? '' : '&type=error'}`);
  });

  router.post(`${A}/nodes`, (ctx) => {
    const result = saveNode(ctx.body, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Węzeł dodany; transfer policy zaktualizowana' : result.error)}${result.ok ? '' : '&type=error'}`);
  });
  router.post(`${A}/:id/test`, (ctx) => {
    const node = listNodes().find((row) => String(row.id) === String(ctx.params.id));
    if (!node) return ctx.redirect(`${A}?flash=Nie%20znaleziono%20w%C4%99z%C5%82a&type=error`);
    const result = testNode(node);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? `SOA OK: ${result.domain}` : `Błąd SOA: ${result.output || result.error}`)}${result.ok ? '' : '&type=error'}`);
  });
  router.post(`${A}/:id/sync`, (ctx) => {
    const node = listNodes().find((row) => String(row.id) === String(ctx.params.id));
    if (!node) return ctx.redirect(`${A}?flash=Nie%20znaleziono%20w%C4%99z%C5%82a&type=error`);
    const result = syncNode(node);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? result.output : result.error)}${result.ok ? '' : '&type=error'}`);
  });
  router.post(`${A}/:id/delete`, (ctx) => {
    const result = deleteNode(ctx.params.id, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Węzeł usunięty' : result.error)}${result.ok ? '' : '&type=error'}`);
  });
}
