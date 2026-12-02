import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { createWorkspace } from "../workspace/validation";
import { createPlaygroundWorkspace } from "../workspace/playground";

const enabled = process.env.BREAKPOINT_RUN_LIVE_TESTS === "1";
const origin = "https://breakpoint-test.invalid";
const base = "http://127.0.0.1:48179";
const accessKey = randomBytes(32).toString("hex");
const keyDigest = createHash("sha256").update(accessKey).digest("hex");
const name = `Temporary verification ${randomUUID()}`;
let client: Client;
let keyId: string | undefined;
let learnerId: string | undefined;

describe.skipIf(!enabled)("live learner HTTP integration (temporary application records)", () => {
  beforeAll(async () => {
    const { SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_PASSWORD: password, SUPABASE_DB_CA_FILE: caFile } = process.env;
    if (!host || !user || !password || !caFile) throw new Error("Missing test database configuration.");
    client = new Client({ host, user, password, database: "postgres",
      ssl: { ca: await readFile(caFile), rejectUnauthorized: true }, connectionTimeoutMillis: 10_000 });
    await client.connect();
    const created = await client.query<{ id: string; learner_id: string }>(`
      INSERT INTO breakpoint_private.access_keys (key_digest, display_name)
      VALUES (decode($1, 'hex'), $2) RETURNING id, learner_id`, [keyDigest, name]);
    keyId = created.rows[0].id;
    learnerId = created.rows[0].learner_id;
  }, 30_000);

  afterAll(async () => {
    if (!client) return;
    try {
      if (keyId && learnerId) {
        await client.query("BEGIN");
        const testKey = await client.query(`SELECT learner_id FROM breakpoint_private.access_keys
          WHERE id = $1 AND key_digest = decode($2, 'hex') FOR UPDATE`, [keyId, keyDigest]);
        if (testKey.rows[0]?.learner_id !== learnerId) throw new Error(`Temporary test key ${keyId} could not be verified for cleanup.`);
        await client.query("DELETE FROM breakpoint_private.workspaces WHERE learner_id = $1", [learnerId]);
        await client.query("DELETE FROM breakpoint_private.sessions WHERE access_key_id = $1", [keyId]);
        await client.query("DELETE FROM breakpoint_private.access_keys WHERE id = $1", [keyId]);
        await client.query("DELETE FROM breakpoint_private.learners WHERE id = $1", [learnerId]);
        await client.query("COMMIT");
      }
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { await client.end(); }
  }, 30_000);

  it("signs in, syncs independently, handles conflicts and honors revocation", async () => {
    const login = async () => fetch(`${base}/api/learner/session`, {
      method: "POST", headers: { origin, "content-type": "application/json", "x-vercel-forwarded-for": "203.0.113.1" },
      body: JSON.stringify({ name, key: accessKey }),
    });
    const signedIn = await login();
    expect(signedIn.status).toBe(200);
    const cookie = signedIn.headers.get("set-cookie")?.split(";", 1)[0];
    if (!cookie) throw new Error("Login did not return a session cookie.");
    const headers = { origin, cookie, "x-breakpoint-learner": learnerId!, "content-type": "application/json" };
    const session = await fetch(`${base}/api/learner/session`, { headers });
    expect(await session.json()).toMatchObject({ signedIn: true, learnerId, displayName: name });
    const lab = `${base}/api/learner/workspaces/01`;
    expect((await fetch(lab, { headers })).status).toBe(404);
    const document = createWorkspace("01");
    const upload = () => fetch(lab, { method: "PUT", headers, body: JSON.stringify({ expectedRevision: null, document }) });
    expect(await (await upload()).json()).toMatchObject({ learnerId, revision: 1 });
    expect((await upload()).status).toBe(409);
    expect(await (await fetch(lab, { headers })).json()).toMatchObject({ learnerId, revision: 1, document });
    expect((await fetch(lab, { headers: { ...headers, "x-breakpoint-learner": "00000000-0000-4000-8000-000000000000" } })).status).toBe(401);
    expect((await fetch(lab, { method: "PUT", headers: { ...headers, origin: "https://attacker.invalid" }, body: "{}" })).status).toBe(403);
    const playground = await fetch(`${base}/api/learner/workspaces/playground`, {
      method: "PUT", headers, body: JSON.stringify({ expectedRevision: null, document: createPlaygroundWorkspace() }),
    });
    expect(playground.status).toBe(200);
    expect((await fetch(`${base}/api/learner/session`, { method: "DELETE", headers })).status).toBe(200);
    expect(await (await fetch(`${base}/api/learner/session`, { headers })).json()).toEqual({ signedIn: false });
    const nextLogin = await login();
    expect(nextLogin.status).toBe(200);
    const nextCookie = nextLogin.headers.get("set-cookie")?.split(";", 1)[0];
    if (!nextCookie) throw new Error("Second login did not return a session cookie.");
    await client.query("UPDATE breakpoint_private.access_keys SET revoked_at = clock_timestamp() WHERE id = $1", [keyId]);
    expect(await (await fetch(`${base}/api/learner/session`, { headers: { ...headers, cookie: nextCookie } })).json()).toEqual({ signedIn: false });
    expect((await fetch(lab, { headers: { ...headers, cookie: nextCookie } })).status).toBe(401);
  }, 60_000);
});
