// Developers: API keys and webhooks, managed from the app, and the public API
// (/api/public/v1) they open. See grooming_api_node/src/services/developerAccess.js.

import { apiFetch, apiJson } from '../api.ts';
import { API_BASE } from '../config.ts';

export type ScopeAction = 'read' | 'write' | 'delete';
export const SCOPE_ACTIONS: ScopeAction[] = ['read', 'write', 'delete'];
export type Scopes = Partial<Record<string, ScopeAction[]>>;

export interface ScopeOption {
  key: string;
  label: string;
  actions: ScopeAction[];
  // Actions the account cannot give right now, with why (a switched-off page).
  unavailable: Partial<Record<ScopeAction, string>>;
}

export interface EventOption {
  key: string;
  resource: string;
  label: string;
}

export interface DeveloperCatalog {
  role: string;
  institute_id: string | null;
  scopes: ScopeOption[];
  events: EventOption[];
  key_expiry_days: number[];
  requires_https: boolean;
}

export type KeyState = 'active' | 'expired' | 'revoked';

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: Scopes;
  owner_email: string;
  owner_role: string;
  institute_id: string | null;
  state: KeyState;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
}

export interface Webhook {
  id: string;
  name: string;
  url: string;
  events: string[];
  active: boolean;
  owner_email: string;
  owner_role: string;
  institute_id: string | null;
  secret_hint: string | null;
  created_at: string;
  updated_at: string;
  last_delivery_at: string | null;
  last_delivery_status: 'delivered' | 'retrying' | 'failed' | null;
  failing_since: string | null;
  disabled_reason: string | null;
}

export type DeliveryStatus = 'queued' | 'processing' | 'delivered' | 'failed' | 'skipped';

export interface WebhookDelivery {
  id: string;
  event_id: string;
  type: string;
  status: DeliveryStatus;
  attempts: number;
  response_status: number | null;
  response_snippet: string | null;
  error: string | null;
  duration_ms: number | null;
  created_at: string;
  delivered_at: string | null;
  next_attempt_at: string | null;
  payload: unknown;
}

const BASE = '/api/v2/developer';

export function fetchCatalog() {
  return apiFetch<DeveloperCatalog>(`${BASE}/catalog`);
}

export function fetchKeys(everyone = false) {
  return apiFetch<{ keys: ApiKey[] }>(`${BASE}/keys${everyone ? '?owner=all' : ''}`);
}

export function createKey(input: { name: string; scopes: Scopes; expires_in_days: number | null }) {
  return apiJson<{ key: ApiKey; secret: string }>(`${BASE}/keys`, { method: 'POST', body: input });
}

export function revokeKey(id: string) {
  return apiJson<{ key: ApiKey }>(`${BASE}/keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function fetchWebhooks(everyone = false) {
  return apiFetch<{ webhooks: Webhook[] }>(`${BASE}/webhooks${everyone ? '?owner=all' : ''}`);
}

export interface WebhookInput {
  name: string;
  url: string;
  events: string[];
  active?: boolean;
}

export function createWebhook(input: WebhookInput) {
  return apiJson<{ webhook: Webhook; secret: string }>(`${BASE}/webhooks`, { method: 'POST', body: input });
}

export function updateWebhook(id: string, input: Partial<WebhookInput>) {
  return apiJson<{ webhook: Webhook }>(`${BASE}/webhooks/${encodeURIComponent(id)}`, { method: 'PATCH', body: input });
}

export function deleteWebhook(id: string) {
  return apiJson<{ deleted: boolean }>(`${BASE}/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function rotateWebhookSecret(id: string) {
  return apiJson<{ webhook: Webhook; secret: string }>(`${BASE}/webhooks/${encodeURIComponent(id)}/rotate-secret`, { method: 'POST' });
}

export function sendTestEvent(id: string) {
  return apiJson<{ delivery: WebhookDelivery }>(`${BASE}/webhooks/${encodeURIComponent(id)}/test`, { method: 'POST' });
}

export function fetchDeliveries(id: string) {
  return apiFetch<{ deliveries: WebhookDelivery[] }>(`${BASE}/webhooks/${encodeURIComponent(id)}/deliveries`);
}

export function redeliverDelivery(webhookId: string, deliveryId: string) {
  return apiJson<{ delivery: WebhookDelivery }>(
    `${BASE}/webhooks/${encodeURIComponent(webhookId)}/deliveries/${encodeURIComponent(deliveryId)}/redeliver`,
    { method: 'POST' },
  );
}

// ---- display ----------------------------------------------------------------------

export function publicApiBase(base: string = API_BASE || (typeof window === 'undefined' ? '' : window.location.origin)): string {
  return `${base.replace(/\/+$/, '')}/api/public/v1`;
}

export const ACTION_LABELS: Record<ScopeAction, string> = { read: 'Read', write: 'Write', delete: 'Delete' };

// "Institutes: read, write · Attendance records: read"
export function describeScopes(scopes: Scopes, options: { key: string; label: string }[]): string {
  const labels = new Map(options.map((option) => [option.key, option.label]));
  return Object.entries(scopes)
    .filter(([, actions]) => actions?.length)
    .map(([key, actions]) => `${labels.get(key) || key}: ${(actions || []).join(', ')}`)
    .join(' · ');
}

// Keeps only the actions that are offered, in read, write, delete order.
export function toggleScope(scopes: Scopes, resource: string, action: ScopeAction, on: boolean): Scopes {
  const current = new Set(scopes[resource] || []);
  if (on) {
    current.add(action);
    // Writing or deleting without reading is rarely what anyone wants.
    current.add('read');
  } else {
    current.delete(action);
    if (action === 'read') {
      current.delete('write');
      current.delete('delete');
    }
  }
  const next: Scopes = { ...scopes };
  const ordered = SCOPE_ACTIONS.filter((item) => current.has(item));
  if (ordered.length) next[resource] = ordered;
  else delete next[resource];
  return next;
}

export function scopeCount(scopes: Scopes): number {
  return Object.values(scopes).reduce((total, actions) => total + (actions?.length || 0), 0);
}

export function checkWebhookUrl(value: string, requireHttps: boolean): string | null {
  const text = value.trim();
  if (!text) return 'Enter the address that receives the events';
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return 'Enter the full address, starting with https://';
  }
  if (url.protocol !== 'https:' && (requireHttps || url.protocol !== 'http:')) return 'The address must start with https://';
  if (url.username || url.password) return 'The address must not contain a user name or password';
  return null;
}

export function formatWhen(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
}
