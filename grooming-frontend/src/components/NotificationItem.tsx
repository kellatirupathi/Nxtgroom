import { Headset, MessageSquareReply, ShieldAlert } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { goToPath } from '../routes';
import { timeAgo, type Notice, type NoticeKind } from '../lib/notifications';

const ICONS: Record<NoticeKind, { icon: LucideIcon; tone: string }> = {
  ticket: { icon: Headset, tone: 'text-indigo-600' },
  reply: { icon: MessageSquareReply, tone: 'text-emerald-600' },
  escalations: { icon: ShieldAlert, tone: 'text-rose-600' },
};

/** Goes where the notice points: a page of the app, or an exact address. */
// eslint-disable-next-line react/only-export-components -- a small helper the top bar and the page share with the row
export function openNotice(notice: Notice, navigate: (tab: string) => void): void {
  if ('tab' in notice.target) navigate(notice.target.tab);
  else goToPath(notice.target.path);
}

/** One notification: icon, title, what it is about, when, and a dot while unread. */
export default function NotificationItem({ notice, unread, onSelect }: { notice: Notice; unread: boolean; onSelect: () => void }) {
  const { icon: Icon, tone } = ICONS[notice.kind];
  return (
    <button
      type="button"
      onClick={onSelect}
      className="flex w-full items-start gap-3.5 px-5 py-4 text-left transition-colors hover:bg-slate-50 focus:outline-none focus-visible:bg-slate-50"
    >
      <Icon size={20} className={`mt-0.5 shrink-0 ${tone}`} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className={`block text-[15px] leading-snug text-slate-900 ${unread ? 'font-semibold' : 'font-medium'}`}>{notice.title}</span>
        <span className="mt-1 block text-sm leading-relaxed text-slate-600">{notice.detail}</span>
        <span className="mt-1 block text-xs text-slate-400">{timeAgo(notice.at)}</span>
      </span>
      {unread
        ? <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-indigo-600" aria-label="Unread" />
        : <span className="mt-2 h-2.5 w-2.5 shrink-0" aria-hidden="true" />}
    </button>
  );
}
