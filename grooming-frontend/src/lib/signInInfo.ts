// "Signed in today, 10:43 am · Chrome on Windows" at the foot of the profile menu.
// The time is remembered in this browser when the user signs in.

const SIGNED_IN_KEY = 'facultytrack.signedInAt';

export function rememberSignIn(now: number = Date.now()): void {
  try {
    localStorage.setItem(SIGNED_IN_KEY, String(now));
  } catch {
    // Private browsing: the menu then shows only the browser.
  }
}

export function signedInAt(): number | null {
  try {
    const value = Number(localStorage.getItem(SIGNED_IN_KEY));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** "Chrome on Windows", "Safari on iPhone". */
export function deviceLabel(userAgent: string): string {
  const browser = /Edg\//.test(userAgent) ? 'Edge'
    : /OPR\//.test(userAgent) ? 'Opera'
      : /Firefox\//.test(userAgent) ? 'Firefox'
        : /Chrome\//.test(userAgent) ? 'Chrome'
          : /Safari\//.test(userAgent) ? 'Safari'
            : 'Browser';
  const system = /Windows/.test(userAgent) ? 'Windows'
    : /Android/.test(userAgent) ? 'Android'
      : /iPhone/.test(userAgent) ? 'iPhone'
        : /iPad/.test(userAgent) ? 'iPad'
          : /CrOS/.test(userAgent) ? 'ChromeOS'
            : /Mac OS X/.test(userAgent) ? 'macOS'
              : /Linux/.test(userAgent) ? 'Linux'
                : '';
  return system ? `${browser} on ${system}` : browser;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function clock(date: Date): string {
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? 'am' : 'pm'}`;
}

/** "Signed in today, 10:43 am", "Signed in yesterday, 6:05 pm", "Signed in 18 Dec, 9:00 am". */
export function signedInLabel(at: number, now: number = Date.now()): string {
  const date = new Date(at);
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const day = at >= startOfToday.getTime() ? 'today'
    : at >= startOfToday.getTime() - 86_400_000 ? 'yesterday'
      : `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return `Signed in ${day}, ${clock(date)}`;
}

/** "TK" for tirupathirao.kella@…, "A" for admin@…. */
export function initialsOf(email: string | null): string {
  const local = (email || '').split('@')[0];
  const parts = local.split(/[._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] || 'A')[0];
  return letters.toUpperCase();
}
