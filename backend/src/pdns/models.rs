use serde::{Deserialize, Serialize};

/// Public representation of a saved PowerDNS server connection (API key is never returned).
#[derive(Debug, Clone, Serialize)]
pub struct PdnsServerDto {
    pub id: String,
    pub name: String,
    pub api_url: String,
    pub server_id: String,
    pub dns_host: String,
    pub dns_port: i64,
    pub is_default: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Deserialize)]
pub struct CreatePdnsServerRequest {
    pub name: String,
    pub api_url: String,
    pub api_key: String,
    pub server_id: Option<String>,
    pub dns_host: Option<String>,
    pub dns_port: Option<i64>,
    pub is_default: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct UpdatePdnsServerRequest {
    pub name: Option<String>,
    pub api_url: Option<String>,
    pub api_key: Option<String>,
    pub server_id: Option<String>,
    pub dns_host: Option<String>,
    pub dns_port: Option<i64>,
    pub is_default: Option<bool>,
}

// --- PowerDNS Authoritative Server API v1 Models ---

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdnsServerInfo {
    #[serde(rename = "type")]
    pub object_type: Option<String>,
    pub id: String,
    pub daemon_type: Option<String>,
    pub version: Option<String>,
    pub url: Option<String>,
    pub config_url: Option<String>,
    pub zones_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Zone {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub object_type: Option<String>,
    pub url: Option<String>,
    pub kind: String,
    #[serde(default)]
    pub rrsets: Vec<RRSet>,
    #[serde(default)]
    pub serial: i64,
    #[serde(default)]
    pub notified_serial: i64,
    #[serde(default)]
    pub edited_serial: i64,
    #[serde(default)]
    pub masters: Vec<String>,
    #[serde(default)]
    pub dnssec: bool,
    pub nsec3param: Option<String>,
    #[serde(default)]
    pub nsec3narrow: bool,
    #[serde(default)]
    pub presigned: bool,
    pub soa_edit: Option<String>,
    pub soa_edit_api: Option<String>,
    #[serde(default)]
    pub api_rectify: bool,
    pub account: Option<String>,
    #[serde(default)]
    pub master_tsig_key_ids: Vec<String>,
    #[serde(default)]
    pub slave_tsig_key_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateZoneRequest {
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub masters: Vec<String>,
    #[serde(default)]
    pub nameservers: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub soa_edit_api: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dnssec: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_rectify: Option<bool>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rrsets: Vec<RRSet>,
}

/// PowerDNS Authoritative v5.1.x `PUT /api/v1/servers/{server_id}/zones/{zone_id}` payload.
/// Used for modifying zone-level attributes including `master_tsig_key_ids` (TSIG-ALLOW-AXFR)
/// and `slave_tsig_key_ids` (AXFR-MASTER-TSIG, which is read-only on `/metadata`).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UpdateZoneRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub masters: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub soa_edit_api: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub api_rectify: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub master_tsig_key_ids: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slave_tsig_key_ids: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RRSet {
    pub name: String,
    #[serde(rename = "type")]
    pub rtype: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ttl: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub changetype: Option<String>,
    #[serde(default)]
    pub records: Vec<DnsRecord>,
    #[serde(default)]
    pub comments: Vec<Comment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DnsRecord {
    pub content: String,
    #[serde(default)]
    pub disabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Comment {
    pub content: String,
    #[serde(default)]
    pub account: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZonePatchRequest {
    pub rrsets: Vec<RRSet>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZoneMetadata {
    #[serde(rename = "type")]
    pub object_type: Option<String>,
    pub kind: String,
    #[serde(default)]
    pub metadata: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateMetadataRequest {
    pub metadata: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TsigKey {
    #[serde(rename = "type")]
    pub object_type: Option<String>,
    pub id: Option<String>,
    pub name: String,
    pub algorithm: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateTsigKeyRequest {
    pub name: String,
    pub algorithm: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Cryptokey {
    #[serde(rename = "type")]
    pub object_type: Option<String>,
    pub id: i64,
    pub keytype: Option<String>,
    #[serde(default)]
    pub active: bool,
    #[serde(default)]
    pub published: bool,
    pub dnskey: Option<String>,
    #[serde(default)]
    pub ds: Vec<String>,
    pub algorithm: Option<String>,
    pub bits: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateCryptokeyRequest {
    pub keytype: String,
    pub active: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub algorithm: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bits: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub content: Option<String>,
    pub disabled: Option<bool>,
    pub name: String,
    pub object_type: String,
    pub zone_id: Option<String>,
    pub zone: Option<String>,
    #[serde(rename = "type")]
    pub rtype: Option<String>,
    pub ttl: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StatisticItem {
    pub name: String,
    #[serde(rename = "type")]
    pub stat_type: String,
    pub value: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionResult {
    pub result: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FlushCacheResult {
    pub count: Option<i64>,
    pub result: Option<String>,
}
