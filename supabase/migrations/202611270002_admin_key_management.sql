CREATE FUNCTION public.breakpoint_admin_list_keys()
RETURNS TABLE (id uuid, display_name text, created_at timestamptz, expires_at timestamptz, revoked_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM breakpoint_private.administrators a WHERE a.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT k.id, k.display_name, k.created_at, k.expires_at, k.revoked_at
    FROM breakpoint_private.access_keys k ORDER BY k.created_at DESC;
END;
$$;

CREATE FUNCTION public.breakpoint_admin_create_key(p_name text)
RETURNS TABLE (id uuid, access_key text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  raw_key text;
  new_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM breakpoint_private.administrators a WHERE a.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;
  IF p_name IS NULL OR char_length(btrim(p_name)) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Name must be between 1 and 100 characters' USING ERRCODE = '22023';
  END IF;
  raw_key := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO breakpoint_private.access_keys(key_digest, display_name)
    VALUES (extensions.digest(raw_key, 'sha256'), btrim(p_name))
    RETURNING breakpoint_private.access_keys.id INTO new_id;
  RETURN QUERY SELECT new_id, raw_key;
END;
$$;

CREATE FUNCTION public.breakpoint_admin_revoke_key(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  changed boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM breakpoint_private.administrators a WHERE a.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE = '42501';
  END IF;
  UPDATE breakpoint_private.access_keys SET revoked_at = now()
    WHERE breakpoint_private.access_keys.id = p_id AND revoked_at IS NULL;
  changed := FOUND;
  RETURN changed;
END;
$$;

REVOKE ALL ON FUNCTION public.breakpoint_admin_list_keys() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.breakpoint_admin_create_key(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.breakpoint_admin_revoke_key(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.breakpoint_admin_list_keys() TO authenticated;
GRANT EXECUTE ON FUNCTION public.breakpoint_admin_create_key(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.breakpoint_admin_revoke_key(uuid) TO authenticated;
