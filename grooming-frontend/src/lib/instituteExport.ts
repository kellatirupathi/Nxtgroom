// The Institutes page export: the rows on screen (after its filters and
// sort), with each institute's public form link.
import { csvCell, pickColumns } from '../attendanceExport.ts';
import type { DashboardInstitute } from '../types.ts';
import type { FormLink } from './instituteForm.ts';

function percent(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${value}%` : '';
}

interface LinkContext {
  links: ReadonlyMap<string, FormLink>;
  origin: string;
}

const COLUMNS: ReadonlyArray<[string, (row: DashboardInstitute, context: LinkContext) => unknown]> = [
    ['Institute', (row) => row.name],
    ['Present', (row) => row.present],
    ['Expected', (row) => row.expected],
    ['Present %', (row) => percent(row.present_percent)],
    ['Compliance %', (row) => percent(row.compliance_percent)],
    ['Compliant', (row) => row.compliant],
    ['Non-compliant', (row) => row.non_compliant],
    ['Instructors', (row) => row.instructors],
    ['Faces enrolled', (row) => row.enrolled],
    ['Faces enrolled %', (row) => percent(row.enrolled_percent)],
    ['Low enrolment', (row) => (row.low_enrolment ? 'Yes' : 'No')],
    ['Form link', (row, { links, origin }) => {
      const link = links.get(row.college_id);
      return link ? `${origin}${link.path}` : '';
    }],
];

/** Every column the Institutes export can hold, in order. */
export const INSTITUTE_EXPORT_COLUMNS: ReadonlyArray<string> = COLUMNS.map(([title]) => title);

export function instituteCsv(
  rows: DashboardInstitute[],
  links: ReadonlyMap<string, FormLink>,
  origin: string,
  columns?: ReadonlyArray<string>,
): string {
  const picked = pickColumns(COLUMNS, columns);
  const header = picked.map(([title]) => csvCell(title)).join(',');
  const lines = rows.map((row) => picked.map(([, read]) => csvCell(read(row, { links, origin }))).join(','));
  return [header, ...lines].join('\r\n');
}

export function instituteExportFileName(from: string, to: string): string {
  if (!from && !to) return 'institutes-all.csv';
  return !to || from === to ? `institutes-${from}.csv` : `institutes-${from}_to_${to}.csv`;
}
