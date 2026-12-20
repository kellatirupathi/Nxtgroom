import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import PasswordInput from './PasswordInput';
import { KeyRound, User, X } from 'lucide-react';
import { apiJson } from '../api';
import type { Role } from '../types';

interface ModalShellProps {
  title: string;
  icon: ReactNode;
  onClose: () => void;
  children: ReactNode;
  labelledBy: string;
}

interface ProfileModalProps {
  email: string | null;
  role: Role | null;
  collegeId: string | null;
  onClose: () => void;
}

interface ChangePasswordModalProps {
  onClose: () => void;
  onPasswordChanged: () => void;
  onForgotPassword: () => void;
}

function roleLabel(role: Role | null) {
  if (role === 'SUPER_ADMIN') return 'Super Admin';
  if (role === 'BOA') return 'Board of Administration';
  return role || 'Unknown';
}

function ModalShell({ title, icon, onClose, children, labelledBy }: ModalShellProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="sheet modal-overlay z-50"
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
    >
      <div className="sheet-panel modal-panel max-w-md">
        <div className="modal-header">
          <h2 id={labelledBy} className="modal-title">
            {icon}
            {title}
          </h2>
          <button
            type="button"
            aria-label={`Close ${title.toLowerCase()} dialog`}
            onClick={onClose}
            className="modal-close"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ProfileModal({ email, role, collegeId, onClose }: ProfileModalProps) {
  return (
    <ModalShell
      title="Profile"
      labelledBy="profile-dialog-title"
      icon={<User size={18} className="text-indigo-600" aria-hidden="true" />}
      onClose={onClose}
    >
      <div className="modal-body">
        <div>
          <div className="text-sm font-medium text-slate-500">Email</div>
          <div className="text-sm font-medium text-slate-800 mt-1 break-all">{email || '--'}</div>
        </div>
        <div>
          <div className="text-sm font-medium text-slate-500">Role</div>
          <div className="text-sm font-medium text-slate-800 mt-1">{roleLabel(role)}</div>
        </div>
        {collegeId && (
          <div>
            <div className="text-sm font-medium text-slate-500">College ID</div>
            <div className="text-xs font-mono text-slate-600 mt-1 break-all">{collegeId}</div>
          </div>
        )}
      </div>
      <div className="modal-footer">
        <button type="button" onClick={onClose} className="btn-secondary">
          Close
        </button>
      </div>
    </ModalShell>
  );
}

export function ChangePasswordModal({ onClose, onPasswordChanged, onForgotPassword }: ChangePasswordModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await apiJson('/api/v2/auth/change-password', {
        method: 'POST',
        body: { current_password: currentPassword, new_password: newPassword },
      });
      onPasswordChanged();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : String(requestError));
      setSubmitting(false);
    }
  };

  const inputClass = 'field-input';

  return (
    <ModalShell
      title="Change password"
      labelledBy="password-dialog-title"
      icon={<KeyRound size={18} className="text-indigo-600" aria-hidden="true" />}
      onClose={submitting ? () => {} : onClose}
    >
      <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
        <div className="modal-body">
        {error && (
          <div role="alert" className="border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700 rounded-md">
            {error}
          </div>
        )}
        <div>
          <label htmlFor="current-password" className="field-label">
            Current password
          </label>
          <PasswordInput
            id="current-password"
            required
            autoComplete="current-password"
            className={inputClass}
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor="new-password" className="field-label">
            New password
          </label>
          <PasswordInput
            id="new-password"
            required
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
            className={inputClass}
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
          />
          <p className="field-hint">Minimum 12 characters.</p>
        </div>
        <div>
          <label htmlFor="confirm-password" className="field-label">
            Confirm new password
          </label>
          <PasswordInput
            id="confirm-password"
            required
            minLength={12}
            maxLength={128}
            autoComplete="new-password"
            className={inputClass}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
        </div>
        <p className="text-xs text-slate-500">
          Changing your password signs you out of all devices, including this one.
        </p>
        <button
          type="button"
          onClick={onForgotPassword}
          disabled={submitting}
          className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 hover:underline disabled:opacity-50"
        >
          Forgot your current password? Email yourself a reset link.
        </button>
        </div>
        <div className="modal-footer">
          <button
            type="button"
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
            {submitting ? 'Saving…' : 'Change password'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
