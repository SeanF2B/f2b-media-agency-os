// F2B Agency OS · one rule for "which client sub-accounts may this person see?"
//
// Fails closed: a sub-account person whose client list is missing sees NO clients (never "all clients").
// Agency admins (workspace owner, saved admin email, role Owner/Admin) get `null` = every client.
// Plain JS so it runs in the worker and in node tests (tests/client-scope.test.mjs).

const SUB_ACCOUNT_ROLES = new Set(['Sub-account Admin', 'Sub-account Manager', 'Sub-account User', 'Sub-account Viewer']);
const ROLE_CLIENTS_DEFAULT = new Set(['Owner', 'Admin', 'Account Manager', 'Viewer', ...SUB_ACCOUNT_ROLES]);

const norm = (v) => String(v ?? '').trim().toLowerCase();

/** True for anyone who belongs to a single client sub-account (by type or by role). */
export function isSubAccountMember(member) {
  if (!member) return false;
  return member.staffType === 'subaccount' || SUB_ACCOUNT_ROLES.has(String(member.role || '')) || /^Sub-account /.test(String(member.role || ''));
}

/** The signed-in person's (non-bot) staff profile, matched by id or email. */
export function findProfile(data, user) {
  if (!data || !user) return undefined;
  const email = norm(user.email);
  return (data.staff || []).find((m) => m && !m.isBot && ((user.userId && m.id === user.userId) || (email && norm(m.email) === email)));
}

/** Workspace owner or agency Admin. Sub-account roles never count, whatever their permissions say. */
export function isAgencyAdmin(data, user, ownerIdFromRow) {
  if (!data || !user) return false;
  if (user.userId && (data.ownerId === user.userId || (ownerIdFromRow && ownerIdFromRow === user.userId))) return true;
  if (user.email && norm(data.settings?.adminEmail) && norm(data.settings.adminEmail) === norm(user.email)) return true;
  const p = findProfile(data, user);
  return Boolean(p && !isSubAccountMember(p) && (p.role === 'Owner' || p.role === 'Admin'));
}

/**
 * Client ids this person may see.
 *  - null            → agency admin: every client
 *  - Set (maybe empty) → only these
 * Rule order matches /api/workspace: explicit clientAccessIds wins; sub-account people without a list get nothing;
 * agency staff with the "clients" permission see all; otherwise only clients of tasks assigned to them.
 */
export function allowedClientIds(data, user, ownerIdFromRow) {
  if (isAgencyAdmin(data, user, ownerIdFromRow)) return null;
  const p = findProfile(data, user);
  if (!p) return new Set();
  const known = new Set((data.clients || []).map((c) => String(c?.id || '')).filter(Boolean));
  if (Array.isArray(p.clientAccessIds)) return new Set(p.clientAccessIds.map(String).filter((id) => known.has(id)));
  if (isSubAccountMember(p)) return new Set();
  const clientsPerm = p.permissions && typeof p.permissions.clients === 'boolean' ? p.permissions.clients : ROLE_CLIENTS_DEFAULT.has(String(p.role || ''));
  if (clientsPerm) return known;
  return new Set((data.tasks || []).filter((t) => t && t.assigneeId === p.id && t.clientId).map((t) => String(t.clientId)).filter((id) => known.has(id)));
}

/** true when `clientId` is allowed. Blank client ids (agency-level items) are only allowed for admins. */
export function canSeeClient(allowed, clientId) {
  if (allowed === null) return true;
  const id = String(clientId || '');
  return Boolean(id) && allowed.has(id);
}

/** Staff save guard: every sub-account person always carries a client list (missing → []), so no reader can fail open. */
export function normalizeStaffClientAccess(staff) {
  if (!Array.isArray(staff)) return staff;
  return staff.map((m) => (m && !m.isBot && isSubAccountMember(m) && !Array.isArray(m.clientAccessIds) ? { ...m, clientAccessIds: [] } : m));
}
