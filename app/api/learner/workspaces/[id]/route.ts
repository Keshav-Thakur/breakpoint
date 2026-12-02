import { NextRequest } from "next/server";
import { jsonResponse, readBoundedJson, sessionToken } from "../../../../../lib/cloud-sync/http";
import { PostgresCloudSyncRepository } from "../../../../../lib/cloud-sync/postgres";
import { getLearnerRuntime, validMutationOrigin } from "../../../../../lib/cloud-sync/runtime";
import { CloudSyncService, type SyncError } from "../../../../../lib/cloud-sync/service";
import { MAX_WORKSPACE_BYTES } from "../../../../../lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
const errors: Record<SyncError, { status: number; message: string }> = {
  UNAUTHORIZED: { status: 401, message: "Sign in again or confirm the active account." },
  INVALID_LAB: { status: 400, message: "Unsupported workspace." },
  INVALID_DOCUMENT: { status: 400, message: "Invalid workspace document." },
  INVALID_REVISION: { status: 400, message: "Invalid cloud revision." },
  NOT_FOUND: { status: 404, message: "No cloud workspace exists for this lab." },
  CONFLICT: { status: 409, message: "The cloud workspace changed. Review it before retrying." },
  UNAVAILABLE: { status: 503, message: "Cloud sync is unavailable." },
};

function credentials(request: NextRequest, local: boolean) {
  const token = sessionToken(request, local);
  const learnerId = request.headers.get("x-breakpoint-learner");
  if (!token || !learnerId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(learnerId)) return null;
  return { token, learnerId };
}

export async function GET(request: NextRequest, context: Context) {
  const config = getLearnerRuntime();
  if (!config) return jsonResponse({ error: "Cloud sync is unavailable." }, 503);
  const auth = credentials(request, config.local);
  if (!auth) return jsonResponse({ error: "Sign in and select the active account." }, 401);
  const { id } = await context.params;
  const result = await new CloudSyncService(new PostgresCloudSyncRepository(config.pool, "breakpoint_private", auth.learnerId)).download(auth.token, id);
  if (!result.ok) return jsonResponse({ error: errors[result.code].message, code: result.code }, errors[result.code].status);
  return jsonResponse({ learnerId: auth.learnerId, ...result.value });
}

export async function PUT(request: NextRequest, context: Context) {
  const config = getLearnerRuntime();
  if (!config) return jsonResponse({ error: "Cloud sync is unavailable." }, 503);
  if (!validMutationOrigin(request, config)) return jsonResponse({ error: "Invalid request origin." }, 403);
  const auth = credentials(request, config.local);
  if (!auth) return jsonResponse({ error: "Sign in and select the active account." }, 401);
  let body: unknown;
  try { body = await readBoundedJson(request, MAX_WORKSPACE_BYTES + 4_096); }
  catch { return jsonResponse({ error: "Invalid or oversized sync request." }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body) || !("expectedRevision" in body) || !("document" in body)) {
    return jsonResponse({ error: "Invalid sync request." }, 400);
  }
  const { id } = await context.params;
  const result = await new CloudSyncService(new PostgresCloudSyncRepository(config.pool, "breakpoint_private", auth.learnerId))
    .upload(auth.token, id, body.expectedRevision, body.document);
  if (!result.ok) return jsonResponse({ error: errors[result.code].message, code: result.code }, errors[result.code].status);
  return jsonResponse({ learnerId: auth.learnerId, ...result.value });
}
