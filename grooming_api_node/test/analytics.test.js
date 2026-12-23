import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AnalyticsQueryError,
  buildCheckinRows,
  buildFormRows,
  checkinSeries,
  dayKeys,
  filterCheckins,
  filterForms,
  formSeries,
  readCommonQuery,
} from "../src/services/analytics.js";

const TODAY = "2026-12-23";
const ZONE = "Asia/Kolkata";

test("the range defaults to the last 30 days, ends at today at the latest, and is at most a year", () => {
  assert.deepEqual(
    readCommonQuery({}, TODAY),
    { from: "2026-11-24", to: TODAY, page: 1, pageSize: 50, sort: "", direction: "desc", q: "" },
  );
  assert.equal(readCommonQuery({ from: "2026-12-01", to: "2027-01-10" }, TODAY).to, TODAY);
  assert.equal(readCommonQuery({ q: "  Ravi " }, TODAY).q, "ravi");
  for (const bad of [{ from: "2026-13-01" }, { from: "2026-12-20", to: "2026-12-10" }, { from: "2025-01-01" }, { page: "0" }, { page_size: "5001" }, { dir: "up" }, { q: ["a", "b"] }]) {
    assert.throws(() => readCommonQuery(bad, TODAY), AnalyticsQueryError, JSON.stringify(bad));
  }
  assert.deepEqual(dayKeys("2026-12-30", "2027-01-02"), ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
});

test("each check-in carries the instructor's details, its result and its failed checkpoints", () => {
  const rows = buildCheckinRows({
    timeZone: ZONE,
    records: [
      { _id: "a1", instructor_id: "i1", college_id: "c1", attendance_day: "2026-12-22", check_in_time: new Date("2026-12-22T03:30:00Z"), status: "non_compliant" },
      { _id: "a2", instructor_id: "i2", college_id: "c1", date: new Date("2026-12-22T19:00:00Z"), status: "compliant" },
      { _id: "a3", instructor_id: null, college_id: "c2", date: new Date("2026-12-23T03:00:00Z"), status: "unidentified" },
    ],
    instructors: [
      { _id: "i1", name: "Ravi", employee_id: "E1", role: "CENTRAL_INSTRUCTOR", instructor_role: "NIAT OPs", instructor_category: "Tech", gender: "male" },
      { _id: "i2", name: "Priya", role: "MENTOR", gender: "FEMALE" },
    ],
    colleges: [{ _id: "c1", name: "Aurora" }, { _id: "c2", name: "GMRIT" }],
    failures: [{ attendance_id: "a1", code: "ID", name: "ID Card" }, { attendance_id: "a1", code: "BELT", name: "Belt" }, { attendance_id: "a1", code: "ID", name: "ID Card" }],
  });
  assert.deepEqual(rows[0], {
    id: "a1", day: "2026-12-22", instructor_id: "i1", instructor: "Ravi", employee_id: "E1", institute_id: "c1", institute: "Aurora",
    role: "NIAT OPs", category: "Tech", gender: "MALE", check_in: "2026-12-22T03:30:00.000Z", check_out: null,
    result: "non_compliant", failed_checkpoints: ["Belt", "ID Card"],
  });
  assert.equal(rows[1].day, "2026-12-23", "a check-in without a day is dated in the app's time zone");
  assert.equal(rows[2].instructor, "Unidentified");
  assert.equal(rows[2].result, "unidentified");

  assert.deepEqual(filterCheckins(rows, { checkpoint: "Belt" }).map((row) => row.id), ["a1"]);
  assert.deepEqual(filterCheckins(rows, { gender: "FEMALE", result: "compliant" }).map((row) => row.id), ["a2"]);
  assert.deepEqual(filterCheckins(rows, { role: "NIAT OPs" }, "e1").map((row) => row.id), ["a1"], "search matches the employee ID");
  assert.deepEqual(checkinSeries(rows, ["2026-12-22", "2026-12-23"]), [
    { day: "2026-12-22", total: 1, compliant: 0, non_compliant: 1, other: 0 },
    { day: "2026-12-23", total: 2, compliant: 1, non_compliant: 0, other: 1 },
  ]);
});

test("daily forms list sent, said No, and missing on due days only", () => {
  const rows = buildFormRows({
    days: ["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22"],
    holidays: new Set(["2026-12-22"]),
    since: "2026-12-19",
    colleges: [{ _id: "c1", name: "Aurora" }, { _id: "c2", name: "GMRIT", form_reminder: { enabled: true, days: [1] } }],
    responses: [
      { _id: "r1", college_id: "c1", form_date: "2026-12-19", status: "yes", photos: [{}, {}], photo_links: ["x"], submitted_by: "Asha", source: "automatic" },
      { _id: "r2", college_id: "c1", form_date: "2026-12-21", status: "no", reason: "other", reason_other: "Exam day", source: "manual" },
    ],
  });
  assert.deepEqual(rows.map((row) => [row.institute, row.day, row.status]), [
    ["Aurora", "2026-12-19", "yes"],
    ["Aurora", "2026-12-21", "no"],
    ["GMRIT", "2026-12-21", "missing"],
  ], "Sunday the 20th and the holiday on the 22nd are not due; GMRIT is due on Mondays only");
  assert.equal(rows[0].photos, 3);
  const early = buildFormRows({ days: ["2026-12-18", "2026-12-19"], holidays: new Set(), since: "2026-12-19", colleges: [{ _id: "c3", name: "NRI" }], responses: [] });
  assert.deepEqual(early.map((row) => row.day), ["2026-12-19"], "nothing is missing before the first form anyone sent");
  assert.deepEqual(buildFormRows({ days: ["2026-12-19"], holidays: new Set(), colleges: [{ _id: "c3", name: "NRI" }], responses: [] }), [], "and nothing at all before any form exists");
  assert.equal(rows[1].reason, "Other: Exam day");
  assert.deepEqual(filterForms(rows, { photos: "without" }).map((row) => row.id), ["r2"], "a missing form is not 'without photos'");
  assert.deepEqual(filterForms(rows, { reason: "other" }).map((row) => row.id), ["r2"]);
  assert.deepEqual(filterForms(rows, {}, "asha").map((row) => row.id), ["r1"]);
  assert.deepEqual(formSeries(rows, ["2026-12-19", "2026-12-21"]), [
    { day: "2026-12-19", yes: 1, no: 0, missing: 0 },
    { day: "2026-12-21", yes: 0, no: 1, missing: 1 },
  ]);
});
