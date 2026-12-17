use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    /// Generic authentication failure (OWASP: prevents user enumeration & lockout oracle)
    #[error("Invalid username or password.")]
    InvalidCredentials,

    #[error("Authentication required.")]
    Unauthorized,

    #[error("Recent re-authentication is required for this sensitive action.")]
    ReauthRequired,

    #[error("Invalid or missing CSRF token.")]
    InvalidCsrf,

    #[error("Insufficient permissions.")]
    Forbidden,

    #[error("Too many requests. Please wait before trying again.")]
    TooManyRequests,

    #[error("{0}")]
    BadRequest(String),

    #[error("{0}")]
    NotFound(String),

    #[error("{0}")]
    Conflict(String),

    #[error("Upstream PowerDNS error ({status}): {message}")]
    PowerDns { status: u16, message: String },

    #[error("DNS transfer failed: {0}")]
    DnsTransfer(String),

    #[error("Database error: {0}")]
    Database(#[from] sqlx::Error),

    #[error("Internal server error")]
    Internal(#[from] anyhow::Error),
}

#[derive(Serialize)]
struct ErrorBody {
    error: String,
    code: &'static str,
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let (status, code, message) = match &self {
            AppError::InvalidCredentials => (
                StatusCode::UNAUTHORIZED,
                "INVALID_CREDENTIALS",
                "Invalid username or password.".to_string(),
            ),
            AppError::Unauthorized => (
                StatusCode::UNAUTHORIZED,
                "UNAUTHORIZED",
                "Authentication required.".to_string(),
            ),
            AppError::ReauthRequired => (
                StatusCode::FORBIDDEN,
                "REAUTH_REQUIRED",
                self.to_string(),
            ),
            AppError::InvalidCsrf => (StatusCode::FORBIDDEN, "INVALID_CSRF", self.to_string()),
            AppError::Forbidden => (StatusCode::FORBIDDEN, "FORBIDDEN", self.to_string()),
            AppError::TooManyRequests => (
                StatusCode::TOO_MANY_REQUESTS,
                "TOO_MANY_REQUESTS",
                self.to_string(),
            ),
            AppError::BadRequest(msg) => (StatusCode::BAD_REQUEST, "BAD_REQUEST", msg.clone()),
            AppError::NotFound(msg) => (StatusCode::NOT_FOUND, "NOT_FOUND", msg.clone()),
            AppError::Conflict(msg) => (StatusCode::CONFLICT, "CONFLICT", msg.clone()),
            AppError::PowerDns { status, message } => {
                let http_status = StatusCode::from_u16(*status)
                    .ok()
                    .filter(|s| s.is_client_error() || s.is_server_error())
                    .unwrap_or(StatusCode::BAD_GATEWAY);
                (http_status, "PDNS_ERROR", message.clone())
            }
            AppError::DnsTransfer(msg) => (StatusCode::BAD_GATEWAY, "DNS_TRANSFER_ERROR", msg.clone()),
            AppError::Database(err) => {
                tracing::error!(error = %err, "Database error");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "INTERNAL_ERROR",
                    "An internal server error occurred.".to_string(),
                )
            }
            AppError::Internal(err) => {
                tracing::error!(error = %err, "Internal server error");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "INTERNAL_ERROR",
                    "An internal server error occurred.".to_string(),
                )
            }
        };

        (status, Json(ErrorBody { error: message, code })).into_response()
    }
}

pub type AppResult<T> = Result<T, AppError>;
