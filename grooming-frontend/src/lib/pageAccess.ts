// Which pages a signed-in user may open. The super admin switches pages off per
// account in Users -> Permissions; the server sends the pages left on with the
// signed-in user (`pages`) and refuses the switched-off pages' own calls.

// The page each screen belongs to. Screens not listed (More) are always open.
const TAB_PAGE: Record<string, string> = {
  dashboard: 'dashboard',
  analytics: 'analytics',
  escalations: 'escalations',
  overview: 'attendance',
  'daily-records': 'daily-records',
  'instructor-detail': 'daily-records',
  institutes: 'institutes',
  'instructor-management': 'instructors',
  'instructor-records': 'instructors',
  'boa-management': 'users',
  'form-responses': 'form-responses',
  support: 'support',
  'help-desk': 'help-desk',
  settings: 'settings',
  'api-keys': 'api-keys',
  webhooks: 'webhooks',
};

// The order screens are tried in when the one asked for is switched off.
const HOME_ORDER = ['dashboard', 'analytics', 'overview', 'daily-records', 'help-desk', 'support', 'institutes', 'instructor-management', 'boa-management', 'form-responses', 'escalations', 'settings', 'api-keys', 'webhooks'];

// `pages` is null until the server has said (and for older servers), which
// leaves every screen open as before.
export function canOpenTab(tab: string, pages: readonly string[] | null | undefined): boolean {
  const page = TAB_PAGE[tab];
  if (!page || !pages) return true;
  return pages.includes(page);
}

// What the signed-in account may not do on its pages ("<page>:<action>", from
// the server). Kept here so any screen can hide a switched-off button without
// it being passed down; the server refuses the action either way.
let deniedActions: readonly string[] = [];

export function setDeniedActions(list: readonly string[] | null | undefined) {
  deniedActions = Array.isArray(list) ? list : [];
}

export function canDo(page: string, action: 'add' | 'edit' | 'delete' | 'export' | 'more'): boolean {
  return !deniedActions.includes(`${page}:${action}`);
}

// The first screen this user may open among those their role can see.
export function firstOpenTab(candidates: readonly string[], pages: readonly string[] | null | undefined): string {
  return HOME_ORDER.find((tab) => candidates.includes(tab) && canOpenTab(tab, pages)) || 'more';
}
