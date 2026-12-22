import { androidAppBridge } from '../attendanceExport.ts';

// The Help page: the user manuals and the tablet setup guide, opened from the
// ? button in the top bar (and from More on a phone). It needs no sign-in.
export const HELP_PATH = '/help';

export function isHelpPath(pathname: string = typeof window === 'undefined' ? '' : window.location.pathname): boolean {
  return (pathname.replace(/\/+$/, '') || '/') === HELP_PATH;
}

export type HelpDocKey = 'user' | 'campus' | 'tablet';

export interface HelpDoc {
  key: HelpDocKey;
  label: string;
  /** Who the document is for, shown under its name. */
  audience: string;
  /** Only admins and super admins see it. */
  adminOnly: boolean;
}

export const HELP_DOCS: readonly HelpDoc[] = [
  { key: 'user', label: 'User manual', audience: 'Admins and super admins', adminOnly: true },
  { key: 'campus', label: 'Campus manual', audience: 'BOAs at the institute', adminOnly: false },
  { key: 'tablet', label: 'Tablet setup', audience: 'Setting up the attendance tablet', adminOnly: false },
];

/** The documents a role sees: admins see all three, everyone else the campus ones. */
export function helpDocsFor(elevated: boolean): HelpDoc[] {
  return HELP_DOCS.filter((doc) => elevated || !doc.adminOnly);
}

/** The document to show for a ?doc= value, falling back to the first one allowed. */
export function pickHelpDoc(requested: string | null, docs: readonly HelpDoc[]): HelpDoc {
  return docs.find((doc) => doc.key === requested) ?? docs[0];
}

/** Opens Help in a new browser tab; inside the Android app it opens in place. */
export function openHelp(): void {
  if (androidAppBridge()) {
    window.location.assign(HELP_PATH);
    return;
  }
  window.open(HELP_PATH, '_blank', 'noopener');
}
