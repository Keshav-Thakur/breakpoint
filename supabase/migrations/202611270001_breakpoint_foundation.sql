CREATE SCHEMA breakpoint_private;
REVOKE ALL ON SCHEMA breakpoint_private FROM PUBLIC, anon, authenticated;

CREATE TABLE breakpoint_private.schema_migrations (
  version text PRIMARY KEY,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE breakpoint_private.administrators (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE breakpoint_private.access_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_digest bytea NOT NULL UNIQUE CHECK (octet_length(key_digest) = 32),
  display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz
);

CREATE TABLE breakpoint_private.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  access_key_id uuid NOT NULL REFERENCES breakpoint_private.access_keys(id) ON DELETE CASCADE,
  token_digest bytea NOT NULL UNIQUE CHECK (octet_length(token_digest) = 32),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX sessions_access_key_id_idx ON breakpoint_private.sessions(access_key_id);

CREATE TABLE breakpoint_private.workspaces (
  access_key_id uuid NOT NULL REFERENCES breakpoint_private.access_keys(id) ON DELETE CASCADE,
  lab_id text NOT NULL CHECK (lab_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$'),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740991),
  document jsonb NOT NULL CHECK (jsonb_typeof(document) = 'object' AND octet_length(document::text) <= 1048576),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (access_key_id, lab_id)
);

ALTER TABLE breakpoint_private.schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE breakpoint_private.administrators ENABLE ROW LEVEL SECURITY;
ALTER TABLE breakpoint_private.access_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE breakpoint_private.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE breakpoint_private.workspaces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA breakpoint_private FROM PUBLIC, anon, authenticated;
