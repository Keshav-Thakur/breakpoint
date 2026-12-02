-- Draft only. Do not expose until deployment and privilege checks are complete.
CREATE FUNCTION breakpoint_private.login_learner(
  p_client bytea, p_key bytea, p_name text, p_token bytea
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  key_id uuid;
  learner uuid;
  key_row breakpoint_private.access_keys%ROWTYPE;
  active_sessions integer;
BEGIN
  IF NOT breakpoint_private.acquire_login_slot(p_client) THEN RETURN 'limited'; END IF;
  IF p_key IS NULL OR octet_length(p_key) <> 32 OR p_token IS NULL OR octet_length(p_token) <> 32
     OR p_name IS NULL OR char_length(p_name) NOT BETWEEN 1 AND 100 THEN RETURN 'rejected'; END IF;
  SELECT id, learner_id INTO key_id, learner FROM breakpoint_private.access_keys WHERE key_digest = p_key;
  IF NOT FOUND THEN RETURN 'rejected'; END IF;
  PERFORM 1 FROM breakpoint_private.learners WHERE id = learner FOR UPDATE;
  IF NOT FOUND THEN RETURN 'rejected'; END IF;
  SELECT * INTO key_row FROM breakpoint_private.access_keys WHERE id = key_id FOR UPDATE;
  IF NOT FOUND OR key_row.learner_id <> learner OR key_row.key_digest <> p_key
     OR key_row.display_name <> p_name OR key_row.revoked_at IS NOT NULL
     OR (key_row.expires_at IS NOT NULL AND key_row.expires_at <= clock_timestamp()) THEN
    RETURN 'rejected';
  END IF;
  DELETE FROM breakpoint_private.sessions s USING breakpoint_private.access_keys k
    WHERE s.access_key_id = k.id AND k.learner_id = learner
      AND (s.revoked_at IS NOT NULL OR s.expires_at <= clock_timestamp()
           OR k.revoked_at IS NOT NULL OR (k.expires_at IS NOT NULL AND k.expires_at <= clock_timestamp()));
  SELECT count(*) INTO active_sessions FROM breakpoint_private.sessions s
    JOIN breakpoint_private.access_keys k ON k.id = s.access_key_id
    WHERE k.learner_id = learner;
  IF active_sessions >= 10 THEN RETURN 'session_limit'; END IF;
  INSERT INTO breakpoint_private.sessions (access_key_id, token_digest, expires_at)
    VALUES (key_id, p_token, clock_timestamp() + interval '7 days');
  RETURN 'accepted';
END;
$$;

CREATE FUNCTION breakpoint_private.lock_learner_session(p_token bytea)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  learner uuid;
  key_id uuid;
  session_id uuid;
  key_row breakpoint_private.access_keys%ROWTYPE;
  session_row breakpoint_private.sessions%ROWTYPE;
  checked_at timestamptz;
BEGIN
  IF p_token IS NULL OR octet_length(p_token) <> 32 THEN RETURN NULL; END IF;
  SELECT k.learner_id, k.id, s.id INTO learner, key_id, session_id
    FROM breakpoint_private.sessions s JOIN breakpoint_private.access_keys k ON k.id = s.access_key_id
    WHERE s.token_digest = p_token;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM breakpoint_private.learners WHERE id = learner FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO key_row FROM breakpoint_private.access_keys WHERE id = key_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO session_row FROM breakpoint_private.sessions WHERE id = session_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  checked_at := clock_timestamp();
  IF key_row.learner_id <> learner OR session_row.access_key_id <> key_id
     OR session_row.token_digest <> p_token OR key_row.revoked_at IS NOT NULL
     OR session_row.revoked_at IS NOT NULL OR session_row.expires_at <= checked_at
     OR (key_row.expires_at IS NOT NULL AND key_row.expires_at <= checked_at) THEN RETURN NULL; END IF;
  RETURN learner;
END;
$$;

CREATE FUNCTION breakpoint_private.read_learner_workspace(p_token bytea, p_lab text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  learner uuid;
  result jsonb;
BEGIN
  learner := breakpoint_private.lock_learner_session(p_token);
  IF learner IS NULL THEN RETURN jsonb_build_object('status', 'unauthorized'); END IF;
  IF p_lab IS NULL OR (p_lab <> 'playground' AND p_lab !~ '^[0-9]{2,64}$') THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  SELECT jsonb_build_object('status', 'ok', 'revision', revision, 'document', document)
    INTO result FROM breakpoint_private.workspaces WHERE learner_id = learner AND lab_id = p_lab;
  RETURN coalesce(result, jsonb_build_object('status', 'not_found'));
END;
$$;

CREATE FUNCTION breakpoint_private.learner_session_info(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  learner uuid;
  learner_name text;
BEGIN
  learner := breakpoint_private.lock_learner_session(p_token);
  IF learner IS NULL THEN RETURN jsonb_build_object('status', 'unauthorized'); END IF;
  SELECT k.display_name INTO learner_name FROM breakpoint_private.sessions s
    JOIN breakpoint_private.access_keys k ON k.id = s.access_key_id WHERE s.token_digest = p_token;
  RETURN jsonb_build_object('status', 'ok', 'learnerId', learner, 'displayName', learner_name);
END;
$$;

CREATE FUNCTION breakpoint_private.write_learner_workspace(
  p_token bytea, p_lab text, p_expected bigint, p_document jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  learner uuid;
  current_revision bigint;
  new_revision bigint;
BEGIN
  learner := breakpoint_private.lock_learner_session(p_token);
  IF learner IS NULL THEN RETURN jsonb_build_object('status', 'unauthorized'); END IF;
  IF p_lab IS NULL OR (p_lab <> 'playground' AND p_lab !~ '^[0-9]{2,64}$')
     OR (p_expected IS NOT NULL AND (p_expected < 0 OR p_expected >= 9007199254740991))
     OR p_document IS NULL OR jsonb_typeof(p_document) <> 'object'
     OR octet_length(p_document::text) > 1048576 THEN RETURN jsonb_build_object('status', 'invalid'); END IF;
  SELECT revision INTO current_revision FROM breakpoint_private.workspaces WHERE learner_id = learner AND lab_id = p_lab;
  IF NOT FOUND AND p_expected IS NOT NULL THEN RETURN jsonb_build_object('status', 'not_found'); END IF;
  IF FOUND AND (p_expected IS NULL OR p_expected <> current_revision) THEN RETURN jsonb_build_object('status', 'conflict'); END IF;
  new_revision := coalesce(current_revision, 0) + 1;
  INSERT INTO breakpoint_private.workspaces (learner_id, lab_id, revision, document)
    VALUES (learner, p_lab, new_revision, p_document)
  ON CONFLICT (learner_id, lab_id) DO UPDATE SET revision = EXCLUDED.revision,
    document = EXCLUDED.document, updated_at = clock_timestamp();
  RETURN jsonb_build_object('status', 'ok', 'revision', new_revision, 'document', p_document);
END;
$$;

CREATE FUNCTION breakpoint_private.revoke_learner_session(p_token bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  learner uuid;
BEGIN
  learner := breakpoint_private.lock_learner_session(p_token);
  IF learner IS NULL THEN RETURN false; END IF;
  UPDATE breakpoint_private.sessions SET revoked_at = clock_timestamp() WHERE token_digest = p_token;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION breakpoint_private.login_learner(bytea, bytea, text, bytea) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION breakpoint_private.lock_learner_session(bytea) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION breakpoint_private.read_learner_workspace(bytea, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION breakpoint_private.learner_session_info(bytea) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION breakpoint_private.write_learner_workspace(bytea, text, bigint, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION breakpoint_private.revoke_learner_session(bytea) FROM PUBLIC, anon, authenticated;
