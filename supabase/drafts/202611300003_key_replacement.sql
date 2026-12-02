-- Draft only. Install after the identity migration and review recovery procedures.
CREATE TABLE breakpoint_private.key_replacements (
  old_key_id uuid PRIMARY KEY REFERENCES breakpoint_private.access_keys(id),
  new_key_id uuid NOT NULL UNIQUE REFERENCES breakpoint_private.access_keys(id),
  replaced_at timestamptz NOT NULL DEFAULT now(),
  replaced_by uuid NOT NULL REFERENCES auth.users(id)
);
ALTER TABLE breakpoint_private.key_replacements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON breakpoint_private.key_replacements FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.breakpoint_admin_replace_key(p_id uuid)
RETURNS TABLE (id uuid, access_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  learner uuid;
  original breakpoint_private.access_keys%ROWTYPE;
  raw_key text;
  new_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM breakpoint_private.administrators a WHERE a.user_id = auth.uid()
  ) THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501'; END IF;
  SELECT learner_id INTO learner FROM breakpoint_private.access_keys WHERE breakpoint_private.access_keys.id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Key is not eligible for replacement' USING ERRCODE = '22023'; END IF;
  PERFORM 1 FROM breakpoint_private.learners WHERE breakpoint_private.learners.id = learner FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Key is not eligible for replacement' USING ERRCODE = '22023'; END IF;
  SELECT * INTO original FROM breakpoint_private.access_keys WHERE breakpoint_private.access_keys.id = p_id FOR UPDATE;
  IF NOT FOUND OR original.learner_id <> learner
    OR (original.expires_at IS NOT NULL AND original.expires_at <= clock_timestamp()) OR EXISTS (
    SELECT 1 FROM breakpoint_private.key_replacements WHERE old_key_id = p_id
  ) OR EXISTS (
    SELECT 1 FROM breakpoint_private.access_keys k WHERE k.learner_id = learner AND k.id <> p_id AND k.revoked_at IS NULL
  ) THEN RAISE EXCEPTION 'Key is not eligible for replacement' USING ERRCODE = '22023'; END IF;
  UPDATE breakpoint_private.access_keys SET revoked_at = coalesce(revoked_at, clock_timestamp())
    WHERE breakpoint_private.access_keys.id = p_id;
  UPDATE breakpoint_private.sessions SET revoked_at = coalesce(revoked_at, clock_timestamp())
    WHERE access_key_id = p_id;
  raw_key := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO breakpoint_private.access_keys (key_digest, display_name, learner_id, expires_at)
    VALUES (extensions.digest(raw_key, 'sha256'), original.display_name, learner, original.expires_at)
    RETURNING breakpoint_private.access_keys.id INTO new_id;
  INSERT INTO breakpoint_private.key_replacements (old_key_id, new_key_id, replaced_by)
    VALUES (p_id, new_id, auth.uid());
  RETURN QUERY SELECT new_id, raw_key;
END;
$$;
REVOKE ALL ON FUNCTION public.breakpoint_admin_replace_key(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.breakpoint_admin_replace_key(uuid) TO authenticated;
