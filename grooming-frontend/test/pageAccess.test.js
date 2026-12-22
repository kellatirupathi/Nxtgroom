import test from 'node:test';
import assert from 'node:assert/strict';
import { canOpenTab, firstOpenTab } from '../src/lib/pageAccess.ts';

test('a page switched off by the super admin is closed, with its sub-screens', () => {
  const pages = ['attendance', 'help-desk'];
  assert.equal(canOpenTab('overview', pages), true);
  assert.equal(canOpenTab('daily-records', pages), false);
  assert.equal(canOpenTab('instructor-detail', pages), false, 'a record opens from Daily Records');
  assert.equal(canOpenTab('more', pages), true, 'More is always open');
  assert.equal(canOpenTab('daily-records', null), true, 'everything is open until the server says');
  assert.equal(canOpenTab('instructor-records', ['instructors']), true);
  assert.equal(canOpenTab('boa-management', ['dashboard']), false);
});

test('a closed page leads to the first page left on for the role', () => {
  const boaTabs = ['overview', 'daily-records', 'help-desk'];
  assert.equal(firstOpenTab(boaTabs, ['help-desk']), 'help-desk');
  assert.equal(firstOpenTab(boaTabs, ['daily-records', 'help-desk']), 'daily-records');
  const adminTabs = ['dashboard', 'institutes', 'settings', 'overview', 'daily-records'];
  assert.equal(firstOpenTab(adminTabs, ['settings', 'institutes']), 'institutes');
  assert.equal(firstOpenTab(adminTabs, null), 'dashboard');
  assert.equal(firstOpenTab(boaTabs, []), 'more');
});

test('an action is allowed until the server says it is switched off', async () => {
  const { canDo, setDeniedActions } = await import('../src/lib/pageAccess.ts');
  setDeniedActions(null);
  assert.equal(canDo('institutes', 'delete'), true);
  setDeniedActions(['institutes:delete', 'instructors:more']);
  assert.equal(canDo('institutes', 'delete'), false);
  assert.equal(canDo('institutes', 'add'), true);
  assert.equal(canDo('instructors', 'more'), false);
  setDeniedActions([]);
  assert.equal(canDo('institutes', 'delete'), true);
});
