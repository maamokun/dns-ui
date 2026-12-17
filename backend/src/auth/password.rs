use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use std::sync::OnceLock;

use crate::error::AppError;

/// NIST SP 800-63B / OWASP Authentication Cheat Sheet limits:
/// - Min 15 chars when MFA is not enabled; min 8 chars when MFA is enabled.
/// - Max >= 64 chars (128 chars here to prevent long-password hashing DoS without silent truncation).
/// - All printable Unicode & whitespace characters allowed; no composition rules.
pub const MIN_PASSWORD_LEN_NO_MFA: usize = 15;
pub const MIN_PASSWORD_LEN_WITH_MFA: usize = 8;
pub const MAX_PASSWORD_LEN: usize = 128;

/// Representative blocklist of top breached / common passwords (lowercase normalized).
/// Per OWASP & NIST SP 800-63B, screen against common/breached passwords.
const COMMON_PASSWORDS: &[&str] = &[
    "password",
    "password1",
    "password123",
    "password1234",
    "password12345",
    "password123456",
    "12345678",
    "123456789",
    "1234567890",
    "123456789012345",
    "1234567890123456",
    "qwerty123",
    "qwertyuiop",
    "qwertyuiopasdfgh",
    "letmein",
    "letmein12345678",
    "welcome12345678",
    "admin123",
    "admin1234567890",
    "administrator",
    "powerdns",
    "powerdnsadmin",
    "powerdns12345678",
    "changeme12345678",
    "iloveyou12345678",
    "correcthorsebatterystaple",
    "aaaaaaaaaaaaaaaa",
    "0000000000000000",
    "1111111111111111",
    "passw0rd12345678",
    "trustno1trustno1",
];

fn argon2_instance() -> Argon2<'static> {
    // OWASP Password Storage Cheat Sheet recommendation for Argon2id:
    // m=19456 KiB (19 MiB), t=2 iterations, p=1 parallelism
    let params = Params::new(19_456, 2, 1, Some(32)).expect("valid Argon2id params");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

/// Precomputed dummy Argon2id hash used when the user does not exist so that
/// login verification takes the same CPU time as an existing account (mitigates
/// timing-based username enumeration per OWASP Authentication Cheat Sheet).
pub fn dummy_hash() -> &'static str {
    static DUMMY: OnceLock<String> = OnceLock::new();
    DUMMY.get_or_init(|| {
        hash_password("dummy-timing-equalizer-passphrase-for-owasp")
            .expect("dummy hash generation must succeed")
    })
}

/// Validates a new password against OWASP Authentication Cheat Sheet / NIST SP 800-63B rules.
pub fn validate_new_password(
    password: &str,
    username: Option<&str>,
    mfa_enabled: bool,
) -> Result<(), AppError> {
    let char_count = password.chars().count();
    let min_len = if mfa_enabled {
        MIN_PASSWORD_LEN_WITH_MFA
    } else {
        MIN_PASSWORD_LEN_NO_MFA
    };

    if char_count < min_len {
        return Err(AppError::BadRequest(format!(
            "Password must be at least {} characters long{}.",
            min_len,
            if mfa_enabled {
                ""
            } else {
                " (NIST SP 800-63B / OWASP guideline without MFA)"
            }
        )));
    }

    // Do NOT silently truncate passwords longer than maximum length (OWASP)
    if char_count > MAX_PASSWORD_LEN {
        return Err(AppError::BadRequest(format!(
            "Password must not exceed {} characters.",
            MAX_PASSWORD_LEN
        )));
    }

    if password.trim().is_empty() {
        return Err(AppError::BadRequest(
            "Password cannot consist solely of whitespace.".to_string(),
        ));
    }

    // Block single-character repetition (e.g. "aaaaaaaaaaaaaaa")
    if let Some(first) = password.chars().next() {
        if password.chars().all(|c| c == first) {
            return Err(AppError::BadRequest(
                "Password is too predictable (repeated single character).".to_string(),
            ));
        }
    }

    let normalized = password.to_lowercase();
    let compact: String = normalized.chars().filter(|c| !c.is_whitespace()).collect();
    if COMMON_PASSWORDS.contains(&normalized.as_str())
        || COMMON_PASSWORDS.contains(&compact.as_str())
    {
        return Err(AppError::BadRequest(
            "This password appears in a common/breached password blocklist. Please choose a unique passphrase.".to_string(),
        ));
    }

    if let Some(user) = username {
        let user_lower = user.trim().to_lowercase();
        if user_lower.len() >= 3 && normalized == user_lower {
            return Err(AppError::BadRequest(
                "Password must not be identical to your username.".to_string(),
            ));
        }
    }

    Ok(())
}

pub fn hash_password(password: &str) -> anyhow::Result<String> {
    if password.chars().count() > MAX_PASSWORD_LEN {
        anyhow::bail!("password exceeds maximum allowed length");
    }
    let salt = SaltString::generate(&mut OsRng);
    let hash = argon2_instance()
        .hash_password(password.as_bytes(), &salt)
        .map_err(|e| anyhow::anyhow!("Argon2id hashing error: {}", e))?
        .to_string();
    Ok(hash)
}

/// Constant-time Argon2id password verification with max-length DoS guard.
pub fn verify_password(password: &str, stored_hash: &str) -> bool {
    if password.chars().count() > MAX_PASSWORD_LEN {
        return false;
    }
    let Ok(parsed) = PasswordHash::new(stored_hash) else {
        return false;
    };
    argon2_instance()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

/// Runs verification in a blocking thread pool so Argon2id CPU work does not starve Tokio workers.
pub async fn verify_password_async(password: String, stored_hash: String) -> bool {
    tokio::task::spawn_blocking(move || verify_password(&password, &stored_hash))
        .await
        .unwrap_or(false)
}

pub async fn hash_password_async(password: String) -> anyhow::Result<String> {
    tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|e| anyhow::anyhow!("password hash task failed: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_owasp_password_policy() {
        // Too short without MFA
        assert!(validate_new_password("shortpass", Some("alice"), false).is_err());
        // Allowed with MFA enabled (>= 8 chars)
        assert!(validate_new_password("goodpass9", Some("alice"), true).is_ok());
        // Passphrase with spaces and Unicode allowed (no composition rules!)
        assert!(validate_new_password("blue mountain river 太陽", Some("alice"), false).is_ok());
        // Breached/common password blocked
        assert!(validate_new_password("correcthorsebatterystaple", Some("alice"), false).is_err());
        // Over max length rejected (not silently truncated)
        let too_long = "a".repeat(MAX_PASSWORD_LEN + 1);
        assert!(validate_new_password(&too_long, Some("alice"), false).is_err());
    }

    #[test]
    fn test_argon2id_roundtrip() {
        let hash = hash_password("ocean-breeze-quartz-lantern").unwrap();
        assert!(hash.starts_with("$argon2id$"));
        assert!(verify_password("ocean-breeze-quartz-lantern", &hash));
        assert!(!verify_password("wrong-passphrase-12345", &hash));
    }
}
