import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkspace } from "../workspace/validation";
import { currentAccount, downloadCloud, uploadCloud, withAccountLock } from "./browser";

afterEach(() => vi.unstubAllGlobals());

describe("browser cloud transport", () => {
  const account = { learnerId: "learner-a", displayName: "Learner" };

  it("uses the expected account and revision for uploads", async () => {
    const document = createWorkspace("01");
    const fetcher = vi.fn().mockResolvedValue(Response.json({ learnerId: account.learnerId, revision: 3, document }));
    vi.stubGlobal("fetch", fetcher);
    expect(await uploadCloud(account, "01", 2, document)).toEqual({ revision: 3, document });
    const [, options] = fetcher.mock.calls[0];
    expect(options.headers["X-Breakpoint-Learner"]).toBe(account.learnerId);
    expect(JSON.parse(options.body)).toEqual({ expectedRevision: 2, document });
  });

  it("rejects account mismatches and distinguishes absent drafts from server errors", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: "Not found" }, { status: 404 }))
      .mockResolvedValueOnce(Response.json({ error: "Unavailable" }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ learnerId: "another", revision: 1, document: createWorkspace("01") }));
    vi.stubGlobal("fetch", fetcher);
    expect(await downloadCloud(account, "01")).toBeNull();
    await expect(downloadCloud(account, "01")).rejects.toThrow("Unavailable");
    await expect(downloadCloud(account, "01")).rejects.toThrow("Invalid cloud workspace response");
  });

  it("fails closed without cross-tab locks and rejects malformed session responses", async () => {
    vi.stubGlobal("navigator", {});
    await expect(withAccountLock(async () => 1)).rejects.toThrow("cross-tab locks");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ signedIn: true, learnerId: "id" })));
    await expect(currentAccount()).rejects.toThrow("Invalid session response");
  });
});
