"use client";

import type { WorkspaceDocument } from "../workspace/types";
import { validateWorkspace } from "../workspace/validation";

export interface LearnerAccount { learnerId: string; displayName: string }
export interface CloudDraft { revision: number; document: WorkspaceDocument }

export class CloudRequestError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

export async function withAccountLock<T>(operation: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw new Error("Cloud sync requires browser support for cross-tab locks.");
  return navigator.locks.request("breakpoint-learner-account", operation);
}

async function request(path: string, options: RequestInit = {}): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new Error("The request failed or timed out. A cloud upload may have completed; refresh its state before retrying.");
  }
  let body: unknown;
  try { body = await response.json(); }
  catch { throw new Error("The server returned an unreadable response."); }
  if (!response.ok) {
    const error = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : "Cloud request failed.";
    throw new CloudRequestError(error, response.status);
  }
  return body;
}

export async function currentAccount(): Promise<LearnerAccount | null> {
  const body = await request("/api/learner/session");
  if (!body || typeof body !== "object" || !("signedIn" in body)) throw new Error("Invalid session response.");
  if (body.signedIn === false) return null;
  if (body.signedIn !== true || !("learnerId" in body) || typeof body.learnerId !== "string" ||
      !("displayName" in body) || typeof body.displayName !== "string") throw new Error("Invalid session response.");
  return { learnerId: body.learnerId, displayName: body.displayName };
}

export async function signIn(name: string, key: string): Promise<void> {
  await request("/api/learner/session", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, key }),
  });
}

export async function signOut(): Promise<void> {
  await request("/api/learner/session", { method: "DELETE" });
}

function cloudDraft(body: unknown, account: LearnerAccount): CloudDraft {
  if (!body || typeof body !== "object" || !("learnerId" in body) || body.learnerId !== account.learnerId ||
      !("revision" in body) || typeof body.revision !== "number" || !Number.isSafeInteger(body.revision) ||
      body.revision < 0 || !("document" in body)) throw new Error("Invalid cloud workspace response.");
  validateWorkspace(body.document);
  return { revision: body.revision, document: body.document };
}

export async function downloadCloud(account: LearnerAccount, labId: string): Promise<CloudDraft | null> {
  try {
    return cloudDraft(await request(`/api/learner/workspaces/${encodeURIComponent(labId)}`, {
      headers: { "X-Breakpoint-Learner": account.learnerId },
    }), account);
  } catch (error) {
    if (error instanceof CloudRequestError && error.status === 404) return null;
    throw error;
  }
}

export async function uploadCloud(account: LearnerAccount, labId: string, revision: number | null, document: WorkspaceDocument): Promise<CloudDraft> {
  return cloudDraft(await request(`/api/learner/workspaces/${encodeURIComponent(labId)}`, {
    method: "PUT", headers: { "Content-Type": "application/json", "X-Breakpoint-Learner": account.learnerId },
    body: JSON.stringify({ expectedRevision: revision, document }),
  }), account);
}
