import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { DynamoDocumentDatabase } from "../src/docdb/database.js";
import { MemoryDynamoDriver } from "../src/docdb/driver.js";
import { allTableDefinitions } from "../src/docdb/schema.js";
import { publicSupportRouter, supportRouter } from "../src/routes/supportRoutes.js";
import {
  bodyToHtml,
  bodyToText,
  normalizeSupportEmails,
  readMessageBody,
  readNewTicket,
  statusAfterMessage,
  validateSupportSettings,
} from "../src/services/supportTickets.js";
import {
  buildSupportReplyEmail,
  buildSupportResolvedEmail,
  buildSupportStaffEmail,
} from "../src/services/emailService.js";
import { loggedPath } from "../server.js";

const PREFIX = "support-";

const BODY = [
  { type: "p", c: [{ t: "The kiosk camera " }, { t: "does not open", b: true }, { t: " since morning." }] },
  { type: "ul", items: [[{ t: "Tablet restarted" }], [{ t: "Chrome updated", i: true }]] },
];

function memoryDatabase() {
  const driver = new MemoryDynamoDriver(allTableDefinitions(PREFIX).map((table) => table.definition));
  return new DynamoDocumentDatabase({ driver, tablePrefix: PREFIX });
}

async function seededDatabase() {
  const db = memoryDatabase();
  const now = new Date();
  await db.collection("colleges").insertOne({ _id: "c1", name: "Aurora University", location: "Hyderabad", deleted_at: null, created_at: now });
  await db.collection("colleges").insertOne({ _id: "c2", name: "GMRIT", location: "Rajam", deleted_at: null, created_at: now });
  await db.collection("colleges").insertOne({ _id: "c3", name: "Closed College", location: "", deleted_at: now, created_at: now });
  return db;
}

const USERS = {
  boa1: { email: "boa1@aurora.edu", role: "BOA", collegeId: "c1" },
  boa1b: { email: "boa2@aurora.edu", role: "BOA", collegeId: "c1" },
  boa2: { email: "boa@gmrit.edu", role: "BOA", collegeId: "c2" },
  admin: { email: "admin@nxtwave.co.in", role: "ADMIN", collegeId: null },
};

async function serve(db) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.locals.db = db;
  app.use("/api/v2/public-support", publicSupportRouter);
  app.use("/api/v2/support", (req, _res, next) => {
    req.currentUser = USERS[req.get("x-test-user")];
    next();
  }, supportRouter);
  app.use((error, _req, res, _next) => {
    res.status(error.statusCode || 500).json({ detail: error.message });
  });
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { user, method = "GET", form, json } = {}) => {
    const headers = user ? { "x-test-user": user } : {};
    let body;
    if (form) {
      body = new FormData();
      for (const [key, value] of Object.entries(form)) {
        if (key === "attachments") for (const item of value) body.append(key, item.blob, item.name);
        else body.append(key, typeof value === "string" ? value : JSON.stringify(value));
      }
    } else if (json) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(json);
    }
    const response = await fetch(`${base}${path}`, { method, headers, body });
    return { status: response.status, body: await response.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
}

function newTicketForm(overrides = {}) {
  return {
    name: "Ravi Kumar",
    mobile: "98765 43210",
    email: "Ravi@Aurora.edu",
    subject: "Kiosk camera not opening",
    body: BODY,
    ...overrides,
  };
}

async function mailJobs(db) {
  return db.collection("mail_jobs").find({}).toArray();
}

// ---- the message format -----------------------------------------------------

test("a message body keeps only the allowed marks, and drops empty lines", () => {
  const read = readMessageBody(JSON.stringify([
    { type: "p", c: [] },
    { type: "p", c: [{ t: "Hello " }, { t: "team", b: true, i: false }] },
    { type: "ol", items: [[{ t: "First" }], [{ t: "  " }]] },
    { type: "p", c: [{ t: "" }] },
  ]));
  assert.equal(read.error, undefined);
  assert.deepEqual(read.body, [
    { type: "p", c: [{ t: "Hello " }, { t: "team", b: true }] },
    { type: "ol", items: [[{ t: "First" }]] },
  ]);
  assert.equal(read.text, "Hello team\n1. First");
});

test("a message body refuses unknown fields, unknown blocks and unsafe links", () => {
  assert.ok(readMessageBody([{ type: "p", c: [{ t: "x", style: "color:red" }] }]).error);
  assert.ok(readMessageBody([{ type: "script", c: [] }]).error);
  assert.ok(readMessageBody([{ type: "p", c: [{ t: "click", href: "javascript:alert(1)" }] }]).error);
  assert.ok(readMessageBody("{not json").error);
  assert.equal(readMessageBody([{ type: "p", c: [{ t: "site", href: "https://nxtwave.in" }] }]).error, undefined);
  assert.equal(readMessageBody([{ type: "p", c: [{ t: "mail", href: "mailto:a@b.co" }] }]).error, undefined);
});

test("email HTML escapes every piece of text and builds only the allowed tags", () => {
  const html = bodyToHtml([
    { type: "p", c: [{ t: "<script>alert(1)</script>", b: true }, { t: "link", href: "https://x.test/?a=1&b=2" }] },
    { type: "ul", items: [[{ t: "<img src=x onerror=1>" }]] },
  ]);
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img"));
  assert.match(html, /<strong>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/strong>/);
  assert.match(html, /<a href="https:\/\/x\.test\/\?a=1&amp;b=2"[^>]*>link<\/a>/);
  assert.ok(!bodyToHtml([{ type: "p", c: [{ t: "bad", href: "javascript:alert(1)" }] }]).includes("<a "), "an unsafe link is never built");
  assert.match(html, /<ul[^>]*><li>&lt;img src=x onerror=1&gt;<\/li><\/ul>/);
  assert.equal(bodyToText(BODY), "The kiosk camera does not open since morning.\n• Tablet restarted\n• Chrome updated");
});

test("a new ticket needs a name, a valid mobile and email, a subject and a message", () => {
  const empty = readNewTicket({});
  assert.deepEqual(Object.keys(empty.errors).sort(), ["body", "email", "mobile", "name", "subject"]);
  const wrong = readNewTicket({ name: "A", mobile: "12345", email: "not-an-email", subject: "S", body: BODY });
  assert.deepEqual(Object.keys(wrong.errors).sort(), ["email", "mobile"]);
  const good = readNewTicket(newTicketForm());
  assert.deepEqual(good.errors, {});
  assert.deepEqual(good.requester, { name: "Ravi Kumar", mobile: "9876543210", email: "ravi@aurora.edu" });
});

test("support emails are checked, lower-cased and kept once each", () => {
  assert.deepEqual(validateSupportSettings({ emails: ["Help@NxtWave.co.in", "help@nxtwave.co.in", " ops@nxtwave.co.in "] }), {
    valid: true,
    value: { emails: ["help@nxtwave.co.in", "ops@nxtwave.co.in"] },
  });
  assert.equal(validateSupportSettings({ emails: ["nope"] }).valid, false);
  assert.equal(validateSupportSettings({ emails: [], extra: 1 }).valid, false);
  assert.deepEqual(normalizeSupportEmails("a@b.co, c@d.co;a@b.co"), ["a@b.co", "c@d.co"]);
});

test("replies move the status: the support team's reply resolves the ticket, the requester reopens it", () => {
  assert.equal(statusAfterMessage("open", { author: "support", kind: "reply" }), "resolved");
  assert.equal(statusAfterMessage("in_progress", { author: "support", kind: "reply" }), "resolved");
  assert.equal(statusAfterMessage("open", { author: "support", kind: "note" }), "open");
  assert.equal(statusAfterMessage("in_progress", { author: "support", kind: "note" }), "in_progress");
  assert.equal(statusAfterMessage("resolved", { author: "requester", kind: "reply" }), "open");
  assert.equal(statusAfterMessage("in_progress", { author: "requester", kind: "reply" }), "in_progress");
  assert.equal(statusAfterMessage("resolved", { author: "support", kind: "reply" }), "resolved");
});

test("support emails escape what people typed", () => {
  const payload = {
    event: "new",
    code: "HD-1001",
    subject: "<b>Broken</b>",
    institute: "Aurora & Co",
    requester: { name: "<i>Ravi</i>", email: "ravi@aurora.edu", mobile: "9876543210" },
    source: "public",
    status: "open",
    message_body: BODY,
    attachment_count: 2,
    url: "https://app.test/support/t1",
  };
  const staff = buildSupportStaffEmail(payload);
  assert.match(staff.subject, /^\[HD-1001\] New ticket: <b>Broken<\/b> - Aurora & Co$/);
  assert.ok(!staff.html.includes("<i>Ravi</i>"));
  assert.match(staff.html, /&lt;i&gt;Ravi&lt;\/i&gt;/);
  assert.match(staff.html, /Public support form/);
  assert.match(staff.text, /2 pictures attached/);
  assert.match(buildSupportReplyEmail(payload).html, /View the ticket and reply/);
  assert.match(buildSupportReplyEmail(payload).subject, /^\[HD-1001\] Reply from NxtWave Support: /);
  const resolvedReply = buildSupportReplyEmail({ ...payload, status: "resolved" });
  assert.match(resolvedReply.subject, /^\[HD-1001\] Resolved: /, "a reply that resolves the ticket says so in the subject");
  assert.match(resolvedReply.text, /and marked it resolved/);
  assert.match(resolvedReply.text, /reply on the ticket and it will be opened again/);
  assert.match(buildSupportResolvedEmail(payload).subject, /^\[HD-1001\] Resolved: /);
});

test("ticket status links are kept out of the request log", () => {
  assert.equal(loggedPath("/api/v2/public-support/tickets/abcdefghijklmnopqrstuvwxyz123456"), "/api/v2/public-support/tickets/<token>");
  assert.equal(loggedPath("/api/v2/public-support/tickets/abcdefghijklmnopqrstuvwxyz123456/messages"), "/api/v2/public-support/tickets/<token>/messages");
  assert.equal(loggedPath("/api/v2/public-support/institutes"), "/api/v2/public-support/institutes");
});

// ---- the help desk, signed in ------------------------------------------------

test("a BOA raises a ticket for their own institute; the support emails hear about it", async () => {
  const db = await seededDatabase();
  const api = await serve(db);
  try {
    const settings = await api.call("/api/v2/support/settings", { user: "admin", method: "PUT", json: { emails: ["help@nxtwave.co.in", "ops@nxtwave.co.in"] } });
    assert.equal(settings.status, 200);
    assert.deepEqual(settings.body.emails, ["help@nxtwave.co.in", "ops@nxtwave.co.in"]);

    const created = await api.call("/api/v2/support/tickets", { user: "boa1", method: "POST", form: newTicketForm() });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const ticket = created.body.ticket;
    assert.equal(ticket.code, "HD-1001");
    assert.equal(ticket.college_name, "Aurora University");
    assert.equal(ticket.source, "helpdesk");
    assert.equal(ticket.status, "open");
    assert.deepEqual(ticket.requester, { name: "Ravi Kumar", mobile: "9876543210", email: "ravi@aurora.edu" });
    assert.deepEqual(ticket.messages[0].body, BODY);

    const second = await api.call("/api/v2/support/tickets", { user: "boa1", method: "POST", form: newTicketForm({ subject: "Second" }) });
    assert.equal(second.body.ticket.code, "HD-1002");

    const jobs = await mailJobs(db);
    assert.equal(jobs.length, 2);
    assert.ok(jobs.every((job) => job.type === "support_staff_notice"));
    assert.equal(jobs[0].to_email, "help@nxtwave.co.in,ops@nxtwave.co.in");
    assert.equal(jobs.find((job) => job.payload.code === "HD-1001").payload.event, "new");
  } finally {
    await api.close();
  }
});

test("a new ticket with missing fields is refused, field by field, and nothing is saved", async () => {
  const db = await seededDatabase();
  const api = await serve(db);
  try {
    const refused = await api.call("/api/v2/support/tickets", { user: "boa1", method: "POST", form: newTicketForm({ mobile: "12", subject: "", body: [] }) });
    assert.equal(refused.status, 422);
    assert.deepEqual(Object.keys(refused.body.errors).sort(), ["body", "mobile", "subject"]);
    assert.equal((await db.collection("support_tickets").find({}).toArray()).length, 0);
  } finally {
    await api.close();
  }
});

test("only BOAs raise tickets in the app; admins answer them", async () => {
  const db = await seededDatabase();
  const api = await serve(db);
  try {
    const refused = await api.call("/api/v2/support/tickets", { user: "admin", method: "POST", form: newTicketForm() });
    assert.equal(refused.status, 403);
  } finally {
    await api.close();
  }
});

test("every BOA of the institute sees its tickets; another institute's BOA sees none of them", async () => {
  const db = await seededDatabase();
  const api = await serve(db);
  try {
    const created = await api.call("/api/v2/support/tickets", { user: "boa1", method: "POST", form: newTicketForm() });
    const id = created.body.ticket._id;
    await api.call("/api/v2/support/tickets", { user: "boa2", method: "POST", form: newTicketForm({ subject: "GMRIT issue" }) });

    const sameInstitute = await api.call("/api/v2/support/tickets", { user: "boa1b" });
    assert.deepEqual(sameInstitute.body.tickets.map((ticket) => ticket.subject), ["Kiosk camera not opening"]);
    assert.equal((await api.call(`/api/v2/support/tickets/${id}`, { user: "boa1b" })).status, 200);

    const otherInstitute = await api.call("/api/v2/support/tickets", { user: "boa2" });
    assert.deepEqual(otherInstitute.body.tickets.map((ticket) => ticket.subject), ["GMRIT issue"]);
    assert.equal((await api.call(`/api/v2/support/tickets/${id}`, { user: "boa2" })).status, 404);
    assert.equal((await api.call(`/api/v2/support/tickets/${id}/messages`, { user: "boa2", method: "POST", form: { body: BODY } })).status, 404);

    const all = await api.call("/api/v2/support/tickets", { user: "admin" });
    assert.equal(all.body.tickets.length, 2);
    assert.deepEqual(all.body.counts, { all: 2, open: 2, in_progress: 0, resolved: 0 });
    const filtered = await api.call("/api/v2/support/tickets?q=gmrit", { user: "admin" });
    assert.deepEqual(filtered.body.tickets.map((ticket) => ticket.subject), ["GMRIT issue"]);
  } finally {
    await api.close();
  }
});

test("a support reply is emailed to the requester once and resolves the ticket; notes stay internal", async () => {
  const db = await seededDatabase();
  const api = await serve(db);
  try {
    const id = (await api.call("/api/v2/support/tickets", { user: "boa1", method: "POST", form: newTicketForm() })).body.ticket._id;

    const note = await api.call(`/api/v2/support/tickets/${id}/messages`, {
      user: "admin",
      method: "POST",
      form: { kind: "note", body: [{ type: "p", c: [{ t: "Check with the tablet vendor" }] }] },
    });
    assert.equal(note.status, 201);
    assert.equal(note.body.ticket.status, "open");
    assert.equal((await mailJobs(db)).length, 0, "no support emails are set, and a note emails nobody");

    const reply = await api.call(`/api/v2/support/tickets/${id}/messages`, {
      user: "admin",
      method: "POST",
      form: { kind: "reply", body: [{ type: "p", c: [{ t: "Please clear the browser cache." }] }] },
    });
    assert.equal(reply.status, 201);
    assert.equal(reply.body.ticket.status, "resolved");
    assert.equal(reply.body.ticket.resolved_by, "admin@nxtwave.co.in");
    assert.ok(reply.body.ticket.resolved_at);
    assert.equal(reply.body.ticket.messages.length, 3);

    const jobs = await mailJobs(db);
    assert.equal(jobs.length, 1, "one email: the reply, which also says the ticket is resolved");
    assert.equal(jobs[0].type, "support_reply");
    assert.equal(jobs[0].payload.status, "resolved");
    assert.equal(jobs[0].to_email, "ravi@aurora.edu");
    assert.match(jobs[0].payload.url, new RegExp(`/help-desk/${id}$`));

    const boaView = (await api.call(`/api/v2/support/tickets/${id}`, { user: "boa1" })).body.ticket;
    assert.deepEqual(boaView.messages.map((message) => message.kind), ["original", "reply"]);
    assert.equal(boaView.messages[1].author_name, "Support team");
    assert.equal(boaView.messages[1].author_email, undefined);

    const boaNote = await api.call(`/api/v2/support/tickets/${id}/messages`, { user: "boa1", method: "POST", form: { kind: "note", body: BODY } });
    assert.equal(boaNote.status, 403);
    const empty = await api.call(`/api/v2/support/tickets/${id}/messages`, { user: "boa1", method: "POST", form: { body: [] } });
    assert.equal(empty.status, 422);
  } finally {
    await api.close();
  }
});

test("resolving emails the requester once; their reply reopens the ticket and tells the support team", async () => {
  const db = await seededDatabase();
  const api = await serve(db);
  try {
    await api.call("/api/v2/support/settings", { user: "admin", method: "PUT", json: { emails: ["help@nxtwave.co.in"] } });
    const id = (await api.call("/api/v2/support/tickets", { user: "boa1", method: "POST", form: newTicketForm() })).body.ticket._id;

    const forbidden = await api.call(`/api/v2/support/tickets/${id}/status`, { user: "boa1", method: "PATCH", json: { status: "resolved" } });
    assert.equal(forbidden.status, 403);

    const resolved = await api.call(`/api/v2/support/tickets/${id}/status`, { user: "admin", method: "PATCH", json: { status: "resolved" } });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.body.ticket.status, "resolved");
    assert.equal(resolved.body.ticket.resolved_by, "admin@nxtwave.co.in");
    const again = await api.call(`/api/v2/support/tickets/${id}/status`, { user: "admin", method: "PATCH", json: { status: "resolved" } });
    assert.equal(again.status, 200);
    let jobs = await mailJobs(db);
    assert.equal(jobs.filter((job) => job.type === "support_resolved").length, 1);
    assert.equal(jobs.find((job) => job.type === "support_resolved").to_email, "ravi@aurora.edu");

    const reopened = await api.call(`/api/v2/support/tickets/${id}/messages`, {
      user: "boa1",
      method: "POST",
      form: { body: [{ type: "p", c: [{ t: "Still not working" }] }] },
    });
    assert.equal(reopened.status, 201);
    assert.equal(reopened.body.ticket.status, "open");
    assert.equal(reopened.body.ticket.resolved_at, null);
    assert.equal(reopened.body.ticket.messages[1].author_name, "Ravi Kumar");
    jobs = await mailJobs(db);
    const replyNotice = jobs.find((job) => job.type === "support_staff_notice" && job.payload.event === "reply");
    assert.ok(replyNotice);
    assert.equal(replyNotice.to_email, "help@nxtwave.co.in");

    const bad = await api.call(`/api/v2/support/tickets/${id}/status`, { user: "admin", method: "PATCH", json: { status: "closed" } });
    assert.equal(bad.status, 422);
  } finally {
    await api.close();
  }
});

test("pictures are refused, not lost, when photo storage is not set up", async () => {
  const db = await seededDatabase();
  const api = await serve(db);
  try {
    const picture = { blob: new Blob([Buffer.from("not really a picture")], { type: "image/jpeg" }), name: "screen.jpg" };
    const refused = await api.call("/api/v2/support/tickets", { user: "boa1", method: "POST", form: { ...newTicketForm(), attachments: [picture] } });
    assert.equal(refused.status, 503);
    assert.equal((await db.collection("support_tickets").find({}).toArray()).length, 0);
  } finally {
    await api.close();
  }
});

// ---- the public support form -------------------------------------------------

test("the public form lists active institutes, raises a ticket and follows it through its private link", async () => {
  const db = await seededDatabase();
  const api = await serve(db);
  try {
    await api.call("/api/v2/support/settings", { user: "admin", method: "PUT", json: { emails: ["help@nxtwave.co.in"] } });
    const institutes = await api.call("/api/v2/public-support/institutes");
    assert.equal(institutes.status, 200);
    assert.deepEqual(institutes.body.institutes.map((item) => item.name), ["Aurora University", "GMRIT"]);

    const missing = await api.call("/api/v2/public-support/tickets", { method: "POST", form: newTicketForm({ institute_id: "c3" }) });
    assert.equal(missing.status, 422);
    assert.ok(missing.body.errors.institute_id);

    const created = await api.call("/api/v2/public-support/tickets", { method: "POST", form: newTicketForm({ institute_id: "c2" }) });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.ticket.source, "public");
    assert.equal(created.body.ticket.college_name, "GMRIT");
    const token = created.body.token;
    assert.match(token, /^[A-Za-z0-9_-]{24,64}$/);

    const staffJob = (await mailJobs(db)).find((job) => job.type === "support_staff_notice");
    assert.equal(staffJob.payload.source, "public");

    const id = created.body.ticket._id;
    await api.call(`/api/v2/support/tickets/${id}/messages`, { user: "admin", method: "POST", form: { kind: "note", body: BODY } });
    await api.call(`/api/v2/support/tickets/${id}/messages`, { user: "admin", method: "POST", form: { kind: "reply", body: BODY } });
    const replyJob = (await mailJobs(db)).find((job) => job.type === "support_reply");
    assert.match(replyJob.payload.url, new RegExp(`/support-form/ticket/${token}$`));

    const status = await api.call(`/api/v2/public-support/tickets/${token}`);
    assert.equal(status.status, 200);
    assert.equal(status.body.ticket.status, "resolved");
    assert.deepEqual(status.body.ticket.messages.map((message) => message.kind), ["original", "reply"]);
    assert.equal(status.body.ticket.created_by, undefined);

    const reply = await api.call(`/api/v2/public-support/tickets/${token}/messages`, { method: "POST", form: { body: BODY } });
    assert.equal(reply.status, 201);
    assert.equal(reply.body.ticket.messages.at(-1).author, "requester");

    assert.equal((await api.call("/api/v2/public-support/tickets/short")).status, 404);
    assert.equal((await api.call(`/api/v2/public-support/tickets/${"x".repeat(32)}`)).status, 404);

    const boa = await api.call("/api/v2/support/tickets", { user: "boa2" });
    assert.deepEqual(boa.body.tickets.map((ticket) => ticket.source), ["public"], "the institute's BOAs see public tickets for it too");
  } finally {
    await api.close();
  }
});
