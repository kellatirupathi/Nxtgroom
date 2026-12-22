import { useEffect, useState, type FormEvent } from 'react';
import { Building2, Plus, Trash2, X } from 'lucide-react';
import { apiJson, invalidateCache } from '../api';
import { useToast } from './useToast';
import ConfirmDialog from './ConfirmDialog';
import type { College } from '../types';
import { cleanContactRows, CONTACT_ROLE_SUGGESTIONS, MAX_CONTACTS, type ContactRow } from '../lib/instituteContacts';

const COLLEGES_PATH = '/api/v2/colleges';

const INPUT_CLASS = 'field-input';
const LABEL_CLASS = 'field-label';
const CONTACT_INPUT = 'field-input';

interface InstituteFormDialogProps {
  open: boolean;
  college: College | null;
  onClose: () => void;
  onSaved: (college: College, wasEdit: boolean) => void;
}

export default function InstituteFormDialog({ open, college, onClose, onSaved }: InstituteFormDialogProps) {
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [removingContact, setRemovingContact] = useState<number | null>(null);
  const [error, setError] = useState('');
  const toast = useToast();
  const isEdit = Boolean(college);

  useEffect(() => {
    if (!open) return;
    setName(college?.name ?? '');
    setLocation(college?.location ?? '');
    const saved = (college?.contacts ?? []).map((contact) => ({ role: contact.role, email: contact.email }));
    setContacts(saved.length ? saved : [{ role: '', email: '' }]);
    setRemovingContact(null);
    setError('');
  }, [open, college]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      // Escape while the remove-contact question is open closes only that question.
      if (event.key === 'Escape' && !submitting && removingContact === null) onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose, removingContact]);

  if (!open) return null;

  const close = () => {
    if (!submitting) onClose();
  };

  const setContact = (index: number, field: keyof ContactRow, value: string) => {
    setContacts((current) => current.map((row, position) => (position === index ? { ...row, [field]: value } : row)));
  };
  const removeContact = (index: number) => {
    setContacts((current) => {
      const next = current.filter((_, position) => position !== index);
      return next.length ? next : [{ role: '', email: '' }];
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const missing = [
      name.trim().length < 2 && 'an institute name',
      location.trim().length < 2 && 'a location',
    ].filter(Boolean);
    if (missing.length) {
      setError(`Enter ${missing.join(' and ')} of at least 2 characters.`);
      return;
    }
    const cleaned = cleanContactRows(contacts);
    if (cleaned.error) {
      setError(cleaned.error);
      return;
    }
    const body = { name: name.trim(), location: location.trim(), contacts: cleaned.contacts };
    setSubmitting(true);
    setError('');
    try {
      const saved = await apiJson<{ id?: string }>(
        isEdit ? `${COLLEGES_PATH}/${encodeURIComponent(String(college?._id))}` : COLLEGES_PATH,
        { method: isEdit ? 'PUT' : 'POST', body },
      );
      invalidateCache(COLLEGES_PATH);
      const id = isEdit ? String(college?._id) : String(saved?.id ?? '');
      toast.success(isEdit ? 'Institute updated' : 'Institute added', { detail: body.name });
      onSaved({ ...(college ?? {}), _id: id, ...body }, isEdit);
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : String(requestError);
      setError(message);
      toast.error(isEdit ? 'Could not update institute' : 'Could not add institute', { detail: message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="sheet modal-overlay z-50" role="dialog" aria-modal="true" aria-labelledby="institute-dialog-title">
      <div className="sheet-panel modal-panel max-w-lg">
        <div className="modal-header">
          <h2 id="institute-dialog-title" className="modal-title">
            <Building2 size={18} className="text-indigo-600" aria-hidden="true" />
            {isEdit ? 'Edit Institute' : 'Add New Institute'}
          </h2>
          <button
            type="button"
            aria-label="Close institute dialog"
            title="Close"
            onClick={close}
            disabled={submitting}
            className="modal-close"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col" noValidate>
          <div className="modal-body">
          {error && <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">{error}</div>}
          <div>
            <label htmlFor="institute-name" className={LABEL_CLASS}>
              Institute Name <span className="text-rose-600" aria-hidden="true">*</span>
            </label>
            <input
              id="institute-name"
              required
              aria-required="true"
              minLength={2}
              maxLength={120}
              autoFocus
              placeholder="e.g. Training Institute"
              className={INPUT_CLASS}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div>
            <label htmlFor="institute-location" className={LABEL_CLASS}>
              Location <span className="text-rose-600" aria-hidden="true">*</span>
            </label>
            <input
              id="institute-location"
              required
              aria-required="true"
              minLength={2}
              maxLength={160}
              placeholder="e.g. Hyderabad"
              className={INPUT_CLASS}
              value={location}
              onChange={(event) => setLocation(event.target.value)}
            />
          </div>

          <fieldset>
            <legend className={LABEL_CLASS}>Contacts</legend>
            <datalist id="institute-contact-roles">
              {CONTACT_ROLE_SUGGESTIONS.map((role) => <option key={role} value={role} />)}
            </datalist>
            <div className="space-y-2">
              {contacts.map((row, index) => (
                <div key={index} className="flex items-center gap-2">
                  <input
                    aria-label={`Role of contact ${index + 1}`}
                    list="institute-contact-roles"
                    maxLength={40}
                    placeholder="Role (CO, PM…)"
                    className={`${CONTACT_INPUT} max-w-[8.5rem]`}
                    value={row.role}
                    onChange={(event) => setContact(index, 'role', event.target.value)}
                  />
                  <input
                    aria-label={`Email of contact ${index + 1}`}
                    type="email"
                    maxLength={254}
                    placeholder="name@nxtwave.co.in"
                    className={CONTACT_INPUT}
                    value={row.email}
                    onChange={(event) => setContact(index, 'email', event.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => (row.role.trim() || row.email.trim() ? setRemovingContact(index) : removeContact(index))}
                    aria-label={`Remove contact ${index + 1}`}
                    title="Remove"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
            {contacts.length < MAX_CONTACTS && (
              <button
                type="button"
                onClick={() => setContacts((current) => [...current, { role: '', email: '' }])}
                className="mt-2 inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-semibold text-indigo-700 hover:bg-indigo-50"
              >
                <Plus size={15} aria-hidden="true" />
                Add contact
              </button>
            )}
          </fieldset>

          </div>
          <div className="modal-footer">
            <button type="button" onClick={close} disabled={submitting} className="btn-secondary">Cancel</button>
            <button type="submit" disabled={submitting} className="btn-primary">
              {submitting ? 'Saving…' : isEdit ? 'Save Changes' : 'Add Institute'}
            </button>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={removingContact !== null}
        destructive
        title="Remove contact"
        message={`Remove ${(removingContact !== null && contacts[removingContact]?.email.trim()) || 'this contact'} from the institute? It is removed when you save.`}
        confirmLabel="Remove"
        onCancel={() => setRemovingContact(null)}
        onConfirm={() => {
          if (removingContact !== null) removeContact(removingContact);
          setRemovingContact(null);
        }}
      />
    </div>
  );
}
