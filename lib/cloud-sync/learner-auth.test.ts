import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { LearnerAuthService, type LearnerAuthRepository } from "./learner-auth";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const clientId = "a".repeat(64);
const key = "b".repeat(64);

describe("learner authentication core", () => {
  it("passes only digests to an atomic repository and returns a fresh session secret", async () => {
    const attemptLogin = vi.fn<LearnerAuthRepository["attemptLogin"]>().mockResolvedValue({ status: "accepted" });
    const service = new LearnerAuthService({ attemptLogin });
    const first = await service.login(clientId, "  Learner  ", key);
    const second = await service.login(clientId, "Learner", key);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) throw new Error("Login failed");
    expect(first.token).toMatch(/^[0-9a-f]{64}$/);
    expect(first.token).not.toBe(second.token);
    expect(attemptLogin.mock.calls[0][0]).toEqual({
      clientId, keyDigest: hash(key), displayName: "Learner",
      sessionDigest: hash(first.token), sessionLifetimeSeconds: first.lifetimeSeconds,
    });
  });

  it("fails closed for malformed input, rejected keys, rate limits and repository outages", async () => {
    const attemptLogin = vi.fn<LearnerAuthRepository["attemptLogin"]>();
    const service = new LearnerAuthService({ attemptLogin });
    expect(await service.login("bad", "Learner", key)).toEqual({ ok: false, code: "UNAVAILABLE" });
    expect(attemptLogin).not.toHaveBeenCalled();
    attemptLogin.mockResolvedValue({ status: "rejected" });
    expect(await service.login(clientId, " ", key)).toEqual({ ok: false, code: "INVALID_CREDENTIALS" });
    expect(await service.login(clientId, "Learner", "bad")).toEqual({ ok: false, code: "INVALID_CREDENTIALS" });
    expect(attemptLogin).toHaveBeenCalledTimes(2);
    attemptLogin.mockResolvedValueOnce({ status: "rejected" })
      .mockResolvedValueOnce({ status: "limited" })
      .mockResolvedValueOnce({ status: "session_limit" })
      .mockRejectedValueOnce(new Error("backend details"));
    expect(await service.login(clientId, "Learner", key)).toEqual({ ok: false, code: "INVALID_CREDENTIALS" });
    expect(await service.login(clientId, "Learner", key)).toEqual({ ok: false, code: "RATE_LIMITED" });
    expect(await service.login(clientId, "Learner", key)).toEqual({ ok: false, code: "SESSION_LIMIT" });
    expect(await service.login(clientId, "Learner", key)).toEqual({ ok: false, code: "UNAVAILABLE" });
  });
});
