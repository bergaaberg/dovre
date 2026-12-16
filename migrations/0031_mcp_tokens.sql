-- External local MCP client tokens (dovre#595): revocable tokens for local agents outside Dovre's own turns.
-- Only the SHA-256 of each token is kept; the token itself is shown once, when it's made.
CREATE TABLE IF NOT EXISTS mcp_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'read',
  hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS mcp_tokens_live ON mcp_tokens (revoked_at, id);
