import { ROLES } from "../middleware/auth.js";

// The pages of the app each role can see. The super admin can switch any of
// them off for one admin or BOA in Users -> Permissions; every page is on until
// then. A switched-off page is stored on the user as `hidden_pages`, so new
// pages appear for everyone without a migration.
//
// The developer pages (`optIn`) work the other way round: they open other
// systems to the data, so they are off until the super admin turns them on for
// someone, which is stored as `granted_pages`.
// Besides opening a page (view), the super admin can switch off what the
// account may do there, one action at a time. `actions` lists the ones each
// page has, with what they cover. A switched-off action is stored on the user
// as `denied_actions` ("<page>:<action>"), so new actions are on for everyone
// until switched off. Deleting attendance records is the BOA's
// `can_delete_records` setting, shown here as Daily Records -> Delete.
export const PAGE_ACTIONS = ["view", "add", "edit", "delete", "export", "more"];

const DEVELOPER_PAGES = [
  { key: "api-keys", label: "API keys", optIn: true, section: "Developers", actions: { add: "Create keys", delete: "Revoke keys" } },
  { key: "webhooks", label: "Webhooks", optIn: true, section: "Developers", actions: { add: "Add webhooks", edit: "Change webhooks", delete: "Delete webhooks", more: "Rotate secrets, send tests and resend deliveries" } },
];

const ATTENDANCE_PAGE = { key: "attendance", label: "Attendance", section: "Attendance", actions: { add: "Check instructors in and out" } };
const DAILY_RECORDS_PAGE = { key: "daily-records", label: "Daily Records", section: "Attendance", actions: { delete: "Delete attendance records", export: "Download records" } };
const DASHBOARD_PAGE = { key: "dashboard", label: "Dashboard", section: "Overview", actions: {} };
const ANALYTICS_PAGE = { key: "analytics", label: "Analytics", section: "Overview", actions: { export: "Download analytics" } };
const ESCALATIONS_PAGE = { key: "escalations", label: "Escalations", section: "Overview", actions: { export: "Download escalations" } };
const INSTRUCTORS_PAGE = { key: "instructors", label: "Instructors", section: "Manage", actions: { add: "Add instructors", edit: "Edit instructors, gender and face photos", delete: "Delete instructors and face photos", export: "Download instructors", more: "Import instructors from a sheet or file" } };
const FORM_RESPONSES_PAGE = { key: "form-responses", label: "Form Responses", section: "Manage", actions: { export: "Download responses", more: "Import responses" } };
const SETTINGS_PAGE = { key: "settings", label: "Settings", section: "Settings", actions: { edit: "Change settings", export: "Download reports" } };

// A BOA has Attendance, Daily Records and Help Desk. The admin pages can be
// given to a BOA too: they are off until the super admin turns them on
// (`optIn`), and show and change only the BOA's own institute, so a BOA never
// adds or deletes institutes and only manages their own institute's BOAs.
// Settings is the whole workspace's, as it is for an admin.
const forBoa = (page, actions = page.actions) => ({ ...page, optIn: true, actions });

const BOA_PAGES = [
  forBoa(DASHBOARD_PAGE),
  forBoa(ANALYTICS_PAGE),
  forBoa(ESCALATIONS_PAGE),
  ATTENDANCE_PAGE,
  DAILY_RECORDS_PAGE,
  forBoa({ key: "institutes", label: "Institutes", section: "Manage" }, { edit: "Edit their institute and its form reminders", export: "Download their institute" }),
  forBoa(INSTRUCTORS_PAGE),
  forBoa({ key: "users", label: "Users", section: "Manage" }, { add: "Add BOAs to their institute", edit: "Edit their institute's BOAs and set passwords", delete: "Delete their institute's BOAs" }),
  forBoa(FORM_RESPONSES_PAGE),
  { key: "help-desk", label: "Help Desk", section: "Support", actions: { add: "Raise tickets and reply" } },
  forBoa(SETTINGS_PAGE),
  ...DEVELOPER_PAGES,
];

// Support (answering every institute's tickets) is the admins' side of the
// BOAs' Help Desk, so each role lists its own side only.
const ADMIN_PAGES = [
  DASHBOARD_PAGE,
  ANALYTICS_PAGE,
  ESCALATIONS_PAGE,
  ATTENDANCE_PAGE,
  DAILY_RECORDS_PAGE,
  { key: "institutes", label: "Institutes", section: "Manage", actions: { add: "Add institutes", edit: "Edit institutes, form reminders and sync", delete: "Delete institutes", export: "Download institutes" } },
  INSTRUCTORS_PAGE,
  { key: "users", label: "Users", section: "Manage", actions: { add: "Add users", edit: "Edit users and set passwords", delete: "Delete users" } },
  FORM_RESPONSES_PAGE,
  { key: "support", label: "Support", section: "Support", actions: { add: "Reply to tickets", edit: "Change ticket status" } },
  SETTINGS_PAGE,
  ...DEVELOPER_PAGES,
];

export function pagesForRole(role) {
  if (role === ROLES.BOA) return BOA_PAGES;
  if (role === ROLES.ADMIN || role === ROLES.SUPER_ADMIN) return ADMIN_PAGES;
  return [];
}

const strings = (value) => (Array.isArray(value) ? value.filter((key) => typeof key === "string") : []);

// The pages closed to this user: those switched off, and the developer pages
// not granted. The super admin has every page.
export function hiddenPagesOf(user) {
  if (!user || user.role === ROLES.SUPER_ADMIN) return [];
  const hidden = new Set(strings(user.hidden_pages));
  const granted = new Set(strings(user.granted_pages));
  return pagesForRole(user.role)
    .filter((page) => (page.optIn ? !granted.has(page.key) : hidden.has(page.key)))
    .map((page) => page.key);
}

export function canOpenPage(user, page) {
  return !hiddenPagesOf(user).includes(page);
}

export function allowedPages(user) {
  const hidden = new Set(hiddenPagesOf(user));
  return pagesForRole(user?.role).map((page) => page.key).filter((key) => !hidden.has(key));
}

// The actions switched off for this user ("<page>:<action>"), among those
// their pages have. The super admin can do everything.
// Also the actions an admin page has that the BOA's version of it does not
// (adding or deleting institutes), so the app hides them for a BOA as well.
export function deniedActionsOf(user) {
  if (!user || user.role === ROLES.SUPER_ADMIN) return [];
  const own = pagesForRole(user.role);
  const known = new Set(own.flatMap((page) => Object.keys(page.actions).map((action) => `${page.key}:${action}`)));
  const missing = own.flatMap((page) => {
    const full = ADMIN_PAGES.find((item) => item.key === page.key);
    return full ? Object.keys(full.actions).filter((action) => !(action in page.actions)).map((action) => `${page.key}:${action}`) : [];
  });
  return [...strings(user.denied_actions).filter((key) => known.has(key)), ...missing];
}

export function canDoAction(user, page, action) {
  return !deniedActionsOf(user).includes(`${page}:${action}`);
}

// `deleteRecords` is whether the user may delete attendance records today
// (for a BOA it follows can_delete_records and the workspace default).
export function describePageAccess(user, { deleteRecords } = {}) {
  const hidden = new Set(hiddenPagesOf(user));
  const denied = new Set(deniedActionsOf(user));
  return pagesForRole(user?.role).map(({ key, label, optIn, section, actions }) => {
    return {
      key,
      label,
      section,
      allowed: !hidden.has(key),
      ...(optIn ? { opt_in: true } : {}),
      actions: Object.entries(actions).map(([action, description]) => ({
        key: action,
        description,
        allowed: key === "daily-records" && action === "delete" && user?.role === ROLES.BOA && typeof deleteRecords === "boolean"
          ? deleteRecords
          : !denied.has(`${key}:${action}`),
      })),
    };
  });
}

// Reads `{ "<page>:<action>": true|false, ... }` and returns the new list of
// switched-off actions, and for a BOA the new can_delete_records when
// Daily Records -> Delete is among them.
export function readActionChanges(user, changes) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    return { error: "actions must be an object of \"page:action\" names and true or false" };
  }
  const known = new Set(pagesForRole(user.role).flatMap((page) => Object.keys(page.actions).map((action) => `${page.key}:${action}`)));
  const unknown = Object.keys(changes).filter((key) => !known.has(key));
  if (unknown.length) return { error: `Unknown actions for this account: ${unknown.join(", ")}` };
  const wrong = Object.keys(changes).filter((key) => typeof changes[key] !== "boolean");
  if (wrong.length) return { error: `${wrong.join(", ")} must be true or false` };

  const denied = new Set(deniedActionsOf(user));
  let canDeleteRecords;
  for (const [key, allowed] of Object.entries(changes)) {
    if (key === "daily-records:delete" && user.role === ROLES.BOA) {
      canDeleteRecords = allowed;
      continue;
    }
    if (allowed) denied.delete(key);
    else denied.add(key);
  }
  return { denied: [...known].filter((key) => denied.has(key)), canDeleteRecords };
}

// Reads `{ "<page>": true|false, ... }` (only the pages to change) against the
// user's current setting, and returns the new lists of switched-off pages and
// granted developer pages.
export function readPageChanges(user, changes) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
    return { error: "pages must be an object of page names and true or false" };
  }
  const pages = pagesForRole(user.role);
  const known = new Set(pages.map((page) => page.key));
  const unknown = Object.keys(changes).filter((key) => !known.has(key));
  if (unknown.length) return { error: `Unknown pages for this account: ${unknown.join(", ")}` };
  const wrong = Object.keys(changes).filter((key) => typeof changes[key] !== "boolean");
  if (wrong.length) return { error: `${wrong.join(", ")} must be true or false` };

  const closed = new Set(hiddenPagesOf(user));
  for (const [key, allowed] of Object.entries(changes)) {
    if (allowed) closed.delete(key);
    else closed.add(key);
  }
  if (pages.every((page) => page.optIn || closed.has(page.key))) {
    return { error: "Leave at least one page on, or the account cannot open the app" };
  }
  return {
    hidden: pages.filter((page) => !page.optIn && closed.has(page.key)).map((page) => page.key),
    granted: pages.filter((page) => page.optIn && !closed.has(page.key)).map((page) => page.key),
  };
}

// The page settings of a signed-in user (req.currentUser), as stored.
export function accessOf(currentUser) {
  return {
    role: currentUser?.role,
    hidden_pages: currentUser?.hiddenPages,
    granted_pages: currentUser?.grantedPages,
    denied_actions: currentUser?.deniedActions,
  };
}

const pathOf = (url) => String(url || "").split("?")[0].replace(/\/+$/, "");

// The page an API call belongs to, or null when the call is shared by several
// pages (lists of institutes and instructors, photos, a record's details) and
// so stays open while the page that shows it is switched off.
export function pageForRequest(method, url, role) {
  const path = pathOf(url).replace(/^\/api\/v2/, "");
  const write = method !== "GET" && method !== "HEAD";

  if (path === "/support/settings") return "settings";
  if (path.startsWith("/support/") || path === "/support") return role === ROLES.BOA ? "help-desk" : "support";

  if (path === "/dashboard") return "dashboard";
  if (/^\/analytics(\/|$)/.test(path)) return "analytics";
  if (path === "/dashboard/escalations") return "escalations";
  if (path === "/dashboard/institutes" || path === "/form-links") return "institutes";
  if (/^\/colleges(\/|$)/.test(path) && write) return "institutes";
  if (path === "/settings/institute-sync") return "institutes";

  if (/^\/developer\/keys(\/|$)/.test(path)) return "api-keys";
  if (/^\/developer\/webhooks(\/|$)/.test(path)) return "webhooks";

  if (/^\/(boas|admins|users)(\/|$)/.test(path)) return "users";
  if (/^\/form-responses(\/|$)/.test(path)) return "form-responses";

  if (/^\/instructors\/import(\/|$)/.test(path)) return "instructors";
  if (path === "/instructors" && method === "POST") return "instructors";
  if (/^\/instructors\/[^/]+$/.test(path) && write) return "instructors";

  if ((path === "/settings/config/categories" || path === "/settings/config/roles") && !write) return null;
  if (/^\/settings(\/|$)/.test(path)) return "settings";

  if (/^\/attendance\/(auto|auto\/group|check-in|check-out)$/.test(path) && write) return "attendance";
  if (path === "/attendance/bulk-delete") return "daily-records";
  return null;
}

// The page action an API call does ({ page, action }), or null when it only
// reads or is not one of the actions that can be switched off. Downloads are
// made in the browser from data already shown, so "export" is only hidden in
// the app, not refused here.
export function actionForRequest(method, url, role) {
  const path = pathOf(url).replace(/^\/api\/v2/, "");
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return null;
  const change = method === "POST" ? "add" : method === "DELETE" ? "delete" : "edit";
  const at = (page, action) => ({ page, action });

  if (/^\/developer\/keys(\/|$)/.test(path)) return at("api-keys", change);
  if (/^\/developer\/webhooks\/[^/]+\/(rotate-secret|test|deliveries)/.test(path)) return at("webhooks", "more");
  if (/^\/developer\/webhooks(\/|$)/.test(path)) return at("webhooks", change);

  if (path === "/support/settings") return at("settings", "edit");
  if (/^\/support\/tickets\/[^/]+\/status$/.test(path)) return at("support", "edit");
  if (/^\/support\/tickets(\/|$)/.test(path)) return at(role === ROLES.BOA ? "help-desk" : "support", "add");

  if (path === "/settings/institute-sync") return at("institutes", "edit");
  if (path === "/settings/instructor-sync") return at("instructors", "more");
  if (/^\/settings(\/|$)/.test(path)) return at("settings", "edit");

  if (/^\/colleges\/[^/]+\/form-reminder$/.test(path)) return at("institutes", "edit");
  if (/^\/colleges(\/|$)/.test(path)) return at("institutes", change);

  if (/^\/users\/[^/]+\/permissions$/.test(path)) return at("users", "edit");
  if (/^\/(boas|admins)\/[^/]+\/password$/.test(path)) return at("users", "edit");
  if (/^\/(boas|admins)(\/|$)/.test(path)) return at("users", change);

  if (path === "/form-responses/import") return at("form-responses", "more");

  if (/^\/instructors\/import(\/|$)/.test(path)) return at("instructors", "more");
  if (/^\/instructors\/[^/]+\/face$/.test(path)) return at("instructors", method === "DELETE" ? "delete" : "edit");
  if (/^\/instructors\/[^/]+\/gender$/.test(path)) return at("instructors", "edit");
  if (/^\/instructors(\/|$)/.test(path)) return at("instructors", change);

  if (/^\/attendance\/(auto|auto\/group|check-in|check-out)$/.test(path)) return at("attendance", "add");
  if (/^\/attendance\/[^/]+\/checkout-photo$/.test(path)) return at("attendance", "add");
  if (path === "/attendance/bulk-delete") return at("daily-records", "delete");
  if (/^\/attendance\/[^/]+(\/check-out)?$/.test(path) && method === "DELETE") return at("daily-records", "delete");
  return null;
}

// For routes of the admin pages: admins pass, and a BOA the super admin gave
// one of these pages to. The route itself keeps a BOA to their own institute
// (boaCollegeOf).
export function requirePage(...pages) {
  return (req, res, next) => {
    const user = req.currentUser;
    if (user?.role === ROLES.SUPER_ADMIN || user?.role === ROLES.ADMIN) return next();
    const boaPages = new Set(BOA_PAGES.map((page) => page.key));
    if (user?.role === ROLES.BOA && pages.some((page) => boaPages.has(page) && canOpenPage(accessOf(user), page))) return next();
    return res.status(403).json({ detail: "Not authorized" });
  };
}

// The institute a BOA is limited to, or null for an admin. Never empty for a
// BOA, so it can never fall back to "every institute".
export function boaCollegeOf(req) {
  if (req.currentUser?.role !== ROLES.BOA) return null;
  return String(req.currentUser.collegeId || "no-institute");
}

// Refuses a call to a page, or to an action on a page, that is switched off
// for the signed-in user.
export function requirePageAccess(req, res, next) {
  const user = req.currentUser;
  if (!user || user.role === ROLES.SUPER_ADMIN) return next();
  const access = accessOf(user);
  const labelOf = (page) => pagesForRole(user.role).find((item) => item.key === page)?.label || page;
  const page = pageForRequest(req.method, req.originalUrl, user.role);
  if (page && !canOpenPage(access, page)) {
    return res.status(403).json({ detail: `You do not have access to ${labelOf(page)}. Ask the super admin to turn it on.`, code: "page_off", page });
  }
  const done = actionForRequest(req.method, req.originalUrl, user.role);
  if (done && !canDoAction(access, done.page, done.action)) {
    const what = pagesForRole(user.role).find((item) => item.key === done.page)?.actions[done.action] || `${done.action} on ${labelOf(done.page)}`;
    return res.status(403).json({
      detail: `You are not allowed to do this (${what.toLowerCase()}). Ask the super admin to turn it on.`,
      code: "action_off",
      page: done.page,
      action: done.action,
    });
  }
  return next();
}
