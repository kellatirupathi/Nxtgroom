import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  formDayTotals,
  formTotals,
  rangeLength,
  rememberDashboardInstitute,
  sortInstituteBoard,
  takeDashboardInstitute,
} from '../src/dashboardForms.ts';

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
const day = (state, extra = {}) => ({ state, reason: null, photos: 0, ...extra });
const institute = (name, forms, extra = {}) => ({
  college_id: name, name, instructors: 10, present: 5, present_percent: 50, compliant: 4, non_compliant: 1, compliance_percent: 80, forms, ...extra,
});

const rows = [
  institute('Aurora', [day('yes', { photos: 4 }), day('off'), day('missing')]),
  institute('GMRIT', [day('yes', { photos: 2 }), day('holiday'), day('yes', { photos: 6 })]),
  institute('NRI', [day('missing'), day('off'), day('no', { reason: 'WFH' })]),
];

test('a "No" counts as sent; days off and holidays are not due', () => {
  const today = formTotals(rows, 1);
  assert.deepEqual(
    { expected: today.expected, submitted: today.submitted, yes: today.yes, no: today.no, missing: today.missing, photos: today.photos, rate: today.rate },
    { expected: 3, submitted: 2, yes: 1, no: 1, missing: 1, photos: 6, rate: 66.7 },
  );
  assert.deepEqual(today.reasons, [{ reason: 'WFH', count: 1 }]);
  const all = formTotals(rows, 30);
  assert.equal(all.expected, 6);
  assert.equal(all.submitted, 4);
  assert.equal(all.photos, 12);
});

test('a range of working days skips Sundays when counting back form days', () => {
  // 2026-12-20 is a Sunday.
  const days = ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23'];
  assert.equal(rangeLength(days, 3), 3);
  assert.equal(rangeLength(days, 4), 5);
  assert.equal(rangeLength(days, 30), 6, 'never more than the history');
});

test('the chart has one bar per day something was due, oldest first', () => {
  assert.deepEqual(formDayTotals(['d1', 'd2', 'd3'], rows), [
    { day: 'd1', yes: 2, no: 0, missing: 1 },
    { day: 'd3', yes: 1, no: 1, missing: 1 },
  ]);
});

test('institutes are ranked by the chosen figure; empty figures sink either way', () => {
  const board = rows.map((row) => ({ ...row, rate: formTotals([row], 30).rate, submitted: 0, expected: 0 }));
  assert.deepEqual(sortInstituteBoard(board, 'rate', 1).map((row) => row.name), ['Aurora', 'NRI', 'GMRIT']);
  assert.deepEqual(sortInstituteBoard(board, 'rate', -1).map((row) => row.name), ['GMRIT', 'Aurora', 'NRI']);
  const withBlank = [...board, { ...board[0], name: 'Zero', college_id: 'z', rate: null }];
  assert.equal(sortInstituteBoard(withBlank, 'rate', -1).at(-1).name, 'Zero');
  assert.equal(sortInstituteBoard(withBlank, 'rate', 1).at(-1).name, 'Zero');
});

test('an institute picked on the Dashboard opens Form Responses filtered once', () => {
  const items = new Map();
  const storage = { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value), removeItem: (key) => items.delete(key) };
  rememberDashboardInstitute('Aurora', storage);
  assert.equal(takeDashboardInstitute(storage), 'Aurora');
  assert.equal(takeDashboardInstitute(storage), '', 'read once');
  assert.ok(read('components/FormResponsesSection.tsx').includes("useState<Filters>(() => ({ ...NO_FILTERS, institute: takeDashboardInstitute() }))"));
  const dashboard = read('components/Dashboard.tsx');
  assert.match(dashboard, /rememberDashboardInstitute\(name\);\s*onNavigate\('form-responses'\);/);
  assert.ok(dashboard.includes('const instituteRows = data.institute_rows ?? [];'), 'an older server without form figures still shows the page');
});
