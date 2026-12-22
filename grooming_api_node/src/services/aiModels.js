import { getSetting, saveSetting } from "../stores/settingsStore.js";

/**
 * The AI models an admin can choose in Settings -> Config -> AI model. The chosen model grades every check-in and
 * check-out photo (the worker, Re-analyse and the photo retry). Gemini 2.5 Flash-Lite stays the default, so nothing
 * changes until an admin picks another model.
 *
 * A model can only be chosen while its API key is set on the server. If the key of the chosen model is later removed,
 * photos are graded by the default model rather than failing.
 */

export const GEMINI_MODEL_ID = "gemini-2.5-flash-lite";
export const CLAUDE_MODEL_ID = "claude-haiku-5-5";
export const OPENAI_MODEL_ID = "gpt-6-luna";
export const DEFAULT_AI_MODEL = GEMINI_MODEL_ID;

export const AI_MODELS = Object.freeze([
  Object.freeze({ id: GEMINI_MODEL_ID, label: "Gemini 2.5 Flash-Lite", company: "Google", provider: "gemini", secret: "GEMINI_API_KEY" }),
  Object.freeze({ id: CLAUDE_MODEL_ID, label: "Claude Haiku 5.5", company: "Anthropic", provider: "claude", secret: "ANTHROPIC_API_KEY" }),
  Object.freeze({ id: OPENAI_MODEL_ID, label: "GPT-6 Luna", company: "OpenAI", provider: "openai", secret: "OPENAI_API_KEY" }),
]);

export const AI_MODEL_IDS = Object.freeze(AI_MODELS.map((model) => model.id));

const SETTINGS_ID = "ai_settings";
const CACHE_TTL_MS = 10_000;
let cache = null;

/** The model's details; an unknown id is the default model. */
export function aiModelInfo(id) {
  return AI_MODELS.find((model) => model.id === id) ?? AI_MODELS[0];
}

/** Whether a model's API key is set on the server. */
export function aiModelConfigured(id, env = process.env) {
  return Boolean(String(env[aiModelInfo(id).secret] ?? "").trim());
}

/** Every model, with whether its key is set (Settings -> Config shows this). */
export function aiModelsStatus(env = process.env) {
  return AI_MODELS.map((model) => ({ ...model, configured: aiModelConfigured(model.id, env) }));
}

export function normalizeAiSettings(raw = {}) {
  return { model: AI_MODEL_IDS.includes(raw?.model) ? raw.model : DEFAULT_AI_MODEL };
}

export function validateAiSettings(body, env = process.env) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { valid: false, detail: "AI settings must be an object" };
  }
  const unknown = Object.keys(body).filter((key) => key !== "model");
  if (unknown.length) return { valid: false, detail: `Unsupported AI settings: ${unknown.join(", ")}` };
  if (!AI_MODEL_IDS.includes(body.model)) return { valid: false, detail: "Choose one of the listed AI models" };
  if (!aiModelConfigured(body.model, env)) {
    const model = aiModelInfo(body.model);
    return {
      valid: false,
      detail: `Add ${model.secret} to the server's .env and restart the API before choosing ${model.label}`,
    };
  }
  return { valid: true };
}

export function clearAiSettingsCache() {
  cache = null;
}

export async function getAiSettings(db, { now = Date.now() } = {}) {
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.settings;
  const settings = normalizeAiSettings((await getSetting(db, SETTINGS_ID)) || {});
  cache = { settings, at: now };
  return settings;
}

export async function saveAiSettings(db, body, updatedBy = null) {
  const settings = normalizeAiSettings({ ...(await getAiSettings(db)), ...body });
  await saveSetting(db, SETTINGS_ID, {
    set: { ...settings, updated_at: new Date(), updated_by: updatedBy },
    setOnInsert: { _id: SETTINGS_ID, created_at: new Date() },
  });
  clearAiSettingsCache();
  return settings;
}

/** What Settings -> Config shows: the chosen model, every model with whether its key is set, and the model in use. */
export async function aiSettingsView(db, env = process.env) {
  const settings = await getAiSettings(db);
  return { ...settings, active_model: effectiveAiModel(settings.model, env), models: aiModelsStatus(env) };
}

/** The model that grades photos: the chosen one while its key is set, otherwise the default model. */
export function effectiveAiModel(chosen, env = process.env) {
  const id = AI_MODEL_IDS.includes(chosen) ? chosen : DEFAULT_AI_MODEL;
  return aiModelConfigured(id, env) ? id : DEFAULT_AI_MODEL;
}

/** The model to grade a photo with now. Never throws: if the settings cannot be read, the default model is used. */
export async function activeAiModel(db, env = process.env) {
  try {
    const chosen = db ? (await getAiSettings(db)).model : DEFAULT_AI_MODEL;
    const id = effectiveAiModel(chosen, env);
    if (id !== chosen) {
      console.warn(`${aiModelInfo(chosen).secret} is not set, so photos are graded by ${aiModelInfo(id).label}.`);
    }
    return id;
  } catch (error) {
    console.warn(`AI model settings could not be read (${error?.name || "Error"}); using ${aiModelInfo(DEFAULT_AI_MODEL).label}.`);
    return DEFAULT_AI_MODEL;
  }
}
