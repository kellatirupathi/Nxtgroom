import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { z } from "zod";
import {
  activeAiModel,
  AI_MODEL_IDS,
  aiModelsStatus,
  aiSettingsView,
  clearAiSettingsCache,
  CLAUDE_MODEL_ID,
  DEFAULT_AI_MODEL,
  effectiveAiModel,
  GEMINI_MODEL_ID,
  getAiSettings,
  normalizeAiSettings,
  saveAiSettings,
  validateAiSettings,
} from "../src/services/aiModels.js";
import {
  buildClaudeRequest,
  claudeHttpError,
  claudeImageSource,
  readClaudeAnswer,
  requestClaudeStructured,
  toClaudeJsonSchema,
} from "../src/services/claudeEngine.js";
import { CLOSE_UP_JSON_SCHEMA } from "../src/services/detailCheck.js";
import { REGION_BOXES_JSON_SCHEMA } from "../src/services/womenDetailCheck.js";
import { evaluateImage } from "../src/services/visionEngine.js";

const BOTH_KEYS = { GEMINI_API_KEY: "g-key", ANTHROPIC_API_KEY: "a-key" };
const GEMINI_ONLY = { GEMINI_API_KEY: "g-key" };

function settingsDb() {
  const docs = new Map();
  return {
    docs,
    collection(name) {
      assert.equal(name, "app_settings");
      return {
        findOne: async ({ _id }) => docs.get(_id) || null,
        updateOne: async ({ _id }, update) => {
          docs.set(_id, { ...(docs.get(_id) || update.$setOnInsert || {}), ...update.$set });
          return { matchedCount: 1 };
        },
      };
    },
  };
}

const Answer = z.object({ verdict: z.enum(["PASS", "FAIL"]) });
const ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { verdict: { type: "string", enum: ["PASS", "FAIL"] } },
  required: ["verdict"],
};
const textMessage = (text, extra = {}) => ({ stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5 }, ...extra });

function fakeClient(responses) {
  const calls = [];
  return {
    calls,
    messages: {
      create: async (body, options) => {
        calls.push({ body, options });
        const next = responses.shift();
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}

const apiError = (status, headers = {}) => Object.assign(new Error(`status ${status}`), { status, headers });

test("Gemini stays the default model and both models are listed", () => {
  assert.equal(DEFAULT_AI_MODEL, "gemini-2.5-flash-lite");
  assert.deepEqual(AI_MODEL_IDS, ["gemini-2.5-flash-lite", "claude-haiku-5-5"]);
  assert.deepEqual(normalizeAiSettings({}), { model: GEMINI_MODEL_ID });
  assert.deepEqual(normalizeAiSettings({ model: "gpt-4" }), { model: GEMINI_MODEL_ID });
  assert.deepEqual(normalizeAiSettings({ model: CLAUDE_MODEL_ID }), { model: CLAUDE_MODEL_ID });
  assert.deepEqual(aiModelsStatus(GEMINI_ONLY).map((model) => [model.id, model.configured]), [
    [GEMINI_MODEL_ID, true],
    [CLAUDE_MODEL_ID, false],
  ]);
});

test("a model can only be chosen while its API key is set", () => {
  assert.deepEqual(validateAiSettings({ model: CLAUDE_MODEL_ID }, BOTH_KEYS), { valid: true });
  assert.deepEqual(validateAiSettings({ model: GEMINI_MODEL_ID }, GEMINI_ONLY), { valid: true });
  const refused = validateAiSettings({ model: CLAUDE_MODEL_ID }, GEMINI_ONLY);
  assert.equal(refused.valid, false);
  assert.match(refused.detail, /ANTHROPIC_API_KEY/);
  assert.equal(validateAiSettings({ model: "gpt-4" }, BOTH_KEYS).valid, false);
  assert.equal(validateAiSettings({ model: CLAUDE_MODEL_ID, extra: 1 }, BOTH_KEYS).valid, false);
  assert.equal(validateAiSettings(null, BOTH_KEYS).valid, false);
  assert.equal(validateAiSettings([], BOTH_KEYS).valid, false);
});

test("the chosen model grades photos, or Gemini when the chosen model's key is missing", () => {
  assert.equal(effectiveAiModel(CLAUDE_MODEL_ID, BOTH_KEYS), CLAUDE_MODEL_ID);
  assert.equal(effectiveAiModel(CLAUDE_MODEL_ID, GEMINI_ONLY), GEMINI_MODEL_ID);
  assert.equal(effectiveAiModel(GEMINI_MODEL_ID, BOTH_KEYS), GEMINI_MODEL_ID);
  assert.equal(effectiveAiModel(undefined, BOTH_KEYS), GEMINI_MODEL_ID);
});

test("the choice is saved, read back and shown with each model's key status", async () => {
  clearAiSettingsCache();
  const db = settingsDb();
  assert.deepEqual(await getAiSettings(db), { model: GEMINI_MODEL_ID });
  assert.deepEqual(await saveAiSettings(db, { model: CLAUDE_MODEL_ID }, "admin@x"), { model: CLAUDE_MODEL_ID });
  assert.equal(db.docs.get("ai_settings").updated_by, "admin@x");
  assert.equal(await activeAiModel(db, BOTH_KEYS), CLAUDE_MODEL_ID);
  assert.equal(await activeAiModel(db, GEMINI_ONLY), GEMINI_MODEL_ID);
  const view = await aiSettingsView(db, GEMINI_ONLY);
  assert.equal(view.model, CLAUDE_MODEL_ID);
  assert.equal(view.active_model, GEMINI_MODEL_ID);
  assert.equal(view.models.length, 2);
  clearAiSettingsCache();
});

test("unreadable settings never stop grading: the default model is used", async () => {
  clearAiSettingsCache();
  const broken = { collection: () => ({ findOne: async () => { throw new Error("db down"); } }) };
  assert.equal(await activeAiModel(broken, BOTH_KEYS), GEMINI_MODEL_ID);
  assert.equal(await activeAiModel(null, BOTH_KEYS), GEMINI_MODEL_ID);
  clearAiSettingsCache();
});

test("the answer schemas sent to Claude keep only the keywords it accepts", () => {
  const forbidden = ["minItems", "maxItems", "minimum", "maximum", "minLength", "maxLength", "multipleOf"];
  const walk = (node, visit) => {
    if (Array.isArray(node)) return node.forEach((child) => walk(child, visit));
    if (!node || typeof node !== "object") return;
    visit(node);
    Object.values(node).forEach((child) => walk(child, visit));
  };
  for (const schema of [CLOSE_UP_JSON_SCHEMA, REGION_BOXES_JSON_SCHEMA]) {
    const converted = toClaudeJsonSchema(schema);
    walk(converted, (node) => {
      for (const key of forbidden) assert.equal(key in node, false, `${key} removed`);
      if (node.type === "object") assert.equal(node.additionalProperties, false);
    });
  }
  const converted = toClaudeJsonSchema({ type: "object", properties: { box: { type: "array", items: { type: "integer" }, minItems: 4, maxItems: 4 }, s: { type: "string", enum: ["A"] } }, required: ["box", "s"] });
  assert.deepEqual(converted, {
    type: "object",
    properties: { box: { type: "array", items: { type: "integer" } }, s: { type: "string", enum: ["A"] } },
    required: ["box", "s"],
    additionalProperties: false,
  });
});

test("the Claude request carries the model, the cached instructions, the photo and the JSON format", async () => {
  const request = await buildClaudeRequest({
    model: CLAUDE_MODEL_ID,
    systemInstruction: "Grade the photo.",
    input: [{ type: "input_text", text: "Assess" }, { type: "input_image", mimeType: "image/jpeg", data: "aGVsbG8=" }],
    jsonSchema: ANSWER_SCHEMA,
    maxOutputTokens: 6000 + 4096,
    thinkingBudget: 4096,
  });
  assert.equal(request.model, "claude-haiku-5-5");
  assert.deepEqual(request.system, [{ type: "text", text: "Grade the photo.", cache_control: { type: "ephemeral" } }]);
  assert.deepEqual(request.messages[0].content[1], { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "aGVsbG8=" } });
  assert.equal(request.output_config.effort, "medium");
  assert.equal(request.output_config.format.type, "json_schema");
  assert.ok(request.max_tokens <= 16000 && request.max_tokens >= 10096);
  // Claude Haiku 5.5 rejects these, so they are never sent.
  assert.equal("temperature" in request, false);
  assert.equal("thinking" in request, false);

  const quick = await buildClaudeRequest({
    model: CLAUDE_MODEL_ID, systemInstruction: "x", input: [], jsonSchema: ANSWER_SCHEMA, maxOutputTokens: 1536, thinkingBudget: 1024, cacheable: false,
  });
  assert.equal(quick.output_config.effort, "low");
  assert.deepEqual(quick.system, [{ type: "text", text: "x" }]);
});

test("a photo too large for Claude is made smaller, and other formats become JPEG", async () => {
  const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#fff" } }).png().toBuffer();
  const asPng = await claudeImageSource(png, "image/png");
  assert.equal(asPng.media_type, "image/png");
  const tiff = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#fff" } }).tiff().toBuffer();
  const fromTiff = await claudeImageSource(tiff, "image/tiff");
  assert.equal(fromTiff.media_type, "image/jpeg");
  const noisy = await sharp(randomBytes(2600 * 2600 * 3), {
    raw: { width: 2600, height: 2600, channels: 3 },
  }).jpeg({ quality: 100 }).toBuffer();
  assert.ok(noisy.toString("base64").length > 4.8 * 1024 * 1024, "the test photo is over the limit");
  const shrunk = await claudeImageSource(noisy, "image/jpeg");
  assert.ok(shrunk.data.length <= 4.8 * 1024 * 1024);
  assert.equal(shrunk.media_type, "image/jpeg");
});

test("Claude's answer is validated, and refusals and cut-off answers raise the Gemini path's errors", () => {
  assert.deepEqual(readClaudeAnswer(textMessage('{"verdict":"PASS"}'), Answer), { verdict: "PASS" });
  assert.throws(() => readClaudeAnswer({ stop_reason: "refusal", content: [] }, Answer), { code: "GEMINI_BLOCKED_RESPONSE" });
  assert.throws(() => readClaudeAnswer(textMessage('{"verdict":', { stop_reason: "max_tokens" }), Answer), { code: "GEMINI_INCOMPLETE_RESPONSE" });
  assert.throws(() => readClaudeAnswer(textMessage("not json"), Answer), { code: "GEMINI_INVALID_RESPONSE" });
  assert.throws(() => readClaudeAnswer({ stop_reason: "end_turn", content: [] }, Answer), { code: "GEMINI_INVALID_RESPONSE" });
});

test("Claude API errors map to the same codes, so the worker retries and gives up the same way", () => {
  assert.equal(claudeHttpError(apiError(401)).code, "GEMINI_AUTH_ERROR");
  assert.equal(claudeHttpError(apiError(400)).code, "GEMINI_REQUEST_ERROR");
  assert.equal(claudeHttpError(apiError(400)).retryable, false);
  assert.equal(claudeHttpError(apiError(429)).code, "RATE_LIMIT_EXCEEDED");
  assert.equal(claudeHttpError(apiError(529)).code, "GEMINI_SERVER_ERROR");
  assert.equal(claudeHttpError(apiError(529)).retryable, true);
  assert.equal(claudeHttpError(new Error("socket hang up")).code, "GEMINI_NETWORK_ERROR");
});

test("one Claude grading step: a busy service is retried, then the validated answer is returned", async () => {
  const client = fakeClient([apiError(529, { "retry-after": "0" }), textMessage('{"verdict":"FAIL"}')]);
  const answer = await requestClaudeStructured({
    model: CLAUDE_MODEL_ID, systemInstruction: "x", input: [{ type: "input_text", text: "y" }],
    jsonSchema: ANSWER_SCHEMA, validator: Answer, maxOutputTokens: 1000, client,
  });
  assert.deepEqual(answer, { verdict: "FAIL" });
  assert.equal(client.calls.length, 2);
  assert.equal(client.calls[0].options.maxRetries, 0);
  assert.ok(client.calls[0].options.timeout > 0);
});

test("a rejected Claude key is not retried", async () => {
  const client = fakeClient([apiError(401), textMessage('{"verdict":"PASS"}')]);
  await assert.rejects(
    requestClaudeStructured({ model: CLAUDE_MODEL_ID, systemInstruction: "x", input: [], jsonSchema: ANSWER_SCHEMA, validator: Answer, client }),
    { code: "GEMINI_AUTH_ERROR" },
  );
  assert.equal(client.calls.length, 1);
});

test("evaluateImage sends the photo to the chosen model", async () => {
  const photo = await sharp({ create: { width: 64, height: 96, channels: 3, background: "#888" } }).jpeg().toBuffer();
  const saved = { gemini: process.env.GEMINI_API_KEY, anthropic: process.env.ANTHROPIC_API_KEY };
  delete process.env.GEMINI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    await assert.rejects(evaluateImage(photo, "image/jpeg", "MALE", undefined, { aiModel: CLAUDE_MODEL_ID }), /ANTHROPIC_API_KEY is not configured/);
    await assert.rejects(evaluateImage(photo, "image/jpeg", "FEMALE", undefined, { aiModel: CLAUDE_MODEL_ID }), /ANTHROPIC_API_KEY is not configured/);
    await assert.rejects(evaluateImage(photo, "image/jpeg", "MALE", undefined, { aiModel: GEMINI_MODEL_ID }), /GEMINI_API_KEY is not configured/);
    await assert.rejects(evaluateImage(photo, "image/jpeg", "MALE"), /GEMINI_API_KEY is not configured/);
  } finally {
    if (saved.gemini !== undefined) process.env.GEMINI_API_KEY = saved.gemini;
    if (saved.anthropic !== undefined) process.env.ANTHROPIC_API_KEY = saved.anthropic;
  }
});

test("the worker asks for the active model and records the model that graded the photo", async () => {
  const worker = await readFile(new URL("../src/services/evaluationWorker.js", import.meta.url), "utf8");
  assert.equal((worker.match(/aiModel: await activeAiModel\(db\)/g) || []).length, 2, "both the worker and Re-analyse use it");
  assert.ok(worker.includes("model: report.model || runtimeConfig().geminiModel,"));
  const routes = await readFile(new URL("../src/routes/adminRoutes.js", import.meta.url), "utf8");
  assert.match(routes, /"\/settings\/ai",\s*requireSuperAdmin,/);
});
