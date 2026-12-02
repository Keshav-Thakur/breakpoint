"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";

interface AccessKeyRecord {
  id: string;
  display_name: string;
  created_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

function createAdminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { storage: window.sessionStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
}

export default function AdminDashboard() {
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [keys, setKeys] = useState<AccessKeyRecord[]>([]);
  const [createdKey, setCreatedKey] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [replacementAvailable, setReplacementAvailable] = useState(false);

  useEffect(() => {
    let active = true;
    void fetch("/api/learner/session", { cache: "no-store" }).then((response) => {
      if (active) setReplacementAvailable(response.ok);
    }).catch(() => { if (active) setReplacementAvailable(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let supabase: SupabaseClient | null;
    try { supabase = createAdminClient(); }
    catch { setError("Administrator session storage is unavailable in this browser."); setReady(true); return; }
    if (!supabase) { setError("Supabase is not configured for this application."); setReady(true); return; }
    setClient(supabase);
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSignedIn(Boolean(session));
      if (!session) { setKeys([]); setCreatedKey(""); }
      setReady(true);
    });
    return () => { subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    if (!client || !signedIn) return;
    let active = true;
    void (async () => {
      try {
        const { data, error: issue } = await client.rpc("breakpoint_admin_list_keys");
        if (!active) return;
        if (issue) throw new Error("Unable to load keys. Confirm this account has Breakpoint administrator access.");
        setKeys(data as AccessKeyRecord[]);
        setError("");
      } catch (issue) {
        if (active) setError(issue instanceof Error ? issue.message : "Unable to load keys.");
      }
    })();
    return () => { active = false; };
  }, [client, signedIn]);

  const refresh = async () => {
    if (!client) return;
    const { data, error: issue } = await client.rpc("breakpoint_admin_list_keys");
    if (issue) throw new Error("Could not load access keys. Confirm your administrator access.");
    setKeys(data as AccessKeyRecord[]);
  };
  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!client || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { error: issue } = await client.auth.signInWithPassword({ email: email.trim(), password });
      if (issue) throw new Error("Sign-in failed. Check your credentials and try again.");
      setPassword("");
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Sign-in failed."); }
    finally { setBusy(false); }
  };
  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!client || busy) return;
    setBusy(true); setError(""); setNotice(""); setCreatedKey("");
    try {
      const { data, error: issue } = await client.rpc("breakpoint_admin_create_key", { p_name: name.trim() });
      if (issue) throw new Error("Could not create the key. Check your administrator access and the learner name.");
      const key = Array.isArray(data) && typeof data[0]?.access_key === "string" ? data[0].access_key : null;
      if (!key) throw new Error("The key was created, but the server did not return it. Revoke it and create another.");
      setCreatedKey(key); setName(""); setNotice("Copy this key now; it will not be shown again.");
      await refresh();
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Could not create key."); }
    finally { setBusy(false); }
  };
  const revoke = async (key: AccessKeyRecord) => {
    if (!client || busy || !window.confirm(`Revoke the key for ${key.display_name}? This cannot be undone.`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const { data, error: issue } = await client.rpc("breakpoint_admin_revoke_key", { p_id: key.id });
      if (issue) throw new Error("Could not revoke the key. Check your administrator access.");
      if (!data) throw new Error("The key was already revoked or was not found. Refresh the list.");
      setNotice("Key revoked.");
      await refresh();
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Could not revoke key."); }
    finally { setBusy(false); }
  };
  const replace = async (key: AccessKeyRecord) => {
    if (!client || busy || !window.confirm(`Replace key ${key.id} for ${key.display_name}? Verify the key ID first. The old key and its sessions will be revoked; existing cloud work stays with this learner. The existing expiry is retained.`)) return;
    setBusy(true); setError(""); setNotice(""); setCreatedKey("");
    try {
      const { data, error: issue } = await client.rpc("breakpoint_admin_replace_key", { p_id: key.id });
      if (issue) throw new Error("Replacement could not be confirmed. Refresh the key list; if a new key was created, replace that key to recover access.");
      const replacement = Array.isArray(data) && typeof data[0]?.access_key === "string" ? data[0].access_key : null;
      if (!replacement) throw new Error("The replacement result was incomplete. Refresh the key list and replace the new key to recover access.");
      setCreatedKey(replacement); setNotice("Copy the replacement key now; it will not be shown again.");
      await refresh();
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Replacement could not be confirmed. Refresh the key list."); }
    finally { setBusy(false); }
  };
  return <div className="admin-panel learning-card">
    {error && <p className="admin-error" role="alert">{error}</p>}
    {notice && <p role="status" className="admin-notice">{notice}</p>}
    {!ready ? <p>Loading administrator session…</p> : !signedIn ? <form onSubmit={login} className="admin-form">
      <h2>Administrator sign in</h2>
      <p>Use a Supabase Auth account that has been granted administrator access. Learner keys cannot sign in here.</p>
      <label>Email<input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      <button className="primary-button" disabled={!client || busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form> : <>
      <div className="admin-heading"><div><h2>Access keys</h2><p>Keys are shown once when created. Learner access depends on deployment configuration.</p></div><button className="learning-clear" disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try {
          const { error: issue } = await client!.auth.signOut();
          if (issue) throw issue;
        } catch { setError("Could not sign out. Try again."); }
        finally { setBusy(false); }
      }}>Sign out</button></div>
      <form className="admin-form" onSubmit={create}><label>Learner name<input maxLength={100} required value={name} onChange={(event) => setName(event.target.value)} /></label><button className="primary-button" disabled={busy || !name.trim()}>{busy ? "Working…" : "Create key"}</button></form>
      {createdKey && <div className="admin-key"><strong>Copy this key now</strong><code>{createdKey}</code><button className="learning-clear" onClick={async () => {
        try { await navigator.clipboard.writeText(createdKey); setNotice("Key copied."); }
        catch { setError("Could not copy the key. Select and copy it manually."); }
      }}>Copy key</button><button className="learning-clear" onClick={() => setCreatedKey("")}>Dismiss</button></div>}
      <div className="admin-keys">{keys.length ? keys.map((key) => <div key={key.id} className="admin-key-row"><div><strong>{key.display_name}</strong><p>Key ID {key.id} · Created {new Date(key.created_at).toLocaleDateString()} · {key.revoked_at ? "Revoked" : key.expires_at && new Date(key.expires_at).getTime() <= Date.now() ? "Expired" : "Active"}</p></div><div>{replacementAvailable && <button className="learning-clear" disabled={busy || Boolean(key.expires_at && new Date(key.expires_at).getTime() <= Date.now())} onClick={() => void replace(key)}>Replace</button>}{!key.revoked_at && <button className="learning-clear" disabled={busy} onClick={() => void revoke(key)}>Revoke</button>}</div></div>) : <p>No keys to display.</p>}</div>
    </>}
  </div>;
}
