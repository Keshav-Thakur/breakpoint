import { createWorkspace, validateWorkspace } from "./validation";
import type { WorkspaceDocument } from "./types";
import { createPlaygroundWorkspace, PLAYGROUND_ID } from "./playground";

const DATABASE = "breakpoint-workspaces";
const STORE = "workspaces";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    let blocked = false;
    request.onupgradeneeded = () => { request.result.createObjectStore(STORE); };
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Browser storage is blocked by another tab. Close other Breakpoint tabs and retry."));
    };
    request.onerror = () => reject(request.error ?? new Error("Could not open browser storage."));
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

export async function browserWorkspaceRequest(labId: string, method: "GET" | "PUT", draft?: WorkspaceDocument, signal?: AbortSignal): Promise<Response> {
  if (draft) validateWorkspace(draft);
  if (signal?.aborted) throw new DOMException("Request aborted.", "AbortError");
  const db = await openDatabase();
  try {
    return await new Promise<Response>((resolve, reject) => {
      if (signal?.aborted) { reject(new DOMException("Request aborted.", "AbortError")); return; }
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      let response: Response | undefined;
      let failure: unknown;
      const abort = () => tx.abort();
      signal?.addEventListener("abort", abort, { once: true });
      tx.oncomplete = () => {
        signal?.removeEventListener("abort", abort);
        if (response) resolve(response);
        else reject(new Error("Browser storage completed without a response."));
      };
      tx.onabort = () => {
        signal?.removeEventListener("abort", abort);
        reject(failure ?? tx.error ?? new Error("Browser storage transaction was aborted."));
      };
      const read = store.get(labId);
      read.onsuccess = () => {
        try {
          const current: unknown = read.result;
          if (current !== undefined) validateWorkspace(current);
          if (method === "GET") {
            const document = current ?? (labId === PLAYGROUND_ID ? createPlaygroundWorkspace() : createWorkspace(labId));
            if (current === undefined) store.add(document, labId);
            response = Response.json(document);
          } else if (!draft) {
            response = Response.json({ error: "Workspace draft is required." }, { status: 422 });
          } else if (current === undefined || current.revision !== draft.revision) {
            response = Response.json({ error: "Another tab changed this workspace. Your unsaved draft is preserved; reload explicitly to discard it." }, { status: 409 });
          } else if (draft.revision === Number.MAX_SAFE_INTEGER) {
            response = Response.json({ error: "Workspace revision limit reached." }, { status: 422 });
          } else {
            const saved = { ...draft, revision: draft.revision + 1 };
            store.put(saved, labId);
            response = Response.json(saved);
          }
        } catch (error) {
          failure = error;
          tx.abort();
        }
      };
    });
  } finally { db.close(); }
}

export function browserWorkspaceFetcher(labId: string): typeof fetch {
  return async (_input, options) => {
    const method = options?.method === "PUT" ? "PUT" : "GET";
    const draft: unknown = method === "PUT" && typeof options?.body === "string" ? JSON.parse(options.body) : undefined;
    if (draft !== undefined) validateWorkspace(draft);
    return browserWorkspaceRequest(labId, method, draft, options?.signal ?? undefined);
  };
}
