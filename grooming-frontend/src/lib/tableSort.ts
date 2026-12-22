// Column sorting shared by the data tables. Clicking a column name cycles:
// top to bottom (A to Z, low to high), then bottom to top, then back to the
// order the table started in.

export type SortDirection = 'asc' | 'desc';

export interface ColumnSort {
  key: string;
  direction: SortDirection;
}

/**
 * The sort after a click on `key`. `start` is the table's starting order
 * (null when it starts unsorted); the third click goes back to it.
 */
export function nextColumnSort<S extends ColumnSort | null>(current: ColumnSort | null, key: string, start: S = null as S): ColumnSort | S {
  const atStart = !current || (start !== null && current.key === start.key && current.direction === start.direction);
  if (atStart || current.key !== key) {
    // The table already starts in this column's top-to-bottom order, so go on to the next step.
    if (start !== null && start.key === key && start.direction === 'asc') return { key, direction: 'desc' };
    return { key, direction: 'asc' };
  }
  if (current.direction === 'asc') return { key, direction: 'desc' };
  return start;
}

export type SortValue = string | number | null | undefined;

function isMissing(value: SortValue): boolean {
  return value === null || value === undefined || value === '';
}

// Empty values always go last, whichever way the column is sorted.
export function sortRows<T>(rows: readonly T[], sort: ColumnSort | null, valueOf: (row: T, key: string) => SortValue): T[] {
  if (!sort) return [...rows];
  const sign = sort.direction === 'asc' ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: valueOf(row, sort.key) }))
    .sort((left, right) => {
      const leftMissing = isMissing(left.value);
      const rightMissing = isMissing(right.value);
      if (leftMissing || rightMissing) {
        if (leftMissing && rightMissing) return left.index - right.index;
        return leftMissing ? 1 : -1;
      }
      const compared = typeof left.value === 'number' && typeof right.value === 'number'
        ? left.value - right.value
        : String(left.value).localeCompare(String(right.value), undefined, { numeric: true, sensitivity: 'base' });
      return compared * sign || left.index - right.index;
    })
    .map(({ row }) => row);
}

export function timeValue(value: unknown): number | null {
  if (!value) return null;
  const time = new Date(value as string).getTime();
  return Number.isNaN(time) ? null : time;
}

export function textMatches(value: unknown, term: string): boolean {
  const needle = term.trim().toLowerCase();
  return !needle || String(value ?? '').toLowerCase().includes(needle);
}

export function uniqueValues(values: readonly unknown[]): string[] {
  return [...new Set(values.map((value) => String(value ?? '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}
