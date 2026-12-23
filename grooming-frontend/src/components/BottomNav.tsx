import { Camera, Ellipsis, History, House, UserCog } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { isElevatedRole, type Role } from '../types.ts';

interface NavItem {
  tab: string;
  label: string;
  icon: LucideIcon;
  adminOnly?: boolean;
}

const LEFT_ITEMS: NavItem[] = [
  { tab: 'dashboard', label: 'Home', icon: House, adminOnly: true },
  { tab: 'daily-records', label: 'Records', icon: History },
];

const RIGHT_ITEMS: NavItem[] = [
  { tab: 'instructor-management', label: 'Instructors', icon: UserCog, adminOnly: true },
  { tab: 'more', label: 'More', icon: Ellipsis },
];

const RECORDS_TABS = new Set(['daily-records', 'instructor-detail']);
const INSTRUCTOR_TABS = new Set(['instructor-management', 'instructor-records']);
const MORE_TABS = new Set(['more', 'analytics', 'institutes', 'boa-management', 'form-responses', 'settings', 'support', 'help-desk', 'api-keys', 'webhooks', 'notifications', 'profile', 'change-password']);

interface BottomNavProps {
  activeTab: string;
  navigate: (tab: string) => void;
  role: Role | null;
  // Pages the super admin switched off for this account are left out.
  canOpen?: (tab: string) => boolean;
}

interface NavRailProps extends BottomNavProps {
  // Also shown on laptops, in place of the sidebar the person hid.
  onDesktop?: boolean;
}

function ownsTab(item: NavItem, activeTab: string): boolean {
  if (item.tab === 'daily-records') return RECORDS_TABS.has(activeTab);
  if (item.tab === 'instructor-management') return INSTRUCTOR_TABS.has(activeTab);
  if (item.tab === 'more') return MORE_TABS.has(activeTab);
  return item.tab === activeTab;
}

// The admin items show for admins, and for a BOA given their page (canOpen says which).
const visibleItems = (items: NavItem[], role: Role | null, canOpen: (tab: string) => boolean) => items.filter((item) => (!item.adminOnly || isElevatedRole(role) || role === 'BOA') && canOpen(item.tab));

const indicatorClass = (isActive: boolean) =>
  `flex h-8 w-14 items-center justify-center rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-indigo-500 ${
    isActive ? 'bg-indigo-100' : ''
  }`;

const labelClass = (isActive: boolean) =>
  `max-w-full truncate px-1 text-[length:var(--bottom-nav-label)] leading-none ${isActive ? 'font-bold' : 'font-semibold'}`;

// Phones: a Material 3 navigation bar along the bottom, with the attendance
// camera as a raised button in the middle.
export default function BottomNav({ activeTab, navigate, role, canOpen = () => true }: BottomNavProps) {
  const visible = (items: NavItem[]) => visibleItems(items, role, canOpen);

  const itemClass = (isActive: boolean) =>
    `group flex min-w-0 flex-1 flex-col items-center justify-end gap-1 pt-1.5 pb-2 min-h-[var(--bottom-nav-height)] transition-colors focus:outline-none ${
      isActive ? 'text-indigo-700' : 'text-slate-500 active:text-slate-800'
    }`;

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const isActive = ownsTab(item, activeTab);
    return (
      <button
        key={item.tab}
        type="button"
        onClick={() => navigate(item.tab)}
        aria-current={isActive ? 'page' : undefined}
        className={itemClass(isActive)}
      >
        <span className={indicatorClass(isActive)}>
          <Icon aria-hidden="true" strokeWidth={isActive ? 2.4 : 2} className="size-[var(--bottom-nav-icon)]" />
        </span>
        <span className={labelClass(isActive)}>{item.label}</span>
      </button>
    );
  };

  const attendanceActive = activeTab === 'overview';

  return (
    <nav
      aria-label="Primary"
      className="shrink-0 md:hidden bg-white border-t border-slate-200 pb-[var(--inset-bottom)] shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
    >
      <div className="mx-auto flex w-full max-w-2xl items-end px-1.5">
        {visible(LEFT_ITEMS).map(renderItem)}
        {canOpen('overview') && (
        <button
          type="button"
          onClick={() => navigate('overview')}
          aria-current={attendanceActive ? 'page' : undefined}
          className={`group flex min-w-0 flex-1 flex-col items-center justify-end gap-1 pb-2 min-h-[var(--bottom-nav-height)] focus:outline-none ${
            attendanceActive ? 'text-indigo-700' : 'text-slate-500'
          }`}
        >
          <span
            className={`-mt-6 flex h-14 w-14 items-center justify-center rounded-full border-4 border-[#f8f9fc] text-white shadow-[0_8px_18px_-6px_rgba(79,70,229,0.6)] transition-transform group-active:scale-95 group-focus-visible:ring-2 group-focus-visible:ring-indigo-500 group-focus-visible:ring-offset-2 ${
              attendanceActive ? 'bg-indigo-700' : 'bg-indigo-600'
            }`}
          >
            <Camera aria-hidden="true" strokeWidth={2.2} className="size-6" />
          </span>
          <span className={labelClass(attendanceActive)}>Attendance</span>
        </button>
        )}
        {visible(RIGHT_ITEMS).map(renderItem)}
      </div>
    </nav>
  );
}

// Tablets (768-1023px wide): a Material 3 navigation rail down the left side,
// with the attendance camera as the rail's main button at the top. Laptops and
// desktops use the full sidebar instead.
export function NavRail({ activeTab, navigate, role, canOpen = () => true, onDesktop = false }: NavRailProps) {
  const attendanceActive = activeTab === 'overview';
  const items = [...visibleItems(LEFT_ITEMS, role, canOpen), ...visibleItems(RIGHT_ITEMS, role, canOpen)];

  return (
    <nav
      aria-label="Primary"
      className={`hidden w-20 shrink-0 flex-col items-center gap-3 overflow-y-auto border-r border-slate-200 bg-white pt-5 pb-[calc(var(--inset-bottom)+1rem)] md:flex lg:border-white/10 lg:bg-[#0f2a4a] ${onDesktop ? '' : 'lg:hidden'}`}
    >
      {canOpen('overview') && (
      <button
        type="button"
        onClick={() => navigate('overview')}
        aria-current={attendanceActive ? 'page' : undefined}
        className="group mb-4 flex flex-col items-center gap-1.5 focus:outline-none"
      >
        <span
          className={`flex h-14 w-14 items-center justify-center rounded-2xl text-white shadow-[0_6px_14px_-6px_rgba(37,99,235,0.7)] transition-transform group-active:scale-95 group-focus-visible:ring-2 group-focus-visible:ring-indigo-500 group-focus-visible:ring-offset-2 ${
            attendanceActive ? 'bg-indigo-700' : 'bg-indigo-600'
          }`}
        >
          <Camera aria-hidden="true" strokeWidth={2.2} className="size-6" />
        </span>
        <span className={`text-xs leading-none ${attendanceActive ? 'font-bold text-indigo-700 lg:text-white' : 'font-semibold text-slate-600 lg:text-slate-300'}`}>Attendance</span>
      </button>
      )}

      {items.map((item) => {
        const Icon = item.icon;
        const isActive = ownsTab(item, activeTab);
        return (
          <button
            key={item.tab}
            type="button"
            onClick={() => navigate(item.tab)}
            aria-current={isActive ? 'page' : undefined}
            className={`group flex w-full flex-col items-center gap-1 py-1 transition-colors focus:outline-none ${
              isActive ? 'text-indigo-700 lg:text-white' : 'text-slate-500 active:text-slate-800 lg:text-slate-300 lg:hover:text-white'
            }`}
          >
            {/* On laptops the rail stands in for the navy sidebar, so it takes the sidebar's colours. */}
            <span className={`${indicatorClass(isActive)} ${isActive ? 'lg:bg-sky-100 lg:text-[#0f2a4a]' : 'lg:group-hover:bg-white/[0.07]'}`}>
              <Icon aria-hidden="true" strokeWidth={isActive ? 2.4 : 2} className="size-6" />
            </span>
            <span className={`max-w-full truncate px-1 text-xs leading-none ${isActive ? 'font-bold' : 'font-semibold'}`}>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
