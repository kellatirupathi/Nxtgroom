import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** The look of every select inside a filter panel. */
export const FILTER_SELECT = 'field-input h-9';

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
        className="absolute left-0 top-full z-[61] mt-1.5 filter-panel w-[min(23rem,calc(100vw-2rem))]"
      >
        <div className="filter-header">
          <h3 id={titleId} className="filter-title">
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
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="filter-body max-h-[min(30rem,calc(100dvh-16rem))]">{children}</div>

        <div className="filter-footer">
          <button
            type="button"
            onClick={onClearAll}
            className="btn-ghost h-9"
          >
            Clear all
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-primary h-9"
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
      <span className="filter-label">{label}</span>
      {children}
    </Wrapper>
  );
}
