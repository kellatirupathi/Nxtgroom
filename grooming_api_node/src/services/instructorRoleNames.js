import { getSetting, saveSetting } from "../stores/settingsStore.js";

// The instructor role names offered in Settings > Config > Role names, the
// Instructors form and the import. They start as the five built-in roles plus
// any role an instructor already has (Sync Data brings BigQuery's roles), and
// the super admin can add, rename and delete them. An instructor's role is
// kept on `instructor_role` (and on the older `role` field), so renaming one
// renames it on its instructors. A role in use cannot be deleted.
const SETTINGS_ID = "config_settings";
const FIELD = "instructor_role_names";
export const ROLE_NAME_MAX_LENGTH = 80;
export const DEFAULT_ROLE_NAMES = ["INSTRUCTOR", "CENTRAL_INSTRUCTOR", "CENTRAL_TEAM", "MENTOR", "OTHER"];

const ACTIVE_INSTRUCTOR = { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] };

export function normalizeRoleName(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

export function validateRoleName(value) {
  const name = normalizeRoleName(value);
  if (!name) return { valid: false, detail: "Enter a role name" };
  if (name.length > ROLE_NAME_MAX_LENGTH) {
    return { valid: false, detail: `A role name can be at most ${ROLE_NAME_MAX_LENGTH} characters` };
  }
  return { valid: true, name };
}

function sameName(left, right) {
  return left.localeCompare(right, undefined, { sensitivity: "accent" }) === 0;
}

function sortNames(names) {
  return [...names].sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "base" }));
}

function uniqueNames(values) {
  const names = [];
  for (const value of values) {
    const name = normalizeRoleName(value);
    if (name && !names.some((existing) => sameName(existing, name))) names.push(name);
  }
  return names;
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function nameFilter(name) {
  return { $regex: `^\\s*${escapeRegex(name).replace(/ /g, "\\s+")}\\s*$`, $options: "i" };
}

const roleOf = (instructor) => normalizeRoleName(instructor.instructor_role) || normalizeRoleName(instructor.role);

async function roleUsage(db) {
  const instructors = await db.collection("instructors")
    .find(ACTIVE_INSTRUCTOR, { projection: { role: 1, instructor_role: 1 } })
    .toArray();
  const counts = new Map();
  for (const instructor of instructors) {
    const name = roleOf(instructor);
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts].map(([name, count]) => ({ name, count }));
}

function countFor(usage, name) {
  return usage.filter((row) => sameName(row.name, name)).reduce((total, row) => total + row.count, 0);
}

async function saveNames(db, names, updatedBy) {
  await saveSetting(db, SETTINGS_ID, {
    set: { [FIELD]: names, updated_at: new Date(), updated_by: updatedBy },
    setOnInsert: { _id: SETTINGS_ID, created_at: new Date() },
  });
}

async function loadRoles(db, updatedBy = null) {
  const [stored, usage] = await Promise.all([getSetting(db, SETTINGS_ID), roleUsage(db)]);
  const storedNames = Array.isArray(stored?.[FIELD]) ? uniqueNames(stored[FIELD]) : null;
  const names = sortNames(uniqueNames([...(storedNames ?? DEFAULT_ROLE_NAMES), ...usage.map((row) => row.name)]));
  const changed = !storedNames
    || names.length !== storedNames.length
    || names.some((name, index) => name !== storedNames[index]);
  if (changed) await saveNames(db, names, updatedBy);
  return { names, usage };
}

function withCounts({ names, usage }) {
  return names.map((name) => ({ name, count: countFor(usage, name) }));
}

export async function listInstructorRoleNames(db) {
  return withCounts(await loadRoles(db));
}

export async function addInstructorRoleName(db, value, updatedBy = null) {
  const check = validateRoleName(value);
  if (!check.valid) return { outcome: "invalid", detail: check.detail };
  const current = await loadRoles(db, updatedBy);
  if (current.names.some((name) => sameName(name, check.name))) return { outcome: "duplicate" };
  const names = sortNames([...current.names, check.name]);
  await saveNames(db, names, updatedBy);
  return { outcome: "added", roles: withCounts({ names, usage: current.usage }) };
}

export async function renameInstructorRoleName(db, fromValue, toValue, updatedBy = null) {
  const check = validateRoleName(toValue);
  if (!check.valid) return { outcome: "invalid", detail: check.detail };
  const from = normalizeRoleName(fromValue);
  const current = await loadRoles(db, updatedBy);
  const existing = current.names.find((name) => sameName(name, from));
  if (!existing) return { outcome: "not_found" };
  if (current.names.some((name) => name !== existing && sameName(name, check.name))) return { outcome: "duplicate" };

  let moved = 0;
  if (existing !== check.name) {
    const now = new Date();
    const result = await db.collection("instructors").updateMany(
      { instructor_role: nameFilter(existing) },
      { $set: { instructor_role: check.name, updated_at: now } }
    );
    moved = Number(result?.modifiedCount) || 0;
    // The older `role` field shows only when `instructor_role` is empty.
    const older = await db.collection("instructors").updateMany(
      { role: nameFilter(existing) },
      { $set: { role: check.name, updated_at: now } }
    );
    moved = Math.max(moved, Number(older?.modifiedCount) || 0);
  }
  const names = sortNames(current.names.map((name) => (name === existing ? check.name : name)));
  await saveNames(db, names, updatedBy);
  const usage = await roleUsage(db);
  return { outcome: "renamed", moved, roles: withCounts({ names, usage }) };
}

export async function deleteInstructorRoleName(db, value, updatedBy = null) {
  const target = normalizeRoleName(value);
  const current = await loadRoles(db, updatedBy);
  const existing = current.names.find((name) => sameName(name, target));
  if (!existing) return { outcome: "not_found" };
  const inUse = countFor(current.usage, existing);
  if (inUse) return { outcome: "in_use", count: inUse };
  const names = current.names.filter((name) => name !== existing);
  await saveNames(db, names, updatedBy);
  return { outcome: "deleted", roles: withCounts({ names, usage: current.usage }) };
}
