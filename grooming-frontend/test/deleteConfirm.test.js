import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const COMPONENTS = new URL('../src/components/', import.meta.url);

function sources(dir = COMPONENTS.pathname.replace(/^\/([A-Za-z]:)/, '$1')) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith('.tsx') ? [{ name: entry.name, text: readFileSync(path, 'utf8') }] : [];
  });
}

test('every screen that deletes something asks first', () => {
  const deleting = sources().filter(({ text }) => /method: 'DELETE'|deleteWebhook|revokeKey/.test(text));
  assert.ok(deleting.length >= 10, 'found the screens that delete');
  for (const { name, text } of deleting) {
    assert.match(text, /<ConfirmDialog/, `${name} deletes without asking`);
  }
});

test('removing a photo, support email or contact asks first', () => {
  const read = (file) => readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
  assert.match(read('ReferencePhotoField.tsx'), /onClick=\{\(\) => setConfirmRemove\(true\)\}/);
  assert.match(read('support/SupportEmailSettings.tsx'), /onClick=\{\(\) => setRemoving\(email\)\}/);
  assert.match(read('InstituteFormDialog.tsx'), /setRemovingContact\(index\)/);
});
