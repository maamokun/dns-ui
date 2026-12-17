use axum::{
    extract::{Query, State},
    Json,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use uuid::Uuid;

use crate::{
    auth::middleware::AuthenticatedUser,
    error::{AppError, AppResult},
    AppState,
};

#[derive(Debug, Serialize)]
pub struct AuditLogEntry {
    pub id: String,
    pub user_id: Option<String>,
    pub username: Option<String>,
    pub event_type: String,
    pub outcome: String,
    pub ip_address: String,
    pub user_agent: String,
    pub resource: Option<String>,
    pub details_json: Option<String>,
    pub created_at: String,
}

#[allow(clippy::too_many_arguments)]
pub async fn record_event(
    pool: &SqlitePool,
    user_id: Option<&str>,
    username: Option<&str>,
    event_type: &str,
    outcome: &str,
    ip_address: &str,
    user_agent: &str,
    resource: Option<&str>,
    details: Option<serde_json::Value>,
) {
    let id = Uuid::new_v4().to_string();
    let now = Utc::now().to_rfc3339();
    let details_json = details.map(|d| d.to_string());

    tracing::info!(
        audit_id = %id,
        user_id = ?user_id,
        username = ?username,
        event_type = %event_type,
        outcome = %outcome,
        ip = %ip_address,
        resource = ?resource,
        "security_audit"
    );

    if let Err(err) = sqlx::query!(
        r#"
        INSERT INTO audit_logs (
            id, user_id, username, event_type, outcome,
            ip_address, user_agent, resource, details_json, created_at
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
        "#,
        id,
        user_id,
        username,
        event_type,
        outcome,
        ip_address,
        user_agent,
        resource,
        details_json,
        now
    )
    .execute(pool)
    .await
    {
        tracing::error!(error = %err, "Failed to persist audit log entry");
    }
}

#[derive(Debug, Deserialize)]
pub struct AuditQuery {
    pub limit: Option<i64>,
    pub event_type: Option<String>,
}

pub async fn list_audit_logs(
    State(state): State<AppState>,
    auth: AuthenticatedUser,
    Query(query): Query<AuditQuery>,
) -> AppResult<Json<Vec<AuditLogEntry>>> {
    if auth.user.role != "admin" {
        return Err(AppError::Forbidden);
    }
    let limit = query.limit.unwrap_or(100).clamp(1, 500);

    let rows = if let Some(ev_type) = query.event_type.filter(|s| !s.trim().is_empty()) {
        sqlx::query_as!(
            AuditLogEntry,
            r#"
            SELECT id, user_id, username, event_type, outcome,
                   ip_address, user_agent, resource, details_json, created_at
            FROM audit_logs
            WHERE event_type = ?1
            ORDER BY created_at DESC
            LIMIT ?2
            "#,
            ev_type,
            limit
        )
        .fetch_all(&state.pool)
        .await?
    } else {
        sqlx::query_as!(
            AuditLogEntry,
            r#"
            SELECT id, user_id, username, event_type, outcome,
                   ip_address, user_agent, resource, details_json, created_at
            FROM audit_logs
            ORDER BY created_at DESC
            LIMIT ?1
            "#,
            limit
        )
        .fetch_all(&state.pool)
        .await?
    };

    Ok(Json(rows))
}
