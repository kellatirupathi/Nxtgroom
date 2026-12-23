import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Bell,
  Camera,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock,
  LayoutDashboard,
  LogOut,
  Minus,
  ShieldAlert,
  Shirt,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  UserCheck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { apiFetch } from '../api';
import { recordsFiltersForStatus, saveRecordsFilters } from '../attendanceFilters';
import BrandedLoader from './BrandedLoader';
import { FormKpis, FormsChart, InstituteAnalytics } from './DashboardForms';
import { rangeLength, rememberDashboardInstitute } from '../dashboardForms';
import { readQueryParam, writeQueryParams } from '../routes';
import {
  complianceChange,
  DASHBOARD_REFRESH_MS,
  formatCount,
  formatPercent,
  shortDayLabel,
  tooltipDayLabel,
  updatedAtLabel,
  weekdayLabel,
} from '../dashboardFormat';
import type {
  DashboardData,
  DashboardStatusKey,
  DashboardTrendDay,
} from '../types';

interface DashboardProps {
  onNavigate: (tab: string) => void;
}

const COLOR_ATTENDANCE = '#4f46e5';
const COLOR_COMPLIANCE = '#0891b2';

const STATUS_META: Record<DashboardStatusKey, { label: string; color: string; badge: string; icon: LucideIcon }> = {
  compliant: { label: 'Compliant', color: '#059669', badge: 'bg-emerald-50 text-emerald-600 border-emerald-200', icon: CircleCheck },
  unassessed: { label: 'Not assessed', color: '#f59e0b', badge: 'bg-amber-50 text-amber-700 border-amber-200', icon: CircleAlert },
  non_compliant: { label: 'Non-compliant', color: '#e11d48', badge: 'bg-rose-50 text-rose-600 border-rose-200', icon: CircleX },
  pending: { label: 'Pending AI', color: '#6366f1', badge: 'bg-amber-50 text-amber-600 border-amber-200', icon: Clock },
  error: { label: 'Analysis error', color: '#94a3b8', badge: 'bg-slate-100 text-slate-600 border-slate-200', icon: TriangleAlert },
};

const CARD = 'rounded-lg border border-slate-200 bg-white shadow-sm';
const TREND_RANGES = [7, 14, 30] as const;
const DEFAULT_TREND_DAYS = 14;

function trendDaysFromQuery(): (typeof TREND_RANGES)[number] {
  const value = Number(readQueryParam('trend'));
  return TREND_RANGES.find((range) => range === value) ?? DEFAULT_TREND_DAYS;
}

function Swatch({ color }: { color: string }) {
  return <span aria-hidden="true" className="mr-1.5 inline-block h-2 w-2 rounded-sm align-middle" style={{ background: color }} />;
}

function KpiTile({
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

function TileLink({ onClick, children, tone = 'indigo' }: { onClick: () => void; children: ReactNode; tone?: 'indigo' | 'rose' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`mt-1 inline-flex items-center gap-1 text-xs font-semibold hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded ${tone === 'rose' ? 'text-rose-700' : 'text-indigo-700'}`}
    >
      {children}
      <ArrowRight size={12} aria-hidden="true" />
    </button>
  );
}

// Two bars per working day on one 0-100% axis: share of instructors present,
// and share of analysed check-ins that passed. A day with nothing analysed has
// no Compliant bar.
function TrendChart({ trend, days, tabs }: { trend: DashboardTrendDay[]; days: number; tabs?: ReactNode }) {
  const [hover, setHover] = useState<number | null>(null);
  const data = trend.slice(-days);
  const ticks = [0, 25, 50, 75, 100];
  const lastIndex = data.length - 1;
  const labelEvery = Math.max(1, Math.ceil(data.length / 7));
  const hovered = hover !== null ? data[hover] : null;
  const series = [
    { key: 'present_percent' as const, label: 'Present', color: COLOR_ATTENDANCE },
    { key: 'compliance_percent' as const, label: 'Compliant', color: COLOR_COMPLIANCE },
  ];

  return (
    <section className={`${CARD} h-full p-4 md:p-5`} aria-labelledby="dashboard-trend-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="dashboard-trend-title" className="text-base font-bold text-slate-800">Attendance and compliance</h3>
          <p className="text-xs text-slate-500">Share of instructors present, and share of analysed check-ins that passed, per working day (Mon–Sat)</p>
        </div>
        {tabs}
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-xs font-medium text-slate-600">
        {series.map((item) => (
          <span key={item.key} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ background: item.color }} />
            {item.label}
          </span>
        ))}
      </div>
      <div className="relative mt-3 pl-9">
        <div className="relative h-[196px]" role="img" aria-label={`Present and compliant percentage over the last ${days} working days`}>
          {ticks.map((tick) => (
            <div key={tick} className="absolute inset-x-0" style={{ bottom: `${tick}%` }} aria-hidden="true">
              <div className={`border-t ${tick === 0 ? 'border-slate-300' : 'border-slate-100'}`} />
              <span className="absolute -left-9 -translate-y-1/2 text-[11px] tabular-nums text-slate-400">{tick}%</span>
            </div>
          ))}
          <div className="absolute inset-0 flex items-end gap-[3px]">
            {data.map((row, index) => (
              <div
                key={row.day}
                className={`flex h-full flex-1 items-end justify-center gap-[2px] ${hover === null || hover === index ? '' : 'opacity-50'}`}
                onPointerEnter={() => setHover(index)}
                onPointerDown={() => setHover(index)}
                onPointerLeave={() => setHover(null)}
              >
                {series.map((item) => {
                  const value = row[item.key];
                  return (
                    <span
                      key={item.key}
                      className="w-full max-w-[12px] rounded-t"
                      style={{ height: typeof value === 'number' ? `${Math.max(value > 0 ? 1.5 : 0, Math.min(100, value))}%` : 0, background: item.color }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
          {hovered && hover !== null && (
            <div
              role="status"
              className="pointer-events-none absolute top-0 z-20 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-2 text-xs leading-relaxed text-slate-50 shadow-lg"
              style={{ left: `${Math.min(85, Math.max(15, ((hover + 0.5) / data.length) * 100))}%` }}
            >
              <div className="font-bold">{tooltipDayLabel(hovered.day)}</div>
              <div><Swatch color={COLOR_ATTENDANCE} />Present <b>{formatPercent(hovered.present_percent)}</b> ({formatCount(hovered.present)})</div>
              <div><Swatch color={COLOR_COMPLIANCE} />Compliant <b>{formatPercent(hovered.compliance_percent)}</b> ({formatCount(hovered.compliant)} of {formatCount(hovered.compliant + hovered.non_compliant)})</div>
            </div>
          )}
        </div>
        <div className="mt-1.5 flex gap-[3px]" aria-hidden="true">
          {data.map((row, index) => {
            const show = index === lastIndex || (index % labelEvery === 0 && lastIndex - index >= labelEvery * 0.6);
            return (
              <span key={row.day} className="flex-1 overflow-visible whitespace-nowrap text-center text-[11px] text-slate-400">
                {show ? (index === lastIndex ? 'Today' : shortDayLabel(row.day)) : ''}
              </span>
            );
          })}
        </div>
      </div>
    </section>
  );
}

type ChartView = 'attendance' | 'forms';

// One chart card: attendance and compliance, or the daily forms, picked by tab.
function ChartPanel({ data, days }: { data: DashboardData; days: number }) {
  const [view, setView] = useState<ChartView>(() => (readQueryParam('chart') === 'forms' ? 'forms' : 'attendance'));
  useEffect(() => {
    writeQueryParams({ chart: view === 'attendance' ? null : view });
  }, [view]);
  const rows = data.institute_rows ?? [];
  const tabs = rows.length > 0 && (
    <div className="inline-flex rounded-md bg-slate-100 p-0.5" role="group" aria-label="Chart">
      {([['attendance', 'Attendance'], ['forms', 'Daily forms']] as const).map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={view === value}
          onClick={() => setView(value)}
          className={`rounded px-3 py-1 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
            view === value ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
  return view === 'forms' && rows.length > 0
    ? <FormsChart days={data.form_days ?? []} rows={rows} range={days} tabs={tabs} />
    : <TrendChart trend={data.trend} days={days} tabs={tabs} />;
}

function StatusCard({ data, onSelect }: { data: DashboardData; onSelect: (status: DashboardStatusKey) => void }) {
  const [hover, setHover] = useState<DashboardStatusKey | null>(null);
  const total = data.status_breakdown.reduce((sum, row) => sum + row.count, 0);
  const segments = data.status_breakdown.filter((row) => row.count > 0);
  const hovered = hover ? data.status_breakdown.find((row) => row.key === hover) : null;
  return (
    <section className={`${CARD} p-4 md:p-5`} aria-labelledby="dashboard-status-title">
      <h3 id="dashboard-status-title" className="text-base font-bold text-slate-800">Today&apos;s check-ins by result</h3>
      <p className="text-xs text-slate-500 tabular-nums">{formatCount(total)} check-in{total === 1 ? '' : 's'} recorded</p>
      <div className="relative mt-4">
        {total > 0 ? (
          <div className="flex h-3 w-full gap-[2px]" role="img" aria-label="Check-in results today">
            {segments.map((row, index) => (
              <div
                key={row.key}
                onPointerEnter={() => setHover(row.key)}
                onPointerLeave={() => setHover(null)}
                className={`${index === 0 ? 'rounded-l' : ''} ${index === segments.length - 1 ? 'rounded-r' : ''}`}
                style={{ flex: `${row.count} 1 0`, minWidth: 3, background: STATUS_META[row.key].color }}
              />
            ))}
          </div>
        ) : (
          <div className="h-3 w-full rounded bg-slate-100" aria-hidden="true" />
        )}
        {hovered && (
          <div className="pointer-events-none absolute -top-2 left-1/2 z-20 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-slate-900 px-2.5 py-1.5 text-xs text-slate-50 shadow-lg">
            <Swatch color={STATUS_META[hovered.key].color} />{STATUS_META[hovered.key].label} <b>{formatCount(hovered.count)}</b> ({formatPercent(total ? (hovered.count / total) * 100 : null)})
          </div>
        )}
      </div>
      <ul className="mt-4 divide-y divide-slate-100">
        {data.status_breakdown.map((row) => {
          const meta = STATUS_META[row.key];
          const Icon = meta.icon;
          return (
            <li key={row.key}>
              <button
                type="button"
                onClick={() => onSelect(row.key)}
                title={`Show today's ${meta.label.toLowerCase()} check-ins in Daily Records`}
                aria-label={`${meta.label}: ${formatCount(row.count)}. Show them in Daily Records`}
                className="group flex w-full items-center justify-between gap-3 rounded-md px-1 py-2.5 text-left hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold group-hover:underline ${meta.badge}`}>
                  <Icon size={12} aria-hidden="true" />{meta.label}
                </span>
                <span className="flex items-center gap-2 text-sm tabular-nums">
                  <span aria-hidden="true" className="h-2 w-2 rounded-sm" style={{ background: meta.color }} />
                  <b className="text-slate-800">{formatCount(row.count)}</b>
                  <span className="w-14 text-right text-slate-400">{total ? formatPercent((row.count / total) * 100) : '—'}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

type AttentionView = 'escalated' | 'checkpoints';

// Escalated people and the most failed checkpoints this week, in one card.
function AttentionCard({ data, onViewAll }: { data: DashboardData; onViewAll: () => void }) {
  const [view, setView] = useState<AttentionView>('escalated');
  const rows = data.escalations;
  const fails = data.failed_checkpoints;
  const max = fails[0]?.count || 1;
  const tabs: { key: AttentionView; label: string; count: number }[] = [
    { key: 'escalated', label: 'Escalated this week', count: rows.length },
    { key: 'checkpoints', label: 'Most failed checkpoints', count: fails.length },
  ];
  return (
    <section className={`${CARD} flex h-full flex-col p-4 md:p-5 xl:h-[480px]`} aria-labelledby="dashboard-attention-title">
      <div className="flex items-start justify-between gap-3">
        <h3 id="dashboard-attention-title" className="flex items-center gap-2 text-base font-bold text-slate-800">
          <ShieldAlert size={18} className="text-rose-600" aria-hidden="true" />
          Needs attention
        </h3>
        {view === 'escalated' && <TileLink tone="rose" onClick={onViewAll}>View all</TileLink>}
      </div>
      <div className="mt-3 grid grid-cols-2 rounded-md bg-slate-100 p-0.5" role="group" aria-label="Show">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-pressed={view === tab.key}
            onClick={() => setView(tab.key)}
            className={`flex items-center justify-center gap-1.5 rounded px-2 py-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              view === tab.key ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-600 hover:text-slate-800'
            }`}
          >
            {tab.label}
            {tab.count > 0 && (
              <span className={`rounded-full px-1.5 text-[11px] font-bold tabular-nums ${tab.key === 'escalated' ? 'bg-rose-600 text-white' : 'bg-slate-200 text-slate-700'}`}>{tab.count}</span>
            )}
          </button>
        ))}
      </div>
      {view === 'escalated' ? (
        <>
          <p className="mt-3 text-xs text-slate-500">Non-compliant at check-in on 3 or more days in a row since {weekdayLabel(data.week_start)}. Reporting partners are emailed on each day the run continues.</p>
          {rows.length === 0 ? (
            <p className="mt-6 text-sm text-slate-400">Nobody is escalated this week.</p>
          ) : (
            <ul className="mt-2 min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto overscroll-contain pr-1">
              {rows.map((row) => (
                <li key={row.instructor_id} className="flex items-center gap-3 py-2.5">
                  <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-slate-100 text-sm font-bold text-slate-600">
                    {(row.name[0] || '?').toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-slate-800">{row.name}</span>
                    <span className="block truncate text-xs text-slate-500">
                      {row.college_name}{row.top_checkpoint ? ` · most often: ${row.top_checkpoint}` : ''}
                    </span>
                  </span>
                  <span className="inline-flex shrink-0 items-center rounded-full border border-rose-600 bg-rose-600 px-2.5 py-1 text-xs font-bold text-white tabular-nums">
                    {row.count} days
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <>
          <p className="mt-3 text-xs text-slate-500">Failed checks this week (from {shortDayLabel(data.week_start)}), check-in and check-out</p>
          {fails.length === 0 ? (
            <p className="mt-6 text-sm text-slate-400">No failed checkpoints this week.</p>
          ) : (
            <ul className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain pr-1">
              {fails.map((row) => (
                <li key={row.code} className="text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-slate-700" title={`${row.name} · ${row.audience}`}>
                      {row.name} <span className="text-xs text-slate-400">· {row.audience}</span>
                    </span>
                    <b className="shrink-0 tabular-nums text-slate-800">{formatCount(row.count)}</b>
                  </div>
                  <span className="mt-1 block h-2.5 rounded-full bg-slate-100" aria-hidden="true">
                    <span className="block h-2.5 rounded-full bg-rose-500" style={{ width: `${(row.count / max) * 100}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function ComplianceDelta({ data }: { data: DashboardData }) {
  const change = complianceChange(data.summary.compliance_percent, data.summary.compliance_same_day_last_week);
  const weekday = weekdayLabel(data.same_day_last_week);
  if (!change) {
    return <p className="mt-2 text-xs text-slate-500">No result last {weekday} to compare</p>;
  }
  const Icon = change.direction === 'up' ? TrendingUp : change.direction === 'down' ? TrendingDown : Minus;
  const tone = change.direction === 'up' ? 'text-emerald-700' : change.direction === 'down' ? 'text-rose-700' : 'text-slate-500';
  const sign = change.points > 0 ? '+' : '';
  return (
    <p className={`mt-2 inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${tone}`}>
      <Icon size={14} aria-hidden="true" />
      {sign}{change.points.toFixed(1)} pts vs last {weekday}
    </p>
  );
}

function greeting(hour: number): string {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function localHour(timeZone: string): number {
  try {
    return Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  } catch {
    return new Date().getHours();
  }
}

const MOBILE_TILE = 'block w-full rounded-2xl border bg-white p-3.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';

function MobileHome({
  data,
  onNavigate,
  onSelect,
}: {
  data: DashboardData;
  onNavigate: (tab: string) => void;
  onSelect: (status: DashboardStatusKey) => void;
}) {
  const { summary } = data;
  const change = complianceChange(summary.compliance_percent, summary.compliance_same_day_last_week);
  const total = data.status_breakdown.reduce((sum, row) => sum + row.count, 0);
  const rows = data.status_breakdown.filter((row) => row.count > 0);
  const escalated = data.escalations.length;
  return (
    <div className="flex flex-col gap-[18px] lg:hidden">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-slate-500">{tooltipDayLabel(data.today)}</p>
          <h1 className="mt-0.5 text-[22px] font-extrabold tracking-tight text-slate-900">{greeting(localHour(data.time_zone))}</h1>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('escalations')}
          aria-label={escalated ? `Escalations, ${escalated} need attention` : 'Escalations'}
          className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <Bell size={20} aria-hidden="true" />
          {escalated > 0 && (
            <span className="absolute right-1.5 top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-white bg-rose-600 px-1 text-[11px] font-bold text-white tabular-nums">
              {escalated}
            </span>
          )}
        </button>
      </header>

      <button
        type="button"
        onClick={() => onNavigate('overview')}
        className="flex w-full items-center gap-3.5 rounded-[18px] bg-indigo-600 p-4 text-left text-white shadow-[0_10px_24px_-10px_rgba(79,70,229,0.6)] transition-colors hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
      >
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[14px] bg-white/15">
          <Camera size={24} aria-hidden="true" />
        </span>
        <span className="flex-1">
          <span className="block text-[17px] font-bold">Start attendance</span>
          <span className="mt-0.5 block text-[13px] text-indigo-100">Face check-in and check-out</span>
        </span>
        <ChevronRight size={20} aria-hidden="true" />
      </button>

      <section aria-labelledby="mobile-today-title">
        <h2 id="mobile-today-title" className="mb-2.5 text-[15px] font-bold text-slate-900">Today</h2>
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" onClick={() => onNavigate('daily-records')} className={`${MOBILE_TILE} border-slate-200`}>
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><UserCheck size={15} className="text-indigo-600" aria-hidden="true" />Present</span>
            <span className="mt-1.5 block text-[26px] font-extrabold tracking-tight text-slate-900 tabular-nums">
              {formatCount(summary.present)}<span className="text-sm font-semibold text-slate-400"> / {formatCount(summary.total_instructors)}</span>
            </span>
            <span className="mt-2 block h-1.5 rounded-full bg-indigo-50" aria-hidden="true">
              <span className="block h-1.5 rounded-full bg-indigo-600" style={{ width: `${Math.min(100, summary.present_percent ?? 0)}%` }} />
            </span>
          </button>
          <button type="button" onClick={() => onSelect('compliant')} className={`${MOBILE_TILE} border-slate-200`}>
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><Shirt size={15} className="text-cyan-600" aria-hidden="true" />Compliance</span>
            <span className="mt-1.5 block text-[26px] font-extrabold tracking-tight text-slate-900 tabular-nums">{formatPercent(summary.compliance_percent)}</span>
            <span className={`mt-1 block text-xs font-semibold tabular-nums ${
              !change ? 'text-slate-500' : change.direction === 'up' ? 'text-emerald-700' : change.direction === 'down' ? 'text-rose-700' : 'text-slate-500'
            }`}>
              {change ? `${change.points > 0 ? '▲ +' : change.points < 0 ? '▼ ' : ''}${change.points.toFixed(1)} pts vs last ${weekdayLabel(data.same_day_last_week).slice(0, 3)}` : `${formatCount(summary.analysed)} analysed`}
            </span>
          </button>
          <button type="button" onClick={() => onSelect('non_compliant')} className={`${MOBILE_TILE} border-rose-200 bg-rose-50`}>
            <span className="flex items-center gap-1.5 text-xs font-semibold text-rose-700"><CircleX size={15} aria-hidden="true" />Non-compliant</span>
            <span className="mt-1.5 block text-[26px] font-extrabold tracking-tight text-rose-800 tabular-nums">{formatCount(summary.non_compliant)}</span>
            <span className="mt-1 block text-xs font-semibold text-rose-700">Review →</span>
          </button>
          <button type="button" onClick={() => onNavigate('daily-records')} className={`${MOBILE_TILE} border-slate-200`}>
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><LogOut size={15} className="text-slate-500" aria-hidden="true" />Checked out</span>
            <span className="mt-1.5 block text-[26px] font-extrabold tracking-tight text-slate-900 tabular-nums">{formatCount(summary.checked_out)}</span>
            <span className="mt-1 block text-xs text-slate-500 tabular-nums">{formatCount(summary.on_duty)} still on duty</span>
          </button>
        </div>
      </section>

      <section aria-labelledby="mobile-results-title" className="rounded-2xl border border-slate-200 bg-white px-4 pb-1 pt-3.5">
        <h2 id="mobile-results-title" className="mb-3 text-[15px] font-bold text-slate-900">Check-in results</h2>
        {total > 0 ? (
          <div className="mb-1.5 flex h-2.5 gap-[3px]" role="img" aria-label="Check-in results today">
            {rows.map((row) => (
              <span key={row.key} className="rounded-full" style={{ width: `${(row.count / total) * 100}%`, background: STATUS_META[row.key].color }} />
            ))}
          </div>
        ) : (
          <p className="pb-3 text-sm text-slate-500">No check-ins recorded yet today.</p>
        )}
        <ul>
          {rows.map((row) => (
            <li key={row.key} className="border-t border-slate-100">
              <button
                type="button"
                onClick={() => onSelect(row.key)}
                className="flex min-h-11 w-full items-center justify-between gap-2 py-3 text-left text-sm text-slate-900 focus:outline-none focus-visible:bg-slate-50"
              >
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-[3px]" style={{ background: STATUS_META[row.key].color }} />
                  {STATUS_META[row.key].label}
                </span>
                <span className="font-bold tabular-nums">
                  {formatCount(row.count)} <span className="font-medium text-slate-500">· {formatPercent((row.count / total) * 100)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function Dashboard({ onNavigate }: DashboardProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reloadVersion, setReloadVersion] = useState(0);
  const hasData = useRef(false);
  const [collegeId, setCollegeId] = useState(() => readQueryParam('college') || '');
  const [institutes, setInstitutes] = useState<{ college_id: string; name: string }[]>([]);
  // One date range for the whole page: both charts and the institutes' form rate.
  const [days, setDays] = useState<(typeof TREND_RANGES)[number]>(trendDaysFromQuery);
  const [onlyMissing, setOnlyMissing] = useState(false);

  useEffect(() => {
    writeQueryParams({ trend: days === DEFAULT_TREND_DAYS ? null : String(days) });
  }, [days]);
  useEffect(() => {
    writeQueryParams({ college: collegeId || null });
  }, [collegeId]);

  // The institute list comes from the all-institutes view, so it stays whole once one is picked.
  useEffect(() => {
    if (data && !data.college && data.institute_rows) {
      setInstitutes(data.institute_rows.map(({ college_id, name }) => ({ college_id, name })));
    }
  }, [data]);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active: AbortController | null = null;
    const path = collegeId ? `/api/v2/dashboard?college_id=${encodeURIComponent(collegeId)}` : '/api/v2/dashboard';

    const schedule = () => {
      clearTimeout(timer);
      if (!disposed && document.visibilityState === 'visible') {
        timer = setTimeout(() => { void run(); }, DASHBOARD_REFRESH_MS);
      }
    };

    const run = async () => {
      if (disposed || active) return;
      if (document.visibilityState !== 'visible') {
        setLoading(false);
        return;
      }
      const controller = new AbortController();
      active = controller;
      if (!hasData.current) setLoading(true);
      try {
        const next = await apiFetch<DashboardData>(path, { signal: controller.signal });
        if (!disposed) {
          hasData.current = true;
          setData(next);
          setError('');
        }
      } catch (requestError) {
        if (!disposed && !controller.signal.aborted && (requestError as { status?: number })?.status !== 401) {
          setError(requestError instanceof Error ? requestError.message : String(requestError));
        }
      } finally {
        if (!disposed) setLoading(false);
        active = null;
        schedule();
      }
    };

    const handleVisibilityChange = () => {
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') active?.abort();
      else if (!active) void run();
    };

    void run();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      disposed = true;
      clearTimeout(timer);
      active?.abort();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [reloadVersion, collegeId]);

  const instituteOptions = institutes.length ? institutes : data?.college ? [data.college] : [];
  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="dashboard-title" className="hidden items-center gap-2 text-lg font-bold text-slate-800 sm:text-xl lg:flex">
        <LayoutDashboard size={22} className="text-indigo-600" aria-hidden="true" />
        Dashboard
      </h2>
      <div className="flex flex-wrap items-center gap-3">
      {(instituteOptions.length > 1 || collegeId) && (
        <label className="flex items-center gap-2 text-sm font-medium text-slate-600">
          <span className="sr-only sm:not-sr-only">Institute</span>
          <select
            value={collegeId}
            onChange={(event) => setCollegeId(event.target.value)}
            className="h-9 max-w-[18rem] rounded-md border border-slate-200 bg-white px-2.5 text-sm text-slate-800 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          >
            <option value="">All institutes</option>
            {instituteOptions.map((row) => <option key={row.college_id} value={row.college_id}>{row.name}</option>)}
          </select>
        </label>
      )}
        <div className="inline-flex rounded-md bg-slate-100 p-0.5" role="group" aria-label="Date range for the charts and form rate">
          {TREND_RANGES.map((range) => (
            <button
              key={range}
              type="button"
              aria-pressed={days === range}
              onClick={() => setDays(range)}
              className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                days === range ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600 hover:text-slate-800'
              }`}
            >
              {range} days
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  if (!data) {
    return (
      <section className="mx-auto flex w-full max-w-[1400px] flex-col gap-5" aria-labelledby="dashboard-title">
        {header}
        {loading && <BrandedLoader label="Loading dashboard" />}
        {!loading && error && (
          <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            <p className="font-semibold">The dashboard could not be loaded.</p>
            <p className="mt-1">{error}</p>
            <button
              type="button"
              onClick={() => setReloadVersion((value) => value + 1)}
              className="mt-3 rounded-md bg-rose-600 px-3 py-1.5 text-sm font-bold text-white hover:bg-rose-700"
            >
              Try again
            </button>
          </div>
        )}
      </section>
    );
  }

  const { summary } = data;
  const showInRecords = (status: DashboardStatusKey) => {
    saveRecordsFilters(recordsFiltersForStatus(status));
    onNavigate('daily-records');
  };
  const openInstituteForms = (name: string) => {
    rememberDashboardInstitute(name);
    onNavigate('form-responses');
  };
  const showMissing = () => {
    setOnlyMissing(true);
    document.getElementById('dashboard-institutes')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const formDays = data.form_days ?? [];
  const instituteRows = data.institute_rows ?? [];
  return (
    <section className="mx-auto flex w-full max-w-[1400px] flex-col gap-5 pb-2" aria-labelledby="dashboard-title">
      {header}

      {error && (
        <div role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm font-medium text-amber-800">
          Showing the figures from {updatedAtLabel(data.generated_at, data.time_zone)}. The latest refresh failed: {error}
        </div>
      )}

      <MobileHome data={data} onNavigate={onNavigate} onSelect={showInRecords} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="hidden lg:contents">
        <KpiTile label="Present today" icon={UserCheck} iconClass="text-indigo-500">
          <div className="mt-2 flex items-baseline gap-1 tabular-nums">
            <span className="text-2xl font-extrabold text-slate-800">{formatCount(summary.present)}</span>
            <span className="text-sm font-semibold text-slate-400">/ {formatCount(summary.total_instructors)}</span>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-slate-100" aria-hidden="true">
            <div className="h-1.5 rounded-full bg-indigo-600" style={{ width: `${Math.min(100, summary.present_percent ?? 0)}%` }} />
          </div>
          <p className="mt-2 text-xs text-slate-500 tabular-nums">
            {formatPercent(summary.present_percent)} · {formatCount(summary.not_checked_in)} not checked in
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {formatCount(summary.checked_out)} checked out · {formatCount(summary.on_duty)} on duty
          </p>
        </KpiTile>

        <KpiTile label="Compliance today" icon={Shirt} iconClass="text-cyan-600">
          <div className="mt-2 text-2xl font-extrabold text-slate-800 tabular-nums">{formatPercent(summary.compliance_percent)}</div>
          <ComplianceDelta data={data} />
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {formatCount(summary.compliant)} of {formatCount(summary.analysed)} analysed · {formatCount(summary.non_compliant)} non-compliant
          </p>
          <TileLink onClick={() => showInRecords('non_compliant')}>View in Daily Records</TileLink>
        </KpiTile>
        </div>
        {instituteRows.length > 0 && <FormKpis rows={instituteRows} onShowMissing={showMissing} />}
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div className="xl:col-span-2"><ChartPanel data={data} days={days} /></div>
        <div className="hidden lg:block"><StatusCard data={data} onSelect={showInRecords} /></div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {instituteRows.length > 0 && (
          <div className="xl:col-span-2">
            <InstituteAnalytics
              days={formDays}
              rows={instituteRows}
              rangeDays={rangeLength(formDays, days)}
              rangeLabel={`last ${days} working days`}
              onlyMissing={onlyMissing}
              onOnlyMissing={setOnlyMissing}
              onOpen={openInstituteForms}
            />
          </div>
        )}
        <div className={instituteRows.length > 0 ? '' : 'xl:col-span-3'}>
          <AttentionCard data={data} onViewAll={() => onNavigate('escalations')} />
        </div>
      </div>
    </section>
  );
}
