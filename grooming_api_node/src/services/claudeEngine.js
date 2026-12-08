import { setTimeout as delay } from "node:timers/promises";
import Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";
import { runtimeConfig } from "../config/env.js";
import { incrementMetric, observeDuration } from "./telemetry.js";

/**
 * One photo-grading request to Claude, used when an admin has chosen Claude in Settings -> Config -> AI model.
 *
 * It takes the same request the Gemini path takes (the grading instructions, the photo and close-ups, the JSON answer
 * schema and its validator, the token and time limits) and returns the same validated answer, so the grading rules
 * after it run unchanged. Its errors carry the same codes as the Gemini path (GEMINI_REQUEST_ERROR, RATE_LIMIT_EXCEEDED,
 * ...), so the worker's retry, give-up and fallback rules apply to both models alike.
 *
 * Claude Haiku 5.5 takes no temperature and no fixed thinking budget: it thinks adaptively, at the effort set here.
 * The grading instructions are marked for prompt caching, so a morning of check-ins reads them from the cache.
 */

// Claude refuses an image above 5 MB; leave room for the base64 encoding.
const IMAGE_MAX_BASE64_BYTES = Math.floor(4.8 * 1024 * 1024);
const IMAGE_MAX_DIMENSION = 3072;
const IMAGE_MIN_DIMENSION = 768;
const CLAUDE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
// Room for Claude's thinking on top of the answer, within a request that needs no streaming.
const THINKING_ROOM = 4096;
const MIN_MAX_TOKENS = 4096;
const MAX_MAX_TOKENS = 16_000;
// The Gemini path's thinking budgets: a small one is a quick classification, a large one a full report.
const CLASSIFICATION_BUDGET = 1024;

// The JSON schema keywords Claude's structured outputs accept. Limits such as minItems or maximum are left out and
// checked by the validator after the answer arrives.
const SCHEMA_KEYS = new Set(["type", "properties", "required", "items", "enum", "const", "anyOf", "allOf", "description", "format", "$ref", "$defs"]);

const clients = new Map();

function claudeClient(apiKey) {
  if (!clients.has(apiKey)) clients.set(apiKey, new Anthropic({ apiKey, maxRetries: 0 }));
  return clients.get(apiKey);
}

function aiError(message, code, { retryable = false, blockReason = null } = {}) {
  const error = new Error(message);
  error.name = code;
  error.code = code;
  error.retryable = retryable;
  if (blockReason) error.blockReason = String(blockReason).slice(0, 40);
  return error;
}

/** The answer schema as Claude's structured outputs take it: only supported keywords, every object closed. */
export function toClaudeJsonSchema(node) {
  if (Array.isArray(node)) return node.map(toClaudeJsonSchema);
  if (!node || typeof node !== "object") return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (!SCHEMA_KEYS.has(key)) continue;
    if (key === "properties" || key === "$defs") {
      out[key] = Object.fromEntries(Object.entries(value || {}).map(([name, child]) => [name, toClaudeJsonSchema(child)]));
    } else if (key === "items" || key === "anyOf" || key === "allOf") {
      out[key] = toClaudeJsonSchema(value);
    } else {
      out[key] = Array.isArray(value) ? [...value] : value;
    }
  }
  if (out.type === "object" || out.properties) {
    out.properties ??= {};
    out.additionalProperties = false;
  }
  return out;
}

/** A photo as Claude takes it: JPEG, PNG, GIF or WebP, small enough for its 5 MB limit. */
export async function claudeImageSource(data, mimeType) {
  const base64 = typeof data === "string" ? data : Buffer.from(data).toString("base64");
  const type = String(mimeType || "").toLowerCase();
  if (CLAUDE_IMAGE_TYPES.has(type) && base64.length <= IMAGE_MAX_BASE64_BYTES) {
    return { type: "base64", media_type: type, data: base64 };
  }
  const input = Buffer.from(base64, "base64");
  for (let dimension = IMAGE_MAX_DIMENSION; dimension >= IMAGE_MIN_DIMENSION; dimension = Math.floor(dimension * 0.85)) {
    for (const quality of [92, 85, 78]) {
      const output = await sharp(input, { failOn: "none" })
        .rotate()
        .resize({ width: dimension, height: dimension, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality })
        .toBuffer();
      const encoded = output.toString("base64");
      if (encoded.length <= IMAGE_MAX_BASE64_BYTES) return { type: "base64", media_type: "image/jpeg", data: encoded };
    }
  }
  throw aiError("The photo is too large to send to Claude", "GEMINI_REQUEST_ERROR");
}

async function claudeContent(input) {
  const blocks = [];
  for (const part of input) {
    if (part?.type === "input_text") blocks.push({ type: "text", text: part.text });
    else if (part?.type === "input_image") blocks.push({ type: "image", source: await claudeImageSource(part.data, part.mimeType) });
    else throw aiError("Unsupported Claude input part", "GEMINI_REQUEST_ERROR");
  }
  return blocks;
}

/** The request sent to Claude for one grading step. */
export async function buildClaudeRequest({ model, systemInstruction, input, jsonSchema, maxOutputTokens, thinkingBudget, cacheable = true }) {
  return {
    model,
    max_tokens: Math.min(Math.max(Number(maxOutputTokens) || 0, MIN_MAX_TOKENS) + THINKING_ROOM, MAX_MAX_TOKENS),
    system: [{
      type: "text",
      text: systemInstruction,
      ...(cacheable ? { cache_control: { type: "ephemeral" } } : {}),
    }],
    messages: [{ role: "user", content: await claudeContent(input) }],
    output_config: {
      effort: Number(thinkingBudget) > 0 && Number(thinkingBudget) <= CLASSIFICATION_BUDGET ? "low" : "medium",
      format: { type: "json_schema", schema: toClaudeJsonSchema(jsonSchema) },
    },
  };
}

function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  return headers[name] ?? null;
}

function retryAfterMilliseconds(error, attempt) {
  const retryAfter = headerValue(error?.headers, "retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60000);
  }
  return Math.min(1000 * (2 ** attempt), 10000);
}

/** A Claude API error as the same error the Gemini path raises, so the worker treats both alike. */
export function claudeHttpError(error) {
  if (error instanceof Anthropic.APIConnectionTimeoutError || error?.name === "TimeoutError" || error?.name === "AbortError") {
    return aiError("Claude request timed out", "GEMINI_TIMEOUT", { retryable: true });
  }
  const status = Number(error?.status);
  if (!Number.isFinite(status) || status <= 0) {
    return aiError("Claude request could not reach the service", "GEMINI_NETWORK_ERROR", { retryable: true });
  }
  const safeMessage = String(error?.error?.error?.message || error?.message || "").replace(/\s+/g, " ").slice(0, 300);
  if (status === 429) return aiError(`Claude rate limit exceeded${safeMessage ? `: ${safeMessage}` : ""}`, "RATE_LIMIT_EXCEEDED", { retryable: true });
  if (status === 401 || status === 403) return aiError("Claude authentication failed", "GEMINI_AUTH_ERROR");
  if (status === 408) return aiError("Claude request timed out", "GEMINI_TIMEOUT", { retryable: true });
  if (status >= 500) return aiError(`Claude service error (${status})${safeMessage ? `: ${safeMessage}` : ""}`, "GEMINI_SERVER_ERROR", { retryable: true });
  return aiError(`Claude request failed (${status})${safeMessage ? `: ${safeMessage}` : ""}`, "GEMINI_REQUEST_ERROR");
}

function recordClaudeUsage(message) {
  const usage = message?.usage || {};
  const add = (name, value) => {
    const number = Number(value || 0);
    if (Number.isFinite(number) && number > 0) incrementMetric(name, number);
  };
  add("claude_input_tokens_total", usage.input_tokens);
  add("claude_output_tokens_total", usage.output_tokens);
  add("claude_cached_input_tokens_total", usage.cache_read_input_tokens);
  add("claude_cache_write_tokens_total", usage.cache_creation_input_tokens);
  incrementMetric(Number(usage.cache_read_input_tokens) > 0 ? "claude_prompt_cache_hits_total" : "claude_prompt_cache_misses_total");
}

/** Claude's answer: the validated JSON, or the same errors the Gemini path raises. */
export function readClaudeAnswer(message, validator) {
  if (message?.stop_reason === "refusal") {
    incrementMetric("claude_blocked_responses_total");
    throw aiError("Claude declined the evaluation", "GEMINI_BLOCKED_RESPONSE", { blockReason: message?.stop_details?.category || "REFUSAL" });
  }
  if (message?.stop_reason === "max_tokens") {
    incrementMetric("claude_max_output_tokens_total");
    throw aiError("Claude did not complete the evaluation (it reached its token limit)", "GEMINI_INCOMPLETE_RESPONSE");
  }
  const text = (message?.content || [])
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("")
    .trim();
  if (!text) throw aiError("Claude returned no structured evaluation", "GEMINI_INVALID_RESPONSE");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw aiError("Claude returned invalid structured JSON", "GEMINI_INVALID_RESPONSE");
  }
  return validator.parse(parsed);
}

/**
 * One grading step on Claude, with the same arguments as the Gemini path plus `model`.
 * `client` is for tests; the server makes its own from ANTHROPIC_API_KEY.
 */
export async function requestClaudeStructured({
  model,
  systemInstruction,
  input,
  jsonSchema,
  validator,
  maxOutputTokens,
  thinkingBudget,
  limits,
  cacheable = true,
  client = null,
}) {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (!client && !apiKey) throw aiError("ANTHROPIC_API_KEY is not configured", "GEMINI_AUTH_ERROR");
  const anthropic = client || claudeClient(apiKey);

  const config = runtimeConfig();
  const ceiling = Math.min(limits?.timeoutMs ?? config.geminiTimeoutMs, config.geminiTimeoutMs);
  const maxRetries = Math.min(limits?.maxRetries ?? config.geminiMaxRetries, config.geminiMaxRetries);
  const request = await buildClaudeRequest({ model, systemInstruction, input, jsonSchema, maxOutputTokens, thinkingBudget, cacheable });

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const remaining = limits?.deadlineAt ? limits.deadlineAt - Date.now() : Number.POSITIVE_INFINITY;
    if (remaining <= 0) throw aiError("Claude evaluation ran out of time", "GEMINI_TIMEOUT");
    const timeoutMs = Math.max(1, Math.min(ceiling, remaining));
    const startedAt = Date.now();
    incrementMetric("claude_requests_total");
    if (attempt > 0) incrementMetric("claude_retries_total");
    let message;
    try {
      message = await anthropic.messages.create(request, { timeout: timeoutMs, maxRetries: 0 });
      observeDuration("claude_request_latency", Date.now() - startedAt);
    } catch (cause) {
      observeDuration("claude_request_latency", Date.now() - startedAt);
      incrementMetric("claude_request_failures_total");
      const error = claudeHttpError(cause);
      if (!error.retryable || attempt === maxRetries) throw error;
      await delay(retryAfterMilliseconds(cause, attempt));
      continue;
    }
    recordClaudeUsage(message);
    const answer = readClaudeAnswer(message, validator);
    incrementMetric("claude_request_success_total");
    return answer;
  }
  throw aiError("Claude evaluation failed", "GEMINI_REQUEST_ERROR");
}
