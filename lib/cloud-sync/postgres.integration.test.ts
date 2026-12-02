import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { createWorkspace } from "../workspace/validation";
import { LearnerAuthService } from "./learner-auth";
import { PostgresCloudSyncRepository, PostgresLearnerAuthRepository } from "./postgres";
import { CloudSyncService } from "./service";

const { SUPABASE_DB_PASSWORD: password, SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_CA_FILE: caFile } = process.env;
const enabled = process.env.BREAKPOINT_RUN_DB_TESTS === "1";
const schema = `breakpoint_test_${randomBytes(8).toString("hex")}`;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const keyA = "1".repeat(64), keyB = "2".repeat(64), clientId = "3".repeat(64);
let pool: Pool;
let created = false;

describe.skipIf(!enabled)("PostgreSQL learner adapters (isolated integration database)", () => {
  beforeAll(async () => {
    if (!host || !user || !password || !caFile) throw new Error("Missing test database configuration");
    pool = new Pool({ host, user, password, database: "postgres", max: 3,
      ssl: { ca: await readFile(caFile), rejectUnauthorized: true }, connectionTimeoutMillis: 10_000 });
    const scripts = await Promise.all([
      "../../supabase/migrations/202611270001_breakpoint_foundation.sql",
      "../../supabase/drafts/202611300001_learner_identity.sql",
      "../../supabase/drafts/202611300002_learner_runtime.sql",
    ].map(async (path) => (await readFile(new URL(path, import.meta.url), "utf8")).replaceAll("breakpoint_private", schema)));
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const sql of scripts) await client.query(sql);
      await client.query(`INSERT INTO ${schema}.access_keys (key_digest, display_name)
        VALUES (decode($1, 'hex'), 'First'), (decode($2, 'hex'), 'Second')`, [sha(keyA), sha(keyB)]);
      await client.query("COMMIT");
      created = true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }, 30_000);

  afterAll(async () => {
    try { if (created) await pool.query(`DROP SCHEMA ${schema} CASCADE`); }
    finally { if (pool) await pool.end(); }
  }, 30_000);

  it("authenticates, isolates learners and serializes conflicting updates", async () => {
    const auth = new LearnerAuthService(new PostgresLearnerAuthRepository(pool, schema));
    const first = await auth.login(clientId, "First", keyA);
    const second = await auth.login(clientId, "Second", keyB);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) throw new Error("Test login failed");
    const repository = new PostgresCloudSyncRepository(pool, schema);
    const service = new CloudSyncService(repository);
    const draft = createWorkspace("01");
    expect(await service.upload(first.token, "01", null, draft)).toMatchObject({ ok: true, value: { revision: 1 } });
    expect(await service.download(second.token, "01")).toEqual({ ok: false, code: "NOT_FOUND" });
    const changed = structuredClone(draft);
    changed.interview.notes = "changed";
    const results = await Promise.all([
      service.upload(first.token, "01", 1, draft),
      service.upload(first.token, "01", 1, changed),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([{ ok: false, code: "CONFLICT" }]);
    await expect(repository.withAuthorizedSession(sha(first.token), async (tx) => {
      const current = await tx.read("01");
      if (!current) throw new Error("Missing fixture");
      await tx.write("01", { ...current, revision: current.revision + 1 });
      throw new Error("Force rollback");
    })).rejects.toThrow("Force rollback");
    expect(await service.download(first.token, "01")).toMatchObject({ ok: true, value: { revision: 2 } });
    await pool.query(`UPDATE ${schema}.access_keys SET revoked_at = clock_timestamp() WHERE key_digest = decode($1, 'hex')`, [sha(keyA)]);
    expect(await service.download(first.token, "01")).toEqual({ ok: false, code: "UNAUTHORIZED" });
  }, 30_000);
});
