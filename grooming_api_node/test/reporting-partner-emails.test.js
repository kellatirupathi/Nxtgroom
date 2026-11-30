import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import {
  addDaysToKey,
  ESCALATION_THRESHOLD,
  nonCompliantOccurrences,
  recoverClaimedEvaluation,
  weekStartKey,
} from "../src/services/evaluationWorker.js";
import { buildEscalationEmail, buildGroomingAlertEmail } from "../src/services/emailService.js";
import { instructorAlertSwitchedOff } from "../src/services/mailWorker.js";

function matches(doc, filter = {}) {
  for (const [key, condition] of Object.entries(filter)) {
    if (key === "$or") {
      if (!condition.some((part) => matches(doc, part))) return false;
      continue;
    }
    const value = doc[key];
    const isOperator = condition && typeof condition === "object" && !Array.isArray(condition)
      && !(condition instanceof Date) && Object.keys(condition).some((k) => k.startsWith("$"));
    if (!isOperator) {
      if (String(value) !== String(condition)) return false;
      continue;
    }
    for (const [op, arg] of Object.entries(condition)) {
      if (op === "$in" && !arg.some((item) => String(item) === String(value))) return false;
      if (op === "$ne" && String(value) === String(arg)) return false;
      if (op === "$exists" && (value !== undefined) !== arg) return false;
      if (op === "$gte" && !(value >= arg)) return false;
      if (op === "$lte" && !(value <= arg)) return false;
    }
  }
  return true;
}

function memoryDb(seed = {}) {
  const collections = new Map(Object.entries(seed).map(([name, docs]) => [name, docs.map((d) => ({ ...d }))]));
  const docsOf = (name) => {
    if (!collections.has(name)) collections.set(name, []);
    return collections.get(name);
  };
  const db = {
    docs: docsOf,
    collection(name) {
      const docs = docsOf(name);
      return {
        async findOne(filter) {
          const found = docs.find((doc) => matches(doc, filter));
          return found ? { ...found } : null;
        },
        find(filter) {
          const result = docs.filter((doc) => matches(doc, filter)).map((doc) => ({ ...doc }));
          return { toArray: async () => result, project: () => ({ toArray: async () => result }) };
        },
        async updateOne(filter, update, options = {}) {
          if (name === "evaluation_jobs") return { matchedCount: 1, modifiedCount: 1 };
          const doc = docs.find((candidate) => matches(candidate, filter));
          if (!doc) {
            if (!options.upsert) return { matchedCount: 0, modifiedCount: 0 };
            docs.push({ _id: filter._id, ...(update.$setOnInsert || {}), ...(update.$set || {}) });
            return { matchedCount: 0, upsertedCount: 1 };
          }
          Object.assign(doc, update.$set || {});
          for (const key of Object.keys(update.$unset || {})) delete doc[key];
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async deleteOne() { return { deletedCount: 1 }; },
        async deleteMany() { return { deletedCount: 0 }; },
        async findOneAndUpdate(filter) { return docs.find((doc) => matches(doc, filter)) || null; },
      };
    },
  };
  return db;
}

const RPS = ["rp.one@nxtwave.in", "rp.two@nxtwave.in"];
const INSTRUCTOR = { _id: "i1", name: "Himanshu", email: "himanshu@nxtwave.in", report_token: "tok-himanshu", gender: "MALE" };

function world({ attendance = [], rpSettings = {}, notificationSettings = null } = {}) {
  return memoryDb({
    instructors: [INSTRUCTOR],
    app_settings: [
      { _id: "rp_recipients", emails: RPS, checkin_enabled: true, checkout_enabled: true, ...rpSettings },
      ...(notificationSettings ? [{ _id: "notification_settings", ...notificationSettings }] : []),
    ],
    attendance,
  });
}

const day = (id, attendanceDay, extra = {}) => ({
  _id: id,
  instructor_id: "i1",
  attendance_day: attendanceDay,
  check_in_time: new Date(`${attendanceDay}T04:00:00Z`),
  status: "pending",
  ...extra,
});

async function complete(db, { attendanceId, kind = "checkin", overall = "NON_COMPLIANT", summary = "Sneakers instead of formal shoes." }) {
  const attendance = db.docs("attendance").find((doc) => doc._id === attendanceId);
  db.docs("evaluations").push({
    attendance_id: attendanceId,
    kind,
    overall_status: overall,
    ai_summary: summary,
    image_quality: "ADEQUATE",
    attire_type: "FORMAL",
  });
  const job = {
    _id: `${attendanceId}:${kind}`,
    attendance_id: attendanceId,
    kind,
    status: "processing",
    instructor: { id: "i1", name: INSTRUCTOR.name, email: INSTRUCTOR.email, gender: "MALE" },
    check_in_time: attendance.check_in_time,
    ...(kind === "checkout" ? { check_out_time: new Date(attendance.check_in_time.getTime() + 8 * 3600_000) } : {}),
  };
  assert.equal(await recoverClaimedEvaluation(db, job), true);
}

const mail = (db) => db.docs("mail_jobs");
const byPrefix = (db, fragment) => mail(db).filter((job) => job._id.includes(fragment));

test("a compliant check-in now reaches every reporting partner, and only them", async () => {
  const db = world({ attendance: [day("a1", "2026-09-25")] });
  await complete(db, { attendanceId: "a1", overall: "COMPLIANT", summary: "All standards met." });

  const reports = byPrefix(db, ":compliance-report:checkin:");
  assert.deepEqual(reports.map((job) => job.to_email).sort(), RPS);
  for (const job of reports) {
    assert.equal(job.type, "grooming_alert");
    assert.equal(job.payload.status, "compliant");
    assert.equal(job.payload.forReviewer, true);
    assert.match(job.payload.reportUrl, /\/reports\/tok-himanshu\/day\/2026-09-25\/check-in$/);
  }
  assert.equal(reports.some((job) => job.to_email === INSTRUCTOR.email), false);
  assert.equal(byPrefix(db, ":grooming-alert:").length, 0);
  assert.equal(byPrefix(db, "escalation:").length, 0);
});

test("a compliant check-out is reported to partners as a check-out", async () => {
  const db = world({ attendance: [day("a1", "2026-09-25", { status: "compliant" })] });
  await complete(db, { attendanceId: "a1", kind: "checkout", overall: "COMPLIANT" });
  const reports = byPrefix(db, ":compliance-report:checkout:");
  assert.equal(reports.length, 2);
  assert.match(reports[0].payload.reportUrl, /\/check-out$/);
  assert.equal(reports[0].payload.kind, "checkout");
});

test("a non-compliant result reaches the instructor once, through the report mail", async () => {
  const db = world({ attendance: [day("a1", "2026-09-25")] });
  await complete(db, { attendanceId: "a1" });

  const alerts = byPrefix(db, ":grooming-alert:checkin:");
  assert.deepEqual(
    alerts.map((job) => `${job.payload.role}:${job.to_email}`).sort(),
    RPS.map((rp) => `reporting_partner:${rp}`).sort(),
    "the instructor gets no separate alert",
  );
  const reports = db.docs("notification_jobs").filter((job) => job._id === "a1:checkin");
  assert.equal(reports.length, 1);
  assert.equal(reports[0].to_email, INSTRUCTOR.email);
  assert.equal(reports[0].report.overallStatus, "NON_COMPLIANT");
  assert.equal(byPrefix(db, ":compliance-report:").length, 0, "a failure is not also reported as a pass");
  assert.equal(byPrefix(db, "escalation:").length, 0, "one failure is not an escalation");
});

test("the third check-in day in a row escalates to every partner, listing the run", async () => {
  const db = world({
    attendance: [
      day("mon", "2026-09-21", { status: "non_compliant", remarks: "Shirt untucked." }),
      day("tue", "2026-09-22", { status: "non_compliant", remarks: "Hair falling across the forehead." }),
      day("wed", "2026-09-23"),
    ],
  });
  await complete(db, { attendanceId: "wed", summary: "Sneakers instead of formal shoes." });

  const escalations = byPrefix(db, "escalation:i1:streak:2026-09-21:3:");
  assert.deepEqual(escalations.map((job) => job.to_email).sort(), RPS);
  const [{ payload, type }] = escalations;
  assert.equal(type, "grooming_escalation");
  assert.equal(payload.count, 3);
  assert.equal(payload.streak, true, "worded as days in a row");
  assert.equal(payload.weekStart, "2026-09-21");
  assert.equal(payload.weekEnd, "2026-09-27");
  assert.deepEqual(payload.occurrences.map((o) => `${o.day} ${o.kind}`), [
    "2026-09-21 checkin",
    "2026-09-22 checkin",
    "2026-09-23 checkin",
  ]);
  assert.deepEqual(payload.occurrences.map((o) => o.summary), [
    "Shirt untucked.",
    "Hair falling across the forehead.",
    "Sneakers instead of formal shoes.",
  ]);
  assert.match(payload.occurrences[1].reportUrl, /\/day\/2026-09-22\/check-in$/);
  assert.equal(byPrefix(db, "wed:grooming-alert:checkin:").length, RPS.length);
});

test("when check-in report mails are switched off, the instructor gets no mail at all", async () => {
  const db = world({
    attendance: [day("a1", "2026-09-25")],
    notificationSettings: { checkin_email_enabled: false },
  });
  await complete(db, { attendanceId: "a1" });
  const alerts = byPrefix(db, ":grooming-alert:checkin:");
  assert.equal(alerts.some((job) => job.to_email === INSTRUCTOR.email), false, "no alert to the instructor");
  assert.equal(alerts.some((job) => job.payload.role === "instructor"), false);
  assert.deepEqual(alerts.map((job) => job.to_email).sort(), RPS, "reporting partners are still alerted");
  assert.equal(db.docs("notification_jobs").length, 0, "no report mail either");
});

test("when check-out report mails are switched off, the instructor gets no check-out mail", async () => {
  const db = world({
    attendance: [day("a1", "2026-09-25", { status: "compliant" })],
    notificationSettings: { checkout_email_enabled: false },
  });
  await complete(db, { attendanceId: "a1", kind: "checkout" });
  const alerts = byPrefix(db, ":grooming-alert:checkout:");
  assert.equal(alerts.some((job) => job.to_email === INSTRUCTOR.email), false);
  assert.equal(db.docs("notification_jobs").length, 0);
});

test("an instructor alert queued before the switch was turned off is dropped at send time", async () => {
  const off = world({ notificationSettings: { checkin_email_enabled: false, checkout_email_enabled: false } });
  const on = world();
  const alert = (kind, role = "instructor") => ({ type: "grooming_alert", payload: { kind, role } });
  assert.equal(await instructorAlertSwitchedOff(off, alert("checkin")), true);
  assert.equal(await instructorAlertSwitchedOff(off, alert("checkout")), true);
  assert.equal(await instructorAlertSwitchedOff(on, alert("checkin")), false);
  assert.equal(await instructorAlertSwitchedOff(off, alert("checkin", "reporting_partner")), false, "partners have their own switches");
  assert.equal(await instructorAlertSwitchedOff(off, { type: "weekly_report", payload: {} }), false);
});

test("a non-compliant check-out also reaches the instructor once", async () => {
  const db = world({ attendance: [day("a1", "2026-09-25", { status: "compliant" })] });
  await complete(db, { attendanceId: "a1", kind: "checkout" });
  const alerts = byPrefix(db, ":grooming-alert:checkout:");
  assert.equal(alerts.some((job) => job.payload.role === "instructor"), false);
  assert.equal(db.docs("notification_jobs").filter((job) => job._id === "a1:checkout").length, 1);
});

test("a fourth day in a row sends a new escalation; a repeat of the third sends nothing", async () => {
  const db = world({
    attendance: [
      day("mon", "2026-09-21", { status: "non_compliant", remarks: "One." }),
      day("tue", "2026-09-22", { status: "non_compliant", remarks: "Two." }),
      day("wed", "2026-09-23"),
      day("thu", "2026-09-24"),
    ],
  });
  await complete(db, { attendanceId: "wed" });
  assert.equal(byPrefix(db, "escalation:i1:streak:2026-09-21:3:").length, 2);

  await complete(db, { attendanceId: "wed" });
  assert.equal(byPrefix(db, "escalation:").length, 2);

  await complete(db, { attendanceId: "thu" });
  const fourth = byPrefix(db, "escalation:i1:streak:2026-09-21:4:");
  assert.equal(fourth.length, 2, "a fourth day in a row is news, and is sent");
  assert.equal(fourth[0].payload.count, 4);
  assert.equal(fourth[0].payload.occurrences.length, 4);
});

test("an absent day is skipped: Monday, then Wednesday and Thursday, escalates on Thursday", async () => {
  const db = world({
    attendance: [
      day("mon", "2026-09-21", { status: "non_compliant", remarks: "One." }),
      day("wed", "2026-09-23", { status: "non_compliant", remarks: "Two." }),
      day("thu", "2026-09-24"),
      day("fri", "2026-09-25"),
    ],
  });
  await complete(db, { attendanceId: "thu" });
  const third = byPrefix(db, "escalation:i1:streak:2026-09-21:3:");
  assert.equal(third.length, 2);
  assert.deepEqual(third[0].payload.occurrences.map((o) => o.day), ["2026-09-21", "2026-09-23", "2026-09-24"], "Tuesday is not listed");

  await complete(db, { attendanceId: "fri" });
  assert.equal(byPrefix(db, "escalation:i1:streak:2026-09-21:4:").length, 2, "and again on Friday");
});

test("a check-in with no verdict is skipped like an absence; a compliant one starts the count again", async () => {
  for (const status of ["pending", "unassessed", "error", "analysis_error"]) {
    const db = world({
      attendance: [
        day("mon", "2026-09-21", { status: "non_compliant" }),
        day("tue", "2026-09-22", { status }),
        day("wed", "2026-09-23", { status: "non_compliant" }),
        day("thu", "2026-09-24"),
      ],
    });
    await complete(db, { attendanceId: "thu" });
    assert.equal(byPrefix(db, "escalation:i1:streak:2026-09-21:3:").length, 2, status);
  }
});

test("three failures that are not three check-ins in a row do not escalate", async () => {
  const cases = {
    "two days, three results": [
      [
        day("mon", "2026-09-21", {
          status: "non_compliant",
          checkout_compliance_status: "NON_COMPLIANT",
          check_out_time: new Date("2026-09-21T12:30:00Z"),
        }),
        day("tue", "2026-09-22"),
      ],
      "tue",
    ],
    "a compliant day between": [
      [
        day("mon", "2026-09-21", { status: "non_compliant" }),
        day("tue", "2026-09-22", { status: "compliant" }),
        day("wed", "2026-09-23", { status: "non_compliant" }),
        day("thu", "2026-09-24"),
      ],
      "thu",
    ],
    "a compliant day before the last two": [
      [
        day("mon", "2026-09-21", { status: "non_compliant" }),
        day("wed", "2026-09-23", { status: "compliant" }),
        day("thu", "2026-09-24", { status: "non_compliant" }),
        day("fri", "2026-09-25"),
      ],
      "fri",
    ],
  };
  for (const [name, [attendance, last]] of Object.entries(cases)) {
    const db = world({ attendance });
    await complete(db, { attendanceId: last });
    assert.equal(byPrefix(db, "escalation:").length, 0, name);
  }

  const checkout = world({
    attendance: [
      day("mon", "2026-09-21", { status: "non_compliant" }),
      day("tue", "2026-09-22", { status: "non_compliant" }),
      day("wed", "2026-09-23", { status: "compliant", check_out_time: new Date("2026-09-23T12:30:00Z") }),
    ],
  });
  await complete(checkout, { attendanceId: "wed", kind: "checkout" });
  assert.equal(byPrefix(checkout, "escalation:").length, 0, "a failed check-out");
});

test("failures in last week do not count towards this week", async () => {
  const db = world({
    attendance: [
      day("lastFri", "2026-09-18", { status: "non_compliant", remarks: "Old." }),
      day("lastSat", "2026-09-19", { status: "non_compliant", remarks: "Old." }),
      day("mon", "2026-09-21"),
    ],
  });
  await complete(db, { attendanceId: "mon" });
  assert.equal(byPrefix(db, "escalation:").length, 0);
});

test("a partner switch turned off for a half silences that half's new emails too", async () => {
  const db = world({
    attendance: [day("a1", "2026-09-25")],
    rpSettings: { checkin_enabled: false },
  });
  await complete(db, { attendanceId: "a1", overall: "COMPLIANT" });
  assert.equal(byPrefix(db, ":compliance-report:").length, 0);
});

test("a photograph that could not be assessed sends partners nothing new", async () => {
  const db = world({ attendance: [day("a1", "2026-09-25")] });
  await complete(db, { attendanceId: "a1", overall: "UNASSESSED", summary: "No person visible." });
  assert.equal(byPrefix(db, ":compliance-report:").length, 0);
  assert.equal(byPrefix(db, "escalation:").length, 0);
});

test("the week runs Monday to Sunday", () => {
  assert.equal(weekStartKey("2026-09-21"), "2026-09-21", "Monday is its own week start");
  assert.equal(weekStartKey("2026-09-25"), "2026-09-21", "Friday");
  assert.equal(weekStartKey("2026-09-27"), "2026-09-21", "Sunday belongs to the week before it");
  assert.equal(weekStartKey("2026-09-28"), "2026-09-28", "the next Monday starts a new week");
  assert.equal(addDaysToKey("2026-09-28", 6), "2026-10-04", "across a month end");
  assert.equal(ESCALATION_THRESHOLD, 3);
});

test("check-in and check-out failures each count, and nothing else does", () => {
  const occurrences = nonCompliantOccurrences([
    { attendance_day: "2026-09-21", check_in_time: "2026-09-21T04:00:00Z", status: "non_compliant", remarks: "A" },
    { attendance_day: "2026-09-22", check_in_time: "2026-09-22T04:00:00Z", status: "fail", remarks: "B (legacy status)" },
    { attendance_day: "2026-09-23", check_in_time: "2026-09-23T04:00:00Z", status: "compliant", checkout_compliance_status: "NON_COMPLIANT", check_out_time: "2026-09-23T12:00:00Z", checkout_remarks: "C" },
    { attendance_day: "2026-09-24", check_in_time: "2026-09-24T04:00:00Z", status: "unassessed" },
    { attendance_day: "2026-09-25", check_in_time: "2026-09-25T04:00:00Z", status: "compliant", checkout_compliance_status: "NON_COMPLIANT", checkout_deleting_at: new Date(), checkout_remarks: "deleted" },
    { attendance_day: "2026-09-26", check_in_time: "2026-09-26T04:00:00Z", status: "non_compliant", deleting_at: new Date() },
  ]);
  assert.deepEqual(occurrences.map((o) => o.summary), ["A", "B (legacy status)", "C"]);
  assert.deepEqual(occurrences.map((o) => o.kind), ["checkin", "checkin", "checkout"]);
});

test("the non-compliant alert reads exactly as before", () => {
  const email = buildGroomingAlertEmail({
    name: "Himanshu",
    status: "non_compliant",
    summary: "Sneakers instead of formal shoes.",
    dateLabel: "2026-09-25",
    reportUrl: "https://app/reports/t/day/2026-09-25/check-in",
    forReviewer: true,
  });
  assert.equal(email.subject, "Check-in appearance alert: Himanshu - 2026-09-25");
  assert.match(email.text, /Himanshu's check-in on 2026-09-25 did not meet the appearance standards\./);
  assert.match(email.html, /#fff7ed/, "still the amber alert box");
});

test("the compliant report is marked Compliant in the subject and green in the body", () => {
  const email = buildGroomingAlertEmail({
    name: "Himanshu",
    status: "compliant",
    summary: "All appearance standards are met.",
    dateLabel: "2026-09-25",
    reportUrl: "https://app/reports/t/day/2026-09-25/check-out",
    forReviewer: true,
    kind: "checkout",
  });
  assert.equal(email.subject, "Check-out appearance report: Himanshu - 2026-09-25 (Compliant)");
  assert.match(email.text, /met the appearance standards/);
  assert.match(email.html, /#ecfdf5/);
  assert.doesNotMatch(email.html, /#fff7ed/);
});

test("the escalation says URGENT, how many times, and every occurrence", () => {
  const email = buildEscalationEmail({
    name: "Himanshu",
    count: 3,
    weekStart: "2026-09-21",
    weekEnd: "2026-09-27",
    occurrences: [
      { kind: "checkin", day: "2026-09-21", time: "2026-09-21T04:00:00Z", summary: "Shirt untucked.", reportUrl: "https://app/r/1" },
      { kind: "checkout", day: "2026-09-22", time: "2026-09-22T12:30:00Z", summary: "Hair <on> forehead.", reportUrl: "https://app/r/2" },
      { kind: "checkin", day: "2026-09-25", time: "2026-09-25T04:00:00Z", summary: "Sneakers.", reportUrl: "https://app/r/3" },
    ],
  });
  assert.match(email.subject, /^URGENT action needed: Check-in appearance report - Himanshu non-compliant 3 times this week \(21 Sept? 2026 to 27 Sept? 2026\)$/);
  assert.match(email.text, /not met the appearance standards 3 times this week/);
  for (const needle of ["Shirt untucked.", "Sneakers.", "https://app/r/1", "https://app/r/2", "https://app/r/3", "Check-out"]) {
    assert.ok(email.text.includes(needle), `text is missing ${needle}`);
    assert.ok(email.html.includes(needle), `html is missing ${needle}`);
  }
  assert.match(email.text, /09:30/);
  assert.ok(email.html.includes("Hair &lt;on&gt; forehead."), "summaries are escaped");
});

test("both result paths hand every result to the partner notifications, after the existing alert", async () => {
  const source = await readFile(new URL("../src/services/evaluationWorker.js", import.meta.url), "utf8");
  const calls = [...source.matchAll(/await notifyReportingPartners\(db, \{/g)];
  assert.equal(calls.length, 2, "one for check-in, one for check-out");
  for (const call of calls) {
    const before = source.lastIndexOf("sendGroomingAlerts(db, {", call.index);
    assert.ok(before > 0 && call.index - before < 1500, "the existing alert must still come first");
  }
});
