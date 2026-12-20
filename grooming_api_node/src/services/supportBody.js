// The help desk message format, shared by the ticket service and the emails.
//
// Message bodies are never stored as HTML. The editor sends a small document:
//   [{ type: "p", c: [run, ...] }, { type: "ul" | "ol", items: [[run, ...], ...] }]
// where a run is { t: text, b?, i?, u?, s?, href? } (bold, italic, underline,
// strike, link). It is checked field by field here, and screens and emails
// build their own markup from it, escaping every piece of text.

import { z } from "zod";

export const BODY_TEXT_MAX = 10_000;

const LINK_PATTERN = /^(https?:\/\/|mailto:)[^\s<>"'`]{1,2000}$/i;

const InlineRun = z.object({
  t: z.string().max(BODY_TEXT_MAX),
  b: z.boolean().optional(),
  i: z.boolean().optional(),
  u: z.boolean().optional(),
  s: z.boolean().optional(),
  href: z.string().regex(LINK_PATTERN).optional(),
}).strict();

const Line = z.array(InlineRun).max(400);

const Block = z.discriminatedUnion("type", [
  z.object({ type: z.literal("p"), c: Line }).strict(),
  z.object({ type: z.literal("ul"), items: z.array(Line).min(1).max(200) }).strict(),
  z.object({ type: z.literal("ol"), items: z.array(Line).min(1).max(200) }).strict(),
]);

const BodyDocument = z.array(Block).max(400);

function cleanRun(run) {
  const out = { t: run.t.replace(/\r\n?/g, "\n") };
  for (const mark of ["b", "i", "u", "s"]) if (run[mark]) out[mark] = true;
  if (run.href) out.href = run.href;
  return out;
}

function lineText(line) {
  return line.map((run) => run.t).join("");
}

// The body sent by an editor, checked: { body, text } or { error }. An empty
// body is allowed here; whether a message may be empty is the caller's call.
export function readMessageBody(raw) {
  let value = raw;
  if (typeof value === "string") {
    if (!value.trim()) return { body: [], text: "" };
    try {
      value = JSON.parse(value);
    } catch {
      return { error: "The message could not be read. Please try again." };
    }
  }
  if (value === undefined || value === null) return { body: [], text: "" };
  const parsed = BodyDocument.safeParse(value);
  if (!parsed.success) return { error: "The message could not be read. Please try again." };
  const body = parsed.data
    .map((block) => (block.type === "p"
      ? { type: "p", c: block.c.map(cleanRun).filter((run) => run.t) }
      : { type: block.type, items: block.items.map((line) => line.map(cleanRun).filter((run) => run.t)) }))
    // Empty list items and trailing empty paragraphs carry nothing.
    .map((block) => (block.type === "p" ? block : { ...block, items: block.items.filter((line) => lineText(line).trim()) }))
    .filter((block) => block.type === "p" || block.items.length);
  while (body.length && body.at(-1).type === "p" && !lineText(body.at(-1).c).trim()) body.pop();
  while (body.length && body[0].type === "p" && !lineText(body[0].c).trim()) body.shift();
  const text = bodyToText(body);
  if (text.length > BODY_TEXT_MAX) return { error: `Keep the message under ${BODY_TEXT_MAX.toLocaleString("en-IN")} characters.` };
  return { body, text };
}

function runText(run) {
  return run.href && run.href !== run.t ? `${run.t} (${run.href.replace(/^mailto:/i, "")})` : run.t;
}

// The message as plain text, for emails and previews.
export function bodyToText(body = []) {
  return body.map((block) => {
    if (block.type === "p") return block.c.map(runText).join("");
    return block.items
      .map((line, index) => `${block.type === "ol" ? `${index + 1}.` : "•"} ${line.map(runText).join("")}`)
      .join("\n");
  }).join("\n").trim();
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function runHtml(run) {
  let html = escapeHtml(run.t).replaceAll("\n", "<br>");
  if (run.b) html = `<strong>${html}</strong>`;
  if (run.i) html = `<em>${html}</em>`;
  if (run.u) html = `<u>${html}</u>`;
  if (run.s) html = `<s>${html}</s>`;
  if (run.href && LINK_PATTERN.test(run.href)) {
    html = `<a href="${escapeHtml(run.href)}" style="color:#4f46e5">${html}</a>`;
  }
  return html;
}

// The message as email HTML: every piece of text escaped, only the marks above.
export function bodyToHtml(body = []) {
  return body.map((block) => {
    if (block.type === "p") return `<p style="margin:0 0 8px">${block.c.map(runHtml).join("") || "&nbsp;"}</p>`;
    const tag = block.type === "ol" ? "ol" : "ul";
    return `<${tag} style="margin:0 0 8px;padding-left:22px">${block.items
      .map((line) => `<li>${line.map(runHtml).join("")}</li>`)
      .join("")}</${tag}>`;
  }).join("");
}
