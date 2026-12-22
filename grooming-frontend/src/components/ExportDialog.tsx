import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { cleanExportName } from '../lib/instituteForm';

export interface ExportFormat {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface ExportChoice {
  /** The typed name, made safe, without ".csv". */
  fileName: string;
  /** The ticked columns, in their usual order. */
  columns: string[];
  format: string;
}

const CSV_ONLY: ReadonlyArray<ExportFormat> = [{ value: 'csv', label: 'CSV (.csv)' }];

interface ExportDialogProps {
  open: boolean;
  /** "Export instructors" and the like. */
  title: string;
  /** The suggested file name, without ".csv". It follows the page until the user types over it. */
  defaultName: string;
  /** Every column the export can hold, in order. All are ticked when it opens. */
  columns: ReadonlyArray<string>;
  formats?: ReadonlyArray<ExportFormat>;
  /** Extra fields, such as a date range, shown under "Export as". */
  children?: ReactNode;
  /** One short line under the columns, such as how many rows will be saved. */
  note?: ReactNode;
  /**
   * Fetches what is needed and saves the file. Resolve with nothing to close the
   * pop-up, or with something to show in its place (a "sheet ready" message).
   * A thrown error is shown in the pop-up.
   */
  onExport: (choice: ExportChoice) => Promise<ReactNode | void>;
  onClose: () => void;
}

/**
 * The one Export pop-up used across the app: file name, format, and the columns
 * to include. It opens at once with the column names; the data is fetched only
 * when Export is pressed.
 */
export default function ExportDialog({
  open,
  title,
  defaultName,
  columns,
  formats = CSV_ONLY,
  children,
  note,
  onExport,
  onClose,
}: ExportDialogProps) {
  const [name, setName] = useState(defaultName);
  const [nameEdited, setNameEdited] = useState(false);
  const [format, setFormat] = useState(() => formats.find((option) => !option.disabled)?.value ?? 'csv');
  const [chosen, setChosen] = useState<string[]>([...columns]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<ReactNode>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();

  // Each time it opens: the suggested name, every column, nothing left over.
  useEffect(() => {
    if (!open) return;
    setNameEdited(false);
    setChosen([...columns]);
    setQuery('');
    setError('');
    setDone(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open && !nameEdited) setName(defaultName);
  }, [open, nameEdited, defaultName]);

  // A format that becomes unavailable (Google Sheets not set up) falls back to the first one left.
  useEffect(() => {
    if (formats.some((option) => option.value === format && !option.disabled)) return;
    const first = formats.find((option) => !option.disabled);
    if (first) setFormat(first.value);
  }, [formats, format]);

  useEffect(() => {
    if (!open) return undefined;
    // Escape closes this pop-up only, not one it was opened from.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (!busy) onClose();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open, busy, onClose]);

  const allChosen = chosen.length === columns.length;
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = chosen.length > 0 && !allChosen;
  }, [chosen.length, allChosen, open, done]);

  if (!open) return null;

  const term = query.trim().toLowerCase();
  const shown = term ? columns.filter((column) => column.toLowerCase().includes(term)) : columns;
  const toggle = (column: string) => setChosen((current) => (
    current.includes(column)
      ? current.filter((value) => value !== column)
      : columns.filter((value) => value === column || current.includes(value))
  ));
  const isCsv = format === 'csv';

  const runExport = async () => {
    if (busy) return;
    const fileName = cleanExportName(name);
    const problem = !fileName ? 'Type a file name.' : chosen.length === 0 ? 'Choose at least one column.' : '';
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await onExport({ fileName, columns: [...chosen], format });
      if (result) setDone(result);
      else onClose();
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : String(exportError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="sheet modal-overlay z-[80]"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div className="sheet-panel modal-panel max-w-lg">
        <div className="flex shrink-0 items-center justify-between gap-3 px-6 pb-2 pt-5">
          <h2 id={titleId} className="text-lg font-bold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="modal-close">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {done ? (
          <div className="px-6 pb-6 pt-2">{done}</div>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 pb-5 pt-2">
              <label className="block">
                <span className="field-label">File name</span>
                <span className="relative block">
                  <input
                    type="text"
                    value={name}
                    maxLength={100}
                    onChange={(event) => { setName(event.target.value); setNameEdited(true); }}
                    className={`field-input ${isCsv ? 'pr-14' : ''}`}
                  />
                  {isCsv && (
                    <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">.csv</span>
                  )}
                </span>
              </label>

              <label className="block">
                <span className="field-label">Export as</span>
                <select value={format} onChange={(event) => setFormat(event.target.value)} className="field-input">
                  {formats.map((option) => (
                    <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>
                  ))}
                </select>
              </label>

              {children}

              <fieldset>
                <legend className="field-label flex w-full items-center justify-between">
                  Select columns
                  <span className="text-xs font-normal text-slate-500">{chosen.length} of {columns.length}</span>
                </legend>
                <div className="overflow-hidden rounded-md border border-slate-200">
                  <div className="flex items-center gap-3 border-b border-slate-200 bg-slate-50 px-3 py-2">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allChosen}
                      onChange={() => setChosen(allChosen ? [] : [...columns])}
                      aria-label={allChosen ? 'Clear all columns' : 'Select all columns'}
                      className="h-4 w-4 shrink-0 rounded border-slate-300 accent-indigo-600"
                    />
                    <span className="relative block flex-1">
                      <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                      <input
                        type="search"
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Search"
                        aria-label="Search columns"
                        className="h-8 w-full rounded-md border border-slate-200 bg-white pl-8 pr-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </span>
                  </div>
                  {/* About nine rows show; the rest scroll. */}
                  <ul className="max-h-72 overflow-y-auto py-1" aria-label="Columns to export">
                    {shown.map((column) => (
                      <li key={column}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
                          <input
                            type="checkbox"
                            checked={chosen.includes(column)}
                            onChange={() => toggle(column)}
                            className="h-4 w-4 shrink-0 rounded border-slate-300 accent-indigo-600"
                          />
                          {column}
                        </label>
                      </li>
                    ))}
                    {shown.length === 0 && <li className="px-3 py-3 text-sm text-slate-500">No column matches “{query.trim()}”.</li>}
                  </ul>
                </div>
                {note && <p className="mt-2 text-xs text-slate-500">{note}</p>}
              </fieldset>

              {error && <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm font-medium text-rose-700">{error}</p>}
            </div>

            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 px-6 py-4">
              <button type="button" onClick={onClose} disabled={busy} className="btn-secondary">Cancel</button>
              <button type="button" onClick={() => { void runExport(); }} disabled={busy} className="btn-primary min-w-28">
                {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
                {busy ? 'Exporting…' : 'Export'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
