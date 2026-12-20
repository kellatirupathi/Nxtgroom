import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { BookOpen, KeyRound, Plus, RefreshCw, X } from 'lucide-react';
import ConfirmDialog from '../ConfirmDialog';
import { useToast } from '../useToast';
import { CodeBlock, DeveloperHeader, SecretDialog, StateBadge } from './DeveloperParts';
import {
  ACTION_LABELS,
  createKey,
  describeScopes,
  fetchCatalog,
  fetchKeys,
  formatWhen,
  publicApiBase,
  revokeKey,
  SCOPE_ACTIONS,
  scopeCount,
  toggleScope,
  type ApiKey,
  type DeveloperCatalog,
  type Scopes,
} from '../../lib/developer';
import type { Role } from '../../types';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const STATE_TONE = { active: 'green', expired: 'amber', revoked: 'slate' } as const;
const STATE_LABEL = { active: 'Active', expired: 'Expired', revoked: 'Revoked' } as const;

function ScopeGrid({ catalog, scopes, onChange }: { catalog: DeveloperCatalog; scopes: Scopes; onChange: (next: Scopes) => void }) {
  return (
    <div className="overflow-hidden rounded-md border border-slate-200">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-semibold">Data</th>
            {SCOPE_ACTIONS.map((action) => (
              <th key={action} scope="col" className="w-20 px-2 py-2 text-center font-semibold">{ACTION_LABELS[action]}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {catalog.scopes.map((scope) => (
            <tr key={scope.key}>
              <th scope="row" className="px-3 py-2.5 text-left font-medium text-slate-800">{scope.label}</th>
              {SCOPE_ACTIONS.map((action) => {
                const offered = scope.actions.includes(action);
                const reason = scope.unavailable[action];
                if (!offered) return <td key={action} className="px-2 py-2.5 text-center text-slate-300" aria-label="Not available">—</td>;
                const checked = Boolean(scopes[scope.key]?.includes(action));
                return (
                  <td key={action} className="px-2 py-2.5 text-center">
                    <input
                      type="checkbox"
                      aria-label={`${ACTION_LABELS[action]} ${scope.label}`}
                      title={reason || undefined}
                      checked={checked}
                      disabled={Boolean(reason) && !checked}
                      onChange={(event) => onChange(toggleScope(scopes, scope.key, action, event.target.checked))}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 disabled:opacity-40"
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CreateKeyDialog({ catalog, onClose, onCreated }: { catalog: DeveloperCatalog; onClose: () => void; onCreated: (key: ApiKey, secret: string) => void }) {
  const toast = useToast();
  const nameId = useId();
  const expiryId = useId();
  const [name, setName] = useState('');
  const [expiry, setExpiry] = useState<string>('90');
  const [scopes, setScopes] = useState<Scopes>({});
  const [errors, setErrors] = useState<{ name?: string; scopes?: string }>({});
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next: typeof errors = {};
    if (!name.trim()) next.name = 'Give it a name, such as the system that will use it';
    if (!scopeCount(scopes)) next.scopes = 'Choose at least one permission';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try {
      const created = await createKey({ name: name.trim(), scopes, expires_in_days: expiry === 'never' ? null : Number(expiry) });
      onCreated(created.key, created.secret);
    } catch (error) {
      const field = (error as { details?: { field?: string } })?.details?.field;
      if (field === 'name' || field === 'scopes') setErrors({ [field]: errorText(error) });
      else toast.error('Could not create the key', { detail: errorText(error) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="sheet modal-overlay z-[100]" role="dialog" aria-modal="true" aria-labelledby="create-key-title">
      <form onSubmit={submit} noValidate className="sheet-panel modal-panel max-w-xl">
        <div className="modal-header">
          <h2 id="create-key-title" className="modal-title">
            <KeyRound size={18} className="text-indigo-600" aria-hidden="true" />
            Create API key
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className="modal-close"><X size={20} aria-hidden="true" /></button>
        </div>
        <div className="modal-body space-y-4">
          <div>
            <label htmlFor={nameId} className="field-label">Name</label>
            <input
              id={nameId}
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. HR system sync"
              aria-invalid={Boolean(errors.name) || undefined}
              className={`field-input ${errors.name ? 'border-rose-400' : ''}`}
            />
            {errors.name && <p className="field-error">{errors.name}</p>}
          </div>
          <div>
            <label htmlFor={expiryId} className="field-label">Expires</label>
            <select id={expiryId} value={expiry} onChange={(event) => setExpiry(event.target.value)} className="field-input">
              {catalog.key_expiry_days.map((days) => (
                <option key={days} value={String(days)}>In {days} days</option>
              ))}
              <option value="never">Never</option>
            </select>
          </div>
          <fieldset>
            <legend className="field-label">Permissions</legend>
            <p className="field-hint mb-2 mt-0">
              Give only what the other system needs.
              {catalog.role === 'BOA' ? ' The key only ever reaches your own institute.' : ''}
              {' '}Write and delete include read.
            </p>
            <ScopeGrid catalog={catalog} scopes={scopes} onChange={(next) => { setScopes(next); setErrors((current) => ({ ...current, scopes: undefined })); }} />
            {errors.scopes && <p className="field-error">{errors.scopes}</p>}
          </fieldset>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <RefreshCw size={16} className="animate-spin" aria-hidden="true" />}
            Create key
          </button>
        </div>
      </form>
    </div>
  );
}

const ENDPOINTS: { method: string; path: string; scope: string; note?: string }[] = [
  { method: 'GET', path: '/me', scope: '', note: 'The key, its permissions and its owner' },
  { method: 'GET', path: '/institutes', scope: 'institutes:read' },
  { method: 'GET', path: '/institutes/{id}', scope: 'institutes:read' },
  { method: 'POST', path: '/institutes', scope: 'institutes:write', note: 'name, location, contacts[]' },
  { method: 'PATCH', path: '/institutes/{id}', scope: 'institutes:write' },
  { method: 'DELETE', path: '/institutes/{id}', scope: 'institutes:delete' },
  { method: 'GET', path: '/instructors', scope: 'instructors:read', note: '?institute_id, email, employee_id, updated_since' },
  { method: 'GET', path: '/instructors/{id}', scope: 'instructors:read' },
  { method: 'POST', path: '/instructors', scope: 'instructors:write', note: 'name, email, gender, role, institute_id, employee_id, phone, category' },
  { method: 'PATCH', path: '/instructors/{id}', scope: 'instructors:write', note: 'Only the fields sent change' },
  { method: 'DELETE', path: '/instructors/{id}', scope: 'instructors:delete' },
  { method: 'GET', path: '/attendance', scope: 'attendance:read', note: '?from, to (YYYY-MM-DD), institute_id, instructor_id, updated_since, photos=false' },
  { method: 'GET', path: '/attendance/{id}', scope: 'attendance:read', note: 'Photo links work for one hour' },
  { method: 'DELETE', path: '/attendance/{id}', scope: 'attendance:delete', note: 'Removes the record and its photos' },
  { method: 'GET', path: '/form-responses', scope: 'form_responses:read', note: '?from, to, institute_id' },
  { method: 'GET', path: '/form-responses/{id}', scope: 'form_responses:read' },
  { method: 'GET', path: '/support-tickets', scope: 'support_tickets:read', note: '?status, institute_id, updated_since' },
  { method: 'GET', path: '/support-tickets/{id}', scope: 'support_tickets:read', note: 'With its messages' },
  { method: 'POST', path: '/support-tickets', scope: 'support_tickets:write', note: 'BOA keys: name, mobile, email, subject, text' },
  { method: 'POST', path: '/support-tickets/{id}/messages', scope: 'support_tickets:write', note: 'text; admin keys may send kind: "note"' },
  { method: 'PATCH', path: '/support-tickets/{id}', scope: 'support_tickets:write', note: 'Admin keys: status' },
];

const METHOD_STYLE: Record<string, string> = {
  GET: 'bg-emerald-50 text-emerald-700',
  POST: 'bg-indigo-50 text-indigo-700',
  PATCH: 'bg-amber-50 text-amber-800',
  DELETE: 'bg-rose-50 text-rose-700',
};

function ApiReference({ catalog }: { catalog: DeveloperCatalog }) {
  const base = publicApiBase();
  const offered = new Set(catalog.scopes.map((scope) => scope.key));
  const endpoints = ENDPOINTS.filter((endpoint) => !endpoint.scope || offered.has(endpoint.scope.split(':')[0]));
  return (
    <section aria-labelledby="api-reference" className="space-y-5 rounded-xl border border-slate-200 bg-white p-5">
      <div>
        <h2 id="api-reference" className="flex items-center gap-2 text-base font-bold text-slate-900">
          <BookOpen size={18} className="text-indigo-600" aria-hidden="true" />
          API reference
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Every request needs a key in the <code className="rounded bg-slate-100 px-1">Authorization</code> header and gets JSON back.
          A key can do only what its permissions allow, and only while your account may do the same in the app.
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold text-slate-800">Base address</p>
        <CodeBlock code={base} />
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold text-slate-800">Example</p>
        <CodeBlock
          label="curl"
          code={`curl "${base}/attendance?from=2026-12-01&to=2026-12-31&limit=100" \\\n  -H "Authorization: Bearer ftk_your_key"`}
        />
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold text-slate-800">Endpoints</p>
        <div className="overflow-x-auto rounded-md border border-slate-200">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">Request</th>
                <th scope="col" className="px-3 py-2 font-semibold">Permission</th>
                <th scope="col" className="px-3 py-2 font-semibold">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {endpoints.map((endpoint) => (
                <tr key={`${endpoint.method} ${endpoint.path}`}>
                  <td className="whitespace-nowrap px-3 py-2">
                    <span className={`mr-2 inline-block w-14 rounded px-1.5 py-0.5 text-center font-mono text-[11px] font-bold ${METHOD_STYLE[endpoint.method]}`}>{endpoint.method}</span>
                    <code className="font-mono text-[13px] text-slate-800">{endpoint.path}</code>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-slate-600">{endpoint.scope || '—'}</td>
                  <td className="px-3 py-2 text-slate-500">{endpoint.note || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="font-semibold text-slate-800">Lists</dt>
          <dd className="mt-1 text-slate-500">
            Answer <code className="rounded bg-slate-100 px-1">{'{ data: [...], pagination: { limit, offset, has_more, next_offset } }'}</code>.
            Ask for up to 200 at a time with <code className="rounded bg-slate-100 px-1">limit</code> and move on with <code className="rounded bg-slate-100 px-1">offset</code>.
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-800">Errors</dt>
          <dd className="mt-1 text-slate-500">
            Answer <code className="rounded bg-slate-100 px-1">{'{ error: { code, message } }'}</code>: 401 for a wrong, expired or revoked key,
            403 for a missing permission, 404, 409 for a conflict, 422 for invalid fields (listed in <code className="rounded bg-slate-100 px-1">fields</code>).
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-800">Limits</dt>
          <dd className="mt-1 text-slate-500">120 requests a minute per key (429 beyond that). Dates and times are ISO 8601, in UTC.</dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-800">Changes</dt>
          <dd className="mt-1 text-slate-500">Everything a key changes is recorded in Settings › Audit log under the key's owner.</dd>
        </div>
      </dl>
    </section>
  );
}

// API keys (Developers): create keys for other systems, see how they are used, revoke them.
export default function ApiKeysPage({ role }: { role: Role | null }) {
  const toast = useToast();
  const isRoot = role === 'SUPER_ADMIN';
  const [catalog, setCatalog] = useState<DeveloperCatalog | null>(null);
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [everyone, setEveryone] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ key: ApiKey; secret: string } | null>(null);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'keys' | 'reference'>('keys');

  const load = useCallback(async () => {
    setError('');
    try {
      const [catalogData, keyData] = await Promise.all([fetchCatalog(), fetchKeys(everyone)]);
      setCatalog(catalogData);
      setKeys(keyData.keys);
    } catch (reason) {
      setError(errorText(reason));
    }
  }, [everyone]);

  useEffect(() => { void load(); }, [load]);

  const revoke = async () => {
    if (!revoking) return;
    setBusy(true);
    try {
      const { key } = await revokeKey(revoking.id);
      setKeys((current) => (current || []).map((item) => (item.id === key.id ? key : item)));
      toast.success('Key revoked', { detail: `${revoking.name} stops working at once.` });
      setRevoking(null);
    } catch (reason) {
      toast.error('Could not revoke the key', { detail: errorText(reason) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex w-full flex-col gap-5" aria-labelledby="api-keys-title">
      <DeveloperHeader
        icon={<KeyRound size={22} className="text-indigo-600" aria-hidden="true" />}
        title="API keys"
        description="Let another system, such as an HR or ERP system, read and change FacultyTrack data through the API. Each key has its own permissions and can be revoked at any time."
        actions={(
          <>
            <button type="button" className="btn-secondary" onClick={() => setView(view === 'keys' ? 'reference' : 'keys')}>
              <BookOpen size={16} aria-hidden="true" />
              {view === 'keys' ? 'API reference' : 'Back to keys'}
            </button>
            <button type="button" className="btn-primary" disabled={!catalog} onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden="true" />
              Create API key
            </button>
          </>
        )}
      />
      <span id="api-keys-title" className="sr-only">API keys</span>

      {error && (
        <p role="alert" className="flex items-center justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
          {error}
          <button type="button" className="btn-secondary" onClick={() => void load()}>Try again</button>
        </p>
      )}

      {view === 'reference' && catalog ? <ApiReference catalog={catalog} /> : (
        <div className="rounded-xl border border-slate-200 bg-white">
          {isRoot && (
            <div className="flex items-center justify-end border-b border-slate-100 px-4 py-2.5">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <input type="checkbox" checked={everyone} onChange={(event) => setEveryone(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-indigo-600" />
                Show everyone's keys
              </label>
            </div>
          )}
          {!keys ? (
            <div className="h-40 animate-pulse" aria-label="Loading keys" />
          ) : keys.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <KeyRound size={36} className="mx-auto text-slate-300" aria-hidden="true" />
              <p className="mt-3 font-semibold text-slate-800">No API keys yet</p>
              <p className="mt-1 text-sm text-slate-500">Create one for each system that needs FacultyTrack data.</p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {keys.map((key) => (
                <li key={key.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-5">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{key.name}</span>
                      <StateBadge tone={STATE_TONE[key.state]}>{STATE_LABEL[key.state]}</StateBadge>
                      <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-600">{key.prefix}</code>
                    </div>
                    <p className="text-sm text-slate-600">{catalog ? describeScopes(key.scopes, catalog.scopes) : ''}</p>
                    <p className="text-xs text-slate-500">
                      {everyone && <>{key.owner_email} · </>}
                      Created {formatWhen(key.created_at)} · Last used {key.last_used_at ? formatWhen(key.last_used_at) : 'never'}
                      {' · '}
                      {key.revoked_at ? `Revoked ${formatWhen(key.revoked_at)}` : key.expires_at ? `Expires ${formatWhen(key.expires_at)}` : 'Never expires'}
                    </p>
                  </div>
                  {key.state === 'active' && (
                    <button type="button" className="btn-secondary shrink-0 text-rose-700" onClick={() => setRevoking(key)}>Revoke</button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {creating && catalog && (
        <CreateKeyDialog
          catalog={catalog}
          onClose={() => setCreating(false)}
          onCreated={(key, secret) => {
            setCreating(false);
            setKeys((current) => [key, ...(current || [])]);
            setCreated({ key, secret });
          }}
        />
      )}

      {created && (
        <SecretDialog title={`Your new key: ${created.key.name}`} secret={created.secret} onClose={() => setCreated(null)}>
          <CodeBlock label="Try it" code={`curl "${publicApiBase()}/me" \\\n  -H "Authorization: Bearer ${created.secret}"`} />
        </SecretDialog>
      )}

      <ConfirmDialog
        open={Boolean(revoking)}
        title="Revoke this key?"
        message={revoking ? `${revoking.name} (${revoking.prefix}) stops working at once. Systems using it will get errors.` : ''}
        detail="This cannot be undone. Create a new key if it is needed again."
        confirmLabel="Revoke key"
        destructive
        busy={busy}
        onConfirm={() => void revoke()}
        onCancel={() => setRevoking(null)}
      />
    </section>
  );
}
