// Help desk tickets: types, server calls, and the message format.
//
// A message body is never sent as HTML. The editor's content is read into a
// small document (paragraphs and lists of text runs marked bold, italic,
// underline, strike or as a link), which the server checks field by field and
// every screen draws back with React, so nothing typed can run as code.

import { apiFetch, apiJson } from '../api.ts';

export type TicketStatus = 'open' | 'in_progress' | 'resolved';
export type TicketSource = 'helpdesk' | 'public';
export type MessageKind = 'original' | 'reply' | 'note';

export interface RichRun {
  t: string;
  b?: true;
  i?: true;
  u?: true;
  s?: true;
  href?: string;
}

export type RichBlock =
  | { type: 'p'; c: RichRun[] }
  | { type: 'ul' | 'ol'; items: RichRun[][] };

export type RichDoc = RichBlock[];

export interface TicketAttachment {
  id: string;
  name: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  url: string | null;
}

export interface TicketMessage {
  id: string;
  kind: MessageKind;
  author: 'requester' | 'support';
  author_name: string;
  author_email?: string | null;
  body: RichDoc;
  created_at: string;
  attachments: TicketAttachment[];
}

export interface TicketRequester {
  name: string;
  mobile: string;
  email: string;
}

export interface Ticket {
  _id: string;
  code: string;
  number: number;
  college_id: string;
  college_name: string;
  source: TicketSource;
  requester: TicketRequester;
  subject: string;
  status: TicketStatus;
  preview: string;
  reply_count: number;
  created_at: string;
  updated_at: string;
  last_message_at: string;
  last_message_by: 'requester' | 'support';
  resolved_at: string | null;
  created_by?: string | null;
  resolved_by?: string | null;
  messages?: TicketMessage[];
}

export interface TicketCounts {
  all: number;
  open: number;
  in_progress: number;
  resolved: number;
}

export interface SupportInstitute {
  id: string;
  name: string;
  location: string;
}

export const TICKET_STATUSES: TicketStatus[] = ['open', 'in_progress', 'resolved'];
export const MAX_ATTACHMENTS = 5;
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const SUBJECT_MAX = 150;
export const NAME_MAX = 80;

export const STATUS_LABELS: Record<TicketStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
};

export const SOURCE_LABELS: Record<TicketSource, string> = {
  helpdesk: 'Help Desk',
  public: 'Public form',
};

// ---- reading the editor -------------------------------------------------------

// The parts of a DOM node this reader uses, so it can be tested without a browser.
export interface NodeLike {
  nodeType: number;
  nodeName: string;
  textContent: string | null;
  childNodes: ArrayLike<NodeLike>;
  getAttribute?: (name: string) => string | null;
  style?: { fontWeight?: string; fontStyle?: string; textDecoration?: string; textDecorationLine?: string };
}

type Marks = Omit<RichRun, 't'>;

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE']);
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'IMG', 'svg', 'SVG']);
const LINK_PATTERN = /^(https?:\/\/|mailto:)[^\s<>"'`]{1,2000}$/i;

export function safeLink(value: string | null | undefined): string | null {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text) ? `mailto:${text}` : `https://${text}`);
  return LINK_PATTERN.test(withScheme) ? withScheme : null;
}

function marksOf(node: NodeLike, inherited: Marks): Marks {
  const marks: Marks = { ...inherited };
  const tag = node.nodeName.toUpperCase();
  if (tag === 'B' || tag === 'STRONG') marks.b = true;
  if (tag === 'I' || tag === 'EM') marks.i = true;
  if (tag === 'U' || tag === 'INS') marks.u = true;
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') marks.s = true;
  if (tag === 'A') {
    const href = safeLink(node.getAttribute?.('href'));
    if (href) marks.href = href;
  }
  const style = node.style;
  if (style) {
    const weight = String(style.fontWeight || '');
    if (weight === 'bold' || Number(weight) >= 600) marks.b = true;
    if (style.fontStyle === 'italic') marks.i = true;
    const decoration = `${style.textDecoration || ''} ${style.textDecorationLine || ''}`;
    if (decoration.includes('underline')) marks.u = true;
    if (decoration.includes('line-through')) marks.s = true;
  }
  return marks;
}

function sameMarks(left: Marks, right: Marks): boolean {
  return Boolean(left.b) === Boolean(right.b)
    && Boolean(left.i) === Boolean(right.i)
    && Boolean(left.u) === Boolean(right.u)
    && Boolean(left.s) === Boolean(right.s)
    && (left.href || '') === (right.href || '');
}

function pushText(line: RichRun[], text: string, marks: Marks) {
  if (!text) return;
  const last = line[line.length - 1];
  if (last && sameMarks(last, marks)) {
    last.t += text;
    return;
  }
  const run: RichRun = { t: text };
  if (marks.b) run.b = true;
  if (marks.i) run.i = true;
  if (marks.u) run.u = true;
  if (marks.s) run.s = true;
  if (marks.href) run.href = marks.href;
  line.push(run);
}

function children(node: NodeLike): NodeLike[] {
  return Array.from(node.childNodes as ArrayLike<NodeLike>);
}

// Everything inside one list item, as one line (nested blocks run together).
function readLine(node: NodeLike, marks: Marks, line: RichRun[]) {
  for (const child of children(node)) {
    if (child.nodeType === TEXT_NODE) {
      pushText(line, (child.textContent || '').replace(/\u00a0/g, ' ').replace(/\s*\n\s*/g, ' '), marks);
    } else if (child.nodeType === ELEMENT_NODE) {
      const tag = child.nodeName.toUpperCase();
      if (SKIP_TAGS.has(tag) || tag === 'UL' || tag === 'OL') continue;
      if (tag === 'BR') {
        pushText(line, ' ', marks);
        continue;
      }
      readLine(child, marksOf(child, marks), line);
    }
  }
}

// The editor's content as a message document. Empty lines between paragraphs
// are kept; the server drops the ones at the start and the end.
export function domToRichDoc(root: NodeLike): RichDoc {
  const blocks: RichDoc = [];
  let paragraph: RichRun[] | null = null;
  const flush = (keepEmpty = false) => {
    if (paragraph && (paragraph.length || keepEmpty)) blocks.push({ type: 'p', c: paragraph });
    paragraph = null;
  };
  const current = () => {
    if (!paragraph) paragraph = [];
    return paragraph;
  };

  const readList = (list: NodeLike, type: 'ul' | 'ol', marks: Marks) => {
    const items: RichRun[][] = [];
    const visit = (node: NodeLike) => {
      for (const child of children(node)) {
        if (child.nodeType !== ELEMENT_NODE) continue;
        const tag = child.nodeName.toUpperCase();
        if (tag === 'LI') {
          const line: RichRun[] = [];
          readLine(child, marks, line);
          if (line.some((run) => run.t.trim())) items.push(line);
          for (const nested of children(child)) {
            const nestedTag = nested.nodeName.toUpperCase();
            if (nestedTag === 'UL' || nestedTag === 'OL') visit(nested);
          }
        } else if (tag === 'UL' || tag === 'OL') {
          visit(child);
        }
      }
    };
    visit(list);
    if (items.length) blocks.push({ type, items });
  };

  const visit = (node: NodeLike, marks: Marks) => {
    for (const child of children(node)) {
      if (child.nodeType === TEXT_NODE) {
        pushText(current(), (child.textContent || '').replace(/\u00a0/g, ' '), marks);
        continue;
      }
      if (child.nodeType !== ELEMENT_NODE) continue;
      const tag = child.nodeName.toUpperCase();
      if (SKIP_TAGS.has(tag)) continue;
      if (tag === 'BR') {
        flush(true);
        continue;
      }
      if (tag === 'UL' || tag === 'OL') {
        flush();
        readList(child, tag === 'OL' ? 'ol' : 'ul', marksOf(child, marks));
        continue;
      }
      if (BLOCK_TAGS.has(tag)) {
        flush();
        const before = blocks.length;
        const onlyBreak = children(child).length === 1 && children(child)[0].nodeName.toUpperCase() === 'BR';
        if (onlyBreak) {
          blocks.push({ type: 'p', c: [] });
          continue;
        }
        visit(child, marksOf(child, marks));
        flush(blocks.length === before && !paragraph);
        continue;
      }
      visit(child, marksOf(child, marks));
    }
  };

  visit(root, {});
  flush();
  return blocks;
}

function runText(run: RichRun): string {
  return run.t;
}

export function richDocToText(doc: RichDoc): string {
  return doc.map((block) => (block.type === 'p'
    ? block.c.map(runText).join('')
    : block.items.map((line, index) => `${block.type === 'ol' ? `${index + 1}.` : '•'} ${line.map(runText).join('')}`).join('\n')))
    .join('\n')
    .trim();
}

export function richDocIsEmpty(doc: RichDoc): boolean {
  return !richDocToText(doc).trim();
}

// ---- the requester's details -------------------------------------------------

export interface ContactFields {
  name: string;
  mobile: string;
  email: string;
}

export type FieldErrors = Partial<Record<'name' | 'mobile' | 'email' | 'subject' | 'body' | 'institute_id', string>>;

const EMAIL_PATTERN = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

// The same checks the server makes, so mistakes show before sending.
export function checkNewTicket({ name, mobile, email, subject, body }: ContactFields & { subject: string; body: RichDoc }): FieldErrors {
  const errors: FieldErrors = {};
  const cleanName = name.trim();
  if (!cleanName) errors.name = 'Enter your name';
  else if (cleanName.length > NAME_MAX) errors.name = `Use ${NAME_MAX} characters or fewer`;
  const digits = mobile.replace(/[\s()-]/g, '');
  if (!mobile.trim()) errors.mobile = 'Enter your mobile number';
  else if (!/^\+?\d{10,15}$/.test(digits)) errors.mobile = 'Enter a valid mobile number (10 to 15 digits)';
  if (!email.trim()) errors.email = 'Enter your email address';
  else if (!EMAIL_PATTERN.test(email.trim())) errors.email = 'Enter a valid email address';
  if (!subject.trim()) errors.subject = 'Enter a subject';
  else if (subject.trim().length > SUBJECT_MAX) errors.subject = `Use ${SUBJECT_MAX} characters or fewer`;
  if (richDocIsEmpty(body)) errors.body = 'Describe the problem';
  return errors;
}

// The details a BOA typed last time, so they need not type them again.
function contactKey(accountEmail: string | null) {
  return `ft_helpdesk_contact:${(accountEmail || 'public').toLowerCase()}`;
}

export function loadSavedContact(accountEmail: string | null): ContactFields {
  try {
    const raw = localStorage.getItem(contactKey(accountEmail));
    const parsed = raw ? JSON.parse(raw) : null;
    return {
      name: typeof parsed?.name === 'string' ? parsed.name : '',
      mobile: typeof parsed?.mobile === 'string' ? parsed.mobile : '',
      email: typeof parsed?.email === 'string' ? parsed.email : (accountEmail || ''),
    };
  } catch {
    return { name: '', mobile: '', email: accountEmail || '' };
  }
}

export function saveContact(accountEmail: string | null, contact: ContactFields) {
  try {
    localStorage.setItem(contactKey(accountEmail), JSON.stringify(contact));
  } catch {
    // Private browsing: the details are typed again next time.
  }
}

// ---- server calls -------------------------------------------------------------

const SEND_TIMEOUT_MS = 120_000;

function messageForm(fields: Record<string, string>, body: RichDoc, files: File[]): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append('body', JSON.stringify(body));
  for (const file of files) form.append('attachments', file, file.name);
  return form;
}

export function fetchTickets(params: { status?: string; q?: string; college_id?: string; source?: string } = {}, signal?: AbortSignal) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const query = search.toString();
  return apiFetch<{ tickets: Ticket[]; counts: TicketCounts }>(`/api/v2/support/tickets${query ? `?${query}` : ''}`, { signal });
}

export function fetchTicket(id: string, signal?: AbortSignal) {
  return apiFetch<{ ticket: Ticket }>(`/api/v2/support/tickets/${encodeURIComponent(id)}`, { signal });
}

export function createTicket(fields: ContactFields & { subject: string }, body: RichDoc, files: File[]) {
  return apiFetch<{ ticket: Ticket }>('/api/v2/support/tickets', {
    method: 'POST',
    body: messageForm({ ...fields }, body, files),
    timeoutMs: SEND_TIMEOUT_MS,
  });
}

export function sendTicketMessage(id: string, kind: 'reply' | 'note', body: RichDoc, files: File[]) {
  return apiFetch<{ ticket: Ticket }>(`/api/v2/support/tickets/${encodeURIComponent(id)}/messages`, {
    method: 'POST',
    body: messageForm({ kind }, body, files),
    timeoutMs: SEND_TIMEOUT_MS,
  });
}

export function updateTicketStatus(id: string, status: TicketStatus) {
  return apiJson<{ ticket: Ticket }>(`/api/v2/support/tickets/${encodeURIComponent(id)}/status`, {
    method: 'PATCH',
    body: { status },
  });
}

export function fetchSupportEmails() {
  return apiFetch<{ emails: string[] }>('/api/v2/support/settings');
}

export function saveSupportEmails(emails: string[]) {
  return apiJson<{ emails: string[] }>('/api/v2/support/settings', { method: 'PUT', body: { emails } });
}

export function fetchPublicInstitutes(signal?: AbortSignal) {
  return apiFetch<{ institutes: SupportInstitute[] }>('/api/v2/public-support/institutes', { auth: false, signal });
}

export function createPublicTicket(fields: ContactFields & { subject: string; institute_id: string }, body: RichDoc, files: File[]) {
  return apiFetch<{ ticket: Ticket; token: string }>('/api/v2/public-support/tickets', {
    method: 'POST',
    auth: false,
    body: messageForm({ ...fields }, body, files),
    timeoutMs: SEND_TIMEOUT_MS,
  });
}

export function fetchPublicTicket(token: string, signal?: AbortSignal) {
  return apiFetch<{ ticket: Ticket }>(`/api/v2/public-support/tickets/${encodeURIComponent(token)}`, { auth: false, signal });
}

export function sendPublicReply(token: string, body: RichDoc, files: File[]) {
  return apiFetch<{ ticket: Ticket }>(`/api/v2/public-support/tickets/${encodeURIComponent(token)}/messages`, {
    method: 'POST',
    auth: false,
    body: messageForm({}, body, files),
    timeoutMs: SEND_TIMEOUT_MS,
  });
}

// Field messages the server sent with a 422, keyed like the form's fields.
export function serverFieldErrors(error: unknown): FieldErrors {
  const details = (error as { details?: { errors?: unknown } })?.details;
  const errors = details?.errors;
  if (!errors || typeof errors !== 'object') return {};
  return Object.fromEntries(Object.entries(errors as Record<string, unknown>).filter(([, value]) => typeof value === 'string')) as FieldErrors;
}

// ---- paths ----------------------------------------------------------------------

export const PUBLIC_SUPPORT_FORM_PATH = '/support-form';

export function publicTicketPath(token: string): string {
  return `${PUBLIC_SUPPORT_FORM_PATH}/ticket/${token}`;
}

export type PublicSupportRoute = { view: 'form' } | { view: 'ticket'; token: string };

export function publicSupportFromLocation(pathname: string = typeof window === 'undefined' ? '' : window.location.pathname): PublicSupportRoute | null {
  const normalized = pathname.replace(/\/+$/, '');
  if (normalized === PUBLIC_SUPPORT_FORM_PATH) return { view: 'form' };
  const match = normalized.match(/^\/support-form\/ticket\/([A-Za-z0-9_-]{24,64})$/);
  return match ? { view: 'ticket', token: match[1] } : null;
}

export type TicketRoute = { view: 'list' } | { view: 'new' } | { view: 'ticket'; id: string };

// /help-desk, /help-desk/new, /help-desk/<id>; /support, /support/<id>.
export function ticketRouteFromPath(pathname: string, base: '/help-desk' | '/support'): TicketRoute {
  const normalized = pathname.replace(/\/+$/, '');
  if (base === '/help-desk' && normalized === `${base}/new`) return { view: 'new' };
  const match = normalized.slice(base.length).match(/^\/([A-Za-z0-9_-]{1,64})$/);
  if (normalized.startsWith(`${base}/`) && match) return { view: 'ticket', id: match[1] };
  return { view: 'list' };
}

// ---- display ------------------------------------------------------------------

export function formatTicketTime(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
}

export function relativeTime(value: string | null | undefined, now = Date.now()): string {
  if (!value) return '';
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return '';
  const minutes = Math.round((now - time) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} d ago`;
  return formatTicketTime(value).split(',')[0];
}

// How far along the ticket is, for the progress steps: 0 open, 1 in progress, 2 resolved.
export function statusStep(status: TicketStatus): number {
  return TICKET_STATUSES.indexOf(status);
}
