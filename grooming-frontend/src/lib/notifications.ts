// Notifications: things that need attention now, built from data the app
// already has (support tickets and escalations). Nothing is stored on the
// server; which ones have been read is remembered in this browser.

import { localDateValue, weekStartOf } from '../attendanceFilters.ts';

export type NoticeKind = 'ticket' | 'reply' | 'escalations';

export interface Notice {
  /** Changes when there is something new, so a new reply shows as unread again. */
  key: string;
  kind: NoticeKind;
  title: string;
  detail: string;
  /** When it happened (ISO), or null when it covers a period. */
  at: string | null;
  /** Where clicking it goes: a page of the app, or an exact address. */
  target: { tab: string } | { path: string };
}

interface TicketLike {
  _id: string;
  code: string;
  subject: string;
  college_name: string;
  status: string;
  created_at: string;
  last_message_at: string;
  last_message_by: 'requester' | 'support';
}

interface EscalationLike {
  instructor_id: string;
  name: string;
}

/** New tickets waiting for support (admins). */
export function ticketNotices(tickets: readonly TicketLike[]): Notice[] {
  return tickets.map((ticket) => ({
    key: `ticket-${ticket._id}`,
    kind: 'ticket',
    title: `New support ticket ${ticket.code}`,
    detail: `${ticket.subject} · ${ticket.college_name}`,
    at: ticket.created_at,
    target: { path: `/support/${encodeURIComponent(ticket._id)}` },
  }));
}

/** Tickets support has answered and the institute has not yet replied to (BOAs). */
export function replyNotices(tickets: readonly TicketLike[]): Notice[] {
  return tickets
    .filter((ticket) => ticket.status !== 'resolved' && ticket.last_message_by === 'support')
    .map((ticket) => ({
      key: `reply-${ticket._id}-${ticket.last_message_at}`,
      kind: 'reply',
      title: `Support replied on ${ticket.code}`,
      detail: ticket.subject,
      at: ticket.last_message_at,
      target: { path: `/help-desk/${encodeURIComponent(ticket._id)}` },
    }));
}

/** One notice for this week's escalations, naming the first few people. */
export function escalationNotice(rows: readonly EscalationLike[], today: string = localDateValue()): Notice | null {
  const names = new Map<string, string>();
  for (const row of rows) if (!names.has(row.instructor_id)) names.set(row.instructor_id, row.name);
  if (names.size === 0) return null;
  const list = [...names.values()];
  const shown = list.slice(0, 3).join(', ');
  const more = list.length > 3 ? ` and ${list.length - 3} more` : '';
  return {
    // A new person escalated this week makes it unread again.
    key: `escalations-${weekStartOf(today)}-${names.size}`,
    kind: 'escalations',
    title: `${names.size} ${names.size === 1 ? 'instructor' : 'instructors'} escalated this week`,
    detail: `${shown}${more}. Non-compliant at check-in 3 or more days in a row.`,
    at: null,
    target: { tab: 'escalations' },
  };
}

/** Newest first; the escalations summary goes on top. */
export function sortNotices(notices: Notice[]): Notice[] {
  return [...notices].sort((a, b) => {
    if (!a.at) return -1;
    if (!b.at) return 1;
    return b.at.localeCompare(a.at);
  });
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "just now", "24m ago", "5h ago", "3d ago", then the date. */
export function timeAgo(iso: string | null, now: number = Date.now()): string {
  if (!iso) return 'This week';
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  const gap = Math.max(0, now - time);
  if (gap < MINUTE) return 'just now';
  if (gap < HOUR) return `${Math.floor(gap / MINUTE)}m ago`;
  if (gap < DAY) return `${Math.floor(gap / HOUR)}h ago`;
  if (gap < 7 * DAY) return `${Math.floor(gap / DAY)}d ago`;
  const date = new Date(time);
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

// ---- read / unread ---------------------------------------------------------------

const READ_KEY = 'facultytrack.notifications.read';
const MAX_REMEMBERED = 500;
export const NOTICES_READ_EVENT = 'facultytrack:notifications-read';

export function readKeys(): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(READ_KEY) || '[]');
    return new Set(Array.isArray(saved) ? saved.filter((key) => typeof key === 'string') : []);
  } catch {
    return new Set();
  }
}

export function markRead(keys: readonly string[]): void {
  if (!keys.length) return;
  const all = readKeys();
  for (const key of keys) {
    all.delete(key);
    all.add(key);
  }
  try {
    localStorage.setItem(READ_KEY, JSON.stringify([...all].slice(-MAX_REMEMBERED)));
  } catch {
    // Private browsing: they show as unread again next time.
  }
  window.dispatchEvent(new Event(NOTICES_READ_EVENT));
}
