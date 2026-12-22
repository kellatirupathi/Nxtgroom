import { csvCell, pickColumns } from '../attendanceExport.ts';

export type DayStatus = 'compliant' | 'non_compliant' | 'pending' | 'unassessed' | 'error';

export interface DayRow {
  attendance_id: string;
  date: string;
  name: string;
  institute: string;
  status: DayStatus;
  check_in: string;
  check_out: string;
  feedback: string;
  checkout_status?: DayStatus | null;
  checkout_feedback?: string | null;
  has_checkin_photo: boolean;
  has_checkout_photo: boolean;
  checkin_report_url: string | null;
  checkout_report_url: string | null;
}

export interface DayReportResponse {
  title: string;
  date_label: string;
  window_label: string;
  institute?: string | null;
  rows: DayRow[];
}

export const DAY_STATUS_LABELS: Record<DayStatus, string> = {
  compliant: 'Compliant',
  non_compliant: 'Non-compliant',
  pending: 'Analysis in progress',
  unassessed: 'Not assessed',
  error: 'Analysis failed',
};

export const DAY_STATUS_OPTIONS = (Object.keys(DAY_STATUS_LABELS) as DayStatus[])
  .map((value) => ({ value, label: DAY_STATUS_LABELS[value] }));

export interface DayFilters {
  search?: string;
  institute?: string;
  status?: DayStatus | '';
}

export function filterDayRows(rows: DayRow[], { search = '', institute = '', status = '' }: DayFilters = {}): DayRow[] {
  const term = search.trim().toLowerCase();
  return rows.filter((row) => (
    (!term || row.name.toLowerCase().includes(term))
    && (!institute || row.institute === institute)
    && (!status || row.status === status || row.checkout_status === status)
  ));
}

export function dayInstitutes(rows: DayRow[]): string[] {
  return [...new Set(rows.map((row) => row.institute).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

const COLUMNS: ReadonlyArray<[string, (row: DayRow) => unknown]> = [
  ['Date', (row) => row.date],
  ['Instructor Name', (row) => row.name],
  ['Institute', (row) => row.institute],
  ['Check-in Time', (row) => (row.check_in === '-' ? '' : row.check_in)],
  ['Check-out Time', (row) => (row.check_out === '-' ? '' : row.check_out)],
  ['Check-in Status', (row) => DAY_STATUS_LABELS[row.status] ?? ''],
  ['Check-out Status', (row) => (row.checkout_status ? DAY_STATUS_LABELS[row.checkout_status] ?? '' : '')],
  ['Check-in Feedback', (row) => row.feedback],
  ['Check-out Feedback', (row) => row.checkout_feedback ?? ''],
  ['Check-in Report', (row) => row.checkin_report_url],
  ['Check-out Report', (row) => row.checkout_report_url],
];

/** Every column a day report export can hold, in order. */
export const DAY_REPORT_COLUMNS: ReadonlyArray<string> = COLUMNS.map(([title]) => title);

export function dayReportCsv(rows: DayRow[], columns?: ReadonlyArray<string>): string {
  const picked = pickColumns(COLUMNS, columns);
  const header = picked.map(([title]) => csvCell(title)).join(',');
  return [header, ...rows.map((row) => picked.map(([, read]) => csvCell(read(row))).join(','))].join('\r\n');
}

function fileSlug(text: string): string {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

export function dayReportFileName(dateLabel: string, institute?: string | null): string {
  const [day, month, year] = String(dateLabel).split('/');
  const campus = institute ? fileSlug(institute) : '';
  const prefix = campus ? `daily-report-${campus}` : 'daily-report';
  return year && month && day ? `${prefix}-${year}-${month}-${day}.csv` : `${prefix}.csv`;
}

/** The usual file name (without ".csv") for a report link, read from the link itself. */
export function dayReportNameFromUrl(reportUrl: string): string {
  try {
    const match = new URL(reportUrl).pathname.match(/^\/daily-report\/(\d{2})-(\d{2})-(\d{4})\/(?:([a-z0-9-]{1,80})\/)?[A-Za-z0-9_-]{16,128}\/?$/);
    if (match) return `${match[4] ? `daily-report-${match[4]}` : 'daily-report'}-${match[3]}-${match[2]}-${match[1]}`;
  } catch {
    // Not a link; fall through to the plain name.
  }
  return 'daily-report';
}

export function dayReportApiPath(reportUrl: string): string | null {
  try {
    const match = new URL(reportUrl).pathname.match(/^\/daily-report\/(\d{2}-\d{2}-\d{4})\/(?:([a-z0-9-]{1,80})\/)?([A-Za-z0-9_-]{16,128})\/?$/);
    if (!match) return null;
    return match[2] ? `/api/v2/reports/daily/${match[1]}/${match[2]}/${match[3]}` : `/api/v2/reports/daily/${match[1]}/${match[3]}`;
  } catch {
    return null;
  }
}

export function dayReportBasePath(date: string, token: string, campus?: string): string {
  return campus
    ? `/api/v2/reports/daily/${encodeURIComponent(date)}/${encodeURIComponent(campus)}/${encodeURIComponent(token)}`
    : `/api/v2/reports/daily/${encodeURIComponent(date)}/${encodeURIComponent(token)}`;
}
