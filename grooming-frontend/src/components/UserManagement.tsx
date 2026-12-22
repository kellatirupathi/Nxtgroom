import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import PasswordInput from './PasswordInput';
import { ChevronLeft, KeyRound, Plus, Search, Trash2, User, Users as UsersIcon, ShieldCheck, X } from 'lucide-react';
import { apiFetch, apiFetchCached, apiJson, invalidateCache, readStale } from '../api';
import RowActionsMenu, { type RowAction } from './RowActionsMenu';
import ColumnHeader, { OptionsFilter, TextFilter } from './ColumnHeader';
import { nextColumnSort, sortRows, textMatches, uniqueValues, type ColumnSort } from '../lib/tableSort';
import UserPermissionsPanel from './UserPermissionsPanel';
import ConfirmDialog from './ConfirmDialog';
import SearchableSelect from './SearchableSelect';
import { PagingBar } from './TablePagination';
import { useToast } from './useToast';
import { usePagination } from '../lib/pagination';
import { useLocation } from '../lib/useLocation';
import { closeChildPath, dialogPath, dialogRouteFromPath, goToPath, openChildPath, pathForTab, TABS, type DialogRoute } from '../routes';
import type { AdminUser, Boa, College, Role } from '../types';
import { canDo } from '../lib/pageAccess';

interface CreatedUser {
  id: string;
  invited?: boolean;
  emailed?: boolean;
}

const ADMINS_PATH = '/api/v2/admins';
const BOAS_PATH = '/api/v2/boas';
const LIST_PATH = '/users';

interface UserRow {
  id: string;
  kind: 'admin' | 'boa';
  name: string;
  email: string;
  employeeId: string;
  role: Role;
  collegeId: string;
  collegeName: string;
  createdAt?: string | null;
  isSuperAdmin: boolean;
  disabled?: boolean;
}

interface UserColumnFilters {
  name: string;
  role: string;
  email: string;
  employeeId: string;
  institute: string;
}

const NO_USER_FILTERS: UserColumnFilters = { name: '', role: '', email: '', employeeId: '', institute: '' };

const ROLE_LABELS: Record<Role, string> = { SUPER_ADMIN: 'Super Admin', ADMIN: 'Admin', BOA: 'BOA' };

interface FormState {
  role: 'ADMIN' | 'BOA';
  name: string;
  employee_id: string;
  email: string;
  password: string;
  college_id: string;
}

const EMPTY_FORM: FormState = {
  role: 'BOA',
  name: '',
  employee_id: '',
  email: '',
  password: '',
  college_id: '',
};

function nameInitials(name: string) {
  const parts = String(name || '?').trim().split(/\s+/);
  return `${parts[0]?.[0] || '?'}${parts.length > 1 ? parts[parts.length - 1][0] : ''}`.toUpperCase();
}

type UserSection = 'edit' | 'password' | 'permissions';

function RoleTag({ role }: { role: Role }) {
  const styles: Record<Role, string> = {
    SUPER_ADMIN: 'bg-violet-50 text-violet-700 border-violet-200',
    ADMIN: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    BOA: 'bg-slate-100 text-slate-600 border-slate-200',
  };
  const labels: Record<Role, string> = {
    SUPER_ADMIN: 'Super Admin',
    ADMIN: 'Admin',
    BOA: 'BOA',
  };
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2.5 py-1 text-[11px] font-bold ${styles[role]}`}>
      {role !== 'BOA' && <ShieldCheck size={12} aria-hidden="true" />}
      {labels[role]}
    </span>
  );
}

interface UserManagementProps {
  currentRole: Role | null;
  currentEmail: string | null;
}

export default function UserManagement({ currentRole, currentEmail }: UserManagementProps) {
  const isSuper = currentRole === 'SUPER_ADMIN';
  const cachedBoas = readStale<Boa[]>(BOAS_PATH);
  const cachedAdmins = readStale<AdminUser[]>(ADMINS_PATH);
  const cachedColleges = readStale<College[]>('/api/v2/colleges');
  const [admins, setAdmins] = useState<AdminUser[]>(Array.isArray(cachedAdmins) ? cachedAdmins : []);
  const [boas, setBoas] = useState<Boa[]>(Array.isArray(cachedBoas) ? cachedBoas : []);
  const [colleges, setColleges] = useState<College[]>(Array.isArray(cachedColleges) ? cachedColleges : []);
  const [loading, setLoading] = useState(!Array.isArray(cachedBoas));
  const [fetched, setFetched] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const toast = useToast();
  const { pathname } = useLocation();

  // showForm: the Add User dialog. editing: the user whose page is open (/users/<id>/edit, /password or /permissions).
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);

  const [confirmDelete, setConfirmDelete] = useState<UserRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [userTab, setUserTab] = useState<'admins' | 'boas'>('boas');
  const [mobileSearch, setMobileSearch] = useState('');
  const [columnFilters, setColumnFilters] = useState<UserColumnFilters>(NO_USER_FILTERS);
  const [sort, setSort] = useState<ColumnSort | null>(null);

  const fetchAll = async () => {
    if (boas.length === 0 && admins.length === 0) setLoading(true);
    try {
      const [boaData, collegeData, adminData] = await Promise.all([
        apiFetchCached<Boa[]>(BOAS_PATH),
        apiFetchCached<College[]>('/api/v2/colleges'),
        isSuper ? apiFetchCached<AdminUser[]>(ADMINS_PATH) : Promise.resolve([]),
      ]);
      setBoas(Array.isArray(boaData) ? boaData : []);
      setColleges(Array.isArray(collegeData) ? collegeData : []);
      setAdmins(Array.isArray(adminData) ? adminData : []);
      setError('');
    } catch (requestError) {
      if ((requestError as { status?: number })?.status !== 401) {
        setError(requestError instanceof Error ? requestError.message : String(requestError));
      }
    } finally {
      setLoading(false);
      setFetched(true);
    }
  };

  useEffect(() => {
    fetchAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuper]);

  const collegeNames = useMemo(
    () => new Map(colleges.map((college) => [String(college._id), college.name])),
    [colleges],
  );

  const rows: UserRow[] = useMemo(() => {
    const adminRows: UserRow[] = admins.map((admin) => ({
      id: String(admin._id),
      kind: 'admin',
      name: admin.name || admin.email,
      email: admin.email,
      employeeId: '--',
      role: admin.role,
      collegeId: '',
      collegeName: 'All institutes',
      createdAt: admin.created_at,
      isSuperAdmin: admin.role === 'SUPER_ADMIN',
      disabled: Boolean(admin.disabled_at),
    }));
    const boaRows: UserRow[] = boas.map((boa) => ({
      id: String(boa._id),
      kind: 'boa',
      name: boa.name,
      email: boa.email || '--',
      employeeId: boa.employee_id,
      role: 'BOA',
      collegeId: String(boa.college_id),
      collegeName: collegeNames.get(String(boa.college_id)) || 'Unknown institute',
      createdAt: boa.created_at,
      isSuperAdmin: false,
    }));
    return [...adminRows, ...boaRows];
  }, [admins, boas, collegeNames]);

  const prepareCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, role: isSuper ? 'ADMIN' : 'BOA' });
    setError('');
    setShowForm(true);
  };

  const prepareEdit = (row: UserRow) => {
    setEditing(row);
    setForm({
      role: row.kind === 'admin' ? 'ADMIN' : 'BOA',
      name: row.name,
      employee_id: row.employeeId === '--' ? '' : row.employeeId,
      email: row.email === '--' ? '' : row.email,
      password: '',
      college_id: row.collegeId,
    });
    setNewPassword('');
    setConfirmPassword('');
    setError('');
  };

  const resetDialogs = () => {
    setShowForm(false);
    setEditing(null);
    setNewPassword('');
    setConfirmPassword('');
  };

  // From the list, a user's page opens as a step Back returns from; moving between
  // Details, Password and Permissions on that page replaces the address instead.
  const openDialog = (route: DialogRoute) => {
    const path = dialogPath(LIST_PATH, route);
    if (dialogRouteFromPath(window.location.pathname, LIST_PATH).view === 'list') openChildPath(path);
    else goToPath(path, { replace: true, state: window.history.state });
  };

  const closeDialog = () => {
    resetDialogs();
    closeChildPath(LIST_PATH);
  };

  const openCreate = () => {
    prepareCreate();
    openDialog({ view: 'new' });
  };

  // The page itself is filled in by the address effect below.
  const openEdit = (row: UserRow) => openDialog({ view: 'edit', id: row.id });
  const openPassword = (row: UserRow) => openDialog({ view: 'password', id: row.id });
  const openPermissions = (row: UserRow) => openDialog({ view: 'permissions', id: row.id });
  const openSection = (row: UserRow, section: UserSection) => (
    section === 'edit' ? openEdit(row) : section === 'password' ? openPassword(row) : openPermissions(row)
  );

  const closeForm = () => {
    if (submitting) return;
    setError('');
    closeDialog();
  };

  const latest = useRef({ showForm, editing, rows, prepareCreate });
  useEffect(() => {
    latest.current = { showForm, editing, rows, prepareCreate };
  });

  useEffect(() => {
    const current = latest.current;
    const route = dialogRouteFromPath(pathname, LIST_PATH);
    if (route.view === 'list') {
      if (current.showForm || current.editing) resetDialogs();
      return;
    }
    if (route.view === 'new') {
      if (!current.showForm || current.editing) {
        resetDialogs();
        current.prepareCreate();
      }
      return;
    }
    const row = current.rows.find((item) => item.id === route.id);
    const manageable = row && (row.kind === 'boa' || isSuper);
    const allowed = route.view === 'permissions'
      ? Boolean(row && currentRole !== 'BOA' && (row.kind === 'boa' || (isSuper && !row.isSuperAdmin)))
      : manageable;
    if (!row || !allowed) {
      if (fetched || (row && !allowed)) {
        resetDialogs();
        goToPath(LIST_PATH, { replace: true });
      }
      return;
    }
    // Another person's page: start their forms afresh. The same person: keep what was typed.
    if (current.editing?.id !== row.id) {
      resetDialogs();
      prepareEdit(row);
    }
  }, [pathname, fetched, isSuper, currentRole]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    let delivery: CreatedUser | null = null;
    try {
      if (form.role === 'ADMIN') {
        const body: Record<string, unknown> = { name: form.name, email: form.email };
        if (form.password) body.password = form.password;
        if (editing) {
          await apiJson(`${ADMINS_PATH}/${encodeURIComponent(editing.id)}`, { method: 'PUT', body });
          setAdmins((current) => current.map((admin) => (
            String(admin._id) === editing.id
              ? { ...admin, name: form.name, email: form.email }
              : admin
          )));
        } else {
          const created = await apiJson<CreatedUser>(ADMINS_PATH, { method: 'POST', body });
          delivery = created;
          setAdmins((current) => [
            ...current,
            { _id: created.id, name: form.name, email: form.email, role: 'ADMIN' },
          ]);
        }
        invalidateCache(ADMINS_PATH);
      } else {
        const body: Record<string, unknown> = {
          name: form.name,
          employee_id: form.employee_id,
          email: form.email,
          college_id: form.college_id,
        };
        if (form.password) body.password = form.password;
        if (editing) {
          await apiJson(`${BOAS_PATH}/${encodeURIComponent(editing.id)}`, { method: 'PUT', body });
          setBoas((current) => current.map((boa) => (
            String(boa._id) === editing.id
              ? {
                  ...boa,
                  name: form.name,
                  employee_id: form.employee_id,
                  email: form.email,
                  college_id: form.college_id,
                }
              : boa
          )));
        } else {
          const created = await apiJson<CreatedUser>(BOAS_PATH, { method: 'POST', body });
          delivery = created;
          setBoas((current) => [
            ...current,
            {
              _id: created.id,
              name: form.name,
              employee_id: form.employee_id,
              email: form.email,
              college_id: form.college_id,
              created_at: new Date().toISOString(),
            },
          ]);
        }
        invalidateCache(BOAS_PATH);
      }
      // A new user closes the Add User dialog; an edit stays on the person's page.
      if (!editing) closeDialog();
      if (editing) {
        toast.success('User updated', { detail: form.email });
      } else if (delivery && delivery.emailed === false) {
        toast.warning('User created, but the email could not be sent', {
          detail: delivery.invited
            ? `Use "Set new password" to give ${form.email} access.`
            : `Tell ${form.email} their password another way.`,
        });
      } else {
        toast.success('User created', {
          detail: delivery?.invited
            ? `An invitation to set a password was emailed to ${form.email}.`
            : `Sign-in details were emailed to ${form.email}.`,
        });
      }
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : String(requestError);
      setError(message);
      toast.error(editing ? 'Could not update user' : 'Could not create user', { detail: message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    if (!editing) return;
    setSubmitting(true);
    setError('');
    try {
      const base = editing.kind === 'admin' ? ADMINS_PATH : BOAS_PATH;
      await apiJson(`${base}/${encodeURIComponent(editing.id)}/password`, {
        method: 'POST',
        body: { new_password: newPassword },
      });
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password updated', { detail: 'That user must sign in again.' });
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : String(requestError);
      setError(message);
      toast.error('Could not update password', { detail: message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (row: UserRow) => {
    setDeleting(true);
    setError('');
    try {
      const base = row.kind === 'admin' ? ADMINS_PATH : BOAS_PATH;
      await apiFetch(`${base}/${encodeURIComponent(row.id)}`, { method: 'DELETE' });
      invalidateCache(base);
      if (row.kind === 'admin') {
        setAdmins((current) => current.filter((admin) => String(admin._id) !== row.id));
      } else {
        setBoas((current) => current.filter((boa) => String(boa._id) !== row.id));
      }
      toast.success('User deleted', { detail: row.name });
      setConfirmDelete(null);
      if (editing?.id === row.id) closeDialog();
    } catch (requestError) {
      if ((requestError as { status?: number })?.status !== 401) {
        const message = requestError instanceof Error ? requestError.message : String(requestError);
        setError(message);
        toast.error('Could not delete user', { detail: message });
      }
      setConfirmDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  // BOAs: delete permission (any admin) and pages (super admin). Admins: pages, set by the super admin only.
  // A BOA given the Users page manages their institute's BOAs, but not permissions.
  function canSetPermissions(row: UserRow) {
    return currentRole !== 'BOA' && (row.kind === 'boa' || (isSuper && !row.isSuperAdmin));
  }

  const actionsFor = (row: UserRow): RowAction[] => {
    const manageable = (row.kind === 'boa' || isSuper) && canDo('users', 'edit');
    const isSelf = row.email === currentEmail;
    return [
      { key: 'edit', label: 'Edit', icon: 'edit', disabled: !manageable, onSelect: () => openEdit(row) },
      {
        key: 'password',
        label: 'Set new password',
        icon: 'password',
        disabled: !manageable,
        onSelect: () => openPassword(row),
      },
      ...(canSetPermissions(row) ? [{
        key: 'permissions',
        label: 'Permissions',
        icon: 'permissions' as const,
        onSelect: () => openPermissions(row),
      }] : []),
      {
        key: 'delete',
        label: 'Delete',
        icon: 'delete',
        destructive: true,
        disabled: !(row.kind === 'boa' || isSuper) || !canDo('users', 'delete') || row.isSuperAdmin || isSelf,
        onSelect: () => setConfirmDelete(row),
      },
    ];
  };

  const inputClass = 'field-input';

  const blank = (value: string) => (value && value !== '--' ? value : '');
  const tableRows = sortRows(
    rows.filter((row) => (
      textMatches(row.name, columnFilters.name)
      && (!columnFilters.role || row.role === columnFilters.role)
      && textMatches(row.email, columnFilters.email)
      && textMatches(blank(row.employeeId), columnFilters.employeeId)
      && (!columnFilters.institute || blank(row.collegeName) === columnFilters.institute)
    )),
    sort,
    (row, key) => {
      switch (key) {
        case 'name': return row.name;
        case 'role': return ROLE_LABELS[row.role] || row.role;
        case 'email': return row.email;
        case 'employeeId': return blank(row.employeeId);
        case 'institute': return blank(row.collegeName);
        default: return null;
      }
    },
  );
  const columnFiltersActive = Object.values(columnFilters).some((value) => value.trim() !== '');
  const setColumnFilter = (key: keyof UserColumnFilters) => (value: string) => (
    setColumnFilters((current) => ({ ...current, [key]: value }))
  );
  const roleOptions = (Object.keys(ROLE_LABELS) as Role[])
    .filter((role) => rows.some((row) => row.role === role))
    .map((role) => ({ value: role as string, label: ROLE_LABELS[role] }));
  const header = (label: string, key: keyof UserColumnFilters, kind: 'text' | 'options', options: { value: string; label: string }[] = [], allLabel = 'All') => (
    <ColumnHeader
      label={label}
      sortKey={key}
      sort={sort}
      onSort={(nextKey) => setSort((current) => nextColumnSort(current, nextKey))}
      filterActive={columnFilters[key].trim() !== ''}
      filter={(close) => (kind === 'text'
        ? <TextFilter value={columnFilters[key]} onChange={setColumnFilter(key)} close={close} placeholder={label + ' contains…'} />
        : <OptionsFilter value={columnFilters[key]} options={options} onChange={setColumnFilter(key)} close={close} allLabel={allLabel} />)}
    />
  );

  const adminRows = rows.filter((row) => row.kind === 'admin');
  const boaRows = rows.filter((row) => row.kind === 'boa');
  const mobileTerm = mobileSearch.trim().toLowerCase();
  const mobileRows = (isSuper && userTab === 'admins' ? adminRows : boaRows).filter((row) => (
    !mobileTerm || [row.name, row.email, row.collegeName, row.employeeId]
      .some((value) => String(value || '').toLowerCase().includes(mobileTerm))
  ));
  // 50 rows a page by default; back to page 1 when the filters, sort, search or tab change.
  const tablePaging = usePagination(tableRows, JSON.stringify([columnFilters, sort]));
  const mobilePaging = usePagination(mobileRows, JSON.stringify([mobileSearch, userTab]));
  const tableCardRef = useRef<HTMLDivElement | null>(null);
  const mobileListRef = useRef<HTMLUListElement | null>(null);

  const userFields = (
    <>
              <div>
                <label htmlFor="user-role" className="field-label">Role</label>
                <select
                  id="user-role"
                  value={form.role}
                  disabled={Boolean(editing)}
                  onChange={(event) => setForm({ ...form, role: event.target.value as 'ADMIN' | 'BOA' })}
                  className={inputClass}
                >
                  {isSuper && <option value="ADMIN">Admin — full access, all colleges</option>}
                  <option value="BOA">BOA — scoped to one college</option>
                </select>
              </div>

              <div>
                <label htmlFor="user-name" className="field-label">Full name</label>
                <input id="user-name" required minLength={2} maxLength={120} className={inputClass} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
              </div>

              <div>
                <label htmlFor="user-email" className="field-label">Email</label>
                <input id="user-email" required type="email" maxLength={254} className={inputClass} value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} />
              </div>

              {form.role === 'BOA' && (
                <>
                  <div>
                    <label htmlFor="user-employee" className="field-label">Employee ID</label>
                    <input id="user-employee" required maxLength={50} className={inputClass} value={form.employee_id} onChange={(event) => setForm({ ...form, employee_id: event.target.value })} />
                  </div>
                  <div>
                    <label htmlFor="user-college" className="field-label">Institute</label>
                    <SearchableSelect
                      id="user-college"
                      ariaLabel="Institute"
                      placeholder="Select an institute…"
                      value={form.college_id}
                      onChange={(next) => setForm({ ...form, college_id: next })}
                      options={colleges.map((college) => ({
                        value: String(college._id),
                        label: college.name,
                        hint: college.location,
                      }))}
                    />
                  </div>
                </>
              )}

    </>
  );

  // The person's own page: Details, Password and Permissions down the left, the chosen one on the right.
  const route = dialogRouteFromPath(pathname, LIST_PATH);
  const section: UserSection | null = route.view === 'edit' || route.view === 'password' || route.view === 'permissions' ? route.view : null;
  const pageRow = editing && section ? (rows.find((row) => row.id === editing.id) ?? editing) : null;
  // Edit, password and permissions are tabs on the user page; only Delete sits in the header.
  const pageDelete = pageRow ? actionsFor(pageRow).find((action) => action.key === 'delete') : undefined;
  const pageSections = pageRow ? ([
    ...(canSetPermissions(pageRow) ? [{ key: 'permissions', label: 'Permissions', icon: ShieldCheck }] : []),
    { key: 'edit', label: 'Edit details', icon: User },
    { key: 'password', label: 'Password', icon: KeyRound },
  ] as Array<{ key: UserSection; label: string; icon: typeof User }>) : [];
  const pageError = error && (
    <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">{error}</div>
  );
  const joined = pageRow?.createdAt ? new Date(pageRow.createdAt) : null;
  const pageFacts = pageRow ? [
    { label: 'Employee ID', value: blank(pageRow.employeeId) || '—' },
    { label: 'Institute', value: blank(pageRow.collegeName) || '—' },
    {
      label: 'Joined',
      value: joined && !Number.isNaN(joined.getTime())
        ? joined.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
        : '—',
    },
  ] : [];
  const userPage = pageRow && section && (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <div>
        <button
          type="button"
          onClick={closeDialog}
          className="inline-flex items-center gap-1 rounded text-sm font-semibold text-slate-500 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <ChevronLeft size={18} aria-hidden="true" />
          Users
        </button>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-4 px-5 py-5 lg:flex-row lg:items-center lg:gap-8">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <span aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#0f2a4a] text-lg font-bold text-white">
              {nameInitials(pageRow.name)}
            </span>
            <div className="min-w-0">
              <h1 id="user-page-title" className="truncate text-xl font-extrabold text-slate-900">{pageRow.name}</h1>
              <p className="truncate text-sm text-slate-500">{blank(pageRow.email)}</p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <RoleTag role={pageRow.role} />
                {pageRow.disabled ? (
                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-500">
                    <span className="h-1.5 w-1.5 rounded-full bg-slate-400" aria-hidden="true" />
                    Disabled
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                    Active
                  </span>
                )}
              </div>
            </div>
          </div>
          <dl className="grid grid-cols-3 gap-4 lg:flex lg:gap-8">
            {pageFacts.map((fact) => (
              <div key={fact.label} className="min-w-0 lg:max-w-[14rem]">
                <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{fact.label}</dt>
                <dd className="mt-1 truncate text-sm font-semibold text-slate-800" title={fact.value}>{fact.value}</dd>
              </div>
            ))}
          </dl>
          {pageDelete && !pageDelete.disabled && (
            <div className="shrink-0">
              <button
                type="button"
                onClick={pageDelete.onSelect}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3.5 py-2 text-sm font-semibold text-rose-600 hover:bg-rose-50 focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <Trash2 size={16} aria-hidden="true" />
                Delete
              </button>
            </div>
          )}
        </div>

        <nav aria-label="User sections" className="flex gap-1 overflow-x-auto border-t border-slate-200 px-3">
          {pageSections.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => { setError(''); openSection(pageRow, key); }}
              aria-current={section === key ? 'page' : undefined}
              className={`-mb-px flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-3 text-sm font-semibold transition-colors ${
                section === key
                  ? 'border-indigo-600 text-indigo-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Icon size={16} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
      </div>

      {section === 'edit' && (
        <form onSubmit={handleSubmit} aria-label="Edit details" className="rounded-lg border border-slate-200 bg-white px-5 py-5 shadow-sm">
          <div className="space-y-4">
            {pageError}
            <div className="grid gap-4 md:grid-cols-2">{userFields}</div>
          </div>
          <div className="mt-5 flex justify-end border-t border-slate-100 pt-4">
            <button type="submit" disabled={submitting} className="btn-primary">{submitting ? 'Saving…' : 'Save changes'}</button>
          </div>
        </form>
      )}

      {section === 'password' && (
        <form onSubmit={handleSetPassword} aria-label="Set new password" className="rounded-lg border border-slate-200 bg-white px-5 py-5 shadow-sm">
          <div className="space-y-4">
            {pageError}
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <label htmlFor="set-new-password" className="field-label">New password</label>
                <PasswordInput id="set-new-password" required minLength={12} maxLength={128} autoComplete="new-password" className={inputClass} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
                <p className="field-hint">Minimum 12 characters.</p>
              </div>
              <div>
                <label htmlFor="set-confirm-password" className="field-label">Confirm password</label>
                <PasswordInput id="set-confirm-password" required minLength={12} maxLength={128} autoComplete="new-password" className={inputClass} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
              </div>
            </div>
          </div>
          <div className="mt-5 flex justify-end border-t border-slate-100 pt-4">
            <button type="submit" disabled={submitting} className="btn-primary">{submitting ? 'Saving…' : 'Update password'}</button>
          </div>
        </form>
      )}

      {section === 'permissions' && (
        <UserPermissionsPanel
          key={pageRow.id}
          userId={String(pageRow.id)}
          email={pageRow.email}
          onClose={closeDialog}
        />
      )}
    </div>
  );

  return (
    <section className="w-full flex flex-col h-full" aria-labelledby={userPage ? 'user-page-title' : 'users-title'}>
      {userPage || (<>
      <div className="-mx-1 mb-3 flex items-center gap-1.5 md:hidden">
        <button
          type="button"
          onClick={() => goToPath(pathForTab(TABS.MORE))}
          aria-label="Back to More"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-900 hover:bg-slate-100"
        >
          <ChevronLeft size={22} aria-hidden="true" />
        </button>
        <p className="flex-1 text-xl font-extrabold text-slate-900">Users</p>
        {canDo('users', 'add') && <button
          type="button"
          onClick={openCreate}
          aria-label="Add user"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white hover:bg-indigo-700"
        >
          <Plus size={20} aria-hidden="true" />
        </button>}
      </div>
      <div className="mb-3 md:hidden">
        {isSuper && (
          <div role="tablist" aria-label="User type" className="mb-3 flex rounded-[14px] bg-indigo-50 p-1">
            {([
              { key: 'admins', label: `Admins · ${adminRows.length}` },
              { key: 'boas', label: `Campus BOAs · ${boaRows.length}` },
            ] as const).map((option) => (
              <button
                key={option.key}
                type="button"
                role="tab"
                aria-selected={userTab === option.key}
                onClick={() => setUserTab(option.key)}
                className={`h-[42px] flex-1 rounded-[10px] text-sm transition-colors ${
                  userTab === option.key
                    ? 'bg-white font-bold text-indigo-900 shadow-[0_1px_3px_rgba(15,23,42,0.08)]'
                    : 'font-semibold text-indigo-700'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
        <label className="relative block">
          <span className="sr-only">Search users</span>
          <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={mobileSearch}
            onChange={(event) => setMobileSearch(event.target.value)}
            placeholder="Search name, email or institute"
            className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-11 pr-3.5 text-[15px] outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          />
        </label>
      </div>

      <div className="mb-5 hidden flex-wrap items-center justify-between gap-3 md:flex">
        <div className="min-w-0">
          <h2 id="users-title" className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <UsersIcon size={22} className="text-indigo-600" aria-hidden="true" />
            Users
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            {isSuper
              ? 'Manage administrators and BOA accounts.'
              : 'Manage BOA accounts. Only the super admin can manage administrators.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {columnFiltersActive && (
            <button
              type="button"
              onClick={() => setColumnFilters(NO_USER_FILTERS)}
              className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-3 py-2.5 text-sm font-semibold text-rose-700 transition-colors hover:bg-rose-50"
            >
              <X size={16} aria-hidden="true" />
              Clear filters
            </button>
          )}
          {canDo('users', 'add') && <button
            type="button"
            onClick={openCreate}
            className="bg-indigo-600 text-white px-4 py-2.5 rounded-md font-bold text-sm flex items-center gap-2 hover:bg-indigo-700 transition-colors"
          >
            <Plus size={18} aria-hidden="true" />
            Add User
          </button>}
        </div>
      </div>

      {error && !showForm && !editing && (
        <div role="alert" className="mb-4 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">{error}</div>
      )}
      <div className="md:hidden">
        {loading ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-medium text-slate-500">Loading users…</p>
        ) : mobileRows.length === 0 ? (
          <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-medium text-slate-500">No users found.</p>
        ) : (
          <>
            <ul ref={mobileListRef} className="scroll-mt-4 overflow-hidden rounded-[18px] border border-slate-200 bg-white" aria-label="Users">
              {mobilePaging.pageRows.map((row, index) => {
                const parts = String(row.name || row.email || '?').trim().split(/\s+/);
                const initials = `${parts[0]?.[0] || '?'}${parts.length > 1 ? parts[parts.length - 1][0] : ''}`.toUpperCase();
                const detail = row.kind === 'boa'
                  ? [row.collegeName, row.employeeId].filter((value) => value && value !== '--').join(' · ')
                  : row.email;
                return (
                  <li key={`${row.kind}-${row.id}`} className={`flex items-center gap-3 py-3 pl-3.5 pr-2 ${index === 0 ? '' : 'border-t border-slate-100'}`}>
                    <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-bold text-slate-600">{initials}</span>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-[15px] font-bold text-slate-900">{row.name}</h3>
                      <p className="mt-0.5 truncate text-[13px] text-slate-500">{detail || row.email || '--'}</p>
                      {row.kind === 'admin' && <div className="mt-1.5"><RoleTag role={row.role} /></div>}
                    </div>
                    <RowActionsMenu label={row.name} actions={actionsFor(row)} />
                  </li>
                );
              })}
            </ul>
            <PagingBar paging={mobilePaging} scrollRef={mobileListRef} className="mt-3 rounded-xl border border-slate-200 bg-white" />
            <p className="mx-1 mt-3 text-[13px] leading-relaxed text-slate-500">
              Use the ⋯ menu to edit a person, reset their password or change what they can delete.
            </p>
          </>
        )}
      </div>

      <div className="hidden md:flex bg-white rounded-md shadow-sm border border-slate-200 overflow-hidden flex-1 flex-col scroll-mt-4" ref={tableCardRef}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-500 uppercase tracking-wider">
                <th className="p-4">{header('Name', 'name', 'text')}</th>
                <th className="p-4">{header('Role', 'role', 'options', roleOptions, 'All roles')}</th>
                <th className="p-4 hidden md:table-cell">{header('Email', 'email', 'text')}</th>
                <th className="p-4 hidden xl:table-cell">{header('Employee ID', 'employeeId', 'text')}</th>
                <th className="p-4 hidden lg:table-cell">{header('Institute', 'institute', 'options', uniqueValues(rows.map((row) => blank(row.collegeName))).map((value) => ({ value, label: value })), 'All institutes')}</th>
                <th className="p-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={6} className="p-8 text-center text-slate-400 font-medium">Loading users…</td></tr>
              ) : tableRows.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-slate-400 font-medium">{columnFiltersActive ? 'No users match these filters.' : 'No users found.'}</td></tr>
              ) : tablePaging.pageRows.map((row) => (
                <tr key={`${row.kind}-${row.id}`} className="hover:bg-slate-50 transition-colors">
                  <td className="p-4 font-bold text-slate-800">
                    {/* The name opens the same Edit form as ⋯ > Edit; plain text when this person can't be edited. */}
                    {row.kind === 'boa' || isSuper ? (
                      <button
                        type="button"
                        onClick={() => openEdit(row)}
                        title={`Edit ${row.name}`}
                        className="rounded text-left font-bold text-indigo-700 hover:text-indigo-900 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        {row.name}
                      </button>
                    ) : row.name}
                  </td>
                  <td className="p-4"><RoleTag role={row.role} /></td>
                  <td className="p-4 hidden md:table-cell text-sm text-slate-600">{row.email}</td>
                  <td className="p-4 hidden xl:table-cell text-sm text-slate-600">{row.employeeId}</td>
                  <td className="p-4 hidden lg:table-cell text-sm text-slate-600">{row.collegeName}</td>
                  <td className="p-4 text-right">
                    <RowActionsMenu label={row.name} actions={actionsFor(row)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!loading && <PagingBar paging={tablePaging} scrollRef={tableCardRef} className="mt-auto border-t border-slate-200" />}
      </div>
      </>)}

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        destructive
        busy={deleting}
        title={confirmDelete?.role === 'BOA' ? 'Delete BOA account' : 'Delete administrator'}
        message={`Delete ${confirmDelete?.name ?? 'this user'}? This cannot be undone.`}
        detail={
          confirmDelete?.kind === 'boa'
            ? 'Their sign-in access is removed immediately. Attendance history they recorded is kept.'
            : 'Their sign-in access is removed immediately.'
        }
        confirmLabel="Delete"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && handleDelete(confirmDelete)}
      />

      {showForm && !editing && (
        <div className="sheet modal-overlay z-50" role="dialog" aria-modal="true" aria-labelledby="user-form-title">
          <div className="sheet-panel modal-panel max-w-md">
            <div className="modal-header">
              <h3 id="user-form-title" className="modal-title">Add User</h3>
              <button type="button" onClick={closeForm} disabled={submitting} aria-label="Close" className="modal-close"><X size={20} aria-hidden="true" /></button>
            </div>
            <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
              <div className="modal-body">
              {error && <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">{error}</div>}

              {userFields}

              <div>
                <label htmlFor="user-password" className="field-label">Password (optional)</label>
                <PasswordInput id="user-password" minLength={12} maxLength={128} autoComplete="new-password" className={inputClass} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} />
                <p className="field-hint">Leave blank to email them a link to set their own. Minimum 12 characters.</p>
              </div>

              </div>
              <div className="modal-footer">
                <button type="button" onClick={closeForm} disabled={submitting} className="btn-secondary">Cancel</button>
                <button type="submit" disabled={submitting} className="btn-primary">{submitting ? 'Saving…' : 'Create User'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

    </section>
  );
}
