import { randomUUID } from "node:crypto";
import { Router } from "express";
import { isProduction } from "../config/env.js";
import { ROLES } from "../middleware/auth.js";
import { asyncRoute } from "../utils.js";
import {
  API_KEYS,
  buildKey,
  eventsForRole,
  grantableScopes,
  KEY_EXPIRY_DAYS,
  MAX_KEYS_PER_USER,
  MAX_WEBHOOKS_PER_USER,
  newWebhookSecret,
  ownerFromCurrentUser,
  ownerRefusal,
  readNewKey,
  readWebhook,
  serializeKey,
  serializeWebhook,
  WEBHOOK_JOBS,
  WEBHOOKS,
} from "../services/developerAccess.js";
import { canOpenPage } from "../services/pageAccess.js";
import { sealSecret } from "../services/secretBox.js";
import { clearWebhookCache, listDeliveries, queueTestEvent, redeliver, serializeDelivery } from "../services/webhooks.js";

// The API keys and Webhooks pages (Developers). Mounted behind sign-in and the
// page check, so only the super admin and those they gave the page get here.
// Everyone manages their own keys and webhooks; the super admin sees and can
// switch off everyone's.
export const developerRouter = Router();

const isRoot = (req) => req.currentUser?.role === ROLES.SUPER_ADMIN;

function ownedFilter(req, id) {
  return isRoot(req) ? { _id: String(id) } : { _id: String(id), owner_email: req.currentUser.email };
}

function listFilter(req) {
  return isRoot(req) && req.query.owner === "all" ? {} : { owner_email: req.currentUser.email };
}

// What this account may give its keys and webhooks, with what is open right now.
developerRouter.get(
  "/catalog",
  asyncRoute(async (req, res) => {
    const owner = ownerFromCurrentUser(req.currentUser);
    if (!canOpenPage(owner, "api-keys") && !canOpenPage(owner, "webhooks")) {
      return res.status(403).json({ detail: "Ask the super admin for access to API keys or Webhooks." });
    }
    const db = req.app.locals.db;
    const scopes = await Promise.all(grantableScopes(owner.role).map(async (scope) => ({
      ...scope,
      unavailable: Object.fromEntries((await Promise.all(scope.actions.map(async (action) => [
        action,
        await ownerRefusal(db, owner, scope.key, action),
      ]))).filter(([, reason]) => reason)),
    })));
    return res.json({
      role: owner.role,
      institute_id: owner.collegeId,
      scopes,
      events: eventsForRole(owner.role),
      key_expiry_days: KEY_EXPIRY_DAYS,
      requires_https: isProduction(),
    });
  })
);

// ---- API keys -------------------------------------------------------------------

developerRouter.get(
  "/keys",
  asyncRoute(async (req, res) => {
    const rows = await req.app.locals.db.collection(API_KEYS).find(listFilter(req)).sort({ created_at: -1 }).limit(500).toArray();
    const now = new Date();
    return res.json({ keys: rows.map((key) => serializeKey(key, now)) });
  })
);

developerRouter.post(
  "/keys",
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const owner = ownerFromCurrentUser(req.currentUser);
    const input = readNewKey(req.body, owner.role);
    if (input.error) return res.status(422).json({ detail: input.error, field: input.field });
    for (const [resource, actions] of Object.entries(input.scopes)) {
      for (const action of actions) {
        const refusal = await ownerRefusal(db, owner, resource, action);
        if (refusal) return res.status(422).json({ detail: refusal, field: "scopes" });
      }
    }
    const active = await db.collection(API_KEYS).find({ owner_email: owner.email, revoked_at: null }).limit(MAX_KEYS_PER_USER + 1).toArray();
    if (active.length >= MAX_KEYS_PER_USER) {
      return res.status(422).json({ detail: `You can have at most ${MAX_KEYS_PER_USER} active keys. Revoke one you no longer use.` });
    }
    const { key, secret } = buildKey({ owner, ...input });
    await db.collection(API_KEYS).insertOne(key);
    return res.status(201).json({ key: serializeKey(key), secret });
  })
);

developerRouter.delete(
  "/keys/:keyId",
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const key = await db.collection(API_KEYS).findOne(ownedFilter(req, req.params.keyId));
    if (!key) return res.status(404).json({ detail: "Key not found" });
    if (key.revoked_at) return res.json({ key: serializeKey(key) });
    const now = new Date();
    await db.collection(API_KEYS).updateOne(
      { _id: key._id, revoked_at: null },
      { $set: { revoked_at: now, revoked_by: req.currentUser.email, updated_at: now } }
    );
    return res.json({ key: serializeKey({ ...key, revoked_at: now, revoked_by: req.currentUser.email }) });
  })
);

// ---- webhooks -------------------------------------------------------------------

developerRouter.get(
  "/webhooks",
  asyncRoute(async (req, res) => {
    const rows = await req.app.locals.db.collection(WEBHOOKS).find(listFilter(req)).sort({ created_at: -1 }).limit(500).toArray();
    return res.json({ webhooks: rows.map(serializeWebhook) });
  })
);

developerRouter.post(
  "/webhooks",
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const owner = ownerFromCurrentUser(req.currentUser);
    const input = readWebhook(req.body, owner.role, { requireHttps: isProduction() });
    if (input.error) return res.status(422).json({ detail: input.error, field: input.field });
    const count = await db.collection(WEBHOOKS).find({ owner_email: owner.email }).limit(MAX_WEBHOOKS_PER_USER + 1).toArray();
    if (count.length >= MAX_WEBHOOKS_PER_USER) {
      return res.status(422).json({ detail: `You can have at most ${MAX_WEBHOOKS_PER_USER} webhooks.` });
    }
    const secret = newWebhookSecret();
    const now = new Date();
    const hook = {
      _id: randomUUID(),
      name: input.value.name,
      url: input.value.url,
      events: input.value.events,
      active: input.value.active ?? true,
      owner_email: owner.email,
      owner_role: owner.role,
      college_id: owner.collegeId || null,
      secret_sealed: sealSecret(secret),
      secret_hint: `${secret.slice(0, 10)}…${secret.slice(-4)}`,
      consecutive_failures: 0,
      created_at: now,
      updated_at: now,
    };
    await db.collection(WEBHOOKS).insertOne(hook);
    clearWebhookCache();
    return res.status(201).json({ webhook: serializeWebhook(hook), secret });
  })
);

async function findHook(req, res) {
  const hook = await req.app.locals.db.collection(WEBHOOKS).findOne(ownedFilter(req, req.params.webhookId));
  if (!hook) res.status(404).json({ detail: "Webhook not found" });
  return hook;
}

developerRouter.patch(
  "/webhooks/:webhookId",
  asyncRoute(async (req, res) => {
    const hook = await findHook(req, res);
    if (!hook) return undefined;
    const input = readWebhook(req.body, hook.owner_role, { requireHttps: isProduction(), partial: true });
    if (input.error) return res.status(422).json({ detail: input.error, field: input.field });
    const set = { ...input.value, updated_at: new Date() };
    if (input.value.active) {
      set.consecutive_failures = 0;
      set.disabled_reason = null;
    }
    await req.app.locals.db.collection(WEBHOOKS).updateOne({ _id: hook._id }, { $set: set });
    clearWebhookCache();
    return res.json({ webhook: serializeWebhook({ ...hook, ...set }) });
  })
);

developerRouter.delete(
  "/webhooks/:webhookId",
  asyncRoute(async (req, res) => {
    const hook = await findHook(req, res);
    if (!hook) return undefined;
    const db = req.app.locals.db;
    await db.collection(WEBHOOKS).deleteOne({ _id: hook._id });
    await db.collection(WEBHOOK_JOBS).deleteMany({ webhook_id: String(hook._id), status: "queued" });
    clearWebhookCache();
    return res.json({ deleted: true });
  })
);

developerRouter.post(
  "/webhooks/:webhookId/rotate-secret",
  asyncRoute(async (req, res) => {
    const hook = await findHook(req, res);
    if (!hook) return undefined;
    const secret = newWebhookSecret();
    const set = { secret_sealed: sealSecret(secret), secret_hint: `${secret.slice(0, 10)}…${secret.slice(-4)}`, updated_at: new Date() };
    await req.app.locals.db.collection(WEBHOOKS).updateOne({ _id: hook._id }, { $set: set });
    return res.json({ webhook: serializeWebhook({ ...hook, ...set }), secret });
  })
);

developerRouter.post(
  "/webhooks/:webhookId/test",
  asyncRoute(async (req, res) => {
    const hook = await findHook(req, res);
    if (!hook) return undefined;
    if (!hook.active) return res.status(422).json({ detail: "Switch the webhook on to send a test." });
    const job = await queueTestEvent(req.app.locals.db, hook);
    return res.status(202).json({ delivery: serializeDelivery(job) });
  })
);

developerRouter.get(
  "/webhooks/:webhookId/deliveries",
  asyncRoute(async (req, res) => {
    const hook = await findHook(req, res);
    if (!hook) return undefined;
    return res.json({ deliveries: await listDeliveries(req.app.locals.db, hook._id) });
  })
);

developerRouter.post(
  "/webhooks/:webhookId/deliveries/:deliveryId/redeliver",
  asyncRoute(async (req, res) => {
    const hook = await findHook(req, res);
    if (!hook) return undefined;
    if (!hook.active) return res.status(422).json({ detail: "Switch the webhook on to send again." });
    const db = req.app.locals.db;
    const job = await db.collection(WEBHOOK_JOBS).findOne({ _id: String(req.params.deliveryId), webhook_id: String(hook._id) });
    if (!job) return res.status(404).json({ detail: "Delivery not found" });
    const again = await redeliver(db, hook, job);
    return res.status(202).json({ delivery: serializeDelivery(again) });
  })
);
