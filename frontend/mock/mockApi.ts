/**
 * In-memory mock of the backend `/api`, served by the Vite dev server.
 * Enabled with `pnpm dev:mock` (vite --mode mock). State resets on restart.
 *
 * Login accepts any username/password. MFA codes, reauth and TOTP accept any value.
 */
import type { Plugin } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type {
  AuditLogEntry,
  Cryptokey,
  MeResponse,
  ParsedZoneFile,
  PdnsServerDto,
  RRSet,
  SessionSummary,
  TransferHistorySummary,
  TransferRecord,
  TsigKey,
  UserDto,
  Zone,
} from '../src/api/client';

// --- Seed data ---

const now = () => new Date().toISOString();
const later = (secs: number) => new Date(Date.now() + secs * 1000).toISOString();

function seedZone(name: string, kind: string, extra: RRSet[]): Zone {
  return {
    id: name,
    name,
    kind,
    serial: 2026121901,
    notified_serial: 2026121901,
    edited_serial: 2026121901,
    masters: kind === 'Slave' ? ['192.0.2.53'] : [],
    dnssec: false,
    soa_edit_api: 'DEFAULT',
    api_rectify: false,
    account: '',
    master_tsig_key_ids: [],
    slave_tsig_key_ids: [],
    rrsets: [
      {
        name,
        type: 'SOA',
        ttl: 3600,
        records: [
          { content: `ns1.example.net. hostmaster.${name} 2026121901 10800 3600 604800 3600`, disabled: false },
        ],
      },
      {
        name,
        type: 'NS',
        ttl: 3600,
        records: [
          { content: 'ns1.example.net.', disabled: false },
          { content: 'ns2.example.net.', disabled: false },
        ],
      },
      ...extra,
    ],
  };
}

const admin: UserDto = {
  id: randomUUID(),
  username: 'admin',
  email: 'admin@example.com',
  role: 'admin',
  mfa_enabled: false,
  is_active: true,
  created_at: now(),
};

const serverA: PdnsServerDto = {
  id: randomUUID(),
  name: 'pdns-primary',
  api_url: 'http://127.0.0.1:8081',
  server_id: 'localhost',
  dns_host: '127.0.0.1',
  dns_port: 53,
  is_default: true,
  created_at: now(),
  updated_at: now(),
};

const db = {
  loggedIn: true,
  sessionId: randomUUID(),
  csrf: randomUUID(),
  users: [admin, { ...admin, id: randomUUID(), username: 'viewer', email: null, role: 'viewer' as const }],
  servers: [serverA],
  zones: new Map<string, Zone[]>([
    [
      serverA.id,
      [
        seedZone('example.com.', 'Native', [
          { name: 'example.com.', type: 'A', ttl: 300, records: [{ content: '192.0.2.10', disabled: false }] },
          { name: 'www.example.com.', type: 'CNAME', ttl: 300, records: [{ content: 'example.com.', disabled: false }] },
          {
            name: 'example.com.',
            type: 'MX',
            ttl: 3600,
            records: [{ content: '10 mail.example.com.', disabled: false }],
          },
          {
            name: 'example.com.',
            type: 'TXT',
            ttl: 3600,
            records: [{ content: '"v=spf1 mx -all"', disabled: false }],
          },
          { name: 'mail.example.com.', type: 'A', ttl: 300, records: [{ content: '192.0.2.25', disabled: false }] },
        ]),
        seedZone('example.org.', 'Master', [
          { name: 'example.org.', type: 'AAAA', ttl: 300, records: [{ content: '2001:db8::1', disabled: false }] },
        ]),
        seedZone('secondary.test.', 'Slave', []),
      ],
    ],
  ]),
  metadata: new Map<string, Record<string, string[]>>(), // key: serverId|zoneId
  cryptokeys: new Map<string, Cryptokey[]>(), // key: serverId|zoneId
  tsig: new Map<string, TsigKey[]>([
    [serverA.id, [{ id: 'xfr-key.', name: 'xfr-key.', algorithm: 'hmac-sha256', key: 'c2VjcmV0c2VjcmV0c2VjcmV0c2VjcmV0' }]],
  ]),
  transfers: [] as { summary: TransferHistorySummary; result: unknown; bind_zone: string | null }[],
  audit: [] as AuditLogEntry[],
};

// --- Helpers ---

class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const notFound = (what: string) => new HttpError(404, 'NOT_FOUND', `${what} not found`);

function me(): MeResponse {
  return {
    user: admin,
    csrf_token: db.csrf,
    session_id: db.sessionId,
    idle_expires_at: later(1800),
    absolute_expires_at: later(43200),
    reauth_valid: true,
    reauth_window_secs: 300,
  };
}

function audit(event_type: string, resource: string | null = null) {
  db.audit.unshift({
    id: randomUUID(),
    user_id: admin.id,
    username: admin.username,
    event_type,
    outcome: 'success',
    ip_address: '127.0.0.1',
    user_agent: 'mock',
    resource,
    details_json: null,
    created_at: now(),
  });
}

function server(id: string) {
  const s = db.servers.find((x) => x.id === id);
  if (!s) throw notFound('server');
  return s;
}

function zonesOf(serverId: string) {
  server(serverId);
  if (!db.zones.has(serverId)) db.zones.set(serverId, []);
  return db.zones.get(serverId)!;
}

function zone(serverId: string, zoneId: string) {
  const z = zonesOf(serverId).find((x) => x.id === zoneId);
  if (!z) throw notFound('zone');
  return z;
}

function bumpSerial(z: Zone) {
  z.serial += 1;
  z.edited_serial = z.serial;
  const soa = z.rrsets.find((r) => r.type === 'SOA');
  if (soa?.records[0]) {
    const parts = soa.records[0].content.split(/\s+/);
    parts[2] = String(z.serial);
    soa.records[0].content = parts.join(' ');
  }
}

function applyRRSets(z: Zone, changes: RRSet[]) {
  for (const c of changes) {
    z.rrsets = z.rrsets.filter((r) => !(r.name === c.name && r.type === c.type));
    if (c.changetype !== 'DELETE') {
      const { changetype: _, ...rest } = c;
      z.rrsets.push(rest);
    }
  }
}

function zoneRecords(z: Zone): TransferRecord[] {
  return z.rrsets.flatMap((r) =>
    r.records
      .filter((rec) => !rec.disabled)
      .map((rec) => ({ name: r.name, rtype: r.type, rtype_code: 0, class: 'IN', ttl: r.ttl ?? 3600, content: rec.content }))
  );
}

function toBind(z: Zone) {
  return zoneRecords(z)
    .map((r) => `${r.name}\t${r.ttl}\tIN\t${r.rtype}\t${r.content}`)
    .join('\n');
}

/** Minimal BIND parser: $ORIGIN, $TTL, comments, parenthesised multi-line records. */
function parseBind(content: string, zoneName?: string): ParsedZoneFile {
  let origin = zoneName ? (zoneName.endsWith('.') ? zoneName : `${zoneName}.`) : '';
  let ttl = 3600;
  let last = origin;
  const warnings: string[] = [];
  const map = new Map<string, RRSet>();
  const joined = content.replace(/;[^\n]*/g, '').replace(/\(([^)]*)\)/g, (_, inner: string) => inner.replace(/\s+/g, ' '));
  for (const raw of joined.split('\n')) {
    if (!raw.trim()) continue;
    const toks = raw.trim().split(/\s+/);
    if (toks[0] === '$ORIGIN') { origin = toks[1]; last = origin; continue; }
    if (toks[0] === '$TTL') { ttl = parseInt(toks[1], 10) || ttl; continue; }
    let name = /^\s/.test(raw) ? last : toks.shift()!;
    if (name === '@') name = origin;
    else if (!name.endsWith('.')) name = `${name}.${origin}`;
    last = name;
    let recTtl = ttl;
    if (/^\d+$/.test(toks[0])) recTtl = parseInt(toks.shift()!, 10);
    if (toks[0]?.toUpperCase() === 'IN') toks.shift();
    const type = toks.shift()?.toUpperCase();
    if (!type || toks.length === 0) { warnings.push(`Skipped line: ${raw.trim()}`); continue; }
    const key = `${name}|${type}`;
    if (!map.has(key)) map.set(key, { name, type, ttl: recTtl, records: [] });
    map.get(key)!.records.push({ content: toks.join(' '), disabled: false });
  }
  const rrsets = [...map.values()];
  const soa = rrsets.find((r) => r.type === 'SOA');
  return {
    origin,
    default_ttl: ttl,
    soa_serial: soa ? Number(soa.records[0].content.split(/\s+/)[2]) || null : null,
    rrsets,
    record_count: rrsets.reduce((n, r) => n + r.records.length, 0),
    warnings,
  };
}

function importResult(z: Zone, parsed: ParsedZoneFile) {
  return {
    zone: z,
    imported_rrsets: parsed.rrsets.length,
    imported_records: parsed.record_count,
    warnings: parsed.warnings,
  };
}

function newZone(serverId: string, body: any): Zone {
  const name: string = body.name.endsWith('.') ? body.name : `${body.name}.`;
  if (zonesOf(serverId).some((z) => z.id === name)) throw new HttpError(409, 'CONFLICT', 'Zone already exists');
  const z = seedZone(name, body.kind || 'Native', []);
  z.masters = body.masters ?? [];
  z.soa_edit_api = body.soa_edit_api ?? 'DEFAULT';
  z.account = body.account ?? '';
  const ns = z.rrsets.find((r) => r.type === 'NS')!;
  ns.records = (body.nameservers ?? []).map((n: string) => ({ content: n, disabled: false }));
  if (ns.records.length === 0) z.rrsets = z.rrsets.filter((r) => r !== ns);
  zonesOf(serverId).push(z);
  return z;
}

function recordTransfer(type: 'AXFR' | 'IXFR', body: any, z: Zone | undefined, result: any, bind: string | null) {
  const s = db.servers.find((x) => x.id === body.server_id) ?? db.servers[0];
  const summary: TransferHistorySummary = {
    id: randomUUID(),
    pdns_server_id: s?.id ?? null,
    zone_name: body.zone,
    transfer_type: type,
    target_host: body.host ?? s?.dns_host ?? '127.0.0.1',
    target_port: body.port ?? s?.dns_port ?? 53,
    tsig_key_name: body.tsig?.pdns_key_id ?? body.tsig?.name ?? null,
    client_serial: body.client_serial ?? null,
    server_serial: z?.serial ?? null,
    fallback_to_axfr: result?.fallback_to_axfr ?? false,
    status: z ? (result?.status ?? 'success') : 'error',
    record_count: z ? zoneRecords(z).length : 0,
    added_count: result?.added?.length ?? 0,
    removed_count: result?.removed?.length ?? 0,
    duration_ms: 12,
    error_message: z ? null : `Zone ${body.zone} not served by target (REFUSED)`,
    created_at: now(),
  };
  db.transfers.unshift({ summary, result, bind_zone: bind });
  return summary;
}

function findZoneByName(name: string, serverId?: string) {
  const fqdn = name.endsWith('.') ? name : `${name}.`;
  const sid = serverId ?? db.servers[0]?.id;
  return sid ? db.zones.get(sid)?.find((z) => z.id === fqdn) : undefined;
}

// --- Routes ---

type Ctx = { body: any; query: URLSearchParams; params: string[] };
type Handler = (ctx: Ctx) => unknown;
const routes: [string, RegExp, Handler][] = [];
const route = (method: string, pattern: string, handler: Handler) =>
  routes.push([method, new RegExp(`^${pattern.replace(/:\w+/g, '([^/]+)')}$`), handler]);

// Auth
route('GET', '/auth/status', () => ({ needs_setup: false, min_password_length: 12, max_password_length: 128 }));
route('GET', '/auth/me', () => {
  if (!db.loggedIn) throw new HttpError(401, 'UNAUTHORIZED', 'Not authenticated');
  return me();
});
const login = () => {
  db.loggedIn = true;
  db.csrf = randomUUID();
  audit('auth.login');
  return { status: 'authenticated', ...me() };
};
route('POST', '/auth/login', ({ body }) => {
  admin.username = body.username || admin.username;
  if (admin.mfa_enabled) return { status: 'mfa_required', challenge_token: randomUUID() };
  return login();
});
route('POST', '/auth/mfa/verify', login);
route('POST', '/auth/setup', () => login());
route('POST', '/auth/logout', () => { db.loggedIn = false; });
route('POST', '/auth/reauth', () => ({ ok: true }));
route('POST', '/auth/change-password', () => ({ revoked_other_sessions: 1, ...me() }));
route('POST', '/auth/mfa/enroll', () => ({
  secret: 'JBSWY3DPEHPK3PXP',
  otpauth_uri: `otpauth://totp/pdns-web:${admin.username}?secret=JBSWY3DPEHPK3PXP&issuer=pdns-web`,
}));
route('POST', '/auth/mfa/confirm', () => { admin.mfa_enabled = true; });
route('POST', '/auth/mfa/disable', () => { admin.mfa_enabled = false; });
route('GET', '/auth/sessions', (): SessionSummary[] => [
  {
    id: db.sessionId, ip_address: '127.0.0.1', user_agent: 'This browser',
    created_at: now(), last_activity_at: now(), idle_expires_at: later(1800), absolute_expires_at: later(43200), is_current: true,
  },
  {
    id: 'other-session', ip_address: '198.51.100.7', user_agent: 'Mozilla/5.0 (iPhone)',
    created_at: now(), last_activity_at: now(), idle_expires_at: later(900), absolute_expires_at: later(40000), is_current: false,
  },
]);
route('DELETE', '/auth/sessions/:id', () => undefined);
route('POST', '/auth/sessions/revoke-others', () => ({ revoked: 1 }));

// Users & audit
route('GET', '/users', () => db.users);
route('POST', '/users', ({ body }) => {
  const u: UserDto = {
    id: randomUUID(), username: body.username, email: body.email ?? null, role: body.role,
    mfa_enabled: false, is_active: true, created_at: now(),
  };
  db.users.push(u);
  return u;
});
route('DELETE', '/users/:id', ({ params: [id] }) => { db.users = db.users.filter((u) => u.id !== id); });
route('GET', '/audit-logs', ({ query }) => db.audit.slice(0, Number(query.get('limit') ?? 100)));

// PowerDNS servers
route('GET', '/servers', () => db.servers);
route('POST', '/servers', ({ body }) => {
  const { api_key: _, ...rest } = body;
  const s: PdnsServerDto = { id: randomUUID(), ...rest, created_at: now(), updated_at: now() };
  if (s.is_default) db.servers.forEach((x) => (x.is_default = false));
  db.servers.push(s);
  return { id: s.id, name: s.name };
});
route('DELETE', '/servers/:id', ({ params: [id] }) => { db.servers = db.servers.filter((s) => s.id !== id); });
route('GET', '/servers/:id/info', ({ params: [id] }) => ({ id: server(id).server_id, daemon_type: 'authoritative', version: '5.1.0-mock' }));
route('GET', '/servers/:id/stats', () => [
  { name: 'udp-queries', type: 'StatisticItem', value: '184223' },
  { name: 'tcp-queries', type: 'StatisticItem', value: '2311' },
  { name: 'packetcache-hit', type: 'StatisticItem', value: '150112' },
  { name: 'packetcache-miss', type: 'StatisticItem', value: '34111' },
  { name: 'uptime', type: 'StatisticItem', value: '86400' },
]);
route('GET', '/servers/:id/search', ({ params: [id], query }) => {
  const q = (query.get('q') ?? '').replace(/\*/g, '').toLowerCase();
  return zonesOf(id).flatMap((z) => [
    ...(z.name.includes(q) ? [{ name: z.name, object_type: 'zone', zone_id: z.id }] : []),
    ...z.rrsets.flatMap((r) =>
      r.records
        .filter((rec) => r.name.includes(q) || rec.content.toLowerCase().includes(q))
        .map((rec) => ({ ...rec, name: r.name, object_type: 'record', zone_id: z.id, zone: z.name, type: r.type, ttl: r.ttl }))
    ),
  ]).slice(0, Number(query.get('max') ?? 50));
});
route('PUT', '/servers/:id/cache/flush', () => ({ count: 3, result: 'Flushed cache.' }));

// Zones
route('GET', '/servers/:id/zones', ({ params: [id] }) => zonesOf(id).map(({ rrsets: _, ...z }) => ({ ...z, rrsets: [] })));
route('POST', '/servers/:id/zones', ({ params: [id], body }) => newZone(id, body));
route('POST', '/servers/:id/zones/import-bind', ({ params: [id], body }) => {
  const parsed = parseBind(body.content, body.zone_name);
  if (!parsed.origin) throw new HttpError(400, 'BAD_REQUEST', 'Could not determine zone origin');
  const z = newZone(id, { ...body, name: parsed.origin, nameservers: [] });
  applyRRSets(z, parsed.rrsets);
  return importResult(z, parsed);
});
route('GET', '/servers/:id/zones/:zone', ({ params: [id, zid] }) => zone(id, zid));
route('PUT', '/servers/:id/zones/:zone', ({ params: [id, zid], body }) => { Object.assign(zone(id, zid), body); });
route('DELETE', '/servers/:id/zones/:zone', ({ params: [id, zid] }) => {
  zone(id, zid);
  db.zones.set(id, zonesOf(id).filter((z) => z.id !== zid));
});
route('PATCH', '/servers/:id/zones/:zone/rrsets', ({ params: [id, zid], body }) => {
  const z = zone(id, zid);
  applyRRSets(z, body.rrsets);
  bumpSerial(z);
  audit('zone.rrsets.patch', zid);
});
route('PUT', '/servers/:id/zones/:zone/notify', ({ params: [id, zid] }) => {
  const z = zone(id, zid);
  z.notified_serial = z.serial;
  return { result: 'Notification queued' };
});
route('PUT', '/servers/:id/zones/:zone/rectify', () => ({ result: 'Rectified' }));
route('PUT', '/servers/:id/zones/:zone/axfr-retrieve', () => ({ result: 'Added retrieval request to the queue' }));
route('GET', '/servers/:id/zones/:zone/export', ({ params: [id, zid] }) => ({ zone: toBind(zone(id, zid)) }));
route('POST', '/servers/:id/zones/:zone/import-bind', ({ params: [id, zid], body }) => {
  const z = zone(id, zid);
  const parsed = parseBind(body.content, z.name);
  const incoming = parsed.rrsets.filter((r) => body.include_soa || r.type !== 'SOA');
  if (body.mode === 'replace') z.rrsets = z.rrsets.filter((r) => r.type === 'SOA' && !body.include_soa);
  applyRRSets(z, incoming);
  bumpSerial(z);
  return importResult(z, parsed);
});
route('GET', '/servers/:id/zones/:zone/metadata', ({ params: [id, zid] }) =>
  Object.entries(db.metadata.get(`${id}|${zid}`) ?? {}).map(([kind, metadata]) => ({ kind, metadata }))
);
route('PUT', '/servers/:id/zones/:zone/metadata/:kind', ({ params: [id, zid, kind], body }) => {
  zone(id, zid);
  const key = `${id}|${zid}`;
  db.metadata.set(key, { ...db.metadata.get(key), [kind]: body.metadata });
  return { kind, metadata: body.metadata };
});
route('GET', '/servers/:id/zones/:zone/cryptokeys', ({ params: [id, zid] }) => db.cryptokeys.get(`${id}|${zid}`) ?? []);
route('POST', '/servers/:id/zones/:zone/cryptokeys', ({ params: [id, zid], body }) => {
  const z = zone(id, zid);
  const key = `${id}|${zid}`;
  const list = db.cryptokeys.get(key) ?? [];
  const k: Cryptokey = {
    id: list.length + 1, keytype: body.keytype, active: body.active, published: true,
    algorithm: body.algorithm, bits: 256,
    dnskey: '257 3 13 mdsswUyr3DPW132mOi8V9xESWE8jTo0dxCjjnopKl+GqJxpVXckHAeF+KkxLbxILfDLUT0rAK9iUzy1L53eKGQ==',
    ds: [`${list.length + 1} 13 2 ${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '')}`],
  };
  db.cryptokeys.set(key, [...list, k]);
  z.dnssec = true;
  return k;
});
route('DELETE', '/servers/:id/zones/:zone/cryptokeys/:key', ({ params: [id, zid, kid] }) => {
  const key = `${id}|${zid}`;
  const rest = (db.cryptokeys.get(key) ?? []).filter((k) => String(k.id) !== kid);
  db.cryptokeys.set(key, rest);
  zone(id, zid).dnssec = rest.length > 0;
});
route('POST', '/zones/parse-bind', ({ body }) => parseBind(body.content, body.zone_name));

// TSIG
const tsigOf = (id: string) => {
  server(id);
  if (!db.tsig.has(id)) db.tsig.set(id, []);
  return db.tsig.get(id)!;
};
route('GET', '/servers/:id/tsigkeys', ({ params: [id] }) => tsigOf(id).map(({ key: _, ...k }) => k));
route('GET', '/servers/:id/tsigkeys/:key', ({ params: [id, kid] }) => {
  const k = tsigOf(id).find((x) => x.id === kid);
  if (!k) throw notFound('TSIG key');
  return k;
});
route('POST', '/servers/:id/tsigkeys', ({ params: [id], body }) => {
  const name = body.name.endsWith('.') ? body.name : `${body.name}.`;
  const k: TsigKey = { id: name, name, algorithm: body.algorithm, key: body.key ?? Buffer.from(randomUUID()).toString('base64') };
  tsigOf(id).push(k);
  return k;
});
route('DELETE', '/servers/:id/tsigkeys/:key', ({ params: [id, kid] }) => {
  db.tsig.set(id, tsigOf(id).filter((k) => k.id !== kid));
});

// Transfers
route('POST', '/transfers/axfr', ({ body }) => {
  const z = findZoneByName(body.zone, body.server_id);
  const result = z && {
    zone: z.name, soa_serial: z.serial, records: zoneRecords(z),
    messages_received: 1, tsig_verified: !!body.tsig, duration_ms: 12,
  };
  const summary = recordTransfer('AXFR', body, z, result, z ? toBind(z) : null);
  if (!z) throw new HttpError(502, 'TRANSFER_FAILED', summary.error_message!);
  return { transfer_id: summary.id, result, bind_zone: toBind(z) };
});
route('POST', '/transfers/ixfr', ({ body }) => {
  const z = findZoneByName(body.zone, body.server_id);
  const upToDate = z && body.client_serial != null && body.client_serial >= z.serial;
  const result = z && {
    zone: z.name, client_serial: body.client_serial ?? 0, server_serial: z.serial,
    status: upToDate ? 'up_to_date' : 'success', fallback_to_axfr: !upToDate,
    sequences: [], added: [], removed: [], full_records: upToDate ? [] : zoneRecords(z),
    messages_received: 1, tsig_verified: !!body.tsig, duration_ms: 9,
  };
  const bind = z && !upToDate ? toBind(z) : null;
  const summary = recordTransfer('IXFR', body, z, result, bind);
  if (!z) throw new HttpError(502, 'TRANSFER_FAILED', summary.error_message!);
  return { transfer_id: summary.id, result, bind_zone: bind };
});
route('GET', '/transfers', ({ query }) => db.transfers.slice(0, Number(query.get('limit') ?? 40)).map((t) => t.summary));
route('GET', '/transfers/:id', ({ params: [id] }) => {
  const t = db.transfers.find((x) => x.summary.id === id);
  if (!t) throw notFound('transfer');
  return t;
});
route('DELETE', '/transfers/:id', ({ params: [id] }) => {
  db.transfers = db.transfers.filter((t) => t.summary.id !== id);
});

// --- Plugin ---

async function readBody(req: IncomingMessage) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

function send(res: ServerResponse, status: number, data?: unknown) {
  res.statusCode = status;
  if (data === undefined) return res.end();
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

export function mockApi(): Plugin {
  return {
    name: 'mock-api',
    configureServer(server) {
      server.middlewares.use('/api', async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://mock');
        const method = req.method ?? 'GET';
        const match = routes
          .map(([m, re, h]) => [m, url.pathname.match(re), h] as const)
          .find(([m, found]) => m === method && found);
        if (!match) return send(res, 404, { error: `No mock for ${method} ${url.pathname}`, code: 'NOT_FOUND' });
        try {
          const params = match[1]!.slice(1).map(decodeURIComponent);
          const data = await match[2]({ body: await readBody(req), query: url.searchParams, params });
          send(res, data === undefined ? 204 : 200, data);
        } catch (err) {
          if (err instanceof HttpError) return send(res, err.status, { error: err.message, code: err.code });
          send(res, 500, { error: String(err), code: 'INTERNAL' });
        }
      });
    },
  };
}
