import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { WorkspaceRepository } from "./repository";
import { createWorkspace, validateWorkspace } from "./validation";
import { MAX_WORKSPACE_BYTES } from "./types";
import { getLab, labs } from "../../scenarios/catalog";

let directory: string;
let repository: WorkspaceRepository;
beforeEach(async () => {
  directory = path.join(process.cwd(), ".workspace-tests", randomUUID());
  await fs.mkdir(directory, { recursive: true });
  repository = new WorkspaceRepository(directory, 40);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(directory, { recursive: true, force: true });
});

describe("local workspace persistence", () => {
  it("preserves legacy filenames and independently persists longer numeric IDs", async () => {
    const base = getLab("02")!;
    const added = ["100", "0100"].map((id) => ({ ...base, id }));
    labs.push(...added);
    try {
      const legacy = await repository.read();
      const old = new WorkspaceRepository(directory, 40, "02");
      const oldDraft = await old.read();
      oldDraft.graph.name = "Legacy draft";
      await old.save(oldDraft);
      for (const id of ["100", "0100"]) {
        const repo = new WorkspaceRepository(directory, 40, id);
        const draft = await repo.read();
        draft.graph.id = `lab-${id}`;
        draft.scenario.id = `scenario-${id}`;
        draft.graph.name = `Draft ${id}`;
        expect((await repo.save(draft)).revision).toBe(1);
        expect((await new WorkspaceRepository(directory, 40, id).read()).graph.name).toBe(`Draft ${id}`);
      }
      expect(await repository.read()).toEqual(legacy);
      expect((await old.read()).graph.name).toBe("Legacy draft");
      expect((await fs.readdir(directory)).sort()).toEqual(["lab-0100.json", "lab-02.json", "lab-100.json", "workspace.json"]);
      for (const id of ["", "1", "../100", "100/01", "100\n", "１２", "1".repeat(65)]) {
        expect(() => new WorkspaceRepository(directory, 40, id)).toThrow("Invalid lab identifier");
      }
    } finally {
      for (const lab of added) labs.splice(labs.indexOf(lab), 1);
    }
  });

  it("keeps lab workspaces and their revisions independent of the shared interview graph", async () => {
    const original = await repository.read();
    const other = new WorkspaceRepository(directory, 40, "02");
    const draft = await other.read();
    expect(draft.graph.id).toBe("lab-02");
    draft.graph.name = "My capacity design";
    await other.save(draft);
    expect((await new WorkspaceRepository(directory, 40, "02").read()).graph.name).toBe("My capacity design");
    const reset = await other.read();
    const starter = createWorkspace("02");
    await other.save({ ...reset, graph: starter.graph, scenario: starter.scenario });
    expect((await other.read()).graph).toEqual(starter.graph);
    expect(await repository.read()).toEqual(original);
    expect(() => new WorkspaceRepository(directory, 40, "../workspace")).toThrow();
  });

  it("initializes only absent files, persists incomplete drafts and survives a new repository", async () => {
    const initial = await repository.read();
    expect(initial.revision).toBe(0);
    initial.graph.nodes = [];
    initial.graph.edges = [];
    initial.interview.notes = "Saved local practice";
    const saved = await repository.save(initial);
    expect(saved.revision).toBe(1);
    expect(await new WorkspaceRepository(directory).read()).toEqual(saved);
  });

  it("serializes competing writers across repository instances with one CAS winner", async () => {
    const initial = await repository.read();
    const other = new WorkspaceRepository(directory, 1_000);
    const outcomes = await Promise.allSettled([
      repository.save({ ...initial, interview: { ...initial.interview, notes: "first" } }),
      other.save({ ...initial, interview: { ...initial.interview, notes: "second" } }),
    ]);
    expect(outcomes.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const failure = outcomes.find((result) => result.status === "rejected") as PromiseRejectedResult;
    expect(failure.reason).toMatchObject({ code: "CONFLICT" });
    expect((await repository.read()).revision).toBe(1);
  });

  it.each([
    ["broken JSON", "{", "CORRUPT_FILE"],
    ["future version", JSON.stringify({ ...createWorkspace(), schemaVersion: 2 }), "UNSUPPORTED_VERSION"],
    ["invalid schema", JSON.stringify({ ...createWorkspace(), graph: {} }), "CORRUPT_FILE"],
    ["oversized file", " ".repeat(MAX_WORKSPACE_BYTES + 1), "CORRUPT_FILE"],
  ])("preserves %s on reads and writes", async (_name, content, code) => {
    const file = path.join(directory, "workspace.json");
    await fs.writeFile(file, content);
    await expect(repository.read()).rejects.toMatchObject({ code });
    await expect(repository.save(createWorkspace())).rejects.toMatchObject({ code });
    expect(await fs.readFile(file, "utf8")).toBe(content);
    expect(await fs.readdir(directory)).toEqual(["workspace.json"]);
  });

  it("never removes an existing lock, even one claiming a nonexistent process", async () => {
    const lock = path.join(directory, "workspace.lock");
    const content = '{"pid":999999999,"token":"abandoned"}';
    await fs.writeFile(lock, content);
    await expect(repository.read()).rejects.toMatchObject({ code: "STORAGE_BUSY" });
    expect(await fs.readFile(lock, "utf8")).toBe(content);
    expect(await fs.readdir(directory)).toEqual(["workspace.lock"]);
  });

  it("preserves the prior committed file and cleans its own artifacts on rename failure", async () => {
    const initial = await repository.read();
    vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("disk failed"));
    await expect(repository.save({ ...initial, interview: { ...initial.interview, notes: "unsaved" } })).rejects.toMatchObject({ code: "STORAGE_ERROR" });
    expect(await repository.read()).toEqual(initial);
    expect(await fs.readdir(directory)).toEqual(["workspace.json"]);
  });

  it("refuses linked files rather than modifying their targets", async () => {
    const target = path.join(directory, "target.json");
    await fs.writeFile(target, JSON.stringify(createWorkspace()));
    await fs.symlink(target, path.join(directory, "workspace.json"));
    await expect(repository.read()).rejects.toMatchObject({ code: "STORAGE_ERROR" });
    expect(JSON.parse(await fs.readFile(target, "utf8")).revision).toBe(0);
  });
});

describe("draft validation", () => {
  it("allows incomplete topology but rejects unsafe display data, settings and duplicate IDs", () => {
    const incomplete = createWorkspace();
    incomplete.graph.nodes = incomplete.graph.nodes.filter((node) => node.type !== "client");
    incomplete.graph.edges = [];
    expect(() => validateWorkspace(incomplete)).not.toThrow();
    incomplete.graph.nodes[0].position.x = Number.NaN;
    expect(() => validateWorkspace(incomplete)).toThrow(/Position x/);
    const duplicate = createWorkspace();
    duplicate.graph.nodes.push(structuredClone(duplicate.graph.nodes[0]));
    expect(() => validateWorkspace(duplicate)).toThrow(/unique/);
    const invalid = createWorkspace();
    invalid.graph.nodes[0].config.capacityRps = 0;
    expect(() => validateWorkspace(invalid)).toThrow(/capacityRps/);
  });

  it("rejects unsupported fields, malformed interviews and out-of-range scenario semantics", () => {
    expect(() => validateWorkspace({ ...createWorkspace(), account: "unexpected" })).toThrow(/unsupported fields/);
    const invalid = createWorkspace();
    invalid.interview.remainingSeconds = -1;
    expect(() => validateWorkspace(invalid)).toThrow(/Interview time/);
    invalid.interview.remainingSeconds = 100;
    invalid.scenario.load.hotKeyCount = 1_000_001;
    expect(() => validateWorkspace(invalid)).toThrow(/Hot key count/);
  });
});
