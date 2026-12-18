use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{delete, get, put},
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::Utc;
use hmac::{Hmac, KeyInit, Mac};
use pdns_web_backend::{
    dns_transfer::wire::{
        decode_dns_name, encode_canonical_name, encode_dns_name, CLASS_ANY, CLASS_IN, QTYPE_A,
        QTYPE_AAAA, QTYPE_AXFR, QTYPE_CAA, QTYPE_CNAME, QTYPE_IXFR, QTYPE_MX, QTYPE_NS, QTYPE_PTR,
        QTYPE_SOA, QTYPE_SRV, QTYPE_TSIG, QTYPE_TXT,
    },
    pdns::models::*,
};
use rand::{rngs::SysRng, TryRng};
use serde::Deserialize;
use sha1::Sha1;
use sha2::{Sha256, Sha384, Sha512};
use std::{
    collections::HashMap,
    net::{Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::Arc,
};
use subtle::ConstantTimeEq;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::RwLock,
};

#[derive(Clone)]
struct IxfrHistoryEntry {
    from_serial: u32,
    to_serial: u32,
    deleted: Vec<FlatRecord>,
    added: Vec<FlatRecord>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct FlatRecord {
    name: String,
    rtype: String,
    ttl: u32,
    content: String,
}

#[derive(Clone)]
struct ZoneEntry {
    zone: Zone,
    metadata: HashMap<String, Vec<String>>,
    cryptokeys: Vec<Cryptokey>,
    ixfr_history: Vec<IxfrHistoryEntry>,
}

#[derive(Default)]
struct MockStore {
    zones: HashMap<String, ZoneEntry>,
    tsigkeys: HashMap<String, TsigKey>,
    next_cryptokey_id: i64,
    query_count: i64,
}

#[derive(Clone)]
struct MockState {
    api_key: String,
    store: Arc<RwLock<MockStore>>,
}

fn seed_store() -> MockStore {
    let mut store = MockStore {
        next_cryptokey_id: 2,
        query_count: 1482,
        ..Default::default()
    };

    // Default TSIG key for AXFR/IXFR testing
    let tsig_secret = STANDARD.encode(b"powerdns-demo-tsig-hmac-sha256!!");
    store.tsigkeys.insert(
        "transfer-key.".to_string(),
        TsigKey {
            object_type: Some("TSIGKey".to_string()),
            id: Some("transfer-key.".to_string()),
            name: "transfer-key.".to_string(),
            algorithm: "hmac-sha256".to_string(),
            key: Some(tsig_secret),
        },
    );

    // Seed zone 1: example.com. (with an existing IXFR diff history 2026121701 -> 2026121702)
    let example_zone = Zone {
        id: "example.com.".to_string(),
        name: "example.com.".to_string(),
        object_type: Some("Zone".to_string()),
        url: Some("/api/v1/servers/localhost/zones/example.com.".to_string()),
        kind: "Master".to_string(),
        serial: 2026121702,
        notified_serial: 2026121702,
        edited_serial: 2026121702,
        masters: vec![],
        dnssec: true,
        nsec3param: Some("1 0 1 ab".to_string()),
        nsec3narrow: false,
        presigned: false,
        soa_edit: Some("INCEPTION-INCREMENT".to_string()),
        soa_edit_api: Some("DEFAULT".to_string()),
        api_rectify: true,
        account: Some("infra-team".to_string()),
        master_tsig_key_ids: vec![],
        slave_tsig_key_ids: vec![],
        rrsets: vec![
            RRSet {
                name: "example.com.".to_string(),
                rtype: "SOA".to_string(),
                ttl: Some(3600),
                changetype: None,
                records: vec![DnsRecord {
                    content: "ns1.example.com. hostmaster.example.com. 2026121702 10800 3600 604800 3600".to_string(),
                    disabled: false,
                }],
                comments: vec![],
            },
            RRSet {
                name: "example.com.".to_string(),
                rtype: "NS".to_string(),
                ttl: Some(3600),
                changetype: None,
                records: vec![
                    DnsRecord { content: "ns1.example.com.".to_string(), disabled: false },
                    DnsRecord { content: "ns2.example.com.".to_string(), disabled: false },
                ],
                comments: vec![],
            },
            RRSet {
                name: "ns1.example.com.".to_string(),
                rtype: "A".to_string(),
                ttl: Some(3600),
                changetype: None,
                records: vec![DnsRecord { content: "192.0.2.10".to_string(), disabled: false }],
                comments: vec![],
            },
            RRSet {
                name: "ns2.example.com.".to_string(),
                rtype: "A".to_string(),
                ttl: Some(3600),
                changetype: None,
                records: vec![DnsRecord { content: "192.0.2.11".to_string(), disabled: false }],
                comments: vec![],
            },
            RRSet {
                name: "example.com.".to_string(),
                rtype: "A".to_string(),
                ttl: Some(300),
                changetype: None,
                records: vec![DnsRecord { content: "192.0.2.80".to_string(), disabled: false }],
                comments: vec![],
            },
            RRSet {
                name: "example.com.".to_string(),
                rtype: "AAAA".to_string(),
                ttl: Some(300),
                changetype: None,
                records: vec![DnsRecord { content: "2001:db8::80".to_string(), disabled: false }],
                comments: vec![],
            },
            RRSet {
                name: "www.example.com.".to_string(),
                rtype: "CNAME".to_string(),
                ttl: Some(300),
                changetype: None,
                records: vec![DnsRecord { content: "example.com.".to_string(), disabled: false }],
                comments: vec![],
            },
            RRSet {
                name: "api.example.com.".to_string(),
                rtype: "A".to_string(),
                ttl: Some(120),
                changetype: None,
                records: vec![
                    DnsRecord { content: "192.0.2.101".to_string(), disabled: false },
                    DnsRecord { content: "192.0.2.102".to_string(), disabled: false },
                ],
                comments: vec![Comment {
                    content: "Production API edge VIPs".to_string(),
                    account: "infra".to_string(),
                    modified_at: Some(Utc::now().timestamp()),
                }],
            },
            RRSet {
                name: "example.com.".to_string(),
                rtype: "MX".to_string(),
                ttl: Some(3600),
                changetype: None,
                records: vec![DnsRecord { content: "10 mail.example.com.".to_string(), disabled: false }],
                comments: vec![],
            },
            RRSet {
                name: "example.com.".to_string(),
                rtype: "TXT".to_string(),
                ttl: Some(300),
                changetype: None,
                records: vec![DnsRecord {
                    content: "\"v=spf1 ip4:192.0.2.0/24 -all\"".to_string(),
                    disabled: false,
                }],
                comments: vec![],
            },
            RRSet {
                name: "example.com.".to_string(),
                rtype: "CAA".to_string(),
                ttl: Some(3600),
                changetype: None,
                records: vec![DnsRecord {
                    content: "0 issue \"letsencrypt.org\"".to_string(),
                    disabled: false,
                }],
                comments: vec![],
            },
        ],
    };

    let mut ex_meta = HashMap::new();
    ex_meta.insert("ALLOW-AXFR-FROM".to_string(), vec!["127.0.0.1/32".to_string(), "10.0.0.0/8".to_string()]);
    ex_meta.insert("IXFR".to_string(), vec!["1".to_string()]);
    ex_meta.insert("TSIG-ALLOW-AXFR".to_string(), vec!["transfer-key.".to_string()]);
    ex_meta.insert("ALSO-NOTIFY".to_string(), vec!["192.0.2.11:53".to_string()]);

    let ex_history = vec![IxfrHistoryEntry {
        from_serial: 2026121701,
        to_serial: 2026121702,
        deleted: vec![FlatRecord {
            name: "api.example.com.".to_string(),
            rtype: "A".to_string(),
            ttl: 120,
            content: "192.0.2.99".to_string(),
        }],
        added: vec![
            FlatRecord {
                name: "api.example.com.".to_string(),
                rtype: "A".to_string(),
                ttl: 120,
                content: "192.0.2.101".to_string(),
            },
            FlatRecord {
                name: "api.example.com.".to_string(),
                rtype: "A".to_string(),
                ttl: 120,
                content: "192.0.2.102".to_string(),
            },
        ],
    }];

    store.zones.insert(
        "example.com.".to_string(),
        ZoneEntry {
            zone: example_zone,
            metadata: ex_meta,
            cryptokeys: vec![Cryptokey {
                object_type: Some("Cryptokey".to_string()),
                id: 1,
                keytype: Some("csk".to_string()),
                active: true,
                published: true,
                dnskey: Some("257 3 13 mdsswUyr3DPW132mOi8V9xESWE8jTo0dxCjjnopKl+GqJxpVXckHAeF+KkxLbxILfDLUT0rAK9iUzy1L53eKGQ==".to_string()),
                ds: vec!["12345 13 2 0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF".to_string()],
                algorithm: Some("ECDSAP256SHA256".to_string()),
                bits: Some(256),
            }],
            ixfr_history: ex_history,
        },
    );

    // Seed zone 2: internal.corp.
    let corp_zone = Zone {
        id: "internal.corp.".to_string(),
        name: "internal.corp.".to_string(),
        object_type: Some("Zone".to_string()),
        url: Some("/api/v1/servers/localhost/zones/internal.corp.".to_string()),
        kind: "Native".to_string(),
        serial: 2026121701,
        notified_serial: 0,
        edited_serial: 2026121701,
        masters: vec![],
        dnssec: false,
        nsec3param: None,
        nsec3narrow: false,
        presigned: false,
        soa_edit: None,
        soa_edit_api: Some("DEFAULT".to_string()),
        api_rectify: false,
        account: Some("core-net".to_string()),
        master_tsig_key_ids: vec![],
        slave_tsig_key_ids: vec![],
        rrsets: vec![
            RRSet {
                name: "internal.corp.".to_string(),
                rtype: "SOA".to_string(),
                ttl: Some(3600),
                changetype: None,
                records: vec![DnsRecord {
                    content: "ns1.internal.corp. dnsadmin.internal.corp. 2026121701 7200 1800 604800 300".to_string(),
                    disabled: false,
                }],
                comments: vec![],
            },
            RRSet {
                name: "internal.corp.".to_string(),
                rtype: "NS".to_string(),
                ttl: Some(3600),
                changetype: None,
                records: vec![DnsRecord { content: "ns1.internal.corp.".to_string(), disabled: false }],
                comments: vec![],
            },
            RRSet {
                name: "db.internal.corp.".to_string(),
                rtype: "A".to_string(),
                ttl: Some(60),
                changetype: None,
                records: vec![DnsRecord { content: "10.20.30.40".to_string(), disabled: false }],
                comments: vec![],
            },
            RRSet {
                name: "_postgres._tcp.internal.corp.".to_string(),
                rtype: "SRV".to_string(),
                ttl: Some(300),
                changetype: None,
                records: vec![DnsRecord { content: "10 5 5432 db.internal.corp.".to_string(), disabled: false }],
                comments: vec![],
            },
        ],
    };

    let mut corp_meta = HashMap::new();
    corp_meta.insert("IXFR".to_string(), vec!["1".to_string()]);
    corp_meta.insert("ALLOW-AXFR-FROM".to_string(), vec!["127.0.0.1/32".to_string()]);

    store.zones.insert(
        "internal.corp.".to_string(),
        ZoneEntry {
            zone: corp_zone,
            metadata: corp_meta,
            cryptokeys: vec![],
            ixfr_history: vec![],
        },
    );

    store
}

fn check_api_key(headers: &HeaderMap, expected: &str) -> Result<(), (StatusCode, Json<serde_json::Value>)> {
    let provided = headers
        .get("x-api-key")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if provided != expected {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "Unauthorized" })),
        ));
    }
    Ok(())
}

async fn server_info(
    State(st): State<MockState>,
    headers: HeaderMap,
) -> Result<Json<PdnsServerInfo>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    Ok(Json(PdnsServerInfo {
        object_type: Some("Server".to_string()),
        id: "localhost".to_string(),
        daemon_type: Some("authoritative".to_string()),
        version: Some("5.1.7-mock".to_string()),
        url: Some("/api/v1/servers/localhost".to_string()),
        config_url: Some("/api/v1/servers/localhost/config".to_string()),
        zones_url: Some("/api/v1/servers/localhost/zones".to_string()),
    }))
}

async fn server_stats(
    State(st): State<MockState>,
    headers: HeaderMap,
) -> Result<Json<Vec<StatisticItem>>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let store = st.store.read().await;
    Ok(Json(vec![
        StatisticItem { name: "udp-queries".into(), stat_type: "StatisticItem".into(), value: serde_json::json!(store.query_count.to_string()) },
        StatisticItem { name: "tcp-queries".into(), stat_type: "StatisticItem".into(), value: serde_json::json!("42") },
        StatisticItem { name: "packetcache-hit".into(), stat_type: "StatisticItem".into(), value: serde_json::json!("1120") },
        StatisticItem { name: "packetcache-miss".into(), stat_type: "StatisticItem".into(), value: serde_json::json!("362") },
        StatisticItem { name: "uptime".into(), stat_type: "StatisticItem".into(), value: serde_json::json!("86400") },
    ]))
}

#[derive(Deserialize)]
struct SearchParams {
    q: String,
    max: Option<usize>,
}

async fn search_data(
    State(st): State<MockState>,
    headers: HeaderMap,
    Query(params): Query<SearchParams>,
) -> Result<Json<Vec<SearchResult>>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let needle = params.q.trim_matches('*').to_lowercase();
    let max = params.max.unwrap_or(50);
    let store = st.store.read().await;
    let mut results = Vec::new();
    for entry in store.zones.values() {
        if entry.zone.name.to_lowercase().contains(&needle) {
            results.push(SearchResult {
                content: None,
                disabled: None,
                name: entry.zone.name.clone(),
                object_type: "zone".to_string(),
                zone_id: Some(entry.zone.id.clone()),
                zone: Some(entry.zone.name.clone()),
                rtype: None,
                ttl: None,
            });
        }
        for rr in &entry.zone.rrsets {
            for rec in &rr.records {
                if rr.name.to_lowercase().contains(&needle)
                    || rec.content.to_lowercase().contains(&needle)
                {
                    results.push(SearchResult {
                        content: Some(rec.content.clone()),
                        disabled: Some(rec.disabled),
                        name: rr.name.clone(),
                        object_type: "record".to_string(),
                        zone_id: Some(entry.zone.id.clone()),
                        zone: Some(entry.zone.name.clone()),
                        rtype: Some(rr.rtype.clone()),
                        ttl: rr.ttl,
                    });
                }
                if results.len() >= max {
                    return Ok(Json(results));
                }
            }
        }
    }
    Ok(Json(results))
}

async fn flush_cache(
    State(st): State<MockState>,
    headers: HeaderMap,
) -> Result<Json<FlushCacheResult>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    Ok(Json(FlushCacheResult {
        count: Some(12),
        result: Some("Flushed cache.".to_string()),
    }))
}

async fn list_zones(
    State(st): State<MockState>,
    headers: HeaderMap,
) -> Result<Json<Vec<Zone>>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let store = st.store.read().await;
    let mut zones: Vec<Zone> = store
        .zones
        .values()
        .map(|e| {
            let mut z = e.zone.clone();
            z.rrsets.clear(); // PowerDNS list_zones omits rrsets
            z
        })
        .collect();
    zones.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(Json(zones))
}

async fn get_zone(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
) -> Result<Json<Zone>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let store = st.store.read().await;
    let entry = store.zones.get(&zone_id).ok_or_else(|| {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": format!("Could not find domain '{}'", zone_id) })),
        )
    })?;
    Ok(Json(entry.zone.clone()))
}

async fn create_zone(
    State(st): State<MockState>,
    headers: HeaderMap,
    Json(req): Json<CreateZoneRequest>,
) -> Result<(StatusCode, Json<Zone>), (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let mut store = st.store.write().await;
    let name = if req.name.ends_with('.') {
        req.name
    } else {
        format!("{}.", req.name)
    };
    if store.zones.contains_key(&name) {
        return Err((
            StatusCode::CONFLICT,
            Json(serde_json::json!({ "error": format!("Domain '{}' already exists", name) })),
        ));
    }

    let mut serial = 2026121701i64;
    let ns_list = if req.nameservers.is_empty() {
        vec![format!("ns1.{}", name)]
    } else {
        req.nameservers
    };

    let has_soa = req
        .rrsets
        .iter()
        .any(|r| r.name.eq_ignore_ascii_case(&name) && r.rtype == "SOA");
    let has_ns = req
        .rrsets
        .iter()
        .any(|r| r.name.eq_ignore_ascii_case(&name) && r.rtype == "NS");

    if let Some(soa_rr) = req
        .rrsets
        .iter()
        .find(|r| r.name.eq_ignore_ascii_case(&name) && r.rtype == "SOA")
    {
        if let Some(rec) = soa_rr.records.first() {
            if let Some(parsed_ser) = rec
                .content
                .split_whitespace()
                .nth(2)
                .and_then(|s| s.parse::<i64>().ok())
            {
                serial = parsed_ser;
            }
        }
    }

    let mut rrsets = Vec::new();
    if !has_soa {
        rrsets.push(RRSet {
            name: name.clone(),
            rtype: "SOA".to_string(),
            ttl: Some(3600),
            changetype: None,
            records: vec![DnsRecord {
                content: format!(
                    "{} hostmaster.{} {} 10800 3600 604800 3600",
                    ns_list[0], name, serial
                ),
                disabled: false,
            }],
            comments: vec![],
        });
    }
    if !has_ns {
        rrsets.push(RRSet {
            name: name.clone(),
            rtype: "NS".to_string(),
            ttl: Some(3600),
            changetype: None,
            records: ns_list
                .into_iter()
                .map(|ns| DnsRecord {
                    content: ns,
                    disabled: false,
                })
                .collect(),
            comments: vec![],
        });
    }
    for mut rr in req.rrsets {
        rr.changetype = None;
        rrsets.push(rr);
    }

    let zone = Zone {
        id: name.clone(),
        name: name.clone(),
        object_type: Some("Zone".to_string()),
        url: Some(format!("/api/v1/servers/localhost/zones/{}", name)),
        kind: req.kind,
        rrsets,
        serial,
        notified_serial: 0,
        edited_serial: serial,
        masters: req.masters,
        dnssec: req.dnssec.unwrap_or(false),
        nsec3param: None,
        nsec3narrow: false,
        presigned: false,
        soa_edit: None,
        soa_edit_api: req.soa_edit_api.or(Some("DEFAULT".to_string())),
        api_rectify: req.api_rectify.unwrap_or(false),
        account: req.account,
        master_tsig_key_ids: vec![],
        slave_tsig_key_ids: vec![],
    };

    let mut metadata = HashMap::new();
    metadata.insert("IXFR".to_string(), vec!["1".to_string()]);
    metadata.insert("ALLOW-AXFR-FROM".to_string(), vec!["127.0.0.1/32".to_string()]);

    store.zones.insert(
        name,
        ZoneEntry {
            zone: zone.clone(),
            metadata,
            cryptokeys: vec![],
            ixfr_history: vec![],
        },
    );

    Ok((StatusCode::CREATED, Json(zone)))
}

async fn delete_zone(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
) -> Result<StatusCode, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let mut store = st.store.write().await;
    if store.zones.remove(&zone_id).is_none() {
        return Err((
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Zone not found" })),
        ));
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn patch_zone(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
    Json(req): Json<ZonePatchRequest>,
) -> Result<StatusCode, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let mut store = st.store.write().await;
    let entry = store.zones.get_mut(&zone_id).ok_or_else(|| {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Zone not found" })),
        )
    })?;

    let old_serial = entry.zone.serial as u32;
    let mut deleted = Vec::new();
    let mut added = Vec::new();

    for change in req.rrsets {
        let ct = change
            .changetype
            .as_deref()
            .unwrap_or("REPLACE")
            .to_uppercase();
        if let Some(pos) = entry
            .zone
            .rrsets
            .iter()
            .position(|r| r.name.eq_ignore_ascii_case(&change.name) && r.rtype.eq_ignore_ascii_case(&change.rtype))
        {
            let prev = entry.zone.rrsets.remove(pos);
            if prev.rtype != "SOA" {
                for rec in prev.records {
                    if !rec.disabled {
                        deleted.push(FlatRecord {
                            name: prev.name.clone(),
                            rtype: prev.rtype.clone(),
                            ttl: prev.ttl.unwrap_or(300),
                            content: rec.content,
                        });
                    }
                }
            }
        }

        if ct == "REPLACE" && !change.records.is_empty() {
            let ttl = change.ttl.unwrap_or(300);
            if change.rtype != "SOA" {
                for rec in &change.records {
                    if !rec.disabled {
                        added.push(FlatRecord {
                            name: change.name.clone(),
                            rtype: change.rtype.clone(),
                            ttl,
                            content: rec.content.clone(),
                        });
                    }
                }
            }
            entry.zone.rrsets.push(RRSet {
                name: change.name,
                rtype: change.rtype,
                ttl: Some(ttl),
                changetype: None,
                records: change.records,
                comments: change.comments,
            });
        }
    }

    // Increment SOA serial automatically and record IXFR diff
    let new_serial = old_serial + 1;
    entry.zone.serial = new_serial as i64;
    entry.zone.edited_serial = new_serial as i64;
    for rr in &mut entry.zone.rrsets {
        if rr.rtype == "SOA" {
            if let Some(soa_rec) = rr.records.first_mut() {
                let mut parts: Vec<String> = soa_rec.content.split_whitespace().map(String::from).collect();
                if parts.len() >= 3 {
                    parts[2] = new_serial.to_string();
                    soa_rec.content = parts.join(" ");
                }
            }
        }
    }

    if !deleted.is_empty() || !added.is_empty() {
        entry.ixfr_history.push(IxfrHistoryEntry {
            from_serial: old_serial,
            to_serial: new_serial,
            deleted,
            added,
        });
    }

    Ok(StatusCode::NO_CONTENT)
}

async fn notify_zone(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
) -> Result<Json<ActionResult>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let mut store = st.store.write().await;
    if let Some(entry) = store.zones.get_mut(&zone_id) {
        entry.zone.notified_serial = entry.zone.serial;
        Ok(Json(ActionResult {
            result: "Notification queued".to_string(),
        }))
    } else {
        Err((StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Zone not found" }))))
    }
}

async fn axfr_retrieve(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
) -> Result<Json<ActionResult>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let store = st.store.read().await;
    if !store.zones.contains_key(&zone_id) {
        return Err((StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Zone not found" }))));
    }
    Ok(Json(ActionResult {
        result: "Added retrieval request for zone from master".to_string(),
    }))
}

async fn rectify_zone(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
) -> Result<Json<ActionResult>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let store = st.store.read().await;
    if !store.zones.contains_key(&zone_id) {
        return Err((StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Zone not found" }))));
    }
    Ok(Json(ActionResult {
        result: "Rectified".to_string(),
    }))
}

async fn export_zone(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
) -> Result<impl IntoResponse, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let store = st.store.read().await;
    let entry = store.zones.get(&zone_id).ok_or_else(|| {
        (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Zone not found" })))
    })?;
    let mut out = String::new();
    for rr in &entry.zone.rrsets {
        for rec in &rr.records {
            if !rec.disabled {
                out.push_str(&format!(
                    "{}\t{}\tIN\t{}\t{}\n",
                    rr.name,
                    rr.ttl.unwrap_or(300),
                    rr.rtype,
                    rec.content
                ));
            }
        }
    }
    Ok(out)
}

async fn list_metadata(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
) -> Result<Json<Vec<ZoneMetadata>>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let store = st.store.read().await;
    let entry = store.zones.get(&zone_id).ok_or_else(|| {
        (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Zone not found" })))
    })?;
    let list = entry
        .metadata
        .iter()
        .map(|(k, v)| ZoneMetadata {
            object_type: Some("Metadata".to_string()),
            kind: k.clone(),
            metadata: v.clone(),
        })
        .collect();
    Ok(Json(list))
}

async fn update_zone(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
    Json(req): Json<UpdateZoneRequest>,
) -> Result<StatusCode, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let mut store = st.store.write().await;
    let entry = store.zones.get_mut(&zone_id).ok_or_else(|| {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Zone not found" })),
        )
    })?;

    if let Some(kind) = req.kind {
        entry.zone.kind = kind;
    }
    if let Some(masters) = req.masters {
        entry.zone.masters = masters;
    }
    if let Some(account) = req.account {
        entry.zone.account = Some(account);
    }
    if let Some(soa_edit_api) = req.soa_edit_api {
        entry.zone.soa_edit_api = Some(soa_edit_api);
    }
    if let Some(api_rectify) = req.api_rectify {
        entry.zone.api_rectify = api_rectify;
    }
    if let Some(master_keys) = req.master_tsig_key_ids {
        entry.zone.master_tsig_key_ids = master_keys.clone();
        if master_keys.is_empty() {
            entry.metadata.remove("TSIG-ALLOW-AXFR");
        } else {
            entry.metadata.insert("TSIG-ALLOW-AXFR".to_string(), master_keys);
        }
    }
    if let Some(slave_keys) = req.slave_tsig_key_ids {
        entry.zone.slave_tsig_key_ids = slave_keys.clone();
        if slave_keys.is_empty() {
            entry.metadata.remove("AXFR-MASTER-TSIG");
        } else {
            entry.metadata.insert("AXFR-MASTER-TSIG".to_string(), slave_keys);
        }
    }

    Ok(StatusCode::NO_CONTENT)
}

async fn set_metadata(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path((zone_id, kind)): Path<(String, String)>,
    Json(body): Json<UpdateMetadataRequest>,
) -> Result<Json<ZoneMetadata>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    // Mirror real PowerDNS v5.1.x: read-only metadata kinds reject PUT
    if matches!(
        kind.as_str(),
        "AXFR-MASTER-TSIG" | "LUA-AXFR-SCRIPT" | "NSEC3NARROW" | "NSEC3PARAM" | "PRESIGNED" | "SOA-EDIT"
    ) {
        return Err((
            StatusCode::UNPROCESSABLE_ENTITY,
            Json(serde_json::json!({
                "error": format!("Modifying metadata kind '{}' is not allowed via metadata endpoint", kind)
            })),
        ));
    }
    let mut store = st.store.write().await;
    let entry = store.zones.get_mut(&zone_id).ok_or_else(|| {
        (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Zone not found" })))
    })?;
    if body.metadata.is_empty() {
        entry.metadata.remove(&kind);
    } else {
        entry.metadata.insert(kind.clone(), body.metadata.clone());
    }
    Ok(Json(ZoneMetadata {
        object_type: Some("Metadata".to_string()),
        kind,
        metadata: body.metadata,
    }))
}

async fn delete_metadata(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path((zone_id, kind)): Path<(String, String)>,
) -> Result<StatusCode, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let mut store = st.store.write().await;
    let entry = store.zones.get_mut(&zone_id).ok_or_else(|| {
        (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Zone not found" })))
    })?;
    entry.metadata.remove(&kind);
    Ok(StatusCode::NO_CONTENT)
}

async fn list_tsigkeys(
    State(st): State<MockState>,
    headers: HeaderMap,
) -> Result<Json<Vec<TsigKey>>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let store = st.store.read().await;
    Ok(Json(store.tsigkeys.values().cloned().collect()))
}

async fn get_tsigkey(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(key_id): Path<String>,
) -> Result<Json<TsigKey>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let store = st.store.read().await;
    let key = store.tsigkeys.get(&key_id).ok_or_else(|| {
        (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "TSIG key not found" })))
    })?;
    Ok(Json(key.clone()))
}

async fn create_tsigkey(
    State(st): State<MockState>,
    headers: HeaderMap,
    Json(req): Json<CreateTsigKeyRequest>,
) -> Result<(StatusCode, Json<TsigKey>), (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let mut store = st.store.write().await;
    let name = if req.name.ends_with('.') {
        req.name
    } else {
        format!("{}.", req.name)
    };
    let secret = req.key.filter(|k| !k.trim().is_empty()).unwrap_or_else(|| {
        let mut bytes = [0u8; 32];
        SysRng
            .try_fill_bytes(&mut bytes)
            .expect("OS CSPRNG must succeed");
        STANDARD.encode(bytes)
    });
    let item = TsigKey {
        object_type: Some("TSIGKey".to_string()),
        id: Some(name.clone()),
        name: name.clone(),
        algorithm: req.algorithm,
        key: Some(secret),
    };
    store.tsigkeys.insert(name, item.clone());
    Ok((StatusCode::CREATED, Json(item)))
}

async fn delete_tsigkey(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(key_id): Path<String>,
) -> Result<StatusCode, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let mut store = st.store.write().await;
    store.tsigkeys.remove(&key_id);
    Ok(StatusCode::NO_CONTENT)
}

async fn list_cryptokeys(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
) -> Result<Json<Vec<Cryptokey>>, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let store = st.store.read().await;
    let entry = store.zones.get(&zone_id).ok_or_else(|| {
        (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Zone not found" })))
    })?;
    Ok(Json(entry.cryptokeys.clone()))
}

async fn create_cryptokey(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path(zone_id): Path<String>,
    Json(req): Json<CreateCryptokeyRequest>,
) -> Result<(StatusCode, Json<Cryptokey>), (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let mut store = st.store.write().await;
    let id = store.next_cryptokey_id;
    store.next_cryptokey_id += 1;
    let entry = store.zones.get_mut(&zone_id).ok_or_else(|| {
        (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": "Zone not found" })))
    })?;
    let ck = Cryptokey {
        object_type: Some("Cryptokey".to_string()),
        id,
        keytype: Some(req.keytype),
        active: req.active,
        published: true,
        dnskey: Some("257 3 13 mockedKeyMaterialBase64==".to_string()),
        ds: vec![format!("{} 13 2 AABBCCDDEEFF00112233445566778899AABBCCDDEEFF00112233445566778899", 20000 + id)],
        algorithm: req.algorithm.or(Some("ECDSAP256SHA256".to_string())),
        bits: req.bits.or(Some(256)),
    };
    entry.zone.dnssec = true;
    entry.cryptokeys.push(ck.clone());
    Ok((StatusCode::CREATED, Json(ck)))
}

async fn delete_cryptokey(
    State(st): State<MockState>,
    headers: HeaderMap,
    Path((zone_id, key_id)): Path<(String, i64)>,
) -> Result<StatusCode, (StatusCode, Json<serde_json::Value>)> {
    check_api_key(&headers, &st.api_key)?;
    let mut store = st.store.write().await;
    if let Some(entry) = store.zones.get_mut(&zone_id) {
        entry.cryptokeys.retain(|k| k.id != key_id);
    }
    Ok(StatusCode::NO_CONTENT)
}

// --- Real TCP DNS Wire Responder for AXFR / IXFR + TSIG ---

fn encode_record_wire(rec: &FlatRecord) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    out.extend_from_slice(&encode_dns_name(&rec.name).ok()?);
    let (rtype_code, rdata) = match rec.rtype.as_str() {
        "A" => {
            let ip: Ipv4Addr = rec.content.trim().parse().ok()?;
            (QTYPE_A, ip.octets().to_vec())
        }
        "AAAA" => {
            let ip: Ipv6Addr = rec.content.trim().parse().ok()?;
            (QTYPE_AAAA, ip.octets().to_vec())
        }
        "NS" => (QTYPE_NS, encode_dns_name(&rec.content).ok()?),
        "CNAME" => (QTYPE_CNAME, encode_dns_name(&rec.content).ok()?),
        "PTR" => (QTYPE_PTR, encode_dns_name(&rec.content).ok()?),
        "MX" => {
            let mut parts = rec.content.split_whitespace();
            let pref: u16 = parts.next()?.parse().ok()?;
            let exch = parts.next()?;
            let mut rd = pref.to_be_bytes().to_vec();
            rd.extend_from_slice(&encode_dns_name(exch).ok()?);
            (QTYPE_MX, rd)
        }
        "TXT" => {
            let cleaned = rec.content.trim().trim_matches('"');
            let mut rd = Vec::new();
            for chunk in cleaned.as_bytes().chunks(255) {
                rd.push(chunk.len() as u8);
                rd.extend_from_slice(chunk);
            }
            (QTYPE_TXT, rd)
        }
        "SRV" => {
            let mut parts = rec.content.split_whitespace();
            let prio: u16 = parts.next()?.parse().ok()?;
            let weight: u16 = parts.next()?.parse().ok()?;
            let port: u16 = parts.next()?.parse().ok()?;
            let target = parts.next()?;
            let mut rd = Vec::new();
            rd.extend_from_slice(&prio.to_be_bytes());
            rd.extend_from_slice(&weight.to_be_bytes());
            rd.extend_from_slice(&port.to_be_bytes());
            rd.extend_from_slice(&encode_dns_name(target).ok()?);
            (QTYPE_SRV, rd)
        }
        "CAA" => {
            let mut parts = rec.content.splitn(3, ' ');
            let flags: u8 = parts.next()?.parse().ok()?;
            let tag = parts.next()?;
            let val = parts.next()?.trim().trim_matches('"');
            let mut rd = vec![flags, tag.len() as u8];
            rd.extend_from_slice(tag.as_bytes());
            rd.extend_from_slice(val.as_bytes());
            (QTYPE_CAA, rd)
        }
        "SOA" => {
            let parts: Vec<&str> = rec.content.split_whitespace().collect();
            if parts.len() < 7 {
                return None;
            }
            let mut rd = Vec::new();
            rd.extend_from_slice(&encode_dns_name(parts[0]).ok()?);
            rd.extend_from_slice(&encode_dns_name(parts[1]).ok()?);
            for p in &parts[2..7] {
                let v: u32 = p.parse().ok()?;
                rd.extend_from_slice(&v.to_be_bytes());
            }
            (QTYPE_SOA, rd)
        }
        _ => return None,
    };

    out.extend_from_slice(&rtype_code.to_be_bytes());
    out.extend_from_slice(&CLASS_IN.to_be_bytes());
    out.extend_from_slice(&rec.ttl.to_be_bytes());
    out.extend_from_slice(&(rdata.len() as u16).to_be_bytes());
    out.extend_from_slice(&rdata);
    Some(out)
}

fn compute_hmac(alg: &str, key: &[u8], data: &[u8]) -> Option<Vec<u8>> {
    match alg.trim_end_matches('.').to_ascii_lowercase().as_str() {
        "hmac-sha256" => {
            let mut m = Hmac::<Sha256>::new_from_slice(key).ok()?;
            m.update(data);
            Some(m.finalize().into_bytes().to_vec())
        }
        "hmac-sha384" => {
            let mut m = Hmac::<Sha384>::new_from_slice(key).ok()?;
            m.update(data);
            Some(m.finalize().into_bytes().to_vec())
        }
        "hmac-sha512" => {
            let mut m = Hmac::<Sha512>::new_from_slice(key).ok()?;
            m.update(data);
            Some(m.finalize().into_bytes().to_vec())
        }
        "hmac-sha1" => {
            let mut m = Hmac::<Sha1>::new_from_slice(key).ok()?;
            m.update(data);
            Some(m.finalize().into_bytes().to_vec())
        }
        _ => None,
    }
}

fn make_soa_with_serial(zone: &Zone, serial: u32) -> FlatRecord {
    for rr in &zone.rrsets {
        if rr.rtype == "SOA" {
            if let Some(rec) = rr.records.first() {
                let mut parts: Vec<String> = rec.content.split_whitespace().map(String::from).collect();
                if parts.len() >= 7 {
                    parts[2] = serial.to_string();
                    return FlatRecord {
                        name: zone.name.clone(),
                        rtype: "SOA".to_string(),
                        ttl: rr.ttl.unwrap_or(3600),
                        content: parts.join(" "),
                    };
                }
            }
        }
    }
    FlatRecord {
        name: zone.name.clone(),
        rtype: "SOA".to_string(),
        ttl: 3600,
        content: format!("ns1.{} hostmaster.{} {} 10800 3600 604800 3600", zone.name, zone.name, serial),
    }
}

async fn handle_dns_tcp(mut stream: TcpStream, store: Arc<RwLock<MockStore>>) {
    let mut len_buf = [0u8; 2];
    if stream.read_exact(&mut len_buf).await.is_err() {
        return;
    }
    let msg_len = u16::from_be_bytes(len_buf) as usize;
    let mut packet = vec![0u8; msg_len];
    if stream.read_exact(&mut packet).await.is_err() || packet.len() < 12 {
        return;
    }

    let txid = u16::from_be_bytes([packet[0], packet[1]]);
    let qdcount = u16::from_be_bytes([packet[4], packet[5]]);
    let nscount = u16::from_be_bytes([packet[8], packet[9]]);
    let arcount = u16::from_be_bytes([packet[10], packet[11]]);

    if qdcount < 1 {
        return;
    }

    let Ok((qname, mut pos)) = decode_dns_name(&packet, 12) else {
        return;
    };
    if pos + 4 > packet.len() {
        return;
    }
    let qtype = u16::from_be_bytes([packet[pos], packet[pos + 1]]);
    let qclass = u16::from_be_bytes([packet[pos + 2], packet[pos + 3]]);
    pos += 4;

    // Parse client SOA serial in Authority section for IXFR
    let mut client_serial: Option<u32> = None;
    for _ in 0..nscount {
        let Ok((_, next)) = decode_dns_name(&packet, pos) else {
            return;
        };
        if next + 10 > packet.len() {
            return;
        }
        let rtype = u16::from_be_bytes([packet[next], packet[next + 1]]);
        let rdlen = u16::from_be_bytes([packet[next + 8], packet[next + 9]]) as usize;
        let rd_off = next + 10;
        if rtype == QTYPE_SOA && rd_off + rdlen <= packet.len() {
            if let Ok((_, n1)) = decode_dns_name(&packet, rd_off) {
                if let Ok((_, n2)) = decode_dns_name(&packet, n1) {
                    if n2 + 4 <= rd_off + rdlen {
                        client_serial = Some(u32::from_be_bytes(packet[n2..n2 + 4].try_into().unwrap()));
                    }
                }
            }
        }
        pos = rd_off + rdlen;
    }

    // Parse optional TSIG in Additional section
    let mut req_tsig: Option<(String, String, Vec<u8>, usize, u64, u16)> = None;
    for _ in 0..arcount {
        let rr_start = pos;
        let Ok((key_name, next)) = decode_dns_name(&packet, pos) else {
            return;
        };
        if next + 10 > packet.len() {
            return;
        }
        let rtype = u16::from_be_bytes([packet[next], packet[next + 1]]);
        let rdlen = u16::from_be_bytes([packet[next + 8], packet[next + 9]]) as usize;
        let rd_off = next + 10;
        if rtype == QTYPE_TSIG && rd_off + rdlen <= packet.len() {
            if let Ok((alg, p)) = decode_dns_name(&packet, rd_off) {
                if p + 10 <= rd_off + rdlen {
                    let time_hi = u16::from_be_bytes([packet[p], packet[p + 1]]) as u64;
                    let time_lo = u32::from_be_bytes(packet[p + 2..p + 6].try_into().unwrap()) as u64;
                    let time_signed = (time_hi << 32) | time_lo;
                    let fudge = u16::from_be_bytes([packet[p + 6], packet[p + 7]]);
                    let mac_len = u16::from_be_bytes([packet[p + 8], packet[p + 9]]) as usize;
                    if p + 10 + mac_len <= rd_off + rdlen {
                        let mac = packet[p + 10..p + 10 + mac_len].to_vec();
                        req_tsig = Some((key_name, alg, mac, rr_start, time_signed, fudge));
                    }
                }
            }
        }
        pos = rd_off + rdlen;
    }

    let st = store.read().await;

    // Validate TSIG if presented
    let mut verified_tsig: Option<(String, String, Vec<u8>, Vec<u8>)> = None;
    let mut rcode: u16 = 0;

    if let Some((key_name, alg, req_mac, rr_start, time_signed, fudge)) = req_tsig {
        if let Some(tk) = st.tsigkeys.get(&key_name) {
            if let Some(secret_b64) = &tk.key {
                if let Ok(key_bytes) = STANDARD.decode(secret_b64) {
                    let mut unsigned = packet[..rr_start].to_vec();
                    let ar = u16::from_be_bytes([unsigned[10], unsigned[11]]);
                    unsigned[10..12].copy_from_slice(&(ar.saturating_sub(1)).to_be_bytes());
                    let mut to_sign = unsigned;
                    if let (Ok(ck), Ok(ca)) = (encode_canonical_name(&key_name), encode_canonical_name(&alg)) {
                        to_sign.extend_from_slice(&ck);
                        to_sign.extend_from_slice(&CLASS_ANY.to_be_bytes());
                        to_sign.extend_from_slice(&0u32.to_be_bytes());
                        to_sign.extend_from_slice(&ca);
                        to_sign.extend_from_slice(&((time_signed >> 32) as u16).to_be_bytes());
                        to_sign.extend_from_slice(&(time_signed as u32).to_be_bytes());
                        to_sign.extend_from_slice(&fudge.to_be_bytes());
                        to_sign.extend_from_slice(&0u16.to_be_bytes());
                        to_sign.extend_from_slice(&0u16.to_be_bytes());
                        if let Some(expected) = compute_hmac(&alg, &key_bytes, &to_sign) {
                            if expected.len() == req_mac.len() && bool::from(expected.as_slice().ct_eq(&req_mac)) {
                                verified_tsig = Some((key_name, alg, key_bytes, req_mac));
                            } else {
                                rcode = 9; // NOTAUTH
                            }
                        } else {
                            rcode = 9;
                        }
                    }
                }
            }
        } else {
            rcode = 9; // NOTAUTH
        }
    }

    let mut answer_records: Vec<FlatRecord> = Vec::new();
    if rcode == 0 {
        if let Some(entry) = st.zones.get(&qname) {
            let current_serial = entry.zone.serial as u32;
            let current_soa = make_soa_with_serial(&entry.zone, current_serial);

            let build_full_axfr = |z: &Zone| -> Vec<FlatRecord> {
                let mut recs = vec![current_soa.clone()];
                for rr in &z.rrsets {
                    if rr.rtype == "SOA" {
                        continue;
                    }
                    for rec in &rr.records {
                        if !rec.disabled {
                            recs.push(FlatRecord {
                                name: rr.name.clone(),
                                rtype: rr.rtype.clone(),
                                ttl: rr.ttl.unwrap_or(300),
                                content: rec.content.clone(),
                            });
                        }
                    }
                }
                recs.push(current_soa.clone());
                recs
            };

            if qtype == QTYPE_AXFR {
                answer_records = build_full_axfr(&entry.zone);
            } else if qtype == QTYPE_IXFR {
                let ixfr_enabled = entry
                    .metadata
                    .get("IXFR")
                    .and_then(|v| v.first())
                    .map(|v| v == "1")
                    .unwrap_or(true);
                let c_ser = client_serial.unwrap_or(0);
                if c_ser >= current_serial {
                    // Up-to-date: single SOA
                    answer_records.push(current_soa);
                } else if ixfr_enabled {
                    // Find contiguous diff chain starting at c_ser
                    if let Some(start_idx) = entry
                        .ixfr_history
                        .iter()
                        .position(|h| h.from_serial == c_ser)
                    {
                        answer_records.push(current_soa.clone());
                        for step in &entry.ixfr_history[start_idx..] {
                            answer_records.push(make_soa_with_serial(&entry.zone, step.from_serial));
                            answer_records.extend(step.deleted.clone());
                            answer_records.push(make_soa_with_serial(&entry.zone, step.to_serial));
                            answer_records.extend(step.added.clone());
                        }
                        answer_records.push(current_soa);
                    } else {
                        // Fallback to full AXFR (RFC 1995)
                        answer_records = build_full_axfr(&entry.zone);
                    }
                } else {
                    // IXFR disabled -> fallback to AXFR
                    answer_records = build_full_axfr(&entry.zone);
                }
            } else {
                rcode = 4; // NOTIMP
            }
        } else {
            rcode = 5; // REFUSED / unknown zone
        }
    }

    // Build response DNS packet
    let mut resp = Vec::new();
    resp.extend_from_slice(&txid.to_be_bytes());
    let flags: u16 = 0x8400 | (rcode & 0x000F); // QR=1, AA=1
    resp.extend_from_slice(&flags.to_be_bytes());
    resp.extend_from_slice(&1u16.to_be_bytes()); // QDCOUNT=1
    resp.extend_from_slice(&(answer_records.len() as u16).to_be_bytes());
    resp.extend_from_slice(&0u16.to_be_bytes()); // NSCOUNT=0
    resp.extend_from_slice(&0u16.to_be_bytes()); // ARCOUNT=0

    // Question echo
    if let Ok(enc_q) = encode_dns_name(&qname) {
        resp.extend_from_slice(&enc_q);
        resp.extend_from_slice(&qtype.to_be_bytes());
        resp.extend_from_slice(&qclass.to_be_bytes());
    }

    // Answers
    let mut actual_ans = 0u16;
    for rec in &answer_records {
        if let Some(wire) = encode_record_wire(rec) {
            resp.extend_from_slice(&wire);
            actual_ans += 1;
        }
    }
    resp[6..8].copy_from_slice(&actual_ans.to_be_bytes());

    // Sign response with TSIG if request carried valid TSIG
    if let Some((key_name, alg, key_bytes, req_mac)) = verified_tsig {
        let now_secs = Utc::now().timestamp() as u64;
        let fudge: u16 = 300;
        if let (Ok(ck), Ok(ca)) = (encode_canonical_name(&key_name), encode_canonical_name(&alg)) {
            let mut to_sign = Vec::new();
            to_sign.extend_from_slice(&(req_mac.len() as u16).to_be_bytes());
            to_sign.extend_from_slice(&req_mac);
            to_sign.extend_from_slice(&resp);
            to_sign.extend_from_slice(&ck);
            to_sign.extend_from_slice(&CLASS_ANY.to_be_bytes());
            to_sign.extend_from_slice(&0u32.to_be_bytes());
            to_sign.extend_from_slice(&ca);
            to_sign.extend_from_slice(&((now_secs >> 32) as u16).to_be_bytes());
            to_sign.extend_from_slice(&(now_secs as u32).to_be_bytes());
            to_sign.extend_from_slice(&fudge.to_be_bytes());
            to_sign.extend_from_slice(&0u16.to_be_bytes());
            to_sign.extend_from_slice(&0u16.to_be_bytes());

            if let Some(mac) = compute_hmac(&alg, &key_bytes, &to_sign) {
                let mut rdata = Vec::new();
                rdata.extend_from_slice(&ca);
                rdata.extend_from_slice(&((now_secs >> 32) as u16).to_be_bytes());
                rdata.extend_from_slice(&(now_secs as u32).to_be_bytes());
                rdata.extend_from_slice(&fudge.to_be_bytes());
                rdata.extend_from_slice(&(mac.len() as u16).to_be_bytes());
                rdata.extend_from_slice(&mac);
                rdata.extend_from_slice(&txid.to_be_bytes());
                rdata.extend_from_slice(&0u16.to_be_bytes());
                rdata.extend_from_slice(&0u16.to_be_bytes());

                resp[10..12].copy_from_slice(&1u16.to_be_bytes()); // ARCOUNT=1
                resp.extend_from_slice(&ck);
                resp.extend_from_slice(&QTYPE_TSIG.to_be_bytes());
                resp.extend_from_slice(&CLASS_ANY.to_be_bytes());
                resp.extend_from_slice(&0u32.to_be_bytes());
                resp.extend_from_slice(&(rdata.len() as u16).to_be_bytes());
                resp.extend_from_slice(&rdata);
            }
        }
    }

    let len_bytes = (resp.len() as u16).to_be_bytes();
    let _ = stream.write_all(&len_bytes).await;
    let _ = stream.write_all(&resp).await;
    let _ = stream.flush().await;
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let http_addr: SocketAddr = std::env::var("MOCK_HTTP_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:8081".to_string())
        .parse()?;
    let dns_addr: SocketAddr = std::env::var("MOCK_DNS_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:5353".to_string())
        .parse()?;
    let api_key = std::env::var("MOCK_API_KEY").unwrap_or_else(|_| "mock-pdns-api-key".to_string());

    let store = Arc::new(RwLock::new(seed_store()));

    // Spawn TCP DNS server for AXFR/IXFR + TSIG
    let dns_store = store.clone();
    tokio::spawn(async move {
        let listener = TcpListener::bind(dns_addr)
            .await
            .expect("bind mock DNS TCP listener");
        println!("Mock PowerDNS TCP AXFR/IXFR server listening on {}", dns_addr);
        loop {
            if let Ok((stream, _)) = listener.accept().await {
                let s = dns_store.clone();
                tokio::spawn(async move {
                    handle_dns_tcp(stream, s).await;
                });
            }
        }
    });

    let state = MockState { api_key, store };
    let app = Router::new()
        .route("/api/v1/servers/localhost", get(server_info))
        .route("/api/v1/servers/localhost/statistics", get(server_stats))
        .route("/api/v1/servers/localhost/search-data", get(search_data))
        .route("/api/v1/servers/localhost/cache/flush", put(flush_cache))
        .route("/api/v1/servers/localhost/zones", get(list_zones).post(create_zone))
        .route(
            "/api/v1/servers/localhost/zones/{zone_id}",
            get(get_zone).put(update_zone).patch(patch_zone).delete(delete_zone),
        )
        .route("/api/v1/servers/localhost/zones/{zone_id}/notify", put(notify_zone))
        .route("/api/v1/servers/localhost/zones/{zone_id}/axfr-retrieve", put(axfr_retrieve))
        .route("/api/v1/servers/localhost/zones/{zone_id}/rectify", put(rectify_zone))
        .route("/api/v1/servers/localhost/zones/{zone_id}/export", get(export_zone))
        .route("/api/v1/servers/localhost/zones/{zone_id}/metadata", get(list_metadata))
        .route(
            "/api/v1/servers/localhost/zones/{zone_id}/metadata/{kind}",
            put(set_metadata).delete(delete_metadata),
        )
        .route(
            "/api/v1/servers/localhost/zones/{zone_id}/cryptokeys",
            get(list_cryptokeys).post(create_cryptokey),
        )
        .route(
            "/api/v1/servers/localhost/zones/{zone_id}/cryptokeys/{key_id}",
            delete(delete_cryptokey),
        )
        .route(
            "/api/v1/servers/localhost/tsigkeys",
            get(list_tsigkeys).post(create_tsigkey),
        )
        .route(
            "/api/v1/servers/localhost/tsigkeys/{key_id}",
            get(get_tsigkey).delete(delete_tsigkey),
        )
        .with_state(state);

    let listener = TcpListener::bind(http_addr).await?;
    println!("Mock PowerDNS HTTP API v1 listening on http://{}", http_addr);
    axum::serve(listener, app).await?;
    Ok(())
}
