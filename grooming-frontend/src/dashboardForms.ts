import type { DashboardFormDay, DashboardInstituteToday } from './types.ts';

export const DASHBOARD_INSTITUTE_KEY = 'nxttrack.dashboard.institute';

export interface FormTotals {
  /** Institute-days a form was due or sent. */
  expected: number;
  /** "Yes" and "No" answers: a "No" with a reason counts as sent. */
  submitted: number;
  yes: number;
  no: number;
  missing: number;
  photos: number;
  reasons: { reason: string; count: number }[];
  rate: number | null;
}

export function formRate(submitted: number, expected: number): number | null {
  return expected ? Math.round((submitted / expected) * 1000) / 10 : null;
}

// Totals over the last `days` days of each row's form history.
export function formTotals(rows: readonly DashboardInstituteToday[], days: number): FormTotals {
  const totals = { yes: 0, no: 0, missing: 0, photos: 0 };
  const reasons = new Map<string, number>();
  for (const row of rows) {
    for (const day of row.forms.slice(-days)) {
      if (day.state === 'yes' || day.state === 'no' || day.state === 'missing') totals[day.state] += 1;
      totals.photos += day.photos;
      if (day.state === 'no') {
        const reason = day.reason || 'No reason given';
        reasons.set(reason, (reasons.get(reason) || 0) + 1);
      }
    }
  }
  const submitted = totals.yes + totals.no;
  const expected = submitted + totals.missing;
  return {
    ...totals,
    expected,
    submitted,
    reasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason)),
    rate: formRate(submitted, expected),
  };
}

// How many of the last form days make up `workingDays` working days (Sundays not counted).
export function rangeLength(formDays: readonly string[], workingDays: number): number {
  let count = 0;
  for (let index = formDays.length - 1; index >= 0; index -= 1) {
    const [year, month, day] = formDays[index].split('-').map(Number);
    if (new Date(Date.UTC(year, month - 1, day)).getUTCDay() !== 0) count += 1;
    if (count === workingDays) return formDays.length - index;
  }
  return formDays.length;
}

export interface FormDayTotal {
  day: string;
  yes: number;
  no: number;
  missing: number;
}

// Per day, all institutes together; days nobody was due and nobody sent (Sundays, holidays) are left out.
export function formDayTotals(days: readonly string[], rows: readonly DashboardInstituteToday[]): FormDayTotal[] {
  return days
    .map((day, index) => {
      const total = { day, yes: 0, no: 0, missing: 0 };
      for (const row of rows) {
        const state = row.forms[index]?.state;
        if (state === 'yes' || state === 'no' || state === 'missing') total[state] += 1;
      }
      return total;
    })
    .filter((total) => total.yes + total.no + total.missing > 0);
}

export function todayForm(row: DashboardInstituteToday): DashboardFormDay {
  return row.forms.at(-1) ?? { state: 'off', reason: null, photos: 0 };
}

export type InstituteMetric = 'rate' | 'present_percent' | 'compliance_percent';

export interface InstituteBoardRow extends DashboardInstituteToday {
  rate: number | null;
  submitted: number;
  expected: number;
}

// Ranked by one figure; institutes with no figure (nothing due, nobody analysed) stay at the bottom.
export function sortInstituteBoard(
  rows: readonly InstituteBoardRow[],
  key: InstituteMetric,
  direction: 1 | -1,
): InstituteBoardRow[] {
  return [...rows].sort((left, right) => {
    const a = left[key];
    const b = right[key];
    if (a === null || b === null) return a === b ? left.name.localeCompare(right.name) : a === null ? 1 : -1;
    return (a - b) * direction || left.name.localeCompare(right.name);
  });
}

// The Dashboard hands one institute to Form Responses, which reads it once.
export function rememberDashboardInstitute(name: string, storage: Pick<Storage, 'setItem'> = sessionStorage) {
  try {
    storage.setItem(DASHBOARD_INSTITUTE_KEY, name);
  } catch {
    // Storage can be off; the page then opens unfiltered.
  }
}

export function takeDashboardInstitute(storage: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): string {
  try {
    const name = storage.getItem(DASHBOARD_INSTITUTE_KEY) || '';
    storage.removeItem(DASHBOARD_INSTITUTE_KEY);
    return name;
  } catch {
    return '';
  }
}
