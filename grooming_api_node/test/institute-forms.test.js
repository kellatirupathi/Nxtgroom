import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import sharp from "sharp";
import { DynamoDocumentDatabase } from "../src/docdb/database.js";
import { MemoryDynamoDriver } from "../src/docdb/driver.js";
import { allTableDefinitions, collectionSchema } from "../src/docdb/schema.js";
import { formAdminRouter, publicFormRouter } from "../src/routes/formRoutes.js";
import { describeRequest } from "../src/services/auditLog.js";
import { localDateKey } from "../src/services/instructorReports.js";
import {
  buildImportedResponse,
  findSharedFormPhoto,
  formInstructors,
  formPhotoSharePath,
  formPhotoImage,
  mapWithLimit,
  pendingPeopleFields,
  formPath,
  formSlug,
  importPhotoLinks,
  isFormToken,
  parseImportDate,
  parseImportTimestamp,
  readFormAnswers,
  readKeptPhotoIds,
  resolveFormDate,
  serializeFormResponse,
} from "../src/services/instituteForms.js";
import { publicPhotoUrl } from "../src/services/photoStorage.js";
import { loggedPath } from "../server.js";

const PREFIX = "forms-";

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

async function serve(db, role = "ADMIN") {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.locals.db = db;
  app.use("/api/v2/forms", publicFormRouter);
  app.use("/api/v2", (req, _res, next) => {
    req.currentUser = role ? { email: "admin@example.com", role } : undefined;
    next();
  }, formAdminRouter);
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v2`;
  const call = async (path, init = {}) => {
    const response = await fetch(`${base}${path}`, init);
    return { status: response.status, body: await response.json() };
  };
  return { call, close: () => server.close() };
}

function formBody(fields) {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.append(name, value);
  return body;
}

test("both new tables are declared with one response per institute per day", () => {
  assert.deepEqual(collectionSchema("form_responses").unique[0].fields, ["college_id", "form_date"]);
  assert.ok(collectionSchema("form_responses").indexes.some((index) => index.name === "by_date" && index.pk === null));
  assert.ok(collectionSchema("institute_form_links").indexes.some((index) => index.name === "by_token"));
  const names = allTableDefinitions("p-").map((table) => table.definition.TableName);
  assert.ok(names.includes("p-db-form_responses"));
  assert.ok(names.includes("p-db-institute_form_links"));
});

test("a link carries a readable name and an unguessable token", () => {
  assert.equal(formSlug("Ajeenkya DY Patil University"), "ajeenkya-dy-patil-university");
  assert.equal(formSlug("Chalapathy (CITY)"), "chalapathy-city");
  assert.equal(formSlug("   "), "institute");
  assert.equal(formPath("IIT kharagpur", "abcdefghijklmnopqrstuvwx"), "/form/iit-kharagpur/abcdefghijklmnopqrstuvwx");
  assert.ok(isFormToken("abcdefghijklmnopqrstuvwx"));
  assert.ok(!isFormToken("short"));
  assert.ok(!isFormToken("../../etc/passwd/xxxxxxxxxx"));
});

test("today, any earlier date and no future date can be opened", () => {
  assert.deepEqual(resolveFormDate(undefined, "2026-11-23"), { date: "2026-11-23" });
  assert.deepEqual(resolveFormDate("2026-11-22", "2026-11-23"), { date: "2026-11-22" });
  assert.match(resolveFormDate("2026-11-24", "2026-11-23").error, /not come yet/);
  assert.match(resolveFormDate("2026-02-30", "2026-11-23").error, /real calendar date/);
  assert.match(resolveFormDate("2019-12-31", "2026-11-23").error, /too far/);
});

test("the questions follow the Google Form: status, submitted by, and a reason only for No", () => {
  assert.deepEqual(Object.keys(readFormAnswers({}).errors).sort(), ["status", "submitted_by"]);
  assert.deepEqual(readFormAnswers({ status: "yes", submitted_by: "  Ravi   Kumar " }).errors, {});
  assert.equal(readFormAnswers({ status: "yes", submitted_by: "Ravi" }).submittedBy, "Ravi");
  assert.equal(readFormAnswers({ status: "no", submitted_by: "Ravi" }).errors.reason, "This is a required question");
  assert.equal(readFormAnswers({ status: "no", submitted_by: "Ravi", reason: "other" }).errors.reason, "Please type the other reason");
  const other = readFormAnswers({ status: "no", submitted_by: "Ravi", reason: "other", reason_other: "Exam duty" });
  assert.deepEqual([other.reason, other.reasonOther, other.errors], ["other", "Exam duty", {}]);
  assert.equal(readFormAnswers({ status: "yes", submitted_by: "Ravi", reason: "wfh" }).reason, null, "no reason is kept for Yes");
});

test("the kept photos list is a JSON list of ids", () => {
  assert.deepEqual(readKeptPhotoIds(undefined), []);
  assert.deepEqual(readKeptPhotoIds('["a1","b-2"]'), ["a1", "b-2"]);
  assert.deepEqual(readKeptPhotoIds('["ok", "../bad", 5]'), ["ok"]);
  assert.equal(readKeptPhotoIds("{not json"), null);
  assert.equal(readKeptPhotoIds('{"a":1}'), null);
  const fifty = Array.from({ length: 60 }, (_, index) => `p${index}`);
  assert.equal(readKeptPhotoIds(JSON.stringify(fifty)).length, 50, "up to 50 photos are kept");
});

test("sheet dates and timestamps are read day first, as Indian sheets write them", () => {
  assert.equal(parseImportDate("2026-11-23"), "2026-11-23");
  assert.equal(parseImportDate("23-11-2026"), "2026-11-23");
  assert.equal(parseImportDate("23/11/2026"), "2026-11-23");
  assert.equal(parseImportDate("3/4/2026"), "2026-04-03");
  assert.equal(parseImportDate("23 Nov 2026"), "2026-11-23");
  assert.equal(parseImportDate("5 September 2026"), "2026-09-05");
  assert.equal(parseImportDate("31/02/2026"), null);
  assert.equal(parseImportDate("tomorrow"), null);
  assert.equal(parseImportTimestamp("23/11/2026 10:04:31").toISOString(), "2026-11-23T04:34:31.000Z");
  assert.equal(parseImportTimestamp("23/11/2026 2:05 PM").toISOString(), "2026-11-23T08:35:00.000Z");
});

test("picture links keep only web addresses, at most five", () => {
  assert.deepEqual(importPhotoLinks("https://drive.google.com/open?id=1, https://drive.google.com/open?id=2 nonsense"), [
    "https://drive.google.com/open?id=1",
    "https://drive.google.com/open?id=2",
  ]);
  assert.equal(importPhotoLinks(Array.from({ length: 8 }, (_, i) => `https://x.example/${i}`).join(",")).length, 5);
});

test("an imported row is matched to its institute by name and marked manual", () => {
  const collegesByName = new Map([
    ["aurora university", [{ _id: "c1", name: "Aurora University" }]],
    ["twin", [{ _id: "t1", name: "Twin" }, { _id: "t2", name: "Twin" }]],
  ]);
  const options = { collegesByName, today: "2026-11-23", importedBy: "admin@example.com" };
  const built = buildImportedResponse({
    date: "22/11/2026", status: "No", university: "  aurora   university ", submitted_by: "Ravi", reason: "University Holiday",
  }, options);
  assert.equal(built.doc.college_id, "c1");
  assert.equal(built.doc.form_date, "2026-11-22");
  assert.equal(built.doc.status, "no");
  assert.equal(built.doc.reason, "university_holiday");
  assert.equal(built.doc.source, "manual");
  assert.equal(built.doc.imported_by, "admin@example.com");
  assert.equal(buildImportedResponse({ date: "22/11/2026", status: "Yes", university: "Twin", submitted_by: "R" }, options).error, 'More than one institute is named "Twin".');
  assert.match(buildImportedResponse({ date: "22/11/2026", status: "Yes", university: "Nowhere", submitted_by: "R" }, options).error, /No institute/);
  assert.match(buildImportedResponse({ date: "24/11/2026", status: "Yes", university: "Aurora University", submitted_by: "R" }, options).error, /not come yet/);
  assert.match(buildImportedResponse({ date: "22/11/2026", status: "Maybe", university: "Aurora University", submitted_by: "R" }, options).error, /Yes or No/);
  const other = buildImportedResponse({ date: "22/11/2026", status: "No", university: "Aurora University", submitted_by: "R", reason: "Exam duty" }, options);
  assert.deepEqual([other.doc.reason, other.doc.reason_other], ["other", "Exam duty"]);
});

test("each active institute gets one stable link; deleted ones get none", async () => {
  const db = await seededDatabase();
  const server = await serve(db);
  try {
    const first = await server.call("/form-links");
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.map((row) => row.name), ["Aurora University", "GMRIT"]);
    assert.match(first.body[0].path, /^\/form\/aurora-university\/[A-Za-z0-9_-]{24}$/);
    const second = await server.call("/form-links");
    assert.deepEqual(second.body.map((row) => row.token), first.body.map((row) => row.token), "the same link every time");
    assert.notEqual(first.body[0].token, first.body[1].token);
  } finally {
    server.close();
  }
});

test("only administrators can read links and responses or import", async () => {
  const db = await seededDatabase();
  const server = await serve(db, "BOA");
  try {
    assert.equal((await server.call("/form-links")).status, 403);
    assert.equal((await server.call("/form-responses")).status, 403);
    const imported = await server.call("/form-responses/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rows: [{ date: "2026-11-01" }] }),
    });
    assert.equal(imported.status, 403);
  } finally {
    server.close();
  }
});

test("the public form opens today, saves a No answer once, then edits the same response", async () => {
  const db = await seededDatabase();
  const server = await serve(db);
  try {
    const [link] = (await server.call("/form-links")).body;
    const today = localDateKey(new Date());

    const opened = await server.call(`/forms/${link.token}`);
    assert.equal(opened.status, 200);
    assert.equal(opened.body.date, today);
    assert.equal(opened.body.institute.name, "Aurora University");
    assert.equal(opened.body.response, null);
    assert.deepEqual(opened.body.limits, { max_photos: 50, max_file_mb: 10 });

    const missing = await server.call(`/forms/${link.token}/${today}`, { method: "POST", body: formBody({ status: "no" }) });
    assert.equal(missing.status, 422);
    assert.deepEqual(Object.keys(missing.body.errors).sort(), ["reason", "submitted_by"]);

    const noPhoto = await server.call(`/forms/${link.token}/${today}`, { method: "POST", body: formBody({ status: "yes", submitted_by: "Ravi" }) });
    assert.equal(noPhoto.status, 422);
    assert.equal(noPhoto.body.errors.photos, "This is a required question", "Yes needs at least one photo");

    const saved = await server.call(`/forms/${link.token}/${today}`, {
      method: "POST",
      body: formBody({ status: "no", submitted_by: "Ravi Kumar", reason: "wfh" }),
    });
    assert.equal(saved.status, 201);
    assert.equal(saved.body.response.status, "no");
    assert.equal(saved.body.response.reason_label, "WFH");
    assert.equal(saved.body.response.source, "automatic");

    const reopened = await server.call(`/forms/${link.token}?date=${today}`);
    assert.equal(reopened.body.response.submitted_by, "Ravi Kumar");

    const edited = await server.call(`/forms/${link.token}/${today}`, {
      method: "POST",
      body: formBody({ status: "no", submitted_by: "Ravi Kumar", reason: "other", reason_other: "Exam duty" }),
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.response.reason_label, "Other: Exam duty");
    assert.equal(edited.body.response.edit_count, 1);
    // The later batches of one Submit (many photos) are not counted as edits.
    const continued = await server.call(`/forms/${link.token}/${today}`, {
      method: "POST",
      body: formBody({ status: "no", submitted_by: "Ravi Kumar", reason: "other", reason_other: "Exam duty", continuing: "1" }),
    });
    assert.equal(continued.status, 200);
    assert.equal(continued.body.response.edit_count, 1);
    assert.equal((await db.collection("form_responses").find({}).toArray()).length, 1, "still one response for the day");

    // Earlier days can be opened to view, but not sent or changed.
    const yesterday = localDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
    const pastView = await server.call(`/forms/${link.token}?date=${yesterday}`);
    assert.equal(pastView.status, 200);
    assert.equal(pastView.body.date, yesterday);
    assert.equal(pastView.body.today, today);
    const pastSend = await server.call(`/forms/${link.token}/${yesterday}`, {
      method: "POST",
      body: formBody({ status: "no", submitted_by: "Ravi Kumar", reason: "wfh" }),
    });
    assert.equal(pastSend.status, 403);
    assert.equal((await db.collection("form_responses").find({ form_date: yesterday }).toArray()).length, 0, "nothing saved for an earlier day");

    const listed = await server.call(`/form-responses?from=${today}&to=${today}`);
    assert.equal(listed.status, 200);
    assert.equal(listed.body.length, 1);
    assert.equal(listed.body[0].college_name, "Aurora University");
  } finally {
    server.close();
  }
});

test("future dates, bad dates and unknown links are refused", async () => {
  const db = await seededDatabase();
  const server = await serve(db);
  try {
    const [link] = (await server.call("/form-links")).body;
    const future = await server.call(`/forms/${link.token}?date=2999-01-01`);
    assert.equal(future.status, 422);
    assert.equal(future.body.institute.name, "Aurora University", "the page can still show the institute");
    const posted = await server.call(`/forms/${link.token}/2999-01-01`, {
      method: "POST",
      body: formBody({ status: "no", submitted_by: "R", reason: "wfh" }),
    });
    assert.equal(posted.status, 422);
    assert.equal((await server.call("/forms/abcdefghijklmnopqrstuvwx")).status, 404);
    assert.equal((await server.call("/forms/short")).status, 404);
  } finally {
    server.close();
  }
});

test("photos are refused when the answer is No, and non-images are refused", async () => {
  const db = await seededDatabase();
  const server = await serve(db);
  try {
    const [link] = (await server.call("/form-links")).body;
    const today = localDateKey(new Date());
    const withPhoto = formBody({ status: "no", submitted_by: "R", reason: "wfh" });
    withPhoto.append("photos", new Blob([Buffer.from("not really an image")], { type: "image/jpeg" }), "a.jpg");
    const refused = await server.call(`/forms/${link.token}/${today}`, { method: "POST", body: withPhoto });
    assert.equal(refused.status, 422);

    const fake = formBody({ status: "yes", submitted_by: "R" });
    fake.append("photos", new Blob([Buffer.from("not really an image at all")], { type: "image/jpeg" }), "a.jpg");
    const notImage = await server.call(`/forms/${link.token}/${today}`, { method: "POST", body: fake });
    assert.equal(notImage.status, 422);
    assert.match(notImage.body.detail, /One of the photos could not be opened/);

    const many = formBody({ status: "yes", submitted_by: "R" });
    for (let index = 0; index < 11; index += 1) {
      many.append("photos", new Blob([Buffer.from("x")], { type: "image/jpeg" }), `${index}.jpg`);
    }
    const tooMany = await server.call(`/forms/${link.token}/${today}`, { method: "POST", body: many });
    assert.equal(tooMany.status, 422);
    assert.match(tooMany.body.detail, /Too many photos were sent at once/, "at most 10 photos come in one request");
  } finally {
    server.close();
  }
});

test("import adds manual rows, skips bad ones and never overwrites an existing day", async () => {
  const db = await seededDatabase();
  const server = await serve(db);
  try {
    const rows = [
      { row: 2, date: "20/11/2026", status: "Yes", university: "Aurora University", submitted_by: "Ravi", picture: "https://drive.google.com/open?id=1" },
      { row: 3, date: "20/11/2026", status: "No", university: "Aurora University", submitted_by: "Ravi", reason: "WFH" },
      { row: 4, date: "20/11/2026", status: "No", university: "Unknown", submitted_by: "Ravi" },
      { row: 5, date: "20/11/2026", status: "No", university: "GMRIT", submitted_by: "Sita", reason: "University Holiday" },
    ];
    const result = await server.call("/form-responses/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rows }),
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.created, 2);
    assert.deepEqual(result.body.skipped.map((skip) => skip.row), [3, 4]);
    assert.match(result.body.skipped[0].reason, /already has a response/);

    const listed = await server.call("/form-responses?from=2026-11-20&to=2026-11-20");
    assert.equal(listed.body.length, 2);
    assert.ok(listed.body.every((row) => row.source === "manual"));
    assert.deepEqual(listed.body.find((row) => row.college_id === "c1").photo_links, ["https://drive.google.com/open?id=1"]);

    const tooMany = await server.call("/form-responses/import", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rows: Array.from({ length: 1001 }, () => ({})) }),
    });
    assert.equal(tooMany.status, 422);
  } finally {
    server.close();
  }
});

test("the people are read on the server: new photos wait to be read, and only the institute's own instructors name them", async () => {
  assert.deepEqual(pendingPeopleFields(), { people: [], people_status: "pending", people_attempts: 0 });
  const db = await seededDatabase();
  await db.collection("instructors").insertOne({ _id: "i1", name: "Ravi Kumar", employee_id: "NW1023", college_id: "c1", deleted_at: null });
  await db.collection("instructors").insertOne({ _id: "i2", name: "Asha Rao", employee_id: "NW1024", college_id: "c1" });
  await db.collection("instructors").insertOne({ _id: "i3", name: "Gone Person", employee_id: "NW1025", college_id: "c1", deleted_at: new Date() });
  await db.collection("instructors").insertOne({ _id: "i4", name: "Other Campus", employee_id: "NW2000", college_id: "c2" });
  assert.deepEqual(await formInstructors(db, "c1"), [
    { id: "i2", name: "Asha Rao", employee_id: "NW1024" },
    { id: "i1", name: "Ravi Kumar", employee_id: "NW1023" },
  ]);
});

test("form tokens are hidden in request logs and imports are audited", () => {
  assert.equal(loggedPath("/api/v2/forms/abcdefghijklmnopqrstuvwx/2026-11-23"), "/api/v2/forms/<token>/2026-11-23");
  assert.deepEqual(describeRequest("POST", "/api/v2/form-responses/import"), { action: "Created form responses import", category: "edit" });
});

test("photos are stored at full size and quality: JPEG, PNG and WebP byte for byte", async () => {
  // A big camera photo (4000 x 3000, with a turn flag, as phones save them).
  const camera = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#5070a0" } })
    .jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toBuffer();
  const kept = await formPhotoImage(camera);
  assert.equal(kept.buffer, camera, "the same bytes: not shrunk, not re-encoded");
  assert.deepEqual([kept.width, kept.height, kept.mimeType, kept.extension], [3000, 4000, "image/jpeg", "jpg"], "measured the right way up");

  const png = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#a05070" } }).png().toBuffer();
  const keptPng = await formPhotoImage(png);
  assert.equal(keptPng.buffer, png);
  assert.deepEqual([keptPng.mimeType, keptPng.extension], ["image/png", "png"]);
  const webp = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#a05070" } }).webp().toBuffer();
  assert.equal((await formPhotoImage(webp)).buffer, webp);

  await assert.rejects(formPhotoImage(Buffer.from("not an image")));
});

test("any photo of any size is accepted; other formats become a full-size JPEG", async () => {
  // A small, narrow photo of one person (the one an institute could not send).
  const narrow = await sharp({ create: { width: 240, height: 700, channels: 3, background: "#406080" } }).jpeg().toBuffer();
  const small = await formPhotoImage(narrow);
  assert.deepEqual([small.width, small.height], [240, 700]);
  const tiny = await sharp({ create: { width: 90, height: 120, channels: 3, background: "#406080" } }).png().toBuffer();
  assert.deepEqual([(await formPhotoImage(tiny)).width, (await formPhotoImage(tiny)).height], [90, 120]);

  for (const format of ["gif", "tiff", "avif"]) {
    const photo = await sharp({ create: { width: 3200, height: 2400, channels: 3, background: "#806040" } })[format]().toBuffer();
    const stored = await formPhotoImage(photo);
    assert.equal((await sharp(stored.buffer).metadata()).format, "jpeg", `${format} is stored as a JPEG`);
    assert.deepEqual([stored.width, stored.height], [3200, 2400], `${format} keeps its full size`);
  }

  const drawing = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400"/></svg>');
  await assert.rejects(formPhotoImage(drawing), /not a photo/);
});

test("storage work runs several at a time and keeps the order", async () => {
  let running = 0;
  let most = 0;
  const results = await mapWithLimit([5, 1, 4, 2, 3, 0, 6], 3, async (value) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, value * 3));
    running -= 1;
    return value * 10;
  });
  assert.deepEqual(results, [50, 10, 40, 20, 30, 0, 60]);
  assert.equal(most, 3);
  assert.deepEqual(await mapWithLimit([], 4, async () => 1), []);
});

test("an exported photo has a permanent link that only opens that photo", async () => {
  const db = await seededDatabase();
  await db.collection("form_responses").insertOne({
    _id: "resp1", college_id: "c1", form_date: "2026-11-23", status: "yes",
    photos: [{ id: "p1", key: "forms/c1/2026-11-23/p1.jpg" }, { id: "p2", key: "forms/c1/2026-11-23/p2.jpg" }],
  });
  const path = formPhotoSharePath("resp1", "p1");
  const match = /^\/api\/v2\/forms\/photos\/resp1\/p1\/([A-Za-z0-9_-]{32})$/.exec(path);
  assert.ok(match, path);
  const signature = match[1];
  assert.equal(formPhotoSharePath("resp1", "p1"), path, "the same photo always gets the same link");
  assert.equal((await findSharedFormPhoto(db, "resp1", "p1", signature))?.key, "forms/c1/2026-11-23/p1.jpg");
  assert.equal(await findSharedFormPhoto(db, "resp1", "p2", signature), null, "a link cannot be changed to reach another photo");
  assert.equal(await findSharedFormPhoto(db, "resp1", "p1", `${signature.slice(0, 31)}x`), null);
  assert.equal(await findSharedFormPhoto(db, "resp1", "p9", formPhotoSharePath("resp1", "p9").split("/").pop()), null, "a removed photo opens nothing");
  assert.equal(formPhotoSharePath("../x", "p1"), null);

  const app = express();
  app.locals.db = db;
  app.use("/api/v2/forms", publicFormRouter);
  const server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const tampered = await fetch(`${origin}/api/v2/forms/photos/resp1/p2/${signature}`, { redirect: "manual" });
    assert.equal(tampered.status, 404);
    assert.equal(tampered.headers.get("cache-control"), "no-store");
    // A right link is sent on to a fresh storage link, or (storage switched off) asked to try later; never 404.
    const right = await fetch(`${origin}${path}`, { redirect: "manual" });
    if (right.status === 302) assert.match(right.headers.get("location"), /^https:\/\//);
    else assert.equal(right.status, 503);
  } finally {
    server.close();
  }
  assert.equal(loggedPath(path), "/api/v2/forms/photos/resp1/p1/<token>", "the signature stays out of the logs");
  assert.equal(loggedPath("/api/v2/forms/abcdefghijklmnopqrstuvwx"), "/api/v2/forms/<token>");
});

test("with the bucket's public address set, each photo also carries its public Cloudflare link", async () => {
  const saved = process.env.R2_PUBLIC_URL;
  try {
    process.env.R2_PUBLIC_URL = "https://pub-abc.r2.dev/";
    assert.equal(publicPhotoUrl("forms/c1/2026-11-23/p 1.jpg"), "https://pub-abc.r2.dev/forms/c1/2026-11-23/p%201.jpg");
    const serialized = await serializeFormResponse(
      { _id: "resp1", college_id: "c1", form_date: "2026-11-23", status: "yes", photos: [{ id: "p1", key: "forms/c1/2026-11-23/p1.jpg" }] },
      { collegeName: "Aurora University" },
    );
    assert.equal(serialized.photos[0].public_url, "https://pub-abc.r2.dev/forms/c1/2026-11-23/p1.jpg");
    assert.match(serialized.photos[0].share_path, /^\/api\/v2\/forms\/photos\/resp1\/p1\//);
    process.env.R2_PUBLIC_URL = "http://pub-abc.r2.dev";
    assert.equal(publicPhotoUrl("forms/x.jpg"), null, "only HTTPS");
    process.env.R2_PUBLIC_URL = "";
    assert.equal(publicPhotoUrl("forms/x.jpg"), null, "off when not set");
  } finally {
    if (saved === undefined) delete process.env.R2_PUBLIC_URL;
    else process.env.R2_PUBLIC_URL = saved;
  }
});
