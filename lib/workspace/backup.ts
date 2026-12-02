import { MAX_WORKSPACE_BYTES, type WorkspaceDocument } from "./types";
import { validateWorkspace } from "./validation";

export const MAX_BACKUP_BYTES = MAX_WORKSPACE_BYTES + 4096;

export function createWorkspaceBackup(labId: string, document: WorkspaceDocument): string {
  validateWorkspace(document);
  return JSON.stringify({ format: "breakpoint-workspace", version: 1, labId, document });
}

export function readWorkspaceBackup(contents: string, labId: string): WorkspaceDocument {
  if (new TextEncoder().encode(contents).byteLength > MAX_BACKUP_BYTES) throw new Error("Backup exceeds the size limit.");
  let value: unknown;
  try { value = JSON.parse(contents); }
  catch { throw new Error("Backup is not valid JSON."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Not a Breakpoint workspace backup.");
  const record = value as Record<string, unknown>;
  if (record.format !== "breakpoint-workspace" || record.version !== 1) throw new Error("Unsupported Breakpoint backup format.");
  if (record.labId !== labId) throw new Error("This backup belongs to a different lab or workspace. Open that workspace to restore it.");
  validateWorkspace(record.document);
  return record.document;
}
