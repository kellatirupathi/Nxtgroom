// The Analytics page: one data source at a time (attendance check-ins, or the
// institutes' daily forms), filtered, counted per day for the chart, and paged
// for the details table. It only reads what other pages already store.

import { idMatch } from "../middleware/auth.js";
import { runtimeConfig } from "../config/env.js";
import { dateRangeBoundsInTimeZone } from "../utils.js";
import { addDaysToKey } from "./evaluationWorker.js";
import { dashboardStatus, formDayState } from "./dashboardStats.js";
import { formReminderView } from "./formReminders.js";
import { holidayDates } from "./holidays.js";
import { FORM_REASONS, reasonLabel } from "./instituteForms.js";
import { localDateKey } from "./instructorReports.js";
import { failedCheckpointRows } from "../stores/evaluationStore.js";

export const ANALYTICS_DEFAULT_DAYS = 30;
export const ANALYTICS_MAX_DAYS = 366;
export const ANALYTICS_MAX_PAGE_SIZE = 5000;
export const CHECKIN_RESULTS = Object.freeze(["compliant", "non_compliant", "unassessed", "pending", "error", "unidentified"]);
export const FORM_STATUSES = Object.freeze(["yes", "no", "missing"]);

const ACTIVE = { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] };
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const TEXT_MAX = 100;

export class AnalyticsQueryError extends Error {}

function validDayKey(value) {
  if (!DAY_KEY.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function daysBetween(fromKey, toKey) {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000) + 1;
}

export function dayKeys(fromKey, toKey) {
  const keys = [];
  for (let key = fromKey; key <= toKey; key = addDaysToKey(key, 1)) keys.push(key);
  return keys;
}

function text(query, name) {
  const value = query[name];
  if (value === undefined || value === "") return "";
  if (typeof value !== "string" || value.length > TEXT_MAX) throw new AnalyticsQueryError(`${name} must be given once, in at most ${TEXT_MAX} characters`);
  return value.trim();
}

function oneOf(query, name, allowed) {
  const value = text(query, name);
  if (value && !allowed.includes(value)) throw new AnalyticsQueryError(`${name} must be one of: ${allowed.join(", ")}`);
  return value;
}

// Dates, paging and sort shared by both sources. The range ends at today at the
// latest, defaults to the last 30 days, and is at most a year.
export function readCommonQuery(query = {}, todayKey) {
  const from = text(query, "from");
  const to = text(query, "to");
  for (const [name, value] of [["from", from], ["to", to]]) {
    if (value && !validDayKey(value)) throw new AnalyticsQueryError(`${name} must be a date in YYYY-MM-DD format`);
  }
  const end = !to || to > todayKey ? todayKey : to;
  const start = from || addDaysToKey(end, -(ANALYTICS_DEFAULT_DAYS - 1));
  if (start > end) throw new AnalyticsQueryError("from must be on or before to, and not after today");
  if (daysBetween(start, end) > ANALYTICS_MAX_DAYS) throw new AnalyticsQueryError(`Choose at most ${ANALYTICS_MAX_DAYS} days`);

  const page = query.page === undefined ? 1 : Number(query.page);
  const pageSize = query.page_size === undefined ? 50 : Number(query.page_size);
  if (!Number.isInteger(page) || page < 1) throw new AnalyticsQueryError("page must be 1 or more");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > ANALYTICS_MAX_PAGE_SIZE) {
    throw new AnalyticsQueryError(`page_size must be from 1 to ${ANALYTICS_MAX_PAGE_SIZE}`);
  }
  const direction = oneOf(query, "dir", ["asc", "desc"]) || "desc";
  return { from: start, to: end, page, pageSize, sort: text(query, "sort"), direction, q: text(query, "q").toLowerCase() };
}

function percent(part, whole) {
  return whole ? Math.round((part / whole) * 1000) / 10 : null;
}

function compareBy(key, direction) {
  const sign = direction === "asc" ? 1 : -1;
  return (left, right) => {
    const a = left[key] ?? "";
    const b = right[key] ?? "";
    const order = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
    return order * sign || String(right.day).localeCompare(String(left.day)) || String(right.id).localeCompare(String(left.id));
  };
}

function page(rows, { page: number, pageSize }) {
  const start = (number - 1) * pageSize;
  return rows.slice(start, start + pageSize);
}

function uniqueSorted(values) {
  return [...new Set(values.filter(Boolean))].sort((left, right) => left.localeCompare(right));
}

// ---- check-ins ---------------------------------------------------------------

export const CHECKIN_SORTS = Object.freeze(["day", "instructor", "institute", "role", "check_in", "result"]);

export function readCheckinFilters(query = {}) {
  return {
    institute: text(query, "institute"),
    role: text(query, "role"),
    category: text(query, "category"),
    gender: oneOf(query, "gender", ["MALE", "FEMALE"]),
    result: oneOf(query, "result", [...CHECKIN_RESULTS]),
    checkpoint: text(query, "checkpoint"),
  };
}

// One row per check-in, with the instructor's details and failed checkpoints.
export function buildCheckinRows({ records, instructors, colleges, failures, timeZone }) {
  const people = new Map(instructors.map((row) => [String(row._id), row]));
  const names = new Map(colleges.map((row) => [String(row._id), row.name || "Unnamed institute"]));
  const failed = new Map();
  for (const row of failures) {
    const key = String(row.attendance_id);
    if (!failed.has(key)) failed.set(key, new Set());
    failed.get(key).add(row.name || row.code);
  }
  return records.map((record) => {
    const identified = record.instructor_id != null && record.instructor_id !== "";
    const person = identified ? people.get(String(record.instructor_id)) : null;
    const collegeId = String(record.college_id ?? person?.college_id ?? "");
    const moment = record.check_in_time || record.date;
    return {
      id: String(record._id),
      day: record.attendance_day ? String(record.attendance_day) : localDateKey(new Date(moment), timeZone),
      instructor_id: identified ? String(record.instructor_id) : null,
      instructor: identified ? (person?.name || record.instructor_name || "Unknown instructor") : "Unidentified",
      employee_id: person?.employee_id || "",
      institute_id: collegeId,
      institute: collegeId ? (names.get(collegeId) || "Unknown institute") : "No institute",
      role: String(person?.instructor_role || person?.role || ""),
      category: String(person?.instructor_category || ""),
      gender: String(person?.gender || "").toUpperCase(),
      check_in: moment ? new Date(moment).toISOString() : null,
      check_out: record.check_out_time ? new Date(record.check_out_time).toISOString() : null,
      result: identified ? dashboardStatus(record.status) : "unidentified",
      failed_checkpoints: [...(failed.get(String(record._id)) || [])].sort(),
    };
  });
}

export function filterCheckins(rows, filters, q = "") {
  return rows.filter((row) => (
    (!filters.institute || row.institute_id === filters.institute)
    && (!filters.role || row.role === filters.role)
    && (!filters.category || row.category === filters.category)
    && (!filters.gender || row.gender === filters.gender)
    && (!filters.result || row.result === filters.result)
    && (!filters.checkpoint || row.failed_checkpoints.includes(filters.checkpoint))
    && (!q || [row.instructor, row.employee_id, row.institute].some((value) => String(value).toLowerCase().includes(q)))
  ));
}

export function checkinSeries(rows, days) {
  const byDay = new Map(days.map((day) => [day, { day, total: 0, compliant: 0, non_compliant: 0, other: 0 }]));
  for (const row of rows) {
    const bucket = byDay.get(row.day);
    if (!bucket) continue;
    bucket.total += 1;
    if (row.result === "compliant") bucket.compliant += 1;
    else if (row.result === "non_compliant") bucket.non_compliant += 1;
    else bucket.other += 1;
  }
  return [...byDay.values()];
}

export async function checkinAnalytics(db, query = {}, { collegeId = null, now = new Date() } = {}) {
  const timeZone = runtimeConfig().appTimeZone;
  const common = readCommonQuery(query, localDateKey(now, timeZone));
  const filters = readCheckinFilters(query);
  if (collegeId) filters.institute = String(collegeId);
  if (common.sort && !CHECKIN_SORTS.includes(common.sort)) throw new AnalyticsQueryError(`sort must be one of: ${CHECKIN_SORTS.join(", ")}`);
  const bounds = dateRangeBoundsInTimeZone(common.from, common.to, timeZone);
  const scope = collegeId ? { college_id: idMatch(String(collegeId)) } : {};

  const [records, instructors, colleges] = await Promise.all([
    db.collection("attendance").find(
      { date: { $gte: bounds.start, $lt: bounds.end }, deleting_at: { $exists: false }, ...scope },
      { projection: { instructor_id: 1, instructor_name: 1, college_id: 1, attendance_day: 1, date: 1, check_in_time: 1, check_out_time: 1, status: 1 } }
    ).toArray(),
    db.collection("instructors").find({}, { projection: { name: 1, employee_id: 1, role: 1, instructor_role: 1, instructor_category: 1, gender: 1, college_id: 1 } }).toArray(),
    db.collection("colleges").find(collegeId ? { _id: idMatch(String(collegeId)) } : {}, { projection: { name: 1, deleted_at: 1 } }).toArray(),
  ]);
  const failures = await failedCheckpointRows(db, records.map((record) => record._id));
  const all = buildCheckinRows({ records, instructors, colleges, failures, timeZone })
    .filter((row) => row.day >= common.from && row.day <= common.to);
  const rows = filterCheckins(all, filters, common.q).sort(compareBy(common.sort || "check_in", common.direction));
  const compliant = rows.filter((row) => row.result === "compliant").length;
  const nonCompliant = rows.filter((row) => row.result === "non_compliant").length;

  return {
    source: "checkins",
    from: common.from,
    to: common.to,
    total: rows.length,
    page: common.page,
    page_size: common.pageSize,
    summary: {
      check_ins: rows.length,
      instructors: new Set(rows.map((row) => row.instructor_id).filter(Boolean)).size,
      institutes: new Set(rows.map((row) => row.institute_id).filter(Boolean)).size,
      compliant,
      non_compliant: nonCompliant,
      compliance_percent: percent(compliant, compliant + nonCompliant),
    },
    series: checkinSeries(rows, dayKeys(common.from, common.to)),
    options: {
      institutes: colleges
        .filter((row) => !row.deleted_at)
        .map((row) => ({ value: String(row._id), label: row.name || "Unnamed institute" }))
        .sort((left, right) => left.label.localeCompare(right.label)),
      roles: uniqueSorted(all.map((row) => row.role)),
      categories: uniqueSorted(all.map((row) => row.category)),
      checkpoints: uniqueSorted(all.flatMap((row) => row.failed_checkpoints)),
    },
    rows: page(rows, common),
  };
}

// ---- daily forms -------------------------------------------------------------

export const FORM_SORTS = Object.freeze(["day", "institute", "status", "photos", "submitted_by"]);

export function readFormFilters(query = {}) {
  return {
    institute: text(query, "institute"),
    status: oneOf(query, "status", [...FORM_STATUSES]),
    reason: oneOf(query, "reason", Object.keys(FORM_REASONS)),
    photos: oneOf(query, "photos", ["with", "without"]),
    source: oneOf(query, "source", ["automatic", "manual"]),
  };
}

// One row per institute per day: its form ("yes" or "no"), or "missing" on a
// day one was due (its reminder days, not a holiday) and none came. Days before
// the first form anyone sent (`since`) are never missing: forms had not started.
export function buildFormRows({ colleges, responses, days, holidays, since = "" }) {
  const byKey = new Map(responses.map((row) => [`${row.college_id}|${row.form_date}`, row]));
  const rows = [];
  for (const college of colleges) {
    const collegeId = String(college._id);
    const { days: reminderDays } = formReminderView(college);
    for (const day of days) {
      const response = byKey.get(`${collegeId}|${day}`);
      const state = formDayState(response, { day, reminderDays, holidays });
      if (state !== "yes" && state !== "no" && state !== "missing") continue;
      if (state === "missing" && (!since || day < since)) continue;
      const photos = response
        ? (Array.isArray(response.photos) ? response.photos.length : 0) + (Array.isArray(response.photo_links) ? response.photo_links.length : 0)
        : 0;
      rows.push({
        id: response ? String(response._id) : `${collegeId}|${day}`,
        day,
        institute_id: collegeId,
        institute: college.name || "Unnamed institute",
        status: state,
        reason_code: response?.status === "no" ? response.reason || "" : "",
        reason: response?.status === "no" ? reasonLabel(response.reason, response.reason_other) : "",
        photos,
        submitted_by: response?.submitted_by || "",
        source: response?.source || "",
        submitted_at: response?.submitted_at ? new Date(response.submitted_at).toISOString() : null,
      });
    }
  }
  return rows;
}

export function filterForms(rows, filters, q = "") {
  return rows.filter((row) => (
    (!filters.institute || row.institute_id === filters.institute)
    && (!filters.status || row.status === filters.status)
    && (!filters.reason || row.reason_code === filters.reason)
    && (!filters.photos || (filters.photos === "with" ? row.photos > 0 : row.status !== "missing" && row.photos === 0))
    && (!filters.source || row.source === filters.source)
    && (!q || [row.institute, row.submitted_by, row.reason].some((value) => String(value).toLowerCase().includes(q)))
  ));
}

export function formSeries(rows, days) {
  const byDay = new Map(days.map((day) => [day, { day, yes: 0, no: 0, missing: 0 }]));
  for (const row of rows) {
    const bucket = byDay.get(row.day);
    if (bucket) bucket[row.status] += 1;
  }
  return [...byDay.values()];
}

export async function formAnalytics(db, query = {}, { collegeId = null, now = new Date() } = {}) {
  const timeZone = runtimeConfig().appTimeZone;
  const common = readCommonQuery(query, localDateKey(now, timeZone));
  const filters = readFormFilters(query);
  if (collegeId) filters.institute = String(collegeId);
  if (common.sort && !FORM_SORTS.includes(common.sort)) throw new AnalyticsQueryError(`sort must be one of: ${FORM_SORTS.join(", ")}`);

  const [colleges, responses, holidays, first] = await Promise.all([
    db.collection("colleges")
      .find(collegeId ? { $and: [{ _id: idMatch(String(collegeId)) }, ACTIVE] } : ACTIVE, { projection: { name: 1, form_reminder: 1 } })
      .toArray(),
    db.collection("form_responses").find(
      { form_date: { $gte: common.from, $lte: common.to }, ...(collegeId ? { college_id: String(collegeId) } : {}) },
      { projection: { college_id: 1, form_date: 1, status: 1, reason: 1, reason_other: 1, photos: 1, photo_links: 1, submitted_by: 1, source: 1, submitted_at: 1 } }
    ).toArray(),
    holidayDates(db),
    db.collection("form_responses").find({}, { projection: { form_date: 1 } }).sort({ form_date: 1 }).limit(1).toArray(),
  ]);
  const days = dayKeys(common.from, common.to);
  const since = first[0]?.form_date || "";
  const rows = filterForms(buildFormRows({ colleges, responses, days, holidays, since }), filters, common.q)
    .sort(compareBy(common.sort || "day", common.direction));
  const counts = { yes: 0, no: 0, missing: 0 };
  for (const row of rows) counts[row.status] += 1;
  const sent = counts.yes + counts.no;

  return {
    source: "forms",
    from: common.from,
    to: common.to,
    total: rows.length,
    page: common.page,
    page_size: common.pageSize,
    summary: {
      due: sent + counts.missing,
      sent,
      said_no: counts.no,
      missing: counts.missing,
      rate: percent(sent, sent + counts.missing),
      photos: rows.reduce((sum, row) => sum + row.photos, 0),
    },
    series: formSeries(rows, days),
    options: {
      institutes: colleges
        .map((row) => ({ value: String(row._id), label: row.name || "Unnamed institute" }))
        .sort((left, right) => left.label.localeCompare(right.label)),
      reasons: Object.entries(FORM_REASONS).map(([value, label]) => ({ value, label })),
    },
    rows: page(rows, common),
  };
}
