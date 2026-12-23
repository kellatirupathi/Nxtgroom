import {
  ChartColumnBig,
  ChartLine,
  ClipboardList,
  LayoutDashboard,
  LayoutGrid,
  Users,
  History,
  UserCog,
  KeyRound,
  Headset,
  LifeBuoy,
  Webhook,
} from 'lucide-react';
import type { Role } from '../types';

interface SidebarProps {
  activeTab: string;
  navigate: (tab: string) => void;
  role: Role | null;
  // Pages the super admin switched off for this account are left out.
  canOpen?: (tab: string) => boolean;
}

const NAV_BUTTON_BASE =
  'w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-[15px] font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60';

function navClass(isActive: boolean) {
  return `${NAV_BUTTON_BASE} ${
    isActive
      ? 'bg-sky-100 font-semibold text-[#0f2a4a]'
      : 'text-slate-300 hover:bg-white/[0.07] hover:text-white'
  }`;
}

export default function Sidebar({
  activeTab,
  navigate,
  role,
  canOpen = () => true,
}: SidebarProps) {
  return (
    <aside
      className="hidden lg:flex lg:static inset-y-0 left-0 w-64 bg-[#0f2a4a] flex-col z-50 shrink-0"
    >
      {/* As tall as the top bar, so the two line up. */}
      <div className="flex h-14 shrink-0 items-center border-b border-white/10 px-5">
        <div className="flex items-center gap-3">
          {/* The logo is drawn on white, so it sits on a white tile against the dark sidebar. */}
          <div className="w-11 h-11 flex items-center justify-center shrink-0 rounded-lg bg-white p-1">
            <img src="/logo.png" alt="NxtTrack Logo" className="w-full h-full object-contain" />
          </div>
          <h2 className="font-bold text-2xl leading-tight tracking-tight text-white">NxtTrack</h2>
        </div>
      </div>

      <nav className="flex-1 px-3 pt-4 pb-3 space-y-1 overflow-y-auto" aria-label="Main navigation">
        {canOpen('dashboard') && (
          <button type="button" onClick={() => navigate('dashboard')} className={navClass(activeTab === 'dashboard')}>
            <LayoutDashboard size={20} aria-hidden="true" />
            Dashboard
          </button>
        )}

        {canOpen('analytics') && (
          <button type="button" onClick={() => navigate('analytics')} className={navClass(activeTab === 'analytics')}>
            <ChartLine size={20} aria-hidden="true" />
            Analytics
          </button>
        )}

        {canOpen('overview') && (
          <button type="button" onClick={() => navigate('overview')} className={navClass(activeTab === 'overview')}>
            <LayoutGrid size={20} aria-hidden="true" />
            Attendance
          </button>
        )}

        {canOpen('daily-records') && (
          <button type="button" onClick={() => navigate('daily-records')} className={navClass(activeTab === 'daily-records')}>
            <History size={20} aria-hidden="true" />
            Daily Records
          </button>
        )}

        {role === 'BOA' && canOpen('help-desk') && (
          <button type="button" onClick={() => navigate('help-desk')} className={navClass(activeTab === 'help-desk')}>
            <LifeBuoy size={20} aria-hidden="true" />
            Help Desk
          </button>
        )}


        {(
          <>
            {canOpen('institutes') && (
              <button
                type="button"
                onClick={() => navigate('institutes')}
                className={navClass(activeTab === 'institutes')}
              >
                <ChartColumnBig size={20} aria-hidden="true" />
                Institutes
              </button>
            )}
            {canOpen('instructor-management') && (
              <button
                type="button"
                onClick={() => navigate('instructor-management')}
                className={navClass(activeTab === 'instructor-management')}
              >
                <UserCog size={20} aria-hidden="true" />
                Instructors
              </button>
            )}
            {canOpen('boa-management') && (
              <button
                type="button"
                onClick={() => navigate('boa-management')}
                className={navClass(activeTab === 'boa-management')}
              >
                <Users size={20} aria-hidden="true" />
                Users
              </button>
            )}
            {canOpen('form-responses') && (
              <button
                type="button"
                onClick={() => navigate('form-responses')}
                className={navClass(activeTab === 'form-responses')}
              >
                <ClipboardList size={20} aria-hidden="true" />
                Form Responses
              </button>
            )}
            {canOpen('support') && (
              <button
                type="button"
                onClick={() => navigate('support')}
                className={navClass(activeTab === 'support')}
              >
                <Headset size={20} aria-hidden="true" />
                Support
              </button>
            )}
          </>
        )}

        {(canOpen('api-keys') || canOpen('webhooks')) && (
          <div className="pt-3">
            <p className="px-3.5 pb-1 text-[11px] font-bold uppercase tracking-wider text-white/45">Developers</p>
            {canOpen('api-keys') && (
              <button type="button" onClick={() => navigate('api-keys')} className={navClass(activeTab === 'api-keys')}>
                <KeyRound size={20} aria-hidden="true" />
                API keys
              </button>
            )}
            {canOpen('webhooks') && (
              <button type="button" onClick={() => navigate('webhooks')} className={navClass(activeTab === 'webhooks')}>
                <Webhook size={20} aria-hidden="true" />
                Webhooks
              </button>
            )}
          </div>
        )}
      </nav>
    </aside>
  );
}
