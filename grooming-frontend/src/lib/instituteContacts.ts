import type { College, CollegeContact } from '../types.ts';

/** Roles offered while typing; any other role can be typed too. */
export const CONTACT_ROLE_SUGGESTIONS = ['CO', 'PM', 'PMA'] as const;
export const MAX_CONTACTS = 20;

/** The week as the Mail settings show it, Monday first. 0 = Sunday … 6 = Saturday. */
export const WEEKDAYS: ReadonlyArray<{ value: number; short: string; label: string }> = [
  { value: 1, short: 'Mon', label: 'Monday' },
  { value: 2, short: 'Tue', label: 'Tuesday' },
  { value: 3, short: 'Wed', label: 'Wednesday' },
  { value: 4, short: 'Thu', label: 'Thursday' },
  { value: 5, short: 'Fri', label: 'Friday' },
  { value: 6, short: 'Sat', label: 'Saturday' },
  { value: 0, short: 'Sun', label: 'Sunday' },
];
export const DEFAULT_REMINDER_DAYS: readonly number[] = [1, 2, 3, 4, 5, 6];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ContactRow {
  role: string;
  email: string;
}

/** The institute's 6:30 pm email settings; one never set up is on, Monday to Saturday. */
export function reminderSettings(college: Pick<College, 'form_reminder'> | null | undefined): { enabled: boolean; days: number[] } {
  const stored = college?.form_reminder;
  const days = Array.isArray(stored?.days)
    ? [...new Set(stored.days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b)
    : [...DEFAULT_REMINDER_DAYS];
  return { enabled: stored?.enabled !== false, days };
}

/** "Mon–Sat", "Mon, Wed, Fri", "Every day" or "No days". */
export function describeDays(days: readonly number[]): string {
  const chosen = WEEKDAYS.filter((day) => days.includes(day.value));
  if (chosen.length === 7) return 'Every day';
  if (chosen.length === 0) return 'No days';
  const order = chosen.map((day) => WEEKDAYS.indexOf(day));
  const consecutive = order.every((position, index) => index === 0 || position === order[index - 1] + 1);
  if (consecutive && chosen.length >= 3) return `${chosen[0].short}–${chosen[chosen.length - 1].short}`;
  return chosen.map((day) => day.short).join(', ');
}

/**
 * The contact rows as typed, checked: blank rows are dropped; a row needs a
 * role and a valid email; the same role and email twice is kept once.
 */
export function cleanContactRows(rows: readonly ContactRow[]): { contacts: CollegeContact[]; error: string } {
  const contacts: CollegeContact[] = [];
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const role = row.role.trim();
    const email = row.email.trim().toLowerCase();
    if (!role && !email) continue;
    if (!role) return { contacts: [], error: `Enter a role for contact ${index + 1}.` };
    if (!EMAIL_PATTERN.test(email)) return { contacts: [], error: `Enter a valid email for contact ${index + 1}.` };
    const key = `${role.toLowerCase()}|${email}`;
    if (seen.has(key)) continue;
    seen.add(key);
    contacts.push({ role, email });
  }
  if (contacts.length > MAX_CONTACTS) return { contacts: [], error: `Add at most ${MAX_CONTACTS} contacts.` };
  return { contacts, error: '' };
}
