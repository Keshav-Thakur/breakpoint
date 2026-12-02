import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { SUPABASE_DB_PASSWORD: password, SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_CA_FILE: caFile } = process.env;
if (!password || !host || !user || !caFile) throw new Error("Database test environment is incomplete.");
const schema = `breakpoint_test_${randomBytes(8).toString("hex")}`;
const foundation = (await readFile(new URL("../supabase/migrations/202611270001_breakpoint_foundation.sql", import.meta.url), "utf8"))
  .replaceAll("breakpoint_private", schema)
  .replace(`CREATE SCHEMA ${schema};`, `CREATE SCHEMA ${schema}; CREATE TABLE ${schema}.test_users (id uuid PRIMARY KEY);`)
  .replaceAll("REFERENCES auth.users(id)", `REFERENCES ${schema}.test_users(id)`);
const migration = (await readFile(new URL("../supabase/drafts/202611300001_learner_identity.sql", import.meta.url), "utf8"))
  .replaceAll("breakpoint_private", schema).replaceAll("clock_timestamp()", `${schema}.test_clock()`);
const runtime = (await readFile(new URL("../supabase/drafts/202611300002_learner_runtime.sql", import.meta.url), "utf8"))
  .replaceAll("breakpoint_private", schema).replaceAll("clock_timestamp()", `${schema}.test_clock()`);
const replacement = (await readFile(new URL("../supabase/drafts/202611300003_key_replacement.sql", import.meta.url), "utf8"))
  .replaceAll("breakpoint_private", schema)
  .replaceAll("public.breakpoint_admin_replace_key", `${schema}.breakpoint_admin_replace_key`)
  .replaceAll("REFERENCES auth.users(id)", `REFERENCES ${schema}.test_users(id)`)
  .replaceAll("auth.uid()", `${schema}.test_auth_uid()`).replaceAll("clock_timestamp()", `${schema}.test_clock()`);
const grants = (await readFile(new URL("../supabase/drafts/202611300004_runtime_privileges.sql", import.meta.url), "utf8"))
  .replaceAll("breakpoint_private", schema).replaceAll("breakpoint_runtime", "anon");
const client = new pg.Client({
  host, port: 5432, user, password, database: "postgres",
  ssl: { ca: await readFile(caFile), rejectUnauthorized: true }, connectionTimeoutMillis: 10_000,
});
const check = (condition, message) => { if (!condition) throw new Error(message); };
try {
  await client.connect();
  await client.query("BEGIN");
  await client.query(foundation);
  await client.query(`CREATE FUNCTION ${schema}.test_clock() RETURNS timestamptz LANGUAGE sql IMMUTABLE AS 'SELECT to_timestamp(2000000000)'`);
  await client.query(`CREATE FUNCTION ${schema}.test_auth_uid() RETURNS uuid LANGUAGE sql AS
    'SELECT nullif(current_setting(''breakpoint.test_admin'', true), '''')::uuid'`);
  const keys = await client.query(`
    INSERT INTO ${schema}.access_keys (key_digest, display_name)
    VALUES (decode(repeat('01', 32), 'hex'), 'Same name'),
           (decode(repeat('02', 32), 'hex'), 'Same name')
    RETURNING id
  `);
  const [first, second] = keys.rows.map((row) => row.id);
  await client.query(`INSERT INTO ${schema}.workspaces (access_key_id, lab_id, revision, document)
    VALUES ($1, '01', 4, '{"draft":"first"}'), ($2, '01', 11, '{"draft":"second"}')`, [first, second]);
  await client.query(migration);
  const rows = await client.query(`SELECT learner_id, revision, document FROM ${schema}.workspaces ORDER BY revision`);
  check(rows.rowCount === 2, "Workspace count changed.");
  check(rows.rows[0].learner_id === first && rows.rows[0].revision === "4" && rows.rows[0].document.draft === "first", "First workspace changed.");
  check(rows.rows[1].learner_id === second && rows.rows[1].revision === "11" && rows.rows[1].document.draft === "second", "Second workspace changed.");
  const inserted = await client.query(`INSERT INTO ${schema}.access_keys (key_digest, display_name)
    VALUES (decode(repeat('03', 32), 'hex'), 'New learner') RETURNING id, learner_id`);
  check(inserted.rows[0].id === inserted.rows[0].learner_id, "New keys did not receive a learner.");
  await client.query(`UPDATE ${schema}.access_keys SET revoked_at = now() WHERE id = $1`, [first]);
  await client.query(`INSERT INTO ${schema}.access_keys (key_digest, display_name, learner_id)
    VALUES (decode(repeat('04', 32), 'hex'), 'Replacement', $1)`, [first]);
  const preserved = await client.query(`SELECT revision, document FROM ${schema}.workspaces WHERE learner_id = $1`, [first]);
  check(preserved.rows[0].revision === "4" && preserved.rows[0].document.draft === "first", "Replacement lost existing work.");
  await client.query("SAVEPOINT duplicate_key");
  let duplicateRejected = false;
  try {
    await client.query(`INSERT INTO ${schema}.access_keys (key_digest, display_name, learner_id)
      VALUES (decode(repeat('05', 32), 'hex'), 'Duplicate', $1)`, [first]);
  } catch (error) {
    if (error?.code !== "23505") throw error;
    duplicateRejected = true;
    await client.query("ROLLBACK TO SAVEPOINT duplicate_key");
  }
  check(duplicateRejected, "Multiple unrevoked keys were accepted.");
  const privileges = await client.query("SELECT has_table_privilege('anon', $1, 'SELECT') AS permitted", [`${schema}.learners`]);
  check(!privileges.rows[0].permitted, "Anonymous access to learners was granted.");
  for (let attempt = 1; attempt <= 11; attempt++) {
    const result = await client.query(`SELECT ${schema}.acquire_login_slot(decode(repeat('06', 32), 'hex')) AS allowed`);
    check(result.rows[0].allowed === (attempt <= 10), "Client rate limit is incorrect.");
  }
  await client.query(`UPDATE ${schema}.login_global_limit SET bucket = bucket - 1`);
  await client.query(`UPDATE ${schema}.login_client_limit SET bucket = bucket - 1`);
  const reset = await client.query(`SELECT ${schema}.acquire_login_slot(decode(repeat('06', 32), 'hex')) AS allowed`);
  check(reset.rows[0].allowed, "Rate limit did not reset in a new window.");
  const anonymousFunction = await client.query("SELECT has_function_privilege('anon', $1, 'EXECUTE') AS permitted", [`${schema}.acquire_login_slot(bytea)`]);
  check(!anonymousFunction.rows[0].permitted, "Anonymous access to the rate limiter was granted.");
  await client.query(runtime);
  const login = async (keyHex, name, tokenHex) => (await client.query(
    `SELECT ${schema}.login_learner(decode(repeat('07', 32), 'hex'), decode(repeat($1, 32), 'hex'), $2, decode(repeat($3, 32), 'hex')) AS status`,
    [keyHex, name, tokenHex],
  )).rows[0].status;
  check(await login("03", "Wrong name", "10") === "rejected", "Wrong name was accepted.");
  check(await login("03", "New learner", "10") === "accepted", "Valid key was rejected.");
  check(await login("04", "Replacement", "11") === "accepted", "Replacement key was rejected.");
  const read = async (tokenHex) => (await client.query(
    `SELECT ${schema}.read_learner_workspace(decode(repeat($1, 32), 'hex'), '01') AS result`, [tokenHex],
  )).rows[0].result;
  const write = async (tokenHex, revision, document) => (await client.query(
    `SELECT ${schema}.write_learner_workspace(decode(repeat($1, 32), 'hex'), '01', $2, $3::jsonb) AS result`,
    [tokenHex, revision, JSON.stringify(document)],
  )).rows[0].result;
  check((await read("10")).status === "not_found", "Unexpected workspace for new learner.");
  check((await write("10", null, { draft: "new" })).revision === 1, "Could not create workspace.");
  check((await write("10", null, { draft: "overwrite" })).status === "conflict", "Create overwrote an existing workspace.");
  check((await write("10", 1, { draft: "updated" })).revision === 2, "Could not update workspace.");
  check((await write("10", 1, { draft: "stale" })).status === "conflict", "Stale revision was accepted.");
  check((await read("11")).document.draft === "first", "Replacement did not retain the original learner's workspace.");
  check((await read("10")).document.draft === "updated", "Learner workspace isolation failed.");
  const runtimePrivilege = await client.query("SELECT has_function_privilege('authenticated', $1, 'EXECUTE') AS permitted",
    [`${schema}.read_learner_workspace(bytea,text)`]);
  check(!runtimePrivilege.rows[0].permitted, "Learner RPC is exposed to authenticated users.");
  await client.query(`INSERT INTO ${schema}.workspaces (learner_id, lab_id, revision, document)
    VALUES ($1, '02', 0, '{"draft":"legacy"}')`, [first]);
  const legacy = await client.query(`SELECT ${schema}.write_learner_workspace(
    decode(repeat('11', 32), 'hex'), '02', 0, '{"draft":"updated"}'::jsonb) AS result`);
  check(legacy.rows[0].result.revision === 1, "Legacy revision zero could not be updated.");
  const playground = await client.query(`SELECT ${schema}.write_learner_workspace(
    decode(repeat('11', 32), 'hex'), 'playground', NULL, '{"draft":"playground"}'::jsonb) AS result`);
  check(playground.rows[0].result.revision === 1, "Playground could not be saved.");
  await client.query(replacement);
  const admin = "12345678-1234-4234-8234-123456789012";
  await client.query(`INSERT INTO ${schema}.test_users (id) VALUES ($1)`, [admin]);
  await client.query(`INSERT INTO ${schema}.administrators (user_id) VALUES ($1)`, [admin]);
  await client.query("SELECT set_config('breakpoint.test_admin', $1, true)", [admin]);
  const replaced = await client.query(`SELECT * FROM ${schema}.breakpoint_admin_replace_key($1)`, [inserted.rows[0].id]);
  const newKey = replaced.rows[0].access_key;
  check(typeof newKey === "string" && /^[0-9a-f]{64}$/.test(newKey), "Replacement did not issue a valid key.");
  check((await read("10")).status === "unauthorized", "Replacement retained the old session.");
  check((await write("10", 2, { draft: "revoked" })).status === "unauthorized", "Replaced key retained write access.");
  const newLogin = await client.query(`SELECT ${schema}.login_learner(
    decode(repeat('08', 32), 'hex'), extensions.digest($1, 'sha256'), 'New learner',
    decode(repeat('12', 32), 'hex')) AS status`, [newKey]);
  check(newLogin.rows[0].status === "accepted", "Replacement key could not sign in.");
  check((await read("12")).document.draft === "updated", "Replacement key could not recover the workspace.");
  await client.query("SAVEPOINT duplicate_replacement");
  let duplicateReplacementRejected = false;
  try { await client.query(`SELECT * FROM ${schema}.breakpoint_admin_replace_key($1)`, [inserted.rows[0].id]); }
  catch (error) {
    if (error?.code !== "22023") throw error;
    duplicateReplacementRejected = true;
    await client.query("ROLLBACK TO SAVEPOINT duplicate_replacement");
  }
  check(duplicateReplacementRejected, "The same key was replaced twice.");
  await client.query("SELECT set_config('breakpoint.test_admin', '', true)");
  await client.query("SAVEPOINT unauthorized_replacement");
  let unauthorizedRejected = false;
  try { await client.query(`SELECT * FROM ${schema}.breakpoint_admin_replace_key($1)`, [replaced.rows[0].id]); }
  catch (error) {
    if (error?.code !== "42501") throw error;
    unauthorizedRejected = true;
    await client.query("ROLLBACK TO SAVEPOINT unauthorized_replacement");
  }
  check(unauthorizedRejected, "Unauthorized key replacement was accepted.");
  await client.query(grants);
  const runtimeAccess = await client.query(`SELECT has_table_privilege('anon', $1, 'SELECT') AS table_access,
    has_function_privilege('anon', $2, 'EXECUTE') AS function_access`,
  [`${schema}.workspaces`, `${schema}.read_learner_workspace(bytea,text)`]);
  check(!runtimeAccess.rows[0].table_access && runtimeAccess.rows[0].function_access, "Runtime privileges are not restricted to approved functions.");
  await client.query("SET LOCAL ROLE anon");
  const roleRead = await client.query(`SELECT ${schema}.read_learner_workspace(
    decode(repeat('12', 32), 'hex'), '01') AS result`);
  check(roleRead.rows[0].result.document.draft === "updated", "Restricted runtime role could not read an authorized workspace.");
  await client.query("SAVEPOINT restricted_role");
  let directAccessRejected = false;
  try { await client.query(`SELECT * FROM ${schema}.workspaces`); }
  catch (error) {
    if (error?.code !== "42501") throw error;
    directAccessRejected = true;
    await client.query("ROLLBACK TO SAVEPOINT restricted_role");
  }
  check(directAccessRejected, "Restricted runtime role could access workspace tables directly.");
  await client.query("RESET ROLE");
  await client.query("ROLLBACK");
  console.log("Learner identity and runtime drafts validated in an isolated rolled-back schema.");
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  console.error("Learner identity migration test failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
