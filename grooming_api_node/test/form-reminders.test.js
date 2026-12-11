import assert from "node:assert/strict";
import { test } from "node:test";
import { DynamoDocumentDatabase } from "../src/docdb/database.js";
import { MemoryDynamoDriver } from "../src/docdb/driver.js";
import { allTableDefinitions } from "../src/docdb/schema.js";
import {
  contactEmails,
  deliverFormReminders,
  dueFormReminder,
  formReminderNoLongerNeeded,
  formReminderView,
  normalizeContacts,
  pendingFormReminders,
  runFormRemindersIfDue,
  saveFormReminder,
  validateFormReminder,
  weekdayOf,
} from "../src/services/formReminders.js";
import { buildFormReminderEmail, formReminderCcEmails, sesDestination } from "../src/services/emailService.js";
import { collegeSchema } from "../src/validation.js";

const PREFIX = "reminders-";
const THURSDAY = "2026-12-10";
// 6:30 pm in India is 1:00 pm UTC.
const at = (utc) => new Date(`${THURSDAY}T${utc}:00.000Z`);

function memoryDatabase() {
  const driver = new MemoryDynamoDriver(allTableDefinitions(PREFIX).map((table) => table.definition));
  return new DynamoDocumentDatabase({ driver, tablePrefix: PREFIX });
}

async function seeded() {
  const db = memoryDatabase();
  const colleges = db.collection("colleges");
  const contacts = [{ role: "CO", email: "co@nxtwave.co.in" }, { role: "PM", email: "pm@nxtwave.co.in" }];
  await colleges.insertOne({ _id: "pending", name: "Aurora University", location: "Hyd", deleted_at: null, contacts });
  await colleges.insertOne({ _id: "answered", name: "Geeta University", location: "Panipat", deleted_at: null, contacts });
  await colleges.insertOne({ _id: "no-contacts", name: "Joy University", location: "Tirunelveli", deleted_at: null });
  await colleges.insertOne({ _id: "off", name: "Sushant University", location: "Gurugram", deleted_at: null, contacts, form_reminder: { enabled: false, days: [1, 2, 3, 4, 5, 6] } });
  await colleges.insertOne({ _id: "not-thursday", name: "Alard University", location: "Pune", deleted_at: null, contacts, form_reminder: { enabled: true, days: [1, 2] } });
  await colleges.insertOne({ _id: "closed", name: "Closed College", location: "", deleted_at: new Date(), contacts });
  await db.collection("form_responses").insertOne({ _id: "r1", college_id: "answered", form_date: THURSDAY, status: "yes", photos: [] });
  return db;
}

test("contacts: a role and a valid email each, emails in lower case, no repeats", () => {
  const contacts = normalizeContacts([
    { role: " CO ", email: "K.Manojkumar@NxtWave.co.in" },
    { role: "co", email: "k.manojkumar@nxtwave.co.in" },
    { role: "PMA", email: "not-an-email" },
    { role: "", email: "pm@nxtwave.co.in" },
    { role: "PMA", email: "ankith.tiwari@nxtwave.co.in" },
    { role: "PMA", email: "nalla.deepika@nxtwave.co.in" },
  ]);
  assert.deepEqual(contacts, [
    { role: "CO", email: "k.manojkumar@nxtwave.co.in" },
    { role: "PMA", email: "ankith.tiwari@nxtwave.co.in" },
    { role: "PMA", email: "nalla.deepika@nxtwave.co.in" },
  ]);
  assert.deepEqual(contactEmails([...contacts, { role: "PM", email: "k.manojkumar@nxtwave.co.in" }]), [
    "k.manojkumar@nxtwave.co.in", "ankith.tiwari@nxtwave.co.in", "nalla.deepika@nxtwave.co.in",
  ]);
  const parsed = collegeSchema.parse({ name: "Aurora", location: "Hyd" });
  assert.equal("contacts" in parsed, false, "left out, the saved contacts are kept");
});

test("an institute never set up is on for Monday to Saturday; Sunday is off", () => {
  assert.deepEqual(formReminderView({}), { enabled: true, days: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual(formReminderView({ form_reminder: { enabled: false, days: [6, 1, 1] } }), { enabled: false, days: [1, 6] });
  assert.equal(weekdayOf(THURSDAY), 4);
  assert.equal(weekdayOf("2026-12-13"), 0);
});

test("the Mail settings take a switch and weekdays only", () => {
  assert.deepEqual(validateFormReminder({ enabled: true, days: [6, 1, 2, 2] }), { valid: true, value: { enabled: true, days: [1, 2, 6] } });
  assert.equal(validateFormReminder({ enabled: true, days: [] }).valid, false, "on needs a day");
  assert.equal(validateFormReminder({ enabled: false, days: [] }).valid, true);
  assert.equal(validateFormReminder({ enabled: "yes", days: [1] }).valid, false);
  assert.equal(validateFormReminder({ enabled: true, days: [7] }).valid, false);
  assert.equal(validateFormReminder({ enabled: true, days: [1], time: "19:00" }).valid, false);
});

test("it is due from 6:30 pm India time, and not when more than two hours late", () => {
  assert.equal(dueFormReminder(at("12:59")), null);
  assert.equal(dueFormReminder(at("13:00"))?.dateKey, THURSDAY);
  assert.equal(dueFormReminder(at("14:59"))?.dateKey, THURSDAY);
  assert.equal(dueFormReminder(at("15:01")), null);
});

test("only institutes switched on for today, with contacts and no form today, are emailed", async () => {
  const db = await seeded();
  const pending = await pendingFormReminders(db, THURSDAY);
  assert.deepEqual(pending.map((college) => college._id), ["pending"]);
  assert.deepEqual((await pendingFormReminders(db, "2026-12-13")).map((college) => college._id), [], "nobody on a Sunday by default");
});

test("one email per institute to all its contacts with the form link, sent once a day", async () => {
  const db = await seeded();
  const first = await runFormRemindersIfDue(db, at("13:01"));
  assert.equal(first.queued, 1);
  const jobs = await db.collection("mail_jobs").find({}).toArray();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].type, "form_reminder");
  assert.equal(jobs[0].to_email, "co@nxtwave.co.in,pm@nxtwave.co.in");
  assert.equal(jobs[0].payload.institute, "Aurora University");
  assert.equal(jobs[0].payload.date, THURSDAY);
  assert.match(jobs[0].payload.formUrl, /\/form\/aurora-university\/[A-Za-z0-9_-]+$/);
  assert.equal(await runFormRemindersIfDue(db, at("13:30")), null, "a day's run happens once");
  assert.equal((await db.collection("mail_jobs").find({}).toArray()).length, 1);
  assert.equal(await runFormRemindersIfDue(db, at("12:00")), null, "nothing before 6:30 pm");
});

test("a form sent, or the email switched off, after it was queued drops the email", async () => {
  const db = await seeded();
  const payload = { college_id: "pending", date: THURSDAY };
  assert.equal(await formReminderNoLongerNeeded(db, payload), false);
  await saveFormReminder(db, "pending", { enabled: false, days: [1, 2, 3, 4, 5, 6] }, "admin@nxtwave.co.in");
  assert.equal(await formReminderNoLongerNeeded(db, payload), true);
  await saveFormReminder(db, "pending", { enabled: true, days: [1, 2, 3, 4, 5, 6] });
  await db.collection("form_responses").insertOne({ _id: "r2", college_id: "pending", form_date: THURSDAY, status: "no", photos: [] });
  assert.equal(await formReminderNoLongerNeeded(db, payload), true);
  assert.equal((await deliverFormReminders(db, at("13:05"))).queued, 0);
  assert.equal(await saveFormReminder(db, "missing", { enabled: true, days: [1] }), null);
});

test("the email is friendly, names the institute and the day, and links the form", () => {
  const email = buildFormReminderEmail({ institute: "Aurora University", date: THURSDAY, formUrl: "https://app.example.com/form/aurora-university/abc" });
  assert.equal(email.subject, "Reminder: today's grooming photo form for Aurora University is pending");
  assert.match(email.text, /Dear Aurora University team,/);
  assert.match(email.text, /Thursday, 10 December 2026/);
  assert.match(email.text, /https:\/\/app\.example\.com\/form\/aurora-university\/abc/);
  assert.match(email.html, /Submit today's form/);
  assert.match(email.html, /href="https:\/\/app\.example\.com\/form\/aurora-university\/abc"/);
});

test("form reminder CC addresses come from FORM_REMINDER_CC and never repeat a recipient", () => {
  assert.deepEqual(formReminderCcEmails(""), []);
  assert.deepEqual(formReminderCcEmails(undefined), []);
  assert.deepEqual(
    formReminderCcEmails(" Prastuti.Upreti@nxtwave.co.in, gadde.navya@nxtwave.co.in ,not-an-email, gadde.navya@nxtwave.co.in"),
    ["prastuti.upreti@nxtwave.co.in", "gadde.navya@nxtwave.co.in"]
  );

  assert.deepEqual(sesDestination("co@example.com"), { ToAddresses: ["co@example.com"] });
  assert.deepEqual(
    sesDestination(["co@example.com", "pm@example.com"], ["cc1@example.com", "PM@example.com", "cc2@example.com"]),
    { ToAddresses: ["co@example.com", "pm@example.com"], CcAddresses: ["cc1@example.com", "cc2@example.com"] }
  );
});
