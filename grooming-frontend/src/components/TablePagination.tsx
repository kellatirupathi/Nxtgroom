import { useEffect, useRef, useState, type RefObject } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { PAGE_SIZES, pageSlots, type Paging } from '../lib/pagination';

interface PagingBarProps {
  paging: Paging;
  /** The table or list to bring back to its top after the page or page size changes. */
  scrollRef?: RefObject<HTMLElement | null>;
  className?: string;
  pageSizes?: readonly number[];
  loadingMore?: boolean;
}

/** The pagination bar for a `usePagination` result. */
export function PagingBar({ paging, scrollRef, className, pageSizes, loadingMore }: PagingBarProps) {
  const toTop = () => {
    const element = scrollRef?.current;
    if (!element) return;
    element.scrollTop = 0; // a table that scrolls inside its own box
    if (element.getBoundingClientRect().top < 0) element.scrollIntoView({ block: 'start' });
  };
  return (
    <TablePagination
      page={paging.page}
      pageSize={paging.pageSize}
      total={paging.total}
      onPageChange={(page) => { paging.setPage(page); toTop(); }}
      onPageSizeChange={(size) => { paging.setPageSize(size); toTop(); }}
      className={className}
      pageSizes={pageSizes}
      loadingMore={loadingMore}
    />
  );
}

interface TablePaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  /** Extra classes for the bar, such as a top border inside a table card. */
  className?: string;
  /** Choices in the rows-per-page menu, when the server allows fewer than the default ones. */
  pageSizes?: readonly number[];
  /** True while the rest of the rows are still arriving after the first page. */
  loadingMore?: boolean;
}

export default function TablePagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  className = '',
  pageSizes = PAGE_SIZES,
  loadingMore = false,
}: TablePaginationProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  if (total === 0) return null;

  const first = (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  const arrow = 'flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 disabled:pointer-events-none disabled:opacity-35 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';

  return (
    <div className={`flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 ${className}`}>
      <div className="flex items-center gap-4">
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="flex h-9 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 transition-colors hover:border-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            {pageSize} rows per page
            <ChevronDown size={15} aria-hidden="true" className={`text-slate-500 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
          </button>
          {menuOpen && (
            <div role="menu" aria-label="Rows per page" className="absolute bottom-full left-0 z-30 mb-1.5 w-48 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
              {pageSizes.map((size) => (
                <button
                  key={size}
                  type="button"
                  role="menuitemradio"
                  aria-checked={size === pageSize}
                  onClick={() => {
                    onPageSizeChange(size);
                    setMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between px-3.5 py-2 text-left text-sm transition-colors hover:bg-slate-50 ${size === pageSize ? 'font-semibold text-slate-900' : 'text-slate-700'}`}
                >
                  {size} rows per page
                  {size === pageSize && <Check size={15} aria-hidden="true" className="text-indigo-600" />}
                </button>
              ))}
            </div>
          )}
        </div>
        <p className="text-sm text-slate-500" aria-live="polite">
          Showing {first.toLocaleString()}–{last.toLocaleString()} of {total.toLocaleString()}{loadingMore ? '+' : ''}
          {loadingMore && <span className="text-slate-400"> · loading the rest…</span>}
        </p>
      </div>

      {pageCount > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-1">
          <button type="button" onClick={() => onPageChange(page - 1)} disabled={page <= 1} aria-label="Previous page" className={arrow}>
            <ChevronLeft size={17} aria-hidden="true" />
          </button>
          {pageSlots(page, pageCount).map((slot) => (typeof slot === 'number' ? (
            <button
              key={slot}
              type="button"
              onClick={() => onPageChange(slot)}
              aria-label={`Page ${slot}`}
              aria-current={slot === page ? 'page' : undefined}
              className={`h-9 min-w-9 rounded-lg px-2 text-sm tabular-nums transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                slot === page ? 'bg-indigo-50 font-semibold text-indigo-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              {slot}
            </button>
          ) : (
            <span key={slot} className="flex h-9 w-7 items-center justify-center text-sm text-slate-400" aria-hidden="true">…</span>
          )))}
          <button type="button" onClick={() => onPageChange(page + 1)} disabled={page >= pageCount} aria-label="Next page" className={arrow}>
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        </nav>
      )}
    </div>
  );
}
