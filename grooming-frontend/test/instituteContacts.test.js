import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanContactRows, describeDays, reminderSettings } from '../src/lib/instituteContacts.ts';

test('contact rows: blanks dropped, a role and a valid email each, repeats kept once', () => {
  assert.deepEqual(cleanContactRows([
    { role: ' CO ', email: 'K.Manojkumar@NxtWave.co.in' },
    { role: '', email: '' },
    { role: 'PMA', email: 'ankith.tiwari@nxtwave.co.in' },
    { role: 'pma', email: 'Ankith.Tiwari@nxtwave.co.in' },
    { role: 'PMA', email: 'nalla.deepika@nxtwave.co.in' },
  ]), {
    contacts: [
      { role: 'CO', email: 'k.manojkumar@nxtwave.co.in' },
      { role: 'PMA', email: 'ankith.tiwari@nxtwave.co.in' },
      { role: 'PMA', email: 'nalla.deepika@nxtwave.co.in' },
    ],
    error: '',
  });
  assert.equal(cleanContactRows([{ role: '', email: 'pm@nxtwave.co.in' }]).error, 'Enter a role for contact 1.');
  assert.equal(cleanContactRows([{ role: 'CO', email: 'x' }, { role: 'PM', email: 'bad' }]).error, 'Enter a valid email for contact 1.');
  assert.deepEqual(cleanContactRows([{ role: '', email: '' }]), { contacts: [], error: '' });
});

test('Mail settings: on, Monday to Saturday, until changed', () => {
  assert.deepEqual(reminderSettings({}), { enabled: true, days: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual(reminderSettings({ form_reminder: { enabled: false, days: [0, 6] } }), { enabled: false, days: [0, 6] });
  assert.equal(describeDays([1, 2, 3, 4, 5, 6]), 'Mon–Sat');
  assert.equal(describeDays([0, 1, 2, 3, 4, 5, 6]), 'Every day');
  assert.equal(describeDays([1, 3, 5]), 'Mon, Wed, Fri');
  assert.equal(describeDays([]), 'No days');
});
