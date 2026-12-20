import { useState, type ReactNode } from 'react';
import { Check, Copy, TriangleAlert } from 'lucide-react';
import { useToast } from '../useToast';

export function CopyButton({ value, label = 'Copy', className = 'btn-secondary' }: { value: string; label?: string; className?: string }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          toast.error('Could not copy', { detail: 'Select the text and copy it yourself.' });
        }
      }}
    >
      {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
      {copied ? 'Copied' : label}
    </button>
  );
}

// Shows a new key or signing secret. It is never shown again, so the dialog
// asks for it to be saved before it closes.
export function SecretDialog({ title, secret, children, onClose }: { title: string; secret: string; children?: ReactNode; onClose: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="sheet modal-overlay z-[100]" role="dialog" aria-modal="true" aria-labelledby="secret-title">
      <div className="sheet-panel modal-panel max-w-lg">
        <div className="modal-header">
          <h2 id="secret-title" className="modal-title">{title}</h2>
        </div>
        <div className="modal-body space-y-4">
          <p className="flex gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <TriangleAlert size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
            Copy it now and keep it somewhere safe, such as a password manager. For your security it will not be shown again.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <code className="min-w-0 flex-1 select-all break-all rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm text-slate-900">
              {secret}
            </code>
            <CopyButton value={secret} />
          </div>
          {children}
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} className="h-4 w-4 rounded border-slate-300 text-indigo-600" />
            I have saved it
          </label>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn-primary" disabled={!saved} onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

export function DeveloperHeader({ icon, title, description, actions }: { icon: ReactNode; title: string; description: string; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="flex items-center gap-2 text-xl font-extrabold text-slate-900 lg:font-bold lg:text-slate-800">
          {icon}
          {title}
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">{description}</p>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function CodeBlock({ code, label }: { code: string; label?: string }) {
  return (
    <div className="overflow-hidden rounded-md border border-slate-800 bg-slate-900">
      <div className="flex items-center justify-between border-b border-slate-700 px-3 py-1.5">
        <span className="text-xs font-semibold text-slate-400">{label || ''}</span>
        <CopyButton value={code} className="inline-flex items-center gap-1.5 rounded px-2 py-1 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white" />
      </div>
      <pre className="overflow-x-auto p-3 text-[13px] leading-relaxed text-slate-100"><code>{code}</code></pre>
    </div>
  );
}

export function StateBadge({ tone, children }: { tone: 'green' | 'amber' | 'red' | 'slate'; children: ReactNode }) {
  const styles = {
    green: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    amber: 'border-amber-200 bg-amber-50 text-amber-800',
    red: 'border-rose-200 bg-rose-50 text-rose-700',
    slate: 'border-slate-200 bg-slate-100 text-slate-600',
  }[tone];
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${styles}`}>{children}</span>;
}
