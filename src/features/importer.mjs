// Admin UI for cPanel / DirectAdmin backup migration.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { runPreflight } from '../preflight.mjs';
import { config } from '../config.mjs';
import { all, get, run, setting, nowIso, audit } from '../db.mjs';
import { html as h } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, alert, kvList, table, badge } from '../ui/components.mjs';
import { detectKind, importArchive, previewArchive } from '../importer.mjs';
import { userHome } from '../paths.mjs';
import { safeFetch } from '../outbound.mjs';
import { dropDatabase } from '../mariadb.mjs';
import { apply } from '../apply.mjs';
import { rebuildZone } from '../dns.mjs';


const MAX_UPLOAD = 7 * 1024 * 1024;
const MAX_REMOTE = 512 * 1024 * 1024;

function preDnsFor(target) {
  const rows = all('SELECT * FROM domains WHERE username = ? ORDER BY name', target);
  return rows.map((domain) => ({
    id: domain.id,
    name: domain.name,
    records: all('SELECT name,type,value,priority,ttl FROM dns_records WHERE domain_id = ? ORDER BY id', domain.id),
  }));
}

function createMigrationSnapshot(target) {
  const home = userHome(target);
  const homeExisted = fs.existsSync(home);
  const dir = path.join(config.dataDir, 'migrations');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const snapshot = path.join(dir, `pre-import-${target}-${Date.now()}.tar.gz`);
  let archived = false;
  if (homeExisted) {
    const tar = spawnSync('tar', ['-czf', snapshot, '-C', home, '.'], { encoding: 'utf8', timeout: 300000 });
    if (tar.status !== 0) return { ok: false, error: `Nie udało się utworzyć snapshotu: ${(tar.stderr || '').trim()}` };
    archived = true;
  }
  return { ok: true, snapshot: archived ? snapshot : '', home, homeExisted, preDns: preDnsFor(target) };
}

function rollbackMigration(id) {
  const row = get('SELECT * FROM migration_runs WHERE id = ?', Number(id));
  if (!row) return { ok: false, error: 'Nie znaleziono operacji migracji' };
  if (row.status === 'rolled_back') return { ok: false, error: 'Ta migracja została już wycofana' };
  let preDns = []; let createdDomains = []; let createdDatabases = [];
  try { preDns = JSON.parse(row.pre_dns || '[]'); } catch { preDns = []; }
  try { createdDomains = JSON.parse(row.created_domains || '[]'); } catch { createdDomains = []; }
  try { createdDatabases = JSON.parse(row.created_databases || '[]'); } catch { createdDatabases = []; }
  const home = row.home_existed ? userHome(row.target) : userHome(row.target);
  for (const domain of createdDomains) {
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(domain))) continue;
    const d = get('SELECT * FROM domains WHERE name = ? AND username = ?', domain, row.target);
    if (d) {
      run('DELETE FROM dns_records WHERE domain_id = ?', d.id);
      run('DELETE FROM domains WHERE id = ?', d.id);
      try { fs.rmSync(path.join(home, 'domains', domain), { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
  for (const entry of preDns) {
    const d = get('SELECT * FROM domains WHERE id = ?', entry.id);
    if (!d) continue;
    run('DELETE FROM dns_records WHERE domain_id = ?', d.id);
    for (const record of entry.records || []) {
      run('INSERT INTO dns_records(domain_id,name,type,value,priority,ttl) VALUES(?,?,?,?,?,?)', d.id, record.name, record.type, record.value, record.priority ?? null, record.ttl ?? 3600);
    }
    try { rebuildZone(d.name); } catch { /* best effort */ }
  }
  for (const dbName of createdDatabases) {
    try { dropDatabase(dbName); } catch { /* best effort */ }
    run('DELETE FROM databases WHERE db_name = ?', dbName);
  }
  if (row.snapshot_path && fs.existsSync(row.snapshot_path)) {
    fs.mkdirSync(home, { recursive: true });
    const tar = spawnSync('tar', ['-xzf', row.snapshot_path, '-C', home], { encoding: 'utf8', timeout: 300000 });
    if (tar.status !== 0) return { ok: false, error: `Snapshot jest uszkodzony: ${(tar.stderr || '').trim()}` };
  }
  run("UPDATE migration_runs SET status = 'rolled_back', rolled_back_at = ? WHERE id = ?", nowIso(), row.id);
  try { audit(row.actor, 'admin', 'migration.rollback', row.target, ''); } catch { /* best effort */ }
  try { apply({ web: true, dns: true }); } catch { /* best effort */ }
  return { ok: true, target: row.target, createdDomains, createdDatabases };
}

async function downloadRemote(url, token) {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) return { ok: false, error: 'Adres źródłowy musi być HTTP(S)' };
  try {
    const response = await safeFetch(target, {
      headers: token ? { Authorization: `Bearer ${String(token)}` } : {},
      maxBytes: MAX_REMOTE,
      timeoutMs: 300000,
      maxRedirects: 3,
    });
    if (!response.ok) return { ok: false, error: `Źródło odpowiedziało HTTP ${response.status}` };
    const dir = path.join(config.dataDir, 'imports');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `remote-${Date.now()}.tar.gz`);
    fs.writeFileSync(file, response.body, { mode: 0o600 });
    return { ok: true, file, bytes: response.body.length };
  } catch (error) {
    return { ok: false, error: error.message || 'Nie udało się pobrać backupu' };
  }
}


export function register(router) {
  router.get('/admin/import', (ctx) => {
    const users = all("SELECT * FROM users WHERE level IN ('user','reseller') ORDER BY username");
    const body = h`
      ${alert('Obsługiwane są archiwa cPanel (cpmove-*.tar.gz) i DirectAdmin (backup .tar.gz). Import obejmuje pliki strony, strefy DNS i dumpy MySQL. Haseł e-mail nie da się przenieść — skrzynki trzeba utworzyć ponownie.', 'info')}
      ${card('Import backupu', h`<form method="post" action="/admin/import" class="oa-form" id="importForm">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <input type="hidden" name="data" id="importData">
        <input type="hidden" name="mode" id="importMode" value="import">
        <div class="form-grid">
          <div class="field"><label class="field-label">Konto docelowe</label><select name="target">${users.map((u) => h`<option value="${u.username}">${u.username} (${u.level})</option>`)}</select></div>
          <div class="field"><label class="field-label">Archiwum (do 7 MB przez przeglądarkę)</label><input type="file" id="importFile" accept=".gz,.tar.gz,.tgz"></div>
          <div class="field field-full"><label class="field-label">…albo ścieżka na serwerze (dla dużych plików)</label><input name="path" placeholder="/root/cpmove-user.tar.gz"></div>
          <div class="field"><label class="field-label">…albo URL backupu na starym serwerze</label><input name="url" type="url" placeholder="https://old.example/backup.tar.gz"></div>
          <div class="field"><label class="field-label">Token Bearer (opcjonalnie)</label><input name="token" type="password" autocomplete="off" placeholder="tylko dla zaufanego źródła"></div>
        </div>
        <p class="small muted">Dla większych backupów wgraj plik przez SFTP do <code>${path.join(config.dataDir, 'imports')}</code> i podaj ścieżkę. Import nie nadpisuje istniejących domen — dopisuje rekordy DNS i pliki.</p>
        <div class="form-actions"><button class="btn btn-primary" type="submit" id="importSubmit">Analizuj i importuj</button> <button class="btn btn-secondary" type="submit" id="importPreview">Podgląd bez zmian</button></div>
      </form>`, { sub: 'Bezpieczne rozpakowanie, raport co zostało zaimportowane' })}
      ${card('Historia migracji i rollback', (() => {
        const rows = all('SELECT * FROM migration_runs ORDER BY id DESC LIMIT 10');
        return rows.length ? table({
          columns: [
            { label: 'Konto', render: (r) => h`<span class="cell-strong">${r.target}</span><span class="cell-sub">${r.source_label || 'backup'} · ${r.created_at}</span>` },
            { label: 'Status', render: (r) => badge(r.status === 'rolled_back' ? 'wycofana' : 'zakończona', r.status === 'rolled_back' ? 'warn' : 'ok') },
            { label: 'Snapshot', render: (r) => r.snapshot_path ? badge('tak', 'ok') : badge('brak', 'muted') },
          ],
          rows,
          actions: [{ label: 'Wycofaj', form: (r) => `/admin/import/rollback/${r.id}`, icon: 'refresh', danger: true, confirm: (r) => `Wycofać migrację konta ${r.target}? Przywrócimy DNS i pliki ze snapshotu.` }],
          empty: 'Brak migracji.',
        }) : '<p class="small muted mt-12">Brak operacji migracji.</p>';
      })())}      ${card('Co jest importowane', h`<ul class="small u-s13">
        <li><strong>Pliki:</strong> katalogi <code>public_html</code> trafiają do odpowiednich domen.</li>
        <li><strong>DNS:</strong> rekordy A/AAAA/CNAME/MX/TXT/SRV/CAA ze stref <code>dnszones/*.db</code>.</li>
        <li><strong>Bazy:</strong> pliki <code>mysql/*.sql</code> są tworzone jako <code>użytkownik_nazwa</code>.</li>
        <li><strong>Pomijane:</strong> hasła e-mail, ustawienia PHP, cron — pokażemy je w raporcie.</li>
      </ul>`)}
      <script>
      (function(){
        var form=document.getElementById('importForm'), file=document.getElementById('importFile'), data=document.getElementById('importData'), mode=document.getElementById('importMode');
        document.getElementById('importSubmit').addEventListener('click', function(){ mode.value='import'; });
        document.getElementById('importPreview').addEventListener('click', function(){ mode.value='preview'; });
        form.addEventListener('submit', function(e){
          if (!file.files.length) return;
          e.preventDefault();
          var f=file.files[0];
          if (f.size > ${MAX_UPLOAD}) { alert('Plik jest za duży dla przeglądarki (limit 7 MB). Użyj ścieżki na serwerze.'); return; }
          var r=new FileReader();
          r.onload=function(){ data.value=String(r.result).split(',')[1]||''; form.submit(); };
          r.readAsDataURL(f);
        });
      })();
      </script>`;
    return page(ctx, { title: 'Migracja z cPanel / DirectAdmin', subtitle: 'Import konta z backupu', body, wide: true });
  });

  router.post('/admin/import', async (ctx) => {
    const target = String(ctx.body.target || '');
    let file = String(ctx.body.path || '').trim();
    let temp = null;
    let sourceLabel = String(ctx.body.path || '').trim() || 'upload';
    if (ctx.body.url) {
      const downloaded = await downloadRemote(ctx.body.url, ctx.body.token);
      if (!downloaded.ok) return ctx.redirect('/admin/import?flash=' + encodeURIComponent(downloaded.error) + '&type=error');
      file = downloaded.file;
      temp = downloaded.file;
      sourceLabel = 'URL backupu';
    }
    if (ctx.body.data) {
      try {
        const buf = Buffer.from(String(ctx.body.data), 'base64');
        if (buf.length > MAX_UPLOAD) return ctx.redirect('/admin/import?flash=Plik%20za%20du%C5%BCy&type=error');
        const dir = path.join(config.dataDir, 'imports');
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        temp = path.join(dir, `upload-${Date.now()}.tar.gz`);
        fs.writeFileSync(temp, buf, { mode: 0o600 });
        file = temp;
        sourceLabel = 'upload z przeglądarki';
      } catch (e) {
        return ctx.redirect('/admin/import?flash=' + encodeURIComponent(e.message) + '&type=error');
      }
    }
    if (!file) return ctx.redirect('/admin/import?flash=Wybierz%20plik&type=error');
    if (!file.startsWith('/')) file = path.join(config.dataDir, 'imports', file);
    if (!fs.existsSync(file)) return ctx.redirect('/admin/import?flash=Plik%20nie%20istnieje&type=error');
    let detected;
    try { detected = detectKind(file); } catch (e) { detected = { ok: false, error: e.message }; }
    if (!detected.ok) { try { fs.rmSync(temp, { force: true }); } catch {} return ctx.redirect('/admin/import?flash=' + encodeURIComponent(detected.error) + '&type=error'); }
    if (String(ctx.body.mode || 'import') === 'preview') {
      let plan;
      try { plan = previewArchive(file); } catch (e) { plan = { ok: false, error: e.message }; }
      try { fs.rmSync(temp, { force: true }); } catch { /* ignore */ }
      if (!plan.ok) return ctx.redirect('/admin/import?flash=' + encodeURIComponent(plan.error || 'Nie udało się przeanalizować archiwum') + '&type=error');
      const body = h`${card('Plan importu — bez zmian', h`
        ${alert('To tylko podgląd. Nie utworzono kont, domen, rekordów DNS ani baz.', 'info')}
        ${kvList([
          ['Konto docelowe', target],
          ['Wykryty typ', plan.kind?.kind || 'generic'],
          ['Pliki w archiwum', String(plan.counts.files)],
          ['Strony / webrooty', String(plan.counts.webroots)],
          ['Domeny', plan.domains.join(', ') || 'brak'],
          ['Strefy DNS', plan.zones.join(', ') || 'brak'],
          ['Dumpy MySQL', plan.sqlFiles.join(', ') || 'brak'],
          ['Przykładowe pliki', plan.sampleFiles.slice(0, 8).join(', ') || 'brak'],
        ])}
      `)}
      ${card('Co zostanie zrobione po imporcie', h`<ul class="small u-s13">
        <li>Pliki trafią do katalogu użytkownika <strong>${target}</strong>.</li>
        <li>Domeny: <strong>${plan.domains.length}</strong>; rekordy DNS zostaną dopisane, bez kasowania istniejących.</li>
        <li>Bazy: <strong>${plan.counts.databases}</strong>; nazwy zostaną poprzedzone nazwą konta.</li>
        <li>Hasła e-mail, PHP i cron nie są przenoszone.</li>
      </ul>`)}
      <p><a class="btn btn-secondary" href="/admin/import">Wróć</a></p>`;
      return page(ctx, { title: 'Podgląd importu', subtitle: `Plan dla ${target}`, body, wide: true });
    }
    const pre = await runPreflight('import', { source: file, targetUsername: target });
    if (pre.blocked) { try { fs.rmSync(temp, { force: true }); } catch {} return ctx.redirect('/admin/import?flash=' + encodeURIComponent(`Preflight zablokował import: ${pre.checks.filter((c) => !c.ok && c.blocking).map((c) => c.label).join(', ')}`) + '&type=error'); }
    const snapshot = createMigrationSnapshot(target);
    if (!snapshot.ok) { try { fs.rmSync(temp, { force: true }); } catch {} return ctx.redirect('/admin/import?flash=' + encodeURIComponent(snapshot.error) + '&type=error'); }
    let result;
    try { result = importArchive({ filePath: file, targetUsername: target }); }
    catch (e) { result = { ok: false, error: e.message }; }
    try { fs.rmSync(temp, { force: true }); } catch { /* ignore */ }
    if (!result.ok) {
      try { if (snapshot.snapshot) fs.rmSync(snapshot.snapshot, { force: true }); } catch { /* ignore */ }
      return ctx.redirect('/admin/import?flash=' + encodeURIComponent(result.error) + '&type=error');
    }
    const runId = Number(run(`INSERT INTO migration_runs(actor,target,source_label,archive_path,snapshot_path,home_existed,pre_dns,created_domains,created_databases,report,status,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, ctx.user.username, target, sourceLabel, file, snapshot.snapshot, snapshot.homeExisted ? 1 : 0,
    JSON.stringify(snapshot.preDns), JSON.stringify(result.createdDomains || []), JSON.stringify(result.createdDatabases || []), JSON.stringify(result), 'completed', nowIso()).lastInsertRowid);
    result.runId = runId;
    const body = h`${card('Import zakończony', h`
      ${alert('Backup został zaimportowany. Sprawdź strony i bazy przed przełączeniem DNS.', 'ok')}
      ${kvList([
        ['Typ backupu', result.kind],
        ['Domeny', result.domains.map((d) => `${d.domain} (+${d.records} rekordów)`).join(', ') || 'brak'],
        ['Rekordy DNS', String(result.dns)],
        ['Pliki', String(result.files)],
        ['Bazy danych', result.databases.join(', ') || 'brak'],
      ])}
      ${result.skipped.length ? h`<h3 class="form-section">Pominięte</h3><ul class="small">${result.skipped.map((s) => h`<li>${s}</li>`)}</ul>` : ''}
      <div class="row mt-18"><a class="btn btn-primary" href="/admin/users">Konta</a><a class="btn btn-secondary" href="/admin/health">Stan serwera</a><a class="btn btn-ghost" href="/admin/import">Kolejny import</a>${result.runId ? h`<form method="post" action="/admin/import/rollback/${result.runId}" class="inline"><input type="hidden" name="_csrf" value="${ctx.csrf}"><button class="btn btn-danger" type="submit" data-confirm="Wycofać import i przywrócić snapshot?">Wycofaj import</button></form>` : ''}</div>`)}`;
    return page(ctx, { title: 'Wynik importu', subtitle: 'cPanel / DirectAdmin', body, wide: true });
  });

  router.post('/admin/import/rollback/:id', (ctx) => {
    const result = rollbackMigration(ctx.params.id);
    return ctx.redirect('/admin/import?flash=' + encodeURIComponent(result.ok ? `Migracja wycofana; usunięto ${result.createdDomains.length} domen i ${result.createdDatabases.length} baz` : result.error) + (result.ok ? '' : '&type=error'));
  });
}
