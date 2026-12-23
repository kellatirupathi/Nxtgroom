import { Fragment, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw, Search } from 'lucide-react';
import { apiFetch, apiJson } from '../api';
import { pathForTab } from '../routes';
import { useToast } from './useToast';
import type { PageAccess, Role, UserPermissions } from '../types';

interface UserPermissionsPanelProps {
  userId: string;
  email: string;
  onClose: () => void;
}

// The columns of the table: opening the page, then what can be done on it.
const COLUMNS = [
  { key: 'view', label: 'View' },
  { key: 'add', label: 'Add' },
  { key: 'edit', label: 'Edit' },
  { key: 'delete', label: 'Delete' },
  { key: 'export', label: 'Export' },
  { key: 'more', label: 'More' },
] as const;
type Column = typeof COLUMNS[number]['key'];

const ROLE_LABELS: Record<Role, string> = { SUPER_ADMIN: 'Super Admin', ADMIN: 'Admin', BOA: 'BOA' };

// The screen each page opens, shown under its name and matched by the search.
const PAGE_TAB: Record<string, string> = {
  dashboard: 'dashboard',
  analytics: 'analytics',
  escalations: 'escalations',
  attendance: 'overview',
  'daily-records': 'daily-records',
  institutes: 'institutes',
  instructors: 'instructor-management',
  users: 'boa-management',
  'form-responses': 'form-responses',
  support: 'support',
  'help-desk': 'help-desk',
  settings: 'settings',
  'api-keys': 'api-keys',
  webhooks: 'webhooks',
};

type Filter = 'all' | 'on' | 'off';

// Ticks not saved yet: pages by key, actions as "<page>:<action>".
interface Draft {
  pages: Record<string, boolean>;
  actions: Record<string, boolean>;
}
const NO_CHANGES: Draft = { pages: {}, actions: {} };

function Checkbox({ checked, indeterminate = false, disabled, label, title, onChange }: {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  label: string;
  title?: string;
  onChange: (value: boolean) => void;
}) {
  return (
    <input
      type="checkbox"
      ref={(element) => { if (element) element.indeterminate = indeterminate; }}
      checked={checked}
      disabled={disabled}
      aria-label={label}
      title={title}
      onChange={(event) => onChange(event.target.checked)}
      className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-indigo-600 disabled:cursor-not-allowed disabled:opacity-40"
    />
  );
}

function Badge({ tone, children }: { tone: 'green' | 'amber' | 'slate'; children: string }) {
  const styles = {
    green: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    amber: 'border-amber-200 bg-amber-50 text-amber-700',
    slate: 'border-slate-200 bg-slate-100 text-slate-500',
  };
  return <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${styles[tone]}`}>{children}</span>;
}

export default function UserPermissionsPanel({ userId, email, onClose }: UserPermissionsPanelProps) {
  const [permissions, setPermissions] = useState<UserPermissions | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Draft>(NO_CHANGES);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  // Sections start collapsed; the ones opened are kept here.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const toast = useToast();
  const path = `/api/v2/users/${encodeURIComponent(userId)}/permissions`;

  useEffect(() => {
    let disposed = false;
    apiFetch<UserPermissions>(path)
      .then((data) => {
        if (!disposed) setPermissions(data);
      })
      .catch((error) => {
        if (disposed) return;
        toast.error('Could not load permissions', {
          detail: error instanceof Error ? error.message : String(error),
        });
        onClose();
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => { disposed = true; };
  }, [path, toast, onClose]);

  const pages = useMemo(() => permissions?.pages || [], [permissions]);
  const editable = Boolean(permissions?.pages_editable);
  // An admin cannot change a BOA's pages, but can still let them delete records.
  const deleteRecordsEditable = permissions?.role === 'BOA' && permissions.source !== 'ROLE';

  const savedAction = (page: PageAccess, key: Column) => page.actions?.find((action) => action.key === key);
  const hasColumn = (page: PageAccess, key: Column) => key === 'view' || Boolean(savedAction(page, key));
  const pageOn = (page: PageAccess) => draft.pages[page.key] ?? page.allowed;
  // A page that is off shows every box unticked; ticking View shows its actions again.
  const cellOn = (page: PageAccess, key: Column) => (
    key === 'view'
      ? pageOn(page)
      : pageOn(page) && (draft.actions[`${page.key}:${key}`] ?? Boolean(savedAction(page, key)?.allowed))
  );
  const cellEditable = (page: PageAccess, key: Column) => {
    if (saving) return false;
    if (editable) return true;
    return deleteRecordsEditable && page.key === 'daily-records' && key === 'delete';
  };

  // Changes the given cells; a cell set back to what is saved is no longer a change.
  // Ticking an action on a page that is off turns the page on with only that action.
  const setCells = (cells: Array<[PageAccess, Column, boolean]>) => setDraft((current) => {
    const next: Draft = { pages: { ...current.pages }, actions: { ...current.actions } };
    const setPage = (page: PageAccess, value: boolean) => {
      if (value === page.allowed) delete next.pages[page.key];
      else next.pages[page.key] = value;
    };
    const setAction = (page: PageAccess, key: Column, value: boolean) => {
      const name = `${page.key}:${key}`;
      if (value === Boolean(savedAction(page, key)?.allowed)) delete next.actions[name];
      else next.actions[name] = value;
    };
    for (const [page, key, value] of cells) {
      if (key === 'view') {
        setPage(page, value);
        continue;
      }
      if (value && !(next.pages[page.key] ?? page.allowed)) {
        setPage(page, true);
        for (const action of page.actions || []) setAction(page, action.key, false);
      }
      setAction(page, key, value);
    }
    return next;
  });

  const changes = Object.keys(draft.pages).length + Object.keys(draft.actions).length;

  const save = async () => {
    if (!permissions || changes === 0) return;
    setSaving(true);
    try {
      const body = editable
        ? {
          ...(Object.keys(draft.pages).length ? { pages: draft.pages } : {}),
          ...(Object.keys(draft.actions).length ? { actions: draft.actions } : {}),
        }
        : { can_delete_records: draft.actions['daily-records:delete'] };
      const saved = await apiJson<UserPermissions>(path, { method: 'PUT', body });
      setPermissions(saved);
      setDraft(NO_CHANGES);
      toast.success('Permissions saved', { detail: `${email}: ${changes} ${changes === 1 ? 'change' : 'changes'} saved.` });
    } catch (error) {
      toast.error('Could not save permissions', {
        detail: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading || !permissions) {
    return (
      <p className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-5 py-6 text-sm text-slate-500" role="status">
        <RefreshCw size={15} className="animate-spin" aria-hidden="true" />
        Loading permissions…
      </p>
    );
  }

  const pathOf = (page: PageAccess) => pathForTab(PAGE_TAB[page.key] || page.key);
  const actionCells = (page: PageAccess) => (page.actions || []).map((action) => cellOn(page, action.key));
  const openPages = pages.filter(pageOn);
  const extraPages = pages.filter((page) => page.opt_in && pageOn(page)).length;
  const actionsTotal = openPages.reduce((sum, page) => sum + (page.actions?.length || 0), 0);
  const actionsGiven = openPages.reduce((sum, page) => sum + actionCells(page).filter(Boolean).length, 0);

  const term = query.trim().toLowerCase();
  const shown = pages.filter((page) => (
    (filter === 'all' || (filter === 'on') === pageOn(page))
    && (!term || [page.label, page.section || '', pathOf(page)].some((value) => value.toLowerCase().includes(term)))
  ));
  const sections = [...new Set(shown.map((page) => page.section || 'Pages'))].map((name) => ({
    name,
    rows: shown.filter((page) => (page.section || 'Pages') === name),
  }));
  // While searching, the sections with matches are shown open.
  const isOpen = (name: string) => Boolean(term) || Boolean(opened[name]);
  const allExpanded = sections.length > 0 && sections.every((section) => isOpen(section.name));
  const setAllExpanded = (expand: boolean) => setOpened(
    expand ? Object.fromEntries(sections.map((section) => [section.name, true])) : {},
  );

  const pageSummary = (page: PageAccess) => {
    if (!pageOn(page)) return <Badge tone="slate">No access</Badge>;
    const cells = actionCells(page);
    const on = cells.filter(Boolean).length;
    if (on === cells.length) return <Badge tone="green">Full access</Badge>;
    return <Badge tone="amber">{on === 0 ? 'View only' : `${on} of ${cells.length} actions`}</Badge>;
  };
  const sectionSummary = (rows: PageAccess[]) => {
    const on = rows.filter(pageOn).length;
    if (on === 0) return <Badge tone="slate">No access</Badge>;
    const full = rows.every((page) => pageOn(page) && actionCells(page).every(Boolean));
    if (full) return <Badge tone="green">All pages</Badge>;
    return <Badge tone="amber">{`${on} of ${rows.length} pages`}</Badge>;
  };

  const stats = [
    { label: 'Role', value: ROLE_LABELS[permissions.role as Role] || permissions.role || '—' },
    { label: 'Pages they can open', value: `${openPages.length} of ${pages.length}` },
    { label: 'Extra pages given', value: String(extraPages) },
    { label: 'Actions given', value: `${actionsGiven} of ${actionsTotal}` },
  ];
  const filters: Array<{ key: Filter; label: string; count: number }> = [
    { key: 'all', label: 'All', count: pages.length },
    { key: 'on', label: 'Has access', count: openPages.length },
    { key: 'off', label: 'No access', count: pages.length - openPages.length },
  ];

  return (
    <section aria-label="Permissions" className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map((stat) => (
          <div key={stat.label} className="rounded-lg border border-slate-200 bg-white px-4 py-3 shadow-sm">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{stat.label}</p>
            <p className="mt-1 text-xl font-extrabold text-slate-900">{stat.value}</p>
          </div>
        ))}
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3 md:flex-row md:items-center">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Show pages">
            {filters.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setFilter(item.key)}
                aria-pressed={filter === item.key}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  filter === item.key
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                {item.label} <span className={filter === item.key ? 'text-indigo-100' : 'text-slate-400'}>{item.count}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-1 items-center gap-2 md:justify-end">
            <label className="relative w-full md:max-w-xs">
              <span className="sr-only">Search pages or paths</span>
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search pages or paths…"
                className="field-input pl-9"
              />
            </label>
            <button
              type="button"
              onClick={() => setAllExpanded(!allExpanded)}
              className="shrink-0 whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              {allExpanded ? 'Collapse all' : 'Expand all'}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-3 text-left">Section / Page</th>
                {COLUMNS.map((column) => <th key={column.key} scope="col" className="w-20 px-2 py-3 text-center">{column.label}</th>)}
                <th scope="col" className="w-40 px-4 py-3 text-left">Summary</th>
              </tr>
            </thead>
            <tbody>
              {sections.length === 0 && (
                <tr><td colSpan={COLUMNS.length + 2} className="px-4 py-10 text-center text-sm text-slate-500">No pages match.</td></tr>
              )}
              {sections.map((section) => {
                const expanded = isOpen(section.name);
                return (
                  <Fragment key={section.name}>
                    <tr className="border-t border-slate-200 bg-slate-50/70">
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => setOpened((current) => ({ ...current, [section.name]: !expanded }))}
                          aria-expanded={expanded}
                          className="flex items-center gap-2 font-bold text-slate-800"
                        >
                          {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                          {section.name}
                          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{section.rows.length}</span>
                        </button>
                      </td>
                      {COLUMNS.map((column) => {
                        const rows = section.rows.filter((page) => hasColumn(page, column.key));
                        // No page here has this action yet: shown, off and locked.
                        if (rows.length === 0) {
                          return (
                            <td key={column.key} className="px-2 py-2.5 text-center">
                              <Checkbox
                                checked={false}
                                disabled
                                label={`${column.label}: every page in ${section.name}`}
                                title={`${column.label} is not available in ${section.name} yet`}
                                onChange={() => {}}
                              />
                            </td>
                          );
                        }
                        const on = rows.filter((page) => cellOn(page, column.key)).length;
                        const changeable = rows.filter((page) => cellEditable(page, column.key));
                        return (
                          <td key={column.key} className="px-2 py-2.5 text-center">
                            <Checkbox
                              checked={on === rows.length}
                              indeterminate={on > 0 && on < rows.length}
                              disabled={changeable.length === 0}
                              label={`${column.label}: every page in ${section.name}`}
                              onChange={(value) => setCells(changeable.map((page) => [page, column.key, value]))}
                            />
                          </td>
                        );
                      })}
                      <td className="px-4 py-2.5">{sectionSummary(section.rows)}</td>
                    </tr>
                    {expanded && section.rows.map((page) => (
                      <tr key={page.key} className="border-t border-slate-100 hover:bg-slate-50/60">
                        <td className="py-2.5 pl-11 pr-4">
                          <span className="font-semibold text-slate-800">{page.label}</span>
                          <span className="block font-mono text-xs text-slate-400">{pathOf(page)}</span>
                        </td>
                        {COLUMNS.map((column) => (
                          <td key={column.key} className="px-2 py-2.5 text-center">
                            {hasColumn(page, column.key) ? (
                              <Checkbox
                                checked={cellOn(page, column.key)}
                                disabled={!cellEditable(page, column.key)}
                                label={`${column.label}: ${page.label}`}
                                title={column.key === 'view' ? `Open ${page.label}` : savedAction(page, column.key)?.description}
                                onChange={(value) => setCells([[page, column.key, value]])}
                              />
                            ) : (
                              <Checkbox
                                checked={false}
                                disabled
                                label={`${column.label}: ${page.label}`}
                                title={`${column.label} is not available on ${page.label} yet`}
                                onChange={() => {}}
                              />
                            )}
                          </td>
                        ))}
                        <td className="px-4 py-2.5">{pageSummary(page)}</td>
                      </tr>
                    ))}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-500" aria-live="polite">
            {!editable && !deleteRecordsEditable
              ? 'Only the super admin can change these.'
              : changes > 0 ? `${changes} unsaved ${changes === 1 ? 'change' : 'changes'}` : 'No changes'}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDraft(NO_CHANGES)} disabled={changes === 0 || saving} className="btn-secondary">
              Cancel
            </button>
            <button type="button" onClick={() => void save()} disabled={changes === 0 || saving} className="btn-primary">
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
