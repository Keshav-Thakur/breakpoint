import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import pg from "pg";

type Runtime = { pool: pg.Pool; origin: string; limiterSecret: Buffer; local: boolean };
let configured: Runtime | undefined;

export function getLearnerRuntime(): Runtime | null {
  if (process.env.BREAKPOINT_LEARNER_ACCESS !== "enabled") return null;
  if (configured) return configured;
  const { BREAKPOINT_DATABASE_URL: databaseUrl, BREAKPOINT_DATABASE_CA: ca,
    BREAKPOINT_ALLOWED_ORIGIN: origin, BREAKPOINT_RATE_LIMIT_SECRET: secret } = process.env;
  if (!databaseUrl || !ca || !origin || !secret || !/^[0-9a-f]{64}$/.test(secret)) return null;
  let url: URL;
  let originUrl: URL;
  try { url = new URL(databaseUrl); originUrl = new URL(origin); }
  catch { return null; }
  const local = process.env.NODE_ENV === "development" && originUrl.protocol === "http:"
    && originUrl.hostname === "127.0.0.1";
  if (!["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname || !url.username || !url.password ||
      [...url.searchParams.keys()].some((key) => key.toLowerCase().startsWith("ssl")) ||
      originUrl.origin !== origin || (!local && (originUrl.protocol !== "https:" || process.env.VERCEL !== "1"))) return null;
  const pool = new pg.Pool({
    connectionString: databaseUrl, ssl: { ca, rejectUnauthorized: true },
    max: 1, connectionTimeoutMillis: 10_000, idleTimeoutMillis: 10_000, query_timeout: 15_000,
  });
  pool.on("error", () => console.error("Learner database connection failed."));
  pool.on("connect", (client) => client.on("error", () => console.error("Learner database connection failed.")));
  configured = { pool, origin, limiterSecret: Buffer.from(secret, "hex"), local };
  return configured;
}

export function trustedClientId(request: Request, runtime: Runtime): string | null {
  const address = runtime.local ? "127.0.0.1" : request.headers.get("x-vercel-forwarded-for");
  if (!address || !isIP(address)) return null;
  return createHmac("sha256", runtime.limiterSecret).update(address).digest("hex");
}

export function validMutationOrigin(request: Request, runtime: Runtime): boolean {
  return request.headers.get("origin") === runtime.origin;
}
