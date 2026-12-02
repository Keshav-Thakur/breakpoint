import { constants, promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { MAX_WORKSPACE_BYTES, type WorkspaceDocument } from "./types";
import { createWorkspace, validateWorkspace, WorkspaceError } from "./validation";

function isCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

export class WorkspaceRepository {
  private readonly file: string;
  private readonly lock: string;

  constructor(private readonly directory = path.join(process.cwd(), "data"), private readonly lockWaitMs = 2_000, private readonly labId = "01") {
    if (labId.length < 2 || labId.length > 64 || /[^0-9]/.test(labId)) throw new Error("Invalid lab identifier");
    const name = labId === "01" ? "workspace" : `lab-${labId}`;
    this.file = path.join(directory, `${name}.json`);
    this.lock = path.join(directory, `${name}.lock`);
  }

  private async readFile(): Promise<WorkspaceDocument | null> {
    let handle;
    try {
      handle = await fs.open(this.file, constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_WORKSPACE_BYTES) throw new WorkspaceError("CORRUPT_FILE", "Workspace file is not a bounded regular file. It has not been changed.");
      const buffer = Buffer.alloc(MAX_WORKSPACE_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const read = await handle.read(buffer, length, buffer.length - length, null);
        if (!read.bytesRead) break;
        length += read.bytesRead;
      }
      if (length > MAX_WORKSPACE_BYTES) throw new WorkspaceError("CORRUPT_FILE", "Workspace file exceeds 1 MiB. It has not been changed.");
      let document: unknown;
      try { document = JSON.parse(buffer.subarray(0, length).toString("utf8")); }
      catch { throw new WorkspaceError("CORRUPT_FILE", "Workspace JSON is corrupt. Restore or explicitly recover the file; it has not been changed."); }
      try { validateWorkspace(document); }
      catch (error) {
        if (error instanceof WorkspaceError && error.code === "UNSUPPORTED_VERSION") throw error;
        throw new WorkspaceError("CORRUPT_FILE", "Workspace content is invalid. Restore or explicitly recover the file; it has not been changed.");
      }
      return document;
    } catch (error) {
      if (isCode(error, "ENOENT")) return null;
      throw error;
    } finally { await handle?.close(); }
  }

  private async writeFile(document: WorkspaceDocument) {
    const temporary = path.join(this.directory, `lab-${this.labId}.${randomUUID()}.pending`);
    let handle;
    try {
      handle = await fs.open(temporary, "wx", 0o600);
      await handle.writeFile(JSON.stringify(document), "utf8");
      await handle.sync();
      await handle.close();
      handle = undefined;
      await fs.rename(temporary, this.file);
      const directoryHandle = await fs.open(this.directory, constants.O_RDONLY);
      try { await directoryHandle.sync(); }
      finally { await directoryHandle.close(); }
    } finally {
      await handle?.close();
      await fs.unlink(temporary).catch((error: unknown) => { if (!isCode(error, "ENOENT")) throw error; });
    }
  }

  private async withLock<T>(operation: () => Promise<T>): Promise<T> {
    let handle;
    const token = JSON.stringify({ pid: process.pid, token: randomUUID() });
    try {
      await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
      if (!(await fs.lstat(this.directory)).isDirectory()) throw new WorkspaceError("STORAGE_ERROR", "Workspace data path must be a real directory, not a link.");
      const deadline = Date.now() + this.lockWaitMs;
      for (;;) {
        try {
          handle = await fs.open(this.lock, "wx", 0o600);
          break;
        } catch (error) {
          if (!isCode(error, "EEXIST")) throw error;
          if (Date.now() >= deadline) throw new WorkspaceError("STORAGE_BUSY", "Workspace storage is locked. Stop other local servers before manually recovering an abandoned lock; no lock was removed.");
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      }
      await handle.writeFile(token);
      await handle.sync();
      return await operation();
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      throw new WorkspaceError("STORAGE_ERROR", "Local workspace storage failed. Your draft is not confirmed saved; reload to check disk state.");
    } finally {
      if (handle) {
        try {
          const held = await handle.stat();
          const current = await fs.lstat(this.lock);
          if (held.ino === current.ino && held.dev === current.dev) await fs.unlink(this.lock);
        } finally { await handle.close(); }
      }
    }
  }

  async read(): Promise<WorkspaceDocument> {
    return this.withLock(async () => {
      const existing = await this.readFile();
      if (existing) return existing;
      const initial = createWorkspace(this.labId);
      await this.writeFile(initial);
      return initial;
    });
  }

  async save(document: unknown): Promise<WorkspaceDocument> {
    validateWorkspace(document);
    const draft = structuredClone(document);
    return this.withLock(async () => {
      const existing = await this.readFile();
      if (!existing) throw new WorkspaceError("STORAGE_ERROR", "Workspace is missing. Reload to initialize it before saving.");
      if (existing.revision !== draft.revision) throw new WorkspaceError("CONFLICT", "This workspace changed in another tab or process. Your local draft is preserved; reload explicitly to discard it.");
      if (draft.revision === Number.MAX_SAFE_INTEGER) throw new WorkspaceError("INVALID_DOCUMENT", "Workspace revision limit reached. Saving cannot safely increment this document.");
      const saved = { ...draft, revision: draft.revision + 1 };
      await this.writeFile(saved);
      return saved;
    });
  }
}

export const workspaceRepository = new WorkspaceRepository();
