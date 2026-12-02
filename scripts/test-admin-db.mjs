import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { SUPABASE_DB_PASSWORD: password, SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_CA_FILE: caFile } = process.env;
if (!password || !host || !user || !caFile) throw new Error("Database test environment is incomplete.");
const client = new pg.Client({
  host, user, password, database: "postgres", port: 5432,
  ssl: { ca: await readFile(caFile), rejectUnauthorized: true }, connectionTimeoutMillis: 10_000,
});
let inTransaction = false;
try {
  await client.connect();
  await client.query("BEGIN");
  inTransaction = true;
  const admin = randomUUID();
  const nonAdmin = randomUUID();
  await client.query("INSERT INTO auth.users(id) VALUES ($1), ($2)", [admin, nonAdmin]);
  await client.query("INSERT INTO breakpoint_private.administrators(user_id) VALUES ($1)", [admin]);
  await client.query("SET LOCAL ROLE anon");
  await client.query("SAVEPOINT anonymous");
  let anonDenied = false;
  try { await client.query("SELECT * FROM public.breakpoint_admin_list_keys()"); }
  catch (error) { if (error.code !== "42501") throw error; anonDenied = true; }
  await client.query("ROLLBACK TO SAVEPOINT anonymous");
  if (!anonDenied) throw new Error("Anonymous role could call the administrator function.");
  await client.query("RESET ROLE");
  await client.query("SET LOCAL ROLE authenticated");
  await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [nonAdmin]);
  for (const [statement, params] of [
    ["SELECT * FROM public.breakpoint_admin_list_keys()", []],
    ["SELECT * FROM public.breakpoint_admin_create_key($1)", ["unauthorized"]],
    ["SELECT public.breakpoint_admin_revoke_key($1)", [randomUUID()]],
  ]) {
    await client.query("SAVEPOINT unauthorized");
    let denied = false;
    try { await client.query(statement, params); }
    catch (error) { if (error.code !== "42501") throw error; denied = true; }
    await client.query("ROLLBACK TO SAVEPOINT unauthorized");
    if (!denied) throw new Error("A non-administrator could execute an admin operation.");
  }
  await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [admin]);
  const created = await client.query("SELECT * FROM public.breakpoint_admin_create_key($1)", ["Temporary test"]);
  const key = created.rows[0];
  if (!/^[0-9a-f]{64}$/.test(key.access_key)) throw new Error("Invalid generated key.");
  const listed = await client.query("SELECT * FROM public.breakpoint_admin_list_keys() WHERE id = $1", [key.id]);
  if (listed.rowCount !== 1 || Object.hasOwn(listed.rows[0], "access_key") || Object.hasOwn(listed.rows[0], "key_digest")) throw new Error("Key list is invalid or exposes secret material.");
  const revoked = await client.query("SELECT public.breakpoint_admin_revoke_key($1) AS revoked", [key.id]);
  if (!revoked.rows[0].revoked) throw new Error("Revoke did not succeed.");
  const second = await client.query("SELECT public.breakpoint_admin_revoke_key($1) AS revoked", [key.id]);
  if (second.rows[0].revoked) throw new Error("Repeated revocation unexpectedly succeeded.");
  await client.query("ROLLBACK");
  inTransaction = false;
  console.log("Admin authorization, key creation, secret visibility, and revocation verified in a rolled-back transaction.");
} catch (error) {
  if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
  console.error("Admin database test failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally { await client.end().catch(() => undefined); }
