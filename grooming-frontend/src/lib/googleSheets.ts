// Saving a table as a new Google Sheet in the signed-in person's own Drive.
// The browser asks Google for permission (a Google pop-up, once an hour at
// most) and talks to the Sheets API directly; nothing passes through our server.
// The permission is "drive.file": the app can only see the files it makes.

const GSI_SRC = 'https://accounts.google.com/gsi/client';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken: (options?: { prompt?: string }) => void;
}

interface GoogleOAuth {
  accounts?: {
    oauth2?: {
      initTokenClient: (options: {
        client_id: string;
        scope: string;
        callback: (response: TokenResponse) => void;
        error_callback?: (error: { type?: string; message?: string }) => void;
      }) => TokenClient;
    };
  };
}

function googleOAuth() {
  return (window as unknown as { google?: GoogleOAuth }).google?.accounts?.oauth2;
}

let scriptPromise: Promise<void> | null = null;

/** Loads Google's sign-in script once. Call it early (when the export opens), so the pop-up opens straight from the click. */
export function loadGoogleOAuth(): Promise<void> {
  if (googleOAuth()) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise<void>((resolve, reject) => {
    const fail = () => {
      scriptPromise = null;
      reject(new Error('Google could not be reached. Check the internet connection and try again.'));
    };
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`);
    const script = existing ?? document.createElement('script');
    script.addEventListener('load', () => (googleOAuth() ? resolve() : fail()), { once: true });
    script.addEventListener('error', fail, { once: true });
    if (!existing) {
      script.src = GSI_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  });
  return scriptPromise;
}

let cached: { clientId: string; token: string; expiresAt: number } | null = null;

/**
 * Asks Google for permission to make files in the person's Drive. Call it
 * straight from a click (before any other await), or the browser may block the
 * Google pop-up.
 */
export function requestSheetsAccess(clientId: string): Promise<string> {
  if (cached && cached.clientId === clientId && cached.expiresAt > Date.now() + 60_000) return Promise.resolve(cached.token);
  const oauth = googleOAuth();
  if (!oauth) return Promise.reject(new Error('Google is still loading. Try again in a moment.'));
  return new Promise<string>((resolve, reject) => {
    const client = oauth.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (response) => {
        if (!response.access_token) {
          reject(new Error(response.error === 'access_denied' ? 'Google access was not allowed, so no sheet was made.' : 'Google did not allow access. Try again.'));
          return;
        }
        cached = { clientId, token: response.access_token, expiresAt: Date.now() + (response.expires_in ?? 3600) * 1000 };
        resolve(response.access_token);
      },
      error_callback: (error) => {
        reject(new Error(error.type === 'popup_closed'
          ? 'The Google window was closed, so no sheet was made.'
          : error.type === 'popup_failed_to_open'
            ? 'The browser blocked the Google window. Allow pop-ups for this site and try again.'
            : 'Google sign-in did not finish. Try again.'));
      },
    });
    client.requestAccessToken({ prompt: '' });
  });
}

async function sheetsCall<T>(token: string, url: string, init: { method: string; body: unknown }): Promise<T> {
  const response = await fetch(url, {
    method: init.method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(init.body),
  });
  if (response.status === 401) cached = null;
  if (!response.ok) {
    let detail = '';
    try {
      detail = ((await response.json()) as { error?: { message?: string } })?.error?.message || '';
    } catch {
      detail = '';
    }
    if (response.status === 403 && /has not been used|is disabled/i.test(detail)) {
      throw new Error('The Google Sheets API is not turned on for this app yet. Ask the administrator to enable it in Google Cloud.');
    }
    throw new Error(detail ? `Google Sheets: ${detail}` : `Google Sheets did not accept the export (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

/** Makes a new Google Sheet called `title` holding `rows` (heading row first) and returns its link. */
export async function createGoogleSheet(token: string, title: string, tabName: string, rows: Array<Array<string | number>>): Promise<string> {
  const created = await sheetsCall<{ spreadsheetId: string; spreadsheetUrl: string; sheets?: Array<{ properties?: { sheetId?: number } }> }>(
    token,
    SHEETS_API,
    {
      method: 'POST',
      body: {
        properties: { title },
        sheets: [{ properties: { title: tabName, gridProperties: { frozenRowCount: 1 } } }],
      },
    },
  );
  const id = encodeURIComponent(created.spreadsheetId);
  const range = encodeURIComponent(`'${tabName.replace(/'/g, "''")}'!A1`);
  // RAW: every cell is stored as typed, so nothing is read as a formula.
  await sheetsCall(token, `${SHEETS_API}/${id}/values/${range}?valueInputOption=RAW`, { method: 'PUT', body: { values: rows } });
  const sheetId = created.sheets?.[0]?.properties?.sheetId ?? 0;
  const columnCount = rows[0]?.length ?? 0;
  if (columnCount > 0) {
    await sheetsCall(token, `${SHEETS_API}/${id}:batchUpdate`, {
      method: 'POST',
      body: {
        requests: [
          {
            repeatCell: {
              range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
              cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: 0.93, green: 0.95, blue: 0.99 } } },
              fields: 'userEnteredFormat(textFormat,backgroundColor)',
            },
          },
        ],
      },
    }).catch(() => undefined);
  }
  return created.spreadsheetUrl;
}
