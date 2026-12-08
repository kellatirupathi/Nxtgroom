import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** The look of every select inside a filter panel. */
export const FILTER_SELECT =
  'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none transition-colors hover:border-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20';

interface FilterPopoverProps {
  open: boolean;
  onClose: () => void;
  titleId: string;
  /** How many filters are set, shown next to the title. */
  activeCount: number;
  onClearAll: () => void;
  /** The main button's text, such as "Show 12 records". */
  applyLabel: string;
  children: ReactNode;
}

/**
 * The Filters panel that drops down under a page's Filters button. A click
 * outside or Escape closes it; the date menu inside opens above it (z-[200]),
 * so picking a date keeps it open.
 */
export default function FilterPopover({ open, onClose, titleId, activeCount, onClearAll, applyLabel, children }: FilterPopoverProps) {
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <>
      <button
        type="button"
        aria-label="Close filters"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 z-[60] h-full w-full cursor-default bg-slate-900/20 sm:bg-slate-900/[0.06]"
      />
      <div
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        className="absolute left-0 top-full z-[61] mt-2 flex w-[min(25rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_20px_40px_-12px_rgb(15_23_42_/_0.25)]"
      >
        <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-3.5">
          <h3 id={titleId} className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
            Filters
            {activeCount > 0 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-indigo-600 px-1.5 text-[11px] font-bold text-white">{activeCount}</span>
            )}
          </h3>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close filters"
            className="-mr-1 flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[min(30rem,calc(100dvh-16rem))] space-y-4 overflow-y-auto px-4 pb-4 pt-2">{children}</div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-4 py-3">
          <button
            type="button"
            onClick={onClearAll}
            className="h-10 rounded-lg px-3 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-200/60 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            Clear all
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2"
          >
            {applyLabel}
          </button>
        </div>
      </div>
    </>
  );
}

/** One labelled field in a filter panel. */
export function FilterField({ label, children, as = 'label' }: { label: string; children: ReactNode; as?: 'label' | 'div' }) {
  const Wrapper = as;
  return (
    <Wrapper className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-slate-600">{label}</span>
      {children}
    </Wrapper>
  );
}
