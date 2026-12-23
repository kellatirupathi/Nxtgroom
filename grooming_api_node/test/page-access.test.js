import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { DynamoDocumentDatabase } from "../src/docdb/database.js";
import { MemoryDynamoDriver } from "../src/docdb/driver.js";
import { allTableDefinitions } from "../src/docdb/schema.js";
import { adminRouter } from "../src/routes/adminRoutes.js";
import { instructorRouter } from "../src/routes/instructorRoutes.js";
import {
  actionForRequest,
  allowedPages,
  deniedActionsOf,
  hiddenPagesOf,
  pageForRequest,
  readActionChanges,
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
    ["GET", "/api/v2/analytics/checkins?from=2026-12-01", "ADMIN", "analytics"],
    ["GET", "/api/v2/analytics/forms", "BOA", "analytics"],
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
    ["GET", "/api/v2/settings/config/roles", "ADMIN", null],
    ["POST", "/api/v2/settings/config/roles", "ADMIN", "settings"],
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
  assert.deepEqual(
    hiddenPagesOf(boa),
    ["dashboard", "analytics", "escalations", "institutes", "instructors", "users", "form-responses", "help-desk", "settings", "api-keys", "webhooks"],
    "junk is ignored; the admin pages and developer pages start off for a BOA",
  );
  assert.deepEqual(allowedPages(boa), ["attendance", "daily-records"]);
  assert.deepEqual(allowedPages({ role: "SUPER_ADMIN", hidden_pages: ["settings"] }).includes("settings"), true);

  assert.deepEqual(readPageChanges(boa, { "help-desk": true, attendance: false }), { hidden: ["attendance"], granted: [] });
  assert.deepEqual(readPageChanges(boa, { "api-keys": true }), { hidden: ["help-desk"], granted: ["api-keys"] });
  assert.deepEqual(allowedPages({ ...boa, granted_pages: ["webhooks"] }), ["attendance", "daily-records", "webhooks"]);
  assert.deepEqual(allowedPages({ ...boa, granted_pages: ["instructors"] }), ["attendance", "daily-records", "instructors"], "an admin page given to a BOA");
  assert.deepEqual(readPageChanges(boa, { "form-responses": true }), { hidden: ["help-desk"], granted: ["form-responses"] });
  assert.match(readPageChanges({ role: "BOA", granted_pages: ["api-keys"] }, { attendance: false, "daily-records": false, "help-desk": false }).error, /at least one page/, "a developer page alone is not enough");
  assert.match(readPageChanges(boa, { attendance: false, "daily-records": false }).error, /at least one page/);
  assert.match(readPageChanges(boa, { support: false }).error, /Unknown pages/, "Support is the admins' side of Help Desk");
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
    req.currentUser = { email: account.email, role: account.role, collegeId: account.role === "BOA" ? "c1" : null, hiddenPages: account.hidden_pages || [], grantedPages: account.granted_pages || [], deniedActions: account.denied_actions || [], referenceId: account.reference_id };
    return next();
  }, requirePageAccess, adminRouter);
  app.use("/api/v2/instructors", instructorRouter);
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
    assert.deepEqual(res.body.pages.map((page) => [page.key, page.allowed]), [
      ["dashboard", false], ["analytics", false], ["escalations", false], ["attendance", true], ["daily-records", true],
      ["institutes", false], ["instructors", false], ["users", false], ["form-responses", false],
      ["help-desk", true], ["settings", false], ["api-keys", false], ["webhooks", false],
    ]);
    // The admin pages are listed for a BOA too, off until given, with every action.
    assert.deepEqual(res.body.pages.find((page) => page.key === "instructors"), {
      key: "instructors",
      label: "Instructors",
      section: "Manage",
      allowed: false,
      opt_in: true,
      actions: [
        { key: "add", description: "Add instructors", allowed: true },
        { key: "edit", description: "Edit instructors, gender and face photos", allowed: true },
        { key: "delete", description: "Delete instructors and face photos", allowed: true },
        { key: "export", description: "Download instructors", allowed: true },
        { key: "more", description: "Import instructors from a sheet or file", allowed: true },
      ],
    });
    assert.equal(res.body.pages.some((page) => page.key === "support"), false, "Support is the admins' side of Help Desk");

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
    assert.deepEqual(res.body.pages.find((page) => page.key === "attendance"), {
      key: "attendance",
      label: "Attendance",
      section: "Attendance",
      allowed: false,
      actions: [{ key: "add", description: "Check instructors in and out", allowed: true }],
    });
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

test("each call's page action is recognised; reads and re-analysis are not actions", () => {
  const cases = [
    ["POST", "/api/v2/colleges", "ADMIN", "institutes:add"],
    ["PUT", "/api/v2/colleges/c1", "ADMIN", "institutes:edit"],
    ["PUT", "/api/v2/colleges/c1/form-reminder", "ADMIN", "institutes:edit"],
    ["DELETE", "/api/v2/colleges/c1", "ADMIN", "institutes:delete"],
    ["POST", "/api/v2/settings/institute-sync", "ADMIN", "institutes:edit"],
    ["POST", "/api/v2/instructors", "ADMIN", "instructors:add"],
    ["PUT", "/api/v2/instructors/i1", "ADMIN", "instructors:edit"],
    ["PATCH", "/api/v2/instructors/i1/gender", "ADMIN", "instructors:edit"],
    ["POST", "/api/v2/instructors/i1/face", "ADMIN", "instructors:edit"],
    ["DELETE", "/api/v2/instructors/i1/face", "ADMIN", "instructors:delete"],
    ["DELETE", "/api/v2/instructors/i1", "ADMIN", "instructors:delete"],
    ["POST", "/api/v2/instructors/import/preview", "ADMIN", "instructors:more"],
    ["POST", "/api/v2/settings/instructor-sync", "ADMIN", "instructors:more"],
    ["POST", "/api/v2/boas", "ADMIN", "users:add"],
    ["PUT", "/api/v2/admins/a1", "ADMIN", "users:edit"],
    ["POST", "/api/v2/boas/b1/password", "ADMIN", "users:edit"],
    ["DELETE", "/api/v2/boas/b1", "ADMIN", "users:delete"],
    ["POST", "/api/v2/form-responses/import", "ADMIN", "form-responses:more"],
    ["POST", "/api/v2/support/tickets/t1/messages", "ADMIN", "support:add"],
    ["PATCH", "/api/v2/support/tickets/t1/status", "ADMIN", "support:edit"],
    ["POST", "/api/v2/support/tickets", "BOA", "help-desk:add"],
    ["PUT", "/api/v2/support/settings", "ADMIN", "settings:edit"],
    ["PUT", "/api/v2/settings/holidays", "ADMIN", "settings:edit"],
    ["POST", "/api/v2/attendance/check-in", "BOA", "attendance:add"],
    ["POST", "/api/v2/attendance/a1/checkout-photo", "BOA", "attendance:add"],
    ["POST", "/api/v2/attendance/bulk-delete", "ADMIN", "daily-records:delete"],
    ["DELETE", "/api/v2/attendance/a1", "ADMIN", "daily-records:delete"],
    ["DELETE", "/api/v2/attendance/a1/check-out", "ADMIN", "daily-records:delete"],
    ["POST", "/api/v2/developer/keys", "BOA", "api-keys:add"],
    ["DELETE", "/api/v2/developer/keys/k1", "BOA", "api-keys:delete"],
    ["POST", "/api/v2/developer/webhooks/w1/test", "ADMIN", "webhooks:more"],
    ["PATCH", "/api/v2/developer/webhooks/w1", "ADMIN", "webhooks:edit"],
    ["GET", "/api/v2/colleges", "ADMIN", null],
    ["GET", "/api/v2/boas", "ADMIN", null],
    ["POST", "/api/v2/attendance/a1/reanalyse", "ADMIN", null],
    ["POST", "/api/v2/auth/logout", "BOA", null],
  ];
  for (const [method, url, role, expected] of cases) {
    const found = actionForRequest(method, url, role);
    assert.equal(found ? `${found.page}:${found.action}` : null, expected, `${method} ${url}`);
  }
});

test("actions are on until switched off, only the role's own count, and a BOA's record deletion is its delete setting", () => {
  const admin = { role: "ADMIN", denied_actions: ["institutes:delete", "help-desk:add", "made:up"] };
  assert.deepEqual(deniedActionsOf(admin), ["institutes:delete"]);
  assert.deepEqual(deniedActionsOf({ role: "SUPER_ADMIN", denied_actions: ["institutes:delete"] }), []);

  let read = readActionChanges(admin, { "institutes:delete": true, "instructors:more": false });
  assert.deepEqual(read, { denied: ["instructors:more"], canDeleteRecords: undefined });
  assert.match(readActionChanges(admin, { "institutes:fly": false }).error, /Unknown actions/);
  assert.match(readActionChanges(admin, { "institutes:add": "no" }).error, /true or false/);

  read = readActionChanges({ role: "BOA" }, { "daily-records:delete": false, "daily-records:export": false });
  assert.deepEqual(read, { denied: ["daily-records:export"], canDeleteRecords: false });
});

test("the super admin switches actions per account, and switched-off actions are refused", async () => {
  const db = memoryDatabase();
  for (const account of Object.values(ACCOUNTS)) await db.collection("users").insertOne({ ...account, created_at: new Date() });
  const { call, close } = await serve(db);
  try {
    let res = await call("/api/v2/users/u-admin/permissions", { user: "root" });
    const institutes = res.body.pages.find((page) => page.key === "institutes");
    assert.equal(institutes.section, "Manage");
    assert.deepEqual(institutes.actions.map((action) => [action.key, action.allowed]), [["add", true], ["edit", true], ["delete", true], ["export", true]]);

    // Only the super admin changes actions.
    res = await call("/api/v2/users/u-boa/permissions", { user: "admin", method: "PUT", json: { actions: { "daily-records:export": false } } });
    assert.equal(res.status, 403);

    res = await call("/api/v2/users/u-admin/permissions", { user: "root", method: "PUT", json: { actions: { "institutes:delete": false, "settings:edit": false } } });
    assert.equal(res.status, 200);
    assert.equal(res.body.pages.find((page) => page.key === "institutes").actions.find((action) => action.key === "delete").allowed, false);
    assert.deepEqual((await db.collection("users").findOne({ _id: "u-admin" })).denied_actions, ["institutes:delete", "settings:edit"]);

    // The page still opens; only the switched-off action is refused.
    res = await call("/api/v2/colleges/c1", { user: "admin", method: "DELETE" });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "action_off");
    assert.match(res.body.detail, /delete institutes/);
    res = await call("/api/v2/settings/holidays", { user: "admin" });
    assert.notEqual(res.status, 403, "reading settings stays open");
    res = await call("/api/v2/settings/holidays", { user: "admin", method: "POST", json: {} });
    assert.equal(res.status, 403);
    res = await call("/api/v2/colleges/c1", { user: "root", method: "DELETE" });
    assert.notEqual(res.body.code, "action_off", "the super admin can do everything");

    // A BOA's Delete under Daily Records is their delete setting.
    res = await call("/api/v2/users/u-boa/permissions", { user: "root", method: "PUT", json: { actions: { "daily-records:delete": true } } });
    assert.equal(res.status, 200);
    assert.equal(res.body.can_delete_records, true);
    assert.equal(res.body.pages.find((page) => page.key === "daily-records").actions.find((action) => action.key === "delete").allowed, true);
    assert.equal((await db.collection("users").findOne({ _id: "u-boa" })).can_delete_records, true);

    // Turning every action back on removes the setting.
    res = await call("/api/v2/users/u-admin/permissions", { user: "root", method: "PUT", json: { actions: { "institutes:delete": true, "settings:edit": true } } });
    assert.equal(res.status, 200);
    assert.equal((await db.collection("users").findOne({ _id: "u-admin" })).denied_actions, undefined);
  } finally {
    await close();
  }
});

test("a BOA given admin pages reaches only their own institute", async () => {
  const db = memoryDatabase();
  for (const account of Object.values(ACCOUNTS)) await db.collection("users").insertOne({ ...account, created_at: new Date() });
  await db.collection("users").insertOne({ _id: "u-boa2", email: "boa@other.edu", role: "BOA", reference_id: "b2", created_at: new Date() });
  await db.collection("users").insertOne({ _id: "u-boa3", email: "boa2@aurora.edu", role: "BOA", reference_id: "b3", created_at: new Date() });
  await db.collection("colleges").insertOne({ _id: "c1", name: "Aurora", location: "Hyderabad", deleted_at: null });
  await db.collection("colleges").insertOne({ _id: "c2", name: "Other", location: "Pune", deleted_at: null });
  await db.collection("boas").insertOne({ _id: "b1", name: "Aurora BOA", employee_id: "E1", college_id: "c1", deleted_at: null });
  await db.collection("boas").insertOne({ _id: "b2", name: "Other BOA", employee_id: "E2", college_id: "c2", deleted_at: null });
  await db.collection("boas").insertOne({ _id: "b3", name: "Aurora BOA two", employee_id: "E3", college_id: "c1", deleted_at: null });
  await db.collection("instructors").insertOne({ _id: "i2", name: "Other teacher", college_id: "c2", deleted_at: null });
  const { call, close } = await serve(db);
  try {
    // Not given yet: refused.
    let res = await call("/api/v2/boas", { user: "boa" });
    assert.equal(res.status, 403);

    res = await call("/api/v2/users/u-boa/permissions", { user: "root", method: "PUT", json: { pages: { users: true, institutes: true, instructors: true } } });
    assert.equal(res.status, 200);
    assert.deepEqual((await db.collection("users").findOne({ _id: "u-boa" })).granted_pages, ["institutes", "instructors", "users"]);

    // Users: only their institute's BOAs, never another institute's, never deleting themselves.
    res = await call("/api/v2/boas", { user: "boa" });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((row) => String(row._id)).sort(), ["b1", "b3"]);
    res = await call("/api/v2/boas", { user: "boa", method: "POST", json: { name: "New", employee_id: "E9", email: "new@x.edu", college_id: "c2" } });
    assert.equal(res.status, 403);
    res = await call("/api/v2/boas/b2", { user: "boa", method: "DELETE" });
    assert.equal(res.status, 403);
    res = await call("/api/v2/boas/b1", { user: "boa", method: "DELETE" });
    assert.equal(res.status, 403, "not their own account");
    res = await call("/api/v2/boas/b2/password", { user: "boa", method: "POST", json: { new_password: "a-long-new-password" } });
    assert.equal(res.status, 403);

    // Institutes: only their own, and never adding or deleting one.
    res = await call("/api/v2/colleges/c2", { user: "boa", method: "PUT", json: { name: "Taken", location: "Pune" } });
    assert.equal(res.status, 403);
    res = await call("/api/v2/colleges", { user: "boa", method: "POST", json: { name: "New", location: "Goa" } });
    assert.equal(res.status, 403);
    res = await call("/api/v2/colleges/c1", { user: "boa", method: "DELETE" });
    assert.equal(res.status, 403);

    // Instructors: another institute's are out of reach.
    res = await call("/api/v2/instructors/i2", { user: "boa", method: "DELETE" });
    assert.equal(res.status, 403);
    assert.match(res.body.detail, /your own institute/);

    // Settings were not given, and the super admin's own pages stay theirs.
    res = await call("/api/v2/settings/holidays", { user: "boa" });
    assert.equal(res.status, 403);
    res = await call("/api/v2/users/u-boa/permissions", { user: "boa" });
    assert.equal(res.status, 403);
  } finally {
    await close();
  }
});
