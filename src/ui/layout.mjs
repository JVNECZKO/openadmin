// Application shell: sidebar, top bar and document layout.
import { html, raw, e, formatBytes, humanLevel } from '../util.mjs';
import { icon } from './icons.mjs';
import { navFor, isActive, breadcrumbFor } from './nav.mjs';
import { VERSION } from '../config.mjs';
import { htmlLang, t } from '../i18n.mjs';
import { all, setting } from '../db.mjs';
import { visibleUsers, visibleDomains } from '../core/access.mjs';
import { pctClass } from './components.mjs';

const LEVEL_LABEL = { admin: 'Admin', reseller: 'Reseller', user: 'User' };
const LEVEL_RANK = { user: 1, reseller: 2, admin: 3 };

/**
 * Resolve the visual role context from the route, never from an accidental
 * default. Compatibility pages carry the role in the path (`/compat/admin/…`)
 * and `/help` is rendered in the signed-in user's real role. A caller can never
 * gain a higher menu level than the account actually has.
 */
export function layoutLevelFor(pathname, declaredLevel, user) {
  const actual = user?.level || declaredLevel || 'user';
  const path = String(pathname || '/');
  const compat = path.match(/^\/compat\/(user|reseller|admin)(?:\/|$)/);
  if (compat) {
    const explicit = compat[1];
    return (LEVEL_RANK[explicit] || 1) <= (LEVEL_RANK[actual] || 1) ? explicit : actual;
  }
  if (path === '/help' || path.startsWith('/help/')) return actual;
  if (path.startsWith('/compat')) return actual;
  return declaredLevel || actual;
}

function searchIndexForLevel(viewLevel, caps, user) {
  if (!user) return [];
  const groups = navFor(viewLevel, caps, {
    admin: user.level === 'admin', reseller: user.level !== 'user',
    lang: user.language || 'pl', mode: user.ui_mode || 'simple',
  });
  return groups.flatMap((g) => g.items.map((i) => ({ label: i.label, href: i.href, icon: i.icon, group: g.title })));
}

function entityIndexFor(user) {
  if (!user) return [];
  const items = [];
  try {
    const users = visibleUsers(user).slice(0, 50);
    for (const row of users) {
      if (row.id === user.id) continue;
      const base = user.level === 'admin' ? '/admin/users' : '/reseller/users';
      items.push({ label: `${row.username}${row.email ? ` · ${row.email}` : ''}`, href: `${base}/${row.id}`, group: user.level === 'admin' ? 'Użytkownicy' : 'Klienci', icon: 'users', keywords: `${row.username} ${row.email || ''} ${row.package || ''}` });
    }
    const domains = visibleDomains(user).slice(0, 50);
    for (const row of domains) {
      const href = user.level === 'admin' ? `/admin/dns?domain=${encodeURIComponent(row.name)}` : user.level === 'reseller' ? `/reseller/dns?domain=${encodeURIComponent(row.name)}` : '/user/domains';
      items.push({ label: row.name, href, group: 'Domeny', icon: 'globe', keywords: row.name });
    }
    if (user.level === 'user') {
      const ids = new Set(domains.map((row) => row.id));
      const mailboxes = all('SELECT * FROM email_accounts ORDER BY domain, local_part').filter((row) => ids.has(row.domain_id)).slice(0, 50);
      for (const row of mailboxes) items.push({ label: `${row.local_part}@${row.domain}`, href: `/user/email?domain=${encodeURIComponent(row.domain)}&q=${encodeURIComponent(row.local_part)}`, group: 'Skrzynki', icon: 'mail', keywords: `${row.local_part} ${row.domain}` });
    }
    if (user.level === 'admin' || user.level === 'reseller') {
      const tickets = user.level === 'admin'
        ? all("SELECT * FROM tickets WHERE status != 'closed' ORDER BY updated_at DESC LIMIT 30")
        : all("SELECT t.* FROM tickets t JOIN users u ON u.id = t.user_id WHERE u.owner = ? AND t.status != 'closed' ORDER BY t.updated_at DESC LIMIT 30", user.username);
      for (const row of tickets) {
        const base = user.level === 'admin' ? '/admin/tickets' : '/reseller/tickets';
        items.push({ label: `#${row.id} ${row.subject}`, href: `${base}/${row.id}`, group: 'Zgłoszenia', icon: 'ticket', keywords: `${row.subject} ${row.username || ''}` });
      }
    }
  } catch { /* entity search is best effort; never break the page */ }
  return items.slice(0, 120);
}

function impersonationBanner({ user, csrf }) {
  const view = user?.impersonation;
  if (!view) return '';
  const started = Number.isFinite(Date.parse(view.startedAt))
    ? new Date(view.startedAt).toLocaleString('pl-PL')
    : String(view.startedAt || '');
  return html`<div class="impersonation-banner u-s1" role="region" aria-label="Tryb podglądu konta"
    data-impersonation-banner data-actor="${view.actor}" data-subject="${view.subject}"
    data-read-only="${view.readOnly ? '1' : '0'}">
    <span class="u-s2" aria-hidden="true">${icon('eye', { size: 18 })}</span>
    <span>Podglądasz konto <strong>${view.subject}</strong> (${humanLevel(view.subjectLevel)}) jako <strong>${view.actor}</strong> (${humanLevel(view.actorLevel)}). Start: ${started}. ${view.readOnly ? 'Tryb tylko do odczytu.' : 'Tryb zapisu.'}</span>
    ${view.readOnly ? html`<form method="post" action="/impersonation/write" class="inline u-s3" data-confirm="Włączyć tryb zapisu? Zmiany będą wykonywane na koncie ${view.subject} i zostaną zapisane w audycie.">
      <input type="hidden" name="_csrf" value="${csrf}">
      <button class="btn btn-primary btn-sm" type="submit">Włącz tryb zapisu</button>
    </form>` : ''}
    <form method="post" action="/logout" class="inline u-s3" ${view.readOnly ? '' : ''}>
      <input type="hidden" name="_csrf" value="${csrf}">
      <input type="hidden" name="stop_impersonation" value="1">
      <button class="btn btn-secondary btn-sm" type="submit">Zakończ podgląd</button>
    </form>
  </div>`;
}

function adminContextNotice({ user, level, path }) {
  if (!user || user.level !== 'admin' || user.impersonation) return '';
  if (level === 'admin') return '';
  const p = String(path || '');
  if (!p.startsWith('/user') && !p.startsWith('/compat/user')) return '';
  return html`<div class="alert alert-info u-s4" role="status" data-admin-context-notice><strong>Widok administratora w interfejsie użytkownika.</strong>
    Dane i operacje dotyczą konta <strong>${user.username}</strong>, a nie wybranego klienta.
    Aby otworzyć konto klienta, użyj <a class="link" href="/admin/users">Admin → Użytkownicy → Podgląd</a>.</div>`;
}

/* OA-004: webmail has no panel SSO. Warn before the panel hands the user to a
   mailbox login instead of silently promising a passwordless hand-off. */
function webmailAccessNotice(path) {
  if (!String(path || '').startsWith('/user/email')) return '';
  return html`<dialog class="u-s5" id="webmail-access-notice" data-webmail-notice aria-labelledby="webmail-notice-title">
    <div class="u-s6">
      <h2 class="u-s7" id="webmail-notice-title">Webmail wymaga hasła skrzynki</h2>
      <p class="u-s8">Otworzysz webmail dla <strong data-webmail-mailbox>—</strong>.
        To wejście otwiera formularz logowania webmaila — <strong>potrzebne będzie hasło tej skrzynki</strong>.</p>
      <p class="small muted u-s9">Nie znasz hasła? Administrator lub reseller może je zresetować w liście skrzynek.</p>
      <div class="u-s10">
        <button type="button" class="btn btn-ghost" data-webmail-cancel>Anuluj</button>
        <button type="button" class="btn btn-primary" data-webmail-continue>Przejdź do logowania</button>
      </div>
    </div>
  </dialog>
  <script>
  (function () {
    var dialog = document.getElementById('webmail-access-notice');
    if (!dialog || typeof dialog.showModal !== 'function') return;
    var mailbox = dialog.querySelector('[data-webmail-mailbox]');
    var pending = '';
    document.addEventListener('click', function (event) {
      var link = event.target.closest && event.target.closest('a[href^="/webmail?email="]');
      if (!link) return;
      event.preventDefault();
      try {
        var url = new URL(link.href, location.origin);
        pending = url.search;
        mailbox.textContent = url.searchParams.get('email') || '—';
      } catch (e) { pending = ''; }
      dialog.showModal();
    });
    dialog.querySelector('[data-webmail-cancel]').addEventListener('click', function () { dialog.close(); });
    dialog.querySelector('[data-webmail-continue]').addEventListener('click', function () {
      dialog.close();
      location.href = '/webmail' + pending;
    });
  })();
  </script>`;
}

function brandMark(size = 30) {
  return raw(`<svg class="brand-mark" width="${size}" height="${size}" viewBox="0 0 32 32" aria-hidden="true">
    <defs><linearGradient id="om" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#38bdf8"/><stop offset="0.55" stop-color="#0a6daa"/><stop offset="1" stop-color="#0b3f69"/>
    </linearGradient></defs>
    <rect x="1" y="1" width="30" height="30" rx="9" fill="url(#om)"/>
    <path d="M16 8.5 23 22h-3.3l-1.2-2.6h-5L12.3 22H9Z" fill="#fff" opacity=".95"/>
    <path d="M16 13.2l-1.15 2.6h2.3Z" fill="#0a6daa"/>
  </svg>`);
}

/* Breadcrumbs are generated from the real route: every ancestor stays a link
   and the rendered page title is the final, non-interactive crumb. */
function breadcrumbs({ level, path, title, lang = 'pl' }) {
  const base = breadcrumbFor(path || '/').map((c) => ({ ...c, label: t(lang, c.label) }));
  const items = base.filter((c) => c.label && c.href).map((c) => ({ ...c }));
  if (!items.length) items.push({ label: LEVEL_LABEL[level] || 'Panel', href: `/${level}` });
  const label = String(title || '').trim();
  // The final route segment is often a generic verb (`new`, `create`, `edit`)
  // or a numeric id. The page title describes that step better, so drop the
  // duplicated segment instead of rendering "New / Add website".
  if (label && items.length > 1) {
    const last = items[items.length - 1];
    if (/^(new|create|edit|add|view|update|delete|move|settings|\d+)$/i.test(last.label)) items.pop();
    if (items.length > 1 && /^\d+$/.test(items[items.length - 1].label)) items.pop();
  }
  if (label) {
    const last = items[items.length - 1];
    if (last && last.label.toLowerCase() === label.toLowerCase()) last.label = label;
    else items.push({ label, href: '' });
  }
  const visible = items.length > 4
    ? [items[0], { label: '…', href: '' }, ...items.slice(-2)]
    : items;
  return html`<nav class="crumb breadcrumbs" aria-label="Breadcrumb">
    <ol>${visible.map((c, i) => {
      const current = i === visible.length - 1;
      return html`<li ${current ? raw('aria-current="page"') : ''}>${current || !c.href
        ? html`<span class="crumb-current">${c.label}</span>`
        : html`<a href="${c.href}">${c.label}</a>`}</li>`;
    })}</ol>
  </nav>`;
}

function autoRefreshControl() {
  return html`<button class="auto-refresh-toggle" type="button" data-toggle-auto-refresh data-interval="30"
    aria-pressed="false" title="Auto-refresh this page every 30 seconds">
    ${icon('refresh', { size: 14 })}
    <span class="auto-refresh-label">Auto-refresh</span>
    <span class="auto-refresh-state" data-ar-state>Off</span>
  </button>`;
}

function sidebar({ user, level, caps, path, counts, storage, version, brandOverride = null }) {
  const brand = brandOverride?.name || setting('brand_name', 'OpenAdmin');
  const subtitle = brandOverride?.subtitle || setting('brand_subtitle', level === 'admin' ? 'Server' : level === 'reseller' ? 'Reseller' : 'Control Panel');
  const logo = brandOverride?.logo || setting('brand_logo', '');
  let teamPermissions = null;
  try { teamPermissions = JSON.parse(user?.team_permissions || 'null'); } catch { teamPermissions = null; }
  const groups = navFor(level, caps, { admin: user.level === 'admin', reseller: user.level !== 'user', lang: user?.language || 'pl', mode: user?.ui_mode || 'simple', teamPermissions });
  const activeGroupIndex = groups.findIndex((g) => g.items.some((i) => isActive(i.href, path)));
  return html`<aside class="sidebar" id="sidebar" data-sidebar aria-label="Panel navigation">
    <div class="sidebar-brand">
      <a href="/${level}" class="brand-link">
        ${logo ? html`<img class="brand-logo" src="${logo}" alt="${brand}" width="34" height="34">` : brandMark(34)}
        <span class="brand-text"><strong>${brand}</strong><em>${subtitle}</em></span>
      </a>
      <button class="icon-btn only-mobile" type="button" data-sidebar-close aria-label="Close menu">${icon('x', { size: 18 })}</button>
    </div>

    <nav class="level-switch" aria-label="Panel level">
      ${user.level === 'admin' ? html`<a class="level-pill ${level === 'admin' ? 'active' : ''}" href="/admin" ${level === 'admin' ? raw('aria-current="page"') : ''}>Admin</a>` : ''}
      ${user.level !== 'user' ? html`<a class="level-pill ${level === 'reseller' ? 'active' : ''}" href="/reseller" ${level === 'reseller' ? raw('aria-current="page"') : ''}>Reseller</a>` : ''}
      <a class="level-pill ${level === 'user' ? 'active' : ''}" href="/user" ${level === 'user' ? raw('aria-current="page"') : ''}>User</a>
    </nav>

    <nav class="nav" aria-label="Main navigation" data-nav-scroll>
      ${groups.map((g, gi) => {
        const hasActive = g.items.some((i) => isActive(i.href, path));
        const openByDefault = hasActive || (activeGroupIndex === -1 && gi === 0);
        return html`<details class="nav-group" data-nav-group="${g.title}" ${openByDefault ? raw('open') : ''}>
        <summary class="nav-group-title"><span>${g.title}</span><span class="nav-group-tail">${hasActive ? html`<span class="nav-group-active" aria-hidden="true"></span>` : ''}${icon('chevronDown', { size: 14, cls: 'chev' })}</span></summary>
        <ul class="nav-list">
          ${g.items.map((i) => {
            const active = isActive(i.href, path);
            return html`<li>
            <a class="nav-item ${active ? 'active' : ''}" href="${i.href}" data-nav ${active ? raw('aria-current="page"') : ''} title="${i.label}">
              <span class="nav-ico">${icon(i.icon, { size: 18 })}</span>
              <span class="nav-label">${i.label}</span>
              ${i.badge ? html`<span class="nav-badge">${i.badge}</span>` : ''}
              ${counts?.[i.key] ? html`<span class="nav-badge subtle">${counts[i.key]}</span>` : ''}
            </a>
          </li>`;
          })}
        </ul>
      </details>`;
      })}
    </nav>

    <div class="sidebar-foot">
      ${storage ? html`<div class="storage-widget">
        <div class="storage-head"><span>Disk usage</span><strong>${formatBytes(storage.used)}</strong></div>
        <div class="progress ${storage.percent > 90 ? 'danger' : storage.percent > 75 ? 'warn' : ''}" role="progressbar" aria-label="Disk usage" aria-valuenow="${storage.percent}" aria-valuemin="0" aria-valuemax="100"><span class="${pctClass(storage.percent)}"></span></div>
        <div class="storage-sub"><span>${storage.percent}% of ${storage.total ? formatBytes(storage.total) : 'unlimited'}</span><span>${storage.files} files</span></div>
      </div>` : ''}
      <div class="sidebar-meta">
        <span>${brand} <span class="sidebar-version">v${version}</span></span>
        <span class="badge badge-ok">Free</span>
      </div>
    </div>
  </aside>`;
}

function topbar({ user, level, path, csrf, notifications, title, notifyUrl = '' }) {
  const count = Number(notifications) || 0;
  const pl = (user.language || 'pl') !== 'en';
  return html`<header class="topbar" data-topbar>
    <div class="topbar-left">
      <button class="icon-btn only-mobile" type="button" data-sidebar-open aria-label="${pl ? 'Otwórz menu' : 'Open menu'}" aria-controls="sidebar" aria-expanded="false">${icon('menu', { size: 20 })}</button>
      ${breadcrumbs({ level, path, title, lang: user.language || 'pl' })}
    </div>
    <div class="topbar-center">
      <button class="search-trigger" type="button" data-open-search aria-keyshortcuts="Control+K Meta+K">
        ${icon('search', { size: 16 })}<span>${pl ? 'Szukaj stron i poleceń…' : 'Search pages and commands…'}</span><kbd data-shortcut>⌘K</kbd>
      </button>
    </div>
    <div class="topbar-right">
      <div class="live-pill" role="status" data-live-pill data-live-url="/healthz" data-live-interval="60" title="${pl ? 'Status na żywo — sprawdza /healthz' : 'Live status — checks /healthz'}">
        <span class="live-dot" aria-hidden="true"></span>
        <span class="live-label" data-live-label>${pl ? 'Online' : 'Live'}</span>
        <span class="live-meta" data-live-meta>${pl ? 'sprawdzanie…' : 'checking…'}</span>
      </div>
      <span class="topbar-divider" aria-hidden="true"></span>
      <button class="icon-btn topbar-search-btn" type="button" data-open-search aria-label="${pl ? 'Szukaj stron i poleceń' : 'Search pages and commands'}">${icon('search', { size: 18 })}</button>
      <button class="icon-btn" type="button" data-pwa-install hidden aria-label="${pl ? 'Zainstaluj panel jako aplikację' : 'Install panel as an app'}" title="${pl ? 'Zainstaluj panel jako aplikację' : 'Install panel as an app'}">${icon('download', { size: 18 })}</button>
      <a class="icon-btn" href="/help" aria-label="${pl ? 'Pomoc i dokumentacja' : 'Help and documentation'}" title="${pl ? 'Pomoc i dokumentacja' : 'Help and documentation'}">${icon('info', { size: 18 })}</a>
      <a class="icon-btn bell-btn" href="/${level}/messages" data-bell
        aria-label="${pl ? 'Powiadomienia' : 'Notifications'}${count ? (pl ? ` (${count} nieprzeczytane)` : ` (${count} unread)`) : ''}"
        title="${pl ? 'Powiadomienia' : 'Notifications'}" data-badge="${count}"
        data-badge-url="${notifyUrl || '/api/v1/notifications?limit=1'}" data-badge-interval="30">
        ${icon('bell', { size: 19 })}
        <span class="notify-count" data-badge-count ${count ? '' : raw('hidden')}>${count > 99 ? '99+' : count}</span>
      </a>
      <button class="icon-btn theme-toggle" type="button" data-toggle-theme data-no-theme-label-mobile
        aria-pressed="false" aria-label="${pl ? 'Przełącz na tryb ciemny' : 'Switch to dark mode'}" title="${pl ? 'Przełącz na tryb ciemny' : 'Switch to dark mode'}">
        <span class="theme-ico" data-theme-icon="moon">${icon('moon', { size: 19 })}</span>
        <span class="theme-ico" data-theme-icon="sun" hidden>${icon('sun', { size: 19 })}</span>
        <span class="theme-label" data-theme-label>${pl ? 'Ciemny' : 'Dark'}</span>
      </button>
      <div class="menu">
        <button class="avatar-btn" type="button" data-menu-toggle aria-haspopup="true" aria-expanded="false" aria-controls="user-menu">
          <span class="avatar">${user.username.slice(0, 1).toUpperCase()}</span>
          <span class="avatar-meta"><strong>${user.username}</strong><em>${humanLevel(user.level)}</em></span>
          ${icon('chevronDown', { size: 14, cls: 'avatar-chev' })}
        </button>
        <div class="menu-pop" id="user-menu" data-menu hidden role="menu" aria-label="${pl ? 'Menu konta' : 'Account menu'}">
          <div class="menu-head"><strong>${user.username}</strong><span>${user.email || ''}</span></div>
          <a class="menu-item" role="menuitem" href="/user/password">${icon('key', { size: 16 })} ${pl ? 'Zmień hasło' : 'Change password'}</a>
          <a class="menu-item" role="menuitem" href="/user/login-keys">${icon('shield', { size: 16 })} ${pl ? 'Klucze logowania' : 'Login keys'}</a>
          <a class="menu-item" role="menuitem" href="/user/statistics">${icon('chart', { size: 16 })} ${pl ? 'Moje statystyki' : 'My statistics'}</a>
          <div class="menu-sep" role="separator"></div>
          <form method="post" action="/logout" class="menu-form u-s11">
            <input type="hidden" name="_csrf" value="${csrf}">
            <button class="menu-item menu-item-danger u-s12" role="menuitem" type="submit">${icon('logout', { size: 16 })} ${pl ? 'Wyloguj' : 'Sign out'}</button>
          </form>
        </div>
      </div>
    </div>
  </header>`;
}


/* Server-side CSRF safety net: feature pages render a lot of small POST forms
   (row actions, toggles, inline edit forms). They all need the session token in
   the raw HTML, before any client JS runs. Apply it once to the rendered page
   rather than asking every feature to remember the hidden input. */
function withCsrf(markup, csrf) {
  if (!csrf) return String(markup ?? '');
  return String(markup ?? '').replace(/<form\b[^>]*>[\s\S]*?<\/form>/gi, (form) => {
    const open = form.match(/^<form\b[^>]*>/i)?.[0] || '';
    if (!/method\s*=\s*["']?post/i.test(open)) return form;
    if (/name\s*=\s*["']_csrf["']/i.test(form)) return form;
    return form.replace(open, `${open}<input type="hidden" name="_csrf" value="${e(csrf)}" data-csrf-server>`);
  });
}

function panelBrand(user, level) {
  const owner = user?.team_owner || (level === 'user' ? user?.owner : '');
  if (!owner) return null;
  try {
    const raw = JSON.parse(setting(`reseller_brand:${owner}`, '') || 'null');
    if (!raw || !raw.name) return null;
    return { name: String(raw.name), logo: String(raw.logo || ''), subtitle: 'Portal klienta', footer: String(raw.footer || '') };
  } catch { return null; }
}

export function renderPage({
  title, subtitle = '', body, user, level, caps, active = '', csrf, flash = null,
  actions = [], counts = null, storage = null, wide = false, searchIndex = [], notifyUrl = '',
}) {
  const path = active || '/';
  const pl = (user.language || 'pl') !== 'en';
  const viewLevel = layoutLevelFor(path, level, user);
  const navIndex = viewLevel === level ? searchIndex : searchIndexForLevel(viewLevel, caps, user);
  const brandOverride = panelBrand(user, level);
  const brandName = brandOverride?.name || setting('brand_name', 'OpenAdmin');
  const footerBrand = brandOverride?.footer || setting('brand_footer', `OpenAdmin ${VERSION} · free & open source (AGPL-3.0) · unlimited accounts`);
  const docTitle = title ? `${title} · ${brandName}` : brandName;
  const page = html`<!DOCTYPE html>
<html lang="${htmlLang(user.language || 'pl')}" data-skin="${user.skin || 'evolution'}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="theme-color" content="#f5f7fa">
  <meta name="csrf-token" content="${csrf}">
  <title>${docTitle}</title>
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="apple-touch-icon" href="/assets/pwa-192.png">
  <link rel="stylesheet" href="/assets/app.css?v=${VERSION}">
  <script>try{var m=localStorage.getItem('oa_theme');if(m==='dark'||(!m&&window.matchMedia('(prefers-color-scheme: dark)').matches&&localStorage.getItem('oa_theme')!=='light'))document.documentElement.dataset.mode='dark';}catch(e){}</script>
</head>
<body class="app-body" data-page="${path}" data-level="${viewLevel}">
  <a class="skip-link" href="#main-content">${pl ? 'Przejdź do treści' : 'Skip to content'}</a>
  ${impersonationBanner({ user, csrf })}
  <div class="app-shell">
    ${sidebar({ user, level: viewLevel, caps, path, counts, storage, version: VERSION, brandOverride })}
    <div class="app-main">
      ${topbar({ user, level: viewLevel, path, csrf, title, notifications: counts?.notifications || 0, notifyUrl })}
      <main class="content ${wide ? 'content-wide' : ''}" id="main-content" tabindex="-1">
        ${setting('template:header.html', '') ? raw(`<div class="template-header">${setting('template:header.html', '')}</div>`) : ''}
        ${adminContextNotice({ user, level: viewLevel, path })}
        ${flash ? html`<div class="flash flash-${flash.type || 'ok'}" role="status" data-flash>${icon(flash.type === 'error' ? 'alert' : 'check', { size: 18 })}<span>${flash.message}</span><button class="icon-btn" type="button" data-dismiss aria-label="Dismiss message">${icon('x', { size: 14 })}</button></div>` : ''}
        <div class="page-head reveal">
          <div class="page-head-text">
            <h1>${title}</h1>
            ${subtitle ? html`<p>${subtitle}</p>` : ''}
          </div>
          <div class="page-head-side">
            <div class="page-head-tools">
              <span class="refresh-stamp" data-refresh-stamp hidden></span>
              ${autoRefreshControl()}
            </div>
            ${actions.length ? html`<div class="page-actions">${actions}</div>` : ''}
          </div>
        </div>
        ${body}
        ${setting('template:footer.html', '') ? raw(`<div class="template-footer">${setting('template:footer.html', '')}</div>`) : ''}
      </main>
      <footer class="app-footer">
        <span>${footerBrand}</span>
        <span class="footer-links"><a href="/api/v1/openapi.json">API</a><a href="/help">${pl ? 'Dokumentacja' : 'Documentation'}</a><a href="/admin/license">${pl ? 'Licencja' : 'License'}</a></span>
      </footer>
    </div>
  </div>
  <button class="sidebar-scrim" type="button" data-sidebar-close aria-label="${pl ? 'Zamknij nawigację' : 'Close navigation'}" hidden></button>
  <div class="cmd-palette" id="cmdPalette" hidden>
    <div class="cmd-box" role="dialog" aria-modal="true" aria-label="${pl ? 'Paleta poleceń' : 'Command palette'}">
      <div class="cmd-input">${icon('search', { size: 18 })}<input type="text" id="cmdInput" placeholder="${pl ? 'Szukaj stron, ustawień i poleceń…' : 'Search pages, settings and commands…'}" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="cmdResults" aria-haspopup="listbox"><kbd>esc</kbd></div>
      <div class="cmd-results" id="cmdResults" role="listbox" aria-label="${pl ? 'Polecenia i strony' : 'Commands and pages'}"></div>
      <div class="cmd-foot"><span><kbd>↑</kbd><kbd>↓</kbd> ${pl ? 'nawiguj' : 'navigate'}</span><span><kbd>↵</kbd> ${pl ? 'otwórz' : 'open'}</span><span><kbd>esc</kbd> ${pl ? 'zamknij' : 'close'}</span></div>
    </div>
  </div>
  <div class="toast-stack" id="toasts" aria-live="polite" aria-atomic="false"></div>
  <div class="live-region" data-live-region role="status" aria-live="polite" aria-atomic="true"></div>
  ${webmailAccessNotice(path)}
  <script>window.OA_CSRF=${raw(JSON.stringify(csrf || ''))};window.OA_PAGE=${raw(JSON.stringify({ level: viewLevel, path, title }))};</script>
  <script type="application/json" id="oa-nav-index">${raw(JSON.stringify(navIndex))}</script>
  <script type="application/json" id="oa-entity-index">${raw(JSON.stringify(entityIndexFor(user)))}</script>
  <script src="/assets/app.js?v=${VERSION}" defer></script>
  <script src="/assets/i18n.js?v=${VERSION}" defer></script>
</body>
</html>`;
  return raw(withCsrf(page.value, csrf));
}

export function renderLogin({ message = '', error = '', csrf = '', serverName = '', demo = false, notice = '', locale = 'en', brand = null, reseller = '', ssoUrl = '' }) {
  const pl = String(locale).toLowerCase().startsWith('pl');
  const brandName = brand?.name || setting('brand_name', 'OpenAdmin');
  const brandLogo = brand?.logo || '';
  const t = (en, plText) => (pl ? plText : en);
  const demoAccounts = demo
    ? html`<div class="demo-strip">
        <div class="demo-title">${icon('sparkles', { size: 16 })} ${t('Live demo accounts', 'Konta demonstracyjne')} <span class="demo-dev">${t('development only', 'tylko środowisko deweloperskie')}</span></div>
        <div class="demo-grid">
          <button type="button" class="demo-chip" data-demo-user="demouser" data-demo-pass="demo"><strong>User</strong><span>demouser / demo</span></button>
          <button type="button" class="demo-chip" data-demo-user="demoreseller" data-demo-pass="demo"><strong>Reseller</strong><span>demoreseller / demo</span></button>
          <button type="button" class="demo-chip" data-demo-user="demoadmin" data-demo-pass="demo"><strong>Admin</strong><span>demoadmin / demo</span></button>
        </div>
      </div>`
    : '';
  return html`<!DOCTYPE html>
<html lang="${pl ? 'pl' : 'en'}" data-skin="evolution">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="theme-color" content="#f5f7fa">
  <meta name="csrf-token" content="${csrf}">
  <title>${t('Sign in', 'Zaloguj się')} · ${brandName}</title>
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="apple-touch-icon" href="/assets/pwa-192.png">
  <link rel="stylesheet" href="/assets/app.css?v=${VERSION}">
  <script>try{var m=localStorage.getItem('oa_theme');if(m==='dark'||(!m&&window.matchMedia('(prefers-color-scheme: dark)').matches&&localStorage.getItem('oa_theme')!=='light'))document.documentElement.dataset.mode='dark';}catch(e){}</script>
</head>
<body class="login-body">
  <div class="login-wrap">
    <section class="login-panel">
      <div class="login-brand">
        <a class="brand-link" href="/">${brandLogo ? html`<img class="brand-logo" src="${brandLogo}" alt="${brandName}" width="38" height="38">` : brandMark(38)}<span class="brand-text"><strong>${brandName}</strong><em>${brand ? 'Portal klienta' : (serverName || 'Hosting Control Panel')}</em></span></a>
      </div>
      <div class="login-card reveal">
        ${setting('template:login.html', '') ? raw(`<div class="template-login">${setting('template:login.html', '')}</div>`) : ''}
        <h1>${t('Sign in to your panel', 'Zaloguj się do panelu')}</h1>
        <p class="login-sub">${t('Use the same credentials for admin, reseller and user access.', 'Użyj tych samych danych do panelu administratora, resellera i użytkownika.')}</p>
        ${error ? html`<div class="alert alert-danger" role="alert">${icon('alertCircle', { size: 18 })}<div>${error}</div></div>` : ''}
        ${notice ? html`<div class="alert alert-warn" role="status">${icon('info', { size: 18 })}<div>${notice}</div></div>` : ''}
        <form method="post" action="/login" class="login-form" autocomplete="on">
          <input type="hidden" name="_csrf" value="${csrf}">
          <input type="hidden" name="redirect" value="${message || ''}">
          ${reseller ? html`<input type="hidden" name="reseller" value="${reseller}">` : ''}
          <label class="field-label" for="username">${t('Username', 'Nazwa użytkownika')}</label>
          <div class="input-icon">${icon('user', { size: 18 })}<input id="username" name="username" type="text" required autofocus autocomplete="username" placeholder="${t('your-username', 'twoja-nazwa')}"></div>
          <label class="field-label" for="password">${t('Password', 'Hasło')}</label>
          <div class="input-icon">${icon('lock', { size: 18 })}<input id="password" name="password" type="password" required autocomplete="current-password" placeholder="••••••••"></div>
          <div class="login-row">
            <label class="check-field small"><input type="checkbox" name="remember" value="1" checked><span>${t('Remember me', 'Zapamiętaj mnie')}</span></label>
            <a href="/lost-password" class="link">${t('Forgot password?', 'Nie pamiętasz hasła?')}</a>
          </div>
          <button class="btn btn-primary btn-block btn-lg" type="submit">${icon('arrowRight', { size: 18 })}<span>${t('Sign in', 'Zaloguj się')}</span></button>
        </form>
        ${ssoUrl ? html`<div class="login-sso"><a class="btn btn-secondary btn-block" href="${ssoUrl}">${t('Sign in with SSO', 'Zaloguj przez SSO')}</a></div>` : ''}
        ${demoAccounts}
        ${notice ? '' : ''}
        <p class="login-help">${t('Need an account? Contact your hosting provider. This panel is free software under the AGPL-3.0.', 'Nie masz konta? Skontaktuj się z hostingodawcą. Panel jest wolnym oprogramowaniem na licencji AGPL-3.0.')}</p>
      </div>
      <footer class="login-foot"><span>${brandName} v${VERSION}</span><span>${t('100% free · no license fees', '100% darmowy · bez opłat licencyjnych')}</span></footer>
    </section>
    <aside class="login-aside">
      <div class="aside-glow"></div>
      <div class="aside-inner">
        <span class="pill-light">${icon('gift', { size: 15 })} ${t('Free forever · unlimited domains', 'Darmowy na zawsze · bez limitu domen')}</span>
        <h2>${t('Everything your server needs,', 'Wszystko, czego potrzebuje Twój serwer,')}<br>${t('nothing you have to pay for.', 'bez opłat licencyjnych.')}</h2>
        <p>${t('A DirectAdmin-compatible control panel for admins, resellers and users — domains, DNS, email, databases, files, backups and SSL in one place.', 'Panel zgodny z DirectAdmin dla administratorów, resellerów i użytkowników — domeny, DNS, poczta, bazy danych, pliki, kopie zapasowe i SSL w jednym miejscu.')}</p>
        <ul class="aside-list">
          <li>${icon('check', { size: 16 })} ${t('Admin · Reseller · User panels', 'Panele administratora · resellera · użytkownika')}</li>
          <li>${icon('check', { size: 16 })} ${t('DirectAdmin-compatible CMD_API', 'Zgodny CMD_API DirectAdmin')}</li>
          <li>${icon('check', { size: 16 })} ${t('Free licensing, unlimited accounts', 'Darmowa licencja, bez limitu kont')}</li>
        </ul>
        <div class="aside-stats">
          <div><strong>3</strong><span>panel levels</span></div>
          <div><strong>110</strong><span>mapped commands</span></div>
          <div><strong>€0</strong><span>forever</span></div>
        </div>
      </div>
      <div class="aside-art" aria-hidden="true">
        <div class="mock-window">
          <div class="mock-top"><i></i><i></i><i></i></div>
          <div class="mock-body">
            <div class="mock-side"></div>
            <div class="mock-main"><div class="mock-bar w60"></div><div class="mock-tiles"><i></i><i></i><i></i></div><div class="mock-line w80"></div><div class="mock-line w50"></div><div class="mock-line w70"></div></div>
          </div>
        </div>
      </div>
    </aside>
  </div>
  <script src="/assets/app.js?v=${VERSION}" defer></script>
  <script src="/assets/i18n.js?v=${VERSION}" defer></script>
</body>
</html>`;
}

export function renderError({ code = 404, title = 'Not found', message = '', user = null, level = 'user' }) {
  const pl = (user?.language || 'pl') !== 'en';
  const labels = { 'Page not found': 'Nie znaleziono strony', 'Something went wrong': 'Coś poszło nie tak', 'Not found': 'Nie znaleziono' };
  const shownTitle = pl ? (labels[title] || title) : title;
  const shownMessage = message || (pl ? 'Nie znaleziono żądanej strony.' : 'The page you requested could not be found.');
  const body = html`<div class="error-page">
    <div class="error-code">${code}</div>
    <h2>${shownTitle}</h2>
    <p>${shownMessage}</p>
    <a class="btn btn-primary" href="/${level}">${icon('home', { size: 16 })}<span>${pl ? 'Wróć do pulpitu' : 'Back to dashboard'}</span></a>
  </div>`;
  if (!user) {
    return html`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${code} · OpenAdmin</title><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"></head><body class="login-body"><div class="login-wrap single">${body}</div></body></html>`;
  }
  return renderPage({ title, body, user, level, caps: {}, active: '', csrf: '', subtitle: '' });
}
