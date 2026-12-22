import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  calendarDays,
  dayBefore,
  peopleCount,
  peopleProgress,
  peopleRows,
  shiftMonth,
  displayDate,
  formPagePath,
  cleanExportName,
  FORM_EXPORT_COLUMNS,
  formResponsesCsv,
  formResponsesFileName,
  formResponsesTable,
  thisMonthRange,
  FORM_MAX_PHOTOS,
  FORM_PHOTO_ACCEPT,
  importRowsFromCsv,
  isHeicPhoto,
  looksLikePhoto,
  importTemplateCsv,
  keyFromUrlDate,
  longDate,
  uploadBatches,
  urlDateFromKey,
} from '../src/lib/instituteForm.ts';
import { pathForTab, publicFormFromLocation, tabForPath, TABS } from '../src/routes.ts';

const source = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the form address writes its date as DD_MM_YYYY', () => {
  assert.equal(urlDateFromKey('2026-11-23'), '23_11_2026');
  assert.equal(keyFromUrlDate('23_11_2026'), '2026-11-23');
  assert.equal(keyFromUrlDate('31_02_2026'), null);
  assert.equal(keyFromUrlDate('2026-11-23'), null);
  assert.equal(formPagePath('aurora-university', 'abcdefghijklmnopqrstuvwx'), '/form/aurora-university/abcdefghijklmnopqrstuvwx');
  assert.equal(formPagePath('aurora-university', 'abcdefghijklmnopqrstuvwx', '2026-11-22'), '/form/aurora-university/abcdefghijklmnopqrstuvwx/22_11_2026');
  assert.equal(displayDate('2026-11-23'), '23-11-2026');
  assert.equal(longDate('2026-11-23'), '23 Nov 2026');
});

test('a public form link opens today, a given day, or flags an impossible date', () => {
  assert.deepEqual(publicFormFromLocation('/form/aurora-university/abcdefghijklmnopqrstuvwx'), {
    slug: 'aurora-university', token: 'abcdefghijklmnopqrstuvwx', date: null,
  });
  assert.deepEqual(publicFormFromLocation('/form/aurora-university/abcdefghijklmnopqrstuvwx/22_11_2026/'), {
    slug: 'aurora-university', token: 'abcdefghijklmnopqrstuvwx', date: '2026-11-22',
  });
  assert.equal(publicFormFromLocation('/form/aurora-university/abcdefghijklmnopqrstuvwx/31_02_2026').date, 'invalid');
  assert.equal(publicFormFromLocation('/form/aurora-university/short'), null);
  assert.equal(publicFormFromLocation('/dashboard'), null);
});

test('Form Responses is its own admin page, in the sidebar below Users and not in Settings', () => {
  assert.equal(pathForTab(TABS.FORM_RESPONSES), '/form-responses');
  assert.equal(tabForPath('/form-responses'), 'form-responses');
  assert.equal(tabForPath('/settings/responses'), 'form-responses', 'the old address still opens it');
  const app = source('App.tsx');
  assert.match(app, /const ADMIN_TABS = new Set\(\[[^\]]*'form-responses'[^\]]*\]\)/);
  assert.match(app, /viewTab === 'form-responses' && canOpen\('form-responses'\)/);
  const sidebar = source('components/Sidebar.tsx');
  const nav = sidebar.slice(sidebar.indexOf('<nav'), sidebar.indexOf('</nav>'));
  assert.ok(nav.indexOf("navigate('form-responses')") > nav.indexOf("navigate('boa-management')"), 'listed after Users');
  assert.ok(!source('components/SettingsPage.tsx').includes('FormResponses'), 'Settings no longer has the section');
  assert.match(source('components/MorePage.tsx'), /navigate\('form-responses'\)/);
});

test('a Google Form sheet is read by its column titles, wherever they are', () => {
  const csv = [
    'Timestamp,Email Address,Date,Photo Submission Status,University Name,Grooming Picture,Submitted By,Reason for Non Submission',
    '23/11/2026 10:04:31,a@b.c,23/11/2026,Yes,Aurora University,"https://drive.google.com/open?id=1, https://drive.google.com/open?id=2",Ravi,',
    '23/11/2026 18:00:00,a@b.c,23/11/2026,No,GMRIT,,Sita,University Holiday',
  ].join('\n');
  const { rows, error } = importRowsFromCsv(csv);
  assert.equal(error, undefined);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    row: 2,
    date: '23/11/2026',
    status: 'Yes',
    university: 'Aurora University',
    picture: 'https://drive.google.com/open?id=1, https://drive.google.com/open?id=2',
    submitted_by: 'Ravi',
    reason: '',
    timestamp: '23/11/2026 10:04:31',
  });
  assert.equal(rows[1].reason, 'University Holiday');
});

test('a sheet without the required columns is refused before anything is sent', () => {
  assert.match(importRowsFromCsv('Date,Status\n23/11/2026,Yes').error, /University Name, Submitted By/);
  assert.match(importRowsFromCsv('Date,Status,University Name,Submitted By').error, /no rows/);
  const template = importRowsFromCsv(importTemplateCsv());
  assert.equal(template.error, undefined, 'the template itself imports');
  assert.equal(template.rows.length, 2);
});

test('export has one row per response with its pictures and type', () => {
  const csv = formResponsesCsv([{
    _id: 'r1',
    college_id: 'c1',
    college_name: 'Aurora University',
    form_date: '2026-11-23',
    status: 'yes',
    submitted_by: 'Ravi',
    reason: null,
    reason_other: '',
    reason_label: '',
    photos: [{ id: 'p1', url: 'https://r2.example/p1', thumb_url: null }],
    photo_links: ['https://drive.google.com/open?id=9'],
    source: 'manual',
    submitted_at: '2026-11-23T04:34:31.000Z',
    updated_at: '2026-11-23T04:34:31.000Z',
    edit_count: 0,
  }]);
  const [header, row] = csv.split('\r\n');
  assert.equal(header, 'Date,University Name,Photo Submission Status,Appearance Picture,Photos,People Identified,Unknown People,Submitted By,Reason for Non Submission,Type,Submitted At,Last Updated');
  assert.match(row, /^23-11-2026,Aurora University,Yes,"https:\/\/r2\.example\/p1 , https:\/\/drive\.google\.com\/open\?id=9",2,,0,Ravi,,Manual,"23 Nov 2026, 10:04 am",/);
  assert.equal(formResponsesFileName('2026-11-01', '2026-11-23'), 'form-responses-2026-11-01_to_2026-11-23.csv');
  assert.equal(formResponsesFileName('', ''), 'form-responses-all.csv');
});

test('the Export dialog: chosen columns only, in order; a safe file name; this month', () => {
  const response = {
    _id: 'r1', college_id: 'c1', college_name: 'Aurora University', form_date: '2026-11-23', status: 'yes',
    submitted_by: 'Ravi', reason: null, reason_other: '', reason_label: '',
    photos: [{ id: 'p1', url: 'https://r2.example/p1', thumb_url: null }], photo_links: [],
    source: 'manual', submitted_at: '2026-11-23T04:34:31.000Z', updated_at: '2026-11-23T04:34:31.000Z', edit_count: 0,
  };
  assert.equal(FORM_EXPORT_COLUMNS.length, 12);
  assert.deepEqual(formResponsesTable([response], ['Submitted By', 'Date', 'Photos']), [['Date', 'Photos', 'Submitted By'], ['23-11-2026', 1, 'Ravi']]);
  assert.equal(formResponsesCsv([response], ['University Name', 'Type']), 'University Name,Type\r\nAurora University,Manual');
  assert.equal(formResponsesTable([response])[0].length, 12, 'every column when none are chosen');
  assert.equal(cleanExportName('  Nov/Dec: report?.csv '), 'Nov Dec report');
  assert.equal(cleanExportName('   '), '');
  assert.equal(cleanExportName('x'.repeat(150)).length, 100);
  assert.deepEqual(thisMonthRange('2026-12-08'), { from: '2026-12-01', to: '2026-12-08' });
});

test('an export links each picture by its permanent link on the API, and keeps sheet links as they are', () => {
  const response = {
    _id: 'r1', college_id: 'c1', college_name: 'Aurora University', form_date: '2026-11-23', status: 'yes',
    submitted_by: 'Ravi', reason: null, reason_other: '', reason_label: '',
    photos: [
      { id: 'p1', share_path: '/api/v2/forms/photos/r1/p1/abc', url: 'https://r2.example/p1?X-Amz-Expires=604800', thumb_url: null },
      { id: 'p2', url: 'https://r2.example/p2', thumb_url: null },
    ],
    photo_links: ['https://drive.google.com/open?id=9'],
    source: 'automatic', submitted_at: '2026-11-23T04:34:31.000Z', updated_at: '2026-11-23T04:34:31.000Z', edit_count: 0,
  };
  const [, row] = formResponsesTable([response], ['Appearance Picture'], { linkBase: 'https://api.example.com/' });
  assert.deepEqual(row, ['https://api.example.com/api/v2/forms/photos/r1/p1/abc , https://r2.example/p2 , https://drive.google.com/open?id=9']);

  // With the bucket's public address set, the public Cloudflare link comes first.
  response.photos[0].public_url = 'https://pub-1.r2.dev/forms/c1/2026-11-23/p1.jpg';
  const [, publicRow] = formResponsesTable([response], ['Appearance Picture'], { linkBase: 'https://api.example.com' });
  assert.deepEqual(publicRow, ['https://pub-1.r2.dev/forms/c1/2026-11-23/p1.jpg , https://r2.example/p2 , https://drive.google.com/open?id=9']);
});

test('pages: at most seven page buttons, with gaps', async () => {
  const { pageSlots } = await import('../src/lib/pagination.ts');
  assert.deepEqual(pageSlots(1, 1), [1]);
  assert.deepEqual(pageSlots(2, 7), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(pageSlots(1, 20), [1, 2, 3, 4, 5, 'gap-end', 20]);
  assert.deepEqual(pageSlots(10, 20), [1, 'gap-start', 9, 10, 11, 'gap-end', 20]);
  assert.deepEqual(pageSlots(19, 20), [1, 'gap-start', 16, 17, 18, 19, 20]);
});

test('Settings is opened from the profile menu in the top bar, not the sidebar list', () => {
  const sidebar = source('components/Sidebar.tsx');
  const nav = sidebar.slice(sidebar.indexOf('<nav'), sidebar.indexOf('</nav>'));
  assert.ok(!nav.includes("navigate('settings')"), 'the main list has no Settings entry');
  assert.ok(!sidebar.includes('role="menu"'), 'the profile menu moved out of the sidebar');
  const topBar = source('components/TopBar.tsx');
  const menu = topBar.slice(topBar.indexOf('<div role="menu"'));
  assert.match(menu, /\{canOpen\('settings'\) && \(/);
  assert.match(menu, /navigate\('settings'\)/);
});

test('the public form is shown before sign-in and admin screens use the compact size', () => {
  const app = source('App.tsx');
  assert.ok(app.indexOf('if (publicForm)') < app.indexOf('if (!session.token)'), 'no sign-in is needed for the form');
  assert.match(app, /root\.classList\.toggle\('compact-ui', shellShown\)/, 'every page, Attendance too, so the sidebar keeps one width');
  assert.match(source('components/AttendanceScreen.tsx'), /root\.classList\.toggle\('camera-full-screen', fullScreen\.active\)/, 'the full-screen camera keeps the normal size');
  assert.match(source('index.css'), /html\.compact-ui:not\(\.camera-full-screen\) \{\s*font-size: clamp\(13px, calc\(0\.52vw \+ 5px\), 16px\);/);
});

test('the calendar shows whole weeks from Monday, with the edges from the next and previous months', () => {
  const november = calendarDays(2026, 11);
  assert.equal(november.length, 42, 'November 2026 starts on a Sunday, so it needs six weeks');
  assert.deepEqual(november[0], { key: '2026-10-26', day: 26, inMonth: false });
  assert.deepEqual(november[6], { key: '2026-11-01', day: 1, inMonth: true });
  assert.deepEqual(november.at(-1), { key: '2026-12-06', day: 6, inMonth: false });
  const february = calendarDays(2027, 2);
  assert.equal(february.length, 28, 'February 2027 starts on a Monday and fits four weeks');
  assert.equal(february[0].key, '2027-02-01');
  assert.deepEqual(shiftMonth(2026, 12, 1), { year: 2027, month: 1 });
  assert.deepEqual(shiftMonth(2026, 1, -1), { year: 2025, month: 12 });
  assert.equal(dayBefore('2026-03-01'), '2026-02-28');
});

test('the form has no logo or password note, its own calendar, and the picture question from the start', () => {
  const page = source('components/PublicFormPage.tsx');
  assert.ok(!page.includes('/logo.png'), 'no logo at the top');
  assert.ok(!page.includes('>NxtTrack<'), 'no NxtTrack name at the top');
  assert.ok(!page.includes('Never submit passwords'), 'no password note');
  assert.ok(!page.includes('type="date"'), 'not the browser date box');
  assert.match(page, /<FormDatePicker/);
  assert.match(page, /\{draft\.status !== 'no' && \(\s*<Card id="question-photos"/);
  assert.match(page, /<QuestionTitle required>Appearance Picture<\/QuestionTitle>/);
  assert.ok(!page.includes('Grooming'), 'the form says Appearance, not Grooming');
  assert.ok(!page.includes('question-people') && !page.includes('People in the Photos'), 'no People in the Photos section: photos only');
  assert.match(page, /const EMPTY_DRAFT: Draft = \{ status: 'yes',/, 'Yes is chosen when the form opens');
  const order = ['id="question-university"', 'id="question-photos"', 'id="question-reason"', 'id="question-submitted_by"'].map((piece) => page.indexOf(piece));
  assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), 'University, Picture or Reason, then Submitted By');
  const picker = source('components/FormDatePicker.tsx');
  assert.match(picker, /const unavailable = day\.key > today \|\| day\.key < min;/);
  assert.ok(!picker.includes('Yesterday') && !picker.includes('>\n              Today'), 'no Today / Yesterday buttons');
});

test('people across the photos: each named person once, A-Z, then the unnamed', () => {
  const person = (id, instructorId, name, employeeId) => ({ id, instructor_id: instructorId, name, employee_id: employeeId, source: instructorId ? 'label' : 'none', box: null, crop_url: `https://x/${id}` });
  const photos = [
    { id: 'a', url: null, thumb_url: null, people: [person('p1', 'i2', 'Sita Devi', 'NW2'), person('p2', null, null, null)] },
    { id: 'b', url: null, thumb_url: null, people: [person('p3', 'i1', 'Ravi Kumar', 'NW1'), person('p4', 'i2', 'Sita Devi', 'NW2')] },
  ];
  const rows = peopleRows(photos);
  assert.deepEqual(rows.map((row) => [row.label, row.employee_id]), [
    ['Ravi Kumar', 'NW1'],
    ['Sita Devi', 'NW2'],
    ['Not named', null],
  ]);
  assert.deepEqual(peopleCount(photos), { identified: 2, unknown: 1 });
  assert.deepEqual(peopleCount([{ id: 'c', url: null, thumb_url: null }]), { identified: 0, unknown: 0 });
});

test('the responses page shows the Name | ID | Image table; the submitted form page does not', () => {
  const table = source('components/PeopleTable.tsx');
  const headers = [...table.matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g)].map((match) => match[1]);
  assert.deepEqual(headers, ['Name', 'ID', 'Image']);
  assert.doesNotMatch(source('components/PublicFormPage.tsx'), /PeopleTable|People in the photos/);
  const responses = source('components/FormResponsesSection.tsx');
  assert.match(responses, /\{ key: 'people', label: 'People' \}/);
  assert.match(responses, /<PeopleTable photos=\{peopleOf\.photos\}/);
});

test('the form only uploads photos: the people are found on the server afterwards and shown in Form Responses', () => {
  const page = source('components/PublicFormPage.tsx');
  assert.ok(page.includes("for (const photo of sending) body.append('photos', photo.file, photo.file.name);"));
  assert.ok(!page.includes("body.append('people'") && !page.includes("body.append('crops'"), 'no people or cut-outs are sent');
  assert.ok(!/groupPhotoReader|FormPeopleEditor|readPeople|roster/i.test(page), 'nothing is read in the browser');
  assert.ok(!page.includes('still being read'), 'Submit never waits for people');
  const responses = source('components/FormResponsesSection.tsx');
  assert.ok(responses.includes('Finding people…'));
  assert.match(responses, /setTimeout\([\s\S]*?PEOPLE_REFRESH_MS\)/, 'the page looks again until the people are found');
  assert.ok(source('components/PeopleTable.tsx').includes('could not be read. The photos are still saved.'));
});

test('the people state of a response: still being found, or could not be read', () => {
  const photos = [
    { id: 'a', url: null, thumb_url: null, people_status: 'pending', people: [] },
    { id: 'b', url: null, thumb_url: null, people_status: 'failed', people: [] },
    { id: 'c', url: null, thumb_url: null, people_status: 'done', people: [] },
    { id: 'd', url: null, thumb_url: null },
  ];
  assert.deepEqual(peopleProgress(photos), { pending: 1, failed: 1 });
  assert.deepEqual(peopleProgress([]), { pending: 0, failed: 0 });
});

test('removing a photo on the form asks first', () => {
  const page = source('components/PublicFormPage.tsx');
  assert.match(page, /title="Remove this photo\?"/);
  assert.match(page, /onRemove=\{\(\) => setRemoving\(\{ kind: 'kept', id: photo\.id \}\)\}/);
  assert.match(page, /let keep = answers\.status === 'yes' \? answers\.kept\.map\(\(photo\) => photo\.id\) : \[\];/);
  assert.match(page, /body\.append\('keep', JSON\.stringify\(keep\)\);/);
});

test('earlier days are view only: no form, no Edit response, no Submit; today works as before', () => {
  const page = source('components/PublicFormPage.tsx');
  assert.match(page, /const viewOnly = Boolean\(data && data\.date !== data\.today\);/);
  assert.match(page, /setMode\(result\.response \|\| result\.date !== result\.today \? 'summary' : 'edit'\)/);
  assert.match(page, /\{!fatal && data && mode === 'edit' && !viewOnly && \(\s*<form onSubmit=\{submit\}/);
  assert.match(page, /\{viewOnly \? \(/, 'Edit response is replaced by a note on earlier days');
  assert.match(page, /No response was sent for \{longDate\(data\.date\)\}\./);
  assert.match(page, /if \(!data \|\| viewOnly \|\| submitting \|\| preparing\) return;/);
});

test('any photo can be chosen, in any format and size, and is made small before sending', () => {
  assert.equal(looksLikePhoto({ name: 'IMG_0001.HEIC', type: '' }), true, 'a HEIC photo with no type');
  assert.equal(looksLikePhoto({ name: 'scan.tiff', type: 'application/octet-stream' }), true);
  assert.equal(looksLikePhoto({ name: 'photo', type: '' }), true, 'no type at all: opening it tells');
  assert.equal(looksLikePhoto({ name: 'group.bmp', type: 'image/bmp' }), true);
  assert.equal(looksLikePhoto({ name: 'list.pdf', type: 'application/pdf' }), false);
  assert.equal(isHeicPhoto({ name: 'IMG_0001.heic', type: '' }), true);
  assert.equal(isHeicPhoto({ name: 'a.jpg', type: 'image/heif' }), true);
  assert.equal(isHeicPhoto({ name: 'a.jpg', type: 'image/jpeg' }), false);
  for (const kind of ['image/*', '.heic', '.tiff', '.bmp', '.gif', '.avif']) assert.ok(FORM_PHOTO_ACCEPT.includes(kind), kind);

  const page = readFileSync(new URL('../src/components/PublicFormPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /accept=\{FORM_PHOTO_ACCEPT\}/);
  assert.match(page, /file\.size > FORM_MAX_ORIGINAL_BYTES/, 'large originals are allowed: they are made smaller first');
  assert.match(page, /prepared\.size > FORM_MAX_FILE_BYTES/);
  const prepare = readFileSync(new URL('../src/lib/instituteForm.ts', import.meta.url), 'utf8');
  assert.match(prepare, /fillStyle = '#ffffff'/, 'see-through photos come out white, not black');
  assert.doesNotMatch(prepare, /Choose a JPG or PNG photo/);
});

test('up to 50 photos a day, sent a few at a time so each request stays small', () => {
  assert.equal(FORM_MAX_PHOTOS, 50);
  const MB = 1024 * 1024;
  assert.deepEqual(uploadBatches([]), []);
  assert.deepEqual(uploadBatches([MB, MB, MB]), [[0, 1, 2]]);
  assert.deepEqual(uploadBatches([3 * MB, 3 * MB, 3 * MB, 1 * MB]), [[0, 1], [2, 3]], 'at most 8 MB a request');
  assert.deepEqual(uploadBatches([9.5 * MB, 1 * MB]), [[0], [1]], 'a big photo goes on its own');
  const fifty = uploadBatches(Array.from({ length: 50 }, () => 0.5 * MB));
  assert.equal(fifty.length, 5, 'at most 10 photos a request');
  assert.deepEqual(fifty.flat(), Array.from({ length: 50 }, (_, index) => index), 'every photo once, in order');

  const page = source('components/PublicFormPage.tsx');
  assert.ok(page.includes("if (index > 0) body.append('continuing', '1');"), 'later batches continue the same Submit');
  assert.ok(page.includes('Press Submit again to send the other'), 'after a failure only the rest is sent again');
  assert.ok(page.includes('`Uploading photos… ${uploaded.sent} of ${uploaded.total}`'));
});

test('photos are sent as taken: same size and quality, re-saved only when they cannot be sent as they are', () => {
  const prepare = source('lib/instituteForm.ts');
  assert.match(prepare, /if \(AS_TAKEN_TYPES\.has\(file\.type\) && file\.size <= FORM_SEND_MAX_BYTES\) return file;/, 'a JPG, PNG or WebP goes exactly as taken');
  assert.match(prepare, /const JPEG_QUALITIES = \[0\.95, 0\.92, 0\.9, 0\.85\];/, 'otherwise the highest quality that fits');
  assert.match(prepare, /const SIZE_STEPS = \[1, 0\.85, 0\.7, 0\.5\];/, 'at full size first');
  assert.ok(!/MAX_UPLOAD_DIMENSION|2048/.test(prepare), 'no shrinking to 2048 px');
});
