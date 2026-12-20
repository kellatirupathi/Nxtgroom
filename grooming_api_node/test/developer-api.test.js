import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import express from "express";
import { connectToDatabase } from "../src/config/db.js";
import { createAccessToken, getCurrentUser } from "../src/middleware/auth.js";
import { developerRouter } from "../src/routes/developerRoutes.js";
import { publicApiRouter } from "../src/routes/publicApiRoutes.js";
import { readScopes, readWebhook } from "../src/services/developerAccess.js";
import { requirePageAccess } from "../src/services/pageAccess.js";
import { clearWebhookCache, runWebhookCycle, signPayload } from "../src/services/webhooks.js";

// A fresh in-memory database (DYNAMODB_ENDPOINT=memory), also used by the
// app's transactions.
function memoryDatabase() {
  process.env.DYNAMODB_ENDPOINT = "memory";
  return connectToDatabase();
}

const ACCOUNTS = {
  root: { _id: "u-root", email: "root@nxtwave.co.in", role: "SUPER_ADMIN" },
  admin: { _id: "u-admin", email: "admin@nxtwave.co.in", role: "ADMIN", granted_pages: ["api-keys", "webhooks"] },
  boa: { _id: "u-boa", email: "boa@aurora.edu", role: "BOA", reference_id: "b1" },
};

async function seed() {
  const db = await memoryDatabase();
  const now = new Date();
  for (const account of Object.values(ACCOUNTS)) await db.collection("users").insertOne({ ...account, session_version: 0, created_at: now });
  await db.collection("boas").insertOne({ _id: "b1", college_id: "c1", employee_id: "E1", name: "Bala", email: ACCOUNTS.boa.email, deleted_at: null });
  await db.collection("colleges").insertOne({ _id: "c1", name: "Aurora University", location: "Hyderabad", deleted_at: null, created_at: now, updated_at: now });
  await db.collection("colleges").insertOne({ _id: "c2", name: "GMRIT", location: "Rajam", deleted_at: null, created_at: now, updated_at: now });
  await db.collection("instructors").insertOne({ _id: "i1", name: "Asha", email: "asha@x.in", gender: "FEMALE", role: "Trainer", college_id: "c1", instructor_user_id: "asha1", deleted_at: null, created_at: now, updated_at: now });
  await db.collection("instructors").insertOne({ _id: "i2", name: "Ravi", email: "ravi@x.in", gender: "MALE", role: "Trainer", college_id: "c2", instructor_user_id: "ravi1", deleted_at: null, created_at: now, updated_at: now });
  for (const [id, college] of [["a1", "c1"], ["a2", "c2"]]) {
    await db.collection("attendance").insertOne({
      _id: id, instructor_id: college === "c1" ? "i1" : "i2", instructor_name: "x", college_id: college,
      attendance_day: "2026-12-20", date: now, check_in_time: now, check_out_time: null,
      check_in_photo_key: null, check_out_photo_key: null, status: "compliant", compliance_status: "COMPLIANT",
      remarks: "Neat", created_at: now, updated_at: now,
    });
  }
  return db;
}

async function serve(db) {
  const app = express();
  app.use(express.json());
  app.locals.db = db;
  app.use("/api/v2/developer", getCurrentUser, requirePageAccess, developerRouter);
  app.use("/api/public/v1", publicApiRouter);
  app.use((error, _req, res, _next) => res.status(500).json({ detail: error.message }));
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { user, key, method = "GET", json } = {}) => {
    const headers = {};
    if (user) headers.Authorization = `Bearer ${createAccessToken({ sub: ACCOUNTS[user].email, role: ACCOUNTS[user].role, sessionVersion: 0 })}`;
    if (key) headers.Authorization = `Bearer ${key}`;
    if (json) headers["Content-Type"] = "application/json";
    const response = await fetch(`${base}${path}`, { method, headers, body: json ? JSON.stringify(json) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function waitFor(check, timeoutMs = 2000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return null;
}

test("keys can only be given what the owner's role allows, and webhooks need real addresses", () => {
  assert.deepEqual(readScopes({ institutes: ["read"], attendance: ["delete", "read"] }, "BOA").scopes, { institutes: ["read"], attendance: ["read", "delete"] });
  assert.match(readScopes({ institutes: ["write"] }, "BOA").error, /cannot give write/);
  assert.match(readScopes({ form_responses: ["read"] }, "BOA").error, /cannot reach/);
  assert.match(readScopes({}, "ADMIN").error, /at least one/);
  assert.ok(readScopes({ institutes: ["read", "write", "delete"] }, "SUPER_ADMIN").scopes);

  assert.match(readWebhook({ name: "x", url: "http://hooks.example.com", events: ["attendance.checked_in"] }, "ADMIN").error, /https/);
  assert.match(readWebhook({ name: "x", url: "https://hooks.example.com", events: ["form_response.submitted"] }, "BOA").error, /cannot receive/);
  assert.deepEqual(
    readWebhook({ name: "x", url: "https://hooks.example.com/in", events: ["attendance.deleted", "instructor.created"] }, "BOA").value.events,
    ["instructor.created", "attendance.deleted"],
  );
});

test("API keys: granted by the super admin, limited to the owner's data, and revocable", async () => {
  const db = await seed();
  clearWebhookCache();
  const { call, close } = await serve(db);
  try {
    // Off until the super admin grants it.
    let res = await call("/api/v2/developer/keys", { user: "boa", method: "POST", json: { name: "ERP", scopes: { attendance: ["read"] } } });
    assert.equal(res.status, 403);
    await db.collection("users").updateOne({ _id: "u-boa" }, { $set: { granted_pages: ["api-keys", "webhooks"] } });

    res = await call("/api/v2/developer/catalog", { user: "boa" });
    assert.deepEqual(res.body.scopes.map((scope) => scope.key), ["institutes", "instructors", "attendance", "support_tickets"]);

    res = await call("/api/v2/developer/keys", { user: "boa", method: "POST", json: { name: "ERP", scopes: { institutes: ["write"] } } });
    assert.equal(res.status, 422);
    res = await call("/api/v2/developer/keys", { user: "boa", method: "POST", json: { name: "ERP", scopes: { institutes: ["read"], instructors: ["read"], attendance: ["read"] }, expires_in_days: 90 } });
    assert.equal(res.status, 201);
    const boaKey = res.body.secret;
    assert.match(boaKey, /^ftk_/);
    assert.ok(!JSON.stringify(await db.collection("api_keys").findOne({})).includes(boaKey), "only a hash is stored");

    // A BOA key sees only its institute.
    res = await call("/api/public/v1/me", { key: boaKey });
    assert.equal(res.body.owner.institute_id, "c1");
    res = await call("/api/public/v1/institutes", { key: boaKey });
    assert.deepEqual(res.body.data.map((row) => row.id), ["c1"]);
    res = await call("/api/public/v1/instructors", { key: boaKey });
    assert.deepEqual(res.body.data.map((row) => row.id), ["i1"]);
    res = await call("/api/public/v1/instructors?institute_id=c2", { key: boaKey });
    assert.equal(res.status, 403);
    res = await call("/api/public/v1/instructors/i2", { key: boaKey });
    assert.equal(res.status, 404);
    res = await call("/api/public/v1/attendance?from=2026-12-01&to=2026-12-31", { key: boaKey });
    assert.deepEqual(res.body.data.map((row) => [row.id, row.institute_id, row.check_in.compliance_status]), [["a1", "c1", "COMPLIANT"]]);
    assert.equal(res.body.pagination.has_more, false);
    res = await call("/api/public/v1/attendance/a1", { key: boaKey, method: "DELETE" });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "insufficient_scope");
    res = await call("/api/public/v1/attendance?from=20261201", { key: boaKey });
    assert.equal(res.status, 422);

    // Wrong, revoked and withdrawn keys.
    res = await call("/api/public/v1/me", { key: `ftk_${"x".repeat(43)}` });
    assert.equal(res.status, 401);
    res = await call("/api/public/v1/me", {});
    assert.equal(res.status, 401);

    // An admin key writes instructors; the delete permission is separate.
    res = await call("/api/v2/developer/keys", { user: "admin", method: "POST", json: { name: "HR sync", scopes: { instructors: ["read", "write"] } } });
    const adminKey = res.body.secret;
    res = await call("/api/public/v1/instructors", {
      key: adminKey,
      method: "POST",
      json: { name: "Meera Iyer", email: "MEERA@x.in", gender: "female", role: "Trainer", institute_id: "c2", employee_id: "EMP9" },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const meera = res.body.data;
    assert.equal(meera.email, "meera@x.in");
    assert.equal(meera.institute_id, "c2");
    res = await call(`/api/public/v1/instructors/${meera.id}`, { key: adminKey, method: "PATCH", json: { phone: "+91 98765 43210" } });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.phone, "+91 98765 43210");
    assert.equal(res.body.data.name, "Meera Iyer", "fields not sent are kept");
    res = await call("/api/public/v1/instructors", { key: adminKey, method: "POST", json: { name: "X" } });
    assert.equal(res.status, 422);
    assert.ok(res.body.error.fields.email);
    res = await call(`/api/public/v1/instructors/${meera.id}`, { key: adminKey, method: "DELETE" });
    assert.equal(res.status, 403);

    // If the super admin takes the Instructors page away, the key cannot write instructors.
    await db.collection("users").updateOne({ _id: "u-admin" }, { $set: { hidden_pages: ["instructors"] } });
    res = await call(`/api/public/v1/instructors/${meera.id}`, { key: adminKey, method: "PATCH", json: { phone: "1234567890" } });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "owner_not_allowed");
    res = await call("/api/public/v1/instructors", { key: adminKey });
    assert.equal(res.status, 200, "reading instructors is shared by every page");

    // Taking API keys away stops every key of that account; revoking stops one.
    await db.collection("users").updateOne({ _id: "u-boa" }, { $set: { granted_pages: ["webhooks"] } });
    res = await call("/api/public/v1/me", { key: boaKey });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, "access_removed");
    res = await call("/api/v2/developer/keys", { user: "admin" });
    const adminKeyId = res.body.keys[0].id;
    res = await call(`/api/v2/developer/keys/${adminKeyId}`, { user: "boa", method: "DELETE" });
    assert.equal(res.status, 403, "the BOA lost the API keys page");
    res = await call(`/api/v2/developer/keys/${adminKeyId}`, { user: "root", method: "DELETE" });
    assert.equal(res.body.key.state, "revoked");
    res = await call("/api/public/v1/me", { key: adminKey });
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, "key_revoked");
  } finally {
    await close();
  }
});

test("webhooks: signed deliveries, institute limits, retries", async () => {
  const db = await seed();
  await db.collection("users").updateOne({ _id: "u-boa" }, { $set: { granted_pages: ["api-keys", "webhooks"] } });
  clearWebhookCache();
  const { call, close } = await serve(db);
  try {
    let res = await call("/api/v2/developer/webhooks", {
      user: "admin",
      method: "POST",
      json: { name: "All instructors", url: "https://hooks.example.com/ft", events: ["instructor.created", "attendance.deleted"] },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const adminHook = res.body.webhook;
    const adminSecret = res.body.secret;
    assert.match(adminSecret, /^whsec_/);
    res = await call("/api/v2/developer/webhooks", {
      user: "boa",
      method: "POST",
      json: { name: "Campus", url: "https://campus.example.com/hook", events: ["instructor.created"] },
    });
    const boaHook = res.body.webhook;

    res = await call("/api/v2/developer/keys", { user: "admin", method: "POST", json: { name: "k", scopes: { instructors: ["read", "write"], attendance: ["read", "delete"] } } });
    const key = res.body.secret;
    await call("/api/public/v1/instructors", { key, method: "POST", json: { name: "Kiran Rao", email: "kiran@x.in", gender: "male", role: "Trainer", institute_id: "c2" } });

    const adminJob = await waitFor(() => db.collection("webhook_jobs").findOne({ webhook_id: adminHook.id, type: "instructor.created" }));
    assert.ok(adminJob, "the admin's webhook gets the event");
    assert.equal(adminJob.payload.data.name, "Kiran Rao");
    assert.equal(await db.collection("webhook_jobs").findOne({ webhook_id: boaHook.id }), null, "a BOA's webhook never gets another institute's events");

    // A delivery is signed over "<timestamp>.<body>" with the webhook secret.
    let sent;
    assert.equal(await runWebhookCycle(db, {
      post: async (url, body, headers) => {
        sent = { url, body, headers };
        return { status: 204, snippet: "", durationMs: 5 };
      },
    }), 1);
    assert.equal((await db.collection("webhook_jobs").findOne({ _id: adminJob._id })).status, "delivered");
    assert.equal(sent.url, "https://hooks.example.com/ft");
    assert.equal(sent.headers["X-FacultyTrack-Event"], "instructor.created");
    const [, timestamp, signature] = sent.headers["X-FacultyTrack-Signature"].match(/^t=(\d+),v1=([a-f0-9]{64})$/);
    assert.equal(signature, signPayload(adminSecret, timestamp, sent.body));
    assert.ok(crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(signPayload(adminSecret, timestamp, sent.body))));

    // A failed delivery is retried later; the eighth failure is the last.
    await call("/api/public/v1/attendance/a1", { key, method: "DELETE" });
    const deleted = await waitFor(() => db.collection("webhook_jobs").findOne({ type: "attendance.deleted" }));
    assert.equal(deleted.payload.data.id, "a1");
    const failing = async () => ({ status: 500, snippet: "oops", durationMs: 3 });
    assert.equal(await runWebhookCycle(db, { post: failing }), 1);
    const retry = await db.collection("webhook_jobs").findOne({ _id: deleted._id });
    assert.equal(retry.status, "queued");
    assert.equal(retry.attempts, 1);
    assert.ok(new Date(retry.available_at) > new Date(), "waits before trying again");
    assert.equal(retry.last_error, "The receiver answered 500");
    assert.equal(await runWebhookCycle(db, { post: failing }), 0, "not before its time");
    await db.collection("webhook_jobs").updateOne({ _id: deleted._id }, { $set: { attempts: 7, available_at: new Date(0) } });
    await runWebhookCycle(db, { post: failing });
    assert.equal((await db.collection("webhook_jobs").findOne({ _id: deleted._id })).status, "failed", "the eighth failure is the last");

    res = await call(`/api/v2/developer/webhooks/${adminHook.id}/deliveries`, { user: "admin" });
    assert.deepEqual(res.body.deliveries.map((row) => row.status).sort(), ["delivered", "failed"]);

    // The BOA cannot see or change the admin's webhook; the super admin can switch it off.
    res = await call(`/api/v2/developer/webhooks/${adminHook.id}`, { user: "boa", method: "PATCH", json: { active: false } });
    assert.equal(res.status, 404);
    res = await call(`/api/v2/developer/webhooks/${adminHook.id}`, { user: "root", method: "PATCH", json: { active: false } });
    assert.equal(res.body.webhook.active, false);
    await db.collection("webhook_jobs").updateOne({ _id: adminJob._id }, { $set: { status: "queued", attempts: 0, available_at: new Date(0) } });
    await runWebhookCycle(db, { post: failing });
    assert.equal((await db.collection("webhook_jobs").findOne({ _id: adminJob._id })).status, "skipped", "nothing is sent to a switched-off webhook");
  } finally {
    await close();
  }
});

test("webhooks are never sent to private or internal addresses", async () => {
  const { postJson } = await import("../src/services/webhooks.js");
  for (const url of ["https://127.0.0.1/hook", "https://10.0.0.5/hook", "https://localhost/hook", "https://[::1]/hook", "https://metadata.internal/x", "https://hooks.example.com:8443/x"]) {
    const result = await postJson(url, "{}", {});
    assert.ok(result.error, `${url} must be refused`);
  }
});
