import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ExternalLink } from 'lucide-react';
import { apiFetch } from '../api';
import { API_BASE } from '../config';
import { saveCsvFile } from '../attendanceExport';
import { localDateValue, rangeForPreset, type DateRange } from '../attendanceFilters';
import { isNativeApp } from '../lib/platform';
import { createGoogleSheet, loadGoogleOAuth, requestSheetsAccess } from '../lib/googleSheets';
import {
  FORM_EXPORT_COLUMNS,
  formResponsesCsv,
  formResponsesTable,
  thisMonthRange,
  type FormResponse,
} from '../lib/instituteForm';
import ExportDialog, { type ExportChoice, type ExportFormat } from './ExportDialog';

type ExportPreset = 'today' | 'last_week' | 'this_month' | 'custom';

const PRESETS: ReadonlyArray<{ value: ExportPreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'last_week', label: 'Last 7 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'custom', label: 'Custom range' },
];

const SHEET_TAB = 'Form Responses';

function rangeFor(preset: ExportPreset, today: string, custom: DateRange): DateRange {
  if (preset === 'this_month') return thisMonthRange(today);
  if (preset === 'custom') return custom;
  return rangeForPreset(preset, today);
}

function defaultName(range: DateRange): string {
  if (!range.from || !range.to) return 'form-responses';
  return range.from === range.to ? `form-responses-${range.from}` : `form-responses-${range.from}_to_${range.to}`;
}

interface FormResponsesExportDialogProps {
  open: boolean;
  onClose: () => void;
}

/** Form Responses' Export: the shared pop-up, plus the dates and a Google Sheets option. */
export default function FormResponsesExportDialog({ open, onClose }: FormResponsesExportDialogProps) {
  const [today, setToday] = useState(() => localDateValue());
  const [preset, setPreset] = useState<ExportPreset>('last_week');
  const [custom, setCustom] = useState<DateRange>({ from: '', to: '' });
  const [sheetsClientId, setSheetsClientId] = useState<string | null | undefined>(undefined);

  const range = useMemo(() => rangeFor(preset, today, custom), [preset, today, custom]);
  const rangeError = preset === 'custom'
    ? (!custom.from || !custom.to ? 'Choose a From and a To date.' : custom.from > custom.to ? 'From must be on or before To.' : '')
    : '';

  // Each time it opens: fresh dates.
  useEffect(() => {
    if (!open) return;
    setToday(localDateValue());
    setPreset('last_week');
    setCustom({ from: '', to: '' });
  }, [open]);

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

  const formats: ExportFormat[] = [
    { value: 'sheets', label: sheetsClientId === null ? 'Google Sheets (not set up)' : 'Google Sheets', disabled: sheetsClientId === null },
    { value: 'csv', label: 'CSV (.csv)' },
  ];

  const runExport = async ({ fileName, columns, format }: ExportChoice) => {
    if (rangeError) throw new Error(rangeError);
    if (format === 'sheets' && !sheetsClientId) throw new Error('Google Sheets is still loading. Try again in a moment.');
    // Google's window must open straight from the click, before anything else waits.
    const access = format === 'sheets' && sheetsClientId ? requestSheetsAccess(sheetsClientId) : null;
    const params = new URLSearchParams({ from: range.from, to: range.to, export: '1' });
    const [token, data] = await Promise.all([
      access,
      apiFetch<FormResponse[]>(`/api/v2/form-responses?${params.toString()}`),
    ]);
    const rows = (Array.isArray(data) ? data : []).slice().sort((a, b) => (
      b.form_date.localeCompare(a.form_date) || a.college_name.localeCompare(b.college_name)
    ));
    if (rows.length === 0) throw new Error('There are no responses in these dates, so nothing was exported.');
    // Picture links are permanent (public Cloudflare links, else the API's own), so they keep working once shared.
    const options = { linkBase: API_BASE || window.location.origin };
    if (format === 'csv') {
      await saveCsvFile(`${fileName}.csv`, formResponsesCsv(rows, columns, options));
      return undefined;
    }
    const url = await createGoogleSheet(token as string, fileName, SHEET_TAB, formResponsesTable(rows, columns, options));
    return (
      <div className="flex flex-col items-center gap-2.5 py-4 text-center">
        <CheckCircle2 size={40} className="text-emerald-600" aria-hidden="true" />
        <p className="text-base font-semibold text-slate-800">Google Sheet ready</p>
        <p className="text-sm text-slate-500">
          "{fileName}" with {rows.length} {rows.length === 1 ? 'response' : 'responses'} is in your Google Drive.
        </p>
        <div className="mt-2 flex gap-2">
          <button type="button" onClick={onClose} className="btn-secondary">Close</button>
          <a href={url} target="_blank" rel="noopener noreferrer" className="btn-primary">
            Open Google Sheet
            <ExternalLink size={15} aria-hidden="true" />
          </a>
        </div>
      </div>
    );
  };

  return (
    <ExportDialog
      open={open}
      title="Export form responses"
      defaultName={defaultName(range)}
      columns={FORM_EXPORT_COLUMNS}
      formats={formats}
      note="The responses for these dates are fetched when you press Export."
      onClose={onClose}
      onExport={runExport}
    >
      <div>
        <label className="block">
          <span className="field-label">Dates</span>
          <select value={preset} onChange={(event) => setPreset(event.target.value as ExportPreset)} className="field-input">
            {PRESETS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        {preset === 'custom' && (
          <div className="mt-2.5 grid grid-cols-2 gap-3">
            <label className="block">
              <span className="filter-label">From</span>
              <input type="date" value={custom.from} max={custom.to || today} onChange={(event) => setCustom((current) => ({ ...current, from: event.target.value }))} className="field-input" />
            </label>
            <label className="block">
              <span className="filter-label">To</span>
              <input type="date" value={custom.to} min={custom.from || undefined} max={today} onChange={(event) => setCustom((current) => ({ ...current, to: event.target.value }))} className="field-input" />
            </label>
          </div>
        )}
      </div>
    </ExportDialog>
  );
}
