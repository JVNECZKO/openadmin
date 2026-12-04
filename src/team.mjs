// Reseller team members with a small, explicit permission matrix.
import { all, get, run, nowIso, hashPassword, audit } from './db.mjs';
import { passwordPolicyError } from './security.mjs';

export const TEAM_ROLES = Object.freeze({
  manager: { label: 'Manager', permissions: ['customers', 'domains', 'tickets', 'billing', 'backups', 'settings'] },
  support: { label: 'Wsparcie', permissions: ['customers', 'domains', 'tickets', 'backups'] },
  billing: { label: 'Rozliczenia', permissions: ['customers', 'tickets', 'billing'] },
  viewer: { label: 'Tylko podgląd', permissions: [] },
});

export const TEAM_PERMISSIONS = Object.freeze({
  customers: 'Klienci i konta',
  domains: 'Domeny klientów',
  tickets: 'Zgłoszenia',
  billing: 'Faktury i płatności',
  backups: 'Backupy',
  settings: 'Ustawienia resellera',
});

export function teamOwnerOf(user) {
  return user?.team_owner || (user?.level === 'reseller' ? user.username : '');
}

export function isTeamMember(user) {
  return !!(user?.team_owner && user?.team_role);
}

export function permissionsFor(user) {
  if (!isTeamMember(user)) return null;
  try { return new Set(JSON.parse(user.team_permissions || '[]')); } catch { return new Set(); }
}

/** Normal owner accounts have every right; team members only their matrix. */
export function canTeam(user, permission) {
  if (!user) return false;
  if (user.level === 'admin') return true;
  if (!isTeamMember(user)) return user.level === 'reseller';
  return permissionsFor(user).has(String(permission));
}

export function teamScope(user) {
  return user?.team_owner || user?.username || '';
}

export function listTeam(owner) {
  return all('SELECT id, username, email, team_owner, team_role, team_permissions, suspended, created_at, last_login FROM users WHERE team_owner = ? ORDER BY username', String(owner || ''));
}

export function createTeamMember(owner, input = {}, actor = owner) {
  const username = String(input.username || '').trim().toLowerCase();
  const email = String(input.email || '').trim();
  const role = String(input.role || 'viewer');
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(username)) return { ok: false, error: 'Login musi mieć 3–64 znaki: litery, cyfry, kropka, myślnik lub podkreślenie' };
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'Nieprawidłowy e-mail' };
  if (!TEAM_ROLES[role]) return { ok: false, error: 'Nieprawidłowa rola zespołu' };
  if (get('SELECT id FROM users WHERE username = ?', username)) return { ok: false, error: 'Taki login już istnieje' };
  const policy = passwordPolicyError(String(input.password || ''));
  if (policy) return { ok: false, error: policy };
  const permissions = TEAM_ROLES[role].permissions;
  const result = run(`INSERT INTO users(username,password,email,level,owner,package,team_owner,team_role,team_permissions,suspended,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`, username, hashPassword(String(input.password)), email, 'reseller', null, 'reseller_default', owner, role, JSON.stringify(permissions), 0, nowIso());
  try { audit(actor, 'reseller', 'team.create', username, ''); } catch { /* best effort */ }
  return { ok: true, id: Number(result.lastInsertRowid), username, role };
}

export function removeTeamMember(owner, id, actor = owner) {
  const member = get('SELECT * FROM users WHERE id = ? AND team_owner = ?', Number(id), String(owner || ''));
  if (!member) return { ok: false, error: 'Nie znaleziono członka zespołu' };
  run('DELETE FROM users WHERE id = ?', member.id);
  try { audit(actor, 'reseller', 'team.delete', member.username, ''); } catch { /* best effort */ }
  return { ok: true };
}
