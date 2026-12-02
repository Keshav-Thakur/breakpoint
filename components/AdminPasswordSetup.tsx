"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import { useEffect, useState } from "react";

export default function AdminPasswordSetup() {
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) { setError("Supabase is not configured for this application."); setReady(true); return; }
    try {
      const supabase = createClient(url, key, {
        auth: { storage: window.sessionStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
      setClient(supabase);
      const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
        setSignedIn(Boolean(session));
        setReady(true);
      });
      return () => { subscription.unsubscribe(); };
    } catch {
      setError("Administrator session storage is unavailable in this browser.");
      setReady(true);
    }
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!client || busy) return;
    if (password !== confirmation) { setError("Passwords do not match."); return; }
    setBusy(true); setError("");
    try {
      const { error: issue } = await client.auth.updateUser({ password });
      if (issue) throw new Error("Could not set the password. Your invitation may have expired; request a new one.");
      setPassword(""); setConfirmation("");
      setComplete(true);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : "Could not set the password.");
    } finally { setBusy(false); }
  };

  return <div className="admin-panel learning-card">
    {error && <p className="admin-error" role="alert">{error}</p>}
    {complete ? <p role="status">Password set. <Link href="/admin">Open the administrator dashboard</Link>.</p>
      : !ready ? <p>Checking your invitation...</p>
      : !signedIn ? <p>No active invitation was found. Open the link in your invitation email in this browser. If it has expired, request a new invitation.</p>
      : <form onSubmit={submit} className="admin-form">
        <label>New password<input type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        <label>Confirm password<input type="password" autoComplete="new-password" minLength={8} required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} /></label>
        <button className="primary-button" disabled={busy}>{busy ? "Saving..." : "Set password"}</button>
      </form>}
  </div>;
}
