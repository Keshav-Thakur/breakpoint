import { createHash } from "node:crypto";
import { getLab } from "../../scenarios/catalog";
import { PLAYGROUND_ID } from "../workspace/playground";
import { MAX_WORKSPACE_BYTES, type WorkspaceDocument } from "../workspace/types";
import { validateWorkspace } from "../workspace/validation";
import type { CloudSyncRepository, CloudWorkspace } from "./repository";

export type SyncError = "UNAUTHORIZED" | "INVALID_LAB" | "INVALID_DOCUMENT" | "INVALID_REVISION" | "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE";
export type SyncResult<T> = { ok: true; value: T } | { ok: false; code: SyncError };

const error = (code: SyncError): SyncResult<never> => ({ ok: false, code });

function sessionDigest(token: unknown): string | null {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return null;
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function validLab(labId: unknown): labId is string {
  return labId === PLAYGROUND_ID ||
    (typeof labId === "string" && labId.length >= 2 && labId.length <= 64 && !/[^0-9]/.test(labId) && !!getLab(labId));
}

function snapshot(value: unknown): WorkspaceDocument {
  const json = JSON.stringify(value);
  if (typeof json !== "string" || Buffer.byteLength(json, "utf8") > MAX_WORKSPACE_BYTES) throw new Error("Invalid document");
  const copy: unknown = JSON.parse(json);
  validateWorkspace(copy);
  return copy;
}

function validCloudWorkspace(value: CloudWorkspace): CloudWorkspace {
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) throw new Error("Invalid stored revision");
  return { revision: value.revision, document: snapshot(value.document) };
}

export class CloudSyncService {
  constructor(private readonly repository: CloudSyncRepository) {}

  async download(token: unknown, labId: unknown): Promise<SyncResult<CloudWorkspace>> {
    const digest = sessionDigest(token);
    if (!digest) return error("UNAUTHORIZED");
    if (!validLab(labId)) return error("INVALID_LAB");
    try {
      const result = await this.repository.withAuthorizedSession(digest, async (transaction): Promise<SyncResult<CloudWorkspace>> => {
        const found = await transaction.read(labId);
        return found === null ? error("NOT_FOUND") : { ok: true, value: validCloudWorkspace(found) };
      });
      return result.authorized ? result.value : error("UNAUTHORIZED");
    } catch {
      return error("UNAVAILABLE");
    }
  }

  // null means create only; a non-negative cloud revision means update only.
  async upload(token: unknown, labId: unknown, expectedRevision: unknown, document: unknown): Promise<SyncResult<CloudWorkspace>> {
    const digest = sessionDigest(token);
    if (!digest) return error("UNAUTHORIZED");
    if (!validLab(labId)) return error("INVALID_LAB");
    if (expectedRevision !== null && (!Number.isSafeInteger(expectedRevision) || (expectedRevision as number) < 0)) return error("INVALID_REVISION");
    let draft: WorkspaceDocument;
    try { draft = snapshot(document); } catch { return error("INVALID_DOCUMENT"); }
    try {
      const result = await this.repository.withAuthorizedSession(digest, async (transaction): Promise<SyncResult<CloudWorkspace>> => {
        const current = await transaction.read(labId);
        if (current === null && expectedRevision !== null) return error("NOT_FOUND");
        if (current !== null) {
          const checked = validCloudWorkspace(current);
          if (expectedRevision === null || checked.revision !== expectedRevision) return error("CONFLICT");
          if (checked.revision === Number.MAX_SAFE_INTEGER) return error("INVALID_REVISION");
        }
        const saved = { revision: current === null ? 1 : current.revision + 1, document: draft };
        await transaction.write(labId, saved);
        return { ok: true, value: validCloudWorkspace(saved) };
      });
      return result.authorized ? result.value : error("UNAUTHORIZED");
    } catch {
      return error("UNAVAILABLE");
    }
  }
}
