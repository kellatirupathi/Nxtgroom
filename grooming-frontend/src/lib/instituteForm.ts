// Shared pieces of the institute grooming-photo form: the public page each
// institute fills in from its own link, and the admin Form Responses table.
import { parseCsv } from '../csvParse.ts';
import { csvCell } from '../attendanceExport.ts';

export const FORM_MAX_PHOTOS = 50;
// Photos are sent a few at a time: each request stays under the server's
// 10 MB limit and carries at most 10 photos.
export const FORM_UPLOAD_BATCH_BYTES = 8 * 1024 * 1024;
export const FORM_UPLOAD_BATCH_PHOTOS = 10;

// The photos to send, as groups (by position) to send one after another:
// in order, each group at most `maxBytes` and `maxCount` photos (a single
// photo larger than `maxBytes` goes on its own).
export function uploadBatches(
  sizes: readonly number[],
  maxBytes: number = FORM_UPLOAD_BATCH_BYTES,
  maxCount: number = FORM_UPLOAD_BATCH_PHOTOS,
): number[][] {
  const batches: number[][] = [];
  let current: number[] = [];
  let bytes = 0;
  sizes.forEach((size, index) => {
    if (current.length && (bytes + size > maxBytes || current.length >= maxCount)) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(index);
    bytes += size;
  });
  if (current.length) batches.push(current);
  return batches;
}
export const FORM_MAX_FILE_MB = 10;
export const FORM_MAX_FILE_BYTES = FORM_MAX_FILE_MB * 1024 * 1024;
export const FORM_TITLE = 'Daily Appearance Photo Submission';

export type FormStatus = 'yes' | 'no';
export type FormReason = 'wfh' | 'university_holiday' | 'other';
export type FormSource = 'automatic' | 'manual';

export const FORM_STATUS_OPTIONS: ReadonlyArray<{ value: FormStatus; label: string }> = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

export const FORM_REASON_OPTIONS: ReadonlyArray<{ value: FormReason; label: string }> = [
  { value: 'wfh', label: 'WFH' },
  { value: 'university_holiday', label: 'University Holiday' },
  { value: 'other', label: 'Other' },
];

export const FORM_SOURCE_OPTIONS: ReadonlyArray<{ value: FormSource; label: string }> = [
  { value: 'automatic', label: 'Automatic' },
  { value: 'manual', label: 'Manual' },
];

// How a person in a photo got their name: read from the label printed next to
// them, chosen by the submitter, or not named.
export type PersonSource = 'label' | 'manual' | 'none';

// One person cut out of a form photo (by the server, after the form is sent).
export interface FormPerson {
  id: string;
  instructor_id: string | null;
  name: string | null;
  employee_id: string | null;
  source: PersonSource;
  box: { left: number; top: number; width: number; height: number } | null;
  crop_url: string | null;
}

// The people in a photo are found in the background after the form is sent:
// "pending" until then, "failed" when the photo could not be read.
export type PeopleStatus = 'pending' | 'done' | 'failed';

export interface FormPhoto {
  id: string;
  /** The photo's permanent public Cloudflare link (when the bucket's public address is set), for exports. */
  public_url?: string | null;
  /** The photo's permanent link on the API (anyone with it can view), for exports without a public address. */
  share_path?: string | null;
  url: string | null;
  thumb_url: string | null;
  people_status?: PeopleStatus;
  people?: FormPerson[];
}

export interface PeopleProgress {
  // Photos whose people are still being found, or could not be read.
  pending: number;
  failed: number;
}

export function peopleProgress(photos: readonly FormPhoto[]): PeopleProgress {
  return {
    pending: photos.filter((photo) => photo.people_status === 'pending').length,
    failed: photos.filter((photo) => photo.people_status === 'failed').length,
  };
}

export interface PersonRow extends FormPerson {
  key: string;
  matched: boolean;
  label: string;
}

// Everyone across a response's photos for the Name | ID | Image table: named
// people first (A-Z, each once), then the people left without a name, in
// photo order.
export function peopleRows(photos: readonly FormPhoto[]): PersonRow[] {
  const named = new Map<string, PersonRow>();
  const others: PersonRow[] = [];
  photos.forEach((photo) => {
    (photo.people ?? []).forEach((person, personIndex) => {
      // Named from the instructor list, or by the name printed in the photo.
      const matched = Boolean(person.name);
      const row: PersonRow = {
        ...person,
        key: `${photo.id}-${person.id || personIndex}`,
        matched,
        label: matched ? String(person.name) : 'Not named',
      };
      if (!matched) {
        others.push(row);
        return;
      }
      const identity = person.instructor_id || `printed:${(person.employee_id || person.name || '').toLowerCase()}`;
      if (!named.has(identity)) named.set(identity, row);
    });
  });
  const sorted = [...named.values()].sort((left, right) => left.label.localeCompare(right.label, undefined, { sensitivity: 'base' }));
  return [...sorted, ...others];
}

export interface PeopleCount {
  identified: number;
  unknown: number;
}

export function peopleCount(photos: readonly FormPhoto[]): PeopleCount {
  const rows = peopleRows(photos);
  return {
    identified: rows.filter((row) => row.matched).length,
    unknown: rows.filter((row) => !row.matched).length,
  };
}

export interface FormResponse {
  _id: string;
  college_id: string;
  college_name: string;
  form_date: string;
  status: FormStatus;
  submitted_by: string;
  reason: FormReason | null;
  reason_other: string;
  reason_label: string;
  photos: FormPhoto[];
  photo_links: string[];
  source: FormSource;
  submitted_at: string | null;
  updated_at: string | null;
  edit_count: number;
}

export interface PublicFormData {
  institute: { name: string; location: string };
  date: string;
  today: string;
  limits: { max_photos: number; max_file_mb: number };
  response: FormResponse | null;
}

export interface FormLink {
  college_id: string;
  name: string;
  location: string;
  token: string;
  path: string;
}

export function statusLabel(status: string | null | undefined): string {
  return FORM_STATUS_OPTIONS.find((option) => option.value === status)?.label ?? '';
}

export function sourceLabel(source: string | null | undefined): string {
  return FORM_SOURCE_OPTIONS.find((option) => option.value === source)?.label ?? 'Automatic';
}

// The reason column: the chosen reason, or "Other" for anything typed in.
export function reasonCategory(reason: string | null | undefined): string {
  return FORM_REASON_OPTIONS.find((option) => option.value === reason)?.label ?? '';
}

// ---- dates ------------------------------------------------------------------

function realDate(year: number, month: number, day: number): boolean {
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

// 2026-11-23 -> 23_11_2026, the date as the form's address writes it.
export function urlDateFromKey(key: string): string {
  const [year, month, day] = key.split('-');
  return `${day}_${month}_${year}`;
}

// 23_11_2026 -> 2026-11-23, or null for anything that is not a real date.
export function keyFromUrlDate(value: string): string | null {
  const match = /^(\d{2})_(\d{2})_(\d{4})$/.exec(value);
  if (!match) return null;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return realDate(year, month, day) ? `${match[3]}-${match[2]}-${match[1]}` : null;
}

// 2026-11-23 -> 23-11-2026
export function displayDate(key: string): string {
  const [year, month, day] = String(key || '').split('-');
  return year && month && day ? `${day}-${month}-${year}` : '';
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// 2026-11-23 -> 23 Nov 2026
export function longDate(key: string): string {
  const [year, month, day] = String(key || '').split('-').map(Number);
  if (!year || !month || !day) return '';
  return `${day} ${MONTH_NAMES[month - 1]} ${year}`;
}

export function formatMoment(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export const MONTH_TITLES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export interface CalendarDay {
  key: string;
  day: number;
  inMonth: boolean;
}

function keyFromUtc(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

// The days shown for a month (1-12) in the form's calendar, in whole weeks
// starting on Monday, with the neighbouring months' days filling the edges.
export function calendarDays(year: number, month: number): CalendarDay[] {
  const offset = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const total = Math.ceil((offset + daysInMonth) / 7) * 7;
  return Array.from({ length: total }, (_, index) => {
    const date = new Date(Date.UTC(year, month - 1, 1 - offset + index));
    return { key: keyFromUtc(date), day: date.getUTCDate(), inMonth: date.getUTCMonth() === month - 1 };
  });
}

// The month (1-12) a number of months away, keeping the year in step.
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}

// The day before a YYYY-MM-DD date.
export function dayBefore(key: string): string {
  const [year, month, day] = key.split('-').map(Number);
  return keyFromUtc(new Date(Date.UTC(year, month - 1, day - 1)));
}

// /form/<slug>/<token>, with /DD_MM_YYYY when a date is given.
export function formPagePath(slug: string, token: string, dateKey?: string | null): string {
  const base = `/form/${slug}/${token}`;
  return dateKey ? `${base}/${urlDateFromKey(dateKey)}` : base;
}

// ---- importing an existing sheet -------------------------------------------

export interface FormImportRow {
  row: number;
  date: string;
  status: string;
  university: string;
  picture: string;
  submitted_by: string;
  reason: string;
  timestamp: string;
}

export const IMPORT_TEMPLATE_HEADERS = [
  'Timestamp',
  'Date',
  'Photo Submission Status',
  'University Name',
  'Grooming Picture',
  'Submitted By',
  'Reason for Non Submission',
] as const;

type ImportField = Exclude<keyof FormImportRow, 'row'>;

const REQUIRED_IMPORT_FIELDS: ReadonlyArray<[ImportField, string]> = [
  ['date', 'Date'],
  ['status', 'Photo Submission Status'],
  ['university', 'University Name'],
  ['submitted_by', 'Submitted By'],
];

function headerField(header: string): ImportField | null {
  const name = header.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!name) return null;
  if (name === 'timestamp' || name === 'submitted at') return 'timestamp';
  if (name === 'date' || name === 'form date') return 'date';
  if (name.includes('status')) return 'status';
  if (name.includes('university') || name.includes('institute') || name.includes('campus')) return 'university';
  if (name.includes('submitted by')) return 'submitted_by';
  if (name.includes('reason')) return 'reason';
  if (name.includes('picture') || name.includes('photo') || name.includes('image')) return 'picture';
  return null;
}

// The rows of a CSV exported from the Google Form's sheet (or the template),
// matched to the form's questions by their column titles.
export function importRowsFromCsv(text: string): { rows: FormImportRow[]; error?: string } {
  const parsed = parseCsv(text);
  if (parsed.length < 2) return { rows: [], error: 'The file has no rows under its header.' };
  const [header, ...body] = parsed;
  const columns = new Map<ImportField, number>();
  header.cells.forEach((cell, index) => {
    const field = headerField(cell);
    if (field && !columns.has(field)) columns.set(field, index);
  });
  const missing = REQUIRED_IMPORT_FIELDS.filter(([field]) => !columns.has(field)).map(([, title]) => title);
  if (missing.length) {
    return { rows: [], error: `The file is missing these columns: ${missing.join(', ')}.` };
  }
  const read = (cells: string[], field: ImportField) => {
    const index = columns.get(field);
    return index === undefined ? '' : String(cells[index] ?? '').trim();
  };
  const rows = body.map(({ row, cells }) => ({
    row,
    date: read(cells, 'date'),
    status: read(cells, 'status'),
    university: read(cells, 'university'),
    picture: read(cells, 'picture'),
    submitted_by: read(cells, 'submitted_by'),
    reason: read(cells, 'reason'),
    timestamp: read(cells, 'timestamp'),
  }));
  return { rows };
}

export function importTemplateCsv(): string {
  const example = [
    '23/11/2026 10:04:31',
    '23-11-2026',
    'Yes',
    'Aurora University',
    'https://drive.google.com/open?id=example',
    'Ravi Kumar',
    '',
  ];
  const holiday = ['23/11/2026 18:10:00', '23-11-2026', 'No', 'GMRIT', '', 'Sita Devi', 'University Holiday'];
  return [IMPORT_TEMPLATE_HEADERS, example, holiday].map((row) => row.map(csvCell).join(',')).join('\r\n');
}

// ---- export -------------------------------------------------------------------

export interface ExportOptions {
  /** The API's address, which a photo's permanent link starts with ('' when on the same site). */
  linkBase?: string;
}

// A photo's link in an export, one that keeps working after the export is
// shared: its public Cloudflare link, else its permanent link on the API, else
// the short-lived storage link.
function exportPhotoLink(photo: FormPhoto, linkBase: string): string | null {
  if (photo.public_url) return photo.public_url;
  return photo.share_path ? `${linkBase.replace(/\/+$/, '')}${photo.share_path}` : photo.url;
}

const EXPORT_COLUMNS: ReadonlyArray<[string, (row: FormResponse, options: ExportOptions) => unknown]> = [
  ['Date', (row) => displayDate(row.form_date)],
  ['University Name', (row) => row.college_name],
  ['Photo Submission Status', (row) => statusLabel(row.status)],
  ['Appearance Picture', (row, options) => [
    ...row.photos.map((photo) => exportPhotoLink(photo, options.linkBase ?? '')).filter(Boolean),
    ...row.photo_links,
  ].join(' , ')],
  ['Photos', (row) => row.photos.length + row.photo_links.length],
  ['People Identified', (row) => peopleRows(row.photos)
    .filter((person) => person.matched)
    .map((person) => (person.employee_id ? `${person.label} (${person.employee_id})` : person.label))
    .join('; ')],
  ['Unknown People', (row) => peopleRows(row.photos).filter((person) => !person.matched).length],
  ['Submitted By', (row) => row.submitted_by],
  ['Reason for Non Submission', (row) => row.reason_label],
  ['Type', (row) => sourceLabel(row.source)],
  ['Submitted At', (row) => formatMoment(row.submitted_at)],
  ['Last Updated', (row) => formatMoment(row.updated_at)],
];

/** Every column an export can hold, in order. */
export const FORM_EXPORT_COLUMNS: ReadonlyArray<string> = EXPORT_COLUMNS.map(([title]) => title);

function chosenColumns(columns?: ReadonlyArray<string>) {
  if (!columns) return EXPORT_COLUMNS;
  const wanted = new Set(columns);
  return EXPORT_COLUMNS.filter(([title]) => wanted.has(title));
}

/** The export as rows of cells, heading row first (for a Google Sheet). */
export function formResponsesTable(rows: FormResponse[], columns?: ReadonlyArray<string>, options: ExportOptions = {}): Array<Array<string | number>> {
  const picked = chosenColumns(columns);
  return [
    picked.map(([title]) => title),
    ...rows.map((row) => picked.map(([, read]) => {
      const value = read(row, options);
      return typeof value === 'number' ? value : value == null ? '' : String(value);
    })),
  ];
}

export function formResponsesCsv(rows: FormResponse[], columns?: ReadonlyArray<string>, options: ExportOptions = {}): string {
  const picked = chosenColumns(columns);
  const header = picked.map(([title]) => csvCell(title)).join(',');
  const lines = rows.map((row) => picked.map(([, read]) => csvCell(read(row, options))).join(','));
  return [header, ...lines].join('\r\n');
}

/** A typed file name made safe: no folder or reserved characters, no ".csv", at most 100 characters. */
export function cleanExportName(name: string): string {
  return name
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\s*\.csv$/i, '')
    .slice(0, 100)
    .trim();
}

/** From the 1st of this month to today. */
export function thisMonthRange(today: string): { from: string; to: string } {
  return { from: `${today.slice(0, 8)}01`, to: today };
}

export function formResponsesFileName(from: string, to: string): string {
  if (!from && !to) return 'form-responses-all.csv';
  return from === to || !to ? `form-responses-${from}.csv` : `form-responses-${from}_to_${to}.csv`;
}

// ---- photos -------------------------------------------------------------------

// Photos are sent and stored as taken: same size, same quality.
const AS_TAKEN_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
// The most one photo can be when sent (the server takes 10 MB a request).
export const FORM_SEND_MAX_BYTES = Math.floor(9.5 * 1024 * 1024);
// A photo in another format, or one too big to send, becomes a JPEG at full
// size and the highest quality that fits; only a photo that cannot fit even
// then is made smaller, step by step.
const JPEG_QUALITIES = [0.95, 0.92, 0.9, 0.85];
const SIZE_STEPS = [1, 0.85, 0.7, 0.5];
// Phones cannot draw a picture larger than about 16 million pixels.
const CANVAS_MAX_PIXELS = 16_000_000;
// The largest photo that can be chosen.
export const FORM_MAX_ORIGINAL_MB = 50;
export const FORM_MAX_ORIGINAL_BYTES = FORM_MAX_ORIGINAL_MB * 1024 * 1024;
// Everything the photo picker offers (some phones and computers give photos
// no type, only a name).
export const FORM_PHOTO_ACCEPT = 'image/*,.jpg,.jpeg,.jfif,.png,.webp,.gif,.bmp,.tif,.tiff,.heic,.heif,.avif';
const IMAGE_NAME = /\.(jpe?g|jfif|png|webp|gif|bmp|tiff?|heic|heif|avif)$/i;

// Whether a chosen file can be a photo: an image type, a photo's name, or no
// type at all (opening it tells).
export function looksLikePhoto(file: { name: string; type: string }): boolean {
  return !file.type || file.type.startsWith('image/') || IMAGE_NAME.test(file.name);
}

// iPhone and some Android cameras save HEIC photos, which only some browsers
// (Safari) can open.
export function isHeicPhoto(file: { name: string; type: string }): boolean {
  return /^image\/hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
}

function imageElementOf(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('The photo could not be opened')); };
    image.src = url;
  });
}

// Opens any photo this browser can show, turned the right way up.
export async function openAnyPhoto(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Some formats (BMP, GIF, AVIF on older phones) open only as a picture.
    const image = await imageElementOf(file);
    return createImageBitmap(image);
  }
}

function jpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

// The photo as a JPEG at full size (or as close to it as a phone can draw)
// and the highest quality that stays within what can be sent.
async function fullQualityJpeg(bitmap: ImageBitmap, name: string): Promise<File> {
  const fits = Math.min(1, Math.sqrt(CANVAS_MAX_PIXELS / (bitmap.width * bitmap.height)));
  for (const step of SIZE_STEPS) {
    const scale = fits * step;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    try {
      const context = canvas.getContext('2d');
      if (!context) continue;
      // See-through parts (PNG, GIF) come out white, not black.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of JPEG_QUALITIES) {
        const blob = await jpegBlob(canvas, quality);
        if (blob && blob.size <= FORM_SEND_MAX_BYTES) {
          return new File([blob], `${name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`, { type: 'image/jpeg' });
        }
      }
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
  throw new Error('The photo is too large to send');
}

// Any photo, of any size, is accepted and kept at its full quality: a JPG,
// PNG or WebP is sent exactly as taken. Another format (HEIC in Safari, BMP,
// GIF, AVIF) becomes a JPEG at full size and high quality; one this browser
// cannot open (TIFF in Chrome) is sent as it is, and the server turns it into
// a full-size JPEG. Only a photo too big to send at all (over 9.5 MB) is
// re-saved, at full size and the highest quality that fits.
export async function prepareFormPhoto(file: File): Promise<File> {
  if (AS_TAKEN_TYPES.has(file.type) && file.size <= FORM_SEND_MAX_BYTES) return file;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await openAnyPhoto(file);
    return await fullQualityJpeg(bitmap, file.name);
  } catch {
    if (isHeicPhoto(file)) {
      throw new Error(`${file.name} is a HEIC photo, which this browser cannot open. Open this form in Safari, or choose the photo as JPG (on iPhone: Settings > Camera > Formats > Most Compatible).`);
    }
    if (file.size <= FORM_SEND_MAX_BYTES) return file;
    throw new Error(`${file.name} could not be opened. Choose the photo again from the phone's camera or gallery.`);
  } finally {
    bitmap?.close();
  }
}
