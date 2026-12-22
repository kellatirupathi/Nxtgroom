import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the Config tab starts with the AI model choice, above the existing Config switch', () => {
  const config = read('components/ConfigSettingsSection.tsx');
  assert.ok(config.includes("import AiModelSettings from './AiModelSettings';"));
  assert.ok(config.indexOf('<AiModelSettings />') < config.indexOf('<section aria-labelledby="config-settings">'));
});

test('the AI model choice is read from and saved to the server, one model at a time', () => {
  const section = read('components/AiModelSettings.tsx');
  assert.ok(section.includes("const AI_PATH = '/api/v2/settings/ai';"));
  assert.ok(section.includes('apiFetch<AiSettings>(AI_PATH)'));
  assert.ok(section.includes("apiJson<AiSettings>(AI_PATH, { method: 'PUT', body: { model } })"));
  assert.ok(section.includes('role="radiogroup" aria-label="AI model"'));
  assert.ok(section.includes('type="radio"'));
});

test('picking a model only marks it: Save sends it, Cancel goes back to the saved model', () => {
  const section = read('components/AiModelSettings.tsx');
  assert.ok(section.includes('const choose = (model: AiModelId) => setDraft(model === settings?.model ? null : model);'));
  assert.ok(section.includes('const cancel = () => setDraft(null);'));
  assert.ok(section.includes('const selected = option.id === picked;'));
  assert.ok(section.includes("onClick={() => void save()} disabled={!unsaved || saving} className=\"btn-primary\""));
  assert.ok(section.includes('onClick={cancel} disabled={!unsaved || saving} className="btn-secondary"'));
  const save = section.slice(section.indexOf('const save = async'), section.indexOf('const picked'));
  assert.ok(save.includes('setDraft(null);'), 'a saved choice is no longer a draft');
  assert.ok(!save.slice(save.indexOf('catch')).includes('setDraft'), 'a failed save keeps the pick so it can be tried again');
});

test('a model whose API key is not on the server cannot be chosen, and the model in use is marked', () => {
  const section = read('components/AiModelSettings.tsx');
  assert.ok(section.includes('disabled={saving || !option.configured}'));
  assert.ok(section.includes('Add {option.secret} to the server&rsquo;s .env and restart the API to choose this model.'));
  assert.ok(section.includes("option.id === settings.active_model"));
  assert.ok(section.includes('In use'));
  const types = read('types.ts');
  assert.ok(types.includes("export type AiModelId = 'gemini-2.5-flash-lite' | 'claude-haiku-5-5' | 'gpt-6-luna';"));
});
