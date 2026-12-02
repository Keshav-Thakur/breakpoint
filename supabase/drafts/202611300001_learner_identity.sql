-- Draft only. Do not apply until learner auth and key replacement are ready.
-- Existing keys each become a distinct learner; display names are not identities.
LOCK TABLE breakpoint_private.access_keys, breakpoint_private.sessions,
  breakpoint_private.workspaces IN ACCESS EXCLUSIVE MODE;

CREATE TABLE breakpoint_private.learners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE breakpoint_private.learners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON breakpoint_private.learners FROM PUBLIC, anon, authenticated;

INSERT INTO breakpoint_private.learners (id, created_at)
  SELECT id, created_at FROM breakpoint_private.access_keys;

ALTER TABLE breakpoint_private.access_keys ADD COLUMN learner_id uuid;
UPDATE breakpoint_private.access_keys SET learner_id = id;
ALTER TABLE breakpoint_private.access_keys
  ALTER COLUMN learner_id SET NOT NULL,
  ADD CONSTRAINT access_keys_learner_id_fkey FOREIGN KEY (learner_id)
    REFERENCES breakpoint_private.learners(id);
CREATE INDEX access_keys_learner_id_idx ON breakpoint_private.access_keys(learner_id);
CREATE UNIQUE INDEX access_keys_one_unrevoked_per_learner_idx
  ON breakpoint_private.access_keys(learner_id) WHERE revoked_at IS NULL;

CREATE FUNCTION breakpoint_private.assign_new_learner()
RETURNS trigger LANGUAGE plpgsql SET search_path = ''
AS $$
BEGIN
  IF NEW.learner_id IS NULL THEN
    NEW.learner_id := NEW.id;
    INSERT INTO breakpoint_private.learners (id) VALUES (NEW.learner_id);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION breakpoint_private.assign_new_learner() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER access_keys_assign_learner BEFORE INSERT ON breakpoint_private.access_keys
  FOR EACH ROW EXECUTE FUNCTION breakpoint_private.assign_new_learner();

ALTER TABLE breakpoint_private.workspaces ADD COLUMN learner_id uuid;
UPDATE breakpoint_private.workspaces w SET learner_id = k.learner_id
  FROM breakpoint_private.access_keys k WHERE k.id = w.access_key_id;
ALTER TABLE breakpoint_private.workspaces
  ALTER COLUMN learner_id SET NOT NULL,
  ADD CONSTRAINT workspaces_learner_id_fkey FOREIGN KEY (learner_id)
    REFERENCES breakpoint_private.learners(id);
ALTER TABLE breakpoint_private.workspaces DROP CONSTRAINT workspaces_pkey;
ALTER TABLE breakpoint_private.workspaces DROP COLUMN access_key_id;
ALTER TABLE breakpoint_private.workspaces ADD PRIMARY KEY (learner_id, lab_id);

CREATE TABLE breakpoint_private.login_global_limit (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  bucket bigint NOT NULL,
  attempts integer NOT NULL CHECK (attempts BETWEEN 0 AND 10001)
);
CREATE TABLE breakpoint_private.login_client_limit (
  client_digest bytea PRIMARY KEY CHECK (octet_length(client_digest) = 32),
  bucket bigint NOT NULL,
  attempts integer NOT NULL CHECK (attempts BETWEEN 1 AND 11)
);
CREATE INDEX login_client_limit_bucket_idx ON breakpoint_private.login_client_limit(bucket);
ALTER TABLE breakpoint_private.login_global_limit ENABLE ROW LEVEL SECURITY;
ALTER TABLE breakpoint_private.login_client_limit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON breakpoint_private.login_global_limit, breakpoint_private.login_client_limit
  FROM PUBLIC, anon, authenticated;

-- Caller must commit both accepted and rejected attempts. Exceptions fail closed.
CREATE FUNCTION breakpoint_private.acquire_login_slot(p_client_digest bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  current_bucket bigint;
  previous_bucket bigint;
  global_attempts integer;
  client_attempts integer;
BEGIN
  IF p_client_digest IS NULL OR octet_length(p_client_digest) <> 32 THEN
    RAISE EXCEPTION 'Invalid client digest' USING ERRCODE = '22023';
  END IF;
  INSERT INTO breakpoint_private.login_global_limit (singleton, bucket, attempts)
    VALUES (true, 0, 0) ON CONFLICT (singleton) DO NOTHING;
  SELECT bucket INTO previous_bucket FROM breakpoint_private.login_global_limit
    WHERE singleton FOR UPDATE;
  current_bucket := greatest(previous_bucket, floor(extract(epoch FROM clock_timestamp()) / 60)::bigint);
  UPDATE breakpoint_private.login_global_limit SET
    attempts = CASE WHEN bucket = current_bucket THEN least(10001, attempts + 1) ELSE 1 END,
    bucket = current_bucket
    WHERE singleton RETURNING attempts INTO global_attempts;
  DELETE FROM breakpoint_private.login_client_limit WHERE bucket < current_bucket;
  IF global_attempts > 10000 THEN RETURN false; END IF;
  INSERT INTO breakpoint_private.login_client_limit (client_digest, bucket, attempts)
    VALUES (p_client_digest, current_bucket, 1)
  ON CONFLICT (client_digest) DO UPDATE SET
    bucket = EXCLUDED.bucket,
    attempts = CASE WHEN breakpoint_private.login_client_limit.bucket = EXCLUDED.bucket
      THEN least(11, breakpoint_private.login_client_limit.attempts + 1) ELSE 1 END
  RETURNING attempts INTO client_attempts;
  RETURN client_attempts <= 10;
END;
$$;
REVOKE ALL ON FUNCTION breakpoint_private.acquire_login_slot(bytea) FROM PUBLIC, anon, authenticated;
