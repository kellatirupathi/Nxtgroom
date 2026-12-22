export const CATEGORIES_PATH = '/api/v2/settings/config/categories';
export const CATEGORY_MAX_LENGTH = 60;

export interface InstructorCategory {
  name: string;
  count: number;
}

// The same list editing serves Settings > Config > Role names.
export function namePath(base: string, name: string): string {
  return `${base}/${encodeURIComponent(name)}`;
}

export function categoryPath(name: string): string {
  return namePath(CATEGORIES_PATH, name);
}

export function cleanCategoryName(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export function nameProblem(value: string, existing: InstructorCategory[], renaming: string | undefined, noun: string, maxLength: number): string {
  const name = cleanCategoryName(value);
  if (!name) return `Enter a ${noun} name.`;
  if (name.length > maxLength) return `Use at most ${maxLength} characters.`;
  const clash = existing.some((category) => category.name !== renaming && category.name.toLowerCase() === name.toLowerCase());
  return clash ? `That ${noun} already exists.` : '';
}

export function categoryNameProblem(value: string, existing: InstructorCategory[], renaming?: string): string {
  return nameProblem(value, existing, renaming, 'category', CATEGORY_MAX_LENGTH);
}

export function categoryOptions(configured: string[], current: string | null | undefined): string[] {
  const value = String(current ?? '').trim();
  return value && !configured.includes(value) ? [...configured, value] : [...configured];
}

export function instructorsLabel(count: number): string {
  return count === 1 ? '1 instructor' : `${count} instructors`;
}

export function inUseCategories(instructors: Array<{ instructor_category?: string | null }>): string[] {
  const names = new Set<string>();
  for (const instructor of instructors) {
    const name = String(instructor.instructor_category ?? '').trim();
    if (name) names.add(name);
  }
  return [...names].sort((left, right) => left.localeCompare(right, undefined, { sensitivity: 'base' }));
}
