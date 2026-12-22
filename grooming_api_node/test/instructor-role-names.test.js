import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addInstructorRoleName,
  DEFAULT_ROLE_NAMES,
  deleteInstructorRoleName,
  listInstructorRoleNames,
  renameInstructorRoleName,
  validateRoleName,
} from "../src/services/instructorRoleNames.js";
import { normalizeImportRole, validateImportFields } from "../src/services/instructorImport.js";

function matches(value, filter) {
  if (filter && typeof filter === "object" && "$regex" in filter) {
    return typeof value === "string" && new RegExp(filter.$regex, filter.$options).test(value);
  }
  return value === filter;
}

function rolesDb(instructors, stored = null) {
  const settings = new Map(stored ? [["config_settings", { _id: "config_settings", ...stored }]] : []);
  return {
    settings,
    instructors,
    collection(name) {
      if (name === "app_settings") return {
        findOne: async ({ _id }) => settings.get(_id) || null,
        updateOne: async ({ _id }, update) => {
          settings.set(_id, { ...(settings.get(_id) || update.$setOnInsert), ...update.$set });
          return { matchedCount: 1 };
        },
      };
      if (name === "instructors") return {
        find: () => ({ toArray: async () => instructors.filter((row) => !row.deleted_at) }),
        updateMany: async (filter, update) => {
          const [[field, condition]] = Object.entries(filter);
          let modifiedCount = 0;
          for (const row of instructors) {
            if (matches(row[field], condition)) { Object.assign(row, update.$set); modifiedCount += 1; }
          }
          return { modifiedCount };
        },
      };
      throw new Error(`Unexpected collection ${name}`);
    },
  };
}

const names = (roles) => roles.map((role) => role.name);

test("the list starts with the built-in roles plus every role in use, with counts", async () => {
  const db = rolesDb([
    { instructor_role: "MENTOR", role: "MENTOR" },
    { instructor_role: "NIAT OPs" },
    { role: "CENTRAL_TEAM" },
    { instructor_role: "MENTOR", deleted_at: new Date() },
  ]);
  const roles = await listInstructorRoleNames(db);
  assert.deepEqual(names(roles), ["CENTRAL_INSTRUCTOR", "CENTRAL_TEAM", "INSTRUCTOR", "MENTOR", "NIAT OPs", "OTHER"]);
  assert.equal(roles.find((role) => role.name === "MENTOR").count, 1);
  assert.equal(roles.find((role) => role.name === "CENTRAL_TEAM").count, 1);
  assert.deepEqual(db.settings.get("config_settings").instructor_role_names, names(roles));
  for (const role of DEFAULT_ROLE_NAMES) assert.ok(names(roles).includes(role));
});

test("a role can be added once, whatever its spacing or case", async () => {
  const db = rolesDb([]);
  const added = await addInstructorRoleName(db, "  NIAT   OPs ");
  assert.equal(added.outcome, "added");
  assert.ok(names(added.roles).includes("NIAT OPs"));
  assert.equal((await addInstructorRoleName(db, "niat ops")).outcome, "duplicate");
  assert.equal((await addInstructorRoleName(db, "  ")).outcome, "invalid");
  assert.equal(validateRoleName("x".repeat(81)).valid, false);
});

test("renaming a role renames it on its instructors", async () => {
  const instructors = [
    { instructor_role: "CENTRAL_TEAM", role: "CENTRAL_TEAM" },
    { role: "CENTRAL_TEAM" },
    { instructor_role: "MENTOR", role: "MENTOR" },
  ];
  const db = rolesDb(instructors);
  const result = await renameInstructorRoleName(db, "central_team", "Central Team");
  assert.equal(result.outcome, "renamed");
  assert.equal(result.moved, 2);
  assert.deepEqual(instructors.map((row) => row.instructor_role ?? row.role), ["Central Team", "Central Team", "MENTOR"]);
  assert.equal(instructors[0].role, "Central Team");
  assert.ok(!names(result.roles).includes("CENTRAL_TEAM"));
  assert.equal(result.roles.find((role) => role.name === "Central Team").count, 2);
  assert.equal((await renameInstructorRoleName(db, "Mentor", "central team")).outcome, "duplicate");
  assert.equal((await renameInstructorRoleName(db, "Nobody", "X")).outcome, "not_found");
});

test("a role in use cannot be deleted; an unused one can", async () => {
  const db = rolesDb([{ instructor_role: "MENTOR" }]);
  assert.deepEqual(await deleteInstructorRoleName(db, "MENTOR"), { outcome: "in_use", count: 1 });
  const deleted = await deleteInstructorRoleName(db, "OTHER");
  assert.equal(deleted.outcome, "deleted");
  assert.ok(!names(deleted.roles).includes("OTHER"));
  assert.ok(!names(await listInstructorRoleNames(db)).includes("OTHER"));
});

test("the import accepts a role added in Settings, and names it in the error", () => {
  const roles = [...DEFAULT_ROLE_NAMES, "NIAT OPs"];
  assert.equal(normalizeImportRole("niat ops", roles), "NIAT OPs");
  assert.equal(normalizeImportRole("niat ops"), null);
  const college = { _id: "c1", name: "Campus" };
  const row = { name: "Asha Rao", email: "asha@example.com", employee_id: "NW0000001", gender: "Female", institute: "Campus", photo_url: "https://example.com/a.jpg" };
  assert.equal(validateImportFields({ ...row, role: "NIAT OPs" }, [college], { roles }).value.role, "NIAT OPs");
  const refused = validateImportFields({ ...row, role: "Teacher" }, [college], { roles });
  assert.match(refused.errors.join(" "), /Central Team, Mentor, Other or NIAT OPs/);
});
