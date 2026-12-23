import { useMemo, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CircleX,
  ClipboardCheck,
  ClipboardList,
  Search,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { formatCount, formatPercent, shortDayLabel, tooltipDayLabel } from '../dashboardFormat';
import {
  formDayTotals,
  formRate,
  formTotals,
  sortInstituteBoard,
  todayForm,
  type InstituteBoardRow,
  type InstituteMetric,
} from '../dashboardForms';
import type { DashboardFormDay, DashboardInstituteToday } from '../types';

const CARD = 'rounded-lg border border-slate-200 bg-white shadow-sm';
// Status colours of a day's form, always shown with a label or legend.
const COLOR_SENT = '#059669';
const COLOR_NO = '#94a3b8';
const COLOR_MISSING = '#e11d48';

function Tile({
  label,
  icon: Icon,
  iconClass,
  tone = 'default',
  children,
}: {
  label: string;
  icon: LucideIcon;
  iconClass: string;
  tone?: 'default' | 'alert';
  children: ReactNode;
}) {
  const frame = tone === 'alert' ? 'border-rose-200 bg-rose-50/60' : 'border-slate-200 bg-white';
  return (
    <div className={`rounded-lg border p-4 shadow-sm ${frame}`}>
      <div className={`flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wider ${tone === 'alert' ? 'text-rose-700' : 'text-slate-500'}`}>
        {label}
        <Icon size={16} aria-hidden="true" className={iconClass} />
      </div>
      {children}
    </div>
  );
}

// Today's two daily-form tiles; the Dashboard puts them in one grid with the attendance tiles.
export function FormKpis({ rows, onShowMissing }: { rows: DashboardInstituteToday[]; onShowMissing: () => void }) {
  const totals = formTotals(rows, 1);
  const reasons = totals.reasons.map((row) => `${row.reason} ${row.count}`).join(', ');
  return (
    <>
      <Tile label="Forms submitted today" icon={ClipboardCheck} iconClass="text-emerald-600">
        <div className="mt-2 flex items-baseline gap-1 tabular-nums">
          <span className="text-2xl font-extrabold text-slate-800">{formatCount(totals.submitted)}</span>
          <span className="text-sm font-semibold text-slate-400">/ {formatCount(totals.expected)}</span>
        </div>
        <div className="mt-2 h-1.5 rounded-full bg-slate-100" aria-hidden="true">
          <div className="h-1.5 rounded-full bg-emerald-600" style={{ width: `${Math.min(100, totals.rate ?? 0)}%` }} />
        </div>
        <p className="mt-2 text-xs text-slate-500 tabular-nums">{formatPercent(totals.rate)} of institutes due today</p>
        <p className="mt-1 truncate text-xs text-slate-500 tabular-nums" title={reasons || undefined}>
          {formatCount(totals.photos)} photo{totals.photos === 1 ? '' : 's'} · {formatCount(totals.no)} said &quot;No&quot;{reasons ? ` (${reasons})` : ''}
        </p>
      </Tile>

      <Tile label="Forms not submitted" icon={CircleX} iconClass="text-rose-600" tone={totals.missing ? 'alert' : 'default'}>
        <div className={`mt-2 text-2xl font-extrabold tabular-nums ${totals.missing ? 'text-rose-800' : 'text-slate-800'}`}>{formatCount(totals.missing)}</div>
        <p className={`mt-2 text-xs tabular-nums ${totals.missing ? 'text-rose-700' : 'text-slate-500'}`}>
          {totals.missing ? `institute${totals.missing === 1 ? ' has' : 's have'} not sent today’s form yet` : 'Every institute due has sent today’s form'}
        </p>
        {totals.missing > 0 && (
          <button
            type="button"
            onClick={onShowMissing}
            className="mt-1 rounded text-xs font-semibold text-rose-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
          >
            Show institutes →
          </button>
        )}
      </Tile>
    </>
  );
}

const LEGEND = [
  { label: 'Sent with photos', color: COLOR_SENT },
  { label: 'Said "No"', color: COLOR_NO },
  { label: 'Not submitted', color: COLOR_MISSING },
];

export function FormsChart({ days, rows, range, tabs }: { days: string[]; rows: DashboardInstituteToday[]; range: number; tabs?: ReactNode }) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = useMemo(() => formDayTotals(days, rows).slice(-range), [days, rows, range]);
  const max = Math.max(1, ...totals.map((row) => row.yes + row.no + row.missing));
  const step = Math.max(1, Math.ceil(max / 4 / 5) * 5);
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let value = 0; value <= top; value += step) ticks.push(value);
  const labelEvery = Math.max(1, Math.ceil(totals.length / 7));
  const today = days.at(-1);
  const hovered = hover !== null ? totals[hover] : null;

  return (
    <section className={`${CARD} h-full p-4 md:p-5`} aria-labelledby="dashboard-forms-chart-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="dashboard-forms-chart-title" className="text-base font-bold text-slate-800">Daily forms</h3>
          <p className="text-xs text-slate-500">Institutes that sent the grooming form each working day, and those that did not (holidays left out)</p>
        </div>
        {tabs}
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-xs font-medium text-slate-600">
        {LEGEND.map((item) => (
          <span key={item.label} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ background: item.color }} />
            {item.label}
          </span>
        ))}
      </div>
      {totals.length === 0 ? (
        <p className="mt-6 text-sm text-slate-400">No forms were due in the last {range} working days.</p>
      ) : (
        <div className="relative mt-3 pl-8">
          <div className="relative h-[196px]" role="img" aria-label={`Daily forms sent and not sent over ${totals.length} days`}>
            {ticks.map((tick) => (
              <div key={tick} className="absolute inset-x-0" style={{ bottom: `${(tick / top) * 100}%` }} aria-hidden="true">
                <div className={`border-t ${tick === 0 ? 'border-slate-300' : 'border-slate-100'}`} />
                <span className="absolute -left-8 -translate-y-1/2 text-[11px] tabular-nums text-slate-400">{tick}</span>
              </div>
            ))}
            <div className="absolute inset-0 flex items-end gap-[2px]">
              {totals.map((row, index) => {
                const total = row.yes + row.no + row.missing;
                return (
                  <div
                    key={row.day}
                    className="flex h-full flex-1 cursor-default items-end"
                    onPointerEnter={() => setHover(index)}
                    onPointerDown={() => setHover(index)}
                    onPointerLeave={() => setHover(null)}
                  >
                    <div
                      className={`mx-auto flex w-full max-w-[22px] flex-col-reverse gap-[2px] overflow-hidden rounded-t ${hover === index ? 'opacity-100' : hover === null ? '' : 'opacity-60'}`}
                      style={{ height: `${(total / top) * 100}%` }}
                    >
                      {row.yes > 0 && <span style={{ flex: `${row.yes} 1 0`, background: COLOR_SENT }} />}
                      {row.no > 0 && <span style={{ flex: `${row.no} 1 0`, background: COLOR_NO }} />}
                      {row.missing > 0 && <span style={{ flex: `${row.missing} 1 0`, background: COLOR_MISSING }} />}
                    </div>
                  </div>
                );
              })}
            </div>
            {hovered && hover !== null && (
              <div
                role="status"
                className="pointer-events-none absolute top-0 z-20 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-2 text-xs leading-relaxed text-slate-50 shadow-lg"
                style={{ left: `${Math.min(85, Math.max(15, ((hover + 0.5) / totals.length) * 100))}%` }}
              >
                <div className="font-bold">{tooltipDayLabel(hovered.day)}</div>
                <div>Sent with photos <b>{formatCount(hovered.yes)}</b></div>
                <div>Said &quot;No&quot; <b>{formatCount(hovered.no)}</b></div>
                <div>Not submitted <b>{formatCount(hovered.missing)}</b></div>
                <div className="text-slate-300">{formatPercent(formRate(hovered.yes + hovered.no, hovered.yes + hovered.no + hovered.missing))} sent</div>
              </div>
            )}
          </div>
          <div className="mt-1.5 flex gap-[2px]" aria-hidden="true">
            {totals.map((row, index) => {
              const last = index === totals.length - 1;
              const show = last || (index % labelEvery === 0 && totals.length - 1 - index >= labelEvery * 0.6);
              return (
                <span key={row.day} className="flex-1 overflow-visible whitespace-nowrap text-center text-[11px] text-slate-400">
                  {show ? (row.day === today ? 'Today' : shortDayLabel(row.day)) : ''}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}

const DAY_DOT: Record<DashboardFormDay['state'], { color: string; label: string }> = {
  yes: { color: COLOR_SENT, label: 'Sent' },
  no: { color: COLOR_NO, label: 'Said "No"' },
  missing: { color: COLOR_MISSING, label: 'Not submitted' },
  holiday: { color: '#e2e8f0', label: 'Holiday' },
  off: { color: '#e2e8f0', label: 'No form due' },
};

function dayTitle(day: string, form: DashboardFormDay) {
  const detail = form.state === 'yes' ? `, ${form.photos} photo${form.photos === 1 ? '' : 's'}` : form.state === 'no' && form.reason ? `: ${form.reason}` : '';
  return `${tooltipDayLabel(day)}: ${DAY_DOT[form.state].label}${detail}`;
}

const METRICS: { key: InstituteMetric; label: string; color: string }[] = [
  { key: 'rate', label: 'Form rate', color: COLOR_SENT },
  { key: 'present_percent', label: 'Present today', color: '#4f46e5' },
  { key: 'compliance_percent', label: 'Compliance today', color: '#0891b2' },
];

function metricDetail(row: InstituteBoardRow, metric: InstituteMetric) {
  if (metric === 'rate') return `${formatCount(row.submitted)} of ${formatCount(row.expected)} forms`;
  if (metric === 'present_percent') return `${formatCount(row.present)} of ${formatCount(row.instructors)} present`;
  const analysed = row.compliant + row.non_compliant;
  return analysed ? `${formatCount(row.non_compliant)} non-compliant of ${formatCount(analysed)}` : 'Nothing analysed';
}

const SEGMENT_BUTTON = 'rounded px-2.5 py-1 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';

export function InstituteAnalytics({
  days,
  rows,
  rangeDays,
  rangeLabel,
  onlyMissing,
  onOnlyMissing,
  onOpen,
}: {
  days: string[];
  rows: DashboardInstituteToday[];
  /** Trailing form days the form rate covers. */
  rangeDays: number;
  rangeLabel: string;
  onlyMissing: boolean;
  onOnlyMissing: (value: boolean) => void;
  onOpen: (name: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [metric, setMetric] = useState<InstituteMetric>('rate');
  const [direction, setDirection] = useState<1 | -1>(1);
  const board = useMemo(() => rows.map((row) => {
    const totals = formTotals([row], rangeDays);
    return { ...row, rate: totals.rate, submitted: totals.submitted, expected: totals.expected };
  }), [rows, rangeDays]);
  const today = { yes: 0, no: 0, missing: 0, none: 0 };
  for (const row of board) {
    const state = todayForm(row).state;
    if (state === 'yes' || state === 'no' || state === 'missing') today[state] += 1;
    else today.none += 1;
  }
  const query = search.trim().toLowerCase();
  const visible = sortInstituteBoard(
    board.filter((row) => (!onlyMissing || todayForm(row).state === 'missing') && (!query || row.name.toLowerCase().includes(query))),
    metric,
    direction,
  );
  const shown = METRICS.find((item) => item.key === metric) ?? METRICS[0];
  const weekDays = days.slice(-7);
  const summary = [
    { key: 'yes', label: 'Sent', count: today.yes, color: COLOR_SENT },
    { key: 'no', label: 'Said "No"', count: today.no, color: COLOR_NO },
    { key: 'missing', label: 'Not submitted', count: today.missing, color: COLOR_MISSING },
    { key: 'none', label: 'No form due', count: today.none, color: '#e2e8f0' },
  ].filter((item) => item.count > 0);

  return (
    <section id="dashboard-institutes" className={`${CARD} flex h-full flex-col p-4 md:p-5 xl:h-[480px]`} aria-labelledby="dashboard-institutes-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="dashboard-institutes-title" className="flex items-center gap-2 text-base font-bold text-slate-800">
            <ClipboardList size={18} className="text-indigo-600" aria-hidden="true" />
            Institute-wise
          </h3>
          <p className="text-xs text-slate-500">Form rate covers the {rangeLabel}. Select an institute to see its form responses.</p>
        </div>
        <div className="inline-flex rounded-md bg-slate-100 p-0.5" role="group" aria-label="Rank institutes by">
          {METRICS.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={metric === item.key}
              onClick={() => setMetric(item.key)}
              className={`${SEGMENT_BUTTON} ${metric === item.key ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-800'}`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3">
        <p className="text-xs font-semibold text-slate-600 tabular-nums">Today&apos;s form, {formatCount(board.length)} institutes</p>
        <div className="mt-1.5 flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full" role="img" aria-label={summary.map((item) => `${item.label} ${item.count}`).join(', ')}>
          {summary.map((item) => <span key={item.key} style={{ flex: `${item.count} 1 0`, background: item.color }} />)}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          {summary.map((item) => (
            <span key={item.key} className="inline-flex items-center gap-1.5 tabular-nums">
              <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: item.color }} />
              {item.label} <b className="text-slate-800">{formatCount(item.count)}</b>
            </span>
          ))}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className="relative">
          <span className="sr-only">Search institutes</span>
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search institutes"
            className="h-8 w-48 rounded-md border border-slate-200 bg-white pl-8 pr-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </label>
        <button
          type="button"
          onClick={() => setDirection((value) => (value === 1 ? -1 : 1))}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          {direction === 1 ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />}
          {direction === 1 ? 'Lowest first' : 'Highest first'}
        </button>
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
          <input
            type="checkbox"
            checked={onlyMissing}
            onChange={(event) => onOnlyMissing(event.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
          Only not submitted today
        </label>
      </div>

      <ul className="mt-2 min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto overscroll-contain pr-1" aria-label={`Institutes ranked by ${shown.label.toLowerCase()}`}>
        {visible.length === 0 && <li className="py-8 text-center text-sm text-slate-400">No institute matches.</li>}
        {visible.map((row) => {
          const value = row[metric];
          const form = todayForm(row);
          const lastWeek = row.forms.slice(-7).map((day, index) => dayTitle(weekDays[index], day)).join('\n');
          return (
            <li key={row.college_id}>
              <button
                type="button"
                onClick={() => onOpen(row.name)}
                title={`${row.name}\nToday: ${DAY_DOT[form.state].label}\n\nLast 7 days:\n${lastWeek}`}
                className="grid w-full grid-cols-[minmax(0,1fr)_minmax(0,1fr)_3.5rem] items-center gap-3 rounded-md px-1.5 py-1.5 text-left hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 md:grid-cols-[minmax(0,16rem)_9.5rem_1fr_3.5rem]"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span aria-label={`Today: ${DAY_DOT[form.state].label}`} className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: DAY_DOT[form.state].color }} />
                  <span className="truncate text-sm font-semibold text-slate-800">{row.name}</span>
                </span>
                <span className="hidden truncate text-xs text-slate-500 tabular-nums md:block">{metricDetail(row, metric)}</span>
                <span className="h-2.5 rounded-full bg-slate-100" aria-hidden="true">
                  {value !== null && <span className="block h-2.5 rounded-full" style={{ width: `${Math.max(value > 0 ? 2 : 0, Math.min(100, value))}%`, background: shown.color }} />}
                </span>
                <b className={`text-right text-sm tabular-nums ${metric === 'rate' && value !== null && value < 80 ? 'text-rose-700' : 'text-slate-800'}`}>{formatPercent(value)}</b>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
