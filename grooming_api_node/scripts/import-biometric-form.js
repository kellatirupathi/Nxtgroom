#!/usr/bin/env node
// Brings the "Biometric Data Collection" form responses into Instructors.
//
//   node scripts/import-biometric-form.js            practice run: changes nothing, writes a report
//   node scripts/import-biometric-form.js --apply    saves the changes and adds the photos
//
// Options:
//   --map <file>    JSON of university name -> institute name or ID, for names
//                   that do not match an institute exactly, e.g. {"NRI": "NRI Institute"};
//                   a key "row 107" sets the institute for that sheet row only
//   --update-roles  also set each existing person's role to the form's role (their
//                   current roles are saved first to scripts/data/role-backup-<time>.json)
//   --file <file>   the form's CSV (default scripts/data/biometric-form.csv: the
//                   "Form Responses 1" tab downloaded as CSV)
//
// For each response (only the latest one when a person sent the form twice):
//   - The person is found by User ID, then Employee ID, then email.
//   - Already in the database: nothing they have is changed. Only empty fields
//     (Employee ID, phone, User ID, gender) are filled, and the institute stays.
//   - No face photo yet: the form's photo is checked, stored in Cloudflare R2
//     and added to face recognition, the same as Instructors > Edit > photo.
//     A person who already has a photo keeps it.
//   - Not in the database: added as a new instructor at the institute whose
//     name matches the university, with the form's role. The role must be in
//     Settings > Config > Role names (add "NIAT OPs" there first); people with
//     any other role are listed as problems. An existing person's role is kept.
// The report (scripts/data/biometric-form-report.csv, kept out of git) has one
// line per response. Uses the database and R2 in grooming_api_node/.env.

import "dotenv/config";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closeDatabaseConnection, connectToDatabase } from "../src/config/db.js";
import { createInstructorGuarded } from "../src/routes/instructorRoutes.js";
import { isFaceRecognitionConfigured } from "../src/services/faceRecognition.js";
import { loadImportPhoto, matchCollege, normalizeImportGender, normalizeImportRole } from "../src/services/instructorImport.js";
import { DEFAULT_ROLE_NAMES } from "../src/services/instructorRoleNames.js";
import { isPhotoStorageConfigured } from "../src/services/photoStorage.js";
import { getSetting } from "../src/stores/settingsStore.js";
import { enrollReferencePhoto } from "../src/services/referencePhotos.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const updateRoles = args.includes("--update-roles");
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const file = option("--file") || path.join(here, "data", "biometric-form.csv");
const mapFile = option("--map");
const reportFile = path.join(here, "data", "biometric-form-report.csv");
const COLUMNS = {
  time: "Timestamp", name: "Full Name", employeeId: "Employee ID", university: "University Name",
  email: "Official email id", phone: "Mobile Number", gender: "Gender", role: "Role", userId: "User ID",
};
const isActive = (record) => !record.deleted_at;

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

const csvCell = (value) => (/[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));

// 09876543210, +91 98765 43210 and 9876543210 are all stored as 9876543210.
function tidyPhone(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  return digits.length >= 7 && digits.length <= 15 ? digits : "";
}

// "11/24/2026 15:13:26" (the form's month/day/year).
function formTime(value) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})/.exec(String(value).trim());
  return match ? new Date(+match[3], match[1] - 1, +match[2], +match[4], +match[5], +match[6]).getTime() : 0;
}

async function mapWithLimit(items, limit, work) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const item = items[next]; next += 1; await work(item); }
  }));
}

function readRows(text) {
  const [header, ...lines] = parseCsv(text.replace(/^\uFEFF/, ""));
  const photoAt = header.findIndex((name) => /photo/i.test(name));
  const index = Object.fromEntries(Object.entries(COLUMNS).map(([key, name]) => [key, header.indexOf(name)]));
  const missing = Object.entries(index).filter(([key, at]) => at < 0 && key !== "userId").map(([key]) => COLUMNS[key]);
  if (photoAt < 0) missing.push("photo");
  if (missing.length) throw new Error(`Missing column(s): ${missing.join(", ")}`);
  return lines.map((cells, n) => {
    const get = (key) => String(cells[index[key]] ?? "").trim();
    const roleText = get("role");
    const userId = get("userId");
    return {
      sheetRow: n + 2,
      time: formTime(get("time")),
      name: get("name").replace(/\s+/g, " "),
      employeeId: get("employeeId").replace(/\s+/g, "").toUpperCase(),
      university: get("university"),
      email: get("email").replace(/\s+/g, "").toLowerCase(),
      phone: tidyPhone(get("phone")),
      gender: normalizeImportGender(get("gender")),
      roleText,
      userId: /^[A-Za-z0-9_-]{3,64}$/.test(userId) ? userId : "",
      photoUrl: String(cells[photoAt] ?? "").trim(),
    };
  });
}

function indexBy(records, read) {
  const map = new Map();
  for (const record of records) {
    const key = read(record);
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(record);
  }
  return map;
}

async function main() {
  const rows = readRows(await readFile(file, "utf8"));
  const universityMap = mapFile ? JSON.parse(await readFile(mapFile, "utf8")) : {};
  const db = await connectToDatabase();
  if (!db) throw new Error("The database is not configured in .env");
  if (apply && !(isPhotoStorageConfigured() && isFaceRecognitionConfigured())) {
    throw new Error("Cloudflare R2 and face recognition must both be set up in .env before --apply");
  }

  const all = await db.collection("instructors").find({}, {
    projection: { name: 1, email: 1, employee_id: 1, instructor_user_id: 1, phone_no: 1, gender: 1, college_id: 1, face_ids: 1, deleted_at: 1, role: 1, instructor_role: 1, source: 1 },
  }).toArray();
  const colleges = (await db.collection("colleges").find({}).toArray()).filter(isActive);
  const active = all.filter(isActive);
  const byUserId = indexBy(all, (r) => r.instructor_user_id);
  const byEmployeeId = indexBy(all, (r) => String(r.employee_id || "").toUpperCase());
  const byEmail = indexBy(active, (r) => String(r.email || "").toLowerCase());

  // The role names in Settings > Config > Role names (read only here).
  const stored = await getSetting(db, "config_settings");
  const roleNames = [...new Set([
    ...(Array.isArray(stored?.instructor_role_names) ? stored.instructor_role_names : DEFAULT_ROLE_NAMES),
    ...active.map((r) => String(r.instructor_role || r.role || "").trim()).filter(Boolean),
  ])];
  for (const row of rows) row.role = normalizeImportRole(row.roleText, roleNames);

  // Who each response belongs to.
  const plans = rows.map((row) => {
    const plan = { row, action: "", instructor: null, matchedBy: [], fills: {}, photo: "", notes: [] };
    const found = new Map();
    const take = (list, how) => {
      for (const record of list || []) {
        if (!isActive(record)) { plan.notes.push(`${how} belongs to a removed instructor`); continue; }
        found.set(String(record._id), record);
        plan.matchedBy.push(how);
      }
    };
    take(byUserId.get(row.userId), "User ID");
    take(byEmployeeId.get(row.employeeId), "Employee ID");
    take(byEmail.get(row.email), "Email");
    plan.matchedBy = [...new Set(plan.matchedBy)];
    if (found.size > 1) {
      plan.action = "problem";
      plan.notes.push(`matches ${found.size} different instructors: ${[...found.values()].map((r) => r.name).join(" / ")}`);
    } else if (found.size === 1) {
      plan.instructor = [...found.values()][0];
      plan.key = String(plan.instructor._id);
    } else {
      plan.key = row.employeeId || row.email || `row ${row.sheetRow}`;
    }
    return plan;
  });

  // A person who sent the form more than once: only the latest response counts.
  const latest = new Map();
  for (const plan of plans) {
    if (plan.action) continue;
    const kept = latest.get(plan.key);
    if (!kept || plan.row.time >= kept.row.time) {
      if (kept) { kept.action = "skipped"; kept.notes.push(`older response; row ${plan.row.sheetRow} is used`); }
      latest.set(plan.key, plan);
    } else {
      plan.action = "skipped";
      plan.notes.push(`older response; row ${kept.row.sheetRow} is used`);
    }
  }

  const taken = (map, value, ownId) => (map.get(value) || []).some((r) => String(r._id) !== ownId);
  const unmatchedUniversities = new Map();
  for (const plan of plans) {
    if (plan.action) continue;
    const { row } = plan;
    if (plan.instructor) {
      const record = plan.instructor;
      const own = String(record._id);
      if (!record.employee_id && row.employeeId) {
        if (taken(byEmployeeId, row.employeeId, own)) plan.notes.push(`Employee ID ${row.employeeId} is used by another instructor`);
        else plan.fills.employee_id = row.employeeId;
      }
      if (!record.phone_no && row.phone) plan.fills.phone_no = row.phone;
      if (!record.instructor_user_id && row.userId) {
        if (taken(byUserId, row.userId, own)) plan.notes.push(`User ID ${row.userId} is used by another instructor`);
        else plan.fills.instructor_user_id = row.userId;
      }
      if (!record.gender && row.gender) plan.fills.gender = row.gender;
      const currentRole = String(record.instructor_role || record.role || "").trim();
      if (updateRoles && !row.role) {
        plan.notes.push(`role "${row.roleText}" is not in Settings > Config > Role names, so it was kept`);
      } else if (updateRoles && currentRole !== row.role) {
        plan.fills.instructor_role = row.role;
        plan.fills.role = row.role;
        plan.roleChange = {
          id: own, name: record.name, from: currentRole, to: row.role, synced: record.source === "bigquery",
          role: record.role ?? null, instructor_role: record.instructor_role ?? null,
        };
        plan.notes.push(`role ${currentRole || "(none)"} -> ${row.role}`);
      }
      plan.needsPhoto = !(Array.isArray(record.face_ids) && record.face_ids.some(Boolean));
      plan.action = Object.keys(plan.fills).length || plan.needsPhoto ? "update" : "no change";
      continue;
    }
    const problems = [];
    if (!row.role) problems.push(`role "${row.roleText}" is not in Settings > Config > Role names`);
    if (row.name.length < 2) problems.push("name is missing");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) problems.push(`email "${row.email}" is not valid`);
    if (!row.gender) problems.push("gender is missing");
    if (row.employeeId && byEmployeeId.has(row.employeeId)) problems.push(`Employee ID ${row.employeeId} belongs to a removed instructor`);
    const wanted = universityMap[`row ${row.sheetRow}`] || universityMap[row.university] || row.university;
    const institute = matchCollege(wanted, colleges);
    if (institute.error) {
      problems.push(`university "${row.university}" does not match an institute`);
      unmatchedUniversities.set(row.university, (unmatchedUniversities.get(row.university) || 0) + 1);
    }
    if (problems.length) { plan.action = "problem"; plan.notes.push(...problems); continue; }
    plan.action = "add";
    plan.needsPhoto = true;
    plan.institute = institute.college;
    plan.value = {
      name: row.name,
      email: row.email,
      ...(row.employeeId ? { employee_id: row.employeeId } : {}),
      ...(row.userId && !byUserId.has(row.userId) ? { instructor_user_id: row.userId } : {}),
      role: row.role,
      instructor_role: row.role,
      gender: row.gender,
      college_id: String(institute.college._id),
      ...(row.phone ? { phone_no: row.phone } : {}),
    };
  }

  // Every role about to change, saved first so it can be put back.
  const roleChanges = plans.filter((plan) => plan.roleChange).map((plan) => plan.roleChange);
  if (apply && roleChanges.length) {
    const backup = path.join(here, "data", `role-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    await writeFile(backup, JSON.stringify(roleChanges, null, 2), "utf8");
    console.log(`Current roles saved to ${backup}`);
  }

  // Save (with --apply) and fetch the photos.
  const work = plans.filter((plan) => plan.action === "add" || plan.action === "update");
  let done = 0;
  await mapWithLimit(work, 4, async (plan) => {
    let normalized = null;
    if (plan.needsPhoto) {
      if (!plan.row.photoUrl) plan.photo = "no photo link";
      else {
        try {
          normalized = await loadImportPhoto(plan.row.photoUrl);
          plan.photo = apply ? "" : "photo can be added";
        } catch (error) {
          plan.photo = `photo problem: ${error.message}`;
        }
      }
    } else {
      plan.photo = "has a photo already, kept";
    }
    if (apply) {
      try {
        if (plan.action === "add") {
          const written = await createInstructorGuarded(db, plan.value);
          if (written?.outcome !== "created") throw new Error(`not added (${written?.outcome})`);
          plan.instructor = written.instructor;
          plan.action = "added";
        } else if (Object.keys(plan.fills).length) {
          await db.collection("instructors").updateOne(
            { _id: plan.instructor._id, $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] },
            { $set: { ...plan.fills, updated_at: new Date() } }
          );
          plan.action = "updated";
        }
        if (normalized) {
          const enrolled = await enrollReferencePhoto(db, plan.instructor, normalized, { mode: "add" });
          plan.photo = enrolled.ok ? "photo added" : `photo refused: ${enrolled.detail}`;
          if (enrolled.ok && plan.action === "update") plan.action = "updated";
        }
        if (plan.action === "update") plan.action = "no change";
      } catch (error) {
        plan.action = "problem";
        plan.notes.push(error.message);
      }
    }
    done += 1;
    if (done % 25 === 0) console.log(`  ${done}/${work.length} done`);
  });

  const header = ["sheet_row", "name", "role", "university", "action", "instructor_id", "matched_by", "fields_filled", "photo", "notes"];
  const lines = plans.map((plan) => [
    plan.row.sheetRow, plan.row.name, plan.row.roleText, plan.row.university, plan.action,
    plan.instructor ? String(plan.instructor._id) : "", plan.matchedBy.join(" + "),
    Object.entries(plan.fills).map(([key, value]) => `${key}=${value}`).join("; "),
    plan.photo, plan.notes.join("; "),
  ].map(csvCell).join(","));
  await writeFile(reportFile, `${[header.join(","), ...lines].join("\n")}\n`, "utf8");

  const count = (test) => plans.filter(test).length;
  console.log(apply ? "\nSaved." : "\nPractice run: nothing was changed.");
  console.log(`Responses: ${plans.length} (instructors in the database: ${active.length})`);
  for (const action of new Set(plans.map((plan) => plan.action))) {
    console.log(`  ${action}: ${count((plan) => plan.action === action)}`);
  }
  if (updateRoles) {
    const moves = new Map();
    for (const change of roleChanges) {
      const key = `${change.from || "(none)"} -> ${change.to}`;
      moves.set(key, (moves.get(key) || 0) + 1);
    }
    console.log(`Role changes: ${roleChanges.length} (${roleChanges.filter((change) => change.synced).length} of them come from Sync Data)`);
    for (const [key, n] of moves) console.log(`  ${key}: ${n}`);
  }
  const photoStates = new Map();
  for (const plan of work) {
    const state = plan.photo.replace(/:.*/, "");
    photoStates.set(state, (photoStates.get(state) || 0) + 1);
  }
  console.log("Photos:");
  for (const [state, n] of photoStates) console.log(`  ${state}: ${n}`);
  if (unmatchedUniversities.size) {
    console.log("Universities that match no institute (add them to a --map file):");
    for (const [name, n] of unmatchedUniversities) console.log(`  "${name}" (${n})`);
  }
  console.log(`Report: ${reportFile}`);
}

main()
  .catch((error) => {
    console.error(error.message || error);
    process.exitCode = 1;
  })
  .finally(() => closeDatabaseConnection());
