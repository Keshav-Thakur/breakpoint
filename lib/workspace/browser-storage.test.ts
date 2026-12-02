import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { browserWorkspaceRequest } from "./browser-storage";
import { createWorkspace } from "./validation";
import type { WorkspaceDocument } from "./types";
import { getLab, labs } from "../../scenarios/catalog";
import { createPlaygroundStarter, PLAYGROUND_ID } from "./playground";
import { createWorkspaceBackup, readWorkspaceBackup } from "./backup";
import { createEdge, createNode } from "../../scenarios/lab-01-url-shortener";

async function load(id: string): Promise<WorkspaceDocument> {
  const response = await browserWorkspaceRequest(id, "GET");
  return response.json() as Promise<WorkspaceDocument>;
}

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase("breakpoint-workspaces");
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
});

describe("browser trial workspace", () => {
  it("isolates playground drafts, restores its starter and rejects cross-workspace backups", async () => {
    const shared = await load("01");
    shared.interview.notes = "Keep interview notes";
    shared.graph.name = "Shared lab design";
    expect((await browserWorkspaceRequest("01", "PUT", shared)).status).toBe(200);
    const other = await load("02");
    const originalShared = await load("01");
    const draft = await load(PLAYGROUND_ID);
    const stale = await load(PLAYGROUND_ID);
    draft.graph.nodes.push(createNode("service", "api", { x: 300, y: 180 }));
    draft.graph.edges.push(createEdge("client-api", "client", "api"));
    draft.scenario.load.requestsPerSecond = 250;
    expect((await browserWorkspaceRequest(PLAYGROUND_ID, "PUT", draft)).status).toBe(200);
    expect((await browserWorkspaceRequest(PLAYGROUND_ID, "PUT", stale)).status).toBe(409);
    const saved = await load(PLAYGROUND_ID);
    expect(saved.graph.edges).toEqual(draft.graph.edges);
    expect(saved.scenario.load.requestsPerSecond).toBe(250);
    const backup = createWorkspaceBackup(PLAYGROUND_ID, saved);
    expect(readWorkspaceBackup(backup, PLAYGROUND_ID)).toEqual(saved);
    expect(() => readWorkspaceBackup(backup, "01")).toThrow("different lab");
    expect(() => readWorkspaceBackup(createWorkspaceBackup("01", originalShared), PLAYGROUND_ID)).toThrow("different lab");
    expect((await browserWorkspaceRequest(PLAYGROUND_ID, "PUT", { ...saved, ...createPlaygroundStarter() })).status).toBe(200);
    const reset = await load(PLAYGROUND_ID);
    expect({ graph: reset.graph, scenario: reset.scenario }).toEqual(createPlaygroundStarter());
    expect(await load("01")).toEqual(originalShared);
    expect(await load("02")).toEqual(other);
  });
  it("initializes and validates a three-digit lab without changing existing trial keys", async () => {
    const base = getLab("02")!;
    const lab = {
      ...base, id: "100",
      createGraph: () => ({ ...base.createGraph(), id: "lab-100" }),
      createScenario: () => ({ ...base.createScenario(), id: "scenario-100" }),
    };
    labs.push(lab);
    try {
      const original = await load("01");
      const other = await load("02");
      const draft = await load("100");
      const stale = await load("100");
      expect(draft.graph.id).toBe("lab-100");
      expect(draft.scenario.id).toBe("scenario-100");
      draft.interview.notes = "Three-digit trial";
      expect((await browserWorkspaceRequest("100", "PUT", draft)).status).toBe(200);
      expect((await browserWorkspaceRequest("100", "PUT", stale)).status).toBe(409);
      expect((await load("100")).interview.notes).toBe("Three-digit trial");
      expect(await load("01")).toEqual(original);
      expect(await load("02")).toEqual(other);
    } finally {
      labs.splice(labs.indexOf(lab), 1);
    }
  });

  it("persists separate labs and detects stale writes from another tab", async () => {
    const first = await load("02");
    const stale = await load("02");
    const other = await load("03");
    first.graph.name = "My draft";
    const saved = await browserWorkspaceRequest("02", "PUT", first);
    expect(saved.status).toBe(200);
    expect((await load("02")).graph.name).toBe("My draft");
    stale.graph.name = "Conflicting edit";
    expect((await browserWorkspaceRequest("02", "PUT", stale)).status).toBe(409);
    expect((await load("02")).graph.name).toBe("My draft");
    expect(await load("03")).toEqual(other);
  });

  it("serializes concurrent edits so only one matching revision is saved", async () => {
    const initial = await load("01");
    const first = { ...initial, interview: { ...initial.interview, notes: "first" } };
    const second = { ...initial, interview: { ...initial.interview, notes: "second" } };
    const results = await Promise.all([browserWorkspaceRequest("01", "PUT", first), browserWorkspaceRequest("01", "PUT", second)]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(["first", "second"]).toContain((await load("01")).interview.notes);
  });

  it("rejects invalid or aborted drafts without overwriting existing data", async () => {
    const initial = await load("01");
    const invalid = createWorkspace();
    invalid.graph.nodes[0].config.poolSize = 0;
    await expect(browserWorkspaceRequest("01", "PUT", invalid)).rejects.toThrow();
    const controller = new AbortController();
    controller.abort();
    await expect(browserWorkspaceRequest("01", "PUT", initial, controller.signal)).rejects.toThrow();
    expect(await load("01")).toEqual(initial);
  });
});
