import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../api';
import { isElevatedRole, type Role } from '../types';
import { fetchTickets } from '../lib/supportTickets';
import { escalationsPath, periodRange, type EscalationReport } from '../lib/escalationReport';
import {
  escalationNotice,
  markRead,
  NOTICES_READ_EVENT,
  readKeys,
  replyNotices,
  sortNotices,
  ticketNotices,
  type Notice,
} from '../lib/notifications';

const REFRESH_MS = 5 * 60_000;

export interface NotificationsState {
  /** Whether this user has anything to be notified about at all. */
  enabled: boolean;
  notices: Notice[];
  unread: Set<string>;
  loaded: boolean;
  failed: boolean;
  reload: () => void;
  markRead: (keys: readonly string[]) => void;
}

/**
 * New support tickets and this week's escalations for admins, support replies
 * for a BOA. Loaded at once, every 5 minutes, and on reload().
 */
export function useNotifications(role: Role | null, canOpen: (tab: string) => boolean): NotificationsState {
  const elevated = isElevatedRole(role);
  const watchTickets = elevated ? canOpen('support') : role === 'BOA' && canOpen('help-desk');
  const watchEscalations = elevated && canOpen('escalations');
  const enabled = watchTickets || watchEscalations;

  const [notices, setNotices] = useState<Notice[]>([]);
  const [read, setRead] = useState<Set<string>>(readKeys);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    const { signal } = controller;

    const load = async () => {
      const next: Notice[] = [];
      let anyFailed = false;
      if (watchTickets) {
        try {
          if (elevated) next.push(...ticketNotices((await fetchTickets({ status: 'open' }, signal)).tickets));
          else next.push(...replyNotices((await fetchTickets({}, signal)).tickets));
        } catch {
          anyFailed = true;
        }
      }
      if (watchEscalations) {
        try {
          const report = await apiFetch<EscalationReport>(escalationsPath(periodRange('this_week')), { signal });
          const notice = escalationNotice(report.rows);
          if (notice) next.push(notice);
        } catch {
          anyFailed = true;
        }
      }
      if (signal.aborted) return;
      setNotices(sortNotices(next));
      setFailed(anyFailed);
      setLoaded(true);
    };

    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [enabled, watchTickets, watchEscalations, elevated, attempt]);

  // Read in one place (the bell, the page, another tab): every view follows.
  useEffect(() => {
    const refresh = () => setRead(readKeys());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key.startsWith('facultytrack.notifications')) refresh();
    };
    window.addEventListener(NOTICES_READ_EVENT, refresh);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(NOTICES_READ_EVENT, refresh);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const unread = new Set(notices.filter((notice) => !read.has(notice.key)).map((notice) => notice.key));

  return { enabled, notices, unread, loaded, failed, reload, markRead };
}
