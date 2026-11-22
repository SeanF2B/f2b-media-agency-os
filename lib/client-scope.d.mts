export type ScopeUser = { userId?: string; email?: string } | null | undefined;
export type ScopeMember = { id?: string; email?: string; role?: string; staffType?: string; isBot?: boolean; clientAccessIds?: unknown; permissions?: Record<string, unknown> | null; [key: string]: unknown };
export type ScopeWorkspace = { ownerId?: string; settings?: { adminEmail?: string; [key: string]: unknown }; staff?: ScopeMember[]; clients?: Array<{ id?: string; [key: string]: unknown }>; tasks?: Array<{ assigneeId?: string; clientId?: string; [key: string]: unknown }>; [key: string]: unknown } | null | undefined;
export function isSubAccountMember(member: ScopeMember | null | undefined): boolean;
export function findProfile(data: ScopeWorkspace, user: ScopeUser): ScopeMember | undefined;
export function isAgencyAdmin(data: ScopeWorkspace, user: ScopeUser, ownerIdFromRow?: string): boolean;
export function allowedClientIds(data: ScopeWorkspace, user: ScopeUser, ownerIdFromRow?: string): Set<string> | null;
export function canSeeClient(allowed: Set<string> | null, clientId: unknown): boolean;
export function normalizeStaffClientAccess<T>(staff: T): T;
