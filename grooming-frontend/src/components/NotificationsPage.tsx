import { useState } from 'react';
import { Bell, CheckCheck, RefreshCw } from 'lucide-react';
import type { Role } from '../types';
import NotificationItem, { openNotice } from './NotificationItem';
import { useNotifications } from './useNotifications';

interface NotificationsPageProps {
  role: Role | null;
  canOpen: (tab: string) => boolean;
  navigate: (tab: string) => void;
}

type Filter = 'all' | 'unread';

/** Every notification, with All / Unread and Mark all as read. */
export default function NotificationsPage({ role, canOpen, navigate }: NotificationsPageProps) {
  const { enabled, notices, unread, loaded, failed, reload, markRead } = useNotifications(role, canOpen);
  const [filter, setFilter] = useState<Filter>('all');
  const shown = filter === 'unread' ? notices.filter((notice) => unread.has(notice.key)) : notices;

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-4" aria-labelledby="notifications-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 id="notifications-title" className="flex items-center gap-2 text-xl font-extrabold text-slate-800">
            <Bell size={24} className="text-indigo-600" aria-hidden="true" />
            Notifications
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {role === 'BOA' ? 'Replies from support on your Help Desk tickets.' : 'New support tickets and this week’s escalations.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={reload} className="btn-secondary h-9">
            <RefreshCw size={15} aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => markRead([...unread])}
            disabled={unread.size === 0}
            className="btn-secondary h-9"
          >
            <CheckCheck size={16} aria-hidden="true" />
            Mark all as read
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="flex gap-1 border-b border-slate-200 px-3" role="tablist" aria-label="Show">
          {(['all', 'unread'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              onClick={() => setFilter(value)}
              className={`border-b-2 px-3 py-3 text-sm font-semibold transition-colors ${
                filter === value ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {value === 'all' ? `All (${notices.length})` : `Unread (${unread.size})`}
            </button>
          ))}
        </div>

        {!enabled && <p className="px-5 py-12 text-center text-sm text-slate-500">There is nothing for this account to be notified about.</p>}
        {enabled && !loaded && <p className="px-5 py-12 text-center text-sm text-slate-500">Loading notifications…</p>}
        {enabled && loaded && shown.length === 0 && (
          <p className="px-5 py-12 text-center text-sm text-slate-500">
            {filter === 'unread' ? 'No unread notifications.' : 'You’re all caught up.'}
          </p>
        )}
        {shown.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {shown.map((notice) => (
              <li key={notice.key}>
                <NotificationItem
                  notice={notice}
                  unread={unread.has(notice.key)}
                  onSelect={() => {
                    markRead([notice.key]);
                    openNotice(notice, navigate);
                  }}
                />
              </li>
            ))}
          </ul>
        )}
        {failed && (
          <p role="alert" className="border-t border-slate-100 px-5 py-3 text-xs font-medium text-rose-700">
            Some notifications could not be loaded. Use Refresh to try again.
          </p>
        )}
      </div>
    </section>
  );
}
