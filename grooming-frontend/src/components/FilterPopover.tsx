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
 * The Filters panel that opens from the right edge of the screen, full
 * height (full width on a phone). On a computer it starts below the top bar
 * (h-14), leaving the bar uncovered and undimmed. A click outside or Escape closes it; the
 * date menu inside opens above it (z-[200]), so picking a date keeps it open.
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
        className="fixed inset-0 z-[60] h-full w-full cursor-default bg-slate-900/30 lg:top-14 lg:h-auto"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="fixed inset-y-0 right-0 z-[61] lg:top-14 filter-panel w-full rounded-none border-y-0 border-r-0 pt-[var(--inset-top)] pb-[var(--inset-bottom)] sm:w-[34rem]"
      >
        <div className="modal-header py-4 pl-6 pr-4">
          <h3 id={titleId} className="modal-title text-lg font-bold">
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

        <div className="filter-body space-y-4 px-6 py-5">{children}</div>

        <div className="filter-footer bg-white px-6 py-4">
          <button
            type="button"
            onClick={onClearAll}
            className="btn-ghost"
          >
            Clear all
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-primary"
          >
            {applyLabel}
          </button>
        </div>
      </div>
    </>
  );
}

/** One row of a filter panel: the label on the left, the control on the right. */
export function FilterField({ label, children, as = 'label' }: { label: string; children: ReactNode; as?: 'label' | 'div' }) {
  const Wrapper = as;
  return (
    <Wrapper className="grid grid-cols-[8rem_minmax(0,1fr)] items-center gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <span className="text-sm font-medium text-slate-700">{label}</span>
      <div className="min-w-0">{children}</div>
    </Wrapper>
  );
}
