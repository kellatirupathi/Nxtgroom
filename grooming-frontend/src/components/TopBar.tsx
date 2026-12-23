import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import {
  Bell,
  ChartColumnBig,
  ChartLine,
  Check,
  ChevronRight,
  Copy,
  CircleHelp,
  ClipboardList,
  Headset,
  History,
  KeyRound,
  LayoutDashboard,
  LayoutGrid,
  LifeBuoy,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  ShieldAlert,
  User,
  UserCog,
  Users,
  Webhook,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { isElevatedRole, type Role } from '../types';
import { openHelp } from '../lib/help';
import type { Notice } from '../lib/notifications';
import { deviceLabel, initialsOf, signedInAt, signedInLabel } from '../lib/signInInfo';
import NotificationItem, { openNotice } from './NotificationItem';
import { useNotifications } from './useNotifications';

interface TopBarProps {
  activeTab: string;
  navigate: (tab: string) => void;
  role: Role | null;
  // Pages the super admin switched off for this account are left out.
  canOpen: (tab: string) => boolean;
  email: string | null;
  onLogout: () => void;
  onOpenProfile: () => void;
  onOpenChangePassword: () => void;
  sidebarHidden: boolean;
  onToggleSidebar: () => void;
}

const ICON_BUTTON =
  'relative flex h-9 w-9 items-center justify-center rounded-full text-slate-200 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 aria-expanded:bg-white/10 aria-expanded:text-white';

const MENU_PANEL = 'absolute right-0 top-full z-50 mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-[0_20px_40px_-12px_rgb(15_23_42_/_0.25)]';

function roleLabel(role: Role | null) {
  if (role === 'SUPER_ADMIN') return 'Super Admin';
  if (role === 'ADMIN') return 'Admin';
  if (role === 'BOA') return 'BOA';
  return 'Signed in';
}

/** Closes a menu on a click outside it or on Escape. */
function useDismiss(open: boolean, close: () => void, ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, close, ref]);
}

// ---- Search pages ------------------------------------------------------------

interface PageEntry {
  tab: string;
  label: string;
  icon: LucideIcon;
  /** Other words people may type for this page. */
  keywords: string;
  who: 'admin' | 'boa' | 'all';
}

const PAGES: readonly PageEntry[] = [
  { tab: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, keywords: 'home overview summary', who: 'admin' },
  { tab: 'analytics', label: 'Analytics', icon: ChartLine, keywords: 'charts trends reports month week compliance forms', who: 'admin' },
  { tab: 'escalations', label: 'Escalations', icon: ShieldAlert, keywords: 'non-compliant repeat', who: 'admin' },
  { tab: 'overview', label: 'Attendance', icon: LayoutGrid, keywords: 'check in check out camera photo', who: 'all' },
  { tab: 'daily-records', label: 'Daily Records', icon: History, keywords: 'records history reports', who: 'all' },
  { tab: 'help-desk', label: 'Help Desk', icon: LifeBuoy, keywords: 'support ticket problem', who: 'boa' },
  { tab: 'institutes', label: 'Institutes', icon: ChartColumnBig, keywords: 'campus college university', who: 'admin' },
  { tab: 'instructor-management', label: 'Instructors', icon: UserCog, keywords: 'faculty teachers staff', who: 'admin' },
  { tab: 'boa-management', label: 'Users', icon: Users, keywords: 'boa accounts admins people', who: 'admin' },
  { tab: 'form-responses', label: 'Form Responses', icon: ClipboardList, keywords: 'form photos daily', who: 'admin' },
  { tab: 'support', label: 'Support', icon: Headset, keywords: 'tickets help desk', who: 'admin' },
  { tab: 'profile', label: 'Profile', icon: User, keywords: 'account email', who: 'all' },
  { tab: 'change-password', label: 'Change password', icon: KeyRound, keywords: 'password security', who: 'all' },
  { tab: 'settings', label: 'Settings', icon: Settings, keywords: 'config emails reports holidays', who: 'admin' },
  { tab: 'api-keys', label: 'API keys', icon: KeyRound, keywords: 'developers token', who: 'all' },
  { tab: 'webhooks', label: 'Webhooks', icon: Webhook, keywords: 'developers events', who: 'all' },
];

function PageSearch({ role, canOpen, navigate }: Pick<TopBarProps, 'role' | 'canOpen' | 'navigate'>) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listId = useId();
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, boxRef);

  const allowed = useMemo(() => PAGES.filter((page) => (
    (page.who === 'all' || (page.who === 'admin' ? isElevatedRole(role) || role === 'BOA' : role === 'BOA')) && canOpen(page.tab)
  )), [role, canOpen]);

  const term = query.trim().toLowerCase();
  const matches = term
    ? allowed.filter((page) => `${page.label} ${page.keywords}`.toLowerCase().includes(term))
    : allowed;

  // Ctrl K (Cmd K on a Mac) puts the cursor in the search box from anywhere.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const go = (page: PageEntry) => {
    navigate(page.tab);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (matches.length) {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setHighlight((current) => (current + step + matches.length) % matches.length);
      }
    } else if (event.key === 'Enter') {
      const page = matches[highlight] ?? matches[0];
      if (page) go(page);
    } else if (event.key === 'Escape') {
      setOpen(false);
      inputRef.current?.blur();
    }
  };

  return (
    <div ref={boxRef} className="group relative w-full max-w-md">
      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-400" aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label="Search pages"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[highlight] ? `${listId}-${matches[highlight].tab}` : undefined}
        placeholder="Search pages…"
        value={query}
        maxLength={60}
        onChange={(event) => {
          setQuery(event.target.value);
          setHighlight(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="h-9 w-full rounded-md border border-white/15 bg-white/10 pl-9 pr-16 text-sm text-white outline-none transition-colors placeholder:text-slate-300 hover:border-white/30 focus:border-sky-300 focus:bg-white focus:text-slate-800 focus:placeholder:text-slate-400 focus:ring-2 focus:ring-sky-300/40"
      />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-white/20 bg-white/10 px-1.5 py-0.5 font-sans text-[11px] font-medium text-slate-200 group-focus-within:border-slate-200 group-focus-within:bg-white group-focus-within:text-slate-500">
        Ctrl K
      </kbd>

      {open && (
        <ul id={listId} role="listbox" aria-label="Pages" className={`${MENU_PANEL} left-0 right-auto w-full max-h-80 overflow-y-auto p-1`}>
          {matches.length === 0 && <li className="px-3 py-2.5 text-sm text-slate-500">No page matches “{query.trim()}”.</li>}
          {matches.map((page, index) => {
            const Icon = page.icon;
            return (
              <li
                key={page.tab}
                id={`${listId}-${page.tab}`}
                role="option"
                aria-selected={index === highlight}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => go(page)}
                onMouseEnter={() => setHighlight(index)}
                className={`flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm font-medium ${
                  index === highlight ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700'
                }`}
              >
                <Icon size={16} aria-hidden="true" />
                {page.label}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ---- Notifications -----------------------------------------------------------

// The newest few; the rest are on the Notifications page.
const PANEL_LIMIT = 8;

function NotificationBell({ role, canOpen, navigate }: Pick<TopBarProps, 'role' | 'canOpen' | 'navigate'>) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, boxRef);
  const { enabled, notices, unread, loaded, failed, reload, markRead } = useNotifications(role, canOpen);

  if (!enabled) return null;

  const shown = notices.slice(0, PANEL_LIMIT);
  const choose = (notice: Notice) => {
    setOpen(false);
    markRead([notice.key]);
    openNotice(notice, navigate);
  };

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => {
          if (!open) reload();
          setOpen((value) => !value);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unread.size ? `Notifications, ${unread.size} unread` : 'Notifications'}
        title="Notifications"
        className={ICON_BUTTON}
      >
        <Bell size={19} aria-hidden="true" />
        {unread.size > 0 && (
          <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white ring-2 ring-[#0f2a4a]">
            {unread.size > 99 ? '99+' : unread.size}
          </span>
        )}
      </button>

      {open && (
        <div role="dialog" aria-label="Notifications" className={`${MENU_PANEL} flex w-[min(36rem,calc(100vw-2rem))] flex-col`}>
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
            <p className="text-lg font-semibold text-slate-900">Notifications</p>
            {unread.size > 0 && (
              <button
                type="button"
                onClick={() => markRead([...unread])}
                className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 hover:underline"
              >
                Mark all as read
              </button>
            )}
          </div>

          <div className="max-h-[min(32rem,calc(100dvh-14rem))] overflow-y-auto">
            {!loaded && <p className="px-5 py-10 text-center text-sm text-slate-500">Loading notifications…</p>}
            {loaded && shown.length === 0 && <p className="px-5 py-10 text-center text-sm text-slate-500">You’re all caught up.</p>}
            {shown.length > 0 && (
              <ul className="divide-y divide-slate-100">
                {shown.map((notice) => (
                  <li key={notice.key}>
                    <NotificationItem notice={notice} unread={unread.has(notice.key)} onSelect={() => choose(notice)} />
                  </li>
                ))}
              </ul>
            )}
            {failed && <p className="border-t border-slate-100 px-5 py-2.5 text-xs font-medium text-rose-700">Some notifications could not be loaded.</p>}
          </div>

          <div className="flex shrink-0 justify-center border-t border-slate-200 px-5 py-3">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('notifications');
              }}
              className="rounded-md px-3 py-1 text-sm font-semibold text-indigo-600 transition-colors hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              View all
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Account menu ------------------------------------------------------------

const MENU_ROW = 'flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-[15px] font-medium transition-colors focus:outline-none focus-visible:bg-slate-100';

function AccountMenu({ activeTab, navigate, role, canOpen, email, onLogout, onOpenProfile, onOpenChangePassword }: TopBarProps) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setIsMenuOpen(false), []);
  useDismiss(isMenuOpen, close, menuRef);

  const displayEmail = email || 'Account';
  const initials = initialsOf(email);
  const signedIn = signedInAt();
  const footer = [signedIn ? signedInLabel(signedIn) : '', deviceLabel(navigator.userAgent)].filter(Boolean).join(' · ');

  const runMenuAction = (action?: () => void) => {
    setIsMenuOpen(false);
    action?.();
  };

  const copyEmail = () => {
    if (!email) return;
    void navigator.clipboard?.writeText(email).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  };

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={() => setIsMenuOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={isMenuOpen}
        aria-label="Account menu"
        title={displayEmail}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-sky-100 text-[13px] font-bold text-[#0f2a4a] ring-offset-2 ring-offset-[#0f2a4a] transition-shadow hover:ring-2 hover:ring-sky-300/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 aria-expanded:ring-2 aria-expanded:ring-sky-300/60"
      >
        {initials}
      </button>

      {isMenuOpen && (
        <div role="menu" aria-label="Account menu" className={`${MENU_PANEL} w-[min(27rem,calc(100vw-2rem))]`}>
          <div className="flex items-center gap-3.5 border-b border-slate-200 px-5 py-4">
            <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#0f2a4a] text-base font-bold text-white">
              {initials}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-semibold leading-tight text-slate-900">{roleLabel(role)}</span>
              <span className="mt-0.5 block truncate text-sm text-slate-500" title={displayEmail}>{displayEmail}</span>
            </span>
            {email && (
              <button
                type="button"
                onClick={copyEmail}
                aria-label={copied ? 'Email copied' : 'Copy email'}
                title={copied ? 'Copied' : 'Copy email'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                {copied ? <Check size={16} className="text-emerald-600" aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              </button>
            )}
          </div>

          <div className="p-1.5">
            <button type="button" role="menuitem" onClick={() => runMenuAction(onOpenProfile)} className={`${MENU_ROW} text-slate-700 hover:bg-slate-100`}>
              <User size={18} className="text-slate-500" aria-hidden="true" />
              <span className="flex-1 text-left">Profile</span>
              <ChevronRight size={16} className="text-slate-400" aria-hidden="true" />
            </button>
            <button type="button" role="menuitem" onClick={() => runMenuAction(onOpenChangePassword)} className={`${MENU_ROW} text-slate-700 hover:bg-slate-100`}>
              <KeyRound size={18} className="text-slate-500" aria-hidden="true" />
              <span className="flex-1 text-left">Change password</span>
              <ChevronRight size={16} className="text-slate-400" aria-hidden="true" />
            </button>
            <button type="button" role="menuitem" onClick={() => runMenuAction(() => navigate('notifications'))} className={`${MENU_ROW} text-slate-700 hover:bg-slate-100`}>
              <Bell size={18} className="text-slate-500" aria-hidden="true" />
              <span className="flex-1 text-left">Notifications</span>
              <ChevronRight size={16} className="text-slate-400" aria-hidden="true" />
            </button>
          </div>

          <div className="border-t border-slate-200 p-1.5">
            {/* Settings lives here for administrators, not in the sidebar list. */}
            {canOpen('settings') && (
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => navigate('settings'))}
                aria-current={activeTab === 'settings' ? 'page' : undefined}
                className={`${MENU_ROW} ${activeTab === 'settings' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700 hover:bg-slate-100'}`}
              >
                <Settings size={18} className={activeTab === 'settings' ? 'text-indigo-600' : 'text-slate-500'} aria-hidden="true" />
                <span className="flex-1 text-left">Settings</span>
                <ChevronRight size={16} className="text-slate-400" aria-hidden="true" />
              </button>
            )}
            <button type="button" role="menuitem" onClick={() => runMenuAction(onLogout)} className={`${MENU_ROW} text-rose-600 hover:bg-rose-50`}>
              <LogOut size={18} aria-hidden="true" />
              <span className="flex-1 text-left">Log out</span>
            </button>
          </div>

          <p className="border-t border-slate-200 bg-slate-50 px-5 py-3 text-xs text-slate-500">{footer}</p>
        </div>
      )}
    </div>
  );
}

// ---- The bar -----------------------------------------------------------------

/** The top bar on laptops and desktops: search, notifications, help and the account menu. */
export default function TopBar(props: TopBarProps) {
  const { activeTab, navigate, role, canOpen, sidebarHidden, onToggleSidebar } = props;
  const ToggleIcon = sidebarHidden ? PanelLeftOpen : PanelLeftClose;
  return (
    <header className="hidden h-14 shrink-0 items-center gap-4 border-b border-white/10 bg-[#0f2a4a] px-6 lg:flex">
      <button
        type="button"
        onClick={onToggleSidebar}
        aria-label={sidebarHidden ? 'Show sidebar' : 'Hide sidebar'}
        title={sidebarHidden ? 'Show sidebar' : 'Hide sidebar'}
        className={`${ICON_BUTTON} -mr-1.5 shrink-0`}
      >
        <ToggleIcon size={19} aria-hidden="true" />
      </button>
      <PageSearch role={role} canOpen={canOpen} navigate={navigate} />
      <div className="ml-auto flex items-center gap-1.5">
        {role === 'BOA' && canOpen('help-desk') && (
          <button
            type="button"
            onClick={() => navigate('help-desk')}
            aria-current={activeTab === 'help-desk' ? 'page' : undefined}
            className={`mr-1.5 inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              activeTab === 'help-desk' ? 'bg-sky-100 text-[#0f2a4a]' : 'border border-white/20 bg-white/10 text-white hover:bg-white/15'
            }`}
          >
            <LifeBuoy size={16} aria-hidden="true" />
            Help Desk
          </button>
        )}
        <NotificationBell role={role} canOpen={canOpen} navigate={navigate} />
        <button type="button" onClick={openHelp} aria-label="Help (opens in a new tab)" title="Help" className={ICON_BUTTON}>
          <CircleHelp size={19} aria-hidden="true" />
        </button>
        <span className="mx-1.5 h-6 w-px bg-white/15" aria-hidden="true" />
        <AccountMenu {...props} />
      </div>
    </header>
  );
}
