import { Router } from "express";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { asyncRoute } from "../utils.js";
import { isElevated, requireSuperAdmin, ROLES } from "../middleware/auth.js";
import { requirePage } from "../services/pageAccess.js";
import { isPhotoStorageConfigured } from "../services/photoStorage.js";
import {
  activeInstitutes,
  ATTACHMENT_MAX_BYTES,
  buildMessage,
  buildTicket,
  canAddMessage,
  findInstitute,
  getSupportSettings,
  isTicketToken,
  MAX_ATTACHMENTS,
  nextTicketNumber,
  notifyRequesterOfReply,
  notifyRequesterResolved,
  notifySupportTeam,
  readMessageBody,
  readNewTicket,
  removeAttachments,
  safely,
  saveSupportSettings,
  serializeTicket,
  statusAfterMessage,
  storeAttachments,
  TICKET_SOURCES,
  TICKET_STATUSES,
  TICKETS,
  validateSupportSettings,
} from "../services/supportTickets.js";
import { emitWebhookEvent } from "../services/webhooks.js";
import { publicTicket } from "../services/publicResources.js";

// Signed in: BOAs raise and follow their institute's tickets (Help Desk);
// admins answer every ticket (Support) and choose who is emailed.
export const supportRouter = Router();
// Public: the support form anyone can open, and each ticket's private status link.
export const publicSupportRouter = Router();

const TICKET_NOT_FOUND = "This ticket was not found.";
const STATUS_LINK_NOT_FOUND = "This ticket link is not valid. Check the link in your email.";

function limiter(limit, message) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { detail: message },
  });
}

const publicReadLimiter = limiter(200, "Too many requests. Please try again in a few minutes.");
const publicCreateLimiter = limiter(10, "Too many tickets were sent from here. Please try again in a few minutes.");
const publicReplyLimiter = limiter(30, "Too many replies were sent from here. Please try again in a few minutes.");

// Each request can hold five 10 MB pictures in memory, so only a few are
// received at once; the rest are asked to retry in a moment.
const MAX_ACTIVE_UPLOADS = 4;
let activeUploads = 0;

function uploadGate(_req, res, next) {
  if (activeUploads >= MAX_ACTIVE_UPLOADS) {
    res.set("Retry-After", "10");
    return res.status(503).json({ detail: "Many messages are being sent right now. Please wait a few seconds and try again." });
  }
  activeUploads += 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeUploads -= 1;
  };
  res.once("finish", release);
  res.once("close", release);
  return next();
}

const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: ATTACHMENT_MAX_BYTES,
    files: MAX_ATTACHMENTS,
    fields: 12,
    fieldSize: 256 * 1024,
    parts: MAX_ATTACHMENTS + 12,
  },
});

function receiveAttachments(req, res, next) {
  attachmentUpload.fields([{ name: "attachments", maxCount: MAX_ATTACHMENTS }])(req, res, (error) => {
    if (!error) return next();
    if (error.code === "LIMIT_FILE_SIZE") return res.status(413).json({ detail: "Each picture must be 10 MB or smaller." });
    if (error.code === "LIMIT_FILE_COUNT" || error.code === "LIMIT_UNEXPECTED_FILE") {
      return res.status(422).json({ detail: `Attach at most ${MAX_ATTACHMENTS} pictures to one message.` });
    }
    return res.status(400).json({ detail: "The message could not be read. Please try again." });
  });
}

function uploadedFiles(req) {
  return Array.isArray(req.files?.attachments) ? req.files.attachments : [];
}

// Stores the pictures of a message, or answers the request with why not.
async function attachmentsOrRefuse(res, ticketId, files) {
  if (!files.length) return { attachments: [] };
  if (files.some((file) => !file?.buffer?.length)) {
    res.status(422).json({ detail: "One of the pictures is empty. Please choose it again." });
    return null;
  }
  if (!isPhotoStorageConfigured()) {
    res.status(503).json({ detail: "Pictures cannot be attached right now. Send the message without them, or try again later." });
    return null;
  }
  const stored = await storeAttachments(ticketId, files);
  if (stored.error) {
    res.status(stored.status).json({ detail: stored.error });
    return null;
  }
  return stored;
}

// Webhooks: what changed on a ticket, as each role may see it.
function ticketEvent(db, type, ticket, message = null) {
  return emitWebhookEvent(db, type, {
    collegeId: ticket.college_id,
    data: async (role) => ({
      ticket: await publicTicket(ticket, { role, withMessages: false }),
      ...(message
        ? {
          message: {
            id: message.id,
            kind: message.kind,
            author: message.author,
            author_name: message.author === "support" && role === "BOA" ? "Support team" : message.author_name,
            text: message.text || "",
            created_at: message.created_at,
          },
        }
        : {}),
    }),
  });
}

// Creates a ticket from a checked request. Answers the request itself.
// Also used by the public API (no pictures there).
export async function createTicket(req, res, { college, source, createdBy, fields }) {
  const db = req.app.locals.db;
  const files = uploadedFiles(req);
  const number = await nextTicketNumber(db);
  const now = new Date();
  const ticket = buildTicket({
    number,
    college,
    source,
    createdBy,
    requester: fields.requester,
    subject: fields.subject,
    message: buildMessage({
      kind: "original",
      author: "requester",
      authorName: fields.requester.name,
      authorEmail: fields.requester.email,
      body: fields.body,
      text: fields.text,
      now,
    }),
    now,
  });
  const stored = await attachmentsOrRefuse(res, ticket._id, files);
  if (!stored) return null;
  ticket.messages[0].attachments = stored.attachments;
  try {
    await db.collection(TICKETS).insertOne(ticket);
  } catch (error) {
    await removeAttachments(stored.attachments);
    throw error;
  }
  await safely(() => notifySupportTeam(db, ticket, ticket.messages[0], "new"), "new ticket");
  await ticketEvent(db, "support_ticket.created", ticket, ticket.messages[0]);
  return ticket;
}

// Adds a message to a ticket the caller may see, then queues its emails.
// `filter` scopes the ticket (an institute, or a status token).
export async function addMessage(req, res, { filter, author, kind, authorName, authorEmail }) {
  const db = req.app.locals.db;
  const ticket = await db.collection(TICKETS).findOne(filter);
  if (!ticket) return { status: 404 };
  if (!canAddMessage(ticket)) return { status: 422, detail: "This ticket has too many messages. Please raise a new ticket." };
  const message = readMessageBody(req.body?.body);
  if (message.error) return { status: 422, detail: message.error };
  const files = uploadedFiles(req);
  if (!message.text.trim() && !files.length) return { status: 422, detail: "Write a message or attach a picture." };

  const stored = await attachmentsOrRefuse(res, ticket._id, files);
  if (!stored) return { answered: true };
  const now = new Date();
  const entry = buildMessage({
    kind,
    author,
    authorName,
    authorEmail,
    body: message.body,
    text: message.text,
    attachments: stored.attachments,
    now,
  });
  const status = statusAfterMessage(ticket.status, { author, kind });
  const set = { status, updated_at: now };
  if (kind !== "note") {
    set.last_message_at = now;
    set.last_message_by = author;
  }
  if (ticket.status === "resolved" && status !== "resolved") {
    set.resolved_at = null;
    set.resolved_by = null;
  }
  if (ticket.status !== "resolved" && status === "resolved") {
    set.resolved_at = now;
    set.resolved_by = authorEmail || null;
  }
  let updated;
  try {
    const result = await db.collection(TICKETS).findOneAndUpdate(
      { _id: ticket._id },
      { $push: { messages: entry }, $set: set, $inc: { message_count: 1 } },
      { returnDocument: "after" }
    );
    updated = result?.value || result;
  } catch (error) {
    await removeAttachments(stored.attachments);
    throw error;
  }
  if (!updated) {
    await removeAttachments(stored.attachments);
    return { status: 404 };
  }
  if (kind === "reply" && author === "support") {
    await safely(() => notifyRequesterOfReply(db, updated, entry), "reply");
  }
  if (author === "requester") {
    await safely(() => notifySupportTeam(db, updated, entry, "reply"), "requester reply");
  }
  if (kind !== "note") await ticketEvent(db, "support_ticket.replied", updated, entry);
  if (updated.status !== ticket.status) await ticketEvent(db, "support_ticket.status_changed", updated);
  return { ticket: updated };
}

// Moves a ticket to a status (support team only). Emails the requester when it
// is resolved. Returns { ticket } or { status, detail }.
export async function changeTicketStatus(db, ticketId, status, byEmail) {
  if (!TICKET_STATUSES.includes(status)) return { status: 422, detail: "Choose Open, In progress or Resolved" };
  const ticket = await db.collection(TICKETS).findOne({ _id: String(ticketId) });
  if (!ticket) return { status: 404, detail: TICKET_NOT_FOUND };
  if (ticket.status === status) return { ticket };
  const now = new Date();
  const resolving = status === "resolved";
  const result = await db.collection(TICKETS).findOneAndUpdate(
    { _id: ticket._id, status: ticket.status },
    {
      $set: {
        status,
        updated_at: now,
        resolved_at: resolving ? now : null,
        resolved_by: resolving ? byEmail : null,
      },
    },
    { returnDocument: "after" }
  );
  const updated = result?.value || result;
  if (!updated) return { status: 409, detail: "This ticket was just changed by someone else. Reload it and try again." };
  if (resolving) await safely(() => notifyRequesterResolved(db, updated), "resolved");
  await ticketEvent(db, "support_ticket.status_changed", updated);
  return { ticket: updated };
}

// ---- signed in -------------------------------------------------------------

function ticketScope(currentUser) {
  if (isElevated(currentUser?.role)) return {};
  return { college_id: String(currentUser?.collegeId || "__none__") };
}

function audienceFor(currentUser) {
  return isElevated(currentUser?.role) ? "support" : "requester";
}

function matchesSearch(ticket, q) {
  if (!q) return true;
  const needle = q.toLowerCase();
  return [
    ticket.code,
    ticket.subject,
    ticket.college_name,
    ticket.requester?.name,
    ticket.requester?.email,
    ticket.requester?.mobile,
  ].some((value) => String(value || "").toLowerCase().includes(needle));
}

supportRouter.get(
  "/tickets",
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const scope = ticketScope(req.currentUser);
    const status = typeof req.query.status === "string" ? req.query.status : "";
    const source = typeof req.query.source === "string" ? req.query.source : "";
    const collegeId = typeof req.query.college_id === "string" ? req.query.college_id : "";
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    if (status && status !== "all" && !TICKET_STATUSES.includes(status)) {
      return res.status(422).json({ detail: "Unknown status" });
    }
    if (source && !TICKET_SOURCES.includes(source)) return res.status(422).json({ detail: "Unknown source" });

    const filter = { ...scope };
    if (collegeId && isElevated(req.currentUser?.role)) filter.college_id = collegeId;
    if (source) filter.source = source;
    const rows = (await db.collection(TICKETS).find(filter).sort({ created_at: -1 }).limit(3000).toArray())
      .filter((ticket) => matchesSearch(ticket, q));
    const counts = { all: rows.length, open: 0, in_progress: 0, resolved: 0 };
    for (const ticket of rows) {
      if (Object.hasOwn(counts, ticket.status)) counts[ticket.status] += 1;
    }
    const shown = status && status !== "all" ? rows.filter((ticket) => ticket.status === status) : rows;
    const audience = audienceFor(req.currentUser);
    const tickets = await Promise.all(shown.map((ticket) => serializeTicket(ticket, { audience, withMessages: false })));
    return res.json({ tickets, counts });
  })
);

supportRouter.post(
  "/tickets",
  uploadGate,
  receiveAttachments,
  asyncRoute(async (req, res) => {
    if (req.currentUser?.role !== ROLES.BOA) {
      return res.status(403).json({ detail: "Tickets are raised from an institute's Help Desk. Answer them from Support." });
    }
    const db = req.app.locals.db;
    const college = await findInstitute(db, String(req.currentUser.collegeId || ""));
    if (!college) return res.status(422).json({ detail: "Your account is not linked to an active institute." });
    const fields = readNewTicket(req.body);
    if (Object.keys(fields.errors).length) {
      return res.status(422).json({ detail: "Please fix the fields marked in red.", errors: fields.errors });
    }
    const ticket = await createTicket(req, res, {
      college,
      source: "helpdesk",
      createdBy: req.currentUser.email,
      fields,
    });
    if (!ticket) return undefined;
    return res.status(201).json({ ticket: await serializeTicket(ticket, { audience: "requester" }) });
  })
);

supportRouter.get(
  "/tickets/:ticketId",
  asyncRoute(async (req, res) => {
    const ticket = await req.app.locals.db.collection(TICKETS).findOne({
      _id: String(req.params.ticketId),
      ...ticketScope(req.currentUser),
    });
    if (!ticket) return res.status(404).json({ detail: TICKET_NOT_FOUND });
    return res.json({ ticket: await serializeTicket(ticket, { audience: audienceFor(req.currentUser) }) });
  })
);

supportRouter.post(
  "/tickets/:ticketId/messages",
  uploadGate,
  receiveAttachments,
  asyncRoute(async (req, res) => {
    const support = isElevated(req.currentUser?.role);
    const kind = String(req.body?.kind || "reply");
    if (!["reply", "note"].includes(kind)) return res.status(422).json({ detail: "kind must be reply or note" });
    if (kind === "note" && !support) return res.status(403).json({ detail: "Only the support team can add internal notes." });
    const db = req.app.locals.db;
    const filter = { _id: String(req.params.ticketId), ...ticketScope(req.currentUser) };
    let authorName = req.currentUser.email;
    if (!support) {
      const ticket = await db.collection(TICKETS).findOne(filter);
      if (ticket?.created_by === req.currentUser.email && ticket.requester?.name) authorName = ticket.requester.name;
    }
    const result = await addMessage(req, res, {
      filter,
      author: support ? "support" : "requester",
      kind,
      authorName,
      authorEmail: req.currentUser.email,
    });
    if (result.answered) return undefined;
    if (result.status === 404) return res.status(404).json({ detail: TICKET_NOT_FOUND });
    if (result.status) return res.status(result.status).json({ detail: result.detail });
    return res.status(201).json({ ticket: await serializeTicket(result.ticket, { audience: audienceFor(req.currentUser) }) });
  })
);

supportRouter.patch(
  "/tickets/:ticketId/status",
  requireSuperAdmin,
  asyncRoute(async (req, res) => {
    const result = await changeTicketStatus(req.app.locals.db, req.params.ticketId, String(req.body?.status || ""), req.currentUser.email);
    if (result.status) return res.status(result.status).json({ detail: result.detail });
    return res.json({ ticket: await serializeTicket(result.ticket) });
  })
);

supportRouter.get(
  "/settings",
  requirePage("settings"),
  asyncRoute(async (req, res) => res.json(await getSupportSettings(req.app.locals.db)))
);

supportRouter.put(
  "/settings",
  requirePage("settings"),
  asyncRoute(async (req, res) => {
    const result = validateSupportSettings(req.body);
    if (!result.valid) return res.status(422).json({ detail: result.detail });
    return res.json(await saveSupportSettings(req.app.locals.db, result.value, req.currentUser?.email || null));
  })
);

// ---- public ----------------------------------------------------------------

publicSupportRouter.get(
  "/institutes",
  publicReadLimiter,
  asyncRoute(async (req, res) => {
    const institutes = await activeInstitutes(req.app.locals.db);
    return res.json({
      institutes: institutes.map(({ id, name, location }) => ({ id, name, location })),
      limits: { max_attachments: MAX_ATTACHMENTS, max_file_mb: ATTACHMENT_MAX_BYTES / (1024 * 1024) },
    });
  })
);

publicSupportRouter.post(
  "/tickets",
  publicCreateLimiter,
  uploadGate,
  receiveAttachments,
  asyncRoute(async (req, res) => {
    const db = req.app.locals.db;
    const fields = readNewTicket(req.body);
    const errors = { ...fields.errors };
    const college = await findInstitute(db, typeof req.body?.institute_id === "string" ? req.body.institute_id : "");
    if (!college) errors.institute_id = "Select your institute";
    if (Object.keys(errors).length) {
      return res.status(422).json({ detail: "Please fix the fields marked in red.", errors });
    }
    const ticket = await createTicket(req, res, { college, source: "public", createdBy: null, fields });
    if (!ticket) return undefined;
    return res.status(201).json({
      ticket: await serializeTicket(ticket, { audience: "requester" }),
      token: ticket.token,
    });
  })
);

publicSupportRouter.get(
  "/tickets/:token",
  publicReadLimiter,
  asyncRoute(async (req, res) => {
    res.set("Referrer-Policy", "no-referrer");
    if (!isTicketToken(req.params.token)) return res.status(404).json({ detail: STATUS_LINK_NOT_FOUND });
    const ticket = await req.app.locals.db.collection(TICKETS).findOne({ token: req.params.token });
    if (!ticket) return res.status(404).json({ detail: STATUS_LINK_NOT_FOUND });
    return res.json({ ticket: await serializeTicket(ticket, { audience: "requester" }) });
  })
);

publicSupportRouter.post(
  "/tickets/:token/messages",
  publicReplyLimiter,
  uploadGate,
  receiveAttachments,
  asyncRoute(async (req, res) => {
    if (!isTicketToken(req.params.token)) return res.status(404).json({ detail: STATUS_LINK_NOT_FOUND });
    const db = req.app.locals.db;
    const ticket = await db.collection(TICKETS).findOne({ token: req.params.token });
    if (!ticket) return res.status(404).json({ detail: STATUS_LINK_NOT_FOUND });
    const result = await addMessage(req, res, {
      filter: { _id: ticket._id, token: req.params.token },
      author: "requester",
      kind: "reply",
      authorName: ticket.requester?.name || "Requester",
      authorEmail: ticket.requester?.email || null,
    });
    if (result.answered) return undefined;
    if (result.status === 404) return res.status(404).json({ detail: STATUS_LINK_NOT_FOUND });
    if (result.status) return res.status(result.status).json({ detail: result.detail });
    return res.status(201).json({ ticket: await serializeTicket(result.ticket, { audience: "requester" }) });
  })
);
