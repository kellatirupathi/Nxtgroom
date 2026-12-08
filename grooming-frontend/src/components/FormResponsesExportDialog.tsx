import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CheckCircle2, Download, ExternalLink, FileSpreadsheet, FileText, Loader2, X } from 'lucide-react';
import { apiFetch } from '../api';
import { API_BASE } from '../config';
import { saveCsvFile } from '../attendanceExport';
import { localDateValue, rangeForPreset, type DateRange } from '../attendanceFilters';
import { isNativeApp } from '../lib/platform';
import { createGoogleSheet, loadGoogleOAuth, requestSheetsAccess } from '../lib/googleSheets';
import {
  cleanExportName,
  FORM_EXPORT_COLUMNS,
  formResponsesCsv,
  formResponsesTable,
  thisMonthRange,
  type FormResponse,
} from '../lib/instituteForm';

type ExportPreset = 'today' | 'last_week' | 'this_month' | 'custom';
type ExportType = 'sheets' | 'csv';

const PRESETS: ReadonlyArray<{ value: ExportPreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'last_week', label: 'Last 7 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'custom', label: 'Custom range' },
];

const SHEET_TAB = 'Form Responses';
const INPUT =
  'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none transition-colors hover:border-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20';

function rangeFor(preset: ExportPreset, today: string, custom: DateRange): DateRange {
  if (preset === 'this_month') return thisMonthRange(today);
  if (preset === 'custom') return custom;
  return rangeForPreset(preset, today);
}

function defaultName(range: DateRange): string {
  if (!range.from || !range.to) return 'form-responses';
  return range.from === range.to ? `form-responses-${range.from}` : `form-responses-${range.from}_to_${range.to}`;
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-[13px] font-semibold text-slate-700">{title}</p>
        {aside}
      </div>
      {children}
    </div>
  );
}

interface FormResponsesExportDialogProps {
  open: boolean;
  onClose: () => void;
}

export default function FormResponsesExportDialog({ open, onClose }: FormResponsesExportDialogProps) {
  const [today, setToday] = useState(() => localDateValue());
  const [preset, setPreset] = useState<ExportPreset>('last_week');
  const [custom, setCustom] = useState<DateRange>({ from: '', to: '' });
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [type, setType] = useState<ExportType>('sheets');
  const [columns, setColumns] = useState<string[]>([...FORM_EXPORT_COLUMNS]);
  const [sheetsClientId, setSheetsClientId] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ url: string; title: string; count: number } | null>(null);

  const range = useMemo(() => rangeFor(preset, today, custom), [preset, today, custom]);
  const rangeError = preset === 'custom'
    ? (!custom.from || !custom.to ? 'Choose a From and a To date.' : custom.from > custom.to ? 'From must be on or before To.' : '')
    : '';

  // Each time it opens: fresh dates, every column, and the defaults.
  useEffect(() => {
    if (!open) return;
    const now = localDateValue();
    setToday(now);
    setPreset('last_week');
    setCustom({ from: '', to: '' });
    setNameEdited(false);
    setColumns([...FORM_EXPORT_COLUMNS]);
    setType((current) => (current === 'csv' && sheetsClientId !== null ? 'sheets' : current));
    setError('');
    setDone(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The file name follows the dates until it is typed over.
  useEffect(() => {
    if (open && !nameEdited) setName(defaultName(range));
  }, [open, nameEdited, range]);

  // Whether Google Sheets is set up; Google's script loads now so its window opens straight from the click.
  useEffect(() => {
    if (!open || sheetsClientId !== undefined) return undefined;
    if (isNativeApp()) {
      setSheetsClientId(null);
      return undefined;
    }
    let cancelled = false;
    apiFetch<{ sheets_client_id?: string | null }>('/api/v2/auth/google/config', { auth: false })
      .then((config) => { if (!cancelled) setSheetsClientId(config?.sheets_client_id || null); })
      .catch(() => { if (!cancelled) setSheetsClientId(null); });
    return () => { cancelled = true; };
  }, [open, sheetsClientId]);

  useEffect(() => {
    if (open && sheetsClientId) loadGoogleOAuth().catch(() => undefined);
  }, [open, sheetsClientId]);

  useEffect(() => {
    if (sheetsClientId === null) setType('csv');
  }, [sheetsClientId]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onClose]);

  if (!open) return null;

  const fileName = cleanExportName(name);
  const allChosen = columns.length === FORM_EXPORT_COLUMNS.length;
  const toggleColumn = (column: string) => setColumns((current) => (
    current.includes(column) ? current.filter((value) => value !== column) : FORM_EXPORT_COLUMNS.filter((value) => value === column || current.includes(value))
  ));
  const problem = !fileName ? 'Type a file name.' : rangeError || (columns.length === 0 ? 'Choose at least one column.' : '');

  const runExport = async () => {
    if (busy) return;
    const notReady = type === 'sheets' && !sheetsClientId ? 'Google Sheets is still loading. Try again in a moment.' : '';
    if (problem || notReady) {
      setError(problem || notReady);
      return;
    }
    setBusy(true);
    setError('');
    // Google's window must open straight from the click, before anything else waits.
    const access = type === 'sheets' && sheetsClientId ? requestSheetsAccess(sheetsClientId) : null;
    try {
      const params = new URLSearchParams({ from: range.from, to: range.to, export: '1' });
      const [token, data] = await Promise.all([
        access,
        apiFetch<FormResponse[]>(`/api/v2/form-responses?${params.toString()}`),
      ]);
      const rows = (Array.isArray(data) ? data : []).slice().sort((a, b) => (
        b.form_date.localeCompare(a.form_date) || a.college_name.localeCompare(b.college_name)
      ));
      if (rows.length === 0) {
        setError('There are no responses in these dates, so nothing was exported.');
        return;
      }
      // Picture links are the permanent ones on the API, so they keep working once shared.
      const options = { linkBase: API_BASE || window.location.origin };
      if (type === 'csv') {
        await saveCsvFile(`${fileName}.csv`, formResponsesCsv(rows, columns, options));
        onClose();
        return;
      }
      const url = await createGoogleSheet(token as string, fileName, SHEET_TAB, formResponsesTable(rows, columns, options));
      setDone({ url, title: fileName, count: rows.length });
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : String(exportError));
    } finally {
      setBusy(false);
    }
  };

  const typeCard = (value: ExportType, label: string, hint: string, icon: ReactNode, disabled = false) => {
    const chosen = type === value;
    return (
      <label
        className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
          disabled ? 'cursor-not-allowed border-slate-200 bg-slate-50 opacity-60' : chosen ? 'border-indigo-500 bg-indigo-50/60 ring-1 ring-indigo-500' : 'border-slate-300 hover:border-slate-400'
        }`}
      >
        <input type="radio" name="export-type" value={value} checked={chosen} disabled={disabled} onChange={() => setType(value)} className="sr-only" />
        <span className={chosen && !disabled ? 'text-indigo-600' : 'text-slate-500'}>{icon}</span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-slate-800">{label}</span>
          <span className="block text-xs text-slate-500">{hint}</span>
        </span>
      </label>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/50 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="form-export-title"
      onClick={() => { if (!busy) onClose(); }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-xl bg-white shadow-xl sm:rounded-xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <h2 id="form-export-title" className="flex items-center gap-2 text-base font-bold text-slate-800">
            <Download size={18} className="text-indigo-600" aria-hidden="true" />
            Export form responses
          </h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-50">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {done ? (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <CheckCircle2 size={40} className="text-emerald-600" aria-hidden="true" />
            <p className="text-base font-semibold text-slate-800">Google Sheet ready</p>
            <p className="text-sm text-slate-500">
              "{done.title}" with {done.count} {done.count === 1 ? 'response' : 'responses'} is in your Google Drive.
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={onClose} className="h-10 rounded-lg px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100">Close</button>
              <a
                href={done.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Open Google Sheet
                <ExternalLink size={15} aria-hidden="true" />
              </a>
            </div>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
              <Section title="File name">
                <input
                  type="text"
                  value={name}
                  maxLength={100}
                  onChange={(event) => { setName(event.target.value); setNameEdited(true); }}
                  aria-label="File name"
                  className={INPUT}
                />
              </Section>

              <Section title="Date">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Date">
                  {PRESETS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={preset === option.value}
                      onClick={() => setPreset(option.value)}
                      className={`h-9 rounded-lg border px-2 text-[13px] font-semibold transition-colors ${
                        preset === option.value ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-300 text-slate-600 hover:border-slate-400'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                {preset === 'custom' && (
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-500">From</span>
                      <input type="date" value={custom.from} max={custom.to || today} onChange={(event) => setCustom((current) => ({ ...current, from: event.target.value }))} className={INPUT} />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-slate-500">To</span>
                      <input type="date" value={custom.to} min={custom.from || undefined} max={today} onChange={(event) => setCustom((current) => ({ ...current, to: event.target.value }))} className={INPUT} />
                    </label>
                  </div>
                )}
              </Section>

              <Section title="Type">
                <div className="grid grid-cols-2 gap-2">
                  {typeCard(
                    'sheets',
                    'Google Sheets',
                    sheetsClientId === null ? 'Not set up yet' : 'A new sheet in your Drive',
                    <FileSpreadsheet size={20} aria-hidden="true" />,
                    sheetsClientId === null,
                  )}
                  {typeCard('csv', 'CSV file', 'Downloads to this device', <FileText size={20} aria-hidden="true" />)}
                </div>
              </Section>

              <Section
                title={`Columns (${columns.length} of ${FORM_EXPORT_COLUMNS.length})`}
                aside={(
                  <button
                    type="button"
                    onClick={() => setColumns(allChosen ? [] : [...FORM_EXPORT_COLUMNS])}
                    className="text-xs font-semibold text-indigo-700 hover:underline"
                  >
                    {allChosen ? 'Clear all' : 'Select all'}
                  </button>
                )}
              >
                {/* Seven rows show; the rest scroll. */}
                <ul className="max-h-[252px] overflow-y-auto rounded-lg border border-slate-200" aria-label="Columns to export">
                  {FORM_EXPORT_COLUMNS.map((column) => (
                    <li key={column} className="border-b border-slate-100 last:border-b-0">
                      <label className="flex h-9 cursor-pointer items-center gap-2.5 px-3 text-sm text-slate-700 hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={columns.includes(column)}
                          onChange={() => toggleColumn(column)}
                          className="h-4 w-4 rounded border-slate-300 accent-indigo-600"
                        />
                        {column}
                      </label>
                    </li>
                  ))}
                </ul>
              </Section>

              {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">{error}</p>}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">
              <button type="button" onClick={onClose} disabled={busy} className="h-10 rounded-lg px-4 text-sm font-semibold text-slate-600 hover:bg-slate-200/60 disabled:opacity-50">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => { void runExport(); }}
                disabled={busy}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
              >
                {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                {busy ? (type === 'sheets' ? 'Making the sheet…' : 'Exporting…') : 'Export'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
