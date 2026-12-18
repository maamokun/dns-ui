use reqwest::{Client, Method, Response};
use serde::{de::DeserializeOwned, Serialize};
use std::time::Duration;

use crate::{
    error::{AppError, AppResult},
    pdns::models::*,
};

#[derive(Clone)]
pub struct PdnsClient {
    http: Client,
    base_url: String,
    api_key: String,
    server_id: String,
}

impl PdnsClient {
    pub fn new(api_url: &str, api_key: &str, server_id: &str) -> AppResult<Self> {
        let http = Client::builder()
            .timeout(Duration::from_secs(60))
            .build()
            .map_err(|e| AppError::Internal(e.into()))?;

        let base_url = api_url.trim_end_matches('/').to_string();
        Ok(Self {
            http,
            base_url,
            api_key: api_key.to_string(),
            server_id: server_id.to_string(),
        })
    }

    fn endpoint(&self, path: &str) -> String {
        format!(
            "{}/api/v1/servers/{}{}",
            self.base_url, self.server_id, path
        )
    }

    async fn send_json<T: DeserializeOwned>(
        &self,
        method: Method,
        url: String,
        body: Option<&impl Serialize>,
    ) -> AppResult<T> {
        let mut req = self.http.request(method, &url).header("X-API-Key", &self.api_key);
        if let Some(b) = body {
            req = req.json(b);
        }
        let resp = req.send().await.map_err(|e| AppError::PowerDns {
            status: 502,
            message: format!("Could not connect to PowerDNS API: {}", e),
        })?;
        self.parse_response(resp).await
    }

    async fn send_empty(
        &self,
        method: Method,
        url: String,
        body: Option<&impl Serialize>,
    ) -> AppResult<()> {
        let mut req = self.http.request(method, &url).header("X-API-Key", &self.api_key);
        if let Some(b) = body {
            req = req.json(b);
        }
        let resp = req.send().await.map_err(|e| AppError::PowerDns {
            status: 502,
            message: format!("Could not connect to PowerDNS API: {}", e),
        })?;
        let status = resp.status();
        if status.is_success() {
            return Ok(());
        }
        Err(extract_pdns_error(resp).await)
    }

    async fn parse_response<T: DeserializeOwned>(&self, resp: Response) -> AppResult<T> {
        let status = resp.status();
        if !status.is_success() {
            return Err(extract_pdns_error(resp).await);
        }
        resp.json::<T>().await.map_err(|e| AppError::PowerDns {
            status: 502,
            message: format!("Invalid JSON from PowerDNS API: {}", e),
        })
    }

    pub async fn get_server_info(&self) -> AppResult<PdnsServerInfo> {
        self.send_json(Method::GET, self.endpoint(""), None::<&()>)
            .await
    }

    pub async fn list_zones(&self) -> AppResult<Vec<Zone>> {
        self.send_json(Method::GET, self.endpoint("/zones"), None::<&()>)
            .await
    }

    pub async fn get_zone(&self, zone_id: &str) -> AppResult<Zone> {
        let enc = encode_segment(zone_id);
        self.send_json(
            Method::GET,
            self.endpoint(&format!("/zones/{}", enc)),
            None::<&()>,
        )
        .await
    }

    pub async fn create_zone(&self, payload: &CreateZoneRequest) -> AppResult<Zone> {
        self.send_json(Method::POST, self.endpoint("/zones"), Some(payload))
            .await
    }

    pub async fn delete_zone(&self, zone_id: &str) -> AppResult<()> {
        let enc = encode_segment(zone_id);
        self.send_empty(
            Method::DELETE,
            self.endpoint(&format!("/zones/{}", enc)),
            None::<&()>,
        )
        .await
    }

    pub async fn patch_zone(&self, zone_id: &str, payload: &ZonePatchRequest) -> AppResult<()> {
        let enc = encode_segment(zone_id);
        self.send_empty(
            Method::PATCH,
            self.endpoint(&format!("/zones/{}", enc)),
            Some(payload),
        )
        .await
    }

    pub async fn notify_zone(&self, zone_id: &str) -> AppResult<ActionResult> {
        let enc = encode_segment(zone_id);
        self.send_json(
            Method::PUT,
            self.endpoint(&format!("/zones/{}/notify", enc)),
            None::<&()>,
        )
        .await
    }

    pub async fn axfr_retrieve(&self, zone_id: &str) -> AppResult<ActionResult> {
        let enc = encode_segment(zone_id);
        self.send_json(
            Method::PUT,
            self.endpoint(&format!("/zones/{}/axfr-retrieve", enc)),
            None::<&()>,
        )
        .await
    }

    pub async fn rectify_zone(&self, zone_id: &str) -> AppResult<ActionResult> {
        let enc = encode_segment(zone_id);
        self.send_json(
            Method::PUT,
            self.endpoint(&format!("/zones/{}/rectify", enc)),
            None::<&()>,
        )
        .await
    }

    pub async fn export_zone(&self, zone_id: &str) -> AppResult<String> {
        let enc = encode_segment(zone_id);
        let url = self.endpoint(&format!("/zones/{}/export", enc));
        let resp = self
            .http
            .get(&url)
            .header("X-API-Key", &self.api_key)
            .send()
            .await
            .map_err(|e| AppError::PowerDns {
                status: 502,
                message: format!("Could not connect to PowerDNS API: {}", e),
            })?;
        if !resp.status().is_success() {
            return Err(extract_pdns_error(resp).await);
        }
        resp.text().await.map_err(|e| AppError::PowerDns {
            status: 502,
            message: format!("Failed reading zone export text: {}", e),
        })
    }

    pub async fn update_zone(
        &self,
        zone_id: &str,
        payload: &UpdateZoneRequest,
    ) -> AppResult<()> {
        let enc = encode_segment(zone_id);
        self.send_empty(
            Method::PUT,
            self.endpoint(&format!("/zones/{}", enc)),
            Some(payload),
        )
        .await
    }

    pub async fn list_metadata(&self, zone_id: &str) -> AppResult<Vec<ZoneMetadata>> {
        let enc = encode_segment(zone_id);
        self.send_json(
            Method::GET,
            self.endpoint(&format!("/zones/{}/metadata", enc)),
            None::<&()>,
        )
        .await
    }

    pub async fn delete_metadata(&self, zone_id: &str, kind: &str) -> AppResult<()> {
        let enc = encode_segment(zone_id);
        let kind_enc = encode_segment(kind);
        self.send_empty(
            Method::DELETE,
            self.endpoint(&format!("/zones/{}/metadata/{}", enc, kind_enc)),
            None::<&()>,
        )
        .await
    }

    /// In PowerDNS v5.1.x, clearing a metadata kind should issue `DELETE /metadata/{kind}`;
    /// non-empty values use `PUT /metadata/{kind}`.
    pub async fn set_metadata(
        &self,
        zone_id: &str,
        kind: &str,
        metadata: Vec<String>,
    ) -> AppResult<ZoneMetadata> {
        if metadata.is_empty() {
            self.delete_metadata(zone_id, kind).await?;
            return Ok(ZoneMetadata {
                object_type: Some("Metadata".to_string()),
                kind: kind.to_string(),
                metadata: vec![],
            });
        }
        let enc = encode_segment(zone_id);
        let kind_enc = encode_segment(kind);
        let body = serde_json::json!({ "kind": kind, "metadata": metadata });
        self.send_json(
            Method::PUT,
            self.endpoint(&format!("/zones/{}/metadata/{}", enc, kind_enc)),
            Some(&body),
        )
        .await
    }

    pub async fn list_tsigkeys(&self) -> AppResult<Vec<TsigKey>> {
        self.send_json(Method::GET, self.endpoint("/tsigkeys"), None::<&()>)
            .await
    }

    pub async fn get_tsigkey(&self, key_id: &str) -> AppResult<TsigKey> {
        let enc = encode_segment(key_id);
        self.send_json(
            Method::GET,
            self.endpoint(&format!("/tsigkeys/{}", enc)),
            None::<&()>,
        )
        .await
    }

    pub async fn create_tsigkey(&self, payload: &CreateTsigKeyRequest) -> AppResult<TsigKey> {
        self.send_json(Method::POST, self.endpoint("/tsigkeys"), Some(payload))
            .await
    }

    pub async fn delete_tsigkey(&self, key_id: &str) -> AppResult<()> {
        let enc = encode_segment(key_id);
        self.send_empty(
            Method::DELETE,
            self.endpoint(&format!("/tsigkeys/{}", enc)),
            None::<&()>,
        )
        .await
    }

    pub async fn list_cryptokeys(&self, zone_id: &str) -> AppResult<Vec<Cryptokey>> {
        let enc = encode_segment(zone_id);
        self.send_json(
            Method::GET,
            self.endpoint(&format!("/zones/{}/cryptokeys", enc)),
            None::<&()>,
        )
        .await
    }

    pub async fn create_cryptokey(
        &self,
        zone_id: &str,
        payload: &CreateCryptokeyRequest,
    ) -> AppResult<Cryptokey> {
        let enc = encode_segment(zone_id);
        self.send_json(
            Method::POST,
            self.endpoint(&format!("/zones/{}/cryptokeys", enc)),
            Some(payload),
        )
        .await
    }

    pub async fn delete_cryptokey(&self, zone_id: &str, key_id: i64) -> AppResult<()> {
        let enc = encode_segment(zone_id);
        self.send_empty(
            Method::DELETE,
            self.endpoint(&format!("/zones/{}/cryptokeys/{}", enc, key_id)),
            None::<&()>,
        )
        .await
    }

    pub async fn search_data(
        &self,
        query: &str,
        max: u32,
        object_type: &str,
    ) -> AppResult<Vec<SearchResult>> {
        let q = url::form_urlencoded::byte_serialize(query.as_bytes()).collect::<String>();
        let ot = url::form_urlencoded::byte_serialize(object_type.as_bytes()).collect::<String>();
        let url = self.endpoint(&format!("/search-data?q={}&max={}&object_type={}", q, max, ot));
        self.send_json(Method::GET, url, None::<&()>).await
    }

    pub async fn get_statistics(&self) -> AppResult<Vec<StatisticItem>> {
        self.send_json(Method::GET, self.endpoint("/statistics"), None::<&()>)
            .await
    }

    pub async fn flush_cache(&self, domain: &str) -> AppResult<FlushCacheResult> {
        let d = url::form_urlencoded::byte_serialize(domain.as_bytes()).collect::<String>();
        let url = self.endpoint(&format!("/cache/flush?domain={}", d));
        self.send_json(Method::PUT, url, None::<&()>).await
    }
}

fn encode_segment(seg: &str) -> String {
    url::form_urlencoded::byte_serialize(seg.as_bytes()).collect()
}

async fn extract_pdns_error(resp: Response) -> AppError {
    let status = resp.status().as_u16();
    let text = resp.text().await.unwrap_or_default();
    let message = serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(String::from))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if text.is_empty() {
                format!("PowerDNS returned HTTP {}", status)
            } else {
                text
            }
        });
    AppError::PowerDns { status, message }
}
