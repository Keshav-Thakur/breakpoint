import { MAX_WORKSPACE_BYTES } from "./types";
import { validateWorkspace, WorkspaceError } from "./validation";
import { workspaceRepository, type WorkspaceRepository } from "./repository";

function response(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const hostedEnvironmentMarkers = [
  "VERCEL", "VERCEL_ENV", "NETLIFY", "AWS_LAMBDA_FUNCTION_NAME",
  "K_SERVICE", "WEBSITE_INSTANCE_ID", "RENDER", "FLY_APP_NAME",
] as const;

export function localWorkspaceEnabled(): boolean {
  return process.env.NODE_ENV === "development"
    && process.env.BREAKPOINT_LOCAL_WORKSPACE === "1"
    && hostedEnvironmentMarkers.every((key) => process.env[key] === undefined);
}

export function unavailableWorkspaceResponse() {
  return response({ error: "Not found" }, 404);
}

function localRequest(request: Request): boolean {
  const url = new URL(request.url);
  const host = request.headers.get("host");
  if (!host || !/^127\.0\.0\.1(?::[1-9]\d{0,4})?$/.test(host)) return false;
  const port = host.split(":")[1];
  if (port && Number(port) > 65_535) return false;
  const authority = new URL(`http://${host}`);
  // NextRequest normalizes loopback request URLs to localhost, but preserves Host.
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || url.port !== authority.port) return false;
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== authority.origin) return false;
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return false;
  if (request.method === "PUT" && origin !== authority.origin) return false;
  return true;
}

function failure(error: unknown) {
  if (!(error instanceof WorkspaceError)) return response({ code: "STORAGE_ERROR", error: "Local workspace operation failed. Your draft is not confirmed saved." }, 503);
  const status = error.code === "CONFLICT" ? 409 : error.code === "INVALID_DOCUMENT" || error.code === "UNSUPPORTED_VERSION" ? 422 : 503;
  return response({ code: error.code, error: error.message }, status);
}

async function readBody(request: Request): Promise<unknown> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_WORKSPACE_BYTES)) throw new RangeError("Request exceeds 1 MiB.");
  if (!request.body) throw new SyntaxError("Request body is required.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_WORKSPACE_BYTES) {
        await reader.cancel();
        throw new RangeError("Request exceeds 1 MiB.");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

export function createWorkspaceHandlers(repository: Pick<WorkspaceRepository, "read" | "save"> = workspaceRepository) {
  return {
    async GET(request: Request) {
      if (!localWorkspaceEnabled()) return unavailableWorkspaceResponse();
      if (!localRequest(request)) return response({ error: "Only same-origin loopback requests are allowed." }, 403);
      try { return response(await repository.read()); }
      catch (error) { return failure(error); }
    },
    async PUT(request: Request) {
      if (!localWorkspaceEnabled()) return unavailableWorkspaceResponse();
      if (!localRequest(request)) return response({ error: "Only same-origin loopback requests are allowed." }, 403);
      if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "")) return response({ error: "Content-Type must be application/json." }, 415);
      let document: unknown;
      try { document = await readBody(request); }
      catch (error) { return response({ error: error instanceof RangeError ? "Request exceeds the 1 MiB limit." : "Request body must be valid UTF-8 JSON." }, error instanceof RangeError ? 413 : 400); }
      try {
        validateWorkspace(document);
        return response(await repository.save(document));
      } catch (error) { return failure(error); }
    },
  };
}
