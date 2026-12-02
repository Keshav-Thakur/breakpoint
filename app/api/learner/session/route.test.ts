import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: vi.fn(), origin: vi.fn(), clientId: vi.fn(), login: vi.fn(), query: vi.fn(),
}));
vi.mock("../../../../lib/cloud-sync/runtime", () => ({
  getLearnerRuntime: mocks.config, validMutationOrigin: mocks.origin, trustedClientId: mocks.clientId,
}));
vi.mock("../../../../lib/cloud-sync/postgres", () => ({
  PostgresLearnerAuthRepository: class {},
  withDatabaseTransaction: (_pool: unknown, operation: (client: { query: typeof mocks.query }) => unknown) => operation({ query: mocks.query }),
}));
vi.mock("../../../../lib/cloud-sync/learner-auth", () => ({
  LearnerAuthService: class { login = mocks.login; },
}));

import { DELETE, GET, POST } from "./route";

const token = "a".repeat(64);
const makeRequest = (method: string, body?: string, headers: Record<string, string> = {}) =>
  new NextRequest("https://example.test/api/learner/session", {
    method, headers: { origin: "https://example.test", "content-type": "application/json", ...headers }, body,
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({ pool: { query: mocks.query }, local: false });
  mocks.origin.mockReturnValue(true);
  mocks.clientId.mockReturnValue("c".repeat(64));
});

describe("learner session endpoint", () => {
  it("fails closed when disabled or when request origin or client identity is untrusted", async () => {
    mocks.config.mockReturnValueOnce(null);
    expect((await POST(makeRequest("POST", "{}"))).status).toBe(503);
    mocks.origin.mockReturnValueOnce(false);
    expect((await POST(makeRequest("POST", "{}"))).status).toBe(403);
    mocks.clientId.mockReturnValueOnce(null);
    expect((await POST(makeRequest("POST", "{}"))).status).toBe(503);
    expect(mocks.login).not.toHaveBeenCalled();
  });

  it("bounds and validates sign-in requests and issues an HttpOnly secure cookie", async () => {
    mocks.login.mockResolvedValue({ ok: false, code: "INVALID_CREDENTIALS" });
    expect((await POST(makeRequest("POST", JSON.stringify({ name: "x", key: "x" }), { "content-type": "text/plain" }))).status).toBe(400);
    expect((await POST(makeRequest("POST", "x".repeat(2_049)))).status).toBe(400);
    expect(mocks.login).toHaveBeenCalledTimes(2);
    mocks.login.mockResolvedValueOnce({ ok: true, token, lifetimeSeconds: 100 });
    const response = await POST(makeRequest("POST", JSON.stringify({ name: "Learner", key: "k".repeat(64) })));
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain(token);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const cookie = response.headers.get("set-cookie");
    expect(cookie).toContain("__Host-breakpoint-session=");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=strict");
    expect(cookie).toContain("Path=/");
  });

  it("returns generic authentication failures and preserves the cookie if sign-out fails", async () => {
    mocks.login.mockResolvedValueOnce({ ok: false, code: "INVALID_CREDENTIALS" });
    const failure = await POST(makeRequest("POST", JSON.stringify({ name: "Learner", key: "wrong" })));
    expect(failure.status).toBe(401);
    expect(await failure.text()).not.toContain("wrong");
    mocks.query.mockRejectedValueOnce(new Error("database detail"));
    const signout = await DELETE(makeRequest("DELETE", undefined, { cookie: `__Host-breakpoint-session=${token}` }));
    expect(signout.status).toBe(503);
    expect(signout.headers.get("set-cookie")).toBeNull();
    expect(await signout.text()).not.toContain("database detail");
  });

  it("checks the database for every authenticated session lookup", async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ result: { status: "ok", learnerId: "id", displayName: "Learner" } }] });
    const response = await GET(makeRequest("GET", undefined, { cookie: `__Host-breakpoint-session=${token}` }));
    expect(await response.json()).toEqual({ signedIn: true, learnerId: "id", displayName: "Learner" });
    expect(mocks.query).toHaveBeenCalledOnce();
    mocks.query.mockResolvedValueOnce({ rows: [{ result: { status: "unauthorized" } }] });
    expect(await (await GET(makeRequest("GET", undefined, { cookie: `__Host-breakpoint-session=${token}` }))).json()).toEqual({ signedIn: false });
  });
});
