/**
 * Structured DNS RDATA parsing, formatting, and validation helpers for PowerDNS v5.1.x.
 * Converts between PowerDNS canonical RDATA strings and per-record-type form fields.
 */

export const RECORD_TYPES = [
  'A',
  'AAAA',
  'CNAME',
  'MX',
  'TXT',
  'NS',
  'SRV',
  'CAA',
  'SOA',
  'PTR',
  'HTTPS',
  'SVCB',
  'DS',
  'TLSA',
  'SSHFP',
] as const;

export type RecordType = (typeof RECORD_TYPES)[number];

export interface RecordFieldState {
  disabled: boolean;
  /** Raw RDATA string (used in raw mode or as fallback) */
  raw: string;
  // Single-value types: A, AAAA, CNAME, NS, PTR, TXT
  value: string;
  // MX / SRV / HTTPS / SVCB
  priority: string;
  weight: string;
  port: string;
  target: string;
  svcParams: string;
  // CAA
  caaFlags: string;
  caaTag: string;
  caaValue: string;
  // SOA
  soaMname: string;
  soaRname: string;
  soaSerial: string;
  soaRefresh: string;
  soaRetry: string;
  soaExpire: string;
  soaMinimum: string;
  // TLSA
  tlsaUsage: string;
  tlsaSelector: string;
  tlsaMatching: string;
  tlsaCertData: string;
  // SSHFP
  sshfpAlg: string;
  sshfpFpType: string;
  sshfpFingerprint: string;
  // DS
  dsKeyTag: string;
  dsAlg: string;
  dsDigestType: string;
  dsDigest: string;
}

export const RECORD_TYPE_HELP: Record<string, string> = {
  A: 'ホスト名に IPv4 アドレスを割り当てます。',
  AAAA: 'ホスト名に IPv6 アドレスを割り当てます。',
  CNAME: '別名（エイリアス）を正規ホスト名 (FQDN) へ転送します。末尾のドットは自動補完されます。',
  MX: 'メール受信サーバの優先度（数値が小さいほど優先）とホスト名を指定します。',
  TXT: 'SPF / DKIM / DMARC / ドメイン所有権確認などのテキスト。引用符や 255 バイト分割は自動で整形されます。',
  NS: 'ゾーンまたはサブドメインの権威ネームサーバ (FQDN) を指定します。',
  SRV: 'サービスの優先度・重み・ポート・ターゲットホストを指定します（例: _sip._tcp）。',
  CAA: 'このドメインに対して証明書発行を許可する認証局 (CA) を指定します。',
  SOA: 'ゾーンの権威情報（プライマリ NS・管理者・シリアル・各種タイマー）を設定します。',
  PTR: '逆引きゾーンで IP アドレスに対応するホスト名 (FQDN) を指定します。',
  HTTPS: 'HTTPS 接続パラメータ (RFC 9460)。Priority=0 は AliasMode、1 以上は ServiceMode。',
  SVCB: '汎用サービスバインディング (RFC 9460)。Priority=0 は AliasMode、1 以上は ServiceMode。',
  DS: '子ゾーンの DNSSEC 署名鍵への委任署名者 (Delegation Signer) レコードです。',
  TLSA: 'DANE による TLS 証明書ピンニング情報を指定します。',
  SSHFP: 'SSH ホスト公開鍵のフィンガープリントを指定します。',
};

export const RAW_PLACEHOLDERS: Record<string, string> = {
  A: '192.0.2.10',
  AAAA: '2001:db8::10',
  CNAME: 'target.example.com.',
  MX: '10 mail.example.com.',
  TXT: '"v=spf1 -all"',
  NS: 'ns1.example.com.',
  SRV: '10 5 443 svc.example.com.',
  CAA: '0 issue "letsencrypt.org"',
  PTR: 'host.example.com.',
  SOA: 'ns1.example.com. hostmaster.example.com. 2026121801 10800 3600 604800 3600',
  HTTPS: '1 . alpn="h2,h3"',
  SVCB: '1 svc.example.com. alpn="h2"',
  DS: '12345 13 2 0123456789ABCDEF...',
  TLSA: '3 1 1 0123456789ABCDEF...',
  SSHFP: '4 2 0123456789ABCDEF...',
};

export function createEmptyFieldState(rtype: string, zoneName = ''): RecordFieldState {
  const todaySerial = (() => {
    const d = new Date();
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return `${yyyy}${mm}${dd}01`;
  })();
  const z = zoneName ? (zoneName.endsWith('.') ? zoneName : `${zoneName}.`) : 'example.com.';
  return {
    disabled: false,
    raw: '',
    value: '',
    priority: rtype === 'HTTPS' || rtype === 'SVCB' ? '1' : '10',
    weight: '5',
    port: '443',
    target: rtype === 'HTTPS' || rtype === 'SVCB' ? '.' : '',
    svcParams: '',
    caaFlags: '0',
    caaTag: 'issue',
    caaValue: '',
    soaMname: `ns1.${z}`,
    soaRname: `hostmaster.${z}`,
    soaSerial: todaySerial,
    soaRefresh: '10800',
    soaRetry: '3600',
    soaExpire: '604800',
    soaMinimum: '3600',
    tlsaUsage: '3',
    tlsaSelector: '1',
    tlsaMatching: '1',
    tlsaCertData: '',
    sshfpAlg: '4',
    sshfpFpType: '2',
    sshfpFingerprint: '',
    dsKeyTag: '',
    dsAlg: '13',
    dsDigestType: '2',
    dsDigest: '',
  };
}

/** Ensures a DNS hostname ends with a trailing dot (unless it is already "."). */
export function ensureFqdnDot(input: string): string {
  const trimmed = input.trim();
  if (!trimmed || trimmed === '.') return trimmed;
  return trimmed.endsWith('.') ? trimmed : `${trimmed}.`;
}

/**
 * Formats plain TXT text into PowerDNS-compatible quoted strings, splitting into <= 255-byte
 * chunks as required by RFC 1035 / PowerDNS Authoritative Server.
 */
export function formatTxtRdata(plainText: string): string {
  const raw = plainText;
  if (!raw) return '""';
  // Escape backslashes and double quotes
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;
  const encoder = new TextEncoder();

  for (const ch of raw) {
    const escaped = ch === '\\' || ch === '"' ? `\\${ch}` : ch;
    const charBytes = encoder.encode(ch).length;
    if (currentBytes + charBytes > 255) {
      chunks.push(`"${current}"`);
      current = escaped;
      currentBytes = charBytes;
    } else {
      current += escaped;
      currentBytes += charBytes;
    }
  }
  chunks.push(`"${current}"`);
  return chunks.join(' ');
}

/**
 * Unwraps PowerDNS TXT RDATA (`"chunk1" "chunk2"`) back into a plain editable string.
 */
export function parseTxtRdata(content: string): string {
  const trimmed = content.trim();
  if (!trimmed.startsWith('"')) return trimmed;

  const out: string[] = [];
  let i = 0;
  while (i < trimmed.length) {
    while (i < trimmed.length && /\s/.test(trimmed[i])) i++;
    if (i >= trimmed.length) break;
    if (trimmed[i] === '"') {
      i++;
      let chunk = '';
      while (i < trimmed.length && trimmed[i] !== '"') {
        if (trimmed[i] === '\\' && i + 1 < trimmed.length) {
          i++;
          chunk += trimmed[i];
        } else {
          chunk += trimmed[i];
        }
        i++;
      }
      if (i < trimmed.length && trimmed[i] === '"') i++;
      out.push(chunk);
    } else {
      let chunk = '';
      while (i < trimmed.length && !/\s/.test(trimmed[i])) {
        chunk += trimmed[i];
        i++;
      }
      out.push(chunk);
    }
  }
  return out.join('');
}

/**
 * Parses an existing RDATA string into structured form state for the specified record type.
 * Returns `{ state, parsedOk }` where `parsedOk` indicates whether structured fields matched cleanly.
 */
export function parseRdataToState(
  rtype: string,
  content: string,
  disabled: boolean,
  zoneName = ''
): { state: RecordFieldState; parsedOk: boolean } {
  const base = createEmptyFieldState(rtype, zoneName);
  base.disabled = disabled;
  base.raw = content;

  const trimmed = content.trim();
  if (!trimmed) {
    return { state: base, parsedOk: true };
  }

  switch (rtype.toUpperCase()) {
    case 'A':
    case 'AAAA':
    case 'CNAME':
    case 'NS':
    case 'PTR': {
      base.value = trimmed;
      return { state: base, parsedOk: true };
    }
    case 'TXT': {
      base.value = parseTxtRdata(trimmed);
      return { state: base, parsedOk: true };
    }
    case 'MX': {
      const m = trimmed.match(/^(\d+)\s+(\S+)$/);
      if (!m) return { state: base, parsedOk: false };
      base.priority = m[1];
      base.target = m[2];
      return { state: base, parsedOk: true };
    }
    case 'SRV': {
      const m = trimmed.match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)$/);
      if (!m) return { state: base, parsedOk: false };
      base.priority = m[1];
      base.weight = m[2];
      base.port = m[3];
      base.target = m[4];
      return { state: base, parsedOk: true };
    }
    case 'CAA': {
      const m = trimmed.match(/^(\d+)\s+([a-zA-Z0-9]+)\s+"([\s\S]*)"$/);
      if (!m) {
        const mUnquoted = trimmed.match(/^(\d+)\s+([a-zA-Z0-9]+)\s+(\S+)$/);
        if (!mUnquoted) return { state: base, parsedOk: false };
        base.caaFlags = mUnquoted[1];
        base.caaTag = mUnquoted[2];
        base.caaValue = mUnquoted[3];
        return { state: base, parsedOk: true };
      }
      base.caaFlags = m[1];
      base.caaTag = m[2];
      base.caaValue = m[3].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
      return { state: base, parsedOk: true };
    }
    case 'SOA': {
      const parts = trimmed.split(/\s+/);
      if (parts.length !== 7) return { state: base, parsedOk: false };
      [
        base.soaMname,
        base.soaRname,
        base.soaSerial,
        base.soaRefresh,
        base.soaRetry,
        base.soaExpire,
        base.soaMinimum,
      ] = parts;
      return { state: base, parsedOk: true };
    }
    case 'TLSA': {
      const m = trimmed.match(/^(\d+)\s+(\d+)\s+(\d+)\s+([0-9a-fA-F\s]+)$/);
      if (!m) return { state: base, parsedOk: false };
      base.tlsaUsage = m[1];
      base.tlsaSelector = m[2];
      base.tlsaMatching = m[3];
      base.tlsaCertData = m[4].replace(/\s+/g, '');
      return { state: base, parsedOk: true };
    }
    case 'SSHFP': {
      const m = trimmed.match(/^(\d+)\s+(\d+)\s+([0-9a-fA-F\s]+)$/);
      if (!m) return { state: base, parsedOk: false };
      base.sshfpAlg = m[1];
      base.sshfpFpType = m[2];
      base.sshfpFingerprint = m[3].replace(/\s+/g, '');
      return { state: base, parsedOk: true };
    }
    case 'DS': {
      const m = trimmed.match(/^(\d+)\s+(\d+)\s+(\d+)\s+([0-9a-fA-F\s]+)$/);
      if (!m) return { state: base, parsedOk: false };
      base.dsKeyTag = m[1];
      base.dsAlg = m[2];
      base.dsDigestType = m[3];
      base.dsDigest = m[4].replace(/\s+/g, '');
      return { state: base, parsedOk: true };
    }
    case 'HTTPS':
    case 'SVCB': {
      const m = trimmed.match(/^(\d+)\s+(\S+)(?:\s+([\s\S]+))?$/);
      if (!m) return { state: base, parsedOk: false };
      base.priority = m[1];
      base.target = m[2];
      base.svcParams = (m[3] || '').trim();
      return { state: base, parsedOk: true };
    }
    default: {
      base.value = trimmed;
      return { state: base, parsedOk: false };
    }
  }
}

/**
 * Builds canonical PowerDNS RDATA from structured fields.
 * Returns `{ rdata, error }` where `error` is set if required fields are missing or invalid.
 */
export function buildRdataFromState(
  rtype: string,
  state: RecordFieldState,
  rawMode: boolean
): { rdata: string; error?: string } {
  if (rawMode) {
    const trimmed = state.raw.trim();
    if (!trimmed) return { rdata: '', error: 'レコード値 (RDATA) を入力してください。' };
    return { rdata: trimmed };
  }

  switch (rtype.toUpperCase()) {
    case 'A': {
      const ip = state.value.trim();
      if (!ip) return { rdata: '', error: 'IPv4 アドレスを入力してください。' };
      const octets = ip.split('.');
      const valid =
        octets.length === 4 &&
        octets.every((o) => /^\d{1,3}$/.test(o) && Number(o) >= 0 && Number(o) <= 255);
      if (!valid) {
        return { rdata: ip, error: `無効な IPv4 アドレスです: ${ip}` };
      }
      return { rdata: ip };
    }
    case 'AAAA': {
      const ip = state.value.trim();
      if (!ip) return { rdata: '', error: 'IPv6 アドレスを入力してください。' };
      if (!ip.includes(':') || !/^[0-9a-fA-F:]+$/.test(ip)) {
        return { rdata: ip, error: `無効な IPv6 アドレスです: ${ip}` };
      }
      return { rdata: ip };
    }
    case 'CNAME':
    case 'NS':
    case 'PTR': {
      const fqdn = ensureFqdnDot(state.value);
      if (!fqdn) return { rdata: '', error: `${rtype} のターゲットホスト名 (FQDN) を入力してください。` };
      if (/\s/.test(fqdn)) {
        return { rdata: fqdn, error: `${rtype} のターゲットに空白は含められません。` };
      }
      return { rdata: fqdn };
    }
    case 'TXT': {
      if (!state.value.length) {
        return { rdata: '', error: 'TXT レコードのテキスト内容を入力してください。' };
      }
      return { rdata: formatTxtRdata(state.value) };
    }
    case 'MX': {
      const prio = Number(state.priority);
      if (!state.priority.trim() || !Number.isInteger(prio) || prio < 0 || prio > 65535) {
        return { rdata: '', error: 'MX の優先度は 0〜65535 の整数で指定してください。' };
      }
      const exchange = ensureFqdnDot(state.target);
      if (!exchange) return { rdata: '', error: 'MX のメールサーバ (FQDN) を入力してください。' };
      return { rdata: `${prio} ${exchange}` };
    }
    case 'SRV': {
      const prio = Number(state.priority);
      const weight = Number(state.weight);
      const port = Number(state.port);
      if (
        !Number.isInteger(prio) ||
        prio < 0 ||
        prio > 65535 ||
        !Number.isInteger(weight) ||
        weight < 0 ||
        weight > 65535 ||
        !Number.isInteger(port) ||
        port < 0 ||
        port > 65535
      ) {
        return { rdata: '', error: 'SRV の優先度・重み・ポートは 0〜65535 の整数で指定してください。' };
      }
      const target = ensureFqdnDot(state.target);
      if (!target) return { rdata: '', error: 'SRV のターゲットホスト名を入力してください。' };
      return { rdata: `${prio} ${weight} ${port} ${target}` };
    }
    case 'CAA': {
      const flags = Number(state.caaFlags);
      if (!Number.isInteger(flags) || flags < 0 || flags > 255) {
        return { rdata: '', error: 'CAA Flags は 0〜255 の整数で指定してください。' };
      }
      const tag = state.caaTag.trim();
      if (!tag) return { rdata: '', error: 'CAA Tag を選択してください。' };
      const val = state.caaValue.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      return { rdata: `${flags} ${tag} "${val}"` };
    }
    case 'SOA': {
      const mname = ensureFqdnDot(state.soaMname);
      const rname = ensureFqdnDot(state.soaRname);
      if (!mname || !rname) {
        return { rdata: '', error: 'SOA のプライマリ NS (MNAME) と管理者メール (RNAME) を入力してください。' };
      }
      const nums = [
        state.soaSerial,
        state.soaRefresh,
        state.soaRetry,
        state.soaExpire,
        state.soaMinimum,
      ];
      if (nums.some((n) => !/^\d+$/.test(n.trim()))) {
        return { rdata: '', error: 'SOA のシリアルおよび各タイマーは 0 以上の整数で指定してください。' };
      }
      return {
        rdata: `${mname} ${rname} ${nums.map((n) => n.trim()).join(' ')}`,
      };
    }
    case 'TLSA': {
      const hex = state.tlsaCertData.replace(/\s+/g, '');
      if (!hex || !/^[0-9a-fA-F]+$/.test(hex)) {
        return { rdata: '', error: 'TLSA の証明書データは 16 進文字列で入力してください。' };
      }
      return { rdata: `${state.tlsaUsage} ${state.tlsaSelector} ${state.tlsaMatching} ${hex}` };
    }
    case 'SSHFP': {
      const hex = state.sshfpFingerprint.replace(/\s+/g, '');
      if (!hex || !/^[0-9a-fA-F]+$/.test(hex)) {
        return { rdata: '', error: 'SSHFP のフィンガープリントは 16 進文字列で入力してください。' };
      }
      return { rdata: `${state.sshfpAlg} ${state.sshfpFpType} ${hex}` };
    }
    case 'DS': {
      const keyTag = Number(state.dsKeyTag);
      if (!state.dsKeyTag.trim() || !Number.isInteger(keyTag) || keyTag < 0 || keyTag > 65535) {
        return { rdata: '', error: 'DS の Key Tag は 0〜65535 の整数で指定してください。' };
      }
      const hex = state.dsDigest.replace(/\s+/g, '');
      if (!hex || !/^[0-9a-fA-F]+$/.test(hex)) {
        return { rdata: '', error: 'DS の Digest は 16 進文字列で入力してください。' };
      }
      return { rdata: `${keyTag} ${state.dsAlg} ${state.dsDigestType} ${hex}` };
    }
    case 'HTTPS':
    case 'SVCB': {
      const prio = Number(state.priority);
      if (!state.priority.trim() || !Number.isInteger(prio) || prio < 0 || prio > 65535) {
        return { rdata: '', error: `${rtype} の優先度は 0〜65535 の整数で指定してください。` };
      }
      const target = ensureFqdnDot(state.target || '.');
      const params = state.svcParams.trim();
      return { rdata: params ? `${prio} ${target} ${params}` : `${prio} ${target}` };
    }
    default: {
      const v = state.raw.trim() || state.value.trim();
      if (!v) return { rdata: '', error: 'レコード値を入力してください。' };
      return { rdata: v };
    }
  }
}

/**
 * Best-effort preview string (without failing on incomplete inputs) for live RDATA preview.
 */
export function previewRdata(rtype: string, state: RecordFieldState, rawMode: boolean): string {
  if (rawMode) return state.raw.trim();
  const { rdata } = buildRdataFromState(rtype, state, false);
  return rdata;
}
