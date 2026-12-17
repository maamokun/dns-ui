-- Users table: random UUID primary keys per OWASP Authentication Cheat Sheet
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY NOT NULL,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'operator' CHECK (role IN ('admin', 'operator', 'viewer')),
    is_active BOOLEAN NOT NULL DEFAULT 1,
    mfa_enabled BOOLEAN NOT NULL DEFAULT 0,
    mfa_secret_enc TEXT,
    failed_login_attempts INTEGER NOT NULL DEFAULT 0,
    first_failed_at TEXT,
    locked_until TEXT,
    lockout_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Server-side opaque sessions table per OWASP Session Management Cheat Sheet
-- Only SHA-256 hash of the 256-bit CSPRNG session token is stored
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    csrf_token TEXT NOT NULL,
    ip_address TEXT NOT NULL,
    user_agent TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_activity_at TEXT NOT NULL,
    last_rotated_at TEXT NOT NULL,
    last_reauth_at TEXT NOT NULL,
    idle_expires_at TEXT NOT NULL,
    absolute_expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);

-- Pending MFA login challenges (short-lived, single-use after password step)
CREATE TABLE IF NOT EXISTS mfa_challenges (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    ip_address TEXT NOT NULL,
    user_agent TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- PowerDNS Authoritative Server connections
CREATE TABLE IF NOT EXISTS pdns_servers (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL UNIQUE,
    api_url TEXT NOT NULL,
    api_key_enc TEXT NOT NULL,
    server_id TEXT NOT NULL DEFAULT 'localhost',
    dns_host TEXT NOT NULL DEFAULT '127.0.0.1',
    dns_port INTEGER NOT NULL DEFAULT 53,
    is_default BOOLEAN NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- AXFR / IXFR transfer history and snapshots
CREATE TABLE IF NOT EXISTS zone_transfers (
    id TEXT PRIMARY KEY NOT NULL,
    pdns_server_id TEXT REFERENCES pdns_servers(id) ON DELETE SET NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    zone_name TEXT NOT NULL,
    transfer_type TEXT NOT NULL CHECK (transfer_type IN ('AXFR', 'IXFR')),
    target_host TEXT NOT NULL,
    target_port INTEGER NOT NULL,
    tsig_key_name TEXT,
    client_serial INTEGER,
    server_serial INTEGER,
    fallback_to_axfr BOOLEAN NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('success', 'up_to_date', 'error')),
    record_count INTEGER NOT NULL DEFAULT 0,
    added_count INTEGER NOT NULL DEFAULT 0,
    removed_count INTEGER NOT NULL DEFAULT 0,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    result_json TEXT NOT NULL,
    error_message TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_zone_transfers_zone ON zone_transfers(zone_name, created_at DESC);

-- Comprehensive authentication, session, DNS, and transfer audit logs
CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    username TEXT,
    event_type TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('success', 'failure', 'blocked')),
    ip_address TEXT NOT NULL,
    user_agent TEXT NOT NULL,
    resource TEXT,
    details_json TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_event_type ON audit_logs(event_type);
