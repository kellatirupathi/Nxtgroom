import { useEffect, useId, useState, type FormEvent } from 'react';
import { Headset, Loader2, Plus, X } from 'lucide-react';
import { useToast } from '../useToast';
import ConfirmDialog from '../ConfirmDialog';
import { fetchSupportEmails, saveSupportEmails } from '../../lib/supportTickets';

const EMAIL_PATTERN = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const MAX_EMAILS = 20;

// Settings -> Config -> Support emails: who is emailed when an institute raises
// a ticket (from Help Desk or the public form) or replies on one.
export default function SupportEmailSettings() {
  const toast = useToast();
  const inputId = useId();
  const [emails, setEmails] = useState<string[]>([]);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  useEffect(() => {
    let disposed = false;
    fetchSupportEmails()
      .then((data) => {
        if (!disposed) setEmails(data.emails || []);
      })
      .catch(() => {
        if (!disposed) toast.error('Could not load the support emails');
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => { disposed = true; };
  }, [toast]);

  const save = async (next: string[], message: string) => {
    const previous = emails;
    setEmails(next);
    setSaving(true);
    try {
      const saved = await saveSupportEmails(next);
      setEmails(saved.emails);
      toast.success(message);
      return true;
    } catch (reason) {
      setEmails(previous);
      toast.error('Could not save the support emails', { detail: reason instanceof Error ? reason.message : String(reason) });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const entered = value.split(/[,;\s]+/).map((item) => item.trim().toLowerCase()).filter(Boolean);
    if (!entered.length) {
      setError('Enter an email address');
      return;
    }
    const invalid = entered.find((item) => !EMAIL_PATTERN.test(item));
    if (invalid) {
      setError(`${invalid} is not a valid email address`);
      return;
    }
    const fresh = entered.filter((item, index) => !emails.includes(item) && entered.indexOf(item) === index);
    if (!fresh.length) {
      setError('That address is already on the list');
      return;
    }
    if (emails.length + fresh.length > MAX_EMAILS) {
      setError(`Add at most ${MAX_EMAILS} addresses`);
      return;
    }
    setError('');
    if (await save([...emails, ...fresh], fresh.length === 1 ? `${fresh[0]} will get support emails` : `${fresh.length} addresses will get support emails`)) {
      setValue('');
    }
  };

  return (
    <section aria-labelledby="support-email-settings">
      <h3 id="support-email-settings" className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800">
        <Headset size={16} className="text-indigo-600" aria-hidden="true" />
        Support emails
      </h3>
      <div className="rounded-md border border-slate-200 bg-white p-4">
        <p className="text-sm text-slate-500">
          These addresses are emailed whenever an institute raises a new help desk ticket (from Help Desk or the
          public support form) and whenever the person who raised it replies.
        </p>

        <form onSubmit={add} noValidate className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1">
            <label htmlFor={inputId} className="sr-only">Email address</label>
            <input
              id={inputId}
              type="email"
              inputMode="email"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                if (error) setError('');
              }}
              placeholder="support@nxtwave.co.in"
              disabled={loading || saving}
              aria-invalid={Boolean(error) || undefined}
              aria-describedby={error ? `${inputId}-error` : undefined}
              className={`field-input ${error ? 'border-rose-400' : ''}`}
            />
            {error && <p id={`${inputId}-error`} className="field-error">{error}</p>}
          </div>
          <button type="submit" disabled={loading || saving} className="btn-primary">
            {saving ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
            Add
          </button>
        </form>

        {loading ? (
          <div className="mt-3 h-8 w-56 animate-pulse rounded bg-slate-100" aria-label="Loading" />
        ) : emails.length === 0 ? (
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
            No support email is set, so nobody is emailed about new tickets. Tickets still appear in Support.
          </p>
        ) : (
          <ul className="mt-3 flex flex-wrap gap-2" aria-label="Support emails">
            {emails.map((email) => (
              <li key={email} className="inline-flex items-center gap-1 rounded-full border border-indigo-100 bg-indigo-50 py-1 pl-3 pr-1 text-sm font-medium text-indigo-800">
                {email}
                <button
                  type="button"
                  aria-label={`Remove ${email}`}
                  disabled={saving}
                  onClick={() => setRemoving(email)}
                  className="flex h-6 w-6 items-center justify-center rounded-full text-indigo-500 hover:bg-indigo-100 hover:text-indigo-800 disabled:opacity-50"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(removing)}
        destructive
        busy={saving}
        title="Remove support email"
        message={`Remove ${removing ?? 'this email'}? It will stop getting new ticket emails.`}
        confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (!removing) return;
          void save(emails.filter((item) => item !== removing), `${removing} removed`).then(() => setRemoving(null));
        }}
      />
    </section>
  );
}
