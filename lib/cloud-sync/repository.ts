import type { WorkspaceDocument } from "../workspace/types";

export interface CloudWorkspace {
  revision: number;
  document: WorkspaceDocument;
}

/**
 * An authorized, transaction-scoped view of one stable learner's workspaces.
 * The implementation must not accept a caller-supplied learner or key ID.
 */
export interface LearnerWorkspaceTransaction {
  read(labId: string): Promise<CloudWorkspace | null>;
  write(labId: string, workspace: CloudWorkspace): Promise<void>;
}

export type AuthorizedResult<T> =
  | { authorized: false }
  | { authorized: true; value: T };

/**
 * Trusted server-only repository contract, not an authentication implementation.
 *
 * Resolve the SHA-256 session digest and, in the same transaction as the
 * callback, lock the stable learner, its key and session; re-read and check
 * both revocations and expirations against database time after acquiring locks.
 * Serialize all workspace operations and key replacement for that learner,
 * including creation when no workspace row exists. Commit before returning.
 * Roll back on any callback or commit failure. Never expose a transaction
 * outside the callback or log its digest.
 */
export interface CloudSyncRepository {
  withAuthorizedSession<T>(
    sessionDigest: string,
    operation: (transaction: LearnerWorkspaceTransaction) => Promise<T>,
  ): Promise<AuthorizedResult<T>>;
}

export interface LockedSession {
  learnerId: string;
  sessionRevoked: boolean;
  sessionExpiresAt: number;
  keyRevoked: boolean;
  keyExpiresAt: number | null;
  databaseNow: number;
}

/**
 * Infrastructure port: lockSessionByDigest must lock the learner, key and
 * session in that order, re-read their relationship and sample database time
 * after all locks are acquired. All times are epoch milliseconds.
 */
export interface SyncDatabaseTransaction {
  lockSessionByDigest(digest: string): Promise<LockedSession | null>;
  readWorkspace(learnerId: string, labId: string): Promise<CloudWorkspace | null>;
  writeWorkspace(learnerId: string, labId: string, workspace: CloudWorkspace): Promise<void>;
}

export interface SyncDatabase {
  // Must commit before resolving and roll back on errors, retaining locks through commit.
  transaction<T>(operation: (transaction: SyncDatabaseTransaction) => Promise<T>): Promise<T>;
}

/** Authentication and learner scoping atop a trusted transactional adapter. */
export class TransactionalCloudSyncRepository implements CloudSyncRepository {
  constructor(private readonly database: SyncDatabase) {}

  withAuthorizedSession<T>(sessionDigest: string, operation: (transaction: LearnerWorkspaceTransaction) => Promise<T>): Promise<AuthorizedResult<T>> {
    return this.database.transaction(async (transaction) => {
      const session = await transaction.lockSessionByDigest(sessionDigest);
      if (!session || !session.learnerId || session.sessionRevoked !== false || session.keyRevoked !== false ||
          !Number.isFinite(session.databaseNow) || !Number.isFinite(session.sessionExpiresAt) ||
          session.sessionExpiresAt <= session.databaseNow ||
          (session.keyExpiresAt !== null && (!Number.isFinite(session.keyExpiresAt) || session.keyExpiresAt <= session.databaseNow))) {
        return { authorized: false };
      }
      const learnerId = session.learnerId;
      const value = await operation({
        read: (labId) => transaction.readWorkspace(learnerId, labId),
        write: (labId, workspace) => transaction.writeWorkspace(learnerId, labId, workspace),
      });
      return { authorized: true, value };
    });
  }
}
