import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createWorkspace } from "../workspace/validation";
import { createPlaygroundWorkspace } from "../workspace/playground";
import { getLab, labs } from "../../scenarios/catalog";
import { TransactionalCloudSyncRepository, type CloudWorkspace, type SyncDatabase, type SyncDatabaseTransaction } from "./repository";
import { CloudSyncService } from "./service";

const tokenA = "a".repeat(64);
const tokenB = "b".repeat(64);
const tokenReplacement = "c".repeat(64);
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
type Key = { learner: string; revoked: boolean; expires: number };
type Session = { key: string; revoked: boolean; expires: number };

// Transactional test double only; it is not a production persistence adapter.
class TestDatabase implements SyncDatabase {
  keys = new Map<string, Key>();
  sessions = new Map<string, Session>();
  rows = new Map<string, CloudWorkspace>();
  now = 100;
  private queue: Promise<void> = Promise.resolve();

  add(key: string, learner: string, token: string) {
    this.keys.set(key, { learner, revoked: false, expires: 200 });
    this.sessions.set(digest(token), { key, revoked: false, expires: 200 });
  }

  private async locked<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.queue;
    let release!: () => void;
    this.queue = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try { return await fn(); } finally { release(); }
  }

  async replace(oldKey: string, newKey: string, newToken: string) {
    await this.locked(async () => {
      const old = this.keys.get(oldKey)!;
      old.revoked = true;
      for (const session of this.sessions.values()) if (session.key === oldKey) session.revoked = true;
      this.add(newKey, old.learner, newToken);
    });
  }

  async transaction<T>(operation: (tx: SyncDatabaseTransaction) => Promise<T>): Promise<T> {
    return this.locked(async () => {
      const rows = structuredClone(this.rows);
      const tx: SyncDatabaseTransaction = {
        lockSessionByDigest: async (sessionDigest) => {
          const session = this.sessions.get(sessionDigest);
          const key = session && this.keys.get(session.key);
          return session && key ? {
            learnerId: key.learner, sessionRevoked: session.revoked, sessionExpiresAt: session.expires,
            keyRevoked: key.revoked, keyExpiresAt: key.expires, databaseNow: this.now,
          } : null;
        },
        readWorkspace: async (learnerId, labId) => structuredClone(rows.get(`${learnerId}:${labId}`) ?? null),
        writeWorkspace: async (learnerId, labId, value) => { rows.set(`${learnerId}:${labId}`, structuredClone(value)); },
      };
      const value = await operation(tx);
      this.rows = rows;
      return value;
    });
  }
}

function setup() {
  const repository = new TestDatabase();
  repository.add("key-a", "learner-a", tokenA);
  repository.add("key-b", "learner-b", tokenB);
  return { repository, service: new CloudSyncService(new TransactionalCloudSyncRepository(repository)) };
}

describe("cloud sync core (no production adapter)", () => {
  it("supports catalog IDs above 99 without conflating them with legacy IDs", async () => {
    const lab = { ...getLab("02")!, id: "100" };
    labs.push(lab);
    try {
      const { service } = setup();
      const workspace = createWorkspace("100");
      expect(await service.upload(tokenA, "100", null, workspace)).toEqual({ ok: true, value: { revision: 1, document: workspace } });
      expect(await service.download(tokenA, "100")).toMatchObject({ ok: true, value: { revision: 1 } });
      expect(await service.download(tokenA, "02")).toEqual({ ok: false, code: "NOT_FOUND" });
      expect(await service.download(tokenA, "1".repeat(65))).toEqual({ ok: false, code: "INVALID_LAB" });
    } finally { labs.splice(labs.indexOf(lab), 1); }
  });

  it("supports an isolated playground and preserves legacy revision zero", async () => {
    const { repository, service } = setup();
    const playground = createPlaygroundWorkspace();
    expect(await service.upload(tokenA, "playground", null, playground)).toMatchObject({ ok: true, value: { revision: 1 } });
    expect(await service.download(tokenA, "01")).toEqual({ ok: false, code: "NOT_FOUND" });
    const legacy = createWorkspace("01");
    repository.rows.set("learner-a:01", { revision: 0, document: legacy });
    expect(await service.download(tokenA, "01")).toEqual({ ok: true, value: { revision: 0, document: legacy } });
    expect(await service.upload(tokenA, "01", 0, legacy)).toMatchObject({ ok: true, value: { revision: 1 } });
  });

  it("isolates learners and labs, preserving the shared lab 01 interview document", async () => {
    const { service } = setup();
    const workspace = createWorkspace("01");
    workspace.revision = 42;
    workspace.interview.notes = "Keep the interview";
    workspace.graph.name = "Shared graph";
    expect(await service.upload(tokenA, "01", null, workspace)).toEqual({ ok: true, value: { revision: 1, document: workspace } });
    expect(await service.download(tokenA, "01")).toEqual({ ok: true, value: { revision: 1, document: workspace } });
    expect(await service.download(tokenB, "01")).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await service.download(tokenA, "02")).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await service.upload(tokenB, "01", 1, createWorkspace())).toEqual({ ok: false, code: "NOT_FOUND" });
    expect(await service.upload(tokenB, "01", null, createWorkspace())).toMatchObject({ ok: true });
    expect(await service.download(tokenA, "01")).toEqual({ ok: true, value: { revision: 1, document: workspace } });
  });

  it("distinguishes create, missing, stale and concurrent updates", async () => {
    const { service } = setup();
    const draft = createWorkspace();
    expect(await service.upload(tokenA, "01", 1, draft)).toEqual({ ok: false, code: "NOT_FOUND" });
    const creates = await Promise.all([service.upload(tokenA, "01", null, draft), service.upload(tokenA, "01", null, draft)]);
    expect(creates.filter((result) => result.ok)).toHaveLength(1);
    expect(creates.filter((result) => !result.ok)).toEqual([{ ok: false, code: "CONFLICT" }]);
    const first = structuredClone(draft);
    const second = structuredClone(draft);
    first.interview.notes = "first";
    second.interview.notes = "second";
    const writes = await Promise.all([service.upload(tokenA, "01", 1, first), service.upload(tokenA, "01", 1, second)]);
    expect(writes.filter((result) => result.ok)).toHaveLength(1);
    expect(writes.filter((result) => !result.ok)).toEqual([{ ok: false, code: "CONFLICT" }]);
    expect(await service.upload(tokenA, "01", 1, draft)).toEqual({ ok: false, code: "CONFLICT" });
    const saved = await service.download(tokenA, "01");
    expect(saved).toMatchObject({ ok: true, value: { revision: 2 } });
    if (saved.ok) expect(["first", "second"]).toContain(saved.value.document.interview.notes);
  });

  it.each(["session-revoked", "session-expired", "key-revoked", "key-expired"] as const)("fails closed for %s on reads and writes", async (condition) => {
    const { repository, service } = setup();
    await service.upload(tokenA, "01", null, createWorkspace());
    const session = repository.sessions.get(digest(tokenA))!;
    const key = repository.keys.get("key-a")!;
    if (condition === "session-revoked") session.revoked = true;
    if (condition === "session-expired") session.expires = repository.now;
    if (condition === "key-revoked") key.revoked = true;
    if (condition === "key-expired") key.expires = repository.now;
    expect(await service.download(tokenA, "01")).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(await service.upload(tokenA, "01", 1, createWorkspace())).toEqual({ ok: false, code: "UNAUTHORIZED" });
  });

  it("keeps work across replacement while invalidating old sessions and serializing writes", async () => {
    const { repository, service } = setup();
    const anotherOldToken = "d".repeat(64);
    repository.sessions.set(digest(anotherOldToken), { key: "key-a", revoked: false, expires: 200 });
    await service.upload(tokenA, "01", null, createWorkspace());
    const changed = createWorkspace();
    changed.interview.notes = "Before replacement";
    const [write] = await Promise.all([
      service.upload(tokenA, "01", 1, changed),
      repository.replace("key-a", "key-new", tokenReplacement),
    ]);
    expect(write).toMatchObject({ ok: true });
    expect(await service.download(tokenA, "01")).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(await service.download(anotherOldToken, "01")).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(await service.upload(tokenA, "01", 2, changed)).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(await service.download(tokenReplacement, "01")).toEqual({ ok: true, value: { revision: 2, document: changed } });
    expect(await service.download(tokenB, "01")).toEqual({ ok: false, code: "NOT_FOUND" });
  });

  it("rejects a write queued behind key replacement without changing the saved work", async () => {
    const { repository, service } = setup();
    const document = createWorkspace();
    await service.upload(tokenA, "01", null, document);
    const changed = createWorkspace();
    changed.interview.notes = "Should not save";
    const [, write] = await Promise.all([
      repository.replace("key-a", "key-new", tokenReplacement),
      service.upload(tokenA, "01", 1, changed),
    ]);
    expect(write).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(await service.download(tokenReplacement, "01")).toEqual({ ok: true, value: { revision: 1, document } });
  });

  it("snapshots an upload before awaiting the transaction and prevents revision overflow", async () => {
    const { repository, service } = setup();
    const draft = createWorkspace();
    draft.interview.notes = "Snapshot";
    const upload = service.upload(tokenA, "01", null, draft);
    draft.interview.notes = "Changed after upload started";
    expect(await upload).toMatchObject({ ok: true, value: { document: { interview: { notes: "Snapshot" } } } });
    const saved = repository.rows.get("learner-a:01")!;
    saved.revision = Number.MAX_SAFE_INTEGER;
    expect(await service.upload(tokenA, "01", Number.MAX_SAFE_INTEGER, draft)).toEqual({ ok: false, code: "INVALID_REVISION" });
    expect((await service.download(tokenA, "01"))).toMatchObject({ ok: true, value: { revision: Number.MAX_SAFE_INTEGER, document: { interview: { notes: "Snapshot" } } } });
  });

  it("rejects malformed identifiers, revisions and documents without changing data", async () => {
    const { service } = setup();
    const document = createWorkspace();
    await service.upload(tokenA, "01", null, document);
    for (const lab of ["../01", "99", "1", "__proto__"]) {
      expect(await service.download(tokenA, lab)).toEqual({ ok: false, code: "INVALID_LAB" });
    }
    for (const revision of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, undefined, "1"]) {
      expect(await service.upload(tokenA, "01", revision, document)).toEqual({ ok: false, code: "INVALID_REVISION" });
    }
    const invalid = structuredClone(document);
    invalid.graph.nodes[0].config.poolSize = 0;
    const prototype = JSON.parse(JSON.stringify(document).replace('"schemaVersion":1', '"__proto__":{"polluted":true},"schemaVersion":1'));
    const huge = structuredClone(document);
    huge.interview.notes = "x".repeat(1_048_577);
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    for (const value of [invalid, prototype, huge, cyclic, null]) {
      expect(await service.upload(tokenA, "01", 1, value)).toEqual({ ok: false, code: "INVALID_DOCUMENT" });
    }
    expect(await service.download(tokenA, "01")).toEqual({ ok: true, value: { revision: 1, document } });
  });

  it("does not expose credentials or backend failures and rejects corrupt stored documents", async () => {
    const { repository, service } = setup();
    const log = vi.spyOn(console, "error");
    expect(await service.download("not-a-session", "01")).toEqual({ ok: false, code: "UNAUTHORIZED" });
    expect(await service.download("e".repeat(64), "01")).toEqual({ ok: false, code: "UNAUTHORIZED" });
    const failing = new CloudSyncService({ withAuthorizedSession: async () => { throw new Error(tokenA); } });
    expect(await failing.download(tokenA, "01")).toEqual({ ok: false, code: "UNAVAILABLE" });
    repository.rows.set("learner-a:01", { revision: 1, document: {} as CloudWorkspace["document"] });
    expect(await service.download(tokenA, "01")).toEqual({ ok: false, code: "UNAVAILABLE" });
    expect(await service.upload(tokenA, "01", 1, createWorkspace())).toEqual({ ok: false, code: "UNAVAILABLE" });
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
