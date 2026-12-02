import { NextRequest } from "next/server";
import { LearnerAuthService } from "../../../../lib/cloud-sync/learner-auth";
import { PostgresLearnerAuthRepository, withDatabaseTransaction } from "../../../../lib/cloud-sync/postgres";
import { getLearnerRuntime, trustedClientId, validMutationOrigin } from "../../../../lib/cloud-sync/runtime";
import { COOKIE, LOCAL_COOKIE, jsonResponse as respond, readBoundedJson, sessionDigest, sessionToken } from "../../../../lib/cloud-sync/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  const config = getLearnerRuntime();
  if (!config) return respond({ error: "Learner access is unavailable." }, 503);
  const token = sessionToken(request, config.local);
  if (!token) return respond({ signedIn: false });
  try {
    const result = await withDatabaseTransaction(config.pool, (client) => client.query<{ result: unknown }>(
      `SELECT breakpoint_private.learner_session_info(decode($1, 'hex')) AS result`, [sessionDigest(token)],
    ));
    const value = result.rows[0]?.result;
    if (!value || typeof value !== "object" || !("status" in value)) throw new Error("Invalid session response");
    if (value.status === "unauthorized") return respond({ signedIn: false });
    if (value.status !== "ok" || !("learnerId" in value) || typeof value.learnerId !== "string" ||
        !("displayName" in value) || typeof value.displayName !== "string") throw new Error("Invalid session response");
    return respond({ signedIn: true, learnerId: value.learnerId, displayName: value.displayName });
  } catch {
    return respond({ error: "Learner session is unavailable." }, 503);
  }
}

export async function POST(request: NextRequest) {
  const config = getLearnerRuntime();
  if (!config) return respond({ error: "Learner access is unavailable." }, 503);
  if (!validMutationOrigin(request, config)) return respond({ error: "Invalid request origin." }, 403);
  const clientId = trustedClientId(request, config);
  if (!clientId) return respond({ error: "Learner access is unavailable." }, 503);
  const service = new LearnerAuthService(new PostgresLearnerAuthRepository(config.pool));
  let body: unknown;
  try { body = await readBoundedJson(request, 2_048); }
  catch { body = null; }
  if (!body || typeof body !== "object" || Array.isArray(body) || !("name" in body) || !("key" in body)) {
    const limited = await service.login(clientId, null, null);
    if (!limited.ok && limited.code === "RATE_LIMITED") return respond({ error: "Too many sign-in attempts. Try again later." }, 429);
    if (!limited.ok && limited.code === "UNAVAILABLE") return respond({ error: "Learner access is unavailable." }, 503);
    return respond({ error: "Invalid sign-in request." }, 400);
  }
  const result = await service.login(clientId, body.name, body.key);
  if (!result.ok) {
    if (result.code === "RATE_LIMITED") return respond({ error: "Too many sign-in attempts. Try again later." }, 429);
    if (result.code === "SESSION_LIMIT") return respond({ error: "The active session limit has been reached. Sign out on another device or ask your administrator to replace your key." }, 409);
    if (result.code === "UNAVAILABLE") return respond({ error: "Learner access is unavailable." }, 503);
    return respond({ error: "Name or access key is invalid." }, 401);
  }
  const response = respond({ signedIn: true });
  response.cookies.set(config.local ? LOCAL_COOKIE : COOKIE, result.token, {
    httpOnly: true, secure: !config.local, sameSite: "strict", path: "/", maxAge: result.lifetimeSeconds,
  });
  return response;
}

export async function DELETE(request: NextRequest) {
  const config = getLearnerRuntime();
  if (!config) return respond({ error: "Learner access is unavailable." }, 503);
  if (!validMutationOrigin(request, config)) return respond({ error: "Invalid request origin." }, 403);
  const token = sessionToken(request, config.local);
  try {
    if (token) await withDatabaseTransaction(config.pool, (client) => client.query(`SELECT breakpoint_private.revoke_learner_session(decode($1, 'hex'))`, [sessionDigest(token)]));
    const response = respond({ signedIn: false });
    response.cookies.set(config.local ? LOCAL_COOKIE : COOKIE, "", {
      httpOnly: true, secure: !config.local, sameSite: "strict", path: "/", maxAge: 0,
    });
    return response;
  } catch {
    return respond({ error: "Could not sign out. Try again." }, 503);
  }
}
