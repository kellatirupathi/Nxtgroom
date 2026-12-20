import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { BookOpen, ChevronDown, Pencil, Plus, RefreshCw, RotateCcw, Send, Trash2, Webhook as WebhookIcon, X } from 'lucide-react';
import ConfirmDialog from '../ConfirmDialog';
import { Toggle } from '../SettingsPage';
import { useToast } from '../useToast';
import { CodeBlock, DeveloperHeader, SecretDialog, StateBadge } from './DeveloperParts';
import {
  checkWebhookUrl,
  createWebhook,
  deleteWebhook,
  fetchCatalog,
  fetchDeliveries,
  fetchWebhooks,
  formatWhen,
  redeliverDelivery,
  rotateWebhookSecret,
  sendTestEvent,
  updateWebhook,
  type DeveloperCatalog,
  type Webhook,
  type WebhookDelivery,
} from '../../lib/developer';
import type { Role } from '../../types';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const RESOURCE_LABELS: Record<string, string> = {
  institutes: 'Institutes',
  instructors: 'Instructors',
  attendance: 'Attendance',
  form_responses: 'Form responses',
  support_tickets: 'Support tickets',
};

const DELIVERY_TONE = { delivered: 'green', queued: 'amber', processing: 'amber', failed: 'red', skipped: 'slate' } as const;
const DELIVERY_LABEL = { delivered: 'Delivered', queued: 'Waiting to retry', processing: 'Sending', failed: 'Failed', skipped: 'Not sent' } as const;

function WebhookDialog({ catalog, webhook, onClose, onSaved }: {
  catalog: DeveloperCatalog;
  webhook: Webhook | null;
  onClose: () => void;
  onSaved: (webhook: Webhook, secret?: string) => void;
}) {
  const toast = useToast();
  const nameId = useId();
  const urlId = useId();
  const [name, setName] = useState(webhook?.name || '');
  const [url, setUrl] = useState(webhook?.url || '');
  const [events, setEvents] = useState<string[]>(webhook?.events || []);
  const [errors, setErrors] = useState<{ name?: string; url?: string; events?: string }>({});
  const [saving, setSaving] = useState(false);
  const groups = [...new Set(catalog.events.map((event) => event.resource))];

  const toggleEvent = (key: string, on: boolean) => {
    setEvents((current) => (on ? [...current, key] : current.filter((item) => item !== key)));
    setErrors((current) => ({ ...current, events: undefined }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next: typeof errors = {};
    if (!name.trim()) next.name = 'Give it a name';
    const urlError = checkWebhookUrl(url, catalog.requires_https);
    if (urlError) next.url = urlError;
    if (!events.length) next.events = 'Choose at least one event';
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    try {
      const body = { name: name.trim(), url: url.trim(), events };
      if (webhook) {
        const saved = await updateWebhook(webhook.id, body);
        onSaved(saved.webhook);
      } else {
        const saved = await createWebhook(body);
        onSaved(saved.webhook, saved.secret);
      }
    } catch (error) {
      const field = (error as { details?: { field?: string } })?.details?.field;
      if (field === 'name' || field === 'url' || field === 'events') setErrors({ [field]: errorText(error) });
      else toast.error('Could not save the webhook', { detail: errorText(error) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="sheet modal-overlay z-[100]" role="dialog" aria-modal="true" aria-labelledby="webhook-dialog-title">
      <form onSubmit={submit} noValidate className="sheet-panel modal-panel max-w-xl">
        <div className="modal-header">
          <h2 id="webhook-dialog-title" className="modal-title">
            <WebhookIcon size={18} className="text-indigo-600" aria-hidden="true" />
            {webhook ? 'Edit webhook' : 'Add webhook'}
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className="modal-close"><X size={20} aria-hidden="true" /></button>
        </div>
        <div className="modal-body space-y-4">
          <div>
            <label htmlFor={nameId} className="field-label">Name</label>
            <input id={nameId} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} placeholder="e.g. ERP attendance feed" className={`field-input ${errors.name ? 'border-rose-400' : ''}`} />
            {errors.name && <p className="field-error">{errors.name}</p>}
          </div>
          <div>
            <label htmlFor={urlId} className="field-label">Address that receives the events</label>
            <input id={urlId} type="url" inputMode="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://erp.example.com/facultytrack/events" className={`field-input font-mono text-sm ${errors.url ? 'border-rose-400' : ''}`} />
            {errors.url ? <p className="field-error">{errors.url}</p> : <p className="field-hint">FacultyTrack sends a signed POST with JSON here. It must answer with a 2xx status within 10 seconds.</p>}
          </div>
          <fieldset>
            <legend className="field-label">Events</legend>
            {catalog.role === 'BOA' && <p className="field-hint mb-2 mt-0">Only events from your own institute are sent.</p>}
            <div className="grid gap-3 sm:grid-cols-2">
              {groups.map((group) => (
                <div key={group} className="rounded-md border border-slate-200 p-3">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{RESOURCE_LABELS[group] || group}</p>
                  <ul className="mt-2 space-y-1.5">
                    {catalog.events.filter((item) => item.resource === group).map((item) => (
                      <li key={item.key}>
                        <label className="flex items-start gap-2 text-sm text-slate-800">
                          <input type="checkbox" checked={events.includes(item.key)} onChange={(event) => toggleEvent(item.key, event.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600" />
                          <span>
                            {item.label}
                            <code className="block font-mono text-[11px] text-slate-400">{item.key}</code>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {errors.events && <p className="field-error">{errors.events}</p>}
          </fieldset>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving && <RefreshCw size={16} className="animate-spin" aria-hidden="true" />}
            {webhook ? 'Save' : 'Add webhook'}
          </button>
        </div>
      </form>
    </div>
  );
}

function Deliveries({ webhook, reloadSignal }: { webhook: Webhook; reloadSignal: number }) {
  const toast = useToast();
  const [rows, setRows] = useState<WebhookDelivery[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows((await fetchDeliveries(webhook.id)).deliveries);
    } catch (reason) {
      toast.error('Could not load deliveries', { detail: errorText(reason) });
      setRows([]);
    }
  }, [webhook.id, toast]);

  useEffect(() => { void load(); }, [load, reloadSignal]);

  // Keep checking while something is still on its way.
  const pending = rows?.some((row) => row.status === 'processing' || (row.status === 'queued' && row.attempts === 0));
  useEffect(() => {
    if (!pending) return undefined;
    const timer = window.setTimeout(() => void load(), 2500);
    return () => window.clearTimeout(timer);
  }, [pending, load, rows]);

  if (!rows) return <div className="h-16 animate-pulse rounded bg-slate-50" aria-label="Loading deliveries" />;
  if (!rows.length) return <p className="py-3 text-sm text-slate-500">Nothing sent yet. Use Send test to try the address.</p>;

  return (
    <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
      {rows.map((row) => (
        <li key={row.id}>
          <button
            type="button"
            onClick={() => setOpen(open === row.id ? null : row.id)}
            aria-expanded={open === row.id}
            className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-sm hover:bg-slate-50"
          >
            <StateBadge tone={DELIVERY_TONE[row.status]}>{DELIVERY_LABEL[row.status]}</StateBadge>
            <code className="font-mono text-xs text-slate-700">{row.type}</code>
            <span className="text-xs text-slate-500">{formatWhen(row.created_at)}</span>
            <span className="text-xs text-slate-500">
              {row.response_status ? `HTTP ${row.response_status}` : row.error ? row.error : ''}
              {row.attempts > 1 ? ` · ${row.attempts} tries` : ''}
            </span>
            <ChevronDown size={16} className={`ml-auto text-slate-400 transition-transform ${open === row.id ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {open === row.id && (
            <div className="space-y-2 border-t border-slate-100 bg-slate-50 p-3">
              {row.status === 'queued' && row.next_attempt_at && <p className="text-xs text-slate-600">Next try {formatWhen(row.next_attempt_at)}.</p>}
              {row.error && <p className="text-xs text-rose-700">{row.error}</p>}
              <CodeBlock label="Sent" code={JSON.stringify(row.payload, null, 2)} />
              {row.response_snippet && <CodeBlock label="Answer" code={row.response_snippet} />}
              {webhook.active && row.status !== 'processing' && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={async () => {
                    try {
                      await redeliverDelivery(webhook.id, row.id);
                      toast.success('Sending again');
                      void load();
                    } catch (reason) {
                      toast.error('Could not send again', { detail: errorText(reason) });
                    }
                  }}
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  Send again
                </button>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function SignatureGuide() {
  return (
    <section aria-labelledby="webhook-guide" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <h2 id="webhook-guide" className="flex items-center gap-2 text-base font-bold text-slate-900">
        <BookOpen size={18} className="text-indigo-600" aria-hidden="true" />
        Receiving events
      </h2>
      <p className="text-sm text-slate-600">
        Each event is a POST with a JSON body <code className="rounded bg-slate-100 px-1">{'{ id, type, created_at, data }'}</code>.
        <code className="ml-1 rounded bg-slate-100 px-1">data</code> has the same fields as the API's answers. Headers tell you the event
        (<code className="rounded bg-slate-100 px-1">X-FacultyTrack-Event</code>), the delivery
        (<code className="rounded bg-slate-100 px-1">X-FacultyTrack-Delivery</code>) and carry the signature
        (<code className="rounded bg-slate-100 px-1">X-FacultyTrack-Signature: t=…,v1=…</code>).
      </p>
      <p className="text-sm text-slate-600">
        Check the signature before trusting an event: compute HMAC-SHA256 of <code className="rounded bg-slate-100 px-1">{'<t>.<raw body>'}</code> with
        the webhook's signing secret and compare it with <code className="rounded bg-slate-100 px-1">v1</code>. Refuse events whose
        <code className="ml-1 rounded bg-slate-100 px-1">t</code> is more than five minutes old. The same event may arrive twice; use its
        <code className="ml-1 rounded bg-slate-100 px-1">id</code> to ignore repeats.
      </p>
      <CodeBlock
        label="Node.js"
        code={`import crypto from "node:crypto";

// rawBody: the request body exactly as received (a string or Buffer).
export function verifyFacultyTrack(rawBody, header, secret) {
  const parts = Object.fromEntries(header.split(",").map((part) => part.split("=")));
  const age = Math.abs(Date.now() / 1000 - Number(parts.t));
  if (!parts.t || !parts.v1 || age > 300) return false;
  const expected = crypto.createHmac("sha256", secret)
    .update(\`\${parts.t}.\${rawBody}\`)
    .digest("hex");
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}`}
      />
      <p className="text-sm text-slate-600">
        A delivery that does not get a 2xx answer within 10 seconds is tried again 7 more times over about 11 hours. A webhook that
        fails 15 events in a row is switched off; switch it on again once the address works.
      </p>
    </section>
  );
}

// Webhooks (Developers): FacultyTrack tells other systems when something happens.
export default function WebhooksPage({ role }: { role: Role | null }) {
  const toast = useToast();
  const isRoot = role === 'SUPER_ADMIN';
  const [catalog, setCatalog] = useState<DeveloperCatalog | null>(null);
  const [hooks, setHooks] = useState<Webhook[] | null>(null);
  const [everyone, setEveryone] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Webhook | 'new' | null>(null);
  const [secret, setSecret] = useState<{ title: string; secret: string } | null>(null);
  const [removing, setRemoving] = useState<Webhook | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [reloadDeliveries, setReloadDeliveries] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const [catalogData, hookData] = await Promise.all([fetchCatalog(), fetchWebhooks(everyone)]);
      setCatalog(catalogData);
      setHooks(hookData.webhooks);
    } catch (reason) {
      setError(errorText(reason));
    }
  }, [everyone]);

  useEffect(() => { void load(); }, [load]);

  const replace = (hook: Webhook) => setHooks((current) => (current || []).map((item) => (item.id === hook.id ? hook : item)));

  const run = async (id: string, work: () => Promise<void>) => {
    setBusy(id);
    try {
      await work();
    } catch (reason) {
      toast.error('That did not work', { detail: errorText(reason) });
    } finally {
      setBusy(null);
    }
  };

  const eventLabel = (key: string) => catalog?.events.find((event) => event.key === key)?.label || key;

  return (
    <section className="flex w-full flex-col gap-5" aria-label="Webhooks">
      <DeveloperHeader
        icon={<WebhookIcon size={22} className="text-indigo-600" aria-hidden="true" />}
        title="Webhooks"
        description="FacultyTrack tells another system the moment something happens, such as a check-in, a finished grooming check or a new ticket, by sending it a signed message."
        actions={(
          <>
            <button type="button" className="btn-secondary" onClick={() => setShowGuide((value) => !value)}>
              <BookOpen size={16} aria-hidden="true" />
              {showGuide ? 'Hide guide' : 'Receiving events'}
            </button>
            <button type="button" className="btn-primary" disabled={!catalog} onClick={() => setEditing('new')}>
              <Plus size={16} aria-hidden="true" />
              Add webhook
            </button>
          </>
        )}
      />

      {error && (
        <p role="alert" className="flex items-center justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
          {error}
          <button type="button" className="btn-secondary" onClick={() => void load()}>Try again</button>
        </p>
      )}

      {showGuide && <SignatureGuide />}

      <div className="rounded-xl border border-slate-200 bg-white">
        {isRoot && (
          <div className="flex items-center justify-end border-b border-slate-100 px-4 py-2.5">
            <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <input type="checkbox" checked={everyone} onChange={(event) => setEveryone(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-indigo-600" />
              Show everyone's webhooks
            </label>
          </div>
        )}
        {!hooks ? (
          <div className="h-40 animate-pulse" aria-label="Loading webhooks" />
        ) : hooks.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <WebhookIcon size={36} className="mx-auto text-slate-300" aria-hidden="true" />
            <p className="mt-3 font-semibold text-slate-800">No webhooks yet</p>
            <p className="mt-1 text-sm text-slate-500">Add one to send events to another system as they happen.</p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {hooks.map((hook) => (
              <li key={hook.id} className="px-4 py-4 sm:px-5">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{hook.name}</span>
                      {hook.active
                        ? <StateBadge tone={hook.last_delivery_status === 'failed' || hook.last_delivery_status === 'retrying' ? 'amber' : 'green'}>{hook.last_delivery_status === 'failed' || hook.last_delivery_status === 'retrying' ? 'Failing' : 'On'}</StateBadge>
                        : <StateBadge tone="slate">Off</StateBadge>}
                    </div>
                    <p className="break-all font-mono text-xs text-slate-600">{hook.url}</p>
                    <p className="text-sm text-slate-600">{hook.events.map(eventLabel).join(' · ')}</p>
                    <p className="text-xs text-slate-500">
                      {everyone && <>{hook.owner_email} · </>}
                      Last sent {hook.last_delivery_at ? formatWhen(hook.last_delivery_at) : 'never'}
                      {hook.secret_hint ? <> · Secret <code className="font-mono">{hook.secret_hint}</code></> : null}
                    </p>
                    {hook.disabled_reason && !hook.active && <p className="text-xs text-rose-700">{hook.disabled_reason}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <span className="flex items-center gap-2 text-sm text-slate-600">
                      <Toggle
                        id={`hook-active-${hook.id}`}
                        checked={hook.active}
                        disabled={busy === hook.id}
                        onChange={(value) => void run(hook.id, async () => {
                          replace((await updateWebhook(hook.id, { active: value })).webhook);
                          toast.success(value ? 'Webhook switched on' : 'Webhook switched off');
                        })}
                      />
                      <label htmlFor={`hook-active-${hook.id}`} className="sr-only">Switch {hook.name} on or off</label>
                    </span>
                    <button type="button" className="btn-secondary" disabled={!hook.active || busy === hook.id} onClick={() => void run(hook.id, async () => {
                      await sendTestEvent(hook.id);
                      setExpanded(hook.id);
                      setReloadDeliveries((value) => value + 1);
                      toast.success('Test event sent', { detail: 'Its result appears under Deliveries.' });
                    })}>
                      <Send size={16} aria-hidden="true" />
                      Send test
                    </button>
                    <button type="button" className="btn-secondary" aria-label={`Edit ${hook.name}`} onClick={() => setEditing(hook)}><Pencil size={16} aria-hidden="true" /></button>
                    <button type="button" className="btn-secondary" aria-label={`New signing secret for ${hook.name}`} title="New signing secret" disabled={busy === hook.id} onClick={() => void run(hook.id, async () => {
                      const rotated = await rotateWebhookSecret(hook.id);
                      replace(rotated.webhook);
                      setSecret({ title: `New signing secret for ${hook.name}`, secret: rotated.secret });
                    })}>
                      <RotateCcw size={16} aria-hidden="true" />
                    </button>
                    <button type="button" className="btn-secondary text-rose-700" aria-label={`Delete ${hook.name}`} onClick={() => setRemoving(hook)}><Trash2 size={16} aria-hidden="true" /></button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setExpanded(expanded === hook.id ? null : hook.id)}
                  aria-expanded={expanded === hook.id}
                  className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 hover:underline"
                >
                  Deliveries
                  <ChevronDown size={16} className={`transition-transform ${expanded === hook.id ? 'rotate-180' : ''}`} aria-hidden="true" />
                </button>
                {expanded === hook.id && <div className="mt-2"><Deliveries webhook={hook} reloadSignal={reloadDeliveries} /></div>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {editing && catalog && (
        <WebhookDialog
          catalog={catalog}
          webhook={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(hook, newSecret) => {
            setEditing(null);
            if (newSecret) {
              setHooks((current) => [hook, ...(current || [])]);
              setSecret({ title: `Signing secret for ${hook.name}`, secret: newSecret });
            } else {
              replace(hook);
              toast.success('Webhook saved');
            }
          }}
        />
      )}

      {secret && (
        <SecretDialog title={secret.title} secret={secret.secret} onClose={() => setSecret(null)}>
          <p className="text-sm text-slate-600">Your system uses it to check that each event really came from FacultyTrack. See Receiving events.</p>
        </SecretDialog>
      )}

      <ConfirmDialog
        open={Boolean(removing)}
        title="Delete this webhook?"
        message={removing ? `${removing.name} stops getting events, and its waiting deliveries are dropped.` : ''}
        confirmLabel="Delete webhook"
        destructive
        busy={busy === removing?.id}
        onConfirm={() => removing && void run(removing.id, async () => {
          await deleteWebhook(removing.id);
          setHooks((current) => (current || []).filter((item) => item.id !== removing.id));
          setRemoving(null);
          toast.success('Webhook deleted');
        })}
        onCancel={() => setRemoving(null)}
      />
    </section>
  );
}
