import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MailCheck } from 'lucide-react';
import { apiJson } from '../api';

interface ForgotPasswordDialogProps {
  open: boolean;
  initialEmail?: string;
  onClose: () => void;
}

export default function ForgotPasswordDialog({ open, initialEmail = '', onClose }: ForgotPasswordDialogProps) {
  const [email, setEmail] = useState(initialEmail);
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    setEmail(initialEmail);
    setSent(false);
    setError('');
    inputRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialEmail, onClose]);

  if (!open) return null;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await apiJson('/api/v2/auth/forgot-password', {
        method: 'POST',
        auth: false,
        body: { email: email.trim().toLowerCase() },
      });
      setSent(true);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : String(requestError));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="sheet modal-overlay z-[70]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="forgot-password-title"
    >
      <div className="sheet-panel modal-panel max-w-md">
        <div className="modal-header py-3.5">
          <div className="min-w-0">
            <h2 id="forgot-password-title" className="modal-title">
              Forgot password
            </h2>
            <p className="modal-subtitle">
              We will email you a link to choose a new password.
            </p>
          </div>
        </div>

        {sent ? (
          <div className="modal-body">
            <div className="flex items-start gap-3 rounded-md border border-emerald-200 bg-emerald-50 p-3">
              <MailCheck size={18} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
              <p className="text-sm font-medium text-emerald-800">
                If that email has an account, a reset link is on its way. The link expires in one hour.
              </p>
            </div>
            <button
              type="button"
              data-modal-dismiss
              onClick={onClose}
              className="btn-primary w-full"
            >
              Back to sign in
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
            <div className="modal-body">
            {error && (
              <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">
                {error}
              </div>
            )}
            <div>
              <label htmlFor="forgot-email" className="field-label">
                Email
              </label>
              <input
                ref={inputRef}
                id="forgot-email"
                required
                type="email"
                maxLength={254}
                autoComplete="username"
                className="field-input"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@nxtwave.com"
              />
            </div>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                data-modal-dismiss
                onClick={onClose}
                disabled={submitting}
                className="btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="btn-primary"
              >
                {submitting ? 'Sending…' : 'Send link'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
