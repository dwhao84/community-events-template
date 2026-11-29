-- One-click deploys: built-in admin password login (used when Cloudflare Access is not configured)
-- and server-generated secrets, so the Deploy to Cloudflare form only asks for the first admin.
CREATE TABLE admin_accounts (email TEXT PRIMARY KEY, password_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0 CHECK (must_change IN (0,1)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE admin_sessions (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX admin_sessions_email ON admin_sessions(email);
-- Never exposed through any API: rate-limit salt, feedback signing key, first-admin password fingerprint, public site origin.
CREATE TABLE app_secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
