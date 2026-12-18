//! Regression tests for authentication and session hardening.

use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{header, Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use pdns_web_backend::{
    auth::middleware::IpRateLimiter, build_router, config::AppConfig, db, AppState,
};
use serde_json::{json, Value};
use std::{net::SocketAddr, sync::Arc};
use tower::ServiceExt;

const PASSWORD: &str = "cobalt glacier lantern 2026";

async fn setup_app(tweak: impl FnOnce(&mut AppConfig)) -> (Router, AppState) {
    let pool = db::init_pool("sqlite::memory:").await.unwrap();
    let mut config = AppConfig {
        database_url: "sqlite::memory:".to_string(),
        bind_addr: "127.0.0.1:0".to_string(),
        cookie_secure: false,
        encryption_key: [0x42; 32],
        session_idle_timeout_secs: 1800,
        session_absolute_timeout_secs: 28800,
        session_renewal_interval_secs: 900,
        reauth_window_secs: 300,
        allowed_origin: "http://localhost:5173".to_string(),
        trusted_proxies: vec![],
    };
    tweak(&mut config);
    let state = AppState {
        pool,
        config: Arc::new(config),
        rate_limiter: IpRateLimiter::default(),
    };
    (build_router(state.clone()), state)
}

async fn read_json(resp: axum::response::Response) -> Value {
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap_or(json!({}))
}

fn post_json(uri: &str) -> axum::http::request::Builder {
    Request::post(uri).header(header::CONTENT_TYPE, "application/json")
}

async fn send(app: &Router, req: Request<Body>) -> axum::response::Response {
    app.clone().oneshot(req).await.unwrap()
}

async fn login_audit_ip(state: &AppState) -> String {
    sqlx::query_scalar("SELECT ip_address FROM audit_logs WHERE event_type = 'login_failed' ORDER BY created_at DESC LIMIT 1")
        .fetch_one(&state.pool)
        .await
        .unwrap()
}

fn login_from(peer: &str, forwarded_for: &str) -> Request<Body> {
    let peer: SocketAddr = peer.parse().unwrap();
    post_json("/api/auth/login")
        .header("x-forwarded-for", forwarded_for)
        .extension(ConnectInfo(peer))
        .body(Body::from(
            json!({ "username": "nobody", "password": "wrong-password-12345" }).to_string(),
        ))
        .unwrap()
}

// A4: a client that talks to the backend directly cannot choose its own IP via X-Forwarded-For.
#[tokio::test]
async fn test_client_ip_ignores_forwarded_for_from_untrusted_peer() {
    let (app, state) = setup_app(|_| {}).await;
    let resp = send(&app, login_from("203.0.113.9:40000", "1.2.3.4")).await;
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(login_audit_ip(&state).await, "203.0.113.9");
}

// A4: behind a trusted proxy, the client is the rightmost hop that is not a trusted proxy.
#[tokio::test]
async fn test_client_ip_from_trusted_proxy_uses_rightmost_untrusted_hop() {
    let (app, state) =
        setup_app(|c| c.trusted_proxies = vec!["10.0.0.0/8".parse().unwrap()]).await;
    let resp = send(
        &app,
        login_from("10.0.0.5:40000", "6.6.6.6, 198.51.100.7, 10.0.0.9"),
    )
    .await;
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(login_audit_ip(&state).await, "198.51.100.7");
}

fn setup_request(username: &str) -> Request<Body> {
    post_json("/api/auth/setup")
        .body(Body::from(
            json!({ "username": username, "password": PASSWORD }).to_string(),
        ))
        .unwrap()
}

// A10: two racing setup requests must not both create an admin.
#[tokio::test]
async fn test_concurrent_initial_setup_creates_one_admin() {
    let (app, state) = setup_app(|_| {}).await;
    let (a, b) = tokio::join!(
        send(&app, setup_request("first-admin")),
        send(&app, setup_request("second-admin")),
    );
    let mut statuses = [a.status(), b.status()];
    statuses.sort();
    assert_eq!(statuses, [StatusCode::OK, StatusCode::FORBIDDEN]);
    let users: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&state.pool)
        .await
        .unwrap();
    assert_eq!(users, 1);
}

// A12: an oversized username gets the generic failure and never reaches the audit log.
#[tokio::test]
async fn test_login_rejects_oversized_username_without_logging_it() {
    let (app, state) = setup_app(|_| {}).await;
    let huge = "x".repeat(100_000);
    let resp = send(
        &app,
        post_json("/api/auth/login")
            .body(Body::from(
                json!({ "username": huge, "password": "wrong-password-12345" }).to_string(),
            ))
            .unwrap(),
    )
    .await;
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(read_json(resp).await["code"], "INVALID_CREDENTIALS");
    let logged: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE length(username) > 254")
            .fetch_one(&state.pool)
            .await
            .unwrap();
    assert_eq!(logged, 0);
}
