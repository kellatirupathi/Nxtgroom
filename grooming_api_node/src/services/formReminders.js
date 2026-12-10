// The daily "form not filled" email.
//
// Each institute keeps its contacts (role + email, any number) and its reminder
// settings on its own record:
//   contacts:      [{ role: "CO", email: "name@nxtwave.co.in" }, ...]
//   form_reminder: { enabled, days: [1..6] }   (0 = Sunday ... 6 = Saturday)
// An institute that was never set up is switched on for Monday to Saturday.
//
// Every day at 6:30 pm (app time zone) the scheduler looks for the institutes
// that are switched on for today and have not sent today's daily grooming-photo
// form, and queues one email per institute, addressed to all its contacts
// together, with the form link. Holidays are skipped. A day's run is recorded,
// so it is sent once even across restarts, and an institute that sends its
// form after the email is queued is not emailed.

import { appUrl, runtimeConfig } from "../config/env.js";
import { idMatch } from "../middleware/auth.js";
import { dateBoundsInTimeZone } from "../utils.js";
import { localDateKey } from "./instructorReports.js";
import { isHoliday } from "./holidays.js";
import { enqueueMailJob } from "./mailWorker.js";
import { ensureFormLinks } from "./instituteForms.js";
import { completeDeliveryRunIfDone, getDeliveryRun, saveDeliveryRun } from "../stores/deliveryRunStore.js";

export const FORM_REMINDER_TIME = "18:30";
export const DEFAULT_FORM_REMINDER_DAYS = Object.freeze([1, 2, 3, 4, 5, 6]);
export const MAX_COLLEGE_CONTACTS = 20;
const LATE_LIMIT_MS = 2 * 60 * 60 * 1000;
const TICK_MS = 30_000;
const FIRST_TICK_MS = 9_000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ACTIVE = { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] };

// ---- contacts ----------------------------------------------------------------

// The institute's contacts, cleaned: a role and a valid email each, emails in
// lower case, no repeats of the same role and email.
export function normalizeContacts(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const contacts = [];
  for (const item of raw) {
    const role = String(item?.role ?? "").trim().slice(0, 40);
    const email = String(item?.email ?? "").trim().toLowerCase();
    if (!role || email.length > 254 || !EMAIL_PATTERN.test(email)) continue;
    const key = `${role.toLowerCase()}|${email}`;
    if (seen.has(key)) continue;
    seen.add(key);
    contacts.push({ role, email });
    if (contacts.length >= MAX_COLLEGE_CONTACTS) break;
  }
  return contacts;
}

// Each email once, in the order the contacts list them.
export function contactEmails(contacts) {
  return [...new Set(normalizeContacts(contacts).map((contact) => contact.email))];
}

// ---- settings ----------------------------------------------------------------

export function formReminderView(college) {
  const stored = college?.form_reminder;
  const days = Array.isArray(stored?.days)
    ? [...new Set(stored.days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b)
    : [...DEFAULT_FORM_REMINDER_DAYS];
  return { enabled: stored?.enabled !== false, days };
}

export function validateFormReminder(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, detail: "Reminder settings must be an object" };
  }
  const unknown = Object.keys(body).filter((key) => key !== "enabled" && key !== "days");
  if (unknown.length) return { valid: false, detail: `Unsupported reminder settings: ${unknown.join(", ")}` };
  if (typeof body.enabled !== "boolean") return { valid: false, detail: "enabled must be true or false" };
  if (!Array.isArray(body.days) || body.days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
    return { valid: false, detail: "days must be weekday numbers from 0 (Sunday) to 6 (Saturday)" };
  }
  const days = [...new Set(body.days)].sort((a, b) => a - b);
  if (body.enabled && days.length === 0) return { valid: false, detail: "Choose at least one day, or switch the email off." };
  return { valid: true, value: { enabled: body.enabled, days } };
}

export async function saveFormReminder(db, collegeId, value, updatedBy = null, now = new Date()) {
  const result = await db.collection("colleges").updateOne(
    { $and: [{ _id: idMatch(collegeId) }, ACTIVE] },
    { $set: { form_reminder: { ...value, updated_at: now, updated_by: updatedBy || null }, updated_at: now } }
  );
  if (!result.matchedCount) return null;
  const college = await db.collection("colleges").findOne({ _id: idMatch(collegeId) });
  return formReminderView(college);
}

// ---- when ----------------------------------------------------------------------

export function weekdayOf(dateKey) {
  return new Date(`${dateKey}T12:00:00.000Z`).getUTCDay();
}

export function formReminderRunId(dateKey) {
  return `form-reminders:${dateKey}`;
}

// Today's run when it is 6:30 pm or later (and not more than two hours late,
// so a server started late at night sends nothing stale).
export function dueFormReminder(now = new Date(), timeZone = runtimeConfig().appTimeZone) {
  const dateKey = localDateKey(now, timeZone);
  const { start } = dateBoundsInTimeZone(dateKey, timeZone);
  const [hour, minute] = FORM_REMINDER_TIME.split(":").map(Number);
  const at = new Date(start.getTime() + (hour * 60 + minute) * 60_000);
  if (now.getTime() < at.getTime() || now.getTime() - at.getTime() > LATE_LIMIT_MS) return null;
  return { dateKey, at };
}

// ---- who -----------------------------------------------------------------------

// The institutes to email today: switched on for this weekday, with at least one
// contact, and no form sent for the day.
export async function pendingFormReminders(db, dateKey) {
  const weekday = weekdayOf(dateKey);
  const colleges = await db.collection("colleges").find(ACTIVE).limit(1000).toArray();
  const responses = await db.collection("form_responses").find({ form_date: dateKey }).limit(5000).toArray();
  const answered = new Set(responses.map((row) => String(row.college_id)));
  return colleges.filter((college) => {
    const settings = formReminderView(college);
    return settings.enabled
      && settings.days.includes(weekday)
      && contactEmails(college.contacts).length > 0
      && !answered.has(String(college._id));
  });
}

export function formPageUrl(path) {
  const origin = appUrl();
  return origin ? `${origin}${path}` : path;
}

async function saveRun(db, runId, set) {
  await saveDeliveryRun(db, runId, {
    set: { ...set, updated_at: new Date() },
    setOnInsert: { sent: 0, failed: 0, terminal: 0, created_at: new Date() },
  });
}

export async function deliverFormReminders(db, now = new Date()) {
  const timeZone = runtimeConfig().appTimeZone;
  const dateKey = localDateKey(now, timeZone);
  const runId = formReminderRunId(dateKey);
  await saveRun(db, runId, { type: "form_reminder", date: dateKey, status: "producing" });

  const pending = await pendingFormReminders(db, dateKey);
  const links = new Map((await ensureFormLinks(db)).map((link) => [link.college_id, link]));
  let queued = 0;
  const failures = [];
  for (const college of pending) {
    const collegeId = String(college._id);
    const link = links.get(collegeId);
    if (!link) continue;
    try {
      const sent = await enqueueMailJob(db, {
        id: `${runId}:${collegeId}`,
        type: "form_reminder",
        toEmail: contactEmails(college.contacts).join(","),
        runId,
        payload: {
          college_id: collegeId,
          institute: college.name,
          date: dateKey,
          formUrl: formPageUrl(link.path),
        },
      });
      if (sent) queued += 1;
    } catch (error) {
      failures.push({ college: collegeId, reason: error?.name || "error" });
    }
  }

  await saveRun(db, runId, {
    type: "form_reminder",
    date: dateKey,
    checked: pending.length,
    queued,
    producer_failures: failures.slice(0, 20),
    production_finished_at: new Date(),
    status: "queued",
  });
  await completeDeliveryRunIfDone(db, runId, { status: "completed", finished_at: new Date(), updated_at: new Date() });
  console.log(`Form reminders for ${dateKey}: ${queued} institutes emailed`);
  return { queued, failures };
}

// At send time: has the institute sent the day's form, or switched the email
// off, since the email was queued? Then it is dropped, not sent.
export async function formReminderNoLongerNeeded(db, payload) {
  const collegeId = String(payload?.college_id || "");
  if (!collegeId || !payload?.date) return true;
  const response = await db.collection("form_responses").findOne({ college_id: collegeId, form_date: payload.date });
  if (response) return true;
  const college = await db.collection("colleges").findOne({ $and: [{ _id: idMatch(collegeId) }, ACTIVE] });
  return !college || !formReminderView(college).enabled;
}

// ---- schedule ------------------------------------------------------------------

export async function runFormRemindersIfDue(db, now = new Date(), { done = new Set() } = {}) {
  const due = dueFormReminder(now);
  if (!due) return null;
  const runId = formReminderRunId(due.dateKey);
  if (done.has(runId)) return null;
  if (await isHoliday(db, due.dateKey)) {
    done.add(runId);
    return null;
  }
  const existing = await getDeliveryRun(db, runId);
  if (existing?.production_finished_at) {
    done.add(runId);
    return null;
  }
  const result = await deliverFormReminders(db, now);
  done.add(runId);
  return result;
}

export function startFormReminderScheduler(db, { intervalMs = TICK_MS, firstTickMs = FIRST_TICK_MS } = {}) {
  let stopped = false;
  let timer = null;
  let inFlight = Promise.resolve();
  let done = new Set();
  let doneDay = null;

  const tick = () => {
    inFlight = (async () => {
      try {
        const now = new Date();
        const day = localDateKey(now);
        if (day !== doneDay) {
          done = new Set();
          doneDay = day;
        }
        await runFormRemindersIfDue(db, now, { done });
      } catch (error) {
        console.error(`Form reminder scheduler error (${String(error?.code || error?.name || "Error")})`);
      } finally {
        if (!stopped) timer = setTimeout(tick, intervalMs);
      }
    })();
  };

  timer = setTimeout(tick, firstTickMs);
  return {
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      await inFlight;
    },
  };
}
