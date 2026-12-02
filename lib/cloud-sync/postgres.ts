import type { Pool, PoolClient } from "pg";
import type { LearnerAuthRepository, LoginAttempt } from "./learner-auth";
import type { AuthorizedResult, CloudSyncRepository, CloudWorkspace, LearnerWorkspaceTransaction } from "./repository";
import { validateWorkspace } from "../workspace/validation";

type StoredResult =
  | { status: "ok"; revision: number; document: CloudWorkspace["document"] }
  | { status: "unauthorized" | "not_found" | "invalid" | "conflict" };

function schemaIdentifier(schema: string): string {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(schema)) throw new Error("Invalid database schema");
  return schema;
}

function storedResult(value: unknown): StoredResult {
  if (!value || typeof value !== "object" || !("status" in value)) throw new Error("Invalid database response");
  const record = value as Record<string, unknown>;
  if (record.status === "ok") {
    if (typeof record.revision !== "number" || !Number.isSafeInteger(record.revision)) throw new Error("Invalid stored workspace");
    validateWorkspace(record.document);
    return { status: "ok", revision: record.revision, document: record.document };
  }
  if (record.status === "unauthorized" || record.status === "not_found" || record.status === "invalid" || record.status === "conflict") {
    return { status: record.status };
  }
  throw new Error("Invalid database response");
}

export async function withDatabaseTransaction<T>(pool: Pool, operation: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let destroyed = false;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '10s'; SET LOCAL idle_in_transaction_session_timeout = '15s'");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); }
    catch { client.release(true); destroyed = true; throw error; }
    throw error;
  } finally {
    if (!destroyed) client.release();
  }
}

export class PostgresLearnerAuthRepository implements LearnerAuthRepository {
  private readonly schema: string;
  constructor(private readonly pool: Pool, schema = "breakpoint_private") { this.schema = schemaIdentifier(schema); }

  async attemptLogin(input: Parameters<LearnerAuthRepository["attemptLogin"]>[0]): Promise<LoginAttempt> {
    if (input.sessionLifetimeSeconds !== 7 * 24 * 60 * 60) throw new Error("Unsupported session lifetime");
    return withDatabaseTransaction(this.pool, async (client) => {
      const result = await client.query<{ status: string }>(
        `SELECT ${this.schema}.login_learner(decode($1, 'hex'), decode($2, 'hex'), $3, decode($4, 'hex')) AS status`,
        [input.clientId, input.keyDigest, input.displayName, input.sessionDigest],
      );
      const status = result.rows[0]?.status;
      if (status !== "accepted" && status !== "rejected" && status !== "limited" && status !== "session_limit") throw new Error("Invalid database response");
      return { status };
    });
  }
}

export class PostgresCloudSyncRepository implements CloudSyncRepository {
  private readonly schema: string;
  constructor(private readonly pool: Pool, schema = "breakpoint_private", private readonly expectedLearnerId?: string) {
    this.schema = schemaIdentifier(schema);
  }

  async withAuthorizedSession<T>(sessionDigest: string, operation: (transaction: LearnerWorkspaceTransaction) => Promise<T>): Promise<AuthorizedResult<T>> {
    return withDatabaseTransaction(this.pool, async (client) => {
      const session = await client.query<{ learner_id: string | null }>(
        `SELECT ${this.schema}.lock_learner_session(decode($1, 'hex')) AS learner_id`, [sessionDigest],
      );
      if (!session.rows[0]?.learner_id || (this.expectedLearnerId && session.rows[0].learner_id !== this.expectedLearnerId)) {
        return { authorized: false };
      }
      let previous: number | null | undefined;
      let previousLab: string | undefined;
      const value = await operation({
        read: async (labId) => {
          const result = storedResult((await client.query<{ result: unknown }>(
            `SELECT ${this.schema}.read_learner_workspace(decode($1, 'hex'), $2) AS result`, [sessionDigest, labId],
          )).rows[0]?.result);
          previousLab = labId;
          if (result.status === "not_found") { previous = null; return null; }
          if (result.status !== "ok") throw new Error("Workspace read failed");
          previous = result.revision;
          return { revision: result.revision, document: result.document };
        },
        write: async (labId, workspace) => {
          if (previousLab !== labId || previous === undefined || workspace.revision !== (previous ?? 0) + 1) throw new Error("Workspace was not read before writing");
          const result = storedResult((await client.query<{ result: unknown }>(
            `SELECT ${this.schema}.write_learner_workspace(decode($1, 'hex'), $2, $3, $4::jsonb) AS result`,
            [sessionDigest, labId, previous, JSON.stringify(workspace.document)],
          )).rows[0]?.result);
          if (result.status !== "ok" || result.revision !== workspace.revision) throw new Error("Workspace write failed");
          previous = result.revision;
        },
      });
      return { authorized: true, value };
    });
  }
}
