import { describe, expect, it, vi } from "vitest";
import { createWorkspaceClient } from "./client";
import { createWorkspace } from "./validation";
import type { WorkspaceDocument } from "./types";
import { createLabResetPatch } from "./reset-lab";
import { createIncidentScenario, createRepairedUrlShortenerGraph, createUrlShortenerGraph, createDefaultScenario } from "../../scenarios/lab-01-url-shortener";

function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("workspace autosave", () => {
  it("only replaces the saved draft observed before an asynchronous import", async () => {
    const initial = createWorkspace();
    const fetcher = vi.fn(async (_url: unknown, options?: RequestInit) => {
      if (options?.method !== "PUT") return Response.json(initial);
      const submitted = JSON.parse(options.body as string) as WorkspaceDocument;
      return Response.json({ ...submitted, revision: submitted.revision + 1 });
    });
    const { store, ensureLoaded } = createWorkspaceClient(fetcher as typeof fetch, 0);
    ensureLoaded();
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    const observed = store.getState().document!;
    store.getState().update({ interview: { ...observed.interview, notes: "new edit" } });
    expect(store.getState().replaceIfUnchanged(observed, { graph: createRepairedUrlShortenerGraph() })).toBe(false);
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    expect(store.getState().document!.interview.notes).toBe("new edit");
    const latest = store.getState().document!;
    expect(store.getState().replaceIfUnchanged(latest, { graph: createRepairedUrlShortenerGraph() })).toBe(true);
    expect(store.getState().document!.interview.notes).toBe("new edit");
    expect(store.getState().status).toBe("saving");
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
  });

  it("saves a restored starter after an in-flight edit without discarding interview notes", async () => {
    const pending = deferred();
    const submissions: WorkspaceDocument[] = [];
    const initial = createWorkspace();
    initial.interview.notes = "Keep these notes";
    const fetcher = vi.fn(async (_url: unknown, options?: RequestInit) => {
      if (options?.method !== "PUT") return Response.json(initial);
      const document = JSON.parse(options.body as string) as WorkspaceDocument;
      submissions.push(document);
      if (submissions.length === 1) return pending.promise;
      return Response.json({ ...document, revision: document.revision + 1 });
    });
    const { store, ensureLoaded } = createWorkspaceClient(fetcher as typeof fetch, 0);
    ensureLoaded();
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    store.getState().update({ graph: createRepairedUrlShortenerGraph(), scenario: createIncidentScenario() });
    await vi.waitFor(() => expect(submissions).toHaveLength(1));
    store.getState().update(createLabResetPatch());
    pending.resolve(Response.json({ ...submissions[0], revision: 1 }));
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    expect(submissions).toHaveLength(2);
    expect(submissions[1].revision).toBe(1);
    expect(submissions[1].graph).toEqual(createUrlShortenerGraph());
    expect(submissions[1].scenario).toEqual(createDefaultScenario());
    expect(submissions[1].interview.notes).toBe("Keep these notes");
  });

  it("hydrates once and preserves edits made during a serialized in-flight save", async () => {
    const pending = deferred();
    const submissions: WorkspaceDocument[] = [];
    const fetcher = vi.fn(async (_url: unknown, options?: RequestInit) => {
      if (options?.method !== "PUT") return Response.json(createWorkspace());
      const document = JSON.parse(options.body as string) as WorkspaceDocument;
      submissions.push(document);
      if (submissions.length === 1) return pending.promise;
      return Response.json({ ...document, revision: document.revision + 1 });
    });
    const { store, ensureLoaded } = createWorkspaceClient(fetcher as typeof fetch, 0);
    ensureLoaded();
    ensureLoaded();
    expect(store.getState().document).toBeNull();
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    expect(fetcher).toHaveBeenCalledTimes(1);
    store.getState().update({ interview: { ...store.getState().document!.interview, notes: "first edit" } });
    await vi.waitFor(() => expect(submissions).toHaveLength(1));
    store.getState().update({ interview: { ...store.getState().document!.interview, notes: "latest edit" } });
    expect(store.getState().document!.interview.notes).toBe("latest edit");
    pending.resolve(Response.json({ ...submissions[0], revision: 1 }));
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    expect(submissions).toHaveLength(2);
    expect(submissions[1].revision).toBe(1);
    expect(submissions[1].interview.notes).toBe("latest edit");
    expect(store.getState().document!.revision).toBe(2);
  });

  it("preserves unsaved changes on conflict, stops autosave, and explicitly reloads", async () => {
    const remote = createWorkspace();
    const fetcher = vi.fn(async (_url: unknown, options?: RequestInit) => options?.method === "PUT"
      ? Response.json({ error: "Another tab saved." }, { status: 409 })
      : Response.json(remote));
    const { store, ensureLoaded } = createWorkspaceClient(fetcher as typeof fetch, 0);
    ensureLoaded();
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    store.getState().update({ interview: { ...remote.interview, notes: "my draft" } });
    await vi.waitFor(() => expect(store.getState().status).toBe("conflict"));
    expect(store.getState().document!.interview.notes).toBe("my draft");
    store.getState().update({ interview: { ...remote.interview, notes: "keep editing" } });
    expect(store.getState().status).toBe("conflict");
    expect(fetcher).toHaveBeenCalledTimes(2);
    remote.revision = 2;
    remote.interview.notes = "other tab";
    store.getState().reload();
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    expect(store.getState().document!.interview.notes).toBe("other tab");
    expect(store.getState().document!.revision).toBe(2);
  });

  it("waits for a potentially committed PUT before reload and ignores its stale response", async () => {
    const pending = deferred();
    let remote = createWorkspace();
    let reads = 0;
    let submitted: WorkspaceDocument | null = null;
    const fetcher = vi.fn(async (_url: unknown, options?: RequestInit) => {
      if (options?.method === "PUT") {
        submitted = JSON.parse(options.body as string) as WorkspaceDocument;
        return pending.promise;
      }
      reads++;
      return Response.json(remote);
    });
    const { store, ensureLoaded } = createWorkspaceClient(fetcher as typeof fetch, 0);
    ensureLoaded();
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    store.getState().update({ interview: { ...remote.interview, notes: "submitted" } });
    await vi.waitFor(() => expect(submitted).not.toBeNull());
    store.getState().update({ interview: { ...remote.interview, notes: "discard me" } });
    store.getState().reload();
    expect(reads).toBe(1);
    remote = { ...submitted!, revision: 1 };
    pending.resolve(Response.json(remote));
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    expect(reads).toBe(2);
    expect(store.getState().document!.interview.notes).toBe("submitted");
    expect(store.getState().document!.revision).toBe(1);
  });

  it("retains drafts on network failure and retries after the next edit without falsely reporting saved", async () => {
    let failed = true;
    const fetcher = vi.fn(async (_url: unknown, options?: RequestInit) => {
      if (options?.method !== "PUT") return Response.json(createWorkspace());
      if (failed) throw new Error("Server unavailable");
      const document = JSON.parse(options.body as string) as WorkspaceDocument;
      return Response.json({ ...document, revision: document.revision + 1 });
    });
    const { store, ensureLoaded } = createWorkspaceClient(fetcher as typeof fetch, 0);
    ensureLoaded();
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    store.getState().update({ interview: { ...store.getState().document!.interview, notes: "preserve" } });
    await vi.waitFor(() => expect(store.getState().status).toBe("error"));
    expect(store.getState().document!.interview.notes).toBe("preserve");
    expect(store.getState().document!.revision).toBe(0);
    failed = false;
    store.getState().update({ interview: { ...store.getState().document!.interview, notes: "retry" } });
    await vi.waitFor(() => expect(store.getState().status).toBe("saved"));
    expect(store.getState().document!.revision).toBe(1);
  });
});
