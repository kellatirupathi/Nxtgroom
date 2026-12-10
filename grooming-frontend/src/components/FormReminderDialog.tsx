import { useEffect, useState } from 'react';
import { Loader2, Mail, X } from 'lucide-react';
import { apiJson, invalidateCache } from '../api';
import { useToast } from './useToast';
import type { College } from '../types';
import { reminderSettings, WEEKDAYS } from '../lib/instituteContacts';

interface FormReminderDialogProps {
  college: College | null;
  onClose: () => void;
  onSaved: (collegeId: string, settings: { enabled: boolean; days: number[] }) => void;
}

/**
 * Institutes › ⋮ › Mail: whether this institute's contacts get the 6:30 pm
 * email when its daily grooming-photo form has not been sent, and on which days.
 */
export default function FormReminderDialog({ college, onClose, onSaved }: FormReminderDialogProps) {
  const [enabled, setEnabled] = useState(true);
  const [days, setDays] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const toast = useToast();

  useEffect(() => {
    if (!college) return;
    const settings = reminderSettings(college);
    setEnabled(settings.enabled);
    setDays(settings.days);
    setError('');
  }, [college]);

  useEffect(() => {
    if (!college) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [college, saving, onClose]);

  if (!college) return null;

  const contacts = college.contacts ?? [];
  const toggleDay = (day: number) => setDays((current) => (
    current.includes(day) ? current.filter((value) => value !== day) : [...current, day].sort((a, b) => a - b)
  ));

  const submit = async () => {
    if (enabled && days.length === 0) {
      setError('Choose at least one day, or switch the email off.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await apiJson<{ enabled: boolean; days: number[] }>(
        `/api/v2/colleges/${encodeURIComponent(college._id)}/form-reminder`,
        { method: 'PUT', body: { enabled, days } },
      );
      invalidateCache('/api/v2/colleges');
      toast.success('Mail settings saved', { detail: college.name });
      onSaved(college._id, saved ?? { enabled, days });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : String(requestError));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="form-reminder-title"
      onClick={() => { if (!saving) onClose(); }}
    >
      <div className="flex w-full max-w-md flex-col overflow-hidden rounded-t-xl bg-white shadow-xl sm:rounded-xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 id="form-reminder-title" className="flex items-center gap-2 text-base font-bold text-slate-800">
              <Mail size={18} className="text-indigo-600" aria-hidden="true" />
              Mail
            </h2>
            <p className="mt-0.5 truncate text-sm text-slate-500" title={college.name}>{college.name}</p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-5 px-5 py-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-slate-800">Form reminder email</p>
              <p className="text-xs text-slate-500">At 6:30 pm, if today's form is not filled</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label="Form reminder email"
              onClick={() => setEnabled((value) => !value)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 ${enabled ? 'bg-indigo-600' : 'bg-slate-300'}`}
            >
              <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </button>
          </div>

          <div className={enabled ? '' : 'pointer-events-none opacity-50'}>
            <p className="mb-2 text-[13px] font-semibold text-slate-700">Days</p>
            <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Days">
              {WEEKDAYS.map((day) => {
                const chosen = days.includes(day.value);
                return (
                  <button
                    key={day.value}
                    type="button"
                    aria-pressed={chosen}
                    aria-label={day.label}
                    disabled={!enabled}
                    onClick={() => toggleDay(day.value)}
                    className={`h-9 rounded-lg border text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      chosen ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-300 text-slate-500 hover:border-slate-400'
                    }`}
                  >
                    {day.short}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-[13px] font-semibold text-slate-700">Sent to</p>
            {contacts.length ? (
              <ul className="space-y-1">
                {contacts.map((contact) => (
                  <li key={`${contact.role}|${contact.email}`} className="flex items-center gap-2 text-sm text-slate-700">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-bold text-slate-600">{contact.role}</span>
                    <span className="truncate">{contact.email}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                No contacts yet. Add them with ⋮ › Edit, or no email can be sent.
              </p>
            )}
          </div>

          {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">{error}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">
          <button type="button" onClick={onClose} disabled={saving} className="h-10 rounded-lg px-4 text-sm font-semibold text-slate-600 hover:bg-slate-200/60 disabled:opacity-50">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => { void submit(); }}
            disabled={saving}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
          >
            {saving && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
            Submit
          </button>
        </div>
      </div>
    </div>
  );
}
