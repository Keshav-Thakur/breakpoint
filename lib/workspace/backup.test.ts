import { describe, expect, it } from "vitest";
import { createWorkspaceBackup, MAX_BACKUP_BYTES, readWorkspaceBackup } from "./backup";
import { createWorkspace } from "./validation";

describe("workspace backups", () => {
  it("round-trips long IDs without normalizing or confusing them with older IDs", () => {
    const workspace = createWorkspace("02");
    workspace.graph.id = "lab-100";
    workspace.scenario.id = "scenario-100";
    const backup = createWorkspaceBackup("100", workspace);
    expect(readWorkspaceBackup(backup, "100")).toEqual(workspace);
    expect(() => readWorkspaceBackup(backup, "0100")).toThrow("different lab");
    const legacy = createWorkspaceBackup("01", createWorkspace("01"));
    expect(readWorkspaceBackup(legacy, "01")).toEqual(createWorkspace("01"));
    expect(() => readWorkspaceBackup(legacy, "100")).toThrow("different lab");
  });

  it("round-trips the architecture, scenario, and shared interview notes", () => {
    const workspace = createWorkspace("01");
    workspace.interview.notes = "Keep these notes";
    workspace.graph.name = "My draft";
    expect(readWorkspaceBackup(createWorkspaceBackup("01", workspace), "01")).toEqual(workspace);
  });

  it("rejects backups from another lab, invalid documents, and unsupported formats", () => {
    const workspace = createWorkspace("02");
    const serialized = createWorkspaceBackup("02", workspace);
    expect(() => readWorkspaceBackup(serialized, "03")).toThrow("different lab");
    expect(() => readWorkspaceBackup("{", "02")).toThrow("valid JSON");
    expect(() => readWorkspaceBackup(JSON.stringify({ format: "breakpoint-workspace", version: 2, labId: "02", document: workspace }), "02")).toThrow("Unsupported");
    workspace.graph.nodes[0].config.poolSize = 0;
    expect(() => readWorkspaceBackup(JSON.stringify({ format: "breakpoint-workspace", version: 1, labId: "02", document: workspace }), "02")).toThrow();
    expect(() => readWorkspaceBackup(" ".repeat(MAX_BACKUP_BYTES + 1), "02")).toThrow("size limit");
  });
});
