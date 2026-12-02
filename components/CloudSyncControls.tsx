"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { currentAccount, downloadCloud, uploadCloud, withAccountLock, type LearnerAccount } from "../lib/cloud-sync/browser";
import { getWorkspaceState } from "../lib/workspace/useWorkspace";
import { syncWorkspace } from "../lib/cloud-sync/sync-workspace";

export default function CloudSyncControls({ labId, editable }: { labId: string; editable: boolean }) {
  const [account, setAccount] = useState<LearnerAccount | null>(null);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const editableRef = useRef(editable);
  editableRef.current = editable;

  const refresh = async () => {
    try { setAccount(await currentAccount()); setAvailable(true); }
    catch { setAccount(null); setAvailable(false); }
  };
  useEffect(() => {
    let active = true;
    void currentAccount().then((value) => {
      if (active) { setAccount(value); setAvailable(true); }
    }).catch(() => { if (active) setAvailable(false); });
    return () => { active = false; };
  }, []);

  const sync = async (direction: "upload" | "download") => {
    if (busy || !account || !editableRef.current) return;
    const before = getWorkspaceState(labId);
    if (before?.status !== "saved" || !before.document) {
      setMessage("Wait for the local workspace to be saved before syncing.");
      return;
    }
    const draft = before.document;
    setBusy(true); setMessage("");
    try {
      const notice = await withAccountLock(() => syncWorkspace(direction, labId, account, draft, {
        getWorkspace: () => getWorkspaceState(labId), editable: () => editableRef.current,
        confirm: (message) => window.confirm(message), currentAccount, download: downloadCloud, upload: uploadCloud,
      }));
      setMessage(notice);
    } catch (issue) { setMessage(issue instanceof Error ? issue.message : "Cloud sync failed."); }
    finally { setBusy(false); }
  };

  return <div className="workspace-save-bar">
    <span>{available ? account ? `Cloud account: ${account.displayName}. Sync is manual.` : "Sign in to sync this workspace." : "Cloud sync is unavailable on this deployment."}</span>
    {!account && <Link href="/sign-in">Learner sign-in</Link>}
    {account && <>
      <button type="button" disabled={busy || !editable} onClick={() => void sync("upload")}>Upload to cloud</button>
      <button type="button" disabled={busy || !editable} onClick={() => void sync("download")}>Download from cloud</button>
    </>}
    <button type="button" disabled={busy} onClick={() => void refresh()}>Refresh account</button>
    {message && <span role="status">{message}</span>}
  </div>;
}
