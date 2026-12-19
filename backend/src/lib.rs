pub mod audit;
pub mod auth;
pub mod config;
pub mod crypto;
pub mod db;
pub mod dns_transfer;
pub mod error;
pub mod pdns;

use axum::{
    http::{header, HeaderValue, Method},
    middleware,
    routing::{delete, get, patch, post, put},
    Router,
};
use serve_dir_macro::serve_dir;
use sqlx::SqlitePool;
use std::sync::Arc;
use tower_http::{cors::CorsLayer, limit::RequestBodyLimitLayer, trace::TraceLayer};

use crate::{
    auth::middleware::{security_headers_middleware, IpRateLimiter},
    config::AppConfig,
};

#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub config: Arc<AppConfig>,
    pub rate_limiter: IpRateLimiter,
}

pub fn build_router(state: AppState) -> Router {
    let allowed_origin = state
        .config
        .allowed_origin
        .parse::<HeaderValue>()
        .unwrap_or_else(|_| HeaderValue::from_static("http://localhost:5173"));

    let cors = CorsLayer::new()
        .allow_origin(allowed_origin)
        .allow_credentials(true)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::CONTENT_TYPE,
            header::HeaderName::from_static("x-csrf-token"),
        ]);

    let api = Router::new()
        // Health
        .route("/health", get(|| async { axum::Json(serde_json::json!({ "status": "ok" })) }))
        // OWASP Auth & Session Management
        .route("/auth/status", get(auth::handlers::auth_status))
        .route("/auth/setup", post(auth::handlers::setup_initial_admin))
        .route("/auth/login", post(auth::handlers::login))
        .route("/auth/mfa/verify", post(auth::handlers::verify_mfa_login))
        .route("/auth/logout", post(auth::handlers::logout))
        .route("/auth/me", get(auth::handlers::me))
        .route("/auth/reauth", post(auth::handlers::reauthenticate))
        .route("/auth/change-password", post(auth::handlers::change_password))
        .route("/auth/sessions", get(auth::handlers::list_sessions))
        .route("/auth/sessions/revoke-others", post(auth::handlers::revoke_other_sessions))
        .route("/auth/sessions/{session_id}", delete(auth::handlers::revoke_session))
        .route("/auth/mfa/enroll", post(auth::handlers::mfa_enroll))
        .route("/auth/mfa/confirm", post(auth::handlers::mfa_confirm))
        .route("/auth/mfa/disable", post(auth::handlers::mfa_disable))
        // Users (admin)
        .route("/users", get(auth::handlers::list_users).post(auth::handlers::create_user))
        .route("/users/{user_id}", delete(auth::handlers::delete_user))
        // Audit logs (admin)
        .route("/audit-logs", get(audit::list_audit_logs))
        // PowerDNS server configurations
        .route("/servers", get(pdns::handlers::list_servers).post(pdns::handlers::create_server))
        .route(
            "/servers/{server_id}",
            put(pdns::handlers::update_server).delete(pdns::handlers::delete_server),
        )
        // PowerDNS Authoritative Server API v1 proxy
        .route("/servers/{server_id}/info", get(pdns::handlers::get_server_info))
        .route("/servers/{server_id}/stats", get(pdns::handlers::get_server_stats))
        .route("/servers/{server_id}/search", get(pdns::handlers::search_server))
        .route("/servers/{server_id}/cache/flush", put(pdns::handlers::flush_cache))
        .route(
            "/zones/parse-bind",
            post(pdns::handlers::parse_bind_preview),
        )
        .route(
            "/servers/{server_id}/zones",
            get(pdns::handlers::list_zones).post(pdns::handlers::create_zone),
        )
        .route(
            "/servers/{server_id}/zones/import-bind",
            post(pdns::handlers::create_zone_from_bind),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}",
            get(pdns::handlers::get_zone)
                .put(pdns::handlers::update_zone)
                .delete(pdns::handlers::delete_zone),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}/import-bind",
            post(pdns::handlers::import_bind_into_zone),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}/rrsets",
            patch(pdns::handlers::patch_zone_rrsets),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}/notify",
            put(pdns::handlers::notify_zone),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}/axfr-retrieve",
            put(pdns::handlers::axfr_retrieve_zone),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}/rectify",
            put(pdns::handlers::rectify_zone),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}/export",
            get(pdns::handlers::export_zone),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}/metadata",
            get(pdns::handlers::list_zone_metadata),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}/metadata/{kind}",
            put(pdns::handlers::set_zone_metadata).delete(pdns::handlers::delete_zone_metadata),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}/cryptokeys",
            get(pdns::handlers::list_cryptokeys).post(pdns::handlers::create_cryptokey),
        )
        .route(
            "/servers/{server_id}/zones/{zone_id}/cryptokeys/{key_id}",
            delete(pdns::handlers::delete_cryptokey),
        )
        .route(
            "/servers/{server_id}/tsigkeys",
            get(pdns::handlers::list_tsigkeys).post(pdns::handlers::create_tsigkey),
        )
        .route(
            "/servers/{server_id}/tsigkeys/{key_id}",
            get(pdns::handlers::get_tsigkey).delete(pdns::handlers::delete_tsigkey),
        )
        // Transfer Policy Groups (bulk PowerDNS v5.1.x AXFR/IXFR/NOTIFY/TSIG management)
        .route(
            "/servers/{server_id}/transfer-policy-groups",
            get(pdns::policy_groups::list_transfer_policy_groups)
                .post(pdns::policy_groups::create_transfer_policy_group),
        )
        .route(
            "/servers/{server_id}/transfer-policy-groups/{group_id}",
            put(pdns::policy_groups::update_transfer_policy_group)
                .delete(pdns::policy_groups::delete_transfer_policy_group),
        )
        .route(
            "/servers/{server_id}/transfer-policy-groups/{group_id}/apply",
            post(pdns::policy_groups::apply_transfer_policy_group),
        )
        .route(
            "/servers/{server_id}/transfer-policy-groups/{group_id}/zones/{zone_id}",
            delete(pdns::policy_groups::remove_zone_from_transfer_policy_group),
        )
        // AXFR / IXFR Zone Transfers
        .route("/transfers/axfr", post(dns_transfer::handlers::run_axfr))
        .route("/transfers/ixfr", post(dns_transfer::handlers::run_ixfr))
        .route("/transfers", get(dns_transfer::handlers::list_transfers))
        .route(
            "/transfers/{transfer_id}",
            get(dns_transfer::handlers::get_transfer_detail)
                .delete(dns_transfer::handlers::delete_transfer),
        );

    Router::new()
        .nest("/api", api)
        .merge(serve_dir!("/", "../frontend/dist"))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            security_headers_middleware,
        ))
        .layer(RequestBodyLimitLayer::new(10 * 1024 * 1024)) // 10 MiB max payload (supports large zone file imports)
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
