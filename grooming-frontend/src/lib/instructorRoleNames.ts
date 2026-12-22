import { INSTRUCTOR_ROLES } from '../instructorRoles.ts';

// Settings > Config > Role names: the roles offered when adding, editing or
// importing an instructor. Each entry is { name, count } like a category.
export const ROLES_PATH = '/api/v2/settings/config/roles';
export const ROLE_NAME_MAX_LENGTH = 80;

// The role names from the server, or the built-in ones until they load.
export function roleNamesOf(rows: unknown): string[] {
  if (!Array.isArray(rows)) return [...INSTRUCTOR_ROLES];
  const names = rows.map((row) => String((row as { name?: unknown })?.name ?? '').trim()).filter(Boolean);
  return names.length ? names : [...INSTRUCTOR_ROLES];
}
