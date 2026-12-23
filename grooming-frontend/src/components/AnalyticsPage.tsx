import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronsLeft, ChevronsRight, ChevronUp, Download, Loader2, Maximize2, Minimize2, Search, X } from 'lucide-react';
import { apiFetch } from '../api';
import { readQueryParam, writeQueryParams } from '../routes';
import { localDateValue, rangeForPreset, type DatePreset, type DateRange } from '../attendanceFilters';
import { saveCsvFile } from '../attendanceExport';
import { canDo } from '../lib/pageAccess';
import DateRangeFilter from './DateRangeFilter';
import PageActionsMenu from './PageActionsMenu';
import TablePagination from './TablePagination';
import {
  ANALYTICS_EXPORT_LIMIT,
  ANALYTICS_PAGE_SIZES,
  CHART_LEVELS,
  FILTER_KEYS,
  FORM_SOURCE_LABELS,
  FORM_STATUS_LABELS,
  GENDER_LABELS,
  RESULT_LABELS,
  analyticsPath,
  checkinCsv,
  dayLabel,
  defaultLevel,
  formCsv,
  groupSeries,
  roleName,
  timeLabel,
  type AnalyticsData,
  type AnalyticsQuery,
  type AnalyticsSource,
  type ChartLevel,
  type CheckinAnalytics,
  type CheckinRow,
  type FormAnalytics,
  type FormRow,
  type Option,
} from '../lib/analytics';

const SOURCES: { value: AnalyticsSource; label: string }[] = [
  { value: 'checkins', label: 'Check-ins' },
  { value: 'forms', label: 'Daily forms' },
];

const LEVEL_NAMES: Record<ChartLevel, string> = { month: 'Month wise', week: 'Week wise', date: 'Date wise' };

// The longest range the server answers, used for "All time".
const ALL_TIME_DAYS = 366;

// The page opens on every record, as Daily Records' "All time" does.
const DEFAULT_PRESET: DatePreset = 'all_time';

interface Series {
  key: string;
  label: string;
  color: string;
}

const CHECKIN_SERIES: Series[] = [
  { key: 'compliant', label: 'Compliant', color: '#059669' },
  { key: 'non_compliant', label: 'Non-compliant', color: '#e11d48' },
  { key: 'other', label: 'Other', color: '#94a3b8' },
];

const FORM_SERIES: Series[] = [
  { key: 'yes', label: 'Sent', color: '#059669' },
  { key: 'no', label: 'Said "No"', color: '#94a3b8' },
  { key: 'missing', label: 'Not submitted', color: '#e11d48' },
];

const SELECT = 'h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-700 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20';

function shiftDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function rangeFor(preset: DatePreset, range: DateRange, today: string): DateRange {
  if (preset === 'all_time') return { from: shiftDays(today, -(ALL_TIME_DAYS - 1)), to: today };
  return range;
}

function initialSource(): AnalyticsSource {
  return readQueryParam('source') === 'forms' ? 'forms' : 'checkins';
}

function initialFilters(source: AnalyticsSource): Record<string, string> {
  return Object.fromEntries(FILTER_KEYS[source].map((key) => [key, readQueryParam(key)]));
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</span>
      {children}
    </label>
  );
}

function Choice({ label, value, onChange, options, all }: { label: string; value: string; onChange: (value: string) => void; options: Option[]; all: string }) {
  return (
    <Field label={label}>
      <select value={value} onChange={(event) => onChange(event.target.value)} className={SELECT}>
        <option value="">{all}</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </Field>
  );
}

const asOptions = (values: readonly string[], label: (value: string) => string = (value) => value): Option[] =>
  values.map((value) => ({ value, label: label(value) }));
const fromLabels = (labels: Record<string, string>): Option[] => Object.entries(labels).map(([value, label]) => ({ value, label }));

function Filters({ source, data, filters, setFilter }: {
  source: AnalyticsSource;
  data: AnalyticsData | null;
  filters: Record<string, string>;
  setFilter: (key: string, value: string) => void;
}) {
  const institutes = data?.options.institutes || [];
  if (source === 'checkins') {
    const options = (data as CheckinAnalytics | null)?.options;
    return (
      <>
        <Choice label="Institute" value={filters.institute} onChange={(value) => setFilter('institute', value)} options={institutes} all="All institutes" />
        <Choice label="Role" value={filters.role} onChange={(value) => setFilter('role', value)} options={asOptions(options?.roles || [], roleName)} all="All roles" />
        <Choice label="Instructor category" value={filters.category} onChange={(value) => setFilter('category', value)} options={asOptions(options?.categories || [])} all="All categories" />
        <Choice label="Gender" value={filters.gender} onChange={(value) => setFilter('gender', value)} options={fromLabels(GENDER_LABELS)} all="All" />
        <Choice label="Result" value={filters.result} onChange={(value) => setFilter('result', value)} options={fromLabels(RESULT_LABELS)} all="All results" />
        <Choice label="Failed checkpoint" value={filters.checkpoint} onChange={(value) => setFilter('checkpoint', value)} options={asOptions(options?.checkpoints || [])} all="Any checkpoint" />
      </>
    );
  }
  const options = (data as FormAnalytics | null)?.options;
  return (
    <>
      <Choice label="Institute" value={filters.institute} onChange={(value) => setFilter('institute', value)} options={institutes} all="All institutes" />
      <Choice label="Form status" value={filters.status} onChange={(value) => setFilter('status', value)} options={fromLabels(FORM_STATUS_LABELS)} all="All" />
      <Choice label="Reason" value={filters.reason} onChange={(value) => setFilter('reason', value)} options={options?.reasons || []} all="Any reason" />
      <Choice label="Photos" value={filters.photos} onChange={(value) => setFilter('photos', value)} options={[{ value: 'with', label: 'With photos' }, { value: 'without', label: 'Without photos' }]} all="All" />
      <Choice label="Source" value={filters.source} onChange={(value) => setFilter('source', value)} options={fromLabels(FORM_SOURCE_LABELS)} all="All" />
    </>
  );
}

function Summary({ data }: { data: AnalyticsData }) {
  const items: [string, string][] = data.source === 'checkins'
    ? [
        ['Check-ins', String(data.summary.check_ins)],
        ['Instructors', String(data.summary.instructors)],
        ['Institutes', String(data.summary.institutes)],
        ['Compliant', String(data.summary.compliant)],
        ['Non-compliant', String(data.summary.non_compliant)],
        ['Compliance', data.summary.compliance_percent == null ? '—' : `${data.summary.compliance_percent}%`],
      ]
    : [
        ['Forms due', String(data.summary.due)],
        ['Sent', String(data.summary.sent)],
        ['Said "No"', String(data.summary.said_no)],
        ['Not submitted', String(data.summary.missing)],
        ['Submission rate', data.summary.rate == null ? '—' : `${data.summary.rate}%`],
        ['Photos', String(data.summary.photos)],
      ];
  return (
    <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-xl border border-slate-200 bg-slate-200 sm:grid-cols-6">
      {items.map(([label, value]) => (
        <div key={label} className="bg-white px-3 py-2.5">
          <dt className="text-xs font-medium text-slate-500">{label}</dt>
          <dd className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Chart({ data, level, setLevel, allTime }: { data: AnalyticsData; level: ChartLevel; setLevel: (level: ChartLevel) => void; allTime: boolean }) {
  const series = data.source === 'checkins' ? CHECKIN_SERIES : FORM_SERIES;
  const keys = series.map((item) => item.key);
  const buckets = useMemo(() => {
    const grouped = groupSeries<{ day: string }>(data.series, level, (data.source === 'checkins' ? CHECKIN_SERIES : FORM_SERIES).map((item) => item.key));
    if (!allTime) return grouped;
    // "All time" starts at the first record, not a year of empty bars before it.
    const first = grouped.findIndex((bucket) => Object.values(bucket.values).some(Boolean));
    return first < 0 ? [] : grouped.slice(first);
  }, [data.series, data.source, level, allTime]);
  const [hovered, setHovered] = useState<number | null>(null);
  const totals = buckets.map((bucket) => keys.reduce((sum, key) => sum + bucket.values[key], 0));
  const max = Math.max(1, ...totals);
  const index = CHART_LEVELS.indexOf(level);
  const what = data.source === 'checkins' ? 'check-ins' : 'daily forms';
  const ticks = [1, 0.75, 0.5, 0.25, 0].map((share) => Math.round(max * share));

  return (
    <section aria-labelledby="analytics-chart-title" className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 id="analytics-chart-title" className="text-sm font-bold text-slate-900">{LEVEL_NAMES[level]} {what}</h2>
          <div className="flex overflow-hidden rounded-md border border-slate-300">
            <button
              type="button"
              disabled={index === 0}
              onClick={() => setLevel(CHART_LEVELS[index - 1])}
              aria-label="Group by a longer period"
              title="Longer period (week → month)"
              className="flex h-7 w-7 items-center justify-center text-slate-600 enabled:hover:bg-slate-100 disabled:opacity-40"
            >
              <ArrowUp size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={index === CHART_LEVELS.length - 1}
              onClick={() => setLevel(CHART_LEVELS[index + 1])}
              aria-label="Group by a shorter period"
              title="Shorter period (week → date)"
              className="flex h-7 w-7 items-center justify-center border-l border-slate-300 text-slate-600 enabled:hover:bg-slate-100 disabled:opacity-40"
            >
              <ArrowDown size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
        <ul className="flex flex-wrap gap-3 text-xs font-medium text-slate-600" aria-label="Legend">
          {series.map((item) => (
            <li key={item.key} className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: item.color }} aria-hidden="true" />
              {item.label}
            </li>
          ))}
        </ul>
      </div>

      {buckets.length === 0 ? (
        <p className="py-16 text-center text-sm text-slate-500">No {what} in this range.</p>
      ) : (
        <div className="mt-4 flex gap-2">
          <div className="flex h-56 flex-col justify-between pb-6 text-right text-[11px] tabular-nums text-slate-400" aria-hidden="true">
            {ticks.map((tick, position) => <span key={position} className="-translate-y-1/2 leading-none first:translate-y-0 last:translate-y-0">{tick}</span>)}
          </div>
          <div className="relative min-w-0 flex-1">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-50 border-b border-slate-300" aria-hidden="true">
              {[0, 1, 2, 3].map((line) => <div key={line} className="absolute inset-x-0 border-t border-slate-100" style={{ top: `${line * 25}%` }} />)}
            </div>
            <div className="flex h-56 items-stretch gap-0.5 overflow-x-auto">
              {buckets.map((bucket, position) => (
                <button
                  key={bucket.bucket}
                  type="button"
                  onMouseEnter={() => setHovered(position)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(position)}
                  onBlur={() => setHovered(null)}
                  aria-label={`${bucket.label}: ${series.map((item) => `${bucket.values[item.key]} ${item.label}`).join(', ')}`}
                  className="group relative flex min-w-4 flex-1 flex-col items-center focus:outline-none"
                >
                  <div className="flex h-50 w-full max-w-12 flex-col justify-end gap-0.5 rounded-sm group-hover:bg-slate-50 group-focus-visible:ring-2 group-focus-visible:ring-indigo-500">
                    {[...series].reverse().map((item) => {
                      const value = bucket.values[item.key];
                      if (!value) return null;
                      return <div key={item.key} className="w-full first:rounded-t" style={{ height: `${(value / max) * 100}%`, backgroundColor: item.color }} />;
                    })}
                  </div>
                  <span className="mt-1.5 w-full truncate text-center text-[11px] text-slate-500">
                    {level === 'week' ? bucket.label.replace('Week of ', '') : bucket.label}
                  </span>
                  {hovered === position && (
                    <span role="tooltip" className="pointer-events-none absolute bottom-full z-10 mb-1 w-max min-w-36 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs shadow-lg">
                      <span className="block font-semibold text-slate-900">{bucket.label}</span>
                      {series.map((item) => (
                        <span key={item.key} className="mt-1 flex items-center justify-between gap-4 text-slate-600">
                          <span className="flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: item.color }} aria-hidden="true" />
                            {item.label}
                          </span>
                          <span className="font-semibold tabular-nums text-slate-900">{bucket.values[item.key]}</span>
                        </span>
                      ))}
                      <span className="mt-1 flex justify-between gap-4 border-t border-slate-100 pt-1 font-semibold text-slate-900">
                        Total <span className="tabular-nums">{totals[position]}</span>
                      </span>
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

interface Column<T> {
  key: string;
  label: string;
  sort?: string;
  /** Extra classes for the column's cells, such as a minimum width. */
  width?: string;
  cell: (row: T) => ReactNode;
}

const RESULT_TONE: Record<string, string> = {
  compliant: 'bg-emerald-50 text-emerald-700',
  non_compliant: 'bg-rose-50 text-rose-700',
};

const STATUS_TONE: Record<string, string> = {
  yes: 'bg-emerald-50 text-emerald-700',
  no: 'bg-slate-100 text-slate-700',
  missing: 'bg-rose-50 text-rose-700',
};

const badge = (tone: string | undefined, text: string) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${tone || 'bg-slate-100 text-slate-600'}`}>{text}</span>
);

const DATE_WIDTH = 'min-w-32 whitespace-nowrap';
const TIME_WIDTH = 'whitespace-nowrap';

const CHECKIN_COLUMNS: Column<CheckinRow>[] = [
  { key: 'day', label: 'Date', sort: 'day', width: DATE_WIDTH, cell: (row) => dayLabel(row.day) },
  { key: 'instructor', label: 'Instructor', sort: 'instructor', cell: (row) => <><span className="font-semibold text-slate-900">{row.instructor}</span>{row.employee_id && <span className="block text-xs text-slate-500">{row.employee_id}</span>}</> },
  { key: 'institute', label: 'Institute', sort: 'institute', cell: (row) => row.institute },
  { key: 'role', label: 'Role', sort: 'role', cell: (row) => roleName(row.role) },
  { key: 'category', label: 'Category', cell: (row) => row.category },
  { key: 'gender', label: 'Gender', cell: (row) => GENDER_LABELS[row.gender] || '' },
  { key: 'check_in', label: 'Check-in', sort: 'check_in', width: TIME_WIDTH, cell: (row) => timeLabel(row.check_in) },
  { key: 'check_out', label: 'Check-out', width: TIME_WIDTH, cell: (row) => timeLabel(row.check_out) },
  { key: 'result', label: 'Result', sort: 'result', cell: (row) => badge(RESULT_TONE[row.result], RESULT_LABELS[row.result] || row.result) },
  { key: 'failed', label: 'Failed checkpoints', cell: (row) => row.failed_checkpoints.join(', ') },
];

const FORM_COLUMNS: Column<FormRow>[] = [
  { key: 'day', label: 'Date', sort: 'day', width: DATE_WIDTH, cell: (row) => dayLabel(row.day) },
  { key: 'institute', label: 'Institute', sort: 'institute', cell: (row) => <span className="font-semibold text-slate-900">{row.institute}</span> },
  { key: 'status', label: 'Status', sort: 'status', cell: (row) => badge(STATUS_TONE[row.status], FORM_STATUS_LABELS[row.status]) },
  { key: 'reason', label: 'Reason', cell: (row) => row.reason },
  { key: 'photos', label: 'Photos', sort: 'photos', cell: (row) => (row.status === 'missing' ? '' : row.photos) },
  { key: 'submitted_by', label: 'Submitted by', sort: 'submitted_by', cell: (row) => row.submitted_by },
  { key: 'source', label: 'Source', cell: (row) => FORM_SOURCE_LABELS[row.source] || '' },
  { key: 'submitted_at', label: 'Submitted at', width: TIME_WIDTH, cell: (row) => timeLabel(row.submitted_at) },
];

function DetailsTable({ data, sort, dir, onSort, page, pageSize, setPage, setPageSize, loading }: {
  data: AnalyticsData;
  sort: string;
  dir: 'asc' | 'desc';
  onSort: (key: string) => void;
  page: number;
  pageSize: number;
  setPage: (page: number) => void;
  setPageSize: (size: number) => void;
  loading: boolean;
}) {
  const [full, setFull] = useState(false);
  const columns = (data.source === 'checkins' ? CHECKIN_COLUMNS : FORM_COLUMNS) as Column<CheckinRow | FormRow>[];
  const rows = data.rows as (CheckinRow | FormRow)[];
  const activeSort = sort || (data.source === 'checkins' ? 'check_in' : 'day');

  useEffect(() => {
    if (!full) return undefined;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setFull(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [full]);

  return (
    <section
      aria-labelledby="analytics-table-title"
      className={full ? 'fixed inset-0 z-50 flex flex-col bg-white' : 'flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white'}
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <h2 id="analytics-table-title" className="flex items-center gap-2 text-sm font-bold text-slate-900">
          Record-wise details
          {loading && <Loader2 size={14} className="animate-spin text-slate-400" aria-label="Loading" />}
        </h2>
        <button
          type="button"
          onClick={() => setFull((value) => !value)}
          aria-label={full ? 'Exit full screen' : 'Full screen'}
          className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700"
        >
          {full ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
        </button>
      </div>
      <div className={`overflow-auto ${full ? 'flex-1' : 'max-h-[560px]'}`}>
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="sticky top-0 z-[1] bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" className={`whitespace-nowrap px-4 py-2.5 ${column.width || ''}`} aria-sort={column.sort === activeSort ? (dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                  {column.sort ? (
                    <button type="button" onClick={() => onSort(column.sort as string)} className="inline-flex items-center gap-1 uppercase hover:text-slate-800">
                      {column.label}
                      {column.sort === activeSort && (dir === 'asc' ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />)}
                    </button>
                  ) : column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-slate-700">
            {rows.length === 0 ? (
              <tr><td colSpan={columns.length} className="px-4 py-12 text-center text-slate-500">No records match these filters.</td></tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="hover:bg-slate-50">
                {columns.map((column) => <td key={column.key} className={`px-4 py-2.5 align-top ${column.width || ''}`}>{column.cell(row)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <TablePagination
        page={page}
        pageSize={pageSize}
        total={data.total}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        pageSizes={ANALYTICS_PAGE_SIZES}
        className="border-t border-slate-200"
      />
    </section>
  );
}

export default function AnalyticsPage() {
  const today = localDateValue();
  const [source, setSourceState] = useState<AnalyticsSource>(initialSource);
  const [filters, setFilters] = useState<Record<string, string>>(() => initialFilters(initialSource()));
  const [preset, setPreset] = useState<DatePreset>(() => (readQueryParam('from') ? 'custom' : DEFAULT_PRESET));
  const [range, setRange] = useState<DateRange>(() => {
    const from = readQueryParam('from');
    const to = readQueryParam('to');
    return from ? { from, to: to || today } : rangeForPreset(DEFAULT_PRESET, today);
  });
  const [search, setSearch] = useState(() => readQueryParam('q'));
  const [query, setQuery] = useState(search);
  const [sort, setSort] = useState('');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [showFilters, setShowFilters] = useState(false);
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState(false);
  const dates = rangeFor(preset, range, today);
  const [level, setLevel] = useState<ChartLevel>(() => defaultLevel(dates.from, dates.to));

  // Searching waits until typing stops.
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(search); setPage(1); }, 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  const request: AnalyticsQuery = { source, from: dates.from, to: dates.to, filters, q: query, sort, dir, page, pageSize };
  const path = dates.from && dates.to ? analyticsPath(request) : '';

  useEffect(() => {
    if (!path) return undefined;
    let current = true;
    setLoading(true);
    apiFetch<AnalyticsData>(path)
      .then((result) => { if (current) { setData(result); setError(''); } })
      .catch((reason: unknown) => { if (current) setError(reason instanceof Error ? reason.message : 'Could not load analytics.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [path]);

  // The filters stay in the address, so a link opens the same view.
  useEffect(() => {
    const all = new Set([...FILTER_KEYS.checkins, ...FILTER_KEYS.forms]);
    writeQueryParams({
      source: source === 'checkins' ? null : source,
      from: preset === DEFAULT_PRESET ? null : dates.from,
      to: preset === DEFAULT_PRESET ? null : dates.to,
      q: query.trim() || null,
      ...Object.fromEntries([...all].map((key) => [key, FILTER_KEYS[source].includes(key) ? filters[key] || null : null])),
    });
  }, [source, preset, dates.from, dates.to, query, filters]);

  const setSource = (next: AnalyticsSource) => {
    if (next === source) return;
    setSourceState(next);
    setFilters(Object.fromEntries(FILTER_KEYS[next].map((key) => [key, ''])));
    setSort('');
    setDir('desc');
    setPage(1);
    setData(null);
  };

  const setFilter = (key: string, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  };

  const activeCount = FILTER_KEYS[source].filter((key) => filters[key]).length + (query.trim() ? 1 : 0) + (preset === DEFAULT_PRESET ? 0 : 1);

  const clearAll = () => {
    setFilters(Object.fromEntries(FILTER_KEYS[source].map((key) => [key, ''])));
    setSearch('');
    setQuery('');
    setPreset(DEFAULT_PRESET);
    const next = rangeForPreset(DEFAULT_PRESET, today);
    setRange(next);
    const shown = rangeFor(DEFAULT_PRESET, next, today);
    setLevel(defaultLevel(shown.from, shown.to));
    setPage(1);
  };

  const onSort = (key: string) => {
    const activeSort = sort || (source === 'checkins' ? 'check_in' : 'day');
    if (key === activeSort) setDir((current) => (current === 'asc' ? 'desc' : 'asc'));
    else { setSort(key); setDir(key === 'day' || key === 'check_in' || key === 'photos' ? 'desc' : 'asc'); }
    setPage(1);
  };

  const download = async () => {
    setExporting(true);
    try {
      const all = await apiFetch<AnalyticsData>(analyticsPath({ ...request, page: 1, pageSize: ANALYTICS_EXPORT_LIMIT }));
      const csv = all.source === 'checkins' ? checkinCsv(all.rows) : formCsv(all.rows);
      await saveCsvFile(`nxttrack-${source}-${dates.from}-to-${dates.to}.csv`, csv);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not download the CSV.');
    } finally {
      setExporting(false);
    }
  };

  const tooMany = data && data.total > ANALYTICS_EXPORT_LIMIT;

  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Analytics</h1>
          <p className="text-sm text-slate-500">Check-ins and daily forms over time, with every record behind the numbers.</p>
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Data source" className="flex rounded-lg border border-slate-300 bg-white p-0.5">
            {SOURCES.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={source === item.value}
                onClick={() => setSource(item.value)}
                className={`rounded-md px-3 py-1.5 text-sm font-semibold transition-colors ${source === item.value ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
          <PageActionsMenu
            label="Analytics actions"
            actions={[
              {
                key: 'export',
                label: exporting ? 'Preparing CSV…' : 'Download CSV',
                hint: tooMany ? `The first ${ANALYTICS_EXPORT_LIMIT} of ${data?.total} records; narrow the filters for the rest` : 'Every record that matches these filters',
                icon: Download,
                disabled: exporting || !data?.total,
                onSelect: download,
              },
            ].filter(() => canDo('analytics', 'export'))}
          />
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">
          {error}
          <button type="button" onClick={() => setError('')} aria-label="Dismiss" className="text-rose-500 hover:text-rose-700"><X size={16} aria-hidden="true" /></button>
        </div>
      )}

      <div className="flex flex-col gap-4 lg:flex-row lg:items-stretch">
        {!showFilters && (
          <button
            type="button"
            onClick={() => setShowFilters(true)}
            aria-expanded={false}
            aria-label={activeCount ? `Show filters, ${activeCount} active` : 'Show filters'}
            title="Show filters"
            className="flex shrink-0 items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-slate-500 hover:bg-slate-50 hover:text-slate-800 lg:w-12 lg:flex-col lg:justify-start lg:px-0 lg:py-4"
          >
            <ChevronsRight size={18} aria-hidden="true" />
            <span className="text-sm font-medium lg:[writing-mode:vertical-rl]">Filters</span>
            {activeCount > 0 && <span className="rounded-full bg-indigo-600 px-1.5 text-[11px] font-bold text-white">{activeCount}</span>}
          </button>
        )}

        {showFilters && (
          <aside aria-label="Filters" className="flex w-full shrink-0 flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:w-72">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">Filters</h2>
              <div className="flex items-center gap-2">
                {activeCount > 0 && <button type="button" onClick={clearAll} className="text-xs font-semibold text-indigo-600 hover:text-indigo-800">Clear all</button>}
                <button
                  type="button"
                  onClick={() => setShowFilters(false)}
                  aria-expanded
                  aria-label="Hide filters"
                  title="Hide filters"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                >
                  <ChevronsLeft size={18} aria-hidden="true" />
                </button>
              </div>
            </div>
            <Field label="Search">
              <span className="relative block">
                <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={source === 'checkins' ? 'Name, employee ID, institute' : 'Institute, submitted by, reason'}
                  className={`${SELECT} pl-8`}
                />
              </span>
            </Field>
            <div>
              <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">Date</span>
              <DateRangeFilter
                preset={preset}
                range={range}
                today={today}
                onChange={(nextPreset, nextRange) => {
                  setPreset(nextPreset);
                  setRange(nextRange);
                  const next = rangeFor(nextPreset, nextRange, today);
                  setLevel(defaultLevel(next.from, next.to));
                  setPage(1);
                }}
                fullWidth
              />
              {preset === 'all_time' && <p className="mt-1 text-xs text-slate-500">Shows the last {ALL_TIME_DAYS} days, the longest range.</p>}
            </div>
            <Filters source={source} data={data} filters={filters} setFilter={setFilter} />
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {!data ? (
            <div className="flex items-center justify-center rounded-xl border border-slate-200 bg-white py-24 text-sm text-slate-500">
              {loading ? <><Loader2 size={18} className="mr-2 animate-spin" aria-hidden="true" />Loading analytics…</> : 'No data.'}
            </div>
          ) : (
            <>
              <Summary data={data} />
              <Chart data={data} level={level} setLevel={setLevel} allTime={preset === 'all_time'} />
              <DetailsTable
                data={data}
                sort={sort}
                dir={dir}
                onSort={onSort}
                page={page}
                pageSize={pageSize}
                setPage={setPage}
                setPageSize={(size) => { setPageSize(size); setPage(1); }}
                loading={loading}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
