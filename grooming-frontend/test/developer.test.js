import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWebhookUrl, describeScopes, publicApiBase, scopeCount, toggleScope } from '../src/lib/developer.ts';
import { pathForTab, tabForPath } from '../src/routes.ts';
import { canOpenTab, firstOpenTab } from '../src/lib/pageAccess.ts';

test('write and delete bring read with them, and dropping read drops them', () => {
  let scopes = toggleScope({}, 'instructors', 'write', true);
  assert.deepEqual(scopes, { instructors: ['read', 'write'] });
  scopes = toggleScope(scopes, 'instructors', 'delete', true);
  assert.deepEqual(scopes, { instructors: ['read', 'write', 'delete'] });
  scopes = toggleScope(scopes, 'instructors', 'write', false);
  assert.deepEqual(scopes, { instructors: ['read', 'delete'] });
  scopes = toggleScope(scopes, 'attendance', 'read', true);
  assert.equal(scopeCount(scopes), 3);
  scopes = toggleScope(scopes, 'instructors', 'read', false);
  assert.deepEqual(scopes, { attendance: ['read'] }, 'a resource with nothing left goes away');
});

test('a key lists its permissions by name', () => {
  const text = describeScopes(
    { institutes: ['read', 'write'], attendance: ['read'] },
    [{ key: 'institutes', label: 'Institutes' }, { key: 'attendance', label: 'Attendance records' }],
  );
  assert.equal(text, 'Institutes: read, write · Attendance records: read');
});

test('webhook addresses are checked before they are sent', () => {
  assert.equal(checkWebhookUrl('https://erp.example.com/hooks', true), null);
  assert.match(checkWebhookUrl('', true), /Enter the address/);
  assert.match(checkWebhookUrl('erp.example.com', true), /full address/);
  assert.match(checkWebhookUrl('http://erp.example.com', true), /https/);
  assert.equal(checkWebhookUrl('http://erp.example.com', false), null, 'http is allowed outside production');
  assert.match(checkWebhookUrl('ftp://erp.example.com', false), /https/);
  assert.match(checkWebhookUrl('https://user:pw@erp.example.com', true), /user name/);
});

test('the public API address is built from the API base', () => {
  assert.equal(publicApiBase('https://api.example.com/'), 'https://api.example.com/api/public/v1');
});

test('developer pages have their own addresses and stay closed until granted', () => {
  assert.equal(pathForTab('api-keys'), '/developers/api-keys');
  assert.equal(pathForTab('webhooks'), '/developers/webhooks');
  assert.equal(tabForPath('/developers/api-keys'), 'api-keys');
  assert.equal(tabForPath('/developers/webhooks'), 'webhooks');
  assert.equal(tabForPath('/developers'), 'api-keys');
  assert.equal(canOpenTab('api-keys', ['attendance', 'help-desk']), false);
  assert.equal(canOpenTab('webhooks', ['attendance', 'webhooks']), true);
  assert.equal(firstOpenTab(['overview', 'daily-records', 'help-desk', 'api-keys', 'webhooks'], ['webhooks']), 'webhooks');
});
