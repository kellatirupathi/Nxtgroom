import { useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck, X } from 'lucide-react';
import { apiFetch, apiJson } from '../api';
import { Toggle } from './SettingsPage';
import { useToast } from './useToast';
import type { UserPermissions } from '../types';

interface UserPermissionsModalProps {
  userId: string;
  email: string;
  onClose: () => void;
}

const SOURCE_NOTE: Record<UserPermissions['source'], string> = {
  ROLE: 'Administrators can always delete records. This cannot be turned off.',
  USER: 'Set for this account, so the workspace default does not apply to them.',
  WORKSPACE: 'Following the workspace default. Changing it here applies to this account only.',
};

export default function UserPermissionsModal({ userId, email, onClose }: UserPermissionsModalProps) {
  const [permissions, setPermissions] = useState<UserPermissions | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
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

  const savePage = async (key: string, label: string, allowed: boolean) => {
    setSaving(true);
    try {
      const saved = await apiJson<UserPermissions>(path, {
        method: 'PUT',
        body: { pages: { [key]: allowed } },
      });
      setPermissions((current) => ({ ...(current || {}), ...saved }));
      toast.success('Permissions updated', {
        detail: `${email} ${allowed ? 'can now open' : 'can no longer open'} ${label}.`,
      });
    } catch (error) {
      toast.error('Could not update permissions', {
        detail: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const save = async (value: boolean | null) => {
    setSaving(true);
    try {
      const saved = await apiJson<UserPermissions>(path, {
        method: 'PUT',
        body: { can_delete_records: value },
      });
      setPermissions((current) => ({ ...(current || {}), ...saved }));
      toast.success('Permissions updated', {
        detail: value === null
          ? `${email} now follows the workspace default.`
          : `${email} ${value ? 'can' : 'cannot'} delete attendance records.`,
      });
    } catch (error) {
      toast.error('Could not update permissions', {
        detail: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setSaving(false);
    }
  };

  const locked = permissions?.source === 'ROLE';
  const pages = (permissions?.pages || []).filter((page) => !page.opt_in);
  const developerPages = (permissions?.pages || []).filter((page) => page.opt_in);
  const pagesOn = pages.filter((page) => page.allowed).length;

  return (
    <div
      className="sheet modal-overlay z-[100]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="permissions-title"
    >
      <div className="sheet-panel modal-panel max-w-md">
        <div className="modal-header">
          <h2 id="permissions-title" className="modal-title">
            <ShieldCheck size={18} className="text-indigo-600" aria-hidden="true" />
            Permissions
          </h2>
          <button
            type="button"
            aria-label="Close permissions dialog"
            onClick={onClose}
            className="modal-close"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="modal-body">
          <p className="break-all text-sm font-semibold text-slate-700">{email}</p>

          {loading ? (
            <p className="flex items-center gap-2 py-6 text-sm text-slate-500" role="status">
              <RefreshCw size={15} className="animate-spin" aria-hidden="true" />
              Loading permissions…
            </p>
          ) : permissions ? (
            <>
              {pages.length > 0 && (
                <section aria-labelledby="pages-title" className="mb-5">
                  <h3 id="pages-title" className="text-sm font-bold text-slate-800">Pages</h3>
                  <p className="mt-0.5 text-sm text-slate-500">
                    {permissions.pages_editable
                      ? 'Turn off a page to hide it from this account. Its menu item disappears and the page cannot be opened.'
                      : 'Only the super admin can change which pages this account can open.'}
                  </p>
                  <ul className="mt-2 divide-y divide-slate-100 rounded-md border border-slate-200">
                    {pages.map((page) => {
                      const lastOn = page.allowed && pagesOn <= 1;
                      return (
                        <li key={page.key} className="flex items-center justify-between gap-4 px-4 py-2.5">
                          <label htmlFor={`page-${page.key}`} className="text-sm font-semibold text-slate-800">
                            {page.label}
                            {lastOn && permissions.pages_editable && (
                              <span className="block text-xs font-normal text-slate-500">At least one page stays on</span>
                            )}
                          </label>
                          <Toggle
                            id={`page-${page.key}`}
                            checked={page.allowed}
                            disabled={saving || !permissions.pages_editable || lastOn}
                            onChange={(value) => void savePage(page.key, page.label, value)}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {developerPages.length > 0 && (
                <section aria-labelledby="developer-pages-title" className="mb-5">
                  <h3 id="developer-pages-title" className="text-sm font-bold text-slate-800">Developer access</h3>
                  <p className="mt-0.5 text-sm text-slate-500">
                    Off until you turn it on. With API keys this account can let other systems read and change data through the API;
                    with Webhooks it can send events to other systems.
                    {permissions.role === 'BOA' ? ' A BOA only ever reaches their own institute.' : ''}
                    {' '}Turning it off stops their keys or webhooks at once.
                  </p>
                  <ul className="mt-2 divide-y divide-slate-100 rounded-md border border-slate-200">
                    {developerPages.map((page) => (
                      <li key={page.key} className="flex items-center justify-between gap-4 px-4 py-2.5">
                        <label htmlFor={`page-${page.key}`} className="text-sm font-semibold text-slate-800">{page.label}</label>
                        <Toggle
                          id={`page-${page.key}`}
                          checked={page.allowed}
                          disabled={saving || !permissions.pages_editable}
                          onChange={(value) => void savePage(page.key, page.label, value)}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {permissions.role === 'BOA' && (
              <>
              <h3 className="mb-2 text-sm font-bold text-slate-800">Records</h3>
              <div className="flex items-start justify-between gap-4 rounded-md border border-slate-200 px-4 py-3">
                <div className="min-w-0">
                  <label htmlFor="can-delete-records" className="block text-sm font-semibold text-slate-800">
                    Delete attendance records
                  </label>
                  <p className="mt-0.5 text-sm text-slate-500">
                    Removes the check-in, its appearance report and both photographs. This cannot be undone.
                  </p>
                </div>
                <Toggle
                  id="can-delete-records"
                  checked={permissions.can_delete_records}
                  disabled={saving || locked}
                  onChange={(value) => void save(value)}
                />
              </div>

              <p className="mt-3 text-xs text-slate-500">{SOURCE_NOTE[permissions.source]}</p>

              {permissions.source === 'USER' && (
                <button
                  type="button"
                  onClick={() => void save(null)}
                  disabled={saving}
                  className="mt-3 text-xs font-semibold text-indigo-600 hover:text-indigo-700 hover:underline disabled:opacity-50"
                >
                  Follow the workspace default instead
                  {` (currently ${permissions.workspace_default ? 'allowed' : 'not allowed'})`}
                </button>
              )}
              </>
              )}
            </>
          ) : null}
        </div>

        <div className="modal-footer">
          <button type="button" onClick={onClose} className="btn-secondary">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
