import { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export interface PageAction {
  key: string;
  label: string;
  /** One short line under the label. */
  hint: string;
  icon: LucideIcon;
  disabled?: boolean;
  onSelect: () => void;
}

interface PageActionsMenuProps {
  /** What the button is for, read out by screen readers: "Instructor actions". */
  label: string;
  actions: ReadonlyArray<PageAction>;
  /** Bigger button for phones. */
  large?: boolean;
}

const ROW = 'flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left transition-colors focus:outline-none focus-visible:bg-slate-100 enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50';

/** The ⋯ button at the top right of a page, holding its Add, Import and Export actions. */
export default function PageActionsMenu({ label, actions, large = false }: PageActionsMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Nothing this account may do here (the super admin switched it all off).
  if (actions.length === 0) return null;

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={actions.map((action) => action.label).join(', ')}
        className={`flex items-center justify-center border border-slate-300 bg-white text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 aria-expanded:bg-slate-100 ${
          large ? 'h-11 w-11 rounded-xl' : 'h-10 w-10 rounded-md'
        }`}
      >
        <MoreHorizontal size={20} aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={label}
          className="absolute right-0 top-full z-50 mt-2 w-72 overflow-hidden rounded-lg border border-slate-200 bg-white p-1.5 shadow-[0_20px_40px_-12px_rgb(15_23_42_/_0.25)]"
        >
          {actions.map(({ key, label: text, hint, icon: Icon, disabled, onSelect }) => (
            <button
              key={key}
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                setOpen(false);
                onSelect();
              }}
              className={ROW}
            >
              <Icon size={18} className="mt-0.5 shrink-0 text-indigo-600" aria-hidden="true" />
              <span>
                <span className="block text-sm font-semibold text-slate-800">{text}</span>
                <span className="block text-xs text-slate-500">{hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
