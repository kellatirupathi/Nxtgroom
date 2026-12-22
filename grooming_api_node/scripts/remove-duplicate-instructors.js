#!/usr/bin/env node
// Removes the extra record of instructors who are in the database twice.
//
//   node scripts/remove-duplicate-instructors.js           check only: shows what would be removed
//   node scripts/remove-duplicate-instructors.js --apply   removes them
//
// The list (default scripts/data/duplicate-instructors.json, kept out of git)
// is [{ "name", "keep", "remove" }] with instructor IDs. Each "remove" record is
// deleted the same way as Instructors > Delete (it is marked deleted, not
// erased), and only when it has no face photo and no attendance, so the record
// kept is the one with the photo and the history. The removed record keeps
// its BigQuery User ID, so the instructor sync updates that hidden record
// instead of creating the person again. Uses the database in grooming_api_node/.env.

import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDatabaseConnection, connectToDatabase } from "../src/config/db.js";
import { idMatch } from "../src/middleware/auth.js";
import { deleteInstructorGuarded } from "../src/routes/instructorRoutes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const file = args.find((arg) => !arg.startsWith("--")) || path.join(here, "data", "duplicate-instructors.json");
const ACTIVE = { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] };

async function main() {
  const pairs = JSON.parse(await readFile(file, "utf8"));
  const db = await connectToDatabase();
  if (!db) throw new Error("The database is not configured in .env");
  const find = (id) => db.collection("instructors").findOne({ $and: [{ _id: idMatch(id) }, ACTIVE] });
  const faces = (record) => (Array.isArray(record.face_ids) ? record.face_ids.filter(Boolean).length : 0);

  let removed = 0;
  for (const { name, keep, remove } of pairs) {
    const [kept, extra] = [await find(keep), await find(remove)];
    const say = (message) => console.log(`${name}: ${message}`);
    if (!kept) { say(`the record to keep (${keep}) was not found; skipped`); continue; }
    if (!extra) { say(`the extra record (${remove}) is already gone`); continue; }
    const attendance = await db.collection("attendance").countDocuments({ instructor_id: idMatch(remove) });
    if (faces(extra) || attendance) {
      say(`the extra record has ${faces(extra)} face photo(s) and ${attendance} attendance record(s); skipped`);
      continue;
    }
    const plan = `keep "${kept.name}" <${kept.email}>, remove "${extra.name}" <${extra.email}>`;
    if (!apply) { say(`would ${plan}`); continue; }
    const result = await deleteInstructorGuarded(db, remove);
    if (result.outcome === "deleted") { removed += 1; say(`done: ${plan}`); }
    else say(`not removed (${result.outcome})`);
  }
  console.log(apply ? `\nRemoved ${removed} of ${pairs.length}.` : "\nCheck only: nothing was changed. Run again with --apply to remove them.");
}

main()
  .catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  })
  .finally(() => closeDatabaseConnection());
