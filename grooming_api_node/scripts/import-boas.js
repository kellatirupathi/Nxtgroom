#!/usr/bin/env node
// Creates BOA accounts in bulk from a CSV file.
//
//   node scripts/import-boas.js                  check only: shows what would be created
//   node scripts/import-boas.js --apply          creates the accounts
//   node scripts/import-boas.js --apply other.csv
//
// The file (default scripts/data/boa-accounts.csv, kept out of git) is the
// "BOA accounts" tab downloaded as CSV. Columns used: Institute, Role,
// Full name, Email, Employee ID, Password (others, such as Code, are ignored).
// Institute must match the institute's name in the app exactly. Each account
// is created the same way as Users > Add User (same checks, same password
// hashing), but no "account created" email is sent. Rows whose email or
// employee ID already exists are skipped. Uses the database in
// grooming_api_node/.env.

import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDatabaseConnection, connectToDatabase } from "../src/config/db.js";
import { getPasswordHash } from "../src/middleware/auth.js";
import { boaSchema } from "../src/validation.js";
import { createBoaGuarded } from "../src/routes/adminRoutes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const file = args.find((arg) => !arg.startsWith("--")) || path.join(here, "data", "boa-accounts.csv");
const ACTIVE = { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] };
const COLUMNS = ["Institute", "Role", "Full name", "Email", "Employee ID", "Password"];

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((cells) => cells.some((value) => value.trim()));
}

async function main() {
  const [header, ...lines] = parseCsv((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  const index = Object.fromEntries(COLUMNS.map((name) => [name, header.indexOf(name)]));
  const missing = COLUMNS.filter((name) => index[name] < 0);
  if (missing.length) throw new Error(`Missing column(s): ${missing.join(", ")}`);

  const db = await connectToDatabase();
  if (!db) throw new Error("The database is not configured in .env");
  const colleges = await db.collection("colleges").find(ACTIVE).limit(1000).toArray();
  const byName = new Map();
  for (const college of colleges) {
    const name = String(college.name || "").trim();
    byName.set(name, byName.has(name) ? null : college); // null = name used twice
  }

  const seenEmails = new Set();
  const seenIds = new Set();
  const counts = { create: 0, exists: 0, problem: 0 };
  const problems = [];
  for (const [n, cells] of lines.entries()) {
    const line = n + 2;
    const value = (name) => String(cells[index[name]] ?? "").trim();
    const label = `row ${line} ${value("Institute") || "?"}`;
    const fail = (message) => { counts.problem += 1; problems.push(`${label}: ${message}`); };

    if (value("Role").toUpperCase() !== "BOA") { fail(`Role is "${value("Role")}", expected BOA`); continue; }
    const college = byName.get(value("Institute"));
    if (college === undefined) { fail("institute not found in the app (name must match exactly)"); continue; }
    if (college === null) { fail("two institutes in the app have this name"); continue; }
    if (!value("Password")) { fail("Password is empty"); continue; }
    const parsed = boaSchema.safeParse({
      employee_id: value("Employee ID"),
      name: value("Full name"),
      email: value("Email"),
      password: cells[index.Password] ?? "",
      college_id: String(college._id),
    });
    if (!parsed.success) {
      fail(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
      continue;
    }
    const input = parsed.data;
    if (seenEmails.has(input.email)) { fail(`email ${input.email} is repeated in the file`); continue; }
    if (seenIds.has(input.employee_id)) { fail(`employee ID ${input.employee_id} is repeated in the file`); continue; }
    seenEmails.add(input.email);
    seenIds.add(input.employee_id);

    if (!apply) {
      const emailTaken = await db.collection("users").findOne({ email: input.email });
      const idTaken = await db.collection("boas").findOne({ employee_id: input.employee_id });
      if (emailTaken || idTaken) {
        counts.exists += 1;
        console.log(`  exists   ${input.email}  (${emailTaken ? "email" : "employee ID"} already used)`);
      } else {
        counts.create += 1;
        console.log(`  will add ${input.email}  ${input.employee_id}  -> ${college.name}`);
      }
      continue;
    }

    const result = await createBoaGuarded(db, input, await getPasswordHash(input.password));
    if (result.outcome === "created") {
      counts.create += 1;
      console.log(`  added    ${input.email}  ${input.employee_id}  -> ${college.name}`);
    } else if (result.outcome === "duplicate_email" || result.outcome === "duplicate_employee_id") {
      counts.exists += 1;
      console.log(`  exists   ${input.email}  (${result.outcome === "duplicate_email" ? "email" : "employee ID"} already used)`);
    } else {
      fail(result.outcome);
    }
  }

  console.log("");
  console.log(`${apply ? "Added" : "Would add"}: ${counts.create}   Already exist (skipped): ${counts.exists}   Problems: ${counts.problem}`);
  for (const problem of problems) console.log(`  ! ${problem}`);
  if (!apply && counts.create) console.log("\nNothing was saved. Run again with --apply to create the accounts.");
  await closeDatabaseConnection();
  if (counts.problem) process.exitCode = 1;
}

main().catch(async (error) => {
  console.error(`Failed: ${error?.message || error}`);
  await closeDatabaseConnection().catch(() => {});
  process.exitCode = 1;
});
