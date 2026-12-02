import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceHandlers } from "./http";
import { createWorkspace, WorkspaceError } from "./validation";
import { MAX_WORKSPACE_BYTES } from "./types";
import { NextRequest } from "next/server";
import { WorkspaceRepository } from "./repository";
import * as workspaceRoute from "../../app/api/workspace/route";
import * as labWorkspaceRoute from "../../app/api/labs/[id]/workspace/route";
import LabPage from "../../app/lab/[id]/page";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { getLab, labs } from "../../scenarios/catalog";

const hostedMarkers = ["VERCEL", "VERCEL_ENV", "NETLIFY", "AWS_LAMBDA_FUNCTION_NAME", "K_SERVICE", "WEBSITE_INSTANCE_ID", "RENDER", "FLY_APP_NAME"];

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("BREAKPOINT_LOCAL_WORKSPACE", "1");
  for (const marker of hostedMarkers) vi.stubEnv(marker, undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function request(method = "PUT", body = JSON.stringify(createWorkspace()), headers: Record<string, string> = {}, url = "http://127.0.0.1:3000/api/workspace") {
  return new Request(url, {
    method, headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000", "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
    ...(method === "PUT" ? { body } : {}),
  });
}

function setup() {
  const repository = { read: vi.fn().mockResolvedValue(createWorkspace()), save: vi.fn().mockResolvedValue({ ...createWorkspace(), revision: 1 }) };
  return { repository, handlers: createWorkspaceHandlers(repository) };
}

describe("workspace HTTP boundary", () => {
  it("accepts a catalogued three-digit legacy route but not unknown IDs or the 01 alias", async () => {
    const lab = { ...getLab("02")!, id: "100" };
    labs.push(lab);
    const read = vi.spyOn(WorkspaceRepository.prototype, "read").mockResolvedValue(createWorkspace("02"));
    const save = vi.spyOn(WorkspaceRepository.prototype, "save").mockResolvedValue(createWorkspace("02"));
    try {
      const context = (id: string) => ({ params: Promise.resolve({ id }) });
      expect((await labWorkspaceRoute.GET(request("GET"), context("100"))).status).toBe(200);
      expect((await labWorkspaceRoute.PUT(request(), context("100"))).status).toBe(200);
      for (const id of ["101", "01", "../100"]) {
        expect((await labWorkspaceRoute.GET(request("GET"), context(id))).status).toBe(404);
      }
      vi.stubEnv("NODE_ENV", "production");
      expect((await labWorkspaceRoute.GET(request("GET"), context("100"))).status).toBe(404);
      expect(read).toHaveBeenCalledOnce();
      expect(save).toHaveBeenCalledOnce();
    } finally {
      labs.splice(labs.indexOf(lab), 1);
    }
  });

  it("resolves catalog IDs and the original lab page alias without normalizing IDs", async () => {
    const lab = { ...getLab("02")!, id: "100" };
    labs.push(lab);
    try {
      const page = (id: string) => LabPage({ params: Promise.resolve({ id }) });
      expect((await page("100")).props.labId).toBe("100");
      expect((await page("01")).props.labId).toBe("01");
      expect((await page("lab-01-url-shortener")).props.labId).toBe("01");
      await expect(page("0100")).rejects.toThrow();
    } finally {
      labs.splice(labs.indexOf(lab), 1);
    }
  });

  it.each([
    ["no opt-in", "BREAKPOINT_LOCAL_WORKSPACE", undefined],
    ["incorrect opt-in", "BREAKPOINT_LOCAL_WORKSPACE", "true"],
    ["production", "NODE_ENV", "production"],
    ["test environment", "NODE_ENV", "test"],
    ["missing environment", "NODE_ENV", undefined],
    ...hostedMarkers.map((marker): [string, string, string] => [`hosted marker ${marker}`, marker, ""]),
  ])("fails closed for %s before reading a request or touching storage", async (_label, key, value) => {
    vi.stubEnv(key, value);
    const { repository, handlers } = setup();
    const put = request();
    const getResponse = await handlers.GET(request("GET"));
    const putResponse = await handlers.PUT(put);
    expect(getResponse.status).toBe(404);
    expect(putResponse.status).toBe(404);
    expect(getResponse.headers.get("cache-control")).toBe("no-store");
    expect(put.bodyUsed).toBe(false);
    expect(repository.read).not.toHaveBeenCalled();
    expect(repository.save).not.toHaveBeenCalled();
  });

  it("gates both route families, including valid lab routes, despite loopback headers", async () => {
    const read = vi.spyOn(WorkspaceRepository.prototype, "read").mockResolvedValue(createWorkspace());
    const save = vi.spyOn(WorkspaceRepository.prototype, "save").mockResolvedValue(createWorkspace());
    const context = { params: Promise.resolve({ id: "02" }) };
    vi.stubEnv("NODE_ENV", "production");
    for (const result of [
      await workspaceRoute.GET(request("GET")),
      await workspaceRoute.PUT(request()),
      await labWorkspaceRoute.GET(request("GET"), context),
      await labWorkspaceRoute.PUT(request(), context),
    ]) expect(result.status).toBe(404);
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();

    vi.stubEnv("NODE_ENV", "development");
    expect((await workspaceRoute.GET(request("GET"))).status).toBe(200);
    expect((await workspaceRoute.PUT(request())).status).toBe(200);
    expect((await labWorkspaceRoute.GET(request("GET"), context)).status).toBe(200);
    expect((await labWorkspaceRoute.PUT(request(), context)).status).toBe(200);
    expect(read).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("allows an opted-in local import read without changing the saved file", async () => {
    const directory = path.join(process.cwd(), ".workspace-tests", randomUUID());
    try {
      const repository = new WorkspaceRepository(directory, 40, "02");
      const draft = await repository.read();
      draft.graph.name = "Legacy local draft";
      const saved = await repository.save(draft);
      const file = path.join(directory, "lab-02.json");
      const before = await fs.readFile(file, "utf8");
      const result = await createWorkspaceHandlers(repository).GET(request("GET"));
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual(saved);
      expect(await fs.readFile(file, "utf8")).toBe(before);
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it("accepts real NextRequest loopback normalization while preserving exact Host/Origin checks", async () => {
    const { repository, handlers } = setup();
    const get = new NextRequest(request("GET"));
    expect(new URL(get.url).hostname).toBe("localhost");
    expect((await handlers.GET(get)).status).toBe(200);
    expect((await handlers.PUT(new NextRequest(request()))).status).toBe(200);
    expect(repository.save).toHaveBeenCalledOnce();
    const foreignOrigin = new NextRequest(request("PUT", undefined, { origin: "http://localhost:3000" }));
    expect((await handlers.PUT(foreignOrigin)).status).toBe(403);
    const wrongPort = new NextRequest(request("PUT", undefined, { origin: "http://127.0.0.1:3001" }));
    expect((await handlers.PUT(wrongPort)).status).toBe(403);
    const localhostHost = new NextRequest(request("GET", undefined, { host: "localhost:3000" }));
    expect((await handlers.GET(localhostHost)).status).toBe(403);
  });

  it.each([
    [{ origin: "https://evil.example" }, undefined],
    [{ origin: "null" }, undefined],
    [{ host: "evil.example" }, undefined],
    [{ host: "127.0.0.1:99999" }, undefined],
    [{ "sec-fetch-site": "cross-site" }, undefined],
    [{ origin: "http://localhost:3000", host: "localhost:3000" }, "http://localhost:3000/api/workspace"],
    [{ origin: "http://192.168.1.20:3000", host: "192.168.1.20:3000" }, "http://192.168.1.20:3000/api/workspace"],
  ])("rejects forged/non-loopback requests before storage", async (headers, url) => {
    const { repository, handlers } = setup();
    expect((await handlers.PUT(request("PUT", undefined, headers, url))).status).toBe(403);
    expect((await handlers.GET(request("GET", undefined, headers, url))).status).toBe(403);
    expect(repository.save).not.toHaveBeenCalled();
    expect(repository.read).not.toHaveBeenCalled();
  });

  it("requires Origin on writes but allows a same-origin browser navigation read without Origin", async () => {
    const { handlers } = setup();
    const put = request();
    put.headers.delete("origin");
    expect((await handlers.PUT(put)).status).toBe(403);
    const get = request("GET");
    get.headers.delete("origin");
    expect((await handlers.GET(get)).status).toBe(200);
  });

  it("bounds declared and streamed bodies and rejects non-JSON content", async () => {
    const { repository, handlers } = setup();
    expect((await handlers.PUT(request("PUT", "{}", { "content-type": "text/plain" }))).status).toBe(415);
    expect((await handlers.PUT(request("PUT", "{}", { "content-length": String(MAX_WORKSPACE_BYTES + 1) }))).status).toBe(413);
    expect((await handlers.PUT(request("PUT", " ".repeat(MAX_WORKSPACE_BYTES + 1)))).status).toBe(413);
    expect((await handlers.PUT(request("PUT", "{"))).status).toBe(400);
    expect((await handlers.PUT(request("PUT", "{}"))).status).toBe(422);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it("reports conflicts/failures without claiming saved and returns uncached documents", async () => {
    const { repository, handlers } = setup();
    const get = await handlers.GET(request("GET"));
    expect(get.headers.get("cache-control")).toBe("no-store");
    const put = await handlers.PUT(request());
    expect((await put.json()).revision).toBe(1);
    repository.save.mockRejectedValueOnce(new WorkspaceError("CONFLICT", "Conflict"));
    expect((await handlers.PUT(request())).status).toBe(409);
    repository.read.mockRejectedValueOnce(new WorkspaceError("CORRUPT_FILE", "Corrupt"));
    const failed = await handlers.GET(request("GET"));
    expect(failed.status).toBe(503);
    expect((await failed.json()).code).toBe("CORRUPT_FILE");
  });
});
