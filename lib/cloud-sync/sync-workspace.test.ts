import { describe, expect, it, vi } from "vitest";
import { createWorkspace } from "../workspace/validation";
import type { WorkspaceClientState } from "../workspace/client";
import { syncWorkspace } from "./sync-workspace";

function setup() {
  const account = { learnerId: "learner-a", displayName: "A" };
  const draft = createWorkspace("01");
  const cloudDocument = createWorkspace("01");
  cloudDocument.interview.notes = "From cloud";
  const workspace: WorkspaceClientState = {
    document: draft, status: "saved", error: null, update: vi.fn(), reload: vi.fn(),
    replaceIfUnchanged: vi.fn((expected) => workspace.document === expected && workspace.status === "saved"),
  };
  const deps = {
    getWorkspace: () => workspace,
    editable: () => true,
    confirm: vi.fn(() => true),
    currentAccount: vi.fn(async () => account),
    download: vi.fn(async () => ({ revision: 3, document: cloudDocument })),
    upload: vi.fn(async () => ({ revision: 4, document: draft })),
  };
  return { account, draft, cloudDocument, workspace, deps };
}

describe("explicit workspace sync", () => {
  it("uses the observed cloud revision and does not upload when the draft changed", async () => {
    const { account, draft, workspace, deps } = setup();
    expect(await syncWorkspace("upload", "01", account, draft, deps)).toContain("revision 4");
    expect(deps.upload).toHaveBeenCalledWith(account, "01", 3, draft);
    deps.upload.mockClear();
    deps.confirm.mockImplementation(() => { workspace.document = structuredClone(draft); return true; });
    await expect(syncWorkspace("upload", "01", account, draft, deps)).rejects.toThrow("local workspace changed");
    expect(deps.upload).not.toHaveBeenCalled();
  });

  it("does not restore when the account or local draft changes during download", async () => {
    const { account, draft, workspace, deps } = setup();
    deps.currentAccount.mockResolvedValueOnce(account).mockResolvedValueOnce({ learnerId: "learner-b", displayName: "B" });
    await expect(syncWorkspace("download", "01", account, draft, deps)).rejects.toThrow("account changed");
    expect(workspace.replaceIfUnchanged).not.toHaveBeenCalled();
    deps.currentAccount.mockResolvedValue(account);
    deps.confirm.mockImplementation(() => { workspace.document = structuredClone(draft); return true; });
    await expect(syncWorkspace("download", "01", account, draft, deps)).rejects.toThrow("local workspace changed");
  });

  it("restores only after confirmation, preserving the local revision", async () => {
    const { account, draft, cloudDocument, workspace, deps } = setup();
    expect(await syncWorkspace("download", "01", account, draft, deps)).toContain("Wait for the saved indicator");
    expect(workspace.replaceIfUnchanged).toHaveBeenCalledWith(draft, {
      graph: cloudDocument.graph, scenario: cloudDocument.scenario, interview: cloudDocument.interview,
    });
    deps.confirm.mockReturnValue(false);
    expect(await syncWorkspace("download", "01", account, draft, deps)).toBe("Download cancelled.");
    expect(workspace.replaceIfUnchanged).toHaveBeenCalledTimes(1);
  });
});
