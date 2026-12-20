import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { DynamoDocumentDatabase } from "../src/docdb/database.js";
import { MemoryDynamoDriver } from "../src/docdb/driver.js";
import { allTableDefinitions } from "../src/docdb/schema.js";
import { adminRouter } from "../src/routes/adminRoutes.js";
import {
  allowedPages,
  hiddenPagesOf,
  pageForRequest,
  readPageChanges,
  requirePageAccess,
} from "../src/services/pageAccess.js";

const PREFIX = "pages-";

test("each page's own calls are recognised, and shared lookups stay open", () => {
  const cases = [
    ["GET", "/api/v2/support/tickets?status=open", "BOA", "help-desk"],
    ["POST", "/api/v2/support/tickets/t1/messages", "ADMIN", "support"],
    ["PUT", "/api/v2/support/settings", "ADMIN", "settings"],
    ["GET", "/api/v2/dashboard", "ADMIN", "dashboard"],
    ["GET", "/api/v2/dashboard/escalations?from=2026-12-01", "ADMIN", "escalations"],
    ["GET", "/api/v2/dashboard/institutes", "ADMIN", "institutes"],
    ["PUT", "/api/v2/colleges/c1", "ADMIN", "institutes"],
    ["GET", "/api/v2/boas", "ADMIN", "users"],
    ["PUT", "/api/v2/users/u1/permissions", "ADMIN", "users"],
    ["GET", "/api/v2/form-responses", "ADMIN", "form-responses"],
    ["POST", "/api/v2/instructors/import/preview", "ADMIN", "instructors"],
    ["DELETE", "/api/v2/instructors/i1", "ADMIN", "instructors"],
    ["GET", "/api/v2/settings/holidays", "ADMIN", "settings"],
    ["POST", "/api/v2/attendance/check-in", "BOA", "attendance"],
    ["POST", "/api/v2/attendance/auto/group", "BOA", "attendance"],
    ["POST", "/api/v2/attendance/bulk-delete", "BOA", "daily-records"],
    // Shared by several pages, so never refused for one page being off.
    ["GET", "/api/v2/colleges", "ADMIN", null],
    ["GET", "/api/v2/instructors?include_feedback=false", "BOA", null],
    ["PATCH", "/api/v2/instructors/i1/gender", "BOA", null],
    ["GET", "/api/v2/settings/config/categories", "ADMIN", null],
    ["GET", "/api/v2/attendance/today?date=2026-12-20", "BOA", null],
    ["GET", "/api/v2/attendance/a1/photo/check_in", "BOA", null],
    ["GET", "/api/v2/auth/me", "BOA", null],
  ];
  for (const [method, url, role, page] of cases) {
    assert.equal(pageForRequest(method, url, role), page, `${method} ${url}`);
  }
});

test("pages are on until switched off, and at least one must stay on", () => {
  const boa = { role: "BOA", hidden_pages: ["help-desk", "dashboard", 7] };
  assert.deepEqual(hiddenPagesOf(boa), ["help-desk", "api-keys", "webhooks"], "pages of another role and junk are ignored; developer pages start off");
  assert.deepEqual(allowedPages(boa), ["attendance", "daily-records"]);
  assert.deepEqual(allowedPages({ role: "SUPER_ADMIN", hidden_pages: ["settings"] }).includes("settings"), true);

  assert.deepEqual(readPageChanges(boa, { "help-desk": true, attendance: false }), { hidden: ["attendance"], granted: [] });
  assert.deepEqual(readPageChanges(boa, { "api-keys": true }), { hidden: ["help-desk"], granted: ["api-keys"] });
  assert.deepEqual(allowedPages({ ...boa, granted_pages: ["webhooks"] }), ["attendance", "daily-records", "webhooks"]);
  assert.match(readPageChanges({ role: "BOA", granted_pages: ["api-keys"] }, { attendance: false, "daily-records": false, "help-desk": false }).error, /at least one page/, "a developer page alone is not enough");
  assert.match(readPageChanges(boa, { attendance: false, "daily-records": false }).error, /at least one page/);
  assert.match(readPageChanges(boa, { settings: false }).error, /Unknown pages/);
  assert.match(readPageChanges(boa, { attendance: "no" }).error, /true or false/);
  assert.match(readPageChanges(boa, ["attendance"]).error, /must be an object/);
});

function memoryDatabase() {
  const driver = new MemoryDynamoDriver(allTableDefinitions(PREFIX).map((table) => table.definition));
  return new DynamoDocumentDatabase({ driver, tablePrefix: PREFIX });
}

const ACCOUNTS = {
  root: { _id: "u-root", email: "root@nxtwave.co.in", role: "SUPER_ADMIN" },
  admin: { _id: "u-admin", email: "admin@nxtwave.co.in", role: "ADMIN" },
  boa: { _id: "u-boa", email: "boa@aurora.edu", role: "BOA", reference_id: "b1" },
};

async function serve(db) {
  const app = express();
  app.use(express.json());
  app.locals.db = db;
  // Signs the caller in from the stored account, as getCurrentUser does.
  app.use("/api/v2", async (req, res, next) => {
    const account = await db.collection("users").findOne({ email: ACCOUNTS[req.get("x-test-user")]?.email });
    if (!account) return res.status(401).json({ detail: "signed out" });
    req.currentUser = { email: account.email, role: account.role, collegeId: account.role === "BOA" ? "c1" : null, hiddenPages: account.hidden_pages || [] };
    return next();
  }, requirePageAccess, adminRouter);
  app.use("/api/v2/attendance/check-in", (req, res) => res.json({ reached: true }));
  app.use((error, _req, res, _next) => res.status(500).json({ detail: error.message }));
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { user, method = "GET", json } = {}) => {
    const headers = { "x-test-user": user };
    if (json) headers["Content-Type"] = "application/json";
    const response = await fetch(`${base}${path}`, { method, headers, body: json ? JSON.stringify(json) : undefined });
    return { status: response.status, body: await response.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("the super admin switches pages per account, and switched-off pages are refused", async () => {
  const db = memoryDatabase();
  for (const account of Object.values(ACCOUNTS)) await db.collection("users").insertOne({ ...account, created_at: new Date() });
  const { call, close } = await serve(db);
  try {
    // Every page starts on.
    let res = await call("/api/v2/users/u-boa/permissions", { user: "root" });
    assert.equal(res.status, 200);
    assert.equal(res.body.pages_editable, true);
    assert.deepEqual(res.body.pages.map((page) => [page.key, page.allowed]), [["attendance", true], ["daily-records", true], ["help-desk", true], ["api-keys", false], ["webhooks", false]]);

    // An admin can see a BOA's permissions but not change their pages, and cannot see another admin's.
    res = await call("/api/v2/users/u-boa/permissions", { user: "admin" });
    assert.equal(res.body.pages_editable, false);
    res = await call("/api/v2/users/u-boa/permissions", { user: "admin", method: "PUT", json: { pages: { "help-desk": false } } });
    assert.equal(res.status, 403);
    res = await call("/api/v2/users/u-root/permissions", { user: "admin" });
    assert.equal(res.status, 403);

    // The super admin turns the BOA's attendance page off.
    res = await call("/api/v2/users/u-boa/permissions", { user: "root", method: "PUT", json: { pages: { attendance: false } } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.pages.find((page) => page.key === "attendance"), { key: "attendance", label: "Attendance", allowed: false });
    assert.deepEqual((await db.collection("users").findOne({ _id: "u-boa" })).hidden_pages, ["attendance"]);
    res = await call("/api/v2/attendance/check-in", { user: "boa", method: "POST", json: {} });
    assert.equal(res.status, 403);
    assert.equal(res.body.page, "attendance");

    // Turning every page off is refused; the super admin's own pages cannot be changed.
    res = await call("/api/v2/users/u-boa/permissions", { user: "root", method: "PUT", json: { pages: { "daily-records": false, "help-desk": false } } });
    assert.equal(res.status, 422);
    res = await call("/api/v2/users/u-root/permissions", { user: "root", method: "PUT", json: { pages: { settings: false } } });
    assert.equal(res.status, 422);

    // An admin loses Users: the page's calls are refused, the super admin's are not.
    res = await call("/api/v2/users/u-admin/permissions", { user: "root", method: "PUT", json: { pages: { users: false, settings: false } } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.pages.filter((page) => !page.allowed).map((page) => page.key), ["users", "settings", "api-keys", "webhooks"]);
    res = await call("/api/v2/boas", { user: "admin" });
    assert.equal(res.status, 403);
    assert.match(res.body.detail, /Users/);
    res = await call("/api/v2/settings/holidays", { user: "admin" });
    assert.equal(res.status, 403);
    res = await call("/api/v2/colleges", { user: "admin" });
    assert.notEqual(res.status, 403, "the shared institute list stays open");

    // Turning a page back on removes the setting; the delete permission still works alongside.
    res = await call("/api/v2/users/u-boa/permissions", { user: "root", method: "PUT", json: { pages: { attendance: true }, can_delete_records: true } });
    assert.equal(res.status, 200);
    assert.equal(res.body.can_delete_records, true);
    const stored = await db.collection("users").findOne({ _id: "u-boa" });
    assert.equal(stored.hidden_pages, undefined);
    assert.equal(stored.can_delete_records, true);
    res = await call("/api/v2/attendance/check-in", { user: "boa", method: "POST", json: {} });
    assert.deepEqual(res.body, { reached: true });

    // A request with nothing to change is refused.
    res = await call("/api/v2/users/u-boa/permissions", { user: "root", method: "PUT", json: {} });
    assert.equal(res.status, 422);
  } finally {
    await close();
  }
});
