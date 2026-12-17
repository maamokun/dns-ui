use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use anyhow::{anyhow, Context};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use rand::{rngs::OsRng, RngCore};

/// Encrypts sensitive secrets (PowerDNS API keys, TOTP secrets) at rest using AES-256-GCM.
/// Format: base64(12-byte nonce || ciphertext || 16-byte tag)
pub fn encrypt_secret(key: &[u8; 32], plaintext: &str) -> anyhow::Result<String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| anyhow!("invalid AES key"))?;
    let mut nonce_bytes = [0u8; 12];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_bytes())
        .map_err(|_| anyhow!("AES-GCM encryption failed"))?;

    let mut combined = Vec::with_capacity(12 + ciphertext.len());
    combined.extend_from_slice(&nonce_bytes);
    combined.extend_from_slice(&ciphertext);
    Ok(STANDARD.encode(combined))
}

pub fn decrypt_secret(key: &[u8; 32], encoded: &str) -> anyhow::Result<String> {
    let bytes = STANDARD
        .decode(encoded)
        .context("invalid base64 ciphertext")?;
    if bytes.len() < 12 + 16 {
        return Err(anyhow!("ciphertext too short"));
    }
    let (nonce_bytes, ciphertext) = bytes.split_at(12);
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| anyhow!("invalid AES key"))?;
    let plaintext = cipher
        .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
        .map_err(|_| anyhow!("AES-GCM decryption failed"))?;
    String::from_utf8(plaintext).context("decrypted secret is not valid UTF-8")
}
