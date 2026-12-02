import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { SUPABASE_DB_PASSWORD: password, SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_CA_FILE: caFile } = process.env;
if (!password || !host || !user || !caFile) throw new Error("Database test environment is incomplete.");
const schema = `breakpoint_test_${randomBytes(8).toString("hex")}`;
const load = async (path) => (await readFile(new URL(path, import.meta.url), "utf8"))
  .replaceAll("breakpoint_private", schema).replaceAll("clock_timestamp()", `${schema}.test_clock()`);
const [foundation, identity, runtime, replacement] = await Promise.all([
  load("../supabase/migrations/202611270001_breakpoint_foundation.sql"),
  load("../supabase/drafts/202611300001_learner_identity.sql"),
  load("../supabase/drafts/202611300002_learner_runtime.sql"),
  load("../supabase/drafts/202611300003_key_replacement.sql"),
]);
const sql = [
  foundation.replace(`CREATE SCHEMA ${schema};`, `CREATE SCHEMA ${schema}; CREATE TABLE ${schema}.test_users (id uuid PRIMARY KEY);`)
    .replaceAll("REFERENCES auth.users(id)", `REFERENCES ${schema}.test_users(id)`),
  `CREATE FUNCTION ${schema}.test_clock() RETURNS timestamptz LANGUAGE sql IMMUTABLE AS 'SELECT to_timestamp(2000000000)'`,
  `CREATE FUNCTION ${schema}.test_auth_uid() RETURNS uuid LANGUAGE sql AS
    'SELECT nullif(current_setting(''breakpoint.test_admin'', true), '''')::uuid'`,
  identity, runtime, replacement.replaceAll("public.breakpoint_admin_replace_key", `${schema}.breakpoint_admin_replace_key`)
    .replaceAll("REFERENCES auth.users(id)", `REFERENCES ${schema}.test_users(id)`)
    .replaceAll("auth.uid()", `${schema}.test_auth_uid()`),
];
const pool = new pg.Pool({
  host, port: 5432, user, password, database: "postgres", max: 3,
  ssl: { ca: await readFile(caFile), rejectUnauthorized: true }, connectionTimeoutMillis: 10_000, statement_timeout: 20_000,
});
let connectionErrors = 0;
pool.on("error", () => { connectionErrors++; console.error("An idle test database connection failed."); });
pool.on("connect", (client) => client.on("error", () => { connectionErrors++; console.error("A test database connection failed."); }));
const check = (condition, message) => { if (!condition) throw new Error(message); };
let created = false;
console.log(`Using isolated test schema ${schema}.`);
try {
  const setup = await pool.connect();
  try {
    await setup.query("BEGIN");
    for (const statement of sql) await setup.query(statement);
    await setup.query(`INSERT INTO ${schema}.access_keys (key_digest, display_name)
      VALUES (decode(repeat('aa', 32), 'hex'), 'Test learner')`);
    await setup.query(`INSERT INTO ${schema}.test_users (id) VALUES ('12345678-1234-4234-8234-123456789012')`);
    await setup.query(`INSERT INTO ${schema}.administrators (user_id) VALUES ('12345678-1234-4234-8234-123456789012')`);
    await setup.query("COMMIT");
    created = true;
  } catch (error) {
    await setup.query("ROLLBACK");
    throw error;
  } finally { setup.release(); }
  const attempts = await Promise.all(Array.from({ length: 12 }, (_, index) => pool.query(
    `SELECT ${schema}.login_learner(decode(repeat('bb', 32), 'hex'), decode(repeat('aa', 32), 'hex'),
      'Test learner', decode($1, 'hex')) AS status`,
    [index.toString(16).padStart(64, "0")],
  )));
  const statuses = attempts.map((result) => result.rows[0].status);
  check(statuses.filter((status) => status === "accepted").length === 10, "Concurrent client limit did not allow exactly 10 attempts.");
  check(statuses.filter((status) => status === "limited").length === 2, "Concurrent excess attempts were not limited.");
  const tokens = attempts.flatMap((result, index) => result.rows[0].status === "accepted" ? [index.toString(16).padStart(64, "0")] : []);
  const capped = await pool.query(`SELECT ${schema}.login_learner(
    decode(repeat('cc', 32), 'hex'), decode(repeat('aa', 32), 'hex'), 'Test learner',
    decode(repeat('dd', 32), 'hex')) AS status`);
  check(capped.rows[0].status === "session_limit", "Active session cap was not enforced.");
  await pool.query(`SELECT ${schema}.revoke_learner_session(decode($1, 'hex'))`, [tokens[9]]);
  const afterSignOut = await pool.query(`SELECT ${schema}.login_learner(
    decode(repeat('cc', 32), 'hex'), decode(repeat('aa', 32), 'hex'), 'Test learner',
    decode(repeat('dd', 32), 'hex')) AS status`);
  check(afterSignOut.rows[0].status === "accepted", "Signing out did not free a session slot.");
  const write = (token, revision, document) => pool.query(
    `SELECT ${schema}.write_learner_workspace(decode($1, 'hex'), '01', $2, $3::jsonb) AS result`,
    [token, revision, JSON.stringify(document)],
  ).then((result) => result.rows[0].result);
  const creates = await Promise.all(tokens.slice(0, 2).map((token) => write(token, null, { draft: "first" })));
  check(creates.filter((result) => result.status === "ok").length === 1, "Concurrent creates did not serialize.");
  check(creates.filter((result) => result.status === "conflict").length === 1, "Concurrent create conflict was lost.");
  const updates = await Promise.all(tokens.slice(0, 2).map((token, index) => write(token, 1, { draft: `update-${index}` })));
  check(updates.filter((result) => result.status === "ok").length === 1, "Concurrent updates did not serialize.");
  check(updates.filter((result) => result.status === "conflict").length === 1, "Concurrent update conflict was lost.");
  const keyId = (await pool.query(`SELECT id FROM ${schema}.access_keys LIMIT 1`)).rows[0].id;
  const replace = async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('breakpoint.test_admin', $1, true)", ["12345678-1234-4234-8234-123456789012"]);
      const result = await client.query(`SELECT * FROM ${schema}.breakpoint_admin_replace_key($1)`, [keyId]);
      await client.query("COMMIT");
      return result.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  };
  const [firstReplacement, secondReplacement, concurrentWrite] = await Promise.allSettled([
    replace(), replace(), write(tokens[0], 2, { draft: "concurrent" }),
  ]);
  const replacements = [firstReplacement, secondReplacement];
  check(replacements.filter((result) => result.status === "fulfilled").length === 1, "Concurrent replacement did not create exactly one key.");
  check(replacements.some((result) => result.status === "rejected" && result.reason?.code === "22023"), "Duplicate replacement was not rejected.");
  check(concurrentWrite.status === "fulfilled" && ["ok", "unauthorized"].includes(concurrentWrite.value.status), "Concurrent write returned an unexpected result.");
  const successor = replacements.find((result) => result.status === "fulfilled").value;
  const newLogin = await pool.query(`SELECT ${schema}.login_learner(
    decode(repeat('ee', 32), 'hex'), extensions.digest($1, 'sha256'), 'Test learner',
    decode(repeat('ff', 32), 'hex')) AS status`, [successor.access_key]);
  check(newLogin.rows[0].status === "accepted", "Replacement key could not sign in.");
  const recovered = await pool.query(`SELECT ${schema}.read_learner_workspace(decode(repeat('ff', 32), 'hex'), '01') AS result`);
  check(recovered.rows[0].result.revision === (concurrentWrite.value.status === "ok" ? 3 : 2), "Replacement lost a concurrent write.");
  const result = await pool.query(`SELECT ${schema}.read_learner_workspace(decode($1, 'hex'), '01') AS result`, [tokens[0]]);
  check(result.rows[0].result.status === "unauthorized", "Replaced key retained access.");
  check(connectionErrors === 0, "A database connection failed during testing.");
  console.log("Shared limits, workspace writes, and key replacement validated in an isolated test schema.");
} catch (error) {
  console.error("Learner concurrency test failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  if (created) {
    try { await pool.query(`DROP SCHEMA ${schema} CASCADE`); }
    catch (error) {
      console.error(`Could not remove temporary test schema ${schema}:`, error instanceof Error ? error.message : "unknown error");
      process.exitCode = 1;
    }
  }
  await pool.end();
}
