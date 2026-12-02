import type { WorkspaceClientState } from "../workspace/client";
import type { WorkspaceDocument } from "../workspace/types";
import type { CloudDraft, LearnerAccount } from "./browser";

interface SyncDependencies {
  getWorkspace(): WorkspaceClientState | undefined;
  editable(): boolean;
  confirm(message: string): boolean;
  currentAccount(): Promise<LearnerAccount | null>;
  download(account: LearnerAccount, labId: string): Promise<CloudDraft | null>;
  upload(account: LearnerAccount, labId: string, revision: number | null, document: WorkspaceDocument): Promise<CloudDraft>;
}

/** Call while holding the cross-tab learner account lock. */
export async function syncWorkspace(
  direction: "upload" | "download", labId: string, account: LearnerAccount,
  draft: WorkspaceDocument, deps: SyncDependencies,
): Promise<string> {
  const current = await deps.currentAccount();
  if (!current || current.learnerId !== account.learnerId) throw new Error("The signed-in account changed. Refresh account before syncing.");
  const cloud = await deps.download(current, labId);
  if (direction === "upload") {
    if (!deps.confirm(cloud
      ? `Replace cloud revision ${cloud.revision} for ${current.displayName} with this browser's saved draft?`
      : `Upload this browser's saved draft to ${current.displayName}'s cloud workspace?`)) return "Upload cancelled.";
    const workspace = deps.getWorkspace();
    if (!deps.editable() || workspace?.document !== draft || workspace.status !== "saved") {
      throw new Error("The local workspace changed before upload. Nothing was uploaded.");
    }
    const saved = await deps.upload(current, labId, cloud?.revision ?? null, draft);
    return deps.getWorkspace()?.document === draft
      ? `Uploaded cloud revision ${saved.revision}.`
      : `Uploaded an earlier local snapshot as cloud revision ${saved.revision}; newer local edits were not uploaded.`;
  }
  if (!cloud) throw new Error("No cloud workspace exists for this lab.");
  if (!deps.confirm(`Replace this browser's saved draft with cloud revision ${cloud.revision} for ${current.displayName}? This includes any interview notes in this workspace.`)) return "Download cancelled.";
  const confirmed = await deps.currentAccount();
  if (!confirmed || confirmed.learnerId !== current.learnerId) throw new Error("The signed-in account changed. Nothing was restored.");
  if (!deps.editable() || !deps.getWorkspace()?.replaceIfUnchanged(draft, {
    graph: cloud.document.graph, scenario: cloud.document.scenario, interview: cloud.document.interview,
  })) throw new Error("The local workspace changed while downloading. Nothing was restored.");
  return "Cloud draft loaded locally. Wait for the saved indicator; another tab may cause a save conflict.";
}
