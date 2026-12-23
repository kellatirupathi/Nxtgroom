import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  checkNewTicket,
  domToRichDoc,
  publicSupportFromLocation,
  publicTicketPath,
  richDocIsEmpty,
  richDocToText,
  safeLink,
  statusStep,
  ticketRouteFromPath,
} from '../src/lib/supportTickets.ts';
import { pathForTab, tabForPath, TABS } from '../src/routes.ts';

// A tiny stand-in for the editor's DOM.
const text = (value) => ({ nodeType: 3, nodeName: '#text', textContent: value, childNodes: [] });
const el = (tag, kids = [], attrs = {}, style) => ({
  nodeType: 1,
  nodeName: tag.toUpperCase(),
  textContent: null,
  childNodes: kids,
  getAttribute: (name) => attrs[name] ?? null,
  style,
});

test('the editor content is read as paragraphs and lists with marks', () => {
  const root = el('div', [
    text('Hello '),
    el('b', [text('bold '), el('i', [text('both')])]),
    el('div', [text('Second line')]),
    el('div', [el('br')]),
    el('ul', [el('li', [text('one')]), el('li', [text('two '), el('u', [text('under')])]), el('li', [el('br')])]),
    el('ol', [el('li', [text('first'), el('ol', [el('li', [text('nested')])])])]),
    el('div', [el('span', [text('styled')], {}, { fontWeight: '700', textDecoration: 'line-through' })]),
  ]);
  assert.deepEqual(domToRichDoc(root), [
    { type: 'p', c: [{ t: 'Hello ' }, { t: 'bold ', b: true }, { t: 'both', b: true, i: true }] },
    { type: 'p', c: [{ t: 'Second line' }] },
    { type: 'p', c: [] },
    { type: 'ul', items: [[{ t: 'one' }], [{ t: 'two ' }, { t: 'under', u: true }]] },
    { type: 'ol', items: [[{ t: 'first' }], [{ t: 'nested' }]] },
    { type: 'p', c: [{ t: 'styled', b: true, s: true }] },
  ]);
});

test('only safe links are kept, and scripts and images are skipped', () => {
  const root = el('div', [
    el('a', [text('site')], { href: 'example.com/help' }),
    el('a', [text('bad')], { href: 'javascript:alert(1)' }),
    el('script', [text('alert(1)')]),
    el('img', [], { src: 'x' }),
  ]);
  assert.deepEqual(domToRichDoc(root), [
    { type: 'p', c: [{ t: 'site', href: 'https://example.com/help' }, { t: 'bad' }] },
  ]);
  assert.equal(safeLink('help@nxtwave.in'), 'mailto:help@nxtwave.in');
  assert.equal(safeLink('http://a.test/x'), 'http://a.test/x');
  assert.equal(safeLink('data:text/html,hi'), null);
  assert.equal(safeLink('https://a.test/"onmouseover'), null);
  assert.equal(safeLink('  '), null);
});

test('a document reads as plain text, and empty documents are spotted', () => {
  const doc = [
    { type: 'p', c: [{ t: 'Intro' }] },
    { type: 'ol', items: [[{ t: 'a' }], [{ t: 'b' }]] },
    { type: 'ul', items: [[{ t: 'c' }]] },
  ];
  assert.equal(richDocToText(doc), 'Intro\n1. a\n2. b\n• c');
  assert.equal(richDocIsEmpty([{ type: 'p', c: [{ t: '  ' }] }, { type: 'p', c: [] }]), true);
  assert.equal(richDocIsEmpty(doc), false);
});

test('a new ticket is checked like the server checks it', () => {
  const body = [{ type: 'p', c: [{ t: 'Camera does not open' }] }];
  const good = { name: 'Asha', mobile: '+91 98765 43210', email: 'asha@college.edu', subject: 'Camera', body };
  assert.deepEqual(checkNewTicket(good), {});
  const errors = checkNewTicket({ name: ' ', mobile: '12345', email: 'nope', subject: 'x'.repeat(151), body: [] });
  assert.deepEqual(Object.keys(errors).sort(), ['body', 'email', 'mobile', 'name', 'subject']);
  assert.match(errors.mobile, /10 to 15 digits/);
});

test('help desk and support addresses open the right view', () => {
  assert.deepEqual(ticketRouteFromPath('/help-desk', '/help-desk'), { view: 'list' });
  assert.deepEqual(ticketRouteFromPath('/help-desk/new', '/help-desk'), { view: 'new' });
  assert.deepEqual(ticketRouteFromPath('/help-desk/abc_123/', '/help-desk'), { view: 'ticket', id: 'abc_123' });
  assert.deepEqual(ticketRouteFromPath('/support/new', '/support'), { view: 'ticket', id: 'new' });
  assert.deepEqual(ticketRouteFromPath('/support/a/b', '/support'), { view: 'list' });

  assert.equal(pathForTab(TABS.HELP_DESK), '/help-desk');
  assert.equal(pathForTab(TABS.SUPPORT), '/support');
  assert.equal(tabForPath('/help-desk/new'), TABS.HELP_DESK);
  assert.equal(tabForPath('/help-desk/t1'), TABS.HELP_DESK);
  assert.equal(tabForPath('/support/t1'), TABS.SUPPORT);
});

test('the public support form and ticket links are recognised', () => {
  const token = 'A'.repeat(32);
  assert.deepEqual(publicSupportFromLocation('/support-form'), { view: 'form' });
  assert.deepEqual(publicSupportFromLocation('/support-form/'), { view: 'form' });
  assert.deepEqual(publicSupportFromLocation(publicTicketPath(token)), { view: 'ticket', token });
  assert.equal(publicSupportFromLocation('/support-form/ticket/short'), null);
  assert.equal(publicSupportFromLocation('/support'), null);
  assert.deepEqual([statusStep('open'), statusStep('in_progress'), statusStep('resolved')], [0, 1, 2]);
});

test('the ticket status updates by itself: starting a reply means In progress, sending it resolves the ticket', () => {
  const page = readFileSync(new URL('../src/components/support/SupportPage.tsx', import.meta.url), 'utf8');
  const parts = readFileSync(new URL('../src/components/support/TicketParts.tsx', import.meta.url), 'utf8');
  assert.ok(page.includes("if (!ticket || ticket.status !== 'open') return;"), 'only an open ticket is moved');
  assert.ok(page.includes("updateTicketStatus(ticket._id, 'in_progress')"));
  assert.ok(!page.includes("updateTicketStatus(ticket._id, 'resolved')"), 'resolving happens on the server when the reply is sent');
  assert.ok(page.includes('onStartReply={startReply}'));
  assert.ok(page.includes('<StatusSteps status={ticket.status} />'), 'the status is shown, not picked');
  assert.ok(!page.includes('role="radiogroup"'));
  assert.equal((parts.match(/if \((?:kind|value) === 'reply'\) onStartReply\?\.\(\);/g) || []).length, 2, 'the Reply button and the Reply tab, never Internal note');
});
