import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ config: vi.fn(), origin: vi.fn(), download: vi.fn(), upload: vi.fn(), repository: vi.fn() }));
vi.mock("../../../../../lib/cloud-sync/runtime", () => ({
  getLearnerRuntime: mocks.config, validMutationOrigin: mocks.origin,
}));
vi.mock("../../../../../lib/cloud-sync/postgres", () => ({
  PostgresCloudSyncRepository: class { constructor(...args: unknown[]) { mocks.repository(...args); } },
}));
vi.mock("../../../../../lib/cloud-sync/service", () => ({
  CloudSyncService: class { download = mocks.download; upload = mocks.upload; },
}));
import { GET, PUT } from "./route";

const learner = "12345678-1234-4234-8234-123456789012";
const context = { params: Promise.resolve({ id: "01" }) };
const request = (method: string, extra: Record<string, string> = {}, body?: string) =>
  new NextRequest("https://example.test/api/learner/workspaces/01", {
    method, headers: { cookie: `__Host-breakpoint-session=${"a".repeat(64)}`, origin: "https://example.test",
      "x-breakpoint-learner": learner, "content-type": "application/json", ...extra }, body,
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.config.mockReturnValue({ pool: {}, local: false });
  mocks.origin.mockReturnValue(true);
});

describe("learner workspace endpoint", () => {
  it("fails closed without configuration, account binding, or valid origin", async () => {
    mocks.config.mockReturnValueOnce(null);
    expect((await GET(request("GET"), context)).status).toBe(503);
    expect((await GET(request("GET", { "x-breakpoint-learner": "bad" }), context)).status).toBe(401);
    mocks.origin.mockReturnValueOnce(false);
    expect((await PUT(request("PUT", {}, "{}"), context)).status).toBe(403);
    expect(mocks.repository).not.toHaveBeenCalled();
  });

  it("binds database authorization to the expected account and returns conflicts", async () => {
    mocks.download.mockResolvedValueOnce({ ok: false, code: "NOT_FOUND" });
    expect((await GET(request("GET"), context)).status).toBe(404);
    expect(mocks.repository).toHaveBeenCalledWith(expect.anything(), "breakpoint_private", learner);
    mocks.upload.mockResolvedValueOnce({ ok: false, code: "CONFLICT" });
    const response = await PUT(request("PUT", {}, JSON.stringify({ expectedRevision: 1, document: {} })), context);
    expect(response.status).toBe(409);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects malformed or oversized writes before calling the service", async () => {
    expect((await PUT(request("PUT", {}, "{}"), context)).status).toBe(400);
    expect((await PUT(request("PUT", {}, "x".repeat(1_053_000)), context)).status).toBe(400);
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
