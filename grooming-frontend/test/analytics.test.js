import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  analyticsPath,
  bucketOf,
  checkinCsv,
  defaultLevel,
  formCsv,
  groupSeries,
} from '../src/lib/analytics.ts';

test('days group into months, Monday weeks, or stay as days', () => {
  assert.equal(bucketOf('2026-12-23', 'month'), '2026-12');
  assert.equal(bucketOf('2026-12-23', 'week'), '2026-12-21', 'a Wednesday falls in the week starting Monday the 21st');
  assert.equal(bucketOf('2026-12-27', 'week'), '2026-12-21', 'Sunday ends that week');
  assert.equal(bucketOf('2026-12-21', 'week'), '2026-12-21');
  assert.equal(bucketOf('2027-01-01', 'week'), '2026-12-28', 'a week can start in the year before');
  assert.equal(bucketOf('2026-12-23', 'date'), '2026-12-23');
});

test('the chart opens by day for a month, by week for a quarter, by month for longer', () => {
  assert.equal(defaultLevel('2026-11-24', '2026-12-23'), 'date');
  assert.equal(defaultLevel('2026-10-01', '2026-12-23'), 'week');
  assert.equal(defaultLevel('2026-01-01', '2026-12-23'), 'month');
});

test('grouping adds up each bucket, oldest first', () => {
  const series = [
    { day: '2026-12-01', compliant: 2, non_compliant: 1, other: 0 },
    { day: '2026-11-30', compliant: 1, non_compliant: 0, other: 1 },
    { day: '2026-12-08', compliant: 4, non_compliant: 2, other: 0 },
  ];
  const keys = ['compliant', 'non_compliant', 'other'];
  assert.deepEqual(groupSeries(series, 'month', keys).map((bucket) => [bucket.bucket, bucket.values]), [
    ['2026-11', { compliant: 1, non_compliant: 0, other: 1 }],
    ['2026-12', { compliant: 6, non_compliant: 3, other: 0 }],
  ]);
  assert.deepEqual(groupSeries(series, 'week', keys).map((bucket) => [bucket.label, bucket.values.compliant]), [
    ['Week of 30 Nov', 3],
    ['Week of 7 Dec', 4],
  ]);
});

test('the request carries only the chosen source\'s filters', () => {
  const path = analyticsPath({
    source: 'forms', from: '2026-12-01', to: '2026-12-23',
    filters: { institute: 'c1', status: 'missing', role: 'MENTOR' },
    q: ' aurora ', sort: '', dir: 'desc', page: 2, pageSize: 50,
  });
  assert.equal(path, '/api/v2/analytics/forms?from=2026-12-01&to=2026-12-23&institute=c1&status=missing&q=aurora&dir=desc&page=2&page_size=50');
});

test('the CSVs use the labels people see, and keep formulas out', () => {
  const checkins = checkinCsv([{
    id: 'a1', day: '2026-12-22', instructor_id: 'i1', instructor: '=Ravi', employee_id: 'E1', institute_id: 'c1', institute: 'Aurora, Hyd',
    role: 'MENTOR', category: 'Tech', gender: 'MALE', check_in: '2026-12-22T03:30:00.000Z', check_out: null,
    result: 'non_compliant', failed_checkpoints: ['Belt', 'ID Card'],
  }]).split('\r\n');
  assert.match(checkins[0], /^Date,Instructor,Employee ID,Institute,Role/);
  assert.match(checkins[1], /^2026-12-22,'=Ravi,E1,"Aurora, Hyd",/);
  assert.match(checkins[1], /9:00 am,,Non-compliant,Belt; ID Card$/i);
  const forms = formCsv([{ id: 'x', day: '2026-12-21', institute_id: 'c2', institute: 'GMRIT', status: 'missing', reason_code: '', reason: '', photos: 0, submitted_by: '', source: '', submitted_at: null }]).split('\r\n');
  assert.equal(forms[1], '2026-12-21,GMRIT,Not submitted,,,,,');
});

test('Analytics is a page in the sidebar, the search, the permissions and the mobile More menu', () => {
  const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');
  assert.match(read('routes.ts'), /\[TABS\.ANALYTICS\]: '\/analytics'/);
  assert.match(read('lib/pageAccess.ts'), /analytics: 'analytics'/);
  assert.match(read('App.tsx'), /viewTab === 'analytics' && canOpen\('analytics'\)/);
  assert.match(read('components/Sidebar.tsx'), /canOpen\('analytics'\)/);
  assert.match(read('components/TopBar.tsx'), /tab: 'analytics'/);
  assert.match(read('components/UserPermissionsPanel.tsx'), /analytics: 'analytics'/);
  assert.match(read('components/MorePage.tsx'), /key: 'analytics'/);
  assert.match(read('components/AnalyticsPage.tsx'), /canDo\('analytics', 'export'\)/, 'Download CSV follows the page\'s export permission');
  assert.match(read('components/AnalyticsPage.tsx'), /const \[showFilters, setShowFilters\] = useState\(false\)/, 'the filters start hidden, behind the Filters rail');
  assert.match(read('components/AnalyticsPage.tsx'), /const DEFAULT_PRESET: DatePreset = 'all_time'/, 'the page opens on All time, like Daily Records');
});
