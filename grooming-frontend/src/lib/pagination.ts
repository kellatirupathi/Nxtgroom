import { useEffect, useMemo, useState } from 'react';

export const PAGE_SIZES = [50, 100, 200, 500] as const;
const DEFAULT_PAGE_SIZE = 50;
/** How many rows a list asks the server for first, so one full page shows while the rest load. */
export const FIRST_PAGE_SIZE = DEFAULT_PAGE_SIZE;

/**
 * One page of `rows`. The page goes back to 1 whenever `resetKey` changes (new
 * filters, search, sort or dates), but not when the same rows are simply
 * reloaded, and it never points past the last page.
 */
export function usePagination<T>(rows: readonly T[], resetKey: string) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));

  useEffect(() => { setPage(1); }, [resetKey]);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  const current = Math.min(page, pageCount);
  const pageRows = useMemo(() => rows.slice((current - 1) * pageSize, current * pageSize), [rows, current, pageSize]);

  return {
    page: current,
    pageSize,
    pageRows,
    total: rows.length,
    setPage,
    setPageSize: (size: number) => {
      setPageSize(size);
      setPage(1);
    },
  };
}

export type Paging = Pick<ReturnType<typeof usePagination>, 'page' | 'pageSize' | 'total' | 'setPage' | 'setPageSize'>;

export type PageSlot = number | 'gap-start' | 'gap-end';

// At most seven slots: 1 2 3 4 5 … 20, or 1 … 9 10 11 … 20, or 1 … 16 17 18 19 20.
export function pageSlots(page: number, pageCount: number): PageSlot[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, index) => index + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, 'gap-end', pageCount];
  if (page >= pageCount - 3) return [1, 'gap-start', pageCount - 4, pageCount - 3, pageCount - 2, pageCount - 1, pageCount];
  return [1, 'gap-start', page - 1, page, page + 1, 'gap-end', pageCount];
}
