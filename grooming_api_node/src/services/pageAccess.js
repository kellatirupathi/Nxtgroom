import { ROLES } from "../middleware/auth.js";

// The pages of the app each role can see. The super admin can switch any of
// them off for one admin or BOA in Users -> Permissions; every page is on until
// then. A switched-off page is stored on the user as `hidden_pages`, so new
// pages appear for everyone without a migration.
//
// The developer pages (`optIn`) work the other way round: they open other
// systems to the data, so they are off until the super admin turns them on for
// someone, which is stored as `granted_pages`.
const DEVELOPER_PAGES = [
  { key: "api-keys", label: "API keys", optIn: true },
  { key: "webhooks", label: "Webhooks", optIn: true },
];

const BOA_PAGES = [
  { key: "attendance", label: "Attendance" },
  { key: "daily-records", label: "Daily Records" },
  { key: "help-desk", label: "Help Desk" },
  ...DEVELOPER_PAGES,
];

const ADMIN_PAGES = [
  { key: "dashboard", label: "Dashboard" },
  { key: "escalations", label: "Escalations" },
  { key: "attendance", label: "Attendance" },
  { key: "daily-records", label: "Daily Records" },
  { key: "institutes", label: "Institutes" },
  { key: "instructors", label: "Instructors" },
  { key: "users", label: "Users" },
  { key: "form-responses", label: "Form Responses" },
  { key: "support", label: "Support" },
  { key: "settings", label: "Settings" },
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

export function describePageAccess(user) {
  const hidden = new Set(hiddenPagesOf(user));
  return pagesForRole(user?.role).map(({ key, label, optIn }) => ({
    key,
    label,
    allowed: !hidden.has(key),
    ...(optIn ? { opt_in: true } : {}),
  }));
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
  return { role: currentUser?.role, hidden_pages: currentUser?.hiddenPages, granted_pages: currentUser?.grantedPages };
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

  if (path === "/settings/config/categories" && !write) return null;
  if (/^\/settings(\/|$)/.test(path)) return "settings";

  if (/^\/attendance\/(auto|auto\/group|check-in|check-out)$/.test(path) && write) return "attendance";
  if (path === "/attendance/bulk-delete") return "daily-records";
  return null;
}

// Refuses a call to a page that is switched off for the signed-in user.
export function requirePageAccess(req, res, next) {
  const user = req.currentUser;
  if (!user || user.role === ROLES.SUPER_ADMIN) return next();
  const page = pageForRequest(req.method, req.originalUrl, user.role);
  if (!page || canOpenPage(accessOf(user), page)) return next();
  const label = pagesForRole(user.role).find((item) => item.key === page)?.label || page;
  return res.status(403).json({ detail: `You do not have access to ${label}. Ask the super admin to turn it on.`, code: "page_off", page });
}
