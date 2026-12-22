import { useState, type FormEvent, type ReactNode } from 'react';
import { KeyRound, User } from 'lucide-react';
import PasswordInput from './PasswordInput';
import { apiJson } from '../api';
import type { Role } from '../types';
import { deviceLabel, initialsOf, signedInAt, signedInLabel } from '../lib/signInInfo';

interface ProfilePageProps {
  email: string | null;
  role: Role | null;
  collegeId: string | null;
  /** Which part the left menu has open. */
  section: ProfileSection;
  onSection: (section: ProfileSection) => void;
  onPasswordChanged: () => void;
  onForgotPassword: () => void;
}

export type ProfileSection = 'profile' | 'change-password';

const SECTIONS: ReadonlyArray<{ key: ProfileSection; label: string; icon: typeof User }> = [
  { key: 'profile', label: 'Profile', icon: User },
  { key: 'change-password', label: 'Change password', icon: KeyRound },
];

function roleLabel(role: Role | null) {
  if (role === 'SUPER_ADMIN') return 'Super Admin';
  if (role === 'BOA') return 'Board of Administration';
  return role || 'Unknown';
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-3 px-5 py-3.5">
      <dt className="text-sm font-medium text-slate-500">{label}</dt>
      <dd className="min-w-0 break-all text-sm font-medium text-slate-800">{children}</dd>
    </div>
  );
}

export default function ProfilePage({ email, role, collegeId, section, onSection, onPasswordChanged, onForgotPassword }: ProfilePageProps) {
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

  const signedIn = signedInAt();
  const device = deviceLabel(navigator.userAgent);

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4" aria-labelledby="profile-title">
      <div>
        <h1 id="profile-title" className="flex items-center gap-2 text-xl font-extrabold text-slate-800">
          <User size={24} className="text-indigo-600" aria-hidden="true" />
          Profile
        </h1>
        <p className="mt-1 text-sm text-slate-500">Your account details and password.</p>
      </div>

      <div className="flex flex-col gap-4 md:flex-row md:gap-6">
        <nav aria-label="Profile sections" className="shrink-0 md:w-52 md:border-r md:border-slate-200 md:pr-4">
          <div className="flex gap-2 md:flex-col md:gap-1">
            {SECTIONS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => onSection(key)}
                aria-current={section === key ? 'page' : undefined}
                className={`flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-full border px-3.5 py-2 text-sm font-semibold transition-colors md:w-full md:rounded-md md:border-0 md:px-3 md:py-2.5 ${
                  section === key
                    ? 'border-indigo-600 bg-indigo-600 text-white md:bg-indigo-50 md:text-indigo-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:text-slate-800 md:bg-transparent md:hover:bg-slate-100'
                }`}
              >
                <Icon size={16} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </nav>

        <div className="min-w-0 max-w-2xl flex-1">
        {section === 'profile' && (
        <section aria-labelledby="account-title" className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center gap-4 border-b border-slate-200 px-5 py-5">
            <span aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-[#0f2a4a] text-xl font-bold text-white">
              {initialsOf(email)}
            </span>
            <span className="min-w-0">
              <span id="account-title" className="block text-lg font-bold leading-tight text-slate-900">{roleLabel(role)}</span>
              <span className="mt-1 block truncate text-sm text-slate-500" title={email || undefined}>{email || '--'}</span>
            </span>
          </div>
          <dl className="divide-y divide-slate-100">
            <Detail label="Email">{email || '--'}</Detail>
            <Detail label="Role">{roleLabel(role)}</Detail>
            {collegeId && (
              <Detail label="College ID"><span className="font-mono text-xs text-slate-600">{collegeId}</span></Detail>
            )}
            <Detail label="This device">{signedIn ? `${signedInLabel(signedIn)} · ${device}` : device}</Detail>
          </dl>
        </section>
        )}

        {section === 'change-password' && (
        <section aria-labelledby="password-title" className="overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 id="password-title" className="flex items-center gap-2 text-base font-bold text-slate-800">
              <KeyRound size={18} className="text-indigo-600" aria-hidden="true" />
              Change password
            </h2>
            <p className="mt-1 text-sm text-slate-500">Changing your password signs you out of all devices, including this one.</p>
          </div>
          <form onSubmit={handleSubmit} className="space-y-4 px-5 py-5">
            {error && (
              <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">
                {error}
              </div>
            )}
            <div>
              <label htmlFor="current-password" className="field-label">Current password</label>
              <PasswordInput
                id="current-password"
                // Opening Change password puts the cursor straight in the first box.
                // eslint-disable-next-line jsx-a11y/no-autofocus -- the user just chose this form
                autoFocus
                required
                autoComplete="current-password"
                className="field-input"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="new-password" className="field-label">New password</label>
                <PasswordInput
                  id="new-password"
                  required
                  minLength={12}
                  maxLength={128}
                  autoComplete="new-password"
                  className="field-input"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                />
                <p className="field-hint">Minimum 12 characters.</p>
              </div>
              <div>
                <label htmlFor="confirm-password" className="field-label">Confirm new password</label>
                <PasswordInput
                  id="confirm-password"
                  required
                  minLength={12}
                  maxLength={128}
                  autoComplete="new-password"
                  className="field-input"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={onForgotPassword}
                disabled={submitting}
                className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 hover:underline disabled:opacity-50"
              >
                Forgot your current password?
              </button>
              <button type="submit" disabled={submitting} className="btn-primary">
                {submitting ? 'Saving…' : 'Change password'}
              </button>
            </div>
          </form>
        </section>
        )}
        </div>
      </div>
    </section>
  );
}
