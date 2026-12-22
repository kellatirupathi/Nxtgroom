import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { instructorsCsv, instructorsExportName, INSTRUCTOR_EXPORT_COLUMNS } from '../src/lib/instructorExport.ts';
import { attendanceCsv, ATTENDANCE_EXPORT_COLUMNS } from '../src/attendanceExport.ts';
import { instituteCsv, INSTITUTE_EXPORT_COLUMNS } from '../src/lib/instituteExport.ts';
import { dayReportCsv, dayReportNameFromUrl, DAY_REPORT_COLUMNS } from '../src/lib/dayReport.ts';
import { escalationCsv, ESCALATION_CSV_COLUMNS } from '../src/lib/escalationReport.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('the instructor sheet has one row each, with the institute and readable gender', () => {
  const rows = [
    { _id: '1', name: 'A Nivedha', role: 'INSTRUCTOR', instructor_role: 'CENTRAL_INSTRUCTOR', gender: 'FEMALE', college_id: 'c1', email: 'a@example.com', instructor_category: 'TECH', face_count: 2, instructor_user_id: 'u-1' },
    { _id: '2', name: 'Shah, "Raj"', role: 'MENTOR', gender: '', college_id: 'c2', phone_no: '+91 90000', face_count: 0 },
  ];
  const institute = (ins) => (ins.college_id === 'c1' ? 'Training Institute' : 'Alard University');
  const lines = instructorsCsv(rows, institute).split('\r\n');
  assert.equal(lines[0], 'Name,User ID,Employee ID,Role,Gender,Institute,Category,Email,Phone,Face photo');
  assert.equal(lines[1], 'A Nivedha,u-1,,CENTRAL_INSTRUCTOR,Female,Training Institute,TECH,a@example.com,,Yes');
  assert.equal(lines[2], `"Shah, ""Raj""",,,MENTOR,,Alard University,,,'+91 90000,No`, 'quotes commas, and a leading + is not run as a formula');
  assert.equal(lines.length, 3);
  assert.equal(INSTRUCTOR_EXPORT_COLUMNS.length, 10);
  assert.equal(instructorsCsv(rows, institute, ['Email', 'Name']).split('\r\n')[1], 'A Nivedha,a@example.com', 'chosen columns, in their usual order');
  assert.equal(instructorsExportName(new Date(2026, 11, 22)), 'instructors-2026-12-22');
});

test('every export keeps only the ticked columns, in their usual order', () => {
  assert.equal(attendanceCsv([{ _id: 'a', instructor_name: 'Ravi', college_name: 'Aurora' }], ['Institute', 'Instructor Name']), 'Instructor Name,Institute\r\nRavi,Aurora');
  assert.ok(ATTENDANCE_EXPORT_COLUMNS.includes('Status'));

  const institute = { college_id: 'c1', name: 'Aurora', present: 3, expected: 4, low_enrolment: false };
  assert.equal(instituteCsv([institute], new Map(), 'https://x', ['Present', 'Institute']), 'Institute,Present\r\nAurora,3');
  assert.equal(INSTITUTE_EXPORT_COLUMNS.at(-1), 'Form link');

  assert.equal(dayReportCsv([{ date: '22/12/2026', name: 'Ravi', institute: 'Aurora', check_in: '-', check_out: '-', status: 'compliant' }], ['Instructor Name']), 'Instructor Name\r\nRavi');
  assert.equal(DAY_REPORT_COLUMNS[0], 'Date');
  assert.equal(dayReportNameFromUrl('https://app.example/daily-report/22-12-2026/alard-university/abcdefghijklmnop1234'), 'daily-report-alard-university-2026-12-22');
  assert.equal(dayReportNameFromUrl('https://app.example/daily-report/22-12-2026/abcdefghijklmnop1234'), 'daily-report-2026-12-22');
  assert.equal(dayReportNameFromUrl('not a link'), 'daily-report');

  const row = { name: 'Ravi', role: 'MENTOR', institute: 'Aurora', date: '2026-12-22', weekday: 'Monday', run_day: 1, run_length: 3, check_in_status: 'non_compliant' };
  const csv = escalationCsv([row], { from: '2026-12-22', to: '2026-12-22' }, 'https://x', ['Institute', 'Instructor Name']);
  assert.equal(csv, 'Instructor Name,Institute\r\nRavi,Aurora');
  assert.equal(escalationCsv([row], { from: '2026-12-22', to: '2026-12-22' }, 'https://x').split('\r\n')[0], ESCALATION_CSV_COLUMNS.join(','), 'every column when none are chosen');
});

test('one Export pop-up everywhere: file name with .csv, Export as, columns with select-all and search, Cancel and Export', () => {
  const dialog = read('src/components/ExportDialog.tsx');
  const order = ['>File name<', '>Export as<', 'Select columns', 'aria-label="Search columns"', '>Cancel<', "'Export'"].map((piece) => dialog.indexOf(piece));
  assert.ok(order.every((at) => at > 0), 'every part is there');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in that order, top to bottom');
  assert.match(dialog, />\.csv</, 'the .csv ending shows inside the file name box');
  assert.match(dialog, /indeterminate = chosen\.length > 0 && !allChosen/, 'select-all shows a dash when only some are ticked');
  assert.match(dialog, /await onExport\(\{ fileName, columns: \[\.\.\.chosen\], format \}\)/, 'the data is fetched only when Export is pressed');

  for (const page of [
    'src/components/InstructorManagement.tsx',
    'src/components/DailyAttendanceTable.tsx',
    'src/components/InstituteAnalytics.tsx',
    'src/components/EscalationsPage.tsx',
    'src/components/DailyReportPage.tsx',
    'src/components/ReportsTab.tsx',
    'src/components/FormResponsesExportDialog.tsx',
  ]) {
    assert.match(read(page), /<ExportDialog\b/, page);
  }
});

test('Instructors and Form Responses keep their actions in one ⋮ menu', () => {
  const page = read('src/components/InstructorManagement.tsx');
  const order = ["label: 'Add instructor'", "label: 'Import'", "label: 'Export'"].map((label) => page.indexOf(label));
  assert.ok(order.every((at) => at > 0), 'Add, Import and Export are there');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'Add, then Import, then Export');
  assert.equal(page.match(/<PageActionsMenu\b/g)?.length, 2, 'on laptops and on phones');
  assert.match(page, /actions=\{pageActions\(tableInstructors\)\}/, 'exports what the table shows');
  assert.doesNotMatch(page, />\s*Add Instructor\s*</, 'the separate Add button is gone');

  const responses = read('src/components/FormResponsesSection.tsx');
  assert.match(responses, /<PageActionsMenu\s+label="Form response actions"/);
  assert.ok(responses.indexOf("label: 'Import'") < responses.indexOf("label: 'Export'"), 'Import, then Export');
  assert.doesNotMatch(responses, /aria-label="Export form responses"/, 'no separate Export button');
});

import { nextColumnSort } from '../src/lib/tableSort.ts';

test('a column name sorts top to bottom, then bottom to top, then back to the starting order', () => {
  let sort = null;
  sort = nextColumnSort(sort, 'name');
  assert.deepEqual(sort, { key: 'name', direction: 'asc' });
  sort = nextColumnSort(sort, 'name');
  assert.deepEqual(sort, { key: 'name', direction: 'desc' });
  assert.equal(nextColumnSort(sort, 'name'), null, 'a table that starts unsorted goes back to unsorted');

  const start = { key: 'form_date', direction: 'desc' };
  sort = nextColumnSort(start, 'college_name', start);
  assert.deepEqual(sort, { key: 'college_name', direction: 'asc' });
  sort = nextColumnSort(sort, 'college_name', start);
  assert.deepEqual(sort, { key: 'college_name', direction: 'desc' });
  assert.deepEqual(nextColumnSort(sort, 'college_name', start), start, 'the third click returns to newest first');

  const lowestFirst = { key: 'present_percent', direction: 'asc' };
  assert.deepEqual(nextColumnSort(lowestFirst, 'present_percent', lowestFirst), { key: 'present_percent', direction: 'desc' }, 'already top to bottom, so the first click turns it round');
});

test('headers show no sort icon until a column is sorted', () => {
  const header = read('src/components/ColumnHeader.tsx');
  assert.doesNotMatch(header, /ArrowUpDown/);
  assert.match(header, /\{sorted && <SortIcon /);
  assert.match(read('src/components/FormResponsesSection.tsx'), /nextColumnSort\(current, key, START_SORT\)/);
  assert.match(read('src/components/InstituteAnalytics.tsx'), /nextColumnSort\(asColumn\(current\), key, asColumn\(DEFAULT_INSTITUTE_SORT\)\)/);
});

test("a user's page: a header card with tabs, an Actions menu and the facts on the right", () => {
  const users = read('src/components/UserManagement.tsx');
  assert.match(users, /onClick=\{\(\) => openEdit\(row\)\}/, 'the name in the table opens the page');
  assert.match(users, /aria-label="User sections"/);
  for (const label of ["label: 'Permissions'", "label: 'Edit details'", "label: 'Password'"]) assert.ok(users.includes(label), label);
  for (const part of ["section === 'edit'", "section === 'password'", "section === 'permissions'"]) assert.ok(users.includes(part), part);
  for (const fact of ["label: 'Employee ID'", "label: 'Institute'", "label: 'Joined'"]) assert.ok(users.includes(fact), fact);
  assert.doesNotMatch(users, /triggerLabel/, 'the user page has no Actions menu');
  assert.match(users, /onClick=\{pageDelete\.onSelect\}/, 'the user page header has a Delete button');
  assert.match(users, /<UserPermissionsPanel\s+key=\{pageRow\.id\}/);
  assert.match(users, /\{showForm && !editing && \(/, 'only Add User is still a dialog');
  assert.doesNotMatch(users, /max-w-2xl flex-1/, 'the content is as wide as the header');
  for (const hint of ['Role cannot be changed after creation.', 'Used for sign-in, including Google sign-in.']) assert.ok(!users.includes(hint), hint);
});

test('permissions: a page-by-action table of checkboxes, saved together', () => {
  const panel = read('src/components/UserPermissionsPanel.tsx');
  for (const column of ["label: 'View'", "label: 'Add'", "label: 'Edit'", "label: 'Delete'", "label: 'Export'", "label: 'More'"]) assert.ok(panel.includes(column), column);
  for (const stat of ["'Pages they can open'", "'Extra pages given'", "'Actions given'"]) assert.ok(panel.includes(stat), stat);
  for (const chip of ["'Has access'", "'No access'"]) assert.ok(panel.includes(chip), chip);
  assert.match(panel, /placeholder="Search pages or paths…"/);
  assert.match(panel, /'Collapse all' : 'Expand all'/);
  assert.match(panel, /type="checkbox"/);
  assert.doesNotMatch(panel, /Toggle/, 'no switches');
  for (const gone of ['Off until you turn it on', 'Turn off a page to hide it', 'Removes the check-in']) assert.ok(!panel.includes(gone), gone);
  assert.match(panel, /actions: draft\.actions/);
  assert.doesNotMatch(panel, /Admins only/, 'every page can be given to any account');
  assert.match(panel, /: pageOn\(page\) && \(draft\.actions/, 'a page that is off shows its actions unticked');
  assert.doesNotMatch(panel, /key !== 'view' && !pageOn\(page\)\) return false/, 'actions on a page that is off can still be ticked');
  assert.match(panel, /if \(value && !\(next\.pages\[page\.key\] \?\? page\.allowed\)\)/, 'ticking an action turns its page on');
});

test('switched-off actions hide their buttons', () => {
  assert.match(read('src/components/InstituteAnalytics.tsx'), /canDo\('institutes', 'add'\) && <button/);
  assert.match(read('src/components/InstituteAnalytics.tsx'), /canDo\('institutes', 'export'\) && <button/);
  assert.match(read('src/components/InstructorManagement.tsx'), /\]\.filter\(\(action\) => canDo\('instructors'/);
  assert.match(read('src/components/DailyAttendanceTable.tsx'), /canDo\('daily-records', 'export'\) && <button/);
  assert.match(read('src/components/EscalationsPage.tsx'), /canDo\('escalations', 'export'\) && <button/);
  assert.match(read('src/components/UserManagement.tsx'), /canDo\('users', 'add'\) && <button/);
  assert.match(read('src/App.tsx'), /setDeniedActions\(currentUser\.denied_actions\)/);
});

import { installBackdropClose } from '../src/lib/backdropClose.ts';

test('a click on the dimmed area around a pop-up presses its close button', () => {
  const listeners = {};
  const doc = { addEventListener: (type, fn) => { listeners[type] = fn; }, removeEventListener: () => {} };
  installBackdropClose(doc);
  let closed = 0;
  const button = { disabled: false, click: () => { closed += 1; } };
  const overlay = { classList: { contains: (name) => name === 'modal-overlay' }, querySelector: () => button };
  const card = { classList: { contains: () => false }, querySelector: () => button };
  const tap = (down, up) => { listeners.pointerdown({ target: down }); listeners.click({ target: up }); };

  tap(overlay, overlay);
  assert.equal(closed, 1, 'pressed and released on the dimmed area');
  tap(card, card);
  assert.equal(closed, 1, 'a click inside the card leaves it open');
  tap(card, overlay);
  assert.equal(closed, 1, 'dragging out of a field does not close it');
  button.disabled = true;
  tap(overlay, overlay);
  assert.equal(closed, 1, 'a pop-up that is saving stays open');
  assert.match(read('src/main.tsx'), /installBackdropClose\(\);/);
  for (const file of ['src/components/ConfirmDialog.tsx', 'src/components/ForgotPasswordDialog.tsx']) {
    assert.match(read(file), /data-modal-dismiss/, file);
  }
});
