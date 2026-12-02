"use client";

import { useEffect, useState } from "react";
import { currentAccount, signIn, signOut, withAccountLock, type LearnerAccount } from "../lib/cloud-sync/browser";

export default function LearnerAccess() {
  const [account, setAccount] = useState<LearnerAccount | null>(null);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [ready, setReady] = useState(false);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void currentAccount().then((value) => {
      if (active) { setAccount(value); setAvailable(true); setReady(true); }
    }).catch(() => {
      if (active) { setAvailable(false); setReady(true); }
    });
    return () => { active = false; };
  }, []);

  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError("");
    try {
      const current = await withAccountLock(async () => {
        await signIn(name, key);
        const signedIn = await currentAccount();
        if (!signedIn) throw new Error("Sign-in was not confirmed. Try again.");
        return signedIn;
      });
      setAccount(current);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Sign-in failed."); }
    finally { setKey(""); setBusy(false); }
  };
  const logout = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await withAccountLock(signOut);
      setAccount(null);
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Sign-out failed."); }
    finally { setBusy(false); }
  };
  return <section className="learning-card admin-panel" aria-labelledby="learner-sign-in-heading">
    <h2 id="learner-sign-in-heading">Learner access</h2>
    {!ready ? <p>Checking learner access…</p> : !available ? <p role="status">Learner access is not available on this deployment. Your local trial remains available.</p>
      : account ? <div className="admin-form"><p>Signed in as <strong>{account.displayName}</strong>.</p>
        <p>Cloud uploads and downloads are explicit; local work is not automatically synced.</p>
        <button type="button" disabled={busy} onClick={() => void logout()}>Sign out</button></div>
      : <form className="admin-form" onSubmit={(event) => void login(event)}>
        <p>Use the name and access key supplied by your administrator.</p>
        <label htmlFor="learner-name">Learner name<input id="learner-name" autoComplete="username" maxLength={100} value={name} onChange={(event) => setName(event.target.value)} required /></label>
        <label htmlFor="learner-key">Access key<input id="learner-key" type="password" autoComplete="current-password" maxLength={64} value={key} onChange={(event) => setKey(event.target.value)} required /></label>
        <button className="primary-button" disabled={busy} type="submit">{busy ? "Signing in…" : "Sign in"}</button>
      </form>}
    {error && <p role="alert" className="admin-error">{error}</p>}
  </section>;
}
