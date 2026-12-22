import express, { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { idMatch, ROLES } from "../middleware/auth.js";
import { asyncRoute, createDocument } from "../utils.js";
import { collegeSchema, instructorSchema } from "../validation.js";
import { auditRequest } from "../services/auditLog.js";
import { clearDashboardCache } from "../services/dashboardStats.js";
import { getConfigSettings } from "../services/configSettings.js";
import {
  API_KEYS,
  hashApiKey,
  keyHasScope,
  keyState,
  loadOwner,
  looksLikeApiKey,
  ownerRefusal,
  RESOURCES,
  serializeKey,
} from "../services/developerAccess.js";
import { activeCollegeNames, listFormResponses } from "../services/instituteForms.js";
import { canOpenPage } from "../services/pageAccess.js";
import {
  publicAttendance,
  publicFormResponse,
  publicInstitute,
  publicInstructor,
  publicTicket,
} from "../services/publicResources.js";
import { findInstitute, readNewTicket, TICKET_STATUSES, TICKETS } from "../services/supportTickets.js";
import { instituteEvent } from "../services/webhookEvents.js";
import { deleteCollegeGuarded, updateCollegeGuarded } from "./adminRoutes.js";
import { purgeAttendance } from "./attendanceRoutes.js";
import { createInstructorGuarded, deleteInstructorGuarded, updateInstructorGuarded } from "./instructorRoutes.js";
import { addMessage, changeTicketStatus, createTicket } from "./supportRoutes.js";

// The public API, for other systems: /api/public/v1, signed in with an API key
// (Authorization: Bearer ftk_...). Every request is checked against the key's
// permissions and against what the key's owner may do in the app right now. A
// BOA's key only ever sees their own institute.
export const publicApiRouter = Router();

const MAX_LIMIT = 200;
const MAX_OFFSET = 10_000;
const TOUCH_EVERY_MS = 60_000;

function fail(res, status, code, message, extra = {}) {
  return res.status(status).json({ error: { code, message, ...extra } });
}

const unsuccessfulAuth = (_req, res) => res.statusCode !== 401;

publicApiRouter.use(express.json({ limit: "256kb" }));
// Guessing keys: at most 30 refused keys per address in 15 minutes.
publicApiRouter.use(rateLimit({
  windowMs: 15 * 60_000,
  limit: 30,
  requestWasSuccessful: unsuccessfulAuth,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_req, res) => fail(res, 429, "rate_limited", "Too many requests with a wrong key. Wait 15 minutes."),
}));

function readKey(req) {
  const header = req.get("authorization") || "";
  const [scheme, value] = header.split(" ");
  if (scheme === "Bearer" && value) return value.trim();
  return String(req.get("x-api-key") || "").trim();
}

publicApiRouter.use(asyncRoute(async (req, res, next) => {
  const secret = readKey(req);
  if (!looksLikeApiKey(secret)) {
    return fail(res, 401, "invalid_key", "Send your API key as: Authorization: Bearer ftk_...");
  }
  const db = req.app.locals.db;
  const key = await db.collection(API_KEYS).findOne({ key_hash: hashApiKey(secret) });
  if (!key) return fail(res, 401, "invalid_key", "This API key is not valid.");
  const state = keyState(key);
  if (state !== "active") return fail(res, 401, `key_${state}`, `This API key has been ${state === "revoked" ? "revoked" : "expired"}.`);
  const owner = await loadOwner(db, key.owner_email);
  if (!owner || owner.role !== key.owner_role) {
    return fail(res, 401, "owner_inactive", "The account that made this key is no longer active.");
  }
  if (!canOpenPage(owner, "api-keys")) {
    return fail(res, 403, "access_removed", "The account that made this key no longer has access to API keys.");
  }
  req.apiKey = key;
  req.owner = owner;
  if (!key.last_used_at || Date.now() - new Date(key.last_used_at).getTime() > TOUCH_EVERY_MS) {
    void db.collection(API_KEYS).updateOne({ _id: key._id }, { $set: { last_used_at: new Date() } }).catch(() => {});
  }
  return next();
}));

// 120 requests a minute per key.
publicApiRouter.use(rateLimit({
  windowMs: 60_000,
  limit: 120,
  keyGenerator: (req) => `api-key:${req.apiKey._id}`,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_req, res) => fail(res, 429, "rate_limited", "Too many requests. This key may make 120 requests a minute."),
}));

// Changes made through the API go into Settings -> Audit log, under the owner.
const VERBS = { POST: "Created", PUT: "Updated", PATCH: "Updated", DELETE: "Deleted" };
function audited(resourceLabel) {
  return (req, res, next) => {
    res.on("finish", () => {
      if (res.statusCode >= 400) return;
      void auditRequest(req, {
        action: `API key "${req.apiKey.name}": ${VERBS[req.method] || req.method} ${resourceLabel}`,
        category: req.method === "DELETE" ? "delete" : req.method === "POST" ? "create" : "edit",
        actor: { email: req.owner.email, role: req.owner.role },
        status: res.statusCode,
        target: req.params?.id || null,
      });
    });
    next();
  };
}

function allow(resource, action) {
  return asyncRoute(async (req, res, next) => {
    if (!keyHasScope(req.apiKey, resource, action)) {
      return fail(res, 403, "insufficient_scope", `This key does not have ${action} permission on ${resource}.`, { required: `${resource}:${action}` });
    }
    const refusal = await ownerRefusal(req.app.locals.db, req.owner, resource, action, req.method);
    if (refusal) return fail(res, 403, "owner_not_allowed", refusal);
    return next();
  });
}

const isBoa = (req) => req.owner.role === ROLES.BOA;
const roleOf = (req) => (isBoa(req) ? "BOA" : "ADMIN");

function activeFilter(extra = {}) {
  return { $and: [extra, { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] }] };
}

function paging(req) {
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  const offset = Math.min(MAX_OFFSET, Math.max(0, Number.parseInt(req.query.offset, 10) || 0));
  return { limit, offset };
}

function pageOf(rows, { limit, offset }) {
  const slice = rows.slice(offset, offset + limit);
  const hasMore = rows.length > offset + limit;
  return { slice, pagination: { limit, offset, has_more: hasMore, next_offset: hasMore ? offset + limit : null } };
}

class BadRequest extends Error {}

function dateParam(value, name) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadRequest(`${name} must be a date as YYYY-MM-DD`);
  return value;
}

function sinceParam(value) {
  if (value === undefined) return null;
  const date = new Date(String(value));
  if (typeof value !== "string" || Number.isNaN(date.getTime())) throw new BadRequest("updated_since must be an ISO date and time");
  return date;
}

function stringParam(value, name, max = 100) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new BadRequest(`${name} is not valid`);
  return value.trim();
}

// A BOA key is held to its institute; an admin key may pick one.
function instituteFilter(req, requested) {
  if (isBoa(req)) {
    if (requested && requested !== String(req.owner.collegeId)) return null;
    return String(req.owner.collegeId);
  }
  return requested || undefined;
}

function zodErrors(error) {
  return Object.fromEntries(error.issues.map((issue) => [issue.path.join(".") || "body", issue.message]));
}

function handle(work) {
  return asyncRoute(async (req, res, next) => {
    try {
      return await work(req, res, next);
    } catch (error) {
      if (error instanceof BadRequest) return fail(res, 422, "invalid_request", error.message);
      throw error;
    }
  });
}

// ---- the key ------------------------------------------------------------------

publicApiRouter.get("/me", (req, res) => {
  const { owner_email: ownerEmail, owner_role: ownerRole, institute_id: instituteId, ...key } = serializeKey(req.apiKey);
  res.json({
    key,
    owner: { email: ownerEmail, role: ownerRole, institute_id: req.owner.collegeId || instituteId || null },
    resources: RESOURCES.map((resource) => resource.key),
  });
});

// ---- institutes -----------------------------------------------------------------

publicApiRouter.get("/institutes", allow("institutes", "read"), handle(async (req, res) => {
  const filter = isBoa(req) ? { _id: idMatch(String(req.owner.collegeId)) } : {};
  const rows = await req.app.locals.db.collection("colleges").find(activeFilter(filter)).sort({ name: 1 }).limit(5000).toArray();
  const { slice, pagination } = pageOf(rows, paging(req));
  res.json({ data: slice.map(publicInstitute), pagination });
}));

async function findInstituteFor(req, id) {
  if (isBoa(req) && String(id) !== String(req.owner.collegeId)) return null;
  return req.app.locals.db.collection("colleges").findOne(activeFilter({ _id: idMatch(String(id)) }));
}

publicApiRouter.get("/institutes/:id", allow("institutes", "read"), handle(async (req, res) => {
  const college = await findInstituteFor(req, req.params.id);
  if (!college) return fail(res, 404, "not_found", "Institute not found.");
  return res.json({ data: publicInstitute(college) });
}));

publicApiRouter.post("/institutes", allow("institutes", "write"), audited("institute"), handle(async (req, res) => {
  const parsed = collegeSchema.safeParse(req.body || {});
  if (!parsed.success) return fail(res, 422, "invalid_request", "Fix the fields listed.", { fields: zodErrors(parsed.error) });
  const now = new Date();
  const college = createDocument({ ...parsed.data, contacts: parsed.data.contacts || [], created_at: now, updated_at: now, deleted_at: null });
  const db = req.app.locals.db;
  try {
    await db.collection("colleges").insertOne(college);
  } catch (error) {
    if (error.code === 11000) return fail(res, 409, "conflict", "An institute with this name and location already exists.");
    throw error;
  }
  clearDashboardCache();
  void instituteEvent(db, "institute.created", college._id);
  return res.status(201).json({ data: publicInstitute(college) });
}));

publicApiRouter.patch("/institutes/:id", allow("institutes", "write"), audited("institute"), handle(async (req, res) => {
  const db = req.app.locals.db;
  const existing = await findInstituteFor(req, req.params.id);
  if (!existing) return fail(res, 404, "not_found", "Institute not found.");
  const body = req.body || {};
  const parsed = collegeSchema.safeParse({
    name: body.name ?? existing.name,
    location: body.location ?? existing.location,
    contacts: body.contacts ?? existing.contacts ?? [],
  });
  if (!parsed.success) return fail(res, 422, "invalid_request", "Fix the fields listed.", { fields: zodErrors(parsed.error) });
  let result;
  try {
    result = await updateCollegeGuarded(db, String(existing._id), parsed.data);
  } catch (error) {
    if (error.code === 11000) return fail(res, 409, "conflict", "An institute with this name and location already exists.");
    throw error;
  }
  if (result.outcome === "not_found") return fail(res, 404, "not_found", "Institute not found.");
  if (result.outcome === "duplicate") return fail(res, 409, "conflict", "An institute with this name and location already exists.");
  clearDashboardCache();
  const updated = await db.collection("colleges").findOne({ _id: existing._id });
  return res.json({ data: publicInstitute(updated) });
}));

publicApiRouter.delete("/institutes/:id", allow("institutes", "delete"), audited("institute"), handle(async (req, res) => {
  const result = await deleteCollegeGuarded(req.app.locals.db, String(req.params.id));
  if (result.outcome === "not_found") return fail(res, 404, "not_found", "Institute not found.");
  if (result.outcome === "assigned_boa") return fail(res, 409, "conflict", "Reassign or delete the institute's BOAs first.");
  if (result.outcome === "assigned_instructor") return fail(res, 409, "conflict", "Reassign or delete the institute's instructors first.");
  clearDashboardCache();
  return res.json({ data: { id: String(req.params.id), deleted: true } });
}));

// ---- instructors ----------------------------------------------------------------

publicApiRouter.get("/instructors", allow("instructors", "read"), handle(async (req, res) => {
  const institute = instituteFilter(req, stringParam(req.query.institute_id, "institute_id"));
  if (institute === null) return fail(res, 403, "forbidden", "This key can only see its own institute.");
  const since = sinceParam(req.query.updated_since);
  const email = stringParam(req.query.email, "email", 254);
  const employeeId = stringParam(req.query.employee_id, "employee_id");
  const filter = {
    ...(institute ? { college_id: idMatch(institute) } : {}),
    ...(since ? { updated_at: { $gt: since } } : {}),
    ...(email ? { email: email.toLowerCase() } : {}),
    ...(employeeId ? { employee_id: employeeId } : {}),
  };
  const page = paging(req);
  const rows = await req.app.locals.db.collection("instructors").find(activeFilter(filter)).sort({ name: 1 }).limit(page.offset + page.limit + 1).toArray();
  const { slice, pagination } = pageOf(rows, page);
  res.json({ data: slice.map(publicInstructor), pagination });
}));

async function findInstructorFor(req, id) {
  const instructor = await req.app.locals.db.collection("instructors").findOne(activeFilter({ _id: idMatch(String(id)) }));
  if (!instructor) return null;
  if (isBoa(req) && String(instructor.college_id) !== String(req.owner.collegeId)) return null;
  return instructor;
}

publicApiRouter.get("/instructors/:id", allow("instructors", "read"), handle(async (req, res) => {
  const instructor = await findInstructorFor(req, req.params.id);
  if (!instructor) return fail(res, 404, "not_found", "Instructor not found.");
  return res.json({ data: publicInstructor(instructor) });
}));

// Public field names, as sent by publicInstructor, to the stored ones.
function instructorInput(body = {}, existing = {}) {
  const pick = (publicName, storedName) => (body[publicName] !== undefined ? body[publicName] : existing[storedName]);
  return {
    employee_id: pick("employee_id", "employee_id") ?? undefined,
    instructor_user_id: pick("user_id", "instructor_user_id") ?? undefined,
    name: pick("name", "name"),
    role: pick("role", "role"),
    instructor_role: pick("instructor_role", "instructor_role") ?? undefined,
    gender: pick("gender", "gender"),
    college_id: pick("institute_id", "college_id") != null ? String(pick("institute_id", "college_id")) : undefined,
    email: pick("email", "email"),
    phone_no: pick("phone", "phone_no") ?? undefined,
    instructor_category: pick("category", "instructor_category") ?? undefined,
  };
}

const INSTRUCTOR_OUTCOMES = {
  college_not_found: [422, "invalid_request", "institute_id does not name an active institute."],
  duplicate_employee_id: [409, "conflict", "Another instructor has this employee_id."],
  duplicate_user_id: [409, "conflict", "Another instructor has this user_id."],
  user_id_locked: [422, "invalid_request", "An instructor's user_id cannot be changed once it is set."],
  active_attendance: [409, "conflict", "The instructor is checked in today. Check them out first."],
  not_found: [404, "not_found", "Instructor not found."],
};

function instructorFailure(res, outcome) {
  const known = INSTRUCTOR_OUTCOMES[outcome];
  return known ? fail(res, ...known) : null;
}

publicApiRouter.post("/instructors", allow("instructors", "write"), audited("instructor"), handle(async (req, res) => {
  const parsed = instructorSchema.safeParse(instructorInput(req.body));
  if (!parsed.success) return fail(res, 422, "invalid_request", "Fix the fields listed.", { fields: zodErrors(parsed.error) });
  let result;
  try {
    result = await createInstructorGuarded(req.app.locals.db, parsed.data);
  } catch (error) {
    if (error.code === 11000) return fail(res, 409, "conflict", "Another instructor has this employee_id or user_id.");
    throw error;
  }
  if (result.outcome !== "created") return instructorFailure(res, result.outcome);
  return res.status(201).json({ data: publicInstructor(result.instructor) });
}));

publicApiRouter.patch("/instructors/:id", allow("instructors", "write"), audited("instructor"), handle(async (req, res) => {
  const db = req.app.locals.db;
  const existing = await findInstructorFor(req, req.params.id);
  if (!existing) return fail(res, 404, "not_found", "Instructor not found.");
  const parsed = instructorSchema.safeParse(instructorInput(req.body, existing));
  if (!parsed.success) return fail(res, 422, "invalid_request", "Fix the fields listed.", { fields: zodErrors(parsed.error) });
  const { allow_move_while_checked_in: allowMoveWhileCheckedIn } = await getConfigSettings(db);
  let result;
  try {
    result = await updateInstructorGuarded(db, String(existing._id), parsed.data, undefined, { allowMoveWhileCheckedIn });
  } catch (error) {
    if (error.code === 11000) return fail(res, 409, "conflict", "Another instructor has this employee_id or user_id.");
    throw error;
  }
  if (result.outcome !== "updated") return instructorFailure(res, result.outcome);
  const updated = await db.collection("instructors").findOne({ _id: existing._id });
  return res.json({ data: publicInstructor(updated) });
}));

publicApiRouter.delete("/instructors/:id", allow("instructors", "delete"), audited("instructor"), handle(async (req, res) => {
  const result = await deleteInstructorGuarded(req.app.locals.db, String(req.params.id));
  if (result.outcome !== "deleted") return instructorFailure(res, result.outcome);
  return res.json({ data: { id: String(req.params.id), deleted: true } });
}));

// ---- attendance -----------------------------------------------------------------

publicApiRouter.get("/attendance", allow("attendance", "read"), handle(async (req, res) => {
  const institute = instituteFilter(req, stringParam(req.query.institute_id, "institute_id"));
  if (institute === null) return fail(res, 403, "forbidden", "This key can only see its own institute.");
  const from = dateParam(req.query.from, "from");
  const to = dateParam(req.query.to, "to");
  if (from && to && from > to) throw new BadRequest("from must be on or before to");
  const since = sinceParam(req.query.updated_since);
  const instructorId = stringParam(req.query.instructor_id, "instructor_id");
  const day = {};
  if (from) day.$gte = from;
  if (to) day.$lte = to;
  const filter = {
    deleting_at: { $exists: false },
    status: { $ne: "unidentified" },
    ...(institute ? { college_id: idMatch(institute) } : {}),
    ...(instructorId ? { instructor_id: idMatch(instructorId) } : {}),
    ...(Object.keys(day).length ? { attendance_day: day } : {}),
    ...(since ? { updated_at: { $gt: since } } : {}),
  };
  const page = paging(req);
  const rows = await req.app.locals.db.collection("attendance").find(filter).sort({ check_in_time: -1, _id: -1 }).limit(page.offset + page.limit + 1).toArray();
  const { slice, pagination } = pageOf(rows, page);
  const photos = req.query.photos !== "false";
  res.json({ data: await Promise.all(slice.map((row) => publicAttendance(row, { withPhotos: photos }))), pagination });
}));

async function findAttendanceFor(req, id) {
  const record = await req.app.locals.db.collection("attendance").findOne({ _id: idMatch(String(id)), deleting_at: { $exists: false } });
  if (!record) return null;
  if (isBoa(req) && String(record.college_id) !== String(req.owner.collegeId)) return null;
  return record;
}

publicApiRouter.get("/attendance/:id", allow("attendance", "read"), handle(async (req, res) => {
  const record = await findAttendanceFor(req, req.params.id);
  if (!record) return fail(res, 404, "not_found", "Attendance record not found.");
  return res.json({ data: await publicAttendance(record) });
}));

publicApiRouter.delete("/attendance/:id", allow("attendance", "delete"), audited("attendance record"), handle(async (req, res) => {
  const record = await findAttendanceFor(req, req.params.id);
  if (!record) return fail(res, 404, "not_found", "Attendance record not found.");
  try {
    await purgeAttendance(req.app.locals.db, record);
  } catch (error) {
    if (error.code === "PHOTO_DELETE_FAILED") return fail(res, 503, "try_again", "A photo could not be removed. Try again.");
    throw error;
  }
  return res.json({ data: { id: String(record._id), deleted: true } });
}));

// ---- form responses (admins) ------------------------------------------------------

publicApiRouter.get("/form-responses", allow("form_responses", "read"), handle(async (req, res) => {
  const from = dateParam(req.query.from, "from");
  const to = dateParam(req.query.to, "to");
  if (from && to && from > to) throw new BadRequest("from must be on or before to");
  const institute = stringParam(req.query.institute_id, "institute_id");
  const db = req.app.locals.db;
  const [rows, names] = await Promise.all([listFormResponses(db, { from, to }), activeCollegeNames(db)]);
  const filtered = institute ? rows.filter((row) => String(row.college_id) === institute) : rows;
  const { slice, pagination } = pageOf(filtered, paging(req));
  res.json({
    data: await Promise.all(slice.map((row) => publicFormResponse(row, names.get(String(row.college_id)) ?? row.college_name ?? ""))),
    pagination,
  });
}));

publicApiRouter.get("/form-responses/:id", allow("form_responses", "read"), handle(async (req, res) => {
  const db = req.app.locals.db;
  const row = await db.collection("form_responses").findOne({ _id: String(req.params.id) });
  if (!row) return fail(res, 404, "not_found", "Form response not found.");
  const names = await activeCollegeNames(db);
  return res.json({ data: await publicFormResponse(row, names.get(String(row.college_id)) ?? row.college_name ?? "") });
}));

// ---- support tickets --------------------------------------------------------------

function ticketScope(req) {
  return isBoa(req) ? { college_id: String(req.owner.collegeId) } : {};
}

publicApiRouter.get("/support-tickets", allow("support_tickets", "read"), handle(async (req, res) => {
  const status = stringParam(req.query.status, "status", 20);
  if (status && !TICKET_STATUSES.includes(status)) throw new BadRequest(`status must be one of ${TICKET_STATUSES.join(", ")}`);
  const since = sinceParam(req.query.updated_since);
  const institute = isBoa(req) ? null : stringParam(req.query.institute_id, "institute_id");
  const filter = {
    ...ticketScope(req),
    ...(institute ? { college_id: institute } : {}),
    ...(status ? { status } : {}),
    ...(since ? { updated_at: { $gt: since } } : {}),
  };
  const page = paging(req);
  const rows = await req.app.locals.db.collection(TICKETS).find(filter).sort({ created_at: -1 }).limit(page.offset + page.limit + 1).toArray();
  const { slice, pagination } = pageOf(rows, page);
  res.json({ data: await Promise.all(slice.map((ticket) => publicTicket(ticket, { role: roleOf(req), withMessages: false }))), pagination });
}));

publicApiRouter.get("/support-tickets/:id", allow("support_tickets", "read"), handle(async (req, res) => {
  const ticket = await req.app.locals.db.collection(TICKETS).findOne({ _id: String(req.params.id), ...ticketScope(req) });
  if (!ticket) return fail(res, 404, "not_found", "Ticket not found.");
  return res.json({ data: await publicTicket(ticket, { role: roleOf(req) }) });
}));

// A message may be sent as plain text (`text`) or as a formatted document (`body`).
function messageBody(body) {
  if (body?.body !== undefined) return body.body;
  if (typeof body?.text !== "string") return undefined;
  return body.text.split(/\r?\n/).map((line) => ({ type: "p", c: line ? [{ t: line }] : [] }));
}

publicApiRouter.post("/support-tickets", allow("support_tickets", "write"), audited("support ticket"), handle(async (req, res) => {
  if (!isBoa(req)) {
    return fail(res, 403, "forbidden", "Tickets are raised by institutes. Use a BOA's key, or reply to tickets with yours.");
  }
  const db = req.app.locals.db;
  const college = await findInstitute(db, String(req.owner.collegeId || ""));
  if (!college) return fail(res, 422, "invalid_request", "The key's account is not linked to an active institute.");
  const fields = readNewTicket({ ...req.body, body: messageBody(req.body) });
  if (Object.keys(fields.errors).length) return fail(res, 422, "invalid_request", "Fix the fields listed.", { fields: fields.errors });
  const ticket = await createTicket(req, res, { college, source: "helpdesk", createdBy: req.owner.email, fields });
  if (!ticket) return undefined;
  return res.status(201).json({ data: await publicTicket(ticket, { role: roleOf(req) }) });
}));

publicApiRouter.post("/support-tickets/:id/messages", allow("support_tickets", "write"), audited("support ticket reply"), handle(async (req, res) => {
  const support = !isBoa(req);
  const kind = String(req.body?.kind || "reply");
  if (!["reply", "note"].includes(kind)) throw new BadRequest("kind must be reply or note");
  if (kind === "note" && !support) return fail(res, 403, "forbidden", "Only the support team can add internal notes.");
  req.body = { ...req.body, body: messageBody(req.body) };
  const result = await addMessage(req, res, {
    filter: { _id: String(req.params.id), ...ticketScope(req) },
    author: support ? "support" : "requester",
    kind,
    authorName: req.owner.email,
    authorEmail: req.owner.email,
  });
  if (result.answered) return undefined;
  if (result.status === 404) return fail(res, 404, "not_found", "Ticket not found.");
  if (result.status) return fail(res, result.status, "invalid_request", result.detail);
  return res.status(201).json({ data: await publicTicket(result.ticket, { role: roleOf(req) }) });
}));

publicApiRouter.patch("/support-tickets/:id", allow("support_tickets", "write"), audited("support ticket status"), handle(async (req, res) => {
  if (isBoa(req)) return fail(res, 403, "forbidden", "Only the support team can change a ticket's status.");
  const result = await changeTicketStatus(req.app.locals.db, req.params.id, String(req.body?.status || ""), req.owner.email);
  if (result.status === 404) return fail(res, 404, "not_found", "Ticket not found.");
  if (result.status) return fail(res, result.status, result.status === 409 ? "conflict" : "invalid_request", result.detail);
  return res.json({ data: await publicTicket(result.ticket, { role: roleOf(req) }) });
}));

publicApiRouter.use((_req, res) => fail(res, 404, "not_found", "No such endpoint. See the API reference on the API keys page."));

publicApiRouter.use((error, _req, res, _next) => {
  if (error?.type === "entity.parse.failed") return fail(res, 400, "invalid_json", "The request body is not valid JSON.");
  if (error?.type === "entity.too.large") return fail(res, 413, "too_large", "The request body is too large.");
  console.error(`Public API error (${error?.code || error?.name || "ERROR"})`);
  return fail(res, 500, "server_error", "Something went wrong. Try again.");
});
