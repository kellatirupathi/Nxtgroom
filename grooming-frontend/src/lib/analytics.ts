// The Analytics page: one data source at a time, filtered on the server, with
// day counts the page groups into months, weeks or days for its chart.
import { csvCell } from '../attendanceExport.ts';
import { roleLabel } from '../instructorImport.ts';

export type AnalyticsSource = 'checkins' | 'forms';
export type ChartLevel = 'month' | 'week' | 'date';
export const CHART_LEVELS: ChartLevel[] = ['month', 'week', 'date'];
export const ANALYTICS_EXPORT_LIMIT = 5000;
export const ANALYTICS_PAGE_SIZES = [25, 50, 100] as const;

export interface Option {
  value: string;
  label: string;
}

export interface CheckinRow {
  id: string;
  day: string;
  instructor_id: string | null;
  instructor: string;
  employee_id: string;
  institute_id: string;
  institute: string;
  role: string;
  category: string;
  gender: string;
  check_in: string | null;
  check_out: string | null;
  result: CheckinResult;
  failed_checkpoints: string[];
}

export interface FormRow {
  id: string;
  day: string;
  institute_id: string;
  institute: string;
  status: 'yes' | 'no' | 'missing';
  reason_code: string;
  reason: string;
  photos: number;
  submitted_by: string;
  source: string;
  submitted_at: string | null;
}

export type CheckinResult = 'compliant' | 'non_compliant' | 'unassessed' | 'pending' | 'error' | 'unidentified';

export interface CheckinAnalytics {
  source: 'checkins';
  from: string;
  to: string;
  total: number;
  page: number;
  page_size: number;
  summary: { check_ins: number; instructors: number; institutes: number; compliant: number; non_compliant: number; compliance_percent: number | null };
  series: { day: string; total: number; compliant: number; non_compliant: number; other: number }[];
  options: { institutes: Option[]; roles: string[]; categories: string[]; checkpoints: string[] };
  rows: CheckinRow[];
}

export interface FormAnalytics {
  source: 'forms';
  from: string;
  to: string;
  total: number;
  page: number;
  page_size: number;
  summary: { due: number; sent: number; said_no: number; missing: number; rate: number | null; photos: number };
  series: { day: string; yes: number; no: number; missing: number }[];
  options: { institutes: Option[]; reasons: Option[] };
  rows: FormRow[];
}

export type AnalyticsData = CheckinAnalytics | FormAnalytics;

// The filters each source has, in the order they are shown.
export const FILTER_KEYS: Record<AnalyticsSource, readonly string[]> = {
  checkins: ['institute', 'role', 'category', 'gender', 'result', 'checkpoint'],
  forms: ['institute', 'status', 'reason', 'photos', 'source'],
};

export const RESULT_LABELS: Record<CheckinResult, string> = {
  compliant: 'Compliant',
  non_compliant: 'Non-compliant',
  unassessed: 'Not assessed',
  pending: 'Pending AI',
  error: 'Analysis error',
  unidentified: 'Unidentified',
};

export const FORM_STATUS_LABELS: Record<FormRow['status'], string> = { yes: 'Sent', no: 'Said "No"', missing: 'Not submitted' };
export const FORM_SOURCE_LABELS: Record<string, string> = { automatic: 'Form link', manual: 'Imported' };
export const GENDER_LABELS: Record<string, string> = { MALE: 'Male', FEMALE: 'Female' };

export function roleName(role: string): string {
  return role ? roleLabel(role) : '';
}

export interface AnalyticsQuery {
  source: AnalyticsSource;
  from: string;
  to: string;
  filters: Record<string, string>;
  q: string;
  sort: string;
  dir: 'asc' | 'desc';
  page: number;
  pageSize: number;
}

export function analyticsPath(query: AnalyticsQuery): string {
  const params = new URLSearchParams();
  params.set('from', query.from);
  params.set('to', query.to);
  for (const key of FILTER_KEYS[query.source]) {
    if (query.filters[key]) params.set(key, query.filters[key]);
  }
  if (query.q.trim()) params.set('q', query.q.trim());
  if (query.sort) params.set('sort', query.sort);
  params.set('dir', query.dir);
  params.set('page', String(query.page));
  params.set('page_size', String(query.pageSize));
  return `/api/v2/analytics/${query.source}?${params.toString()}`;
}

function shiftDay(dayKey: string, days: number): string {
  const date = new Date(`${dayKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysInRange(from: string, to: string): number {
  if (!from || !to || from > to) return 0;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

// A short range opens by day, a longer one by week, a year by month.
export function defaultLevel(from: string, to: string): ChartLevel {
  const days = daysInRange(from, to);
  if (days <= 31) return 'date';
  if (days <= 120) return 'week';
  return 'month';
}

// The bucket a day falls in: its month, the Monday of its week, or itself.
export function bucketOf(dayKey: string, level: ChartLevel): string {
  if (level === 'month') return dayKey.slice(0, 7);
  if (level === 'week') {
    const weekday = new Date(`${dayKey}T00:00:00Z`).getUTCDay();
    return shiftDay(dayKey, -((weekday + 6) % 7));
  }
  return dayKey;
}

const MONTH = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

export function bucketLabel(bucket: string, level: ChartLevel): string {
  if (level === 'month') return MONTH.format(new Date(`${bucket}-01T00:00:00Z`));
  const label = DAY.format(new Date(`${bucket}T00:00:00Z`));
  return level === 'week' ? `Week of ${label}` : label;
}

// Adds up the day counts of each bucket, oldest first.
export function groupSeries<T extends { day: string }>(series: readonly T[], level: ChartLevel, keys: readonly string[]) {
  const buckets = new Map<string, Record<string, number>>();
  for (const row of series) {
    const bucket = bucketOf(row.day, level);
    const totals = buckets.get(bucket) || Object.fromEntries(keys.map((key) => [key, 0]));
    for (const key of keys) totals[key] += Number((row as Record<string, unknown>)[key]) || 0;
    buckets.set(bucket, totals);
  }
  return [...buckets.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([bucket, values]) => ({ bucket, label: bucketLabel(bucket, level), values }));
}

const TIME = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const LONG_DAY = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function timeLabel(iso: string | null): string {
  return iso ? TIME.format(new Date(iso)) : '';
}

export function dayLabel(dayKey: string): string {
  return dayKey ? LONG_DAY.format(new Date(`${dayKey}T00:00:00Z`)) : '';
}

export function checkinCsv(rows: readonly CheckinRow[]): string {
  const header = ['Date', 'Instructor', 'Employee ID', 'Institute', 'Role', 'Category', 'Gender', 'Check-in', 'Check-out', 'Result', 'Failed checkpoints'];
  const lines = rows.map((row) => [
    row.day, row.instructor, row.employee_id, row.institute, roleName(row.role), row.category, GENDER_LABELS[row.gender] || '',
    timeLabel(row.check_in), timeLabel(row.check_out), RESULT_LABELS[row.result] || row.result, row.failed_checkpoints.join('; '),
  ].map(csvCell).join(','));
  return [header.join(','), ...lines].join('\r\n');
}

export function formCsv(rows: readonly FormRow[]): string {
  const header = ['Date', 'Institute', 'Status', 'Reason', 'Photos', 'Submitted by', 'Source', 'Submitted at'];
  const lines = rows.map((row) => [
    row.day, row.institute, FORM_STATUS_LABELS[row.status], row.reason, row.status === 'missing' ? '' : row.photos,
    row.submitted_by, FORM_SOURCE_LABELS[row.source] || '', row.submitted_at ? `${dayLabel(row.day)} ${timeLabel(row.submitted_at)}` : '',
  ].map(csvCell).join(','));
  return [header.join(','), ...lines].join('\r\n');
}
