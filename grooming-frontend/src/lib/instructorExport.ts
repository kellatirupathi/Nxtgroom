import { csvCell, pickColumns } from '../attendanceExport.ts';
import { localDateValue } from '../attendanceFilters.ts';
import type { Instructor } from '../types.ts';

function genderLabel(gender: string | null | undefined): string {
  const value = String(gender || '').toUpperCase();
  if (value === 'MALE') return 'Male';
  if (value === 'FEMALE') return 'Female';
  return '';
}

const COLUMNS: ReadonlyArray<[string, (ins: Instructor, institute: string) => unknown]> = [
  ['Name', (ins) => ins.name],
  ['User ID', (ins) => ins.instructor_user_id],
  ['Employee ID', (ins) => ins.employee_id],
  ['Role', (ins) => ins.instructor_role || ins.role],
  ['Gender', (ins) => genderLabel(ins.gender)],
  ['Institute', (_ins, institute) => institute],
  ['Category', (ins) => ins.instructor_category],
  ['Email', (ins) => ins.email],
  ['Phone', (ins) => ins.phone_no],
  ['Face photo', (ins) => ((ins.face_count ?? 0) > 0 ? 'Yes' : 'No')],
];

/** Every column the Instructors export can hold, in order. */
export const INSTRUCTOR_EXPORT_COLUMNS: ReadonlyArray<string> = COLUMNS.map(([title]) => title);

/** The instructors as a CSV sheet, one row each, in the order given. */
export function instructorsCsv(rows: Instructor[], instituteFor: (ins: Instructor) => string, columns?: ReadonlyArray<string>): string {
  const picked = pickColumns(COLUMNS, columns);
  const header = picked.map(([title]) => csvCell(title)).join(',');
  const lines = rows.map((ins) => {
    const institute = instituteFor(ins);
    return picked.map(([, read]) => csvCell(read(ins, institute))).join(',');
  });
  return [header, ...lines].join('\r\n');
}

/** The suggested file name, without ".csv". */
export function instructorsExportName(today: Date = new Date()): string {
  return `instructors-${localDateValue(today)}`;
}
