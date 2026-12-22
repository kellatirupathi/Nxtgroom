import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { helpDocsFor, isHelpPath, pickHelpDoc } from '../src/lib/help.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('Help opens at /help, with every guide for admins and the campus guides for everyone else', () => {
  assert.equal(isHelpPath('/help'), true);
  assert.equal(isHelpPath('/help/'), true);
  assert.equal(isHelpPath('/help-desk'), false);

  assert.deepEqual(helpDocsFor(true).map((doc) => doc.key), ['user', 'campus', 'tablet']);
  assert.deepEqual(helpDocsFor(false).map((doc) => doc.key), ['campus', 'tablet']);

  const boaDocs = helpDocsFor(false);
  assert.equal(pickHelpDoc('tablet', boaDocs).key, 'tablet');
  assert.equal(pickHelpDoc('user', boaDocs).key, 'campus', 'a BOA asking for the admin manual gets the campus one');
  assert.equal(pickHelpDoc(null, helpDocsFor(true)).key, 'user');
});

test('the manuals in the site are the same files as the GitHub Pages ones', () => {
  const pairs = [
    ['src/help/user-manual.html', '../index.html'],
    ['src/help/campus-manual.html', '../campus-user-manual.html'],
    ['src/help/tablet-setup.html', '../tablet-setup-guide.html'],
  ];
  for (const [site, pages] of pairs) {
    assert.equal(read(site), read(pages), `${site} differs from ${pages}: copy the updated manual into both`);
  }
});

test('Help is drawn on its own, before the app and its sign-in', () => {
  const main = read('src/main.tsx');
  assert.match(main, /isHelpPath\(\) \?/);
  assert.match(main, /lazy\(\(\) => import\('\.\/components\/HelpPage'\)\)/);
});

test('the top bar has search, notifications, help and the account menu, on laptops and desktops', () => {
  const bar = read('src/components/TopBar.tsx');
  assert.match(bar, /className="hidden h-14 shrink-0 items-center[^"]*lg:flex"/);
  for (const piece of ['<PageSearch ', '<NotificationBell ', 'onClick={openHelp}', '<AccountMenu ']) {
    assert.ok(bar.includes(piece), `the bar is missing ${piece}`);
  }
  assert.match(bar, /\(event\.ctrlKey \|\| event\.metaKey\) && event\.key\.toLowerCase\(\) === 'k'/, 'Ctrl K opens the search');

  const app = read('src/App.tsx');
  assert.match(app, /<TopBar\s/);
  assert.match(app, /md:px-6 lg:hidden">/, 'the BOA Help Desk strip gives way to the top bar on wide screens');
  assert.match(read('src/components/MorePage.tsx'), /label: 'Manuals and setup guides'[^}]*onSelect: openHelp/);
});

import { escalationNotice, replyNotices, sortNotices, ticketNotices, timeAgo } from '../src/lib/notifications.ts';
import { deviceLabel, initialsOf, signedInLabel } from '../src/lib/signInInfo.ts';
import { tabForPath } from '../src/routes.ts';

const ticket = (over) => ({
  _id: 't1', code: 'FT-0001', subject: 'Camera not opening', college_name: 'Alard University', status: 'open',
  created_at: '2026-12-22T09:00:00.000Z', last_message_at: '2026-12-22T09:00:00.000Z', last_message_by: 'requester', ...over,
});

test('notifications: new tickets for admins, support replies for a BOA, one line for the week’s escalations', () => {
  const [newTicket] = ticketNotices([ticket()]);
  assert.equal(newTicket.title, 'New support ticket FT-0001');
  assert.equal(newTicket.detail, 'Camera not opening · Alard University');
  assert.deepEqual(newTicket.target, { path: '/support/t1' });

  const replies = replyNotices([
    ticket({ _id: 'a', last_message_by: 'support', last_message_at: '2026-12-22T10:00:00.000Z' }),
    ticket({ _id: 'b', last_message_by: 'requester' }),
    ticket({ _id: 'c', last_message_by: 'support', status: 'resolved' }),
  ]);
  assert.deepEqual(replies.map((notice) => notice.key), ['reply-a-2026-12-22T10:00:00.000Z'], 'a new reply gets a new key, so it is unread again');
  assert.deepEqual(replies[0].target, { path: '/help-desk/a' });

  const rows = ['A', 'B', 'A', 'C', 'D'].map((id) => ({ instructor_id: id, name: `Person ${id}` }));
  const escalations = escalationNotice(rows, '2026-12-23');
  assert.equal(escalations.title, '4 instructors escalated this week');
  assert.match(escalations.detail, /^Person A, Person B, Person C and 1 more\./);
  assert.equal(escalations.key, 'escalations-2026-12-21-4');
  assert.equal(escalationNotice([], '2026-12-23'), null);

  const sorted = sortNotices([newTicket, escalations, replies[0]]);
  assert.deepEqual(sorted.map((notice) => notice.kind), ['escalations', 'reply', 'ticket']);
});

test('notification times read like "24m ago"', () => {
  const now = Date.parse('2026-12-22T12:00:00.000Z');
  assert.equal(timeAgo('2026-12-22T11:59:30.000Z', now), 'just now');
  assert.equal(timeAgo('2026-12-22T11:36:00.000Z', now), '24m ago');
  assert.equal(timeAgo('2026-12-22T07:00:00.000Z', now), '5h ago');
  assert.equal(timeAgo('2026-12-19T12:00:00.000Z', now), '3d ago');
  assert.equal(timeAgo(null, now), 'This week');
  assert.equal(tabForPath('/notifications'), 'notifications');
});

test('the profile menu foot: when and where you signed in, and your initials', () => {
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
  assert.equal(deviceLabel(chrome), 'Chrome on Windows');
  assert.equal(deviceLabel(`${chrome} Edg/131.0`), 'Edge on Windows');
  assert.equal(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1'), 'Safari on iPhone');
  assert.equal(deviceLabel('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'), 'Chrome on Android');

  const now = new Date(2026, 11, 22, 16, 0).getTime();
  assert.equal(signedInLabel(new Date(2026, 11, 22, 10, 43).getTime(), now), 'Signed in today, 10:43 am');
  assert.equal(signedInLabel(new Date(2026, 11, 21, 18, 5).getTime(), now), 'Signed in yesterday, 6:05 pm');
  assert.equal(signedInLabel(new Date(2026, 11, 18, 0, 9).getTime(), now), 'Signed in 18 Dec, 12:09 am');

  assert.equal(initialsOf('tirupathirao.kella@nxtwave.in'), 'TK');
  assert.equal(initialsOf('admin@nxtwave.com'), 'A');
  assert.equal(initialsOf(null), 'A');
});

test('Profile and Change password open a Profile page, not a pop-up', () => {
  assert.equal(tabForPath('/profile'), 'profile');
  assert.equal(tabForPath('/profile/password'), 'change-password');
  const app = read('src/App.tsx');
  assert.match(app, /onOpenProfile=\{\(\) => navigate\('profile'\)\}/);
  assert.match(app, /onOpenChangePassword=\{\(\) => navigate\('change-password'\)\}/);
  assert.match(app, /\(viewTab === 'profile' \|\| viewTab === 'change-password'\) && \(/);
  assert.doesNotMatch(app, /ProfileModal|ChangePasswordModal/);
  const page = read('src/components/ProfilePage.tsx');
  assert.match(page, /apiJson\('\/api\/v2\/auth\/change-password'/);
  assert.match(page, /minLength=\{12\}/, 'the 12-character minimum is kept');
  assert.match(page, /aria-label="Profile sections"/, 'a left menu with the two parts');
  assert.match(page, /section === 'profile' && \(/);
  assert.match(page, /section === 'change-password' && \(/);
});
