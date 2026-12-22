import { setTimeout as delay } from "node:timers/promises";
import OpenAI from "openai";
import sharp from "sharp";
import { runtimeConfig } from "../config/env.js";
import { incrementMetric, observeDuration } from "./telemetry.js";

/**
 * One photo-grading request to OpenAI, used when an admin has chosen GPT-6 Luna in Settings -> Config -> AI model.
 *
 * It takes the same request the Gemini and Claude paths take (the grading instructions, the photo and close-ups, the
 * JSON answer schema and its validator, the token and time limits) and returns the same validated answer, so the
 * grading rules after it run unchanged. Its errors carry the same codes as the Gemini path (GEMINI_REQUEST_ERROR,
 * RATE_LIMIT_EXCEEDED, ...), so the worker's retry, give-up and fallback rules apply to every model alike.
 *
 * It uses the Responses API with a strict JSON schema, so the answer always has the report's shape. Responses are not
 * stored at OpenAI (store: false). The grading instructions come first and are the same on every call, so OpenAI's
 * automatic prompt caching reads them from the cache; prompt_cache_key keeps each kind of request together.
 */

const OPENAI_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
// The same token room as the Claude path: reasoning tokens count towards max_output_tokens.
const THINKING_ROOM = 4096;
const MIN_MAX_TOKENS = 4096;
const MAX_MAX_TOKENS = 16_000;
// The Gemini path's thinking budgets: a small one is a quick classification, a large one a full report.
const CLASSIFICATION_BUDGET = 1024;

// The JSON schema keywords OpenAI's strict structured outputs accept.
const SCHEMA_KEYS = new Set([
  "type", "properties", "required", "items", "enum", "const", "anyOf", "description",
  "format", "pattern", "minLength", "maxLength", "minimum", "maximum", "minItems", "maxItems", "$ref", "$defs",
]);

const clients = new Map();

function openaiClient(apiKey) {
  if (!clients.has(apiKey)) clients.set(apiKey, new OpenAI({ apiKey, maxRetries: 0 }));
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

/**
 * The answer schema as OpenAI's strict mode takes it: only supported keywords, every object closed, and every
 * property listed in `required` (strict mode needs that; the grading schemas already require every property).
 */
export function toOpenAiJsonSchema(node) {
  if (Array.isArray(node)) return node.map(toOpenAiJsonSchema);
  if (!node || typeof node !== "object") return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (!SCHEMA_KEYS.has(key)) continue;
    if (key === "properties" || key === "$defs") {
      out[key] = Object.fromEntries(Object.entries(value || {}).map(([name, child]) => [name, toOpenAiJsonSchema(child)]));
    } else if (key === "items" || key === "anyOf") {
      out[key] = toOpenAiJsonSchema(value);
    } else {
      out[key] = Array.isArray(value) ? [...value] : value;
    }
  }
  if (out.type === "object" || out.properties) {
    out.properties ??= {};
    out.required = Object.keys(out.properties);
    out.additionalProperties = false;
  }
  return out;
}

/** A photo as OpenAI takes it: a JPEG, PNG, WebP or GIF data URL. Other formats become JPEG. */
export async function openaiImageUrl(data, mimeType) {
  const type = String(mimeType || "").toLowerCase();
  const base64 = typeof data === "string" ? data : Buffer.from(data).toString("base64");
  if (OPENAI_IMAGE_TYPES.has(type)) return `data:${type};base64,${base64}`;
  const buffer = Buffer.from(base64, "base64");
  const jpeg = await sharp(buffer, { failOn: "none" }).rotate().jpeg({ quality: 92 }).toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

async function openaiContent(input) {
  const parts = [];
  for (const part of input) {
    if (part?.type === "input_text") parts.push({ type: "input_text", text: part.text });
    else if (part?.type === "input_image") {
      parts.push({ type: "input_image", image_url: await openaiImageUrl(part.data, part.mimeType), detail: "high" });
    } else throw aiError("Unsupported OpenAI input part", "GEMINI_REQUEST_ERROR");
  }
  return parts;
}

/** The request sent to OpenAI for one grading step. */
export async function buildOpenAiRequest({ model, systemInstruction, input, jsonSchema, maxOutputTokens, thinkingBudget, cacheNamespace }) {
  return {
    model,
    instructions: systemInstruction,
    input: [{ role: "user", content: await openaiContent(input) }],
    max_output_tokens: Math.min(Math.max(Number(maxOutputTokens) || 0, MIN_MAX_TOKENS) + THINKING_ROOM, MAX_MAX_TOKENS),
    reasoning: {
      effort: Number(thinkingBudget) > 0 && Number(thinkingBudget) <= CLASSIFICATION_BUDGET ? "low" : "medium",
    },
    text: {
      format: { type: "json_schema", name: "grading_answer", strict: true, schema: toOpenAiJsonSchema(jsonSchema) },
    },
    store: false,
    ...(cacheNamespace ? { prompt_cache_key: `nxttrack-${cacheNamespace}` } : {}),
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

/** An OpenAI API error as the same error the Gemini path raises, so the worker treats every model alike. */
export function openaiHttpError(error) {
  if (error instanceof OpenAI.APIConnectionTimeoutError || error?.name === "TimeoutError" || error?.name === "AbortError") {
    return aiError("OpenAI request timed out", "GEMINI_TIMEOUT", { retryable: true });
  }
  const status = Number(error?.status);
  if (!Number.isFinite(status) || status <= 0) {
    return aiError("OpenAI request could not reach the service", "GEMINI_NETWORK_ERROR", { retryable: true });
  }
  const safeMessage = String(error?.error?.message || error?.message || "").replace(/\s+/g, " ").slice(0, 300);
  if (status === 429) return aiError(`OpenAI rate limit exceeded${safeMessage ? `: ${safeMessage}` : ""}`, "RATE_LIMIT_EXCEEDED", { retryable: true });
  if (status === 401 || status === 403) return aiError("OpenAI authentication failed", "GEMINI_AUTH_ERROR");
  if (status === 408) return aiError("OpenAI request timed out", "GEMINI_TIMEOUT", { retryable: true });
  if (status >= 500) return aiError(`OpenAI service error (${status})${safeMessage ? `: ${safeMessage}` : ""}`, "GEMINI_SERVER_ERROR", { retryable: true });
  return aiError(`OpenAI request failed (${status})${safeMessage ? `: ${safeMessage}` : ""}`, "GEMINI_REQUEST_ERROR");
}

function recordOpenAiUsage(response) {
  const usage = response?.usage || {};
  const add = (name, value) => {
    const number = Number(value || 0);
    if (Number.isFinite(number) && number > 0) incrementMetric(name, number);
  };
  add("openai_input_tokens_total", usage.input_tokens);
  add("openai_output_tokens_total", usage.output_tokens);
  add("openai_reasoning_tokens_total", usage.output_tokens_details?.reasoning_tokens);
  add("openai_cached_input_tokens_total", usage.input_tokens_details?.cached_tokens);
  add("openai_cache_write_tokens_total", usage.input_tokens_details?.cache_write_tokens);
  incrementMetric(Number(usage.input_tokens_details?.cached_tokens) > 0 ? "openai_prompt_cache_hits_total" : "openai_prompt_cache_misses_total");
}

/** The answer's text parts; a refusal part when the model declined. */
function answerParts(response) {
  const parts = (response?.output || [])
    .filter((item) => item?.type === "message")
    .flatMap((item) => item.content || []);
  return {
    refusal: parts.find((part) => part?.type === "refusal"),
    text: parts
      .filter((part) => part?.type === "output_text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("")
      .trim(),
  };
}

/** OpenAI's answer: the validated JSON, or the same errors the Gemini path raises. */
export function readOpenAiAnswer(response, validator) {
  const { refusal, text } = answerParts(response);
  const reason = response?.incomplete_details?.reason;
  if (refusal || reason === "content_filter") {
    incrementMetric("openai_blocked_responses_total");
    throw aiError("OpenAI declined the evaluation", "GEMINI_BLOCKED_RESPONSE", { blockReason: reason === "content_filter" ? "CONTENT_FILTER" : "REFUSAL" });
  }
  if (response?.status === "incomplete") {
    incrementMetric("openai_max_output_tokens_total");
    throw aiError("OpenAI did not complete the evaluation (it reached its token limit)", "GEMINI_INCOMPLETE_RESPONSE");
  }
  if (response?.status === "failed") {
    throw aiError("OpenAI could not complete the evaluation", "GEMINI_SERVER_ERROR", { retryable: true });
  }
  if (!text) throw aiError("OpenAI returned no structured evaluation", "GEMINI_INVALID_RESPONSE");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw aiError("OpenAI returned invalid structured JSON", "GEMINI_INVALID_RESPONSE");
  }
  return validator.parse(parsed);
}

/**
 * One grading step on OpenAI, with the same arguments as the Gemini path plus `model`.
 * `client` is for tests; the server makes its own from OPENAI_API_KEY.
 */
export async function requestOpenAiStructured({
  model,
  systemInstruction,
  input,
  jsonSchema,
  validator,
  maxOutputTokens,
  thinkingBudget,
  cacheNamespace,
  limits,
  client = null,
}) {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!client && !apiKey) throw aiError("OPENAI_API_KEY is not configured", "GEMINI_AUTH_ERROR");
  const openai = client || openaiClient(apiKey);

  const config = runtimeConfig();
  const ceiling = Math.min(limits?.timeoutMs ?? config.geminiTimeoutMs, config.geminiTimeoutMs);
  const maxRetries = Math.min(limits?.maxRetries ?? config.geminiMaxRetries, config.geminiMaxRetries);
  const request = await buildOpenAiRequest({ model, systemInstruction, input, jsonSchema, maxOutputTokens, thinkingBudget, cacheNamespace });

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const remaining = limits?.deadlineAt ? limits.deadlineAt - Date.now() : Number.POSITIVE_INFINITY;
    if (remaining <= 0) throw aiError("OpenAI evaluation ran out of time", "GEMINI_TIMEOUT");
    const timeoutMs = Math.max(1, Math.min(ceiling, remaining));
    const startedAt = Date.now();
    incrementMetric("openai_requests_total");
    if (attempt > 0) incrementMetric("openai_retries_total");
    let response;
    try {
      response = await openai.responses.create(request, { timeout: timeoutMs, maxRetries: 0 });
      observeDuration("openai_request_latency", Date.now() - startedAt);
    } catch (cause) {
      observeDuration("openai_request_latency", Date.now() - startedAt);
      incrementMetric("openai_request_failures_total");
      const error = openaiHttpError(cause);
      if (!error.retryable || attempt === maxRetries) throw error;
      await delay(retryAfterMilliseconds(cause, attempt));
      continue;
    }
    recordOpenAiUsage(response);
    const answer = readOpenAiAnswer(response, validator);
    incrementMetric("openai_request_success_total");
    return answer;
  }
  throw aiError("OpenAI evaluation failed", "GEMINI_REQUEST_ERROR");
}
