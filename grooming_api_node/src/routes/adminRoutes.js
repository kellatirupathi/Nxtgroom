import { Router } from "express";
import { withTransaction } from "../config/db.js";
import {
  getPasswordHash,
  idMatch,
  isElevated,
  requireRootAdmin,
  requireSuperAdmin,
  ROLES,
} from "../middleware/auth.js";
import { asyncRoute, createDocument, serializeDocument } from "../utils.js";
import {
  describeDeletePermission,
  getAccessSettings,
  saveAccessSettings,
  validateAccessSettings,
} from "../services/accessSettings.js";
import {
  getConfigSettings,
  saveConfigSettings,
  validateConfigSettings,
} from "../services/configSettings.js";
import { addHoliday, listHolidays, removeHoliday } from "../services/holidays.js";
import { saveFormReminder, validateFormReminder } from "../services/formReminders.js";
import { listAuditLog } from "../services/auditLog.js";
import {
  attendanceReminderView,
  getAttendanceReminderSettings,
  saveAttendanceReminderSettings,
  validateAttendanceReminders,
} from "../services/attendanceReminders.js";
import {
  addInstructorCategory,
  deleteInstructorCategory,
  listInstructorCategories,
  renameInstructorCategory,
} from "../services/instructorCategories.js";
import {
  addInstructorRoleName,
  deleteInstructorRoleName,
  listInstructorRoleNames,
  renameInstructorRoleName,
} from "../services/instructorRoleNames.js";
import {
  describeCollegeIdentification,
  getIdentificationSettings,
  IDENTIFICATION_MODES,
  loadCollegeEnrolment,
  LOW_ENROLMENT_WARNING_RATIO,
  saveIdentificationSettings,
  validateIdentificationSettings,
} from "../services/identificationSettings.js";
import {
  adminSchema,
  adminUpdateSchema,
  boaSchema,
  boaUpdateSchema,
  collegeSchema,
  setPasswordSchema,
  validate,
} from "../validation.js";
import {
  getNotificationSettings,
  saveNotificationSettings,
  validateNotificationSettings,
} from "../services/notificationSettings.js";
import {
  sendAccountCreatedEmail,
  sendAccountInviteEmail,
} from "../services/emailService.js";
import { INVITE_TTL_MS, issueResetToken } from "../services/passwordResetService.js";
import { clearDashboardCache } from "../services/dashboardStats.js";
import {
  addReportRecipient,
  getRecipientEvents,
  getReportRecipients,
  removeReportRecipient,
  saveRecipientEvents,
} from "../services/reportRecipients.js";
import {
  addDailyReportRecipient,
  dailyReportCampuses,
  dailyReportDays,
  dailyReportSettingsView,
  getDailyReportSettings,
  MONTH_PATTERN,
  removeDailyReportRecipient,
  saveDailyReportSchedule,
} from "../services/dailyReport.js";
import {
  isSyncConfigured,
  readSyncState,
  runInstructorSync,
  runInstituteSync,
} from "../services/instructorSync.js";
import { appUrl } from "../config/env.js";
import { aiSettingsView, saveAiSettings, validateAiSettings } from "../services/aiModels.js";
import { isValidDateKey, localDateKey } from "../services/instructorReports.js";
import { rateLimit } from "express-rate-limit";
import { boaCollegeOf, describePageAccess, readActionChanges, readPageChanges, requirePage } from "../services/pageAccess.js";
import { instituteEvent } from "../services/webhookEvents.js";

const COLLEGE_ASSIGNMENT_GUARD = "_private_assignment_guard_version";

const instructorSyncLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { detail: "Too many sync attempts. Please wait a few minutes." },
});

export const adminRouter = Router();

async function sendAccountSetupEmail(db, { email, name, role, hasPassword }) {
  try {
    if (hasPassword) {
      const result = await sendAccountCreatedEmail(email, {
        name,
        email,
        role,
        appUrl: appUrl(),
      });
      return { emailed: result.sent, invited: false, reason: result.reason };
    }

    const token = await issueResetToken(db, { email, kind: "invite", ttlMs: INVITE_TTL_MS });
    const result = await sendAccountInviteEmail(email, {
      name,
      role,
      appUrl: appUrl(),
      token,
      expiresInDays: Math.round(INVITE_TTL_MS / 86400000),
    });
    return { emailed: result.sent, invited: true, reason: result.reason };
  } catch (error) {
    console.error(`Account setup email failed for ${email}: ${error?.name || "Error"}`);
    return { emailed: false, invited: !hasPassword, reason: "send_failed" };
  }
}

function activeFilter(extra = {}) {
  return {
    $and: [
      extra,
      { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] },
    ],
  };
}

function activeUserFilter(extra = {}) {
  return {
    $and: [
      extra,
      { $or: [{ disabled_at: null }, { disabled_at: { $exists: false } }] },
    ],
  };
}

export function serializeAdminDocument(document) {
  const serialized = serializeDocument(document);
  for (const key of Object.keys(serialized)) {
    if (key.startsWith("_private_")) delete serialized[key];
  }
  return serialized;
}

export async function listActiveBoasWithAccounts(db) {
  const rows = await db.collection("boas")
    .find(activeFilter())
    .limit(1000)
    .toArray();
  if (!rows.length) return [];

  const referenceVariants = [];
  const seenVariants = new Set();
  for (const row of rows) {
    for (const variant of idMatch(String(row._id)).$in) {
      const key = `${variant?._bsontype || typeof variant}:${String(variant)}`;
      if (!seenVariants.has(key)) {
        seenVariants.add(key);
        referenceVariants.push(variant);
      }
    }
  }
  const accounts = await db.collection("users")
    .find(activeUserFilter({
      role: ROLES.BOA,
      reference_id: { $in: referenceVariants },
    }))
    .project({ reference_id: 1, email: 1 })
    .limit(1000)
    .toArray();
  const emailByReference = new Map(
    accounts.map((account) => [String(account.reference_id), account.email])
  );
  return rows
    .filter((row) => emailByReference.has(String(row._id)))
    .map((row) => {
      if (row.email) return row;
      const accountEmail = emailByReference.get(String(row._id));
      return accountEmail ? { ...row, email: accountEmail } : row;
    });
}

function invariantError(message) {
  const error = new Error(message);
  error.code = "TRANSACTION_INVARIANT_FAILED";
  return error;
}

export async function createBoaGuarded(
  db,
  input,
  passwordHash,
  runTransaction = withTransaction
) {
  return runTransaction(async (session) => {
    const college = await db.collection("colleges").findOne(
      activeFilter({ _id: idMatch(input.college_id) }),
      { session }
    );
    if (!college) return { outcome: "college_not_found" };
    if (await db.collection("users").findOne({ email: input.email }, { session })) {
      return { outcome: "duplicate_email" };
    }
    if (await db.collection("boas").findOne({ employee_id: input.employee_id }, { session })) {
      return { outcome: "duplicate_employee_id" };
    }

    const collegeGuard = await db.collection("colleges").updateOne(
      activeFilter({ _id: college._id }),
      { $inc: { [COLLEGE_ASSIGNMENT_GUARD]: 1 } },
      { session }
    );
    if (!collegeGuard.matchedCount) return { outcome: "college_not_found" };

    const now = new Date();
    const boa = createDocument({
      employee_id: input.employee_id,
      name: input.name,
      college_id: String(college._id),
      email: input.email,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    });
    const user = createDocument({
      email: input.email,
      password_hash: passwordHash,
      role: ROLES.BOA,
      reference_id: boa._id,
      session_version: 1,
      created_at: now,
      updated_at: now,
    });
    await db.collection("boas").insertOne(boa, { session });
    await db.collection("users").insertOne(user, { session });
    return { outcome: "created", boa };
  });
}

export async function updateBoaGuarded(
  db,
  boaId,
  input,
  passwordHash,
  runTransaction = withTransaction
) {
  return runTransaction(async (session) => {
    const boa = await db.collection("boas").findOne(
      activeFilter({ _id: idMatch(boaId) }),
      { session }
    );
    if (!boa) return { outcome: "not_found" };
    const user = await db.collection("users").findOne(
      activeUserFilter({
        reference_id: idMatch(String(boa._id)),
        role: ROLES.BOA,
      }),
      { session }
    );
    if (!user) return { outcome: "account_unavailable" };
    const college = await db.collection("colleges").findOne(
      activeFilter({ _id: idMatch(input.college_id) }),
      { session }
    );
    if (!college) return { outcome: "college_not_found" };
    if (await db.collection("users").findOne(
      { email: input.email, _id: { $ne: user._id } },
      { session }
    )) {
      return { outcome: "duplicate_email" };
    }
    if (await db.collection("boas").findOne(
      { employee_id: input.employee_id, _id: { $ne: boa._id } },
      { session }
    )) {
      return { outcome: "duplicate_employee_id" };
    }

    const collegeGuard = await db.collection("colleges").updateOne(
      activeFilter({ _id: college._id }),
      { $inc: { [COLLEGE_ASSIGNMENT_GUARD]: 1 } },
      { session }
    );
    if (!collegeGuard.matchedCount) return { outcome: "college_not_found" };

    const now = new Date();
    const boaResult = await db.collection("boas").updateOne(
      activeFilter({ _id: boa._id }),
      {
        $set: {
          employee_id: input.employee_id,
          name: input.name,
          college_id: String(college._id),
          email: input.email,
          updated_at: now,
        },
      },
      { session }
    );
    const userSet = { email: input.email, updated_at: now };
    if (passwordHash) userSet.password_hash = passwordHash;
    const userResult = await db.collection("users").updateOne(
      { _id: user._id, role: ROLES.BOA },
      { $set: userSet, $inc: { session_version: 1 } },
      { session }
    );
    if (!boaResult.matchedCount || !userResult.matchedCount) {
      throw invariantError("BOA and user account could not be updated atomically");
    }
    return { outcome: "updated" };
  });
}

export async function deleteBoaGuarded(
  db,
  boaId,
  runTransaction = withTransaction
) {
  return runTransaction(async (session) => {
    const boa = await db.collection("boas").findOne(
      activeFilter({ _id: idMatch(boaId) }),
      { session }
    );
    if (!boa) return { outcome: "not_found" };
    const user = await db.collection("users").findOne(
      {
        reference_id: idMatch(String(boa._id)),
        role: ROLES.BOA,
      },
      { session }
    );
    if (!user) return { outcome: "account_unavailable" };

    const now = new Date();
    const boaResult = await db.collection("boas").updateOne(
      activeFilter({ _id: boa._id }),
      { $set: { deleted_at: now, updated_at: now } },
      { session }
    );
    const userResult = await db.collection("users").updateOne(
      { _id: user._id, role: ROLES.BOA },
      {
        $set: { disabled_at: now, updated_at: now },
        $inc: { session_version: 1 },
      },
      { session }
    );
    if (!boaResult.matchedCount || !userResult.matchedCount) {
      throw invariantError("BOA and user account could not be disabled atomically");
    }
    return { outcome: "deleted" };
  });
}

export async function updateCollegeGuarded(
  db,
  collegeId,
  input,
  runTransaction = withTransaction
) {
  const result = await runTransaction(async (session) => {
    const college = await db.collection("colleges").findOne(
      activeFilter({ _id: idMatch(collegeId) }),
      { session }
    );
    if (!college) return { outcome: "not_found" };
    if (await db.collection("colleges").findOne(
      { name: input.name, location: input.location, _id: { $ne: college._id } },
      { session }
    )) {
      return { outcome: "duplicate" };
    }
    const result = await db.collection("colleges").updateOne(
      activeFilter({ _id: college._id }),
      { $set: { ...input, updated_at: new Date() } },
      { session }
    );
    return result.matchedCount ? { outcome: "updated" } : { outcome: "not_found" };
  });
  if (result?.outcome === "updated") void instituteEvent(db, "institute.updated", collegeId);
  return result;
}

export async function deleteCollegeGuarded(
  db,
  collegeId,
  runTransaction = withTransaction
) {
  const result = await runTransaction(async (session) => {
    const college = await db.collection("colleges").findOne(
      activeFilter({ _id: idMatch(collegeId) }),
      { session }
    );
    if (!college) return { outcome: "not_found" };
    const collegeMatch = idMatch(String(college._id));
    if (await db.collection("boas").findOne(
      activeFilter({ college_id: collegeMatch }),
      { session }
    )) {
      return { outcome: "assigned_boa" };
    }
    if (await db.collection("instructors").findOne(
      activeFilter({ college_id: collegeMatch }),
      { session }
    )) {
      return { outcome: "assigned_instructor" };
    }

    const now = new Date();
    const result = await db.collection("colleges").updateOne(
      activeFilter({ _id: college._id }),
      { $set: { deleted_at: now, updated_at: now } },
      { session }
    );
    return result.matchedCount ? { outcome: "deleted" } : { outcome: "not_found" };
  });
  if (result?.outcome === "deleted") void instituteEvent(db, "institute.deleted", collegeId);
  return result;
}

function duplicateErrorResponse(error, res, detail) {
  if (error.code !== 11000) return false;
  res.status(409).json({ detail });
  return true;
}

// A BOA given the Users page manages only their own institute's BOAs, and
// cannot delete themselves. Null when allowed, otherwise why not.
async function boaOutOfReach(req, boaId, { self = true } = {}) {
  const own = boaCollegeOf(req);
  if (!own) return null;
  if (!self && String(req.currentUser.referenceId) === String(boaId)) return "You cannot do this to your own account";
  const boa = await req.app.locals.db.collection("boas").findOne(activeFilter({ _id: idMatch(String(boaId)) }));
  if (boa && String(boa.college_id) !== own) return "You can only manage your own institute's BOAs";
  return null;
}

const otherInstitute = (req, collegeId) => {
  const own = boaCollegeOf(req);
  return Boolean(own && collegeId !== undefined && String(collegeId) !== own);
};

adminRouter.post(
  "/boas",
  requirePage("users"),
  validate(boaSchema),
  asyncRoute(async (req, res) => {
    if (otherInstitute(req, req.validatedBody.college_id)) {
      return res.status(403).json({ detail: "You can only add BOAs to your own institute" });
    }
    const hasPassword = Boolean(req.validatedBody.password);
    const passwordHash = hasPassword
      ? await getPasswordHash(req.validatedBody.password)
      : null;
    let result;
    try {
      result = await createBoaGuarded(
        req.app.locals.db,
        req.validatedBody,
        passwordHash
      );
    } catch (error) {
      if (duplicateErrorResponse(error, res, "Email or employee ID already exists")) return;
      throw error;
    }
    if (result.outcome === "college_not_found") {
      return res.status(400).json({ detail: "Selected college does not exist" });
    }
    if (result.outcome === "duplicate_email") {
      return res.status(400).json({ detail: "Email already registered" });
    }
    if (result.outcome === "duplicate_employee_id") {
      return res.status(400).json({ detail: "Employee ID already exists" });
    }
    const delivery = await sendAccountSetupEmail(req.app.locals.db, {
      email: req.validatedBody.email,
      name: req.validatedBody.name,
      role: ROLES.BOA,
      hasPassword,
    });
    return res.status(201).json({
      message: "BOA created successfully",
      id: result.boa._id,
      ...delivery,
    });
  })
);

adminRouter.get(
  "/boas",
  requirePage("users"),
  asyncRoute(async (req, res) => {
    const own = boaCollegeOf(req);
    const rows = (await listActiveBoasWithAccounts(req.app.locals.db))
      .filter((row) => !own || String(row.college_id) === own);
    return res.json(rows.map(serializeAdminDocument));
  })
);

adminRouter.put(
  "/boas/:boaId",
  requirePage("users"),
  validate(boaUpdateSchema),
  asyncRoute(async (req, res) => {
    const refusal = await boaOutOfReach(req, req.params.boaId);
    if (refusal) return res.status(403).json({ detail: refusal });
    if (otherInstitute(req, req.validatedBody.college_id)) {
      return res.status(403).json({ detail: "A BOA can only be moved within your own institute" });
    }
    const passwordHash = req.validatedBody.password
      ? await getPasswordHash(req.validatedBody.password)
      : null;
    let result;
    try {
      result = await updateBoaGuarded(
        req.app.locals.db,
        req.params.boaId,
        req.validatedBody,
        passwordHash
      );
    } catch (error) {
      if (duplicateErrorResponse(error, res, "Email or employee ID already exists")) return;
      throw error;
    }
    if (result.outcome === "not_found") return res.status(404).json({ detail: "BOA not found" });
    if (result.outcome === "account_unavailable") {
      return res.status(409).json({ detail: "BOA user account is unavailable" });
    }
    if (result.outcome === "college_not_found") {
      return res.status(400).json({ detail: "Selected college does not exist" });
    }
    if (result.outcome === "duplicate_email") {
      return res.status(400).json({ detail: "Email already registered" });
    }
    if (result.outcome === "duplicate_employee_id") {
      return res.status(400).json({ detail: "Employee ID already exists" });
    }
    return res.json({ message: "BOA updated successfully" });
  })
);

adminRouter.delete(
  "/boas/:boaId",
  requirePage("users"),
  asyncRoute(async (req, res) => {
    const refusal = await boaOutOfReach(req, req.params.boaId, { self: false });
    if (refusal) return res.status(403).json({ detail: refusal });
    const result = await deleteBoaGuarded(req.app.locals.db, req.params.boaId);
    if (result.outcome === "not_found") return res.status(404).json({ detail: "BOA not found" });
    if (result.outcome === "account_unavailable") {
      return res.status(409).json({ detail: "BOA user account is unavailable" });
    }
    return res.json({ message: "BOA deleted successfully" });
  })
);

adminRouter.post(
  "/colleges",
  requireSuperAdmin,
  validate(collegeSchema),
  asyncRoute(async (req, res) => {
    const now = new Date();
    const college = createDocument({
      ...req.validatedBody,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    });
    try {
      await req.app.locals.db.collection("colleges").insertOne(college);
    } catch (error) {
      if (duplicateErrorResponse(error, res, "A college with this name and location already exists")) return;
      throw error;
    }
    clearDashboardCache();
    void instituteEvent(req.app.locals.db, "institute.created", college._id);
    return res.status(201).json({ message: "College created successfully", id: college._id });
  })
);

adminRouter.get(
  "/colleges",
  asyncRoute(async (req, res) => {
    const scope = isElevated(req.currentUser.role)
      ? {}
      : { _id: idMatch(req.currentUser.collegeId) };
    const rows = await req.app.locals.db.collection("colleges")
      .find(activeFilter(scope))
      .limit(1000)
      .toArray();
    return res.json(rows.map(serializeAdminDocument));
  })
);

adminRouter.put(
  "/colleges/:collegeId",
  requirePage("institutes"),
  validate(collegeSchema),
  asyncRoute(async (req, res) => {
    if (otherInstitute(req, req.params.collegeId)) {
      return res.status(403).json({ detail: "You can only edit your own institute" });
    }
    let result;
    try {
      result = await updateCollegeGuarded(
        req.app.locals.db,
        req.params.collegeId,
        req.validatedBody
      );
    } catch (error) {
      if (duplicateErrorResponse(error, res, "A college with this name and location already exists")) return;
      throw error;
    }
    if (result.outcome === "not_found") return res.status(404).json({ detail: "College not found" });
    if (result.outcome === "duplicate") {
      return res.status(409).json({ detail: "A college with this name and location already exists" });
    }
    clearDashboardCache();
    return res.json({ message: "College updated successfully" });
  })
);

// Institutes › ⋮ › Mail: whether the institute's contacts get the 6:30 pm
// "form not filled" email, and on which days (0 = Sunday … 6 = Saturday).
adminRouter.put(
  "/colleges/:collegeId/form-reminder",
  requirePage("institutes"),
  asyncRoute(async (req, res) => {
    if (otherInstitute(req, req.params.collegeId)) {
      return res.status(403).json({ detail: "You can only change your own institute's reminders" });
    }
    const result = validateFormReminder(req.body);
    if (!result.valid) return res.status(422).json({ detail: result.detail });
    const saved = await saveFormReminder(req.app.locals.db, req.params.collegeId, result.value, req.currentUser.email);
    if (!saved) return res.status(404).json({ detail: "College not found" });
    return res.json(saved);
  })
);

adminRouter.delete(
  "/colleges/:collegeId",
  requireSuperAdmin,
  asyncRoute(async (req, res) => {
    const result = await deleteCollegeGuarded(req.app.locals.db, req.params.collegeId);
    if (result.outcome === "not_found") return res.status(404).json({ detail: "College not found" });
    if (result.outcome === "assigned_boa") {
      return res.status(409).json({ detail: "Reassign or delete active BOAs before deleting this college" });
    }
    if (result.outcome === "assigned_instructor") {
      return res.status(409).json({ detail: "Reassign or delete active instructors before deleting this college" });
    }
    clearDashboardCache();
    return res.json({ message: "College deleted successfully" });
  })
);

adminRouter.get(
  "/settings/notifications",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const settings = await getNotificationSettings(req.app.locals.db);
    return res.json(settings);
  })
);

adminRouter.put(
  "/settings/notifications",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = validateNotificationSettings(req.body);
    if (!result.valid) return res.status(422).json({ detail: result.detail });
    const saved = await saveNotificationSettings(
      req.app.locals.db,
      result.value,
      req.currentUser.email
    );
    return res.json(saved);
  })
);

adminRouter.post(
  "/settings/institute-sync",
  requireSuperAdmin,
  instructorSyncLimiter,
  asyncRoute(async (req, res) => {
    if (!isSyncConfigured()) {
      return res.status(503).json({
        detail: "BigQuery is not configured on the server. Add BIGQUERY_CREDENTIALS_JSON and retry.",
      });
    }
    const result = await runInstituteSync(req.app.locals.db, {
      triggeredBy: req.currentUser.email,
    });
    if (!result.ok) return res.status(502).json({ detail: result.last_sync_error, ...result });
    return res.json(result);
  })
);

adminRouter.get(
  "/settings/rp-recipients",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    return res.json({ emails: await getReportRecipients(req.app.locals.db) });
  })
);

adminRouter.post(
  "/settings/rp-recipients",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await addReportRecipient(
      req.app.locals.db,
      req.body?.email,
      req.currentUser.email
    );
    if (!result.ok) {
      const detail = result.reason === "duplicate"
        ? "That address is already on the list."
        : result.reason === "limit"
          ? "The recipient list is full."
          : "Enter a valid email address.";
      return res.status(422).json({ detail });
    }
    return res.status(201).json({ emails: result.emails });
  })
);

adminRouter.delete(
  "/settings/rp-recipients/:email",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await removeReportRecipient(
      req.app.locals.db,
      decodeURIComponent(req.params.email),
      req.currentUser.email
    );
    if (!result.ok) return res.status(422).json({ detail: "Enter a valid email address." });
    return res.json({ emails: result.emails });
  })
);

adminRouter.get(
  "/settings/instructor-sync",
  requireSuperAdmin,
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const syncedFilter = activeFilter({ source: "bigquery" });
    const [state, records, total] = await Promise.all([
      readSyncState(db),
      db.collection("instructors")
        .find(syncedFilter)
        .project({
          instructor_user_id: 1,
          name: 1,
          instructor_role: 1,
          institute_name: 1,
          instructor_category: 1,
          employee_id: 1,
          phone_no: 1,
          synced_at: 1,
        })
        .sort({ name: 1 })
        .limit(5000)
        .toArray(),
      db.collection("instructors").countDocuments(syncedFilter),
    ]);
    return res.json({
      configured: isSyncConfigured(),
      last_sync_at: state?.last_sync_at || null,
      last_sync_status: state?.last_sync_status || null,
      last_sync_error: state?.last_sync_error || null,
      record_count: total,
      records: records.map(serializeAdminDocument),
    });
  })
);

adminRouter.post(
  "/settings/instructor-sync",
  requireSuperAdmin,
  instructorSyncLimiter,
  asyncRoute(async (req, res) => {
    if (!isSyncConfigured()) {
      return res.status(503).json({
        detail: "BigQuery is not configured on the server. Add BIGQUERY_CREDENTIALS_JSON and retry.",
      });
    }
    const result = await runInstructorSync(req.app.locals.db, {
      triggeredBy: req.currentUser.email,
    });
    if (!result.ok) {
      return res.status(502).json({ detail: result.last_sync_error, ...result });
    }
    return res.json(result);
  })
);

function serializeUser(user) {
  return {
    _id: String(user._id),
    name: user.name || "",
    email: user.email,
    role: user.role,
    created_at: user.created_at || null,
    disabled_at: user.disabled_at || null,
  };
}

adminRouter.get(
  "/admins",
  requireRootAdmin,
  asyncRoute(async (req, res) => {
    const users = await req.app.locals.db
      .collection("users")
      .find({ role: { $in: [ROLES.SUPER_ADMIN, ROLES.ADMIN] } })
      .sort({ created_at: 1 })
      .toArray();
    return res.json(users.map(serializeUser));
  })
);

adminRouter.post(
  "/admins",
  requireRootAdmin,
  validate(adminSchema),
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const { name, email, password } = req.validatedBody;

    if (await db.collection("users").findOne({ email })) {
      return res.status(400).json({ detail: "Email already registered" });
    }

    const hasPassword = Boolean(password);
    const now = new Date();
    const user = createDocument({
      name,
      email,
      password_hash: hasPassword ? await getPasswordHash(password) : null,
      role: ROLES.ADMIN,
      reference_id: null,
      session_version: 0,
      created_at: now,
      updated_at: now,
    });

    try {
      await db.collection("users").insertOne(user);
    } catch (error) {
      if (duplicateErrorResponse(error, res, "Email already registered")) return;
      throw error;
    }
    const delivery = await sendAccountSetupEmail(db, {
      email,
      name,
      role: ROLES.ADMIN,
      hasPassword,
    });
    return res.status(201).json({
      message: "Administrator created successfully",
      id: user._id,
      ...delivery,
    });
  })
);

adminRouter.put(
  "/admins/:id",
  requireRootAdmin,
  validate(adminUpdateSchema),
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const { name, email, password } = req.validatedBody;
    const target = await db.collection("users").findOne({ _id: idMatch(String(req.params.id)) });

    if (!target || ![ROLES.SUPER_ADMIN, ROLES.ADMIN].includes(target.role)) {
      return res.status(404).json({ detail: "Administrator not found" });
    }

    const clash = await db.collection("users").findOne({ email, _id: { $ne: target._id } });
    if (clash) return res.status(400).json({ detail: "Email already registered" });

    const update = { name, email, updated_at: new Date() };
    const inc = {};
    if (password) {
      update.password_hash = await getPasswordHash(password);
      update.password_changed_at = new Date();
      inc.session_version = 1;
    }
    if (email !== target.email) inc.session_version = 1;

    await db.collection("users").updateOne(
      { _id: target._id },
      Object.keys(inc).length ? { $set: update, $inc: inc } : { $set: update }
    );
    return res.json({ message: "Administrator updated successfully" });
  })
);

adminRouter.post(
  "/admins/:id/password",
  requireRootAdmin,
  validate(setPasswordSchema),
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const target = await db.collection("users").findOne({ _id: idMatch(String(req.params.id)) });
    if (!target || ![ROLES.SUPER_ADMIN, ROLES.ADMIN].includes(target.role)) {
      return res.status(404).json({ detail: "Administrator not found" });
    }

    await db.collection("users").updateOne(
      { _id: target._id },
      {
        $set: {
          password_hash: await getPasswordHash(req.validatedBody.new_password),
          password_changed_at: new Date(),
          updated_at: new Date(),
        },
        $inc: { session_version: 1 },
      }
    );
    return res.json({ message: "Password updated. The administrator must sign in again." });
  })
);

adminRouter.delete(
  "/admins/:id",
  requireRootAdmin,
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const target = await db.collection("users").findOne({ _id: idMatch(String(req.params.id)) });

    if (!target || ![ROLES.SUPER_ADMIN, ROLES.ADMIN].includes(target.role)) {
      return res.status(404).json({ detail: "Administrator not found" });
    }
    if (target.role === ROLES.SUPER_ADMIN) {
      return res.status(400).json({ detail: "The super admin account cannot be deleted" });
    }
    if (target.email === req.currentUser.email) {
      return res.status(400).json({ detail: "You cannot delete your own account" });
    }

    await db.collection("users").deleteOne({ _id: target._id });
    return res.json({ message: "Administrator deleted successfully" });
  })
);

adminRouter.post(
  "/boas/:id/password",
  requirePage("users"),
  validate(setPasswordSchema),
  asyncRoute(async (req, res) => {
    const refusal = await boaOutOfReach(req, req.params.id);
    if (refusal) return res.status(403).json({ detail: refusal });
    const db = req.app.locals.db;
    const boa = await db.collection("boas").findOne(
      activeFilter({ _id: idMatch(String(req.params.id)) })
    );
    if (!boa) return res.status(404).json({ detail: "BOA not found" });

    const result = await db.collection("users").updateOne(
      activeUserFilter({ reference_id: String(boa._id), role: ROLES.BOA }),
      {
        $set: {
          password_hash: await getPasswordHash(req.validatedBody.new_password),
          password_changed_at: new Date(),
          updated_at: new Date(),
        },
        $inc: { session_version: 1 },
      }
    );
    if (!result.matchedCount) {
      return res.status(404).json({ detail: "No active sign-in account for this BOA" });
    }
    return res.json({ message: "Password updated. The BOA must sign in again." });
  })
);

adminRouter.get(
  "/settings/identification",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const [settings, colleges, enrolment] = await Promise.all([
      getIdentificationSettings(db),
      db.collection("colleges")
        .find(
          { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] },
          { projection: { name: 1 } }
        )
        .sort({ name: 1 })
        .toArray(),
      loadCollegeEnrolment(db),
    ]);
    return res.json({
      default_mode: settings.default_mode,
      modes: IDENTIFICATION_MODES,
      low_enrolment_percent: Math.round(LOW_ENROLMENT_WARNING_RATIO * 100),
      colleges: describeCollegeIdentification(settings, colleges, enrolment),
    });
  })
);

adminRouter.put(
  "/settings/identification",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = validateIdentificationSettings(req.body);
    if (!result.valid) return res.status(422).json({ detail: result.detail });
    const saved = await saveIdentificationSettings(
      req.app.locals.db,
      req.body,
      req.currentUser?.email || null
    );
    return res.json(saved);
  })
);

adminRouter.get(
  "/settings/access",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    return res.json(await getAccessSettings(req.app.locals.db));
  })
);

adminRouter.put(
  "/settings/access",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = validateAccessSettings(req.body);
    if (!result.valid) return res.status(422).json({ detail: result.detail });
    return res.json(await saveAccessSettings(req.app.locals.db, req.body));
  })
);

adminRouter.get(
  "/settings/attendance-reminders",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    return res.json(attendanceReminderView(await getAttendanceReminderSettings(req.app.locals.db)));
  })
);

adminRouter.put(
  "/settings/attendance-reminders",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = validateAttendanceReminders(req.body);
    if (!result.valid) return res.status(422).json({ detail: result.detail });
    return res.json(await saveAttendanceReminderSettings(req.app.locals.db, req.body, req.currentUser?.email || null));
  })
);

adminRouter.get(
  "/settings/holidays",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    return res.json(await listHolidays(req.app.locals.db));
  })
);

adminRouter.post(
  "/settings/holidays",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await addHoliday(req.app.locals.db, req.body, req.currentUser?.email || null);
    if (!result.ok) return res.status(422).json({ detail: result.detail });
    return res.status(201).json(result.holidays);
  })
);

adminRouter.delete(
  "/settings/holidays/:date",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await removeHoliday(req.app.locals.db, String(req.params.date || ""), req.currentUser?.email || null);
    if (!result.ok) return res.status(404).json({ detail: result.detail });
    return res.json(result.holidays);
  })
);

adminRouter.get(
  "/settings/audit-log",
  requireRootAdmin,
  asyncRoute(async (req, res) => {
    const { q, category, from, to, limit, offset } = req.query;
    return res.json(await listAuditLog(
      req.app.locals.db,
      { q: String(q || ""), category: String(category || ""), from: String(from || ""), to: String(to || "") },
      { limit, offset },
    ));
  })
);

adminRouter.get(
  "/settings/config",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    return res.json(await getConfigSettings(req.app.locals.db));
  })
);

adminRouter.put(
  "/settings/config",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = validateConfigSettings(req.body);
    if (!result.valid) return res.status(422).json({ detail: result.detail });
    return res.json(await saveConfigSettings(req.app.locals.db, req.body, req.currentUser?.email || null));
  })
);

adminRouter.get(
  "/settings/ai",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    return res.json(await aiSettingsView(req.app.locals.db));
  })
);

adminRouter.put(
  "/settings/ai",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = validateAiSettings(req.body);
    if (!result.valid) return res.status(422).json({ detail: result.detail });
    await saveAiSettings(req.app.locals.db, req.body, req.currentUser?.email || null);
    return res.json(await aiSettingsView(req.app.locals.db));
  })
);

function categoryFailure(res, result) {
  if (result.outcome === "invalid") return res.status(422).json({ detail: result.detail });
  if (result.outcome === "duplicate") return res.status(409).json({ detail: "That category already exists" });
  if (result.outcome === "not_found") return res.status(404).json({ detail: "Category not found" });
  if (result.outcome === "in_use") {
    return res.status(409).json({
      detail: `${result.count} ${result.count === 1 ? "instructor uses" : "instructors use"} this category. Move them to another category first.`,
    });
  }
  return null;
}

adminRouter.get(
  "/settings/config/categories",
  requirePage("settings", "instructors"),
  asyncRoute(async (req, res) => {
    return res.json(await listInstructorCategories(req.app.locals.db));
  })
);

adminRouter.post(
  "/settings/config/categories",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await addInstructorCategory(req.app.locals.db, req.body?.name, req.currentUser?.email || null);
    return categoryFailure(res, result) ?? res.status(201).json(result.categories);
  })
);

adminRouter.put(
  "/settings/config/categories/:name",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await renameInstructorCategory(req.app.locals.db, req.params.name, req.body?.name, req.currentUser?.email || null);
    return categoryFailure(res, result) ?? res.json({ moved: result.moved, categories: result.categories });
  })
);

adminRouter.delete(
  "/settings/config/categories/:name",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await deleteInstructorCategory(req.app.locals.db, req.params.name, req.currentUser?.email || null);
    return categoryFailure(res, result) ?? res.json(result.categories);
  })
);

function roleNameFailure(res, result) {
  if (result.outcome === "invalid") return res.status(422).json({ detail: result.detail });
  if (result.outcome === "duplicate") return res.status(409).json({ detail: "That role already exists" });
  if (result.outcome === "not_found") return res.status(404).json({ detail: "Role not found" });
  if (result.outcome === "in_use") {
    return res.status(409).json({
      detail: `${result.count} ${result.count === 1 ? "instructor has" : "instructors have"} this role. Give them another role first.`,
    });
  }
  return null;
}

adminRouter.get(
  "/settings/config/roles",
  requirePage("settings", "instructors"),
  asyncRoute(async (req, res) => {
    return res.json(await listInstructorRoleNames(req.app.locals.db));
  })
);

adminRouter.post(
  "/settings/config/roles",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await addInstructorRoleName(req.app.locals.db, req.body?.name, req.currentUser?.email || null);
    return roleNameFailure(res, result) ?? res.status(201).json(result.roles);
  })
);

adminRouter.put(
  "/settings/config/roles/:name",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await renameInstructorRoleName(req.app.locals.db, req.params.name, req.body?.name, req.currentUser?.email || null);
    return roleNameFailure(res, result) ?? res.json({ moved: result.moved, roles: result.roles });
  })
);

adminRouter.delete(
  "/settings/config/roles/:name",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await deleteInstructorRoleName(req.app.locals.db, req.params.name, req.currentUser?.email || null);
    return roleNameFailure(res, result) ?? res.json(result.roles);
  })
);

// The Users page lists BOAs by their BOA record, so the id it sends may be the
// BOA's id rather than its sign-in account's id; accept either.
async function findPermissionsUser(db, id) {
  const users = db.collection("users");
  return await users.findOne({ _id: idMatch(id) })
    || await users.findOne({ reference_id: idMatch(id), role: ROLES.BOA });
}

// What a user may do: delete records (BOAs) and which pages they can open.
// Only the super admin changes pages, and never their own role's.
function permissionsView(user, settings, viewer) {
  const deletePermission = describeDeletePermission(user, settings);
  return {
    user_id: String(user._id),
    email: user.email,
    role: user.role,
    ...deletePermission,
    pages: describePageAccess(user, { deleteRecords: deletePermission.can_delete_records }),
    pages_editable: viewer?.role === ROLES.SUPER_ADMIN && user.role !== ROLES.SUPER_ADMIN,
  };
}

adminRouter.get(
  "/users/:userId/permissions",
  requireSuperAdmin,
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const user = await findPermissionsUser(db, req.params.userId);
    if (!user) return res.status(404).json({ detail: "User not found" });
    if (user.role !== ROLES.BOA && req.currentUser?.role !== ROLES.SUPER_ADMIN) {
      return res.status(403).json({ detail: "Only the super admin can see an administrator's permissions" });
    }
    const settings = await getAccessSettings(db);
    return res.json(permissionsView(user, settings, req.currentUser));
  })
);

adminRouter.put(
  "/users/:userId/permissions",
  requireSuperAdmin,
  asyncRoute(async (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const changesDelete = Object.prototype.hasOwnProperty.call(body, "can_delete_records");
    const changesPages = Object.prototype.hasOwnProperty.call(body, "pages");
    const changesActions = Object.prototype.hasOwnProperty.call(body, "actions");
    if (!changesDelete && !changesPages && !changesActions) {
      return res.status(422).json({ detail: "Send can_delete_records, pages or actions to change" });
    }
    const value = body.can_delete_records;
    if (changesDelete && value !== null && typeof value !== "boolean") {
      return res.status(422).json({
        detail: "can_delete_records must be true, false, or null to follow the workspace default",
      });
    }
    if ((changesPages || changesActions) && req.currentUser?.role !== ROLES.SUPER_ADMIN) {
      return res.status(403).json({ detail: "Only the super admin can change which pages a user can open" });
    }

    const db = req.app.locals.db;
    const user = await findPermissionsUser(db, req.params.userId);
    if (!user) return res.status(404).json({ detail: "User not found" });
    if (changesDelete && user.role !== ROLES.BOA) {
      return res.status(422).json({
        detail: "Only BOA accounts have deletion configured; admins always have it",
      });
    }
    if (user.role !== ROLES.BOA && req.currentUser?.role !== ROLES.SUPER_ADMIN) {
      return res.status(403).json({ detail: "Only the super admin can change an administrator's permissions" });
    }
    if ((changesPages || changesActions) && user.role === ROLES.SUPER_ADMIN) {
      return res.status(422).json({ detail: "The super admin can always open every page" });
    }

    let hidden;
    let granted;
    if (changesPages) {
      const read = readPageChanges(user, body.pages);
      if (read.error) return res.status(422).json({ detail: read.error });
      ({ hidden, granted } = read);
    }
    let denied;
    let deleteRecords;
    if (changesActions) {
      const read = readActionChanges(user, body.actions);
      if (read.error) return res.status(422).json({ detail: read.error });
      denied = read.denied;
      deleteRecords = read.canDeleteRecords;
    }

    const set = { updated_at: new Date() };
    const unset = {};
    if (changesDelete) {
      if (value === null) unset.can_delete_records = "";
      else set.can_delete_records = value;
    }
    if (typeof deleteRecords === "boolean") set.can_delete_records = deleteRecords;
    if (changesActions) {
      if (denied.length) set.denied_actions = denied;
      else unset.denied_actions = "";
    }
    if (changesPages) {
      if (hidden.length) set.hidden_pages = hidden;
      else unset.hidden_pages = "";
      if (granted.length) set.granted_pages = granted;
      else unset.granted_pages = "";
    }
    await db.collection("users").updateOne(
      { _id: user._id },
      Object.keys(unset).length ? { $set: set, $unset: unset } : { $set: set }
    );

    const updated = { ...user };
    if (changesDelete) updated.can_delete_records = value ?? undefined;
    if (changesPages) {
      updated.hidden_pages = hidden;
      updated.granted_pages = granted;
    }
    if (typeof deleteRecords === "boolean") updated.can_delete_records = deleteRecords;
    if (changesActions) updated.denied_actions = denied;
    const settings = await getAccessSettings(db);
    return res.json(permissionsView(updated, settings, req.currentUser));
  })
);

adminRouter.get(
  "/settings/daily-report",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    return res.json(dailyReportSettingsView(await getDailyReportSettings(req.app.locals.db)));
  })
);

adminRouter.put(
  "/settings/daily-report",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await saveDailyReportSchedule(req.app.locals.db, req.body || {}, req.currentUser.email);
    if (!result.ok) return res.status(422).json({ detail: result.detail });
    return res.json(result.settings);
  })
);

adminRouter.get(
  "/settings/daily-report/days",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const month = typeof req.query.month === "string" && req.query.month
      ? req.query.month
      : localDateKey(new Date()).slice(0, 7);
    if (!MONTH_PATTERN.test(month)) return res.status(422).json({ detail: "Choose a valid month." });
    if (month > localDateKey(new Date()).slice(0, 7)) {
      return res.status(422).json({ detail: "Choose this month or an earlier one." });
    }
    return res.json({ month, days: await dailyReportDays(req.app.locals.db, month) });
  })
);

adminRouter.get(
  "/settings/daily-report/days/:date/campuses",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const date = String(req.params.date || "");
    if (!isValidDateKey(date)) return res.status(422).json({ detail: "Choose a valid date." });
    if (date > localDateKey(new Date())) return res.status(422).json({ detail: "Choose today or an earlier day." });
    return res.json({ date, campuses: await dailyReportCampuses(req.app.locals.db, date) });
  })
);

adminRouter.post(
  "/settings/daily-report/recipients",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await addDailyReportRecipient(req.app.locals.db, req.body?.email, req.currentUser.email);
    if (!result.ok) {
      const detail = result.reason === "duplicate"
        ? "That address is already on the list."
        : result.reason === "limit"
          ? "The recipient list is full."
          : "Enter a valid email address.";
      return res.status(422).json({ detail });
    }
    return res.status(201).json({ emails: result.emails });
  })
);

adminRouter.delete(
  "/settings/daily-report/recipients/:email",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = await removeDailyReportRecipient(
      req.app.locals.db,
      decodeURIComponent(req.params.email),
      req.currentUser.email
    );
    if (!result.ok) return res.status(422).json({ detail: "Enter a valid email address." });
    return res.json({ emails: result.emails });
  })
);

adminRouter.get(
  "/settings/rp-recipients/events",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    return res.json(await getRecipientEvents(req.app.locals.db));
  })
);

adminRouter.put(
  "/settings/rp-recipients/events",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    for (const key of ["checkin_enabled", "checkout_enabled"]) {
      if (key in req.body && typeof req.body[key] !== "boolean") {
        return res.status(422).json({ detail: `${key} must be true or false` });
      }
    }
    return res.json(
      await saveRecipientEvents(req.app.locals.db, req.body, req.currentUser.email)
    );
  })
);
