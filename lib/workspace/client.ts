"use client";

import { createStore } from "zustand/vanilla";
import type { WorkspaceDocument, WorkspacePatch, WorkspaceStatus } from "./types";
import { validateWorkspace } from "./validation";

export interface WorkspaceClientState {
  document: WorkspaceDocument | null;
  status: WorkspaceStatus;
  error: string | null;
  update(patch: WorkspacePatch): void;
  replaceIfUnchanged(expected: WorkspaceDocument, patch: WorkspacePatch): boolean;
  reload(): void;
}

class RequestError extends Error {
  constructor(message: string, public readonly conflict = false) { super(message); }
}

async function decode(response: Response): Promise<WorkspaceDocument> {
  let body: unknown;
  try { body = await response.json(); }
  catch { throw new RequestError("The local server returned an unreadable response."); }
  if (!response.ok) {
    const message = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "The local workspace could not be saved or loaded.";
    throw new RequestError(message, response.status === 409);
  }
  validateWorkspace(body);
  return body;
}

export function createWorkspaceClient(fetcher: typeof fetch = (...args) => fetch(...args), debounceMs = 400, endpoint = "/api/workspace") {
  let initialized = false;
  let generation = 0;
  let edits = 0;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> | null = null;

  async function request(options: RequestInit): Promise<WorkspaceDocument> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try { return await decode(await fetcher(endpoint, { ...options, signal: controller.signal })); }
    catch (error) {
      if (controller.signal.aborted) throw new RequestError("The local server timed out. Your draft is not confirmed saved; reload to check disk state.");
      throw error;
    } finally { clearTimeout(timeout); }
  }

  const store = createStore<WorkspaceClientState>(() => ({
    document: null, status: "loading", error: null,
    update(patch) {
      const current = store.getState();
      if (!current.document || current.status === "loading") return;
      const document = { ...current.document, ...structuredClone(patch) };
      edits++;
      dirty = true;
      if (timer) clearTimeout(timer);
      if (current.status === "conflict") {
        store.setState({ document });
        return;
      }
      store.setState({ document, status: "saving", error: null });
      timer = setTimeout(() => { timer = undefined; void save(); }, debounceMs);
    },
    replaceIfUnchanged(expected, patch) {
      const current = store.getState();
      if (current.status !== "saved" || current.document !== expected) return false;
      current.update(patch);
      return true;
    },
    reload() { void load(); },
  }));

  async function save(): Promise<void> {
    if (inFlight || !dirty || store.getState().status === "conflict" || store.getState().status === "loading") return;
    const document = store.getState().document;
    if (!document) return;
    const submittedEdits = edits;
    const submittedGeneration = generation;
    dirty = false;
    const operation = (async () => {
      try {
        const saved = await request({
          method: "PUT", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(document), cache: "no-store",
        });
        if (submittedGeneration !== generation) return;
        const current = store.getState().document!;
        store.setState({
          document: { ...current, revision: saved.revision },
          status: edits === submittedEdits ? "saved" : "saving", error: null,
        });
      } catch (error) {
        if (submittedGeneration !== generation) return;
        dirty = true;
        store.setState({
          status: error instanceof RequestError && error.conflict ? "conflict" : "error",
          error: error instanceof Error ? error.message : "Local workspace request failed.",
        });
      }
    })();
    inFlight = operation;
    await operation;
    if (inFlight === operation) inFlight = null;
    if (submittedGeneration === generation && dirty && store.getState().status === "saving") await save();
  }

  async function load() {
    initialized = true;
    const requestedGeneration = ++generation;
    if (timer) clearTimeout(timer);
    timer = undefined;
    dirty = false;
    store.setState({ status: "loading", error: null });
    // A PUT cannot safely be aborted: the server may already have committed it.
    await inFlight;
    if (requestedGeneration !== generation) return;
    try {
      const document = await request({ cache: "no-store" });
      if (requestedGeneration !== generation) return;
      store.setState({ document, status: "saved", error: null });
    } catch (error) {
      if (requestedGeneration !== generation) return;
      store.setState({ status: "error", error: error instanceof Error ? error.message : "Could not load local workspace." });
    }
  }

  return {
    store,
    ensureLoaded() { if (!initialized) void load(); },
  };
}
