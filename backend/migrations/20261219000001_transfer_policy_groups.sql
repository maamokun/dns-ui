-- Transfer policy groups for managing shared PowerDNS v5.1.x AXFR/IXFR/NOTIFY/TSIG policies across multiple zones
CREATE TABLE IF NOT EXISTS transfer_policy_groups (
    id TEXT PRIMARY KEY NOT NULL,
    server_id TEXT NOT NULL REFERENCES pdns_servers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    zone_role TEXT NOT NULL DEFAULT 'primary' CHECK (zone_role IN ('primary', 'secondary')),
    allow_axfr_from_json TEXT NOT NULL DEFAULT '[]',
    master_tsig_key_ids_json TEXT NOT NULL DEFAULT '[]',
    also_notify_json TEXT NOT NULL DEFAULT '[]',
    ixfr_enabled BOOLEAN NOT NULL DEFAULT 0,
    slave_tsig_key_id TEXT NOT NULL DEFAULT '',
    axfr_source TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(server_id, name)
);

CREATE INDEX IF NOT EXISTS idx_tpg_server_id ON transfer_policy_groups(server_id);

-- Mapping of PowerDNS zones belonging to each transfer policy group
CREATE TABLE IF NOT EXISTS transfer_policy_group_zones (
    group_id TEXT NOT NULL REFERENCES transfer_policy_groups(id) ON DELETE CASCADE,
    zone_id TEXT NOT NULL,
    added_at TEXT NOT NULL,
    PRIMARY KEY (group_id, zone_id)
);

CREATE INDEX IF NOT EXISTS idx_tpgz_zone_id ON transfer_policy_group_zones(zone_id);
