import { createHash, randomBytes } from "node:crypto";

export type LoginAttempt =
  | { status: "accepted" }
  | { status: "rejected" }
  | { status: "limited" }
  | { status: "session_limit" };

/**
 * An implementation must enforce shared client and global limits before
 * checking the key. It must atomically validate key name, revocation and
 * expiry, and insert the session with a database-clock expiry before returning.
 */
export interface LearnerAuthRepository {
  attemptLogin(input: {
    clientId: string;
    keyDigest: string | null;
    displayName: string | null;
    sessionDigest: string;
    sessionLifetimeSeconds: number;
  }): Promise<LoginAttempt>;
}

export type LearnerLoginResult =
  | { ok: true; token: string; lifetimeSeconds: number }
  | { ok: false; code: "INVALID_CREDENTIALS" | "RATE_LIMITED" | "SESSION_LIMIT" | "UNAVAILABLE" };

const SESSION_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
const digest = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

export class LearnerAuthService {
  constructor(private readonly repository: LearnerAuthRepository) {}

  async login(clientId: unknown, displayName: unknown, accessKey: unknown): Promise<LearnerLoginResult> {
    if (typeof clientId !== "string" || !/^[0-9a-f]{64}$/.test(clientId)) {
      return { ok: false, code: "UNAVAILABLE" };
    }
    const name = typeof displayName === "string" && displayName.trim().length >= 1 && displayName.trim().length <= 100
      ? displayName.trim() : null;
    const keyDigest = typeof accessKey === "string" && /^[0-9a-f]{64}$/.test(accessKey) ? digest(accessKey) : null;
    const token = randomBytes(32).toString("hex");
    try {
      const result = await this.repository.attemptLogin({
        clientId, keyDigest, displayName: name,
        sessionDigest: digest(token), sessionLifetimeSeconds: SESSION_LIFETIME_SECONDS,
      });
      if (result.status === "limited") return { ok: false, code: "RATE_LIMITED" };
      if (result.status === "session_limit") return { ok: false, code: "SESSION_LIMIT" };
      if (result.status !== "accepted" || !name || !keyDigest) return { ok: false, code: "INVALID_CREDENTIALS" };
      return { ok: true, token, lifetimeSeconds: SESSION_LIFETIME_SECONDS };
    } catch {
      return { ok: false, code: "UNAVAILABLE" };
    }
  }
}
