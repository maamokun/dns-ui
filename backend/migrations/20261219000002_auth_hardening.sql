-- Highest TOTP time step accepted per user, so a code is accepted at most once (RFC 6238 §5.2)
ALTER TABLE users ADD COLUMN mfa_last_step INTEGER;

-- TOTP secret awaiting confirmation; the live secret stays in force until mfa_confirm swaps it in
ALTER TABLE users ADD COLUMN mfa_pending_secret_enc TEXT;
