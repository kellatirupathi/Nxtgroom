import crypto from "node:crypto";
import { idMatch, ROLES } from "../middleware/auth.js";
import { canDeleteAttendance, getAccessSettings } from "./accessSettings.js";
import { canDoAction, canOpenPage } from "./pageAccess.js";

// API keys and webhooks let other systems read and change NxtTrack data.
//
// A key or webhook belongs to the account that made it and never reaches more
// than that account can in the app: a BOA's only ever see their own
// institute, every action is checked against the owner's role and pages at the
// moment it happens, and everything stops when the super admin takes the
// developer page away or the account is disabled.

export const API_KEYS = "api_keys";
export const WEBHOOKS = "webhooks";
export const WEBHOOK_JOBS = "webhook_jobs";

export const ACTIONS = ["read", "write", "delete"];
export const MAX_KEYS_PER_USER = 25;
export const MAX_WEBHOOKS_PER_USER = 10;
export const KEY_EXPIRY_DAYS = [30, 90, 365];
const NAME_MAX = 80;

const ADMIN = [ROLES.SUPER_ADMIN, ROLES.ADMIN];

// What each role may grant a key, per kind of data, and the app page the owner
// must still be able to open for it. Reading institutes and instructors is
// shared by every page in the app, so only changing them needs the page.
export const RESOURCES = [
  {
    key: "institutes",
    label: "Institutes",
    actions: { ADMIN: ["read", "write", "delete"], BOA: ["read"] },
    page: { ADMIN: "institutes" },
    pageFor: ["write", "delete"],
  },
  {
    key: "instructors",
    label: "Instructors",
    actions: { ADMIN: ["read", "write", "delete"], BOA: ["read"] },
    page: { ADMIN: "instructors" },
    pageFor: ["write", "delete"],
  },
  {
    key: "attendance",
    label: "Attendance records",
    actions: { ADMIN: ["read", "delete"], BOA: ["read", "delete"] },
    page: { ADMIN: "daily-records", BOA: "daily-records" },
    pageFor: ACTIONS,
  },
  {
    key: "form_responses",
    label: "Form responses",
    actions: { ADMIN: ["read"] },
    page: { ADMIN: "form-responses" },
    pageFor: ACTIONS,
  },
  {
    key: "support_tickets",
    label: "Support tickets",
    actions: { ADMIN: ["read", "write"], BOA: ["read", "write"] },
    page: { ADMIN: "support", BOA: "help-desk" },
    pageFor: ACTIONS,
  },
];

// Webhook events, and the data each needs read access to.
export const EVENTS = [
  { key: "institute.created", resource: "institutes", label: "Institute created", roles: ["ADMIN"] },
  { key: "institute.updated", resource: "institutes", label: "Institute updated", roles: ["ADMIN", "BOA"] },
  { key: "institute.deleted", resource: "institutes", label: "Institute deleted", roles: ["ADMIN"] },
  { key: "instructor.created", resource: "instructors", label: "Instructor created", roles: ["ADMIN", "BOA"] },
  { key: "instructor.updated", resource: "instructors", label: "Instructor updated", roles: ["ADMIN", "BOA"] },
  { key: "instructor.deleted", resource: "instructors", label: "Instructor deleted", roles: ["ADMIN", "BOA"] },
  { key: "attendance.checked_in", resource: "attendance", label: "Instructor checked in", roles: ["ADMIN", "BOA"] },
  { key: "attendance.checked_out", resource: "attendance", label: "Instructor checked out", roles: ["ADMIN", "BOA"] },
  { key: "attendance.evaluated", resource: "attendance", label: "Grooming check finished", roles: ["ADMIN", "BOA"] },
  { key: "attendance.deleted", resource: "attendance", label: "Attendance record deleted", roles: ["ADMIN", "BOA"] },
  { key: "form_response.submitted", resource: "form_responses", label: "Grooming form submitted", roles: ["ADMIN"] },
  { key: "support_ticket.created", resource: "support_tickets", label: "Ticket raised", roles: ["ADMIN", "BOA"] },
  { key: "support_ticket.replied", resource: "support_tickets", label: "Ticket reply", roles: ["ADMIN", "BOA"] },
  { key: "support_ticket.status_changed", resource: "support_tickets", label: "Ticket status changed", roles: ["ADMIN", "BOA"] },
];
const EVENT_KEYS = new Set(EVENTS.map((event) => event.key));

// ADMIN and SUPER_ADMIN share one set of grants.
function roleGroup(role) {
  if (ADMIN.includes(role)) return "ADMIN";
  if (role === ROLES.BOA) return "BOA";
  return null;
}

export function grantableScopes(role) {
  const group = roleGroup(role);
  return RESOURCES
    .filter((resource) => group && resource.actions[group])
    .map((resource) => ({ key: resource.key, label: resource.label, actions: resource.actions[group] }));
}

export function eventsForRole(role) {
  const group = roleGroup(role);
  return EVENTS.filter((event) => group && event.roles.includes(group)).map(({ key, resource, label }) => ({ key, resource, label }));
}

// ---- the account behind a key or webhook --------------------------------------

// The owner as the app sees them right now (as getCurrentUser does), or null
// when the account is gone, disabled or no longer tied to an institute.
export async function loadOwner(db, email) {
  if (!email) return null;
  const user = await db.collection("users").findOne({ email });
  if (!user || user.disabled_at || !roleGroup(user.role)) return null;
  let collegeId = null;
  if (user.role === ROLES.BOA) {
    const boa = await db.collection("boas").findOne({
      $and: [
        { _id: idMatch(String(user.reference_id)) },
        { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] },
      ],
    });
    if (!boa) return null;
    collegeId = String(boa.college_id);
  }
  return {
    email: user.email,
    role: user.role,
    referenceId: user.reference_id,
    collegeId,
    hidden_pages: user.hidden_pages,
    granted_pages: user.granted_pages,
    denied_actions: user.denied_actions,
    ...(typeof user.can_delete_records === "boolean" ? { can_delete_records: user.can_delete_records } : {}),
  };
}

// The signed-in user (req.currentUser) as an owner.
export function ownerFromCurrentUser(currentUser) {
  return {
    email: currentUser.email,
    role: currentUser.role,
    referenceId: currentUser.referenceId,
    collegeId: currentUser.collegeId ?? null,
    hidden_pages: currentUser.hiddenPages,
    granted_pages: currentUser.grantedPages,
    denied_actions: currentUser.deniedActions,
    ...(typeof currentUser.can_delete_records === "boolean" ? { can_delete_records: currentUser.can_delete_records } : {}),
  };
}

// The page action a key's call does in the app, by its HTTP method.
const APP_ACTION = { POST: "add", PUT: "edit", PATCH: "edit", DELETE: "delete" };

// Whether the owner may still do this in the app (role, pages, the page's
// actions and for deleting attendance the delete permission). Null when
// allowed, otherwise why not. `method` is the call's HTTP method, when there is one.
export async function ownerRefusal(db, owner, resourceKey, action, method) {
  const resource = RESOURCES.find((item) => item.key === resourceKey);
  const group = roleGroup(owner?.role);
  if (!resource || !group || !resource.actions[group]?.includes(action)) {
    return `This account cannot ${action} ${resource?.label.toLowerCase() || resourceKey}`;
  }
  const page = resource.page[group];
  if (page && resource.pageFor.includes(action) && !canOpenPage(owner, page)) {
    return `The account that owns this key no longer has the page for ${resource.label.toLowerCase()}`;
  }
  const appAction = action === "read" ? null : APP_ACTION[method] || (action === "delete" ? "delete" : null);
  if (page && appAction && !canDoAction(owner, page, appAction)) {
    return `The account that owns this key may not ${appAction} ${resource.label.toLowerCase()}`;
  }
  if (resourceKey === "attendance" && action === "delete" && !canDeleteAttendance(owner, await getAccessSettings(db))) {
    return "The account that owns this key may not delete attendance records";
  }
  return null;
}

// ---- keys ---------------------------------------------------------------------

export const KEY_PREFIX = "ftk_";

export function newApiKey() {
  return `${KEY_PREFIX}${crypto.randomBytes(32).toString("base64url")}`;
}

export function hashApiKey(secret) {
  return crypto.createHash("sha256").update(String(secret)).digest("hex");
}

export function looksLikeApiKey(value) {
  return typeof value === "string" && value.startsWith(KEY_PREFIX) && /^[A-Za-z0-9_-]{40,80}$/.test(value);
}

function readName(raw) {
  const name = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!name) return { error: "Give it a name, such as the system that will use it" };
  if (name.length > NAME_MAX) return { error: `Use ${NAME_MAX} characters or fewer for the name` };
  return { name };
}

// `{ institutes: ["read"], attendance: ["read", "delete"] }`, checked against
// what the owner's role may grant. Empty resources are dropped.
export function readScopes(raw, role) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "Choose what the key may do" };
  const allowed = new Map(grantableScopes(role).map((scope) => [scope.key, scope.actions]));
  const scopes = {};
  for (const [resource, actions] of Object.entries(raw)) {
    if (!allowed.has(resource)) return { error: `Keys of this account cannot reach ${resource}` };
    if (!Array.isArray(actions) || actions.some((action) => !ACTIONS.includes(action))) {
      return { error: `${resource} takes a list of read, write and delete` };
    }
    const refused = actions.filter((action) => !allowed.get(resource).includes(action));
    if (refused.length) return { error: `This account cannot give ${refused.join(" and ")} on ${resource}` };
    const unique = ACTIONS.filter((action) => actions.includes(action));
    if (unique.length) scopes[resource] = unique;
  }
  if (!Object.keys(scopes).length) return { error: "Choose at least one permission" };
  return { scopes };
}

export function readNewKey(body, role) {
  const name = readName(body?.name);
  if (name.error) return { error: name.error, field: "name" };
  const scopes = readScopes(body?.scopes, role);
  if (scopes.error) return { error: scopes.error, field: "scopes" };
  const days = body?.expires_in_days ?? null;
  if (days !== null && !KEY_EXPIRY_DAYS.includes(days)) {
    return { error: `expires_in_days must be ${KEY_EXPIRY_DAYS.join(", ")} or null for never`, field: "expires_in_days" };
  }
  return { name: name.name, scopes: scopes.scopes, expiresInDays: days };
}

export function keyHasScope(key, resource, action) {
  return Boolean(key?.scopes?.[resource]?.includes(action));
}

export function keyState(key, now = new Date()) {
  if (key.revoked_at) return "revoked";
  if (key.expires_at && new Date(key.expires_at) <= now) return "expired";
  return "active";
}

export function serializeKey(key, now = new Date()) {
  return {
    id: String(key._id),
    name: key.name,
    prefix: key.prefix,
    scopes: key.scopes,
    owner_email: key.owner_email,
    owner_role: key.owner_role,
    institute_id: key.college_id || null,
    state: keyState(key, now),
    created_at: key.created_at,
    expires_at: key.expires_at || null,
    last_used_at: key.last_used_at || null,
    revoked_at: key.revoked_at || null,
    revoked_by: key.revoked_by || null,
  };
}

export function buildKey({ owner, name, scopes, expiresInDays, now = new Date() }) {
  const secret = newApiKey();
  return {
    secret,
    key: {
      _id: crypto.randomUUID(),
      name,
      prefix: `${secret.slice(0, 12)}…${secret.slice(-4)}`,
      key_hash: hashApiKey(secret),
      scopes,
      owner_email: owner.email,
      owner_role: owner.role,
      college_id: owner.collegeId || null,
      created_at: now,
      updated_at: now,
      expires_at: expiresInDays ? new Date(now.getTime() + expiresInDays * 86_400_000) : null,
      last_used_at: null,
      revoked_at: null,
    },
  };
}

// ---- webhooks -------------------------------------------------------------------

export function newWebhookSecret() {
  return `whsec_${crypto.randomBytes(32).toString("base64url")}`;
}

// The URL is checked for shape here; where it points is checked again when
// each delivery is sent (see webhooks.js).
export function readWebhook(body, role, { requireHttps = true, partial = false } = {}) {
  const out = {};
  if (!partial || body?.name !== undefined) {
    const name = readName(body?.name);
    if (name.error) return { error: name.error, field: "name" };
    out.name = name.name;
  }
  if (!partial || body?.url !== undefined) {
    let url;
    try {
      url = new URL(String(body?.url || "").trim());
    } catch {
      return { error: "Enter the full address, starting with https://", field: "url" };
    }
    if (url.protocol !== "https:" && (requireHttps || url.protocol !== "http:")) {
      return { error: "The address must start with https://", field: "url" };
    }
    if (url.username || url.password) return { error: "The address must not contain a user name or password", field: "url" };
    if (url.toString().length > 2000) return { error: "The address is too long", field: "url" };
    out.url = url.toString();
  }
  if (!partial || body?.events !== undefined) {
    const events = Array.isArray(body?.events) ? [...new Set(body.events)] : null;
    if (!events?.length) return { error: "Choose at least one event", field: "events" };
    const allowed = new Set(eventsForRole(role).map((event) => event.key));
    const unknown = events.filter((event) => !EVENT_KEYS.has(event));
    if (unknown.length) return { error: `Unknown events: ${unknown.join(", ")}`, field: "events" };
    const refused = events.filter((event) => !allowed.has(event));
    if (refused.length) return { error: `This account cannot receive ${refused.join(", ")}`, field: "events" };
    out.events = EVENTS.map((event) => event.key).filter((key) => events.includes(key));
  }
  if (body?.active !== undefined) {
    if (typeof body.active !== "boolean") return { error: "active must be true or false", field: "active" };
    out.active = body.active;
  }
  return { value: out };
}

export function serializeWebhook(hook) {
  return {
    id: String(hook._id),
    name: hook.name,
    url: hook.url,
    events: hook.events,
    active: Boolean(hook.active),
    owner_email: hook.owner_email,
    owner_role: hook.owner_role,
    institute_id: hook.college_id || null,
    secret_hint: hook.secret_hint || null,
    created_at: hook.created_at,
    updated_at: hook.updated_at,
    last_delivery_at: hook.last_delivery_at || null,
    last_delivery_status: hook.last_delivery_status || null,
    failing_since: hook.failing_since || null,
    disabled_reason: hook.disabled_reason || null,
  };
}
