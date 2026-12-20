import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { isProduction } from "../config/env.js";
import { ROLES } from "../middleware/auth.js";
import {
  EVENTS,
  loadOwner,
  ownerRefusal,
  WEBHOOK_JOBS,
  WEBHOOKS,
} from "./developerAccess.js";
import { canOpenPage } from "./pageAccess.js";
import { createPublicOnlyLookup, parsePublicUrl } from "./remoteFetch.js";
import { openSecret } from "./secretBox.js";
import { createWorkerMonitor } from "./workerHealth.js";
import { createIdleBackoff, createWakeSignal } from "./workerPacing.js";

// Webhooks: when something happens in FacultyTrack, a signed JSON POST goes to
// each active webhook subscribed to it, as long as its owner may still see that
// data (a BOA's only for their own institute). Deliveries are queued in
// webhook_jobs and retried with growing waits; each one is kept for 14 days so
// the Webhooks page can show what was sent and what came back.

export const MAX_ATTEMPTS = 8;
const RETRY_WAITS_MS = [30_000, 120_000, 600_000, 1_800_000, 3_600_000, 10_800_000, 21_600_000];
const TIMEOUT_MS = 10_000;
const LEASE_MS = 60_000;
const KEEP_MS = 14 * 86_400_000;
const DISABLE_AFTER_FAILURES = 15;
const CONCURRENCY = 4;
const CACHE_MS = 15_000;
const WORKER_ID = `webhook-${crypto.randomUUID()}`;
const SNIPPET_MAX = 500;

const webhookQueued = createWakeSignal();
const publicOnlyLookup = createPublicOnlyLookup();

let hookCache = null;
const ownerCache = new Map();

export function clearWebhookCache() {
  hookCache = null;
  ownerCache.clear();
}

async function activeHooks(db, now = Date.now()) {
  if (hookCache && now - hookCache.at < CACHE_MS) return hookCache.hooks;
  const hooks = await db.collection(WEBHOOKS).find({ active: true }).limit(2000).toArray();
  hookCache = { hooks, at: now };
  return hooks;
}

// Whether any active webhook listens for `type` (from the cached list), so
// events nobody listens to cost no reads.
export async function hasSubscribers(db, type) {
  return (await activeHooks(db)).some((hook) => Array.isArray(hook.events) && hook.events.includes(type));
}

async function cachedOwner(db, email, now = Date.now()) {
  const hit = ownerCache.get(email);
  if (hit && now - hit.at < CACHE_MS) return hit.owner;
  const owner = await loadOwner(db, email);
  ownerCache.set(email, { owner, at: now });
  return owner;
}

// Signs `<timestamp>.<body>` with the webhook's secret. Receivers recompute it
// and compare, and refuse timestamps more than five minutes old.
export function signPayload(secret, timestamp, body) {
  return crypto.createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export function signatureHeader(secret, timestamp, body) {
  return `t=${timestamp},v1=${signPayload(secret, timestamp, body)}`;
}

function newEventId() {
  return `evt_${crypto.randomUUID().replace(/-/g, "")}`;
}

async function queueJob(db, hook, event, now) {
  const job = {
    _id: `${event.id}:${hook._id}`,
    webhook_id: String(hook._id),
    owner_email: hook.owner_email,
    event_id: event.id,
    type: event.type,
    payload: event,
    status: "queued",
    attempts: 0,
    available_at: now,
    created_at: now,
    updated_at: now,
  };
  await db.collection(WEBHOOK_JOBS).updateOne({ _id: job._id }, { $setOnInsert: job }, { upsert: true });
  return job;
}

// Queues `type` for every webhook that should get it. `data(role)` builds the
// event's data as that role may see it ("ADMIN" or "BOA"); it runs once per
// role. Never throws: a failure here must not undo what already happened.
export async function emitWebhookEvent(db, type, { collegeId = null, data }) {
  try {
    const definition = EVENTS.find((event) => event.key === type);
    if (!definition) throw new Error(`Unknown webhook event ${type}`);
    const hooks = (await activeHooks(db)).filter((hook) => Array.isArray(hook.events) && hook.events.includes(type));
    if (!hooks.length) return 0;

    const now = new Date();
    const id = newEventId();
    const built = new Map();
    let queued = 0;
    for (const hook of hooks) {
      const owner = await cachedOwner(db, hook.owner_email);
      if (!owner || !canOpenPage(owner, "webhooks")) continue;
      if (owner.role === ROLES.BOA && (!collegeId || String(owner.collegeId) !== String(collegeId))) continue;
      if (await ownerRefusal(db, owner, definition.resource, "read")) continue;
      const audience = owner.role === ROLES.BOA ? "BOA" : "ADMIN";
      if (!built.has(audience)) built.set(audience, typeof data === "function" ? await data(audience) : data);
      const payload = built.get(audience);
      if (!payload) continue;
      await queueJob(db, hook, { id, type, created_at: now.toISOString(), data: payload }, now);
      queued += 1;
    }
    if (queued) webhookQueued.notify();
    return queued;
  } catch (error) {
    console.error(`Webhook event ${type} could not be queued (${error?.code || error?.name || "ERROR"})`);
    return 0;
  }
}

// A "ping" straight to one webhook, from the Send test button.
export async function queueTestEvent(db, hook) {
  const now = new Date();
  const job = await queueJob(db, hook, {
    id: newEventId(),
    type: "ping",
    created_at: now.toISOString(),
    data: { webhook_id: String(hook._id), message: "This is a test event from FacultyTrack." },
  }, now);
  webhookQueued.notify();
  return job;
}

// Sends the same event again as a new delivery.
export async function redeliver(db, hook, job) {
  const now = new Date();
  const again = {
    _id: `${job.event_id}:${hook._id}:${crypto.randomUUID().slice(0, 8)}`,
    webhook_id: String(hook._id),
    owner_email: hook.owner_email,
    event_id: job.event_id,
    type: job.type,
    payload: job.payload,
    status: "queued",
    attempts: 0,
    available_at: now,
    created_at: now,
    updated_at: now,
    redelivery_of: String(job._id),
  };
  await db.collection(WEBHOOK_JOBS).insertOne(again);
  webhookQueued.notify();
  return again;
}

export function serializeDelivery(job) {
  return {
    id: String(job._id),
    event_id: job.event_id,
    type: job.type,
    status: job.status,
    attempts: job.attempts || 0,
    response_status: job.response_status ?? null,
    response_snippet: job.response_snippet ?? null,
    error: job.last_error ?? null,
    duration_ms: job.duration_ms ?? null,
    created_at: job.created_at,
    delivered_at: job.delivered_at || null,
    next_attempt_at: job.status === "queued" ? job.available_at : null,
    payload: job.payload,
  };
}

export async function listDeliveries(db, hookId, limit = 30) {
  const rows = await db.collection(WEBHOOK_JOBS).find({ webhook_id: String(hookId) }).sort({ created_at: -1 }).limit(limit).toArray();
  return rows.map(serializeDelivery);
}

// ---- sending -------------------------------------------------------------------

// POSTs the body without following redirects, and only to public addresses.
export function postJson(target, body, headers, { timeoutMs = TIMEOUT_MS, lookup = publicOnlyLookup } = {}) {
  return new Promise((resolve) => {
    let url;
    try {
      url = parsePublicUrl(target);
      if (isProduction() && url.protocol !== "https:") throw new Error("Webhook addresses must use https://");
    } catch (error) {
      resolve({ error: error.message });
      return;
    }
    const started = Date.now();
    const client = url.protocol === "https:" ? https : http;
    const request = client.request(url, {
      method: "POST",
      lookup,
      timeout: timeoutMs,
      headers: { ...headers, "Content-Length": Buffer.byteLength(body) },
    }, (response) => {
      let snippet = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        if (snippet.length < SNIPPET_MAX) snippet += chunk.slice(0, SNIPPET_MAX - snippet.length);
      });
      response.on("end", () => resolve({ status: response.statusCode, snippet, durationMs: Date.now() - started }));
      response.on("error", (error) => resolve({ error: error.message, durationMs: Date.now() - started }));
    });
    request.on("timeout", () => request.destroy(new Error(`No answer within ${Math.round(timeoutMs / 1000)} seconds`)));
    request.on("error", (error) => resolve({ error: error.message, durationMs: Date.now() - started }));
    request.end(body);
  });
}

async function claimJob(db, now = new Date()) {
  const result = await db.collection(WEBHOOK_JOBS).findOneAndUpdate(
    {
      attempts: { $lt: MAX_ATTEMPTS },
      $or: [
        { status: "queued", available_at: { $lte: now } },
        { status: "processing", lease_until: { $lte: now } },
      ],
    },
    {
      $set: { status: "processing", worker_id: WORKER_ID, lease_until: new Date(now.getTime() + LEASE_MS), updated_at: now },
      $inc: { attempts: 1 },
    },
    { sort: { created_at: 1 }, returnDocument: "after" }
  );
  const job = result && typeof result.attempts === "number" ? result : result?.value;
  return job || null;
}

async function finish(db, job, set) {
  await db.collection(WEBHOOK_JOBS).updateOne(
    { _id: job._id, worker_id: WORKER_ID },
    { $set: { ...set, updated_at: new Date() }, $unset: { worker_id: "", lease_until: "" } }
  );
}

// Sends one claimed delivery and records the outcome.
export async function deliverJob(db, job, { post = postJson } = {}) {
  const now = new Date();
  const hook = await db.collection(WEBHOOKS).findOne({ _id: job.webhook_id });
  const owner = hook ? await loadOwner(db, hook.owner_email) : null;
  const stopped = !hook ? "The webhook was deleted"
    : !hook.active ? "The webhook is switched off"
      : !owner || !canOpenPage(owner, "webhooks") ? "The owner no longer has access to webhooks"
        : null;
  if (stopped) {
    await finish(db, job, { status: "skipped", last_error: stopped, expires_at: new Date(now.getTime() + KEEP_MS) });
    return "skipped";
  }

  const body = JSON.stringify(job.payload);
  const timestamp = Math.floor(now.getTime() / 1000);
  const result = await post(hook.url, body, {
    "Content-Type": "application/json",
    "User-Agent": "FacultyTrack-Webhooks/1.0",
    "X-FacultyTrack-Event": job.type,
    "X-FacultyTrack-Delivery": String(job._id),
    "X-FacultyTrack-Signature": signatureHeader(openSecret(hook.secret_sealed), timestamp, body),
  });
  const delivered = !result.error && result.status >= 200 && result.status < 300;
  const outcome = {
    response_status: result.status ?? null,
    response_snippet: result.snippet ? result.snippet.slice(0, SNIPPET_MAX) : null,
    duration_ms: result.durationMs ?? null,
    last_error: delivered ? null : (result.error || `The receiver answered ${result.status}`),
  };

  if (delivered) {
    await finish(db, job, { ...outcome, status: "delivered", delivered_at: new Date(), expires_at: new Date(now.getTime() + KEEP_MS) });
    await db.collection(WEBHOOKS).updateOne(
      { _id: hook._id },
      { $set: { last_delivery_at: now, last_delivery_status: "delivered", consecutive_failures: 0, failing_since: null } }
    );
    return "delivered";
  }

  const terminal = job.attempts >= MAX_ATTEMPTS;
  if (!terminal) {
    const wait = RETRY_WAITS_MS[Math.min(job.attempts - 1, RETRY_WAITS_MS.length - 1)];
    await finish(db, job, { ...outcome, status: "queued", available_at: new Date(now.getTime() + wait) });
    await db.collection(WEBHOOKS).updateOne(
      { _id: hook._id },
      { $set: { last_delivery_at: now, last_delivery_status: "retrying", failing_since: hook.failing_since || now } }
    );
    return "retrying";
  }

  await finish(db, job, { ...outcome, status: "failed", expires_at: new Date(now.getTime() + KEEP_MS) });
  const failures = (Number(hook.consecutive_failures) || 0) + 1;
  const disable = failures >= DISABLE_AFTER_FAILURES;
  await db.collection(WEBHOOKS).updateOne(
    { _id: hook._id },
    {
      $set: {
        last_delivery_at: now,
        last_delivery_status: "failed",
        consecutive_failures: failures,
        failing_since: hook.failing_since || now,
        ...(disable
          ? { active: false, disabled_reason: `Switched off after ${failures} events in a row could not be delivered` }
          : {}),
      },
    }
  );
  if (disable) clearWebhookCache();
  return "failed";
}

export async function runWebhookCycle(db, options = {}) {
  const jobs = (await Promise.all(Array.from({ length: CONCURRENCY }, () => claimJob(db)))).filter(Boolean);
  await Promise.all(jobs.map((job) => deliverJob(db, job, options).catch(async (error) => {
    console.error(`Webhook delivery error (${error?.code || error?.name || "ERROR"})`);
    await finish(db, job, { status: "queued", available_at: new Date(Date.now() + RETRY_WAITS_MS[0]), last_error: "Internal error" });
  })));
  return jobs.length;
}

export function startWebhookWorker(db) {
  let stopped = false;
  let timer = null;
  let inFlight = Promise.resolve();
  let idle = false;
  let wokenMidCycle = false;
  const monitor = createWorkerMonitor("webhook", { busyStaleAfterMs: LEASE_MS + 60_000 });
  const backoff = createIdleBackoff({ minMs: 1000, maxMs: 30_000 });
  const schedule = (delay) => {
    if (stopped) return;
    idle = delay > 0;
    timer = setTimeout(() => {
      idle = false;
      tick();
    }, delay);
  };
  const wake = () => {
    if (stopped) return;
    if (!idle) {
      wokenMidCycle = true;
      return;
    }
    idle = false;
    backoff.reset();
    if (timer) clearTimeout(timer);
    timer = setTimeout(tick, 0);
  };
  const stopListening = webhookQueued.listen(wake);
  const tick = () => {
    monitor.cycleStarted();
    wokenMidCycle = false;
    let loopError = null;
    let count = 0;
    inFlight = (async () => {
      try {
        count = await runWebhookCycle(db);
        monitor.progress(count ? "jobs_claimed" : "queue_idle");
      } catch (error) {
        loopError = String(error?.code || error?.name || "WEBHOOK_WORKER_ERROR");
        console.error(`Webhook worker error (${loopError})`);
      } finally {
        monitor.cycleCompleted(loopError);
        schedule(backoff.afterCycle(count > 0 || wokenMidCycle));
      }
    })();
  };
  schedule(0);
  return {
    async stop() {
      stopped = true;
      stopListening();
      if (timer) clearTimeout(timer);
      await inFlight;
      monitor.stop();
    },
  };
}
