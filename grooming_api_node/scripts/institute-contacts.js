#!/usr/bin/env node
// Sets institutes' contacts (role + email) from a JSON file, all at once.
//
//   node scripts/institute-contacts.js                 check only: shows what would change
//   node scripts/institute-contacts.js --apply         saves it
//   node scripts/institute-contacts.js --apply other.json
//
// The file (default scripts/data/institute-contacts.json, kept out of git) is a
// list of { "college_id", "college_name", "contacts": [{ "role", "email" }] }.
// college_id decides which institute is changed; college_name is only checked,
// to catch a wrong id. Each listed institute's contacts are replaced by the
// file's; institutes not in the file are left as they are. Uses the database in
// grooming_api_node/.env.

import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDatabaseConnection, connectToDatabase } from "../src/config/db.js";
import { normalizeContacts } from "../src/services/formReminders.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const file = args.find((arg) => !arg.startsWith("--")) || path.join(here, "data", "institute-contacts.json");
const ACTIVE = { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] };

function summary(contacts) {
  return contacts.map((contact) => `${contact.role}: ${contact.email}`).join(", ") || "(none)";
}

async function main() {
  const entries = JSON.parse(await readFile(file, "utf8"));
  if (!Array.isArray(entries)) throw new Error("The file must hold a list of institutes");
  const db = await connectToDatabase();
  if (!db) throw new Error("The database is not configured in .env");
  const colleges = await db.collection("colleges").find(ACTIVE).limit(1000).toArray();
  const byId = new Map(colleges.map((college) => [String(college._id), college]));

  let changed = 0;
  let same = 0;
  const problems = [];
  const listed = new Set();
  for (const entry of entries) {
    const id = String(entry?.college_id || "");
    const college = byId.get(id);
    if (!college) {
      problems.push(`Not found (or deleted): ${entry?.college_name || "?"} [${id}]`);
      continue;
    }
    if (entry.college_name && entry.college_name !== college.name) {
      problems.push(`Name differs for ${id}: file says "${entry.college_name}", database says "${college.name}"`);
      continue;
    }
    listed.add(id);
    const next = normalizeContacts(entry.contacts);
    const dropped = (entry.contacts || []).length - next.length;
    if (dropped > 0) problems.push(`${college.name}: ${dropped} contact(s) skipped (missing role, invalid email or repeated)`);
    const current = normalizeContacts(college.contacts);
    if (JSON.stringify(current) === JSON.stringify(next)) {
      same += 1;
      console.log(`  same     ${college.name}`);
      continue;
    }
    changed += 1;
    console.log(`  ${apply ? "saving " : "will set"} ${college.name}\n             ${summary(next)}`);
    if (apply) {
      await db.collection("colleges").updateOne(
        { $and: [{ _id: college._id }, ACTIVE] },
        { $set: { contacts: next, updated_at: new Date() } }
      );
    }
  }

  const untouched = colleges.filter((college) => !listed.has(String(college._id))).map((college) => college.name).sort();
  console.log("");
  console.log(`${apply ? "Saved" : "Would change"}: ${changed}   Already the same: ${same}   Problems: ${problems.length}`);
  for (const problem of problems) console.log(`  ! ${problem}`);
  console.log(`Not in the file (left as they are): ${untouched.length ? untouched.join(", ") : "none"}`);
  if (!apply && changed) console.log("\nNothing was saved. Run again with --apply to save.");
  await closeDatabaseConnection();
  if (problems.some((problem) => problem.startsWith("Not found") || problem.startsWith("Name differs"))) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error(`Failed: ${error?.message || error}`);
  await closeDatabaseConnection().catch(() => {});
  process.exitCode = 1;
});
