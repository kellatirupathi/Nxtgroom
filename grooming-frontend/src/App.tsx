import { lazy, Suspense, useState, useEffect, useCallback } from 'react';
import Sidebar from './components/Sidebar';
import TopBar from './components/TopBar';
import BottomNav, { NavRail } from './components/BottomNav';
import Login from './components/Login';
import ResetPassword from './components/ResetPassword';
import BrandedLoader from './components/BrandedLoader';
import {
  currentTabFromLocation,
  homeTabForRole,
  dailyReportFromLocation,
  LOCATION_CHANGE_EVENT,
  publicFormFromLocation,
  publicReportFromLocation,
  pushTabPath,
  recordIdFromLocation,
  replaceTabPath,
  RESET_PASSWORD_PATH,
  type DailyReportRoute,
  type PublicFormRoute,
  type PublicReportRoute,
} from './routes';
import { useBackClosesDialogs } from './lib/useBackClosesDialogs';
import ForgotPasswordDialog from './components/ForgotPasswordDialog';
import {
  apiFetch,
  apiJson,
  apiFetchAllPages,
  clearSession,
  getSessionRole,
  getSessionToken,
  primeCache,
  readStale,
  saveSession,
  SESSION_EXPIRED_EVENT,
} from './api';
import { isElevatedRole, type AttendanceRecord, type CurrentUser, type Instructor, type Role } from './types';
import { LifeBuoy } from 'lucide-react';
import { publicSupportFromLocation, type PublicSupportRoute } from './lib/supportTickets';
import { canOpenTab, firstOpenTab, setDeniedActions } from './lib/pageAccess';
import { rememberSignIn } from './lib/signInInfo';

const SIDEBAR_HIDDEN_KEY = 'nxttrack_sidebar_hidden';

const Dashboard = lazy(() => import('./components/Dashboard'));
const AnalyticsPage = lazy(() => import('./components/AnalyticsPage'));
const InstituteAnalytics = lazy(() => import('./components/InstituteAnalytics'));
const EvaluateCard = lazy(() => import('./components/EvaluateCard'));
const InstructorDetail = lazy(() => import('./components/InstructorDetail'));
const PublicReportPage = lazy(() => import('./components/PublicReportPage'));
const DailyReportPage = lazy(() => import('./components/DailyReportPage'));
const DailyAttendanceTable = lazy(() => import('./components/DailyAttendanceTable'));
const UserManagement = lazy(() => import('./components/UserManagement'));
const SettingsPage = lazy(() => import('./components/SettingsPage'));
const InstructorManagement = lazy(() => import('./components/InstructorManagement'));
const AttendanceScreen = lazy(() => import('./components/AttendanceScreen'));
const EscalationsPage = lazy(() => import('./components/EscalationsPage'));
const InstructorRecordsPage = lazy(() => import('./components/InstructorRecordsPage'));
const MorePage = lazy(() => import('./components/MorePage'));
const PublicFormPage = lazy(() => import('./components/PublicFormPage'));
const FormResponsesSection = lazy(() => import('./components/FormResponsesSection'));
const HelpDeskPage = lazy(() => import('./components/support/HelpDeskPage'));
const SupportPage = lazy(() => import('./components/support/SupportPage'));
const PublicSupportPage = lazy(() => import('./components/support/PublicSupportPage'));
const ApiKeysPage = lazy(() => import('./components/developer/ApiKeysPage'));
const WebhooksPage = lazy(() => import('./components/developer/WebhooksPage'));
const NotificationsPage = lazy(() => import('./components/NotificationsPage'));
const ProfilePage = lazy(() => import('./components/ProfilePage'));

interface SessionState {
  token: string | null;
  role: Role | null;
  email: string | null;
  collegeId: string | null;
  validated: boolean;
  canDeleteRecords?: boolean;
  canReanalyse?: boolean;
  faceIdentification?: boolean;
  canDeleteCheckout?: boolean;
  // The pages the super admin left on for this account (null: not known yet).
  pages?: string[] | null;
}

type AccountModal = 'forgot' | null;

const ADMIN_TABS = new Set(['dashboard', 'analytics', 'institutes', 'boa-management', 'settings', 'instructor-management', 'escalations', 'instructor-records', 'form-responses', 'support']);

// Developer pages (API keys, Webhooks) are open to every role the super admin grants them to.
const DEVELOPER_TABS = ['api-keys', 'webhooks'];
const BOA_TABS = ['overview', 'daily-records', 'help-desk', ...DEVELOPER_TABS];

// The tab a role may open: admins answer tickets in Support, BOAs raise them in
// Help Desk; a page the super admin switched off leads to the first one left on.
// An admin screen opens for admins, and for a BOA the super admin gave its page to.
function mayOpenTab(tab: string, role: Role | null, pages: readonly string[] | null | undefined): boolean {
  if (!ADMIN_TABS.has(tab) || isElevatedRole(role)) return canOpenTab(tab, pages);
  return role === 'BOA' && Array.isArray(pages) && canOpenTab(tab, pages);
}

function allowedTab(tab: string, role: Role | null, pages: readonly string[] | null | undefined): string {
  let target = tab;
  if (ADMIN_TABS.has(target) && !mayOpenTab(target, role, pages)) target = 'overview';
  else if (target === 'help-desk' && role !== 'BOA') target = isElevatedRole(role) ? 'support' : 'overview';
  if (!canOpenTab(target, pages)) {
    target = firstOpenTab(isElevatedRole(role) ? [...ADMIN_TABS, 'overview', 'daily-records', ...DEVELOPER_TABS] : BOA_TABS, pages);
  }
  return target;
}
const INSTRUCTORS_PATH = '/api/v2/instructors?include_feedback=false';

function initialSession(): SessionState {
  try {
    localStorage.removeItem('nxtwave_token');
    localStorage.removeItem('nxtwave_role');
  } catch { }
  const token = getSessionToken();
  return { token, role: token ? getSessionRole() : null, email: null, collegeId: null, validated: !token };
}

function initialResetToken(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    if (window.location.pathname !== RESET_PASSWORD_PATH) return null;
    const token = new URLSearchParams(window.location.search).get('token');
    return token && token.length <= 512 ? token : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [publicReport] = useState<PublicReportRoute | null>(publicReportFromLocation);
  const [dailyReport] = useState<DailyReportRoute | null>(dailyReportFromLocation);
  const [publicForm] = useState<PublicFormRoute | null>(() => publicFormFromLocation());
  // On laptops the sidebar can be hidden; the slim icon bar takes its place. Remembered on this computer.
  const [sidebarHidden, setSidebarHidden] = useState(() => localStorage.getItem(SIDEBAR_HIDDEN_KEY) === '1');
  const toggleSidebar = () => setSidebarHidden((hidden) => {
    localStorage.setItem(SIDEBAR_HIDDEN_KEY, hidden ? '0' : '1');
    return !hidden;
  });
  const [publicSupport] = useState<PublicSupportRoute | null>(() => publicSupportFromLocation());
  const [session, setSession] = useState(initialSession);
  const [resetToken, setResetToken] = useState<string | null>(initialResetToken);
  const [activeTab, setActiveTab] = useState<string>(currentTabFromLocation);
  const [instructors, setInstructors] = useState<Instructor[]>(() => {
    const cached = readStale<Instructor[]>(INSTRUCTORS_PATH);
    return Array.isArray(cached) ? cached : [];
  });
  const [selectedAttendanceRecord, setSelectedAttendanceRecord] = useState<AttendanceRecord | null>(null);
  const [loadError, setLoadError] = useState('');
  const [sessionCheckError, setSessionCheckError] = useState('');
  const [sessionCheckAttempt, setSessionCheckAttempt] = useState(0);
  const [accountModal, setAccountModal] = useState<AccountModal>(null);
  useBackClosesDialogs();

  const handleLogin = (token: string, role: Role) => {
    rememberSignIn();
    setSession({ token, role, email: null, collegeId: null, validated: false });
    setSessionCheckError('');
    const home = homeTabForRole(isElevatedRole(role));
    setActiveTab(home);
    replaceTabPath(home);
  };

  const handleLogout = useCallback(() => {
    void apiJson('/api/v2/auth/logout', { method: 'POST', auth: false }).catch(() => {});
    clearSession();
    setDeniedActions([]);
    setSession({ token: null, role: null, email: null, collegeId: null, validated: true });
    setInstructors([]);
    setSelectedAttendanceRecord(null);
    setActiveTab('overview');
    replaceTabPath('overview');
  }, []);

  useEffect(() => {
    window.addEventListener(SESSION_EXPIRED_EVENT, handleLogout);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, handleLogout);
  }, [handleLogout]);

  useEffect(() => {
    // Public pages (the institute form, shared reports) need no sign-in, so a
    // signed-in admin opening one does not check the session or load admin data.
    if (publicForm || publicReport || dailyReport || publicSupport) return undefined;
    if (!session.token || session.validated) return undefined;
    const controller = new AbortController();
    const validateSession = async () => {
      setSessionCheckError('');
      try {
        const currentUser = await apiFetch<CurrentUser>('/api/v2/auth/me', { signal: controller.signal });
        if (!['SUPER_ADMIN', 'ADMIN', 'BOA'].includes(currentUser?.role)) {
          throw new Error('The server returned an invalid user role.');
        }
        saveSession(session.token as string, currentUser.role);
        setDeniedActions(currentUser.denied_actions);
        setSession({ token: session.token, role: currentUser.role, email: currentUser.email || null, collegeId: currentUser.college_id || null, validated: true, canDeleteRecords: Boolean(currentUser.can_delete_records), canDeleteCheckout: Boolean(currentUser.can_delete_checkout), canReanalyse: Boolean(currentUser.reanalyse_enabled), faceIdentification: Boolean(currentUser.face_identification), pages: Array.isArray(currentUser.pages) ? currentUser.pages : null });
      } catch (error) {
        if (!controller.signal.aborted && (error as { status?: number })?.status !== 401) setSessionCheckError(error instanceof Error ? error.message : String(error));
      }
    };
    validateSession();
    return () => controller.abort();
  }, [session.token, session.validated, sessionCheckAttempt, publicForm, publicReport, dailyReport, publicSupport]);

  const fetchInstructors = useCallback(async ({ signal }: { signal?: AbortSignal } = {}) => {
    if (!session.token || !session.validated) return;
    try {
      const data = await apiFetchAllPages<Instructor>(INSTRUCTORS_PATH, {
        pageSize: 1_000,
        cacheMs: 15_000,
        signal,
      });
      if (signal?.aborted) return;
      if (Array.isArray(data)) primeCache(INSTRUCTORS_PATH, data);
      setInstructors(Array.isArray(data) ? data : []);
      setLoadError('');
    } catch (error) {
      if (!signal?.aborted && (error as { status?: number })?.status !== 401) setLoadError(error instanceof Error ? error.message : String(error));
    }
  }, [session.token, session.validated]);

  useEffect(() => {
    if (publicForm || publicReport || dailyReport || publicSupport) return undefined;
    if (!session.token || !session.validated) return undefined;
    const controller = new AbortController();
    fetchInstructors({ signal: controller.signal });
    return () => controller.abort();
  }, [session.token, session.validated, fetchInstructors, publicForm, publicReport, dailyReport, publicSupport]);

  const navigate = useCallback((tab: string, { replace = false } = {}) => {
    let target = allowedTab(tab, session.role, session.pages);
    if (target === 'instructor-detail' && !selectedAttendanceRecord) target = 'daily-records';

    setActiveTab(target);
    if (replace || target !== tab) replaceTabPath(target);
    else pushTabPath(target);
  }, [session.role, session.pages, selectedAttendanceRecord]);

  // Admin screens use a slightly smaller base size on laptops and desktops
  // (see .compact-ui in index.css), so a full page fits at 100% zoom. Every
  // page uses it, so the sidebar and top bar keep one size; only the
  // full-screen attendance camera goes back to the normal size.
  const shellShown = !publicReport && !dailyReport && !publicForm && !publicSupport && !resetToken && Boolean(session.token) && session.validated;
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('compact-ui', shellShown);
    return () => root.classList.remove('compact-ui');
  }, [shellShown]);

  useEffect(() => {
    if (publicReport || dailyReport || publicForm || publicSupport || resetToken) return undefined;
    if (!session.token || !session.validated) return undefined;
    const recordId = recordIdFromLocation();
    if (!recordId || selectedAttendanceRecord) return undefined;

    const controller = new AbortController();
    apiFetch<AttendanceRecord>(`/api/v2/attendance/${encodeURIComponent(recordId)}`, {
      signal: controller.signal,
    })
      .then((record) => {
        if (!controller.signal.aborted) setSelectedAttendanceRecord(record);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setActiveTab('daily-records');
        replaceTabPath('daily-records');
      });
    return () => controller.abort();
  }, [session.token, session.validated, selectedAttendanceRecord, publicReport, dailyReport, publicForm, publicSupport, resetToken]);

  useEffect(() => {
    if (publicReport || dailyReport || publicForm || publicSupport || resetToken) return undefined;
    const onPopState = () => {
      setActiveTab(allowedTab(currentTabFromLocation(), session.role, session.pages));
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener(LOCATION_CHANGE_EVENT, onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener(LOCATION_CHANGE_EVENT, onPopState);
    };
  }, [session.role, session.pages, publicReport, dailyReport, publicForm, publicSupport, resetToken]);

  useEffect(() => {
    if (publicReport || dailyReport || publicForm || publicSupport || resetToken) return;
    if (!session.validated || !session.token) return;
    const atRoot = (window.location.pathname.replace(/\/+$/, '') || '/') === '/';
    const requested = atRoot ? homeTabForRole(isElevatedRole(session.role)) : currentTabFromLocation();
    const allowed = allowedTab(requested, session.role, session.pages);
    setActiveTab(allowed);
    replaceTabPath(allowed, recordIdFromLocation() || undefined);
  }, [session.validated, session.token, session.role, session.pages, publicReport, dailyReport, publicForm, publicSupport, resetToken]);

  if (publicForm) {
    return (
      <Suspense fallback={<BrandedLoader label="Opening the form" />}>
        <PublicFormPage slug={publicForm.slug} token={publicForm.token} date={publicForm.date} />
      </Suspense>
    );
  }

  if (publicSupport) {
    return (
      <Suspense fallback={<BrandedLoader label="Opening support" />}>
        <PublicSupportPage route={publicSupport} />
      </Suspense>
    );
  }

  if (publicReport) {
    return (
      <Suspense fallback={<BrandedLoader label="Loading report" />}>
        <PublicReportPage
          token={publicReport.token}
          kind={publicReport.kind}
          date={publicReport.date}
          half={publicReport.half}
        />
      </Suspense>
    );
  }

  if (dailyReport) {
    return (
      <Suspense fallback={<BrandedLoader label="Loading report" />}>
        <DailyReportPage date={dailyReport.date} token={dailyReport.token} campus={dailyReport.campus} />
      </Suspense>
    );
  }

  if (resetToken) {
    return (
      <ResetPassword
        token={resetToken}
        onDone={() => {
          window.history.replaceState(null, '', '/');
          setResetToken(null);
          handleLogout();
        }}
      />
    );
  }

  if (!session.token) {
    return <Login onLogin={handleLogin} />;
  }

  if (!session.validated) {
    if (sessionCheckError) {
      return (
        <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="rounded-md border border-slate-200 bg-white p-8 text-center shadow-sm max-w-md">
            <h1 className="text-lg font-extrabold text-slate-800">Could not verify your session</h1>
            <p role="alert" className="mt-2 text-sm text-rose-600">{sessionCheckError}</p>
            <div className="mt-5 flex justify-center gap-3">
              <button type="button" onClick={handleLogout} className="rounded-md bg-slate-100 px-4 py-2 text-sm font-bold text-slate-600">Sign out</button>
              <button type="button" onClick={() => setSessionCheckAttempt((value) => value + 1)} className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-bold text-white">Retry</button>
            </div>
          </div>
        </main>
      );
    }
    return <BrandedLoader label="Verifying your session" />;
  }

  const navTab = activeTab === 'instructor-records' ? 'instructor-management' : activeTab;
  const canOpen = (tab: string) => mayOpenTab(tab, session.role, session.pages);
  // A switched-off page is never drawn, even for the moment before the redirect.
  const viewTab = canOpen(activeTab) ? activeTab : null;

  return (
    <div className="flex h-[calc(100dvh-var(--shell-offset-top))] bg-[#f8f9fc] font-sans text-gray-800 overflow-hidden relative w-full">
      {!sidebarHidden && (
        <Sidebar
          activeTab={navTab}
          navigate={navigate}
          role={session.role}
          canOpen={canOpen}
        />
      )}

      <NavRail activeTab={navTab} navigate={navigate} role={session.role} canOpen={canOpen} onDesktop={sidebarHidden} />

      <div className="flex flex-1 flex-col min-w-0 min-h-0">
      <TopBar
        activeTab={navTab}
        navigate={navigate}
        role={session.role}
        canOpen={canOpen}
        email={session.email}
        onLogout={handleLogout}
        onOpenProfile={() => navigate('profile')}
        onOpenChangePassword={() => navigate('change-password')}
        sidebarHidden={sidebarHidden}
        onToggleSidebar={toggleSidebar}
      />
      {/* On laptops and desktops Help Desk sits in the top bar instead. */}
      {session.role === 'BOA' && canOpen('help-desk') && (
        <div className="flex shrink-0 items-center justify-end gap-2 border-b border-slate-200 bg-white px-4 py-1.5 md:px-6 lg:hidden">
          <button
            type="button"
            onClick={() => navigate('help-desk')}
            aria-current={activeTab === 'help-desk' ? 'page' : undefined}
            className={`inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              activeTab === 'help-desk' ? 'bg-indigo-600 text-white' : 'border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
            }`}
          >
            <LifeBuoy size={16} aria-hidden="true" />
            Help Desk
          </button>
        </div>
      )}
      <main className="flex-1 min-h-0 overflow-auto overscroll-contain p-4 md:p-6 pb-6 flex flex-col w-full">
        {loadError && (
          <div role="alert" className="mb-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">
            {loadError}
          </div>
        )}

        <div className="flex flex-col xl:flex-row gap-6 items-start flex-1 min-h-0 w-full">
          <Suspense fallback={<div className="w-full"><BrandedLoader label="Loading screen" /></div>}>
          {viewTab === 'dashboard' && canOpen('dashboard') && (
            <div className="w-full h-full">
              <Dashboard onNavigate={navigate} />
            </div>
          )}

          {viewTab === 'analytics' && canOpen('analytics') && (
            <div className="w-full h-full"><AnalyticsPage /></div>
          )}

          {viewTab === 'escalations' && canOpen('escalations') && (
            <div className="w-full h-full"><EscalationsPage onBack={() => navigate('dashboard')} /></div>
          )}

          {viewTab === 'institutes' && canOpen('institutes') && (
            <div className="w-full h-full"><InstituteAnalytics /></div>
          )}

          {viewTab === 'overview' && session.faceIdentification && (
            <div className="w-full h-full">
              <AttendanceScreen onExit={() => navigate('daily-records')} />
            </div>
          )}

          {viewTab === 'overview' && !session.faceIdentification && (
            <div className="w-full h-full flex justify-center items-start pt-0 md:pt-10">
              <div className="w-full max-w-2xl shrink-0">
                <EvaluateCard
                  instructors={instructors}
                  fetchInstructors={fetchInstructors}
                  faceIdentification={session.faceIdentification}
                  onInstructorGenderSaved={(instructorId, gender) => {
                    setInstructors((current) => current.map((instructor) => (
                      instructor._id === instructorId ? { ...instructor, gender } : instructor
                    )));
                  }}
                />
              </div>
            </div>
          )}

          {viewTab === 'daily-records' && (
            <div className="w-full h-full">
              <DailyAttendanceTable
                canBulkDelete={isElevatedRole(session.role)}
                onRowClick={(record) => {
                  setSelectedAttendanceRecord(record);
                  pushTabPath('instructor-detail', String(record._id));
                  setActiveTab('instructor-detail');
                }}
              />
            </div>
          )}

          {viewTab === 'instructor-detail' && (
            <div className="w-full h-full">
              <InstructorDetail
                record={selectedAttendanceRecord}
                canDelete={session.canDeleteRecords}
                canDeleteCheckout={session.canDeleteCheckout}
                canReanalyse={session.canReanalyse}
                onDeleted={() => setSelectedAttendanceRecord(null)}
                onBack={() => navigate('daily-records')}
              />
            </div>
          )}

          {viewTab === 'boa-management' && canOpen('boa-management') && (
            <div className="w-full h-full"><UserManagement currentRole={session.role} currentEmail={session.email} /></div>
          )}

          {viewTab === 'settings' && canOpen('settings') && (
            <div className="w-full h-full"><SettingsPage role={session.role} /></div>
          )}

          {viewTab === 'instructor-management' && canOpen('instructor-management') && (
            <div className="w-full h-full"><InstructorManagement /></div>
          )}

          {viewTab === 'instructor-records' && canOpen('instructor-records') && (
            <div className="w-full h-full"><InstructorRecordsPage /></div>
          )}

          {viewTab === 'form-responses' && canOpen('form-responses') && (
            <div className="w-full h-full"><FormResponsesSection /></div>
          )}

          {viewTab === 'help-desk' && session.role === 'BOA' && (
            <div className="w-full h-full"><HelpDeskPage email={session.email} /></div>
          )}

          {viewTab === 'support' && canOpen('support') && (
            <div className="w-full h-full"><SupportPage /></div>
          )}

          {viewTab === 'api-keys' && (
            <div className="w-full h-full"><ApiKeysPage role={session.role} /></div>
          )}

          {viewTab === 'webhooks' && (
            <div className="w-full h-full"><WebhooksPage role={session.role} /></div>
          )}

          {viewTab === 'notifications' && (
            <div className="w-full h-full"><NotificationsPage role={session.role} canOpen={canOpen} navigate={navigate} /></div>
          )}

          {(viewTab === 'profile' || viewTab === 'change-password') && (
            <div className="w-full h-full">
              <ProfilePage
                email={session.email}
                role={session.role}
                collegeId={session.collegeId}
                section={viewTab}
                onSection={navigate}
                onPasswordChanged={handleLogout}
                onForgotPassword={() => setAccountModal('forgot')}
              />
            </div>
          )}

          {viewTab === 'more' && (
            <div className="w-full h-full">
              <MorePage
                role={session.role}
                canOpen={canOpen}
                email={session.email}
                navigate={navigate}
                onOpenProfile={() => navigate('profile')}
                onOpenChangePassword={() => navigate('change-password')}
                onLogout={handleLogout}
              />
            </div>
          )}
          </Suspense>
        </div>
      </main>

      <BottomNav
        activeTab={activeTab}
        navigate={navigate}
        role={session.role}
        canOpen={canOpen}
      />
      </div>

      {accountModal === 'forgot' && (
        <ForgotPasswordDialog
          open
          initialEmail={session.email || ''}
          onClose={() => setAccountModal(null)}
        />
      )}
    </div>
  );
}
