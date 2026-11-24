export type TeamPermissions = {
  overview: boolean;
  clients: boolean;
  projects: boolean;
  tasks: boolean;
  allTasks: boolean;
  aiTasks: boolean;
  aiApprovals: boolean;
  aiCompletedTasks: boolean;
  timesheets: boolean;
  allTimesheets: boolean;
  team: boolean;
  vault: boolean;
  finance: boolean;
  aiAssistant: boolean;
  clientActivity: boolean;
  allActivity: boolean;
  reports: boolean;
  scheduling: boolean;
  allAppointments: boolean;
  manageScheduling: boolean;
};

export const fullTeamPermissions: TeamPermissions = {
  overview: true,
  clients: true,
  projects: true,
  tasks: true,
  allTasks: true,
  aiTasks: true,
  aiApprovals: true,
  aiCompletedTasks: true,
  timesheets: true,
  allTimesheets: true,
  team: true,
  vault: true,
  finance: true,
  aiAssistant: true,
  clientActivity: true,
  allActivity: true,
  reports: true,
  scheduling: true,
  allAppointments: true,
  manageScheduling: true,
};

export const roleTeamPermissions: Record<string, TeamPermissions> = {
  Owner: fullTeamPermissions,
  Admin: fullTeamPermissions,
  "Account Manager": { overview: false, clients: true, projects: true, tasks: true, allTasks: false, aiTasks: false, aiApprovals: false, aiCompletedTasks: false, timesheets: true, allTimesheets: false, team: false, vault: false, finance: true, aiAssistant: false, clientActivity: false, allActivity: false, reports: false, scheduling: true, allAppointments: true, manageScheduling: true },
  Specialist: { overview: false, clients: false, projects: false, tasks: true, allTasks: false, aiTasks: false, aiApprovals: false, aiCompletedTasks: false, timesheets: true, allTimesheets: false, team: false, vault: false, finance: false, aiAssistant: false, clientActivity: false, allActivity: false, reports: false, scheduling: true, allAppointments: false, manageScheduling: false },
  Staff: { overview: false, clients: false, projects: false, tasks: true, allTasks: false, aiTasks: false, aiApprovals: false, aiCompletedTasks: false, timesheets: true, allTimesheets: false, team: false, vault: false, finance: false, aiAssistant: false, clientActivity: false, allActivity: false, reports: false, scheduling: true, allAppointments: false, manageScheduling: false },
  // Sub-account staff (people who belong to one client sub-account). None of these are agency admins:
  // every agency admin check matches the exact role "Admin", never "Sub-account Admin".
  "Sub-account Admin": { overview: false, clients: true, projects: true, tasks: true, allTasks: true, aiTasks: true, aiApprovals: true, aiCompletedTasks: true, timesheets: true, allTimesheets: true, team: true, vault: false, finance: false, aiAssistant: true, clientActivity: true, allActivity: false, reports: true, scheduling: true, allAppointments: true, manageScheduling: true },
  "Sub-account Manager": { overview: false, clients: true, projects: true, tasks: true, allTasks: true, aiTasks: true, aiApprovals: true, aiCompletedTasks: true, timesheets: true, allTimesheets: true, team: true, vault: false, finance: false, aiAssistant: true, clientActivity: true, allActivity: false, reports: true, scheduling: true, allAppointments: true, manageScheduling: true },
  "Sub-account User": { overview: false, clients: true, projects: true, tasks: true, allTasks: false, aiTasks: false, aiApprovals: false, aiCompletedTasks: false, timesheets: true, allTimesheets: false, team: false, vault: false, finance: false, aiAssistant: true, clientActivity: true, allActivity: false, reports: false, scheduling: true, allAppointments: false, manageScheduling: false },
  "Sub-account Viewer": { overview: false, clients: true, projects: true, tasks: true, allTasks: false, aiTasks: false, aiApprovals: false, aiCompletedTasks: false, timesheets: false, allTimesheets: false, team: false, vault: false, finance: false, aiAssistant: false, clientActivity: true, allActivity: false, reports: false, scheduling: true, allAppointments: false, manageScheduling: false },
  Viewer: { overview: false, clients: true, projects: true, tasks: true, allTasks: false, aiTasks: false, aiApprovals: false, aiCompletedTasks: false, timesheets: true, allTimesheets: false, team: false, vault: false, finance: false, aiAssistant: false, clientActivity: false, allActivity: false, reports: false, scheduling: false, allAppointments: false, manageScheduling: false },
};

export function getTeamPermissions(role: string, configured?: Partial<TeamPermissions> | null): TeamPermissions {
  const defaults = roleTeamPermissions[role] ?? roleTeamPermissions.Staff;
  const merged = { ...defaults, ...(configured ?? {}) };
  if (role === "Owner") return { ...fullTeamPermissions, ...merged };
  if (role === "Admin") return { ...fullTeamPermissions, ...merged, overview: false };
  // A sub-account's own admin sees their own Books (server filters finance to their own account only); other sub-account roles never do.
  if (isSubAccountRole(role)) { merged.vault = false; merged.finance = role === "Sub-account Admin"; merged.allActivity = false; }
  if (!merged.aiTasks) merged.aiCompletedTasks = false;
  if (!merged.aiTasks) merged.aiApprovals = false;
  return merged;
}

export function getMemberPermissions(member: { id?: string; role?: string; permissions?: Partial<TeamPermissions> | null } | null | undefined, ownerId?: string): TeamPermissions {
  if (member?.id && ownerId && member.id === ownerId) return fullTeamPermissions;
  return { ...getTeamPermissions(member?.role || "Viewer", member?.permissions), overview: false };
}

export function enforceOwnerOnlyOverview<T extends { id?: string; permissions?: Partial<TeamPermissions> | null }>(staff: T[], ownerId: string, trustedOwner?: T): T[] {
  const owner = trustedOwner ?? staff.find((member) => member.id === ownerId);
  const teammates = staff.filter((member) => member.id !== ownerId)
    .map((member) => ({ ...member, permissions: { ...(member.permissions ?? {}), overview: false } }));
  return owner ? [owner, ...teammates] : teammates;
}

export const AGENCY_ROLES = ["Admin", "Account Manager", "Specialist", "Staff", "Viewer"] as const;
export const SUB_ACCOUNT_ROLES = ["Sub-account Admin", "Sub-account Manager", "Sub-account User", "Sub-account Viewer"] as const;
export const ROLE_DESCRIPTIONS: Record<string, string> = {
  Admin: "Full access to the agency and every sub-account, including settings, billing and team.",
  "Account Manager": "Clients, projects, tasks, timesheets and client finance. No agency settings.",
  Specialist: "Their own assigned tasks and timesheets.",
  Staff: "Their own assigned tasks and timesheets.",
  Viewer: "Read-only view of clients, projects and tasks.",
  "Sub-account Admin": "Full control of their own sub-account: leads, conversations, content, scheduling, tasks, team and the AI Assistant. Never sees the agency or other clients.",
  "Sub-account Manager": "Runs one sub-account: all its tasks, AI tasks and approvals, timesheets, team list and reports.",
  "Sub-account User": "Works inside one sub-account: tasks, timesheets, activity and the AI Assistant.",
  "Sub-account Viewer": "Read-only view of one sub-account's clients, projects, tasks and activity.",
};
/** Pages a teammate can be allowed to see (the sidebar). Admin-only pages are always admin-only. */
export const VIEWABLE_PAGES = ["CRM", "Conversations", "Tasks", "Scheduling", "Clients", "Activity", "AI Assistant", "Team", "Report Studio", "Proposal Studio", "SEO", "Google Ads", "Meta Ads", "Media Library", "Tracking & Analytics", "Chess", "Content"] as const;
export function isSubAccountRole(role?: string) { return Boolean(role && (SUB_ACCOUNT_ROLES as readonly string[]).includes(role)); }
/** Pages that exist inside a client sub-account. Sub-account staff can only ever be given these. */
export const SUB_ACCOUNT_PAGES = ["CRM", "Conversations", "Content", "Scheduling", "Tasks", "Activity", "AI Assistant", "Team", "Media Library"] as const;
/** Agency-only pages (Operations, reports, proposals, SEO, ads…): never open for sub-account staff. */
export const AGENCY_ONLY_PAGES = ["Clients", "Report Studio", "Proposal Studio", "Reports", "SEO", "Google Ads", "Meta Ads", "Tracking & Analytics", "Operations", "Onboarding", "Operating World", "Sites", "Automations", "CRM Automations", "Integrations", "Lead Factory", "Settings", "Client Vault", "Invoicing", "Bookkeeping", "Email Marketing", "Cold Outreach"] as const;
/** Permission switches that apply inside a sub-account (agency-only switches are hidden for sub-account staff). */
export const SUB_ACCOUNT_PERMISSION_KEYS: (keyof TeamPermissions)[] = ["tasks", "allTasks", "aiTasks", "aiCompletedTasks", "clientActivity", "timesheets", "allTimesheets", "team", "aiAssistant", "scheduling", "allAppointments", "manageScheduling"];
/** Sub-account levels that can use that sub-account's Pipeline/contacts and Conversations. */
export const CRM_ROLES = ["Sub-account Admin", "Sub-account Manager", "Sub-account User"] as const;
/** Client ids a non-admin teammate may use the CRM / Conversations for, or [] when they can't. */
export function crmClientScope(member: { role?: string; clientAccessIds?: unknown; pageAccess?: unknown } | null | undefined, page: "CRM" | "Conversations"): string[] {
  if (!member || !(CRM_ROLES as readonly string[]).includes(member.role || "")) return [];
  const ids = Array.isArray(member.clientAccessIds) ? member.clientAccessIds.map(String).filter(Boolean) : [];
  if (!ids.length) return [];
  if (Array.isArray(member.pageAccess) && !member.pageAccess.includes(page)) return [];
  return ids;
}

/** AI teammates (agents, plus "Claude" kept as a staff record) are agency-level only: never listed in a client sub-account. */
export function isAiTeammate(member: { id?: string; name?: string; isBot?: boolean; staffType?: string; role?: string }) {
  if (!member) return false;
  if (member.isBot || member.staffType === "ai") return true;
  if (/^(claude|f2b-ai-agent)/i.test(String(member.id || ""))) return true;
  return /^claude\b/i.test(String(member.name || "").trim()) || /^(ai (agent|teammate))$/i.test(String(member.role || "").trim());
}
