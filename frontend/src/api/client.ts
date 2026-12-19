export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let currentCsrfToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;
let onReauthRequiredHandler: (() => Promise<boolean>) | null = null;

export function setCsrfToken(token: string | null) {
  currentCsrfToken = token;
}

export function getCsrfToken(): string | null {
  return currentCsrfToken;
}

export function setAuthCallbacks(
  onUnauthorized: () => void,
  onReauthRequired: () => Promise<boolean>
) {
  onUnauthorizedHandler = onUnauthorized;
  onReauthRequiredHandler = onReauthRequired;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  retryAfterReauth = true
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});

  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && currentCsrfToken) {
    headers.set('X-CSRF-Token', currentCsrfToken);
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    method,
    headers,
    credentials: 'include',
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json()
    : await res.text();

  if (!res.ok) {
    const code = (typeof data === 'object' && data?.code) || 'ERROR';
    const message =
      (typeof data === 'object' && data?.error) ||
      (typeof data === 'string' && data) ||
      `Request failed (${res.status})`;

    if (res.status === 401 && code === 'UNAUTHORIZED' && !path.startsWith('/auth/')) {
      onUnauthorizedHandler?.();
    }

    if (
      res.status === 403 &&
      code === 'REAUTH_REQUIRED' &&
      retryAfterReauth &&
      onReauthRequiredHandler
    ) {
      const reauthed = await onReauthRequiredHandler();
      if (reauthed) {
        return apiFetch<T>(path, options, false);
      }
    }

    throw new ApiError(res.status, code, message);
  }

  // Update CSRF token whenever server rotates session token
  if (typeof data === 'object' && data && 'csrf_token' in data && typeof data.csrf_token === 'string') {
    currentCsrfToken = data.csrf_token;
  }

  return data as T;
}

// --- Shared TypeScript DTOs ---

export interface UserDto {
  id: string;
  username: string;
  email: string | null;
  role: 'admin' | 'operator' | 'viewer';
  mfa_enabled: boolean;
  is_active: boolean;
  created_at: string;
}

export interface MeResponse {
  user: UserDto;
  csrf_token: string;
  session_id: string;
  idle_expires_at: string;
  absolute_expires_at: string;
  reauth_valid: boolean;
  reauth_window_secs: number;
}

export interface AuthStatusResponse {
  needs_setup: boolean;
  min_password_length: number;
  max_password_length: number;
}

export type LoginResponse =
  | ({ status: 'authenticated' } & MeResponse)
  | { status: 'mfa_required'; challenge_token: string };

export interface SessionSummary {
  id: string;
  ip_address: string;
  user_agent: string;
  created_at: string;
  last_activity_at: string;
  idle_expires_at: string;
  absolute_expires_at: string;
  is_current: boolean;
}

export interface AuditLogEntry {
  id: string;
  user_id: string | null;
  username: string | null;
  event_type: string;
  outcome: 'success' | 'failure' | 'blocked';
  ip_address: string;
  user_agent: string;
  resource: string | null;
  details_json: string | null;
  created_at: string;
}

export interface PdnsServerDto {
  id: string;
  name: string;
  api_url: string;
  server_id: string;
  dns_host: string;
  dns_port: number;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface PdnsServerInfo {
  id: string;
  daemon_type?: string;
  version?: string;
}

export interface DnsRecord {
  content: string;
  disabled: boolean;
}

export interface DnsComment {
  content: string;
  account: string;
  modified_at?: number;
}

export interface RRSet {
  name: string;
  type: string;
  ttl?: number;
  changetype?: 'REPLACE' | 'DELETE';
  records: DnsRecord[];
  comments?: DnsComment[];
}

export interface Zone {
  id: string;
  name: string;
  kind: string;
  rrsets: RRSet[];
  serial: number;
  notified_serial: number;
  edited_serial: number;
  masters: string[];
  dnssec: boolean;
  soa_edit_api?: string;
  api_rectify: boolean;
  account?: string;
  master_tsig_key_ids?: string[];
  slave_tsig_key_ids?: string[];
}

export interface ZoneMetadata {
  kind: string;
  metadata: string[];
}

export interface TsigKey {
  id?: string;
  name: string;
  algorithm: string;
  key?: string;
}

export interface Cryptokey {
  id: number;
  keytype?: string;
  active: boolean;
  published: boolean;
  dnskey?: string;
  ds: string[];
  algorithm?: string;
  bits?: number;
}

export interface StatisticItem {
  name: string;
  type: string;
  value: unknown;
}

export interface SearchResult {
  content?: string;
  disabled?: boolean;
  name: string;
  object_type: string;
  zone_id?: string;
  zone?: string;
  type?: string;
  ttl?: number;
}

export interface TransferRecord {
  name: string;
  rtype: string;
  rtype_code: number;
  class: string;
  ttl: number;
  content: string;
}

export interface IxfrSequence {
  from_serial: number;
  to_serial: number;
  deleted: TransferRecord[];
  added: TransferRecord[];
}

export interface AxfrResult {
  zone: string;
  soa_serial: number | null;
  records: TransferRecord[];
  messages_received: number;
  tsig_verified: boolean;
  duration_ms: number;
}

export interface IxfrResult {
  zone: string;
  client_serial: number;
  server_serial: number | null;
  status: 'success' | 'up_to_date';
  fallback_to_axfr: boolean;
  sequences: IxfrSequence[];
  added: TransferRecord[];
  removed: TransferRecord[];
  full_records: TransferRecord[];
  messages_received: number;
  tsig_verified: boolean;
  duration_ms: number;
}

export interface TransferHistorySummary {
  id: string;
  pdns_server_id: string | null;
  zone_name: string;
  transfer_type: 'AXFR' | 'IXFR';
  target_host: string;
  target_port: number;
  tsig_key_name: string | null;
  client_serial: number | null;
  server_serial: number | null;
  fallback_to_axfr: boolean;
  status: 'success' | 'up_to_date' | 'error';
  record_count: number;
  added_count: number;
  removed_count: number;
  duration_ms: number;
  error_message: string | null;
  created_at: string;
}

export interface TransferDetailResponse {
  summary: TransferHistorySummary;
  result: AxfrResult | IxfrResult;
  bind_zone: string | null;
}

export interface ParsedZoneFile {
  origin: string;
  default_ttl: number;
  soa_serial: number | null;
  rrsets: RRSet[];
  record_count: number;
  warnings: string[];
}

export interface ZoneBindImportResponse {
  zone: Zone;
  imported_rrsets: number;
  imported_records: number;
  warnings: string[];
}

export interface TransferPolicyGroupDto {
  id: string;
  server_id: string;
  name: string;
  description: string;
  zone_role: 'primary' | 'secondary';
  allow_axfr_from: string[];
  master_tsig_key_ids: string[];
  also_notify: string[];
  ixfr_enabled: boolean;
  slave_tsig_key_id: string;
  axfr_source: string;
  zone_ids: string[];
  created_at: string;
  updated_at: string;
}

export interface ZoneApplyOutcome {
  zone_id: string;
  ok: boolean;
  error?: string;
}

export interface TransferPolicyApplyResult {
  group_id: string;
  group_name: string;
  total: number;
  succeeded: number;
  failed: number;
  results: ZoneApplyOutcome[];
}

export interface TransferPolicyGroupMutationResponse {
  group: TransferPolicyGroupDto;
  apply_result?: TransferPolicyApplyResult;
}
