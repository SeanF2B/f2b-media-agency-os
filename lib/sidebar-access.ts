import { AGENCY_ONLY_PAGES, CRM_ROLES, isSubAccountRole, type TeamPermissions } from "./access-permissions";

export function canOpenPage(page: string, permissions: TeamPermissions, isAdmin: boolean, hasClientScope = false, role = "") {
  // Launchpad: everyone has their own setup there (agency sections inside it are admin-only).
  if (page === "Integrations") return true;
  if (page === "Bookkeeping" && !isAdmin && hasClientScope && role === "Sub-account Admin") return true; // own Books only
  if (!isAdmin && isSubAccountRole(role) && (AGENCY_ONLY_PAGES as readonly string[]).includes(page)) return false;
  return page === "Overview" ? permissions.overview || isAdmin || (hasClientScope && isSubAccountRole(role) && /^Sub-account (Admin|Manager)$/.test(role)) // a client's own admin/manager gets their own Dashboard
    : page === "Activity" || page === "Activity & Time" ? permissions.overview || permissions.timesheets || permissions.clientActivity || permissions.allActivity
    : page === "Clients" ? permissions.clients || hasClientScope
    : page === "Scheduling" ? isAdmin || permissions.scheduling
    : page === "CRM" || page === "Conversations" || page === "Content" ? isAdmin || (hasClientScope && (CRM_ROLES as readonly string[]).includes(role))
    : page === "Bookkeeping" ? isAdmin || (hasClientScope && role === "Sub-account Admin") // a client's own admin sees their own Books
    : page === "CRM Automations" || page === "Invoicing" ? isAdmin
    : page === "Tasks" ? permissions.tasks || permissions.aiTasks
    : page === "Operations" || page === "Operating World" || page === "Onboarding" ? isAdmin
    : page === "SEO" || page === "Media Library" ? permissions.clients || hasClientScope || isAdmin
    : page === "Tracking & Analytics" ? permissions.reports || isAdmin
    : page === "Email Marketing" || page === "Cold Outreach" ? isAdmin
    : page === "Google Ads" || page === "Meta Ads" ? permissions.reports || isAdmin
    : page === "Time & Timesheets" ? permissions.timesheets
    : page === "AI Assistant" ? permissions.aiAssistant
    : page === "Integrations" ? true // Launchpad: everyone has their own setup there; admin sections are guarded separately
    : page === "Sites" || page === "Automations" || page === "Lead Factory" || page === "Settings" ? isAdmin
    : ["Reports", "Report Studio", "Proposal Studio"].includes(page) ? permissions.reports || isAdmin
    : page === "Team" ? permissions.team || isAdmin
    : page === "Client Vault" ? permissions.vault && isAdmin
    : page === "Chess" ? true
    : false;
}
