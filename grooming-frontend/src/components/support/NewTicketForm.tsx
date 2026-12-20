import { useId, useState, type FormEvent } from 'react';
import { Loader2, Mail, Phone, Send, User } from 'lucide-react';
import SearchableSelect from '../SearchableSelect';
import RichTextEditor, { type PendingAttachment } from './RichTextEditor';
import { FieldError } from './TicketParts';
import {
  checkNewTicket,
  MAX_ATTACHMENTS,
  SUBJECT_MAX,
  type ContactFields,
  type FieldErrors,
  type RichDoc,
  type SupportInstitute,
} from '../../lib/supportTickets';

export interface NewTicketValues extends ContactFields {
  subject: string;
  institute_id: string;
}

interface NewTicketFormProps {
  initialContact: ContactFields;
  // The public form asks for the institute; a BOA's ticket is for their own.
  institutes?: SupportInstitute[] | null;
  institutesLoading?: boolean;
  instituteName?: string;
  submitLabel?: string;
  onSubmit: (values: NewTicketValues, body: RichDoc, files: File[]) => Promise<FieldErrors | null>;
  onError: (message: string) => void;
  onCancel?: () => void;
}

function IconInput({ id, icon: Icon, invalid, describedBy, ...props }: React.InputHTMLAttributes<HTMLInputElement> & {
  icon: typeof User;
  invalid?: boolean;
  describedBy?: string;
}) {
  return (
    <div className="relative">
      <Icon size={16} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
      <input
        id={id}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={`field-input pl-9 ${invalid ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20' : ''}`}
        {...props}
      />
    </div>
  );
}

export default function NewTicketForm({
  initialContact,
  institutes = null,
  institutesLoading = false,
  instituteName,
  submitLabel = 'Submit ticket',
  onSubmit,
  onError,
  onCancel,
}: NewTicketFormProps) {
  const ids = useId();
  const [values, setValues] = useState<NewTicketValues>({ ...initialContact, subject: '', institute_id: '' });
  const [body, setBody] = useState<RichDoc>([]);
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [sending, setSending] = useState(false);
  const askInstitute = Array.isArray(institutes) || institutesLoading;

  const set = (key: keyof NewTicketValues) => (value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    if (errors[key as keyof FieldErrors]) setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    const found = checkNewTicket({ ...values, body });
    if (askInstitute && !values.institute_id) found.institute_id = 'Select your institute';
    setErrors(found);
    if (Object.keys(found).length) {
      const first = ['institute_id', 'name', 'mobile', 'email', 'subject', 'body'].find((key) => found[key as keyof FieldErrors]);
      document.getElementById(`${ids}-${first}`)?.focus();
      return;
    }
    setSending(true);
    try {
      const serverErrors = await onSubmit(
        { ...values, name: values.name.trim(), mobile: values.mobile.trim(), email: values.email.trim(), subject: values.subject.trim() },
        body,
        attachments.map((item) => item.file),
      );
      if (serverErrors) setErrors(serverErrors);
    } finally {
      setSending(false);
    }
  };

  const fieldId = (key: string) => `${ids}-${key}`;
  const errorId = (key: string) => `${ids}-${key}-error`;

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {askInstitute ? (
        <div>
          <label htmlFor={fieldId('institute_id')} className="field-label">Institute <span className="text-rose-600">*</span></label>
          <SearchableSelect
            id={fieldId('institute_id')}
            ariaLabel="Institute"
            options={(institutes || []).map((item) => ({ value: item.id, label: item.name, hint: item.location || undefined }))}
            value={values.institute_id}
            onChange={set('institute_id')}
            placeholder={institutesLoading ? 'Loading institutes…' : 'Select your institute'}
            emptyLabel="No institute matches"
            disabled={institutesLoading || sending}
          />
          <FieldError id={errorId('institute_id')} message={errors.institute_id} />
        </div>
      ) : instituteName ? (
        <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          Institute: <span className="font-semibold text-slate-900">{instituteName}</span>
        </div>
      ) : null}

      <fieldset className="space-y-3">
        <legend className="mb-2 text-sm font-semibold text-slate-900">Your details</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor={fieldId('name')} className="field-label">Name <span className="text-rose-600">*</span></label>
            <IconInput
              id={fieldId('name')}
              icon={User}
              value={values.name}
              onChange={(event) => set('name')(event.target.value)}
              autoComplete="name"
              maxLength={80}
              placeholder="Your full name"
              invalid={Boolean(errors.name)}
              describedBy={errors.name ? errorId('name') : undefined}
              disabled={sending}
            />
            <FieldError id={errorId('name')} message={errors.name} />
          </div>
          <div>
            <label htmlFor={fieldId('mobile')} className="field-label">Mobile number <span className="text-rose-600">*</span></label>
            <IconInput
              id={fieldId('mobile')}
              icon={Phone}
              type="tel"
              inputMode="tel"
              value={values.mobile}
              onChange={(event) => set('mobile')(event.target.value)}
              autoComplete="tel"
              maxLength={20}
              placeholder="98765 43210"
              invalid={Boolean(errors.mobile)}
              describedBy={errors.mobile ? errorId('mobile') : undefined}
              disabled={sending}
            />
            <FieldError id={errorId('mobile')} message={errors.mobile} />
          </div>
          <div>
            <label htmlFor={fieldId('email')} className="field-label">Email address <span className="text-rose-600">*</span></label>
            <IconInput
              id={fieldId('email')}
              icon={Mail}
              type="email"
              inputMode="email"
              value={values.email}
              onChange={(event) => set('email')(event.target.value)}
              autoComplete="email"
              maxLength={254}
              placeholder="name@example.com"
              invalid={Boolean(errors.email)}
              describedBy={errors.email ? errorId('email') : undefined}
              disabled={sending}
            />
            <FieldError id={errorId('email')} message={errors.email} />
          </div>
        </div>
        <p className="field-hint">Replies and the &ldquo;resolved&rdquo; email are sent to this address.</p>
      </fieldset>

      <div>
        <label htmlFor={fieldId('subject')} className="field-label">Subject <span className="text-rose-600">*</span></label>
        <input
          id={fieldId('subject')}
          value={values.subject}
          onChange={(event) => set('subject')(event.target.value)}
          maxLength={SUBJECT_MAX}
          placeholder="A short summary, e.g. Kiosk camera does not open"
          aria-invalid={Boolean(errors.subject) || undefined}
          aria-describedby={errors.subject ? errorId('subject') : undefined}
          className={`field-input ${errors.subject ? 'border-rose-400' : ''}`}
          disabled={sending}
        />
        <FieldError id={errorId('subject')} message={errors.subject} />
      </div>

      <div>
        <span id={`${fieldId('body')}-label`} className="field-label">Message <span className="text-rose-600">*</span></span>
        <div id={fieldId('body')} tabIndex={-1} className="focus:outline-none">
          <RichTextEditor
            labelledBy={`${fieldId('body')}-label`}
            describedBy={errors.body ? errorId('body') : `${fieldId('body')}-hint`}
            placeholder="Describe the problem: what happened, when, and what you have tried."
            onChange={(doc) => {
              setBody(doc);
              if (errors.body) setErrors((current) => ({ ...current, body: undefined }));
            }}
            attachments={attachments}
            onAttachmentsChange={setAttachments}
            invalid={Boolean(errors.body)}
            disabled={sending}
            minHeight={160}
            onError={onError}
          />
        </div>
        <FieldError id={errorId('body')} message={errors.body} />
        {!errors.body && (
          <p id={`${fieldId('body')}-hint`} className="field-hint">
            Use the toolbar for bold text, lists and links. Attach up to {MAX_ATTACHMENTS} screenshots or photos with the paperclip.
          </p>
        )}
      </div>

      <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end">
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={sending} className="btn-secondary">Cancel</button>
        )}
        <button type="submit" disabled={sending} className="btn-primary">
          {sending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
          {sending ? 'Sending…' : submitLabel}
        </button>
      </div>
    </form>
  );
}
