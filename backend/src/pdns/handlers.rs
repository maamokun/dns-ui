use axum::{
    extract::{Path, Query, State},
    Json,
};
use chrono::Utc;
use serde::Deserialize;
use uuid::Uuid;

use crate::{
    audit,
    auth::middleware::AuthenticatedUser,
    crypto,
    error::{AppError, AppResult},
    pdns::{client::PdnsClient, models::*},
    AppState,
};

pub async fn resolve_pdns_client(
    state: &AppState,
    server_config_id: &str,
) -> AppResult<(PdnsServerDto, PdnsClient)> {
    let row = sqlx::query!(
        r#"
        SELECT id, name, api_url, api_key_enc, server_id, dns_host, dns_port, is_default,
               created_at, updated_at
        FROM pdns_servers
        WHERE id = ?1
        "#,
        server_config_id
    )
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound("PowerDNS server configuration not found.".to_string()))?;

    let api_key = crypto::decrypt_secret(&state.config.encryption_key, &row.api_key_enc)?;
    let client = PdnsClient::new(&row.api_url, &api_key, &row.server_id)?;

    let dto = PdnsServerDto {
        id: row.id,
        name: row.name,
        api_url: row.api_url,
        server_id: row.server_id,
        dns_host: row.dns_host,
        dns_port: row.dns_port,
        is_default: row.is_default,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };

    Ok((dto, client))
}

// --- PowerDNS Server Config CRUD (stored in SQLite via sqlx::query! / sqlx::query_as!) ---

pub async fn list_servers(
    State(state): State<AppState>,
    _auth: AuthenticatedUser,
) -> AppResult<Json<Vec<PdnsServerDto>>> {
    let rows = sqlx::query_as!(
        PdnsServerDto,
        r#"
        SELECT id, name, api_url, server_id, dns_host, dns_port, is_default, created_at, updated_at
        FROM pdns_servers
        ORDER BY is_default DESC, name ASC
        "#
    )
    .fetch_all(&state.pool)
    .await?;

    Ok(Json(rows))
}

pub async fn create_server(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Json(req): Json<CreatePdnsServerRequest>,
) -> AppResult<Json<PdnsServerDto>> {
    auth.require_role_at_least("admin")?;
    auth.require_recent_reauth(state.config.reauth_window_secs)?;

    let name = req.name.trim().to_string();
    let api_url = req.api_url.trim().trim_end_matches('/').to_string();
    let api_key = req.api_key.trim().to_string();
    if name.is_empty() || api_url.is_empty() || api_key.is_empty() {
        return Err(AppError::BadRequest(
            "Name, API URL, and API Key are required.".to_string(),
        ));
    }

    let parsed_url = url::Url::parse(&api_url)
        .map_err(|_| AppError::BadRequest("Invalid API URL format.".to_string()))?;
    if !matches!(parsed_url.scheme(), "http" | "https") {
        return Err(AppError::BadRequest(
            "API URL must use http or https.".to_string(),
        ));
    }

    let server_id = req
        .server_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "localhost".to_string());

    let dns_host = req
        .dns_host
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| parsed_url.host_str().map(String::from))
        .unwrap_or_else(|| "127.0.0.1".to_string());

    let dns_port = req.dns_port.unwrap_or(53).clamp(1, 65535);
    let is_default = req.is_default.unwrap_or(false);

    let api_key_enc = crypto::encrypt_secret(&state.config.encryption_key, &api_key)?;
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();

    if is_default {
        sqlx::query!("UPDATE pdns_servers SET is_default = 0")
            .execute(&state.pool)
            .await?;
    }

    let res = sqlx::query!(
        r#"
        INSERT INTO pdns_servers (
            id, name, api_url, api_key_enc, server_id, dns_host, dns_port,
            is_default, created_at, updated_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
        "#,
        id,
        name,
        api_url,
        api_key_enc,
        server_id,
        dns_host,
        dns_port,
        is_default,
        now,
        now
    )
    .execute(&state.pool)
    .await;

    if let Err(err) = res {
        if err.to_string().contains("UNIQUE") {
            return Err(AppError::Conflict(
                "A PowerDNS server with that name already exists.".to_string(),
            ));
        }
        return Err(err.into());
    }

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "pdns_server_created",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&id),
        Some(serde_json::json!({ "name": name, "api_url": api_url, "dns_host": dns_host, "dns_port": dns_port })),
    )
    .await;

    Ok(Json(PdnsServerDto {
        id,
        name,
        api_url,
        server_id,
        dns_host,
        dns_port,
        is_default,
        created_at: now.clone(),
        updated_at: now,
    }))
}

pub async fn update_server(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path(id): Path<String>,
    Json(req): Json<UpdatePdnsServerRequest>,
) -> AppResult<Json<PdnsServerDto>> {
    auth.require_role_at_least("admin")?;
    auth.require_recent_reauth(state.config.reauth_window_secs)?;

    let existing = sqlx::query!(
        r#"
        SELECT id, name, api_url, api_key_enc, server_id, dns_host, dns_port, is_default, created_at
        FROM pdns_servers
        WHERE id = ?1
        "#,
        id
    )
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound("PowerDNS server not found.".to_string()))?;

    let name = req
        .name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(existing.name);
    let api_url = req
        .api_url
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(existing.api_url);
    let api_key_enc = match req.api_key.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(new_key) => crypto::encrypt_secret(&state.config.encryption_key, &new_key)?,
        None => existing.api_key_enc,
    };
    let server_id = req
        .server_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(existing.server_id);
    let dns_host = req
        .dns_host
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(existing.dns_host);
    let dns_port = req
        .dns_port
        .map(|p| p.clamp(1, 65535))
        .unwrap_or(existing.dns_port);
    let is_default = req.is_default.unwrap_or(existing.is_default);
    let now = Utc::now().to_rfc3339();

    if is_default {
        sqlx::query!("UPDATE pdns_servers SET is_default = 0")
            .execute(&state.pool)
            .await?;
    }

    sqlx::query!(
        r#"
        UPDATE pdns_servers
        SET name = ?1, api_url = ?2, api_key_enc = ?3, server_id = ?4,
            dns_host = ?5, dns_port = ?6, is_default = ?7, updated_at = ?8
        WHERE id = ?9
        "#,
        name,
        api_url,
        api_key_enc,
        server_id,
        dns_host,
        dns_port,
        is_default,
        now,
        id
    )
    .execute(&state.pool)
    .await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "pdns_server_updated",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&id),
        Some(serde_json::json!({ "name": name })),
    )
    .await;

    Ok(Json(PdnsServerDto {
        id,
        name,
        api_url,
        server_id,
        dns_host,
        dns_port,
        is_default,
        created_at: existing.created_at,
        updated_at: now,
    }))
}

pub async fn delete_server(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    auth.require_role_at_least("admin")?;
    auth.require_recent_reauth(state.config.reauth_window_secs)?;

    let res = sqlx::query!("DELETE FROM pdns_servers WHERE id = ?1", id)
        .execute(&state.pool)
        .await?;
    if res.rows_affected() == 0 {
        return Err(AppError::NotFound("PowerDNS server not found.".to_string()));
    }

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "pdns_server_deleted",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&id),
        None,
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

// --- PowerDNS Authoritative API Proxy Endpoints ---

pub async fn get_server_info(
    State(state): State<AppState>,
    _auth: AuthenticatedUser,
    Path(server_id): Path<String>,
) -> AppResult<Json<PdnsServerInfo>> {
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    Ok(Json(client.get_server_info().await?))
}

pub async fn get_server_stats(
    State(state): State<AppState>,
    _auth: AuthenticatedUser,
    Path(server_id): Path<String>,
) -> AppResult<Json<Vec<StatisticItem>>> {
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    Ok(Json(client.get_statistics().await?))
}

#[derive(Deserialize)]
pub struct SearchQuery {
    pub q: String,
    pub max: Option<u32>,
    pub object_type: Option<String>,
}

pub async fn search_server(
    State(state): State<AppState>,
    _auth: AuthenticatedUser,
    Path(server_id): Path<String>,
    Query(query): Query<SearchQuery>,
) -> AppResult<Json<Vec<SearchResult>>> {
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let max = query.max.unwrap_or(100).clamp(1, 500);
    let obj_type = query.object_type.as_deref().unwrap_or("all");
    Ok(Json(client.search_data(&query.q, max, obj_type).await?))
}

#[derive(Deserialize)]
pub struct FlushCacheRequest {
    pub domain: String,
}

pub async fn flush_cache(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path(server_id): Path<String>,
    Json(req): Json<FlushCacheRequest>,
) -> AppResult<Json<FlushCacheResult>> {
    auth.require_role_at_least("operator")?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let res = client.flush_cache(req.domain.trim()).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "pdns_cache_flush",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&req.domain),
        None,
    )
    .await;

    Ok(Json(res))
}

pub async fn list_zones(
    State(state): State<AppState>,
    _auth: AuthenticatedUser,
    Path(server_id): Path<String>,
) -> AppResult<Json<Vec<Zone>>> {
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    Ok(Json(client.list_zones().await?))
}

pub async fn get_zone(
    State(state): State<AppState>,
    _auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
) -> AppResult<Json<Zone>> {
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    Ok(Json(client.get_zone(&zone_id).await?))
}

pub async fn create_zone(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path(server_id): Path<String>,
    Json(mut req): Json<CreateZoneRequest>,
) -> AppResult<Json<Zone>> {
    auth.require_role_at_least("operator")?;

    // Normalize canonical DNS zone name (trailing dot required by PowerDNS API)
    if !req.name.ends_with('.') {
        req.name.push('.');
    }
    for ns in &mut req.nameservers {
        if !ns.ends_with('.') {
            ns.push('.');
        }
    }

    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let zone = client.create_zone(&req).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "zone_created",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&zone.name),
        Some(serde_json::json!({ "kind": zone.kind, "server_id": server_id })),
    )
    .await;

    Ok(Json(zone))
}

pub async fn delete_zone(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
) -> AppResult<Json<serde_json::Value>> {
    auth.require_role_at_least("operator")?;
    // Sensitive destructive operation: require recent re-authentication per OWASP
    auth.require_recent_reauth(state.config.reauth_window_secs)?;

    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    client.delete_zone(&zone_id).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "zone_deleted",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&zone_id),
        Some(serde_json::json!({ "server_id": server_id })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn patch_zone_rrsets(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
    Json(mut req): Json<ZonePatchRequest>,
) -> AppResult<Json<serde_json::Value>> {
    auth.require_role_at_least("operator")?;

    for rr in &mut req.rrsets {
        if !rr.name.ends_with('.') {
            rr.name.push('.');
        }
    }

    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    client.patch_zone(&zone_id, &req).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "rrsets_patched",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&zone_id),
        Some(serde_json::json!({
            "server_id": server_id,
            "rrsets": req.rrsets.iter().map(|r| format!("{} {} ({})", r.name, r.rtype, r.changetype.as_deref().unwrap_or("REPLACE"))).collect::<Vec<_>>()
        })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn notify_zone(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
) -> AppResult<Json<ActionResult>> {
    auth.require_role_at_least("operator")?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let res = client.notify_zone(&zone_id).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "zone_notify",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&zone_id),
        None,
    )
    .await;

    Ok(Json(res))
}

pub async fn axfr_retrieve_zone(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
) -> AppResult<Json<ActionResult>> {
    auth.require_role_at_least("operator")?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let res = client.axfr_retrieve(&zone_id).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "zone_axfr_retrieve",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&zone_id),
        None,
    )
    .await;

    Ok(Json(res))
}

pub async fn rectify_zone(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
) -> AppResult<Json<ActionResult>> {
    auth.require_role_at_least("operator")?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let res = client.rectify_zone(&zone_id).await?;
    Ok(Json(res))
}

pub async fn export_zone(
    State(state): State<AppState>,
    _auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
) -> AppResult<Json<serde_json::Value>> {
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let bind_text = client.export_zone(&zone_id).await?;
    Ok(Json(serde_json::json!({ "zone": bind_text })))
}

pub async fn update_zone(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
    Json(req): Json<UpdateZoneRequest>,
) -> AppResult<Json<serde_json::Value>> {
    auth.require_role_at_least("operator")?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    client.update_zone(&zone_id, &req).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "zone_updated",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&zone_id),
        Some(serde_json::json!({
            "server_id": server_id,
            "master_tsig_key_ids": req.master_tsig_key_ids,
            "slave_tsig_key_ids": req.slave_tsig_key_ids,
            "kind": req.kind,
        })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn list_zone_metadata(
    State(state): State<AppState>,
    _auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
) -> AppResult<Json<Vec<ZoneMetadata>>> {
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    Ok(Json(client.list_metadata(&zone_id).await?))
}

pub async fn set_zone_metadata(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id, kind)): Path<(String, String, String)>,
    Json(req): Json<UpdateMetadataRequest>,
) -> AppResult<Json<ZoneMetadata>> {
    auth.require_role_at_least("operator")?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let updated = client.set_metadata(&zone_id, &kind, req.metadata.clone()).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "zone_metadata_updated",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&zone_id),
        Some(serde_json::json!({ "kind": kind, "values": req.metadata })),
    )
    .await;

    Ok(Json(updated))
}

pub async fn delete_zone_metadata(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id, kind)): Path<(String, String, String)>,
) -> AppResult<Json<serde_json::Value>> {
    auth.require_role_at_least("operator")?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    client.delete_metadata(&zone_id, &kind).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "zone_metadata_deleted",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&zone_id),
        Some(serde_json::json!({ "kind": kind })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn list_tsigkeys(
    State(state): State<AppState>,
    _auth: AuthenticatedUser,
    Path(server_id): Path<String>,
) -> AppResult<Json<Vec<TsigKey>>> {
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    Ok(Json(client.list_tsigkeys().await?))
}

pub async fn get_tsigkey(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, key_id)): Path<(String, String)>,
) -> AppResult<Json<TsigKey>> {
    auth.require_role_at_least("operator")?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let key = client.get_tsigkey(&key_id).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "tsigkey_viewed",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&key.name),
        Some(serde_json::json!({ "algorithm": key.algorithm })),
    )
    .await;

    Ok(Json(key))
}

pub async fn create_tsigkey(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path(server_id): Path<String>,
    Json(mut req): Json<CreateTsigKeyRequest>,
) -> AppResult<Json<TsigKey>> {
    auth.require_role_at_least("operator")?;
    if !req.name.ends_with('.') {
        req.name.push('.');
    }
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let mut created = client.create_tsigkey(&req).await?;

    // Ensure the generated Base64 secret is populated even if PowerDNS omits it on POST
    if created.key.as_deref().unwrap_or("").trim().is_empty() {
        let lookup_id = created.id.as_deref().unwrap_or(&created.name);
        if let Ok(full) = client.get_tsigkey(lookup_id).await {
            created = full;
        }
    }

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "tsigkey_created",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&created.name),
        Some(serde_json::json!({ "algorithm": created.algorithm })),
    )
    .await;

    Ok(Json(created))
}

pub async fn delete_tsigkey(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, key_id)): Path<(String, String)>,
) -> AppResult<Json<serde_json::Value>> {
    auth.require_role_at_least("operator")?;
    auth.require_recent_reauth(state.config.reauth_window_secs)?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    client.delete_tsigkey(&key_id).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "tsigkey_deleted",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&key_id),
        None,
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn list_cryptokeys(
    State(state): State<AppState>,
    _auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
) -> AppResult<Json<Vec<Cryptokey>>> {
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    Ok(Json(client.list_cryptokeys(&zone_id).await?))
}

pub async fn create_cryptokey(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
    Json(req): Json<CreateCryptokeyRequest>,
) -> AppResult<Json<Cryptokey>> {
    auth.require_role_at_least("operator")?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let key = client.create_cryptokey(&zone_id, &req).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "cryptokey_created",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&zone_id),
        Some(serde_json::json!({ "key_id": key.id, "keytype": key.keytype })),
    )
    .await;

    Ok(Json(key))
}

pub async fn delete_cryptokey(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id, key_id)): Path<(String, String, i64)>,
) -> AppResult<Json<serde_json::Value>> {
    auth.require_role_at_least("operator")?;
    auth.require_recent_reauth(state.config.reauth_window_secs)?;
    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    client.delete_cryptokey(&zone_id, key_id).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "cryptokey_deleted",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&zone_id),
        Some(serde_json::json!({ "key_id": key_id })),
    )
    .await;

    Ok(Json(serde_json::json!({ "ok": true })))
}

// --- BIND Zone File Parse & Import ---

#[derive(Deserialize)]
pub struct ParseBindRequest {
    pub content: String,
    pub zone_name: Option<String>,
}

pub async fn parse_bind_preview(
    _auth: AuthenticatedUser,
    Json(req): Json<ParseBindRequest>,
) -> AppResult<Json<crate::pdns::zonefile::ParsedZoneFile>> {
    let parsed = crate::pdns::zonefile::parse_bind_zone_file(
        &req.content,
        req.zone_name.as_deref().filter(|s| !s.trim().is_empty()),
    )?;
    Ok(Json(parsed))
}

#[derive(Deserialize)]
pub struct CreateZoneFromBindRequest {
    pub content: String,
    pub zone_name: Option<String>,
    pub kind: Option<String>,
    pub soa_edit_api: Option<String>,
    pub account: Option<String>,
}

#[derive(serde::Serialize)]
pub struct ZoneBindImportResponse {
    pub zone: Zone,
    pub imported_rrsets: usize,
    pub imported_records: usize,
    pub warnings: Vec<String>,
}

/// Parses a BIND master zone file and creates a new zone with all imported RRsets on PowerDNS.
pub async fn create_zone_from_bind(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path(server_id): Path<String>,
    Json(req): Json<CreateZoneFromBindRequest>,
) -> AppResult<Json<ZoneBindImportResponse>> {
    auth.require_role_at_least("operator")?;

    let parsed = crate::pdns::zonefile::parse_bind_zone_file(
        &req.content,
        req.zone_name.as_deref().filter(|s| !s.trim().is_empty()),
    )?;

    let zone_name = parsed.origin.clone();
    let kind = req
        .kind
        .as_deref()
        .filter(|k| matches!(*k, "Master" | "Native"))
        .unwrap_or("Master")
        .to_string();

    // Ensure all RRsets belong to the target zone
    let zone_lower = zone_name.to_ascii_lowercase();
    let mut valid_rrsets = Vec::new();
    let mut warnings = parsed.warnings;

    for rr in parsed.rrsets {
        let rr_lower = rr.name.to_ascii_lowercase();
        if rr_lower == zone_lower || rr_lower.ends_with(&format!(".{}", zone_lower)) {
            valid_rrsets.push(rr);
        } else {
            warnings.push(format!(
                "Skipped out-of-zone record '{}' ({}) for zone '{}'.",
                rr.name, rr.rtype, zone_name
            ));
        }
    }

    if valid_rrsets.is_empty() {
        return Err(AppError::BadRequest(format!(
            "No records in the zone file belong to zone '{}'.",
            zone_name
        )));
    }

    // PowerDNS API v1 rule: if NS records are included in rrsets, nameservers must be empty []
    let has_apex_ns = valid_rrsets
        .iter()
        .any(|r| r.name.eq_ignore_ascii_case(&zone_name) && r.rtype == "NS");
    let nameservers = if has_apex_ns {
        vec![]
    } else {
        vec![format!("ns1.{}", zone_name)]
    };

    let imported_rrsets = valid_rrsets.len();
    let imported_records: usize = valid_rrsets.iter().map(|r| r.records.len()).sum();

    let create_req = CreateZoneRequest {
        name: zone_name.clone(),
        kind: kind.clone(),
        masters: vec![],
        nameservers,
        soa_edit_api: req.soa_edit_api.or_else(|| Some("DEFAULT".to_string())),
        account: req.account.filter(|a| !a.trim().is_empty()),
        dnssec: None,
        api_rectify: Some(true),
        rrsets: valid_rrsets,
    };

    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let created = client.create_zone(&create_req).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "zone_bind_created",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&created.name),
        Some(serde_json::json!({
            "server_id": server_id,
            "kind": kind,
            "rrsets": imported_rrsets,
            "records": imported_records
        })),
    )
    .await;

    Ok(Json(ZoneBindImportResponse {
        zone: created,
        imported_rrsets,
        imported_records,
        warnings,
    }))
}

#[derive(Deserialize)]
pub struct ImportBindIntoZoneRequest {
    pub content: String,
    /// "merge" (default: upsert matching RRsets) or "replace" (remove existing non-SOA RRsets not in file)
    pub mode: Option<String>,
    pub include_soa: Option<bool>,
}

/// Imports records from a BIND zone file into an existing PowerDNS zone.
pub async fn import_bind_into_zone(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Path((server_id, zone_id)): Path<(String, String)>,
    Json(req): Json<ImportBindIntoZoneRequest>,
) -> AppResult<Json<ZoneBindImportResponse>> {
    auth.require_role_at_least("operator")?;

    let mode = req.mode.as_deref().unwrap_or("merge");
    if !matches!(mode, "merge" | "replace") {
        return Err(AppError::BadRequest(
            "mode must be 'merge' or 'replace'.".to_string(),
        ));
    }

    // Destructive full-zone replacement requires recent OWASP re-authentication
    if mode == "replace" {
        auth.require_recent_reauth(state.config.reauth_window_secs)?;
    }

    let (_, client) = resolve_pdns_client(&state, &server_id).await?;
    let existing_zone = client.get_zone(&zone_id).await?;
    let canonical_zone = existing_zone.name.clone();

    let parsed = crate::pdns::zonefile::parse_bind_zone_file(&req.content, Some(&canonical_zone))?;
    let include_soa = req.include_soa.unwrap_or(false);

    let zone_lower = canonical_zone.to_ascii_lowercase();
    let mut warnings = parsed.warnings;
    let mut patch_rrsets: Vec<RRSet> = Vec::new();
    let mut imported_keys = std::collections::HashSet::new();

    for mut rr in parsed.rrsets {
        let rr_lower = rr.name.to_ascii_lowercase();
        if rr_lower != zone_lower && !rr_lower.ends_with(&format!(".{}", zone_lower)) {
            warnings.push(format!(
                "Skipped out-of-zone record '{}' ({}) for zone '{}'.",
                rr.name, rr.rtype, canonical_zone
            ));
            continue;
        }
        if rr.rtype == "SOA" && !include_soa {
            continue;
        }
        rr.changetype = Some("REPLACE".to_string());
        imported_keys.insert((rr_lower, rr.rtype.to_ascii_uppercase()));
        patch_rrsets.push(rr);
    }

    let imported_rrsets = patch_rrsets.len();
    let imported_records: usize = patch_rrsets.iter().map(|r| r.records.len()).sum();

    if mode == "replace" {
        for cur in &existing_zone.rrsets {
            if cur.rtype == "SOA" {
                continue;
            }
            let key = (
                cur.name.to_ascii_lowercase(),
                cur.rtype.to_ascii_uppercase(),
            );
            if !imported_keys.contains(&key) {
                patch_rrsets.push(RRSet {
                    name: cur.name.clone(),
                    rtype: cur.rtype.clone(),
                    ttl: None,
                    changetype: Some("DELETE".to_string()),
                    records: vec![],
                    comments: vec![],
                });
            }
        }
    }

    if patch_rrsets.is_empty() {
        return Err(AppError::BadRequest(
            "No applicable records were found to import for this zone.".to_string(),
        ));
    }

    client
        .patch_zone(&zone_id, &ZonePatchRequest { rrsets: patch_rrsets })
        .await?;

    let updated = client.get_zone(&zone_id).await?;

    audit::record_event(
        &state.pool,
        Some(&auth.user.id),
        Some(&auth.user.username),
        "zone_bind_imported",
        "success",
        &auth.ip_address,
        &auth.user_agent,
        Some(&canonical_zone),
        Some(serde_json::json!({
            "server_id": server_id,
            "mode": mode,
            "rrsets": imported_rrsets,
            "records": imported_records
        })),
    )
    .await;

    Ok(Json(ZoneBindImportResponse {
        zone: updated,
        imported_rrsets,
        imported_records,
        warnings,
    }))
}
