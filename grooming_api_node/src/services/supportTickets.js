// Help desk tickets.
//
// An institute raises a ticket in two ways, and both land in the same Support
// inbox for admins:
//   - "helpdesk": a BOA signed in to the app (Help Desk). The institute is the
//     BOA's own; every BOA of that institute sees its tickets.
//   - "public":   anyone, through the public support form, choosing the
//     institute. They follow the ticket through a private status link.
//
// A ticket is one document holding its whole conversation:
//   messages: [{ id, kind: "original" | "reply" | "note", author: "requester" | "support",
//                author_name, author_email, body, text, attachments, created_at }]
// "note" is an internal note: admins only, never shown to or emailed to the
// requester. Status runs open -> in_progress -> resolved: an admin who starts a
// reply moves an open ticket to in progress, sending the reply resolves it, and
// a requester's reply reopens a resolved one.
//
// Message bodies are never stored as HTML. The editor sends a small document
// (paragraphs and lists of text runs marked bold, italic, underline, strike or
// as a link), which is checked here field by field. Screens and emails build
// their own markup from it, escaping every piece of text, so nothing a person
// types can ever run as code.

import crypto from "node:crypto";
import sharp from "sharp";
import { appUrl } from "../config/env.js";
import { createDocument } from "../utils.js";
import { formPhotoImage, mapWithLimit } from "./instituteForms.js";
import { enqueueMailJob } from "./mailWorker.js";
import { deletePhoto, getPhotoUrl, uploadPhoto } from "./photoStorage.js";
import { getSetting, saveSetting } from "../stores/settingsStore.js";
import { readMessageBody } from "./supportBody.js";

export { BODY_TEXT_MAX, bodyToHtml, bodyToText, readMessageBody } from "./supportBody.js";

export const TICKETS = "support_tickets";
export const TICKET_STATUSES = Object.freeze(["open", "in_progress", "resolved"]);
export const TICKET_SOURCES = Object.freeze(["helpdesk", "public"]);
export const MESSAGE_KINDS = Object.freeze(["original", "reply", "note"]);

export const SUBJECT_MAX = 150;
export const NAME_MAX = 80;
export const MAX_ATTACHMENTS = 5;
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const MAX_SUPPORT_EMAILS = 20;
const MAX_MESSAGES = 300;
const ATTACHMENT_MAX_PIXELS = 80_000_000;
const STORAGE_CONCURRENCY = 4;
const EMAIL_PATTERN = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const SETTINGS_ID = "support_settings";
const COUNTER_ID = "support_ticket_counter";
const FIRST_TICKET_NUMBER = 1001;
const ACTIVE = { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] };

// ---- the requester -----------------------------------------------------------

function cleanText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function normalizeMobile(value) {
  const text = cleanText(value);
  const digits = text.replace(/[\s()-]/g, "");
  return /^\+?\d{10,15}$/.test(digits) ? digits : null;
}

export function isValidEmail(value) {
  const email = cleanText(value).toLowerCase();
  return email.length <= 254 && EMAIL_PATTERN.test(email);
}

// Name, mobile, email, subject and body of a new ticket, with one message per
// field that is missing or wrong (keyed like the form's fields).
export function readNewTicket(raw = {}) {
  const errors = {};
  const name = cleanText(raw.name);
  if (!name) errors.name = "Enter your name";
  else if (name.length > NAME_MAX) errors.name = `Use ${NAME_MAX} characters or fewer`;

  const mobile = normalizeMobile(raw.mobile);
  if (!cleanText(raw.mobile)) errors.mobile = "Enter your mobile number";
  else if (!mobile) errors.mobile = "Enter a valid mobile number (10 to 15 digits)";

  const email = cleanText(raw.email).toLowerCase();
  if (!email) errors.email = "Enter your email address";
  else if (!isValidEmail(email)) errors.email = "Enter a valid email address";

  const subject = cleanText(raw.subject);
  if (!subject) errors.subject = "Enter a subject";
  else if (subject.length > SUBJECT_MAX) errors.subject = `Use ${SUBJECT_MAX} characters or fewer`;

  const message = readMessageBody(raw.body);
  if (message.error) errors.body = message.error;
  else if (!message.text.trim()) errors.body = "Describe the problem";

  return {
    errors,
    requester: { name, mobile: mobile || "", email },
    subject,
    body: message.body || [],
    text: message.text || "",
  };
}

// ---- attachments -------------------------------------------------------------

export function attachmentKey(ticketId, attachmentId, extension) {
  const safeTicket = String(ticketId).replace(/[^A-Za-z0-9_-]/g, "");
  return `support/${safeTicket}/${attachmentId}.${extension}`;
}

// Stores the attached pictures of one message. { attachments } or { status, error }.
// Pictures are kept at their size and quality (JPEG, PNG, WebP as sent; other
// formats become a JPEG), like the institute form's photos.
export async function storeAttachments(ticketId, files = []) {
  const results = await mapWithLimit(files, STORAGE_CONCURRENCY, async (file) => {
    let image;
    try {
      image = await formPhotoImage(file.buffer);
      await sharp(image.buffer, { failOn: "error", limitInputPixels: ATTACHMENT_MAX_PIXELS }).stats();
    } catch {
      return { error: `${String(file.originalname || "A file").slice(0, 80)} is not a picture that can be opened. Attach images only (JPG, PNG, WebP, HEIC).`, status: 422 };
    }
    const id = crypto.randomBytes(9).toString("base64url");
    const key = attachmentKey(ticketId, id, image.extension);
    const stored = await uploadPhoto({ key, body: image.buffer, mimeType: image.mimeType, metadata: { ticket_id: String(ticketId), kind: "support" } });
    if (!stored.stored) return { error: "The pictures could not be saved right now. Please try again.", status: 502 };
    return {
      attachment: {
        id,
        key,
        name: String(file.originalname || "picture").replace(/[^\w .()-]/g, "_").slice(0, 120),
        mime_type: image.mimeType,
        width: image.width,
        height: image.height,
        bytes: image.buffer.length,
      },
    };
  });
  const failed = results.find((result) => result.error);
  const attachments = results.filter((result) => result.attachment).map((result) => result.attachment);
  if (failed) {
    await removeAttachments(attachments);
    return { status: failed.status, error: failed.error };
  }
  return { attachments };
}

export async function removeAttachments(attachments = []) {
  await mapWithLimit(attachments.map((item) => item?.key).filter(Boolean), STORAGE_CONCURRENCY, (key) => deletePhoto(key));
}

// ---- settings: who is emailed about new tickets ------------------------------

export function normalizeSupportEmails(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? "").split(/[,;\s]+/);
  const emails = [];
  for (const value of list) {
    const email = cleanText(value).toLowerCase();
    if (!email || !isValidEmail(email) || emails.includes(email)) continue;
    emails.push(email);
  }
  return emails;
}

export function validateSupportSettings(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { valid: false, detail: "Support settings must be an object" };
  const unknown = Object.keys(body).filter((key) => key !== "emails");
  if (unknown.length) return { valid: false, detail: `Unsupported support settings: ${unknown.join(", ")}` };
  if (!Array.isArray(body.emails)) return { valid: false, detail: "emails must be a list of email addresses" };
  const invalid = body.emails.map((value) => cleanText(value)).filter((value) => value && !isValidEmail(value));
  if (invalid.length) return { valid: false, detail: `Not a valid email address: ${invalid[0].slice(0, 120)}` };
  const emails = normalizeSupportEmails(body.emails);
  if (emails.length > MAX_SUPPORT_EMAILS) return { valid: false, detail: `Add at most ${MAX_SUPPORT_EMAILS} email addresses` };
  return { valid: true, value: { emails } };
}

export async function getSupportSettings(db) {
  const stored = await getSetting(db, SETTINGS_ID);
  return { emails: normalizeSupportEmails(stored?.emails || []) };
}

export async function saveSupportSettings(db, value, updatedBy = null) {
  const now = new Date();
  await saveSetting(db, SETTINGS_ID, {
    set: { emails: value.emails, updated_at: now, updated_by: updatedBy || null },
    setOnInsert: { _id: SETTINGS_ID, created_at: now },
  });
  return getSupportSettings(db);
}

// ---- tickets -----------------------------------------------------------------

export function newMessageId() {
  return crypto.randomBytes(9).toString("base64url");
}

export function newTicketToken() {
  return crypto.randomBytes(24).toString("base64url");
}

export function isTicketToken(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{24,64}$/.test(value);
}

export function ticketCode(number) {
  return `HD-${number}`;
}

// The next ticket number (1001, 1002, ...), counted atomically.
export async function nextTicketNumber(db) {
  const result = await db.collection("app_settings").findOneAndUpdate(
    { _id: COUNTER_ID },
    { $inc: { seq: 1 }, $setOnInsert: { created_at: new Date() } },
    { upsert: true, returnDocument: "after" }
  );
  // The store returns the document itself; a MongoDB driver wraps it in { value }.
  const doc = result && typeof result.seq === "number" ? result : result?.value;
  const seq = Number(doc?.seq);
  if (!Number.isSafeInteger(seq) || seq < 1) throw new Error("The ticket number could not be counted");
  return FIRST_TICKET_NUMBER - 1 + seq;
}

export async function activeInstitutes(db) {
  const colleges = await db.collection("colleges").find(ACTIVE).limit(1000).toArray();
  return colleges
    .map((college) => ({ id: String(college._id), name: String(college.name || ""), location: String(college.location || "") }))
    .filter((college) => college.name)
    .sort((left, right) => left.name.localeCompare(right.name));
}

export async function findInstitute(db, collegeId) {
  if (typeof collegeId !== "string" || !collegeId) return null;
  return db.collection("colleges").findOne({ $and: [{ _id: { $in: [collegeId] } }, ACTIVE] });
}

export function buildTicket({ number, college, source, createdBy = null, requester, subject, message, now = new Date() }) {
  return createDocument({
    number,
    code: ticketCode(number),
    college_id: String(college._id),
    college_name: college.name,
    source,
    created_by: createdBy,
    requester,
    subject,
    status: "open",
    token: newTicketToken(),
    messages: [message],
    message_count: 1,
    created_at: now,
    updated_at: now,
    last_message_at: now,
    last_message_by: "requester",
    resolved_at: null,
    resolved_by: null,
  });
}

export function buildMessage({ id = newMessageId(), kind, author, authorName, authorEmail, body, text, attachments = [], now = new Date() }) {
  return {
    id,
    kind,
    author,
    author_name: authorName,
    author_email: authorEmail || null,
    body,
    text,
    attachments,
    created_at: now,
  };
}

export function canAddMessage(ticket) {
  return (ticket?.messages?.length || 0) < MAX_MESSAGES;
}

// What a reply does to the status: the support team's reply resolves the ticket;
// a requester's reply reopens a resolved one. Notes change nothing.
export function statusAfterMessage(status, { author, kind }) {
  if (kind === "note") return status;
  if (author === "support") return "resolved";
  if (author === "requester" && status === "resolved") return "open";
  return status;
}

// Where the requester follows the ticket: the app for a BOA's ticket, the
// private status link for a public one.
export function requesterTicketPath(ticket) {
  return ticket.source === "public" ? `/support-form/ticket/${ticket.token}` : `/help-desk/${ticket._id}`;
}

export function staffTicketPath(ticket) {
  return `/support/${ticket._id}`;
}

function absoluteUrl(path) {
  const origin = appUrl();
  return origin ? `${origin}${path}` : path;
}

async function attachmentView(attachment, expiresIn) {
  return {
    id: attachment.id,
    name: attachment.name,
    width: attachment.width || null,
    height: attachment.height || null,
    bytes: attachment.bytes || null,
    url: await getPhotoUrl(attachment.key, { expiresIn }),
  };
}

// The ticket as a screen shows it. `audience` "support" sees internal notes and
// the requester's contact details; "requester" sees neither the notes nor who
// on the support team wrote (only "Support team").
export async function serializeTicket(ticket, { audience = "support", withMessages = true, expiresIn = 3600 } = {}) {
  const forSupport = audience === "support";
  const visible = (ticket.messages || []).filter((message) => forSupport || message.kind !== "note");
  const original = (ticket.messages || []).find((message) => message.kind === "original");
  const view = {
    _id: String(ticket._id),
    code: ticket.code,
    number: ticket.number,
    college_id: String(ticket.college_id),
    college_name: ticket.college_name || "",
    source: TICKET_SOURCES.includes(ticket.source) ? ticket.source : "helpdesk",
    requester: ticket.requester || { name: "", mobile: "", email: "" },
    subject: ticket.subject,
    status: TICKET_STATUSES.includes(ticket.status) ? ticket.status : "open",
    preview: String(original?.text || "").slice(0, 160),
    reply_count: visible.filter((message) => message.kind !== "original").length,
    created_at: ticket.created_at,
    updated_at: ticket.updated_at,
    last_message_at: ticket.last_message_at || ticket.created_at,
    last_message_by: ticket.last_message_by || "requester",
    resolved_at: ticket.resolved_at || null,
  };
  if (forSupport) {
    view.created_by = ticket.created_by || null;
    view.resolved_by = ticket.resolved_by || null;
  }
  if (!withMessages) return view;
  view.messages = await Promise.all(visible.map(async (message) => ({
    id: message.id,
    kind: message.kind,
    author: message.author,
    author_name: message.author === "support" && !forSupport ? "Support team" : message.author_name,
    ...(forSupport ? { author_email: message.author_email || null } : {}),
    body: Array.isArray(message.body) ? message.body : [],
    created_at: message.created_at,
    attachments: await Promise.all((message.attachments || []).map((item) => attachmentView(item, expiresIn))),
  })));
  return view;
}

// ---- emails ------------------------------------------------------------------

function mailPayload(ticket, message) {
  return {
    ticket_id: String(ticket._id),
    code: ticket.code,
    subject: ticket.subject,
    institute: ticket.college_name || "",
    requester: ticket.requester,
    source: ticket.source,
    status: ticket.status,
    message_body: message ? message.body : [],
    attachment_count: message ? (message.attachments || []).length : 0,
  };
}

// To the support emails in Settings -> Config: a new ticket, or the requester's
// reply on one. Nothing is sent when no support email is set.
export async function notifySupportTeam(db, ticket, message, event) {
  const { emails } = await getSupportSettings(db);
  if (!emails.length) return false;
  return enqueueMailJob(db, {
    id: `support:${ticket._id}:${message.id}:staff`,
    type: "support_staff_notice",
    toEmail: emails.join(","),
    payload: { ...mailPayload(ticket, message), event, url: absoluteUrl(staffTicketPath(ticket)) },
  });
}

// To the person who raised the ticket: a reply from the support team. A reply
// resolves the ticket, so this one email also tells them it is resolved.
export async function notifyRequesterOfReply(db, ticket, message) {
  if (!isValidEmail(ticket.requester?.email)) return false;
  return enqueueMailJob(db, {
    id: `support:${ticket._id}:${message.id}:requester`,
    type: "support_reply",
    toEmail: ticket.requester.email,
    payload: { ...mailPayload(ticket, message), url: absoluteUrl(requesterTicketPath(ticket)) },
  });
}

// To the person who raised the ticket: it has been resolved.
export async function notifyRequesterResolved(db, ticket) {
  if (!isValidEmail(ticket.requester?.email)) return false;
  const at = new Date(ticket.resolved_at || Date.now()).getTime();
  return enqueueMailJob(db, {
    id: `support:${ticket._id}:resolved:${at}`,
    type: "support_resolved",
    toEmail: ticket.requester.email,
    payload: { ...mailPayload(ticket, null), url: absoluteUrl(requesterTicketPath(ticket)) },
  });
}

// Emails are queued after the ticket is saved; a mail queue failure is logged
// and never undoes the ticket.
export async function safely(work, label) {
  try {
    return await work();
  } catch (error) {
    console.error(`Support email not queued (${label}: ${error?.name || "Error"})`);
    return false;
  }
}
