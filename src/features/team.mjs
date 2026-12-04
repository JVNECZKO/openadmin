// Reseller team accounts: roles, permission matrix and owner-only management.
import { html as h } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert, kvList } from '../ui/components.mjs';
import { TEAM_ROLES, TEAM_PERMISSIONS, listTeam, createTeamMember, removeTeamMember, isTeamMember } from '../team.mjs';

const A = '/reseller/team';

function ownerGuard(ctx) {
  if (!ctx.user || ctx.user.level !== 'reseller' || isTeamMember(ctx.user)) {
    return ctx.redirect('/reseller?flash=' + encodeURIComponent('Zarządzanie zespołem jest dostępne tylko dla właściciela') + '&type=error');
  }
  return null;
}

export function register(router) {
  router.get(A, (ctx) => {
    const deny = ownerGuard(ctx); if (deny) return deny;
    const members = listTeam(ctx.user.username);
    const roleRows = Object.entries(TEAM_ROLES).map(([key, role]) => ({ key, label: role.label, permissions: role.permissions }));
    const body = h`
      ${alert('Członkowie zespołu logują się jak reseller, ale widzą tylko klientów właściciela i mają ograniczenia roli. Właściciel zawsze zachowuje pełny dostęp.', 'info')}
      ${card('Dodaj członka zespołu', h`${!ctx.user.team_owner ? h`<form method="post" action="${A}" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="tm-user">Login</label><input id="tm-user" name="username" required minlength="3" maxlength="64" pattern="[a-z0-9][a-z0-9._-]*"></div>
          <div class="field"><label class="field-label" for="tm-email">E-mail</label><input id="tm-email" name="email" type="email"></div>
          <div class="field"><label class="field-label" for="tm-role">Rola</label><select id="tm-role" name="role">${roleRows.map((role) => h`<option value="${role.key}">${role.label}</option>`)}</select></div>
          <div class="field"><label class="field-label" for="tm-pass">Hasło startowe</label><input id="tm-pass" name="password" type="password" required minlength="10" autocomplete="new-password"></div>
        </div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Utwórz konto zespołu</button></div>
      </form>` : ''}`, { sub: 'Hasło musi mieć min. 10 znaków; wymień je po pierwszym logowaniu.' })}
      ${card('Członkowie', members.length ? table({
        columns: [
          { label: 'Login', render: (m) => h`<span class="cell-strong">${m.username}</span><span class="cell-sub">${m.email || 'bez e-maila'}</span>` },
          { label: 'Rola', render: (m) => badge(TEAM_ROLES[m.team_role]?.label || m.team_role, 'brand') },
          { label: 'Uprawnienia', render: (m) => { let list = []; try { list = JSON.parse(m.team_permissions || '[]'); } catch { /* ignore */ } return h`<span class="small muted">${list.map((p) => TEAM_PERMISSIONS[p] || p).join(', ') || 'tylko podgląd'}</span>`; } },
          { label: 'Ostatnie logowanie', render: (m) => m.last_login || '—' },
        ],
        rows: members,
        actions: [{ label: 'Usuń', form: (m) => `${A}/${m.id}/delete`, icon: 'trash', danger: true, confirm: (m) => `Usunąć konto zespołu ${m.username}?` }],
        empty: 'Brak członków zespołu.',
      }) : '<p class="small muted">Zespół jest pusty. Dodaj pierwszą osobę powyżej.</p>', { padded: false })}
      ${card('Macierz uprawnień', h`${table({
        columns: [
          { label: 'Rola', render: (row) => badge(row.label, 'brand') },
          { label: 'Uprawnienia', render: (row) => row.permissions.map((p) => TEAM_PERMISSIONS[p] || p).join(', ') || 'tylko podgląd' },
        ],
        rows: roleRows,
      })}`, { sub: 'Właściciel ma zawsze wszystkie uprawnienia' })}
      ${card('Konto właściciela', kvList([['Login', ctx.user.username], ['Poziom', 'Reseller (właściciel)'], ['Zespół', String(members.length)]]))}`;
    return page(ctx, { title: 'Zespół resellera', subtitle: 'Role i uprawnienia współpracowników', body });
  });

  router.post(A, (ctx) => {
    const deny = ownerGuard(ctx); if (deny) return deny;
    const result = createTeamMember(ctx.user.username, ctx.body, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? `Dodano ${result.username} (${result.role})` : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/:id/delete`, (ctx) => {
    const deny = ownerGuard(ctx); if (deny) return deny;
    const result = removeTeamMember(ctx.user.username, ctx.params.id, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Konto zespołu usunięte' : result.error)}${result.ok ? '' : '&type=error'}`);
  });
}
