import { useEffect, useRef, useState } from 'react';
import {
  ChartColumnBig,
  ClipboardList,
  LayoutDashboard,
  LayoutGrid,
  Users,
  History,
  UserCog,
  Settings,
  User,
  KeyRound,
  LogOut,
  ChevronUp,
  Headset,
  LifeBuoy,
  Webhook,
} from 'lucide-react';
import { isElevatedRole, type Role } from '../types';

interface SidebarProps {
  activeTab: string;
  navigate: (tab: string) => void;
  role: Role | null;
  // Pages the super admin switched off for this account are left out.
  canOpen?: (tab: string) => boolean;
  email: string | null;
  onLogout: () => void;
  onOpenProfile: () => void;
  onOpenChangePassword: () => void;
}

const NAV_BUTTON_BASE =
  'w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-[15px] font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';

function navClass(isActive: boolean) {
  return `${NAV_BUTTON_BASE} ${
    isActive
      ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/25'
      : 'text-slate-600 hover:bg-white/80 hover:text-indigo-700'
  }`;
}

function roleLabel(role: Role | null) {
  if (role === 'SUPER_ADMIN') return 'Super Admin';
  if (role === 'ADMIN') return 'Admin';
  if (role === 'BOA') return 'BOA';
  return 'Signed in';
}

export default function Sidebar({
  activeTab,
  navigate,
  role,
  canOpen = () => true,
  email,
  onLogout,
  onOpenProfile,
  onOpenChangePassword,
}: SidebarProps) {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isMenuOpen) return undefined;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setIsMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMenuOpen]);

  const displayEmail = email || 'Account';
  const initial = (displayEmail[0] || 'A').toUpperCase();

  const runMenuAction = (action?: () => void) => {
    setIsMenuOpen(false);
    action?.();
  };

  return (
    <aside
      className="hidden lg:flex lg:static inset-y-0 left-0 w-64 bg-gradient-to-b from-[#f4f9ff] to-[#eaf3fe] border-r border-[#dbe7f6] flex-col z-50 shrink-0"
    >
      <div className="px-5 pt-6 pb-5 relative">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 flex items-center justify-center shrink-0">
            <img src="/logo.png" alt="FacultyTrack Logo" className="w-full h-full object-contain" />
          </div>
          <h2 className="font-bold text-lg leading-tight text-slate-800">FacultyTrack</h2>
        </div>
      </div>

      <nav className="flex-1 px-3 space-y-1 overflow-y-auto" aria-label="Main navigation">
        {isElevatedRole(role) && canOpen('dashboard') && (
          <button type="button" onClick={() => navigate('dashboard')} className={navClass(activeTab === 'dashboard')}>
            <LayoutDashboard size={20} aria-hidden="true" />
            Dashboard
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


        {isElevatedRole(role) && (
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
            <p className="px-3.5 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">Developers</p>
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

      <div className="border-t border-[#dbe7f6] p-3 relative" ref={menuRef}>
        {isMenuOpen && (
          <div
            role="menu"
            aria-label="Account menu"
            className="absolute bottom-2 left-full ml-2 w-56 bg-white border border-slate-200 rounded-lg shadow-xl overflow-hidden z-50"
          >
            {/* Settings lives here for administrators, not in the main list. */}
            {isElevatedRole(role) && canOpen('settings') && (
              <button
                type="button"
                role="menuitem"
                onClick={() => runMenuAction(() => navigate('settings'))}
                aria-current={activeTab === 'settings' ? 'page' : undefined}
                className={`w-full flex items-center gap-3 px-4 py-3 text-sm font-medium transition-colors border-b border-slate-100 ${
                  activeTab === 'settings' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Settings size={16} aria-hidden="true" />
                Settings
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => runMenuAction(onOpenProfile)}
              className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors"
            >
              <User size={16} aria-hidden="true" />
              Profile
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => runMenuAction(onOpenChangePassword)}
              className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-100 transition-colors border-t border-slate-100"
            >
              <KeyRound size={16} aria-hidden="true" />
              Change Password
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => runMenuAction(onLogout)}
              className="w-full flex items-center gap-3 px-4 py-3 text-sm font-medium text-rose-600 hover:bg-rose-50 transition-colors border-t border-slate-100"
            >
              <LogOut size={16} aria-hidden="true" />
              Logout
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setIsMenuOpen((open) => !open)}
          aria-haspopup="menu"
          aria-expanded={isMenuOpen}
          className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg transition-colors text-left ${
            activeTab === 'settings' ? 'bg-white ring-1 ring-indigo-200' : 'hover:bg-white/80'
          }`}
        >
          <span
            aria-hidden="true"
            className="w-9 h-9 shrink-0 rounded-full bg-indigo-600 text-white flex items-center justify-center text-sm font-bold"
          >
            {initial}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-slate-800 truncate" title={displayEmail}>
              {displayEmail}
            </span>
            <span className="block text-xs font-medium text-slate-500">{roleLabel(role)}</span>
          </span>
          <ChevronUp
            size={16}
            aria-hidden="true"
            className={`shrink-0 text-slate-400 transition-transform duration-200 ${isMenuOpen ? '' : 'rotate-180'}`}
          />
        </button>
      </div>
    </aside>
  );
}
