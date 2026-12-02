import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

const version = "202611270002";
const sql = await readFile(new URL("../supabase/migrations/202611270002_admin_key_management.sql", import.meta.url), "utf8");
const checksum = createHash("sha256").update(sql).digest("hex");
const { SUPABASE_DB_PASSWORD: password, SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_CA_FILE: caFile } = process.env;
if (!password || !host || !user || !caFile) throw new Error("Database migration environment is incomplete.");
const client = new pg.Client({
  host, port: 5432, user, password, database: "postgres",
  ssl: { ca: await readFile(caFile), rejectUnauthorized: true }, connectionTimeoutMillis: 10_000,
});
let inTransaction = false;
try {
  await client.connect();
  await client.query("BEGIN");
  inTransaction = true;
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["breakpoint-foundation-migration"]);
  const foundation = await client.query("SELECT version FROM breakpoint_private.schema_migrations WHERE version = $1", ["202611270001"]);
  if (foundation.rowCount !== 1) throw new Error("Breakpoint foundation migration is missing.");
  const prior = await client.query("SELECT checksum FROM breakpoint_private.schema_migrations WHERE version = $1", [version]);
  if (prior.rowCount) {
    if (prior.rows[0].checksum !== checksum) throw new Error("Admin migration checksum differs; no changes made.");
    console.log("Admin migration already applied with matching checksum.");
  } else {
    await client.query(sql);
    await client.query("INSERT INTO breakpoint_private.schema_migrations(version, checksum) VALUES ($1, $2)", [version, checksum]);
    const privileges = await client.query(`
      SELECT has_function_privilege('anon', 'public.breakpoint_admin_list_keys()', 'EXECUTE') AS anonymous,
             has_function_privilege('authenticated', 'public.breakpoint_admin_list_keys()', 'EXECUTE') AS authenticated
    `);
    if (privileges.rows[0].anonymous || !privileges.rows[0].authenticated) throw new Error("Unexpected RPC privileges.");
    if (process.argv.includes("--check")) {
      await client.query("ROLLBACK");
      inTransaction = false;
      console.log("Admin migration validated and rolled back.");
    } else console.log("Admin key-management functions applied.");
  }
  if (inTransaction) { await client.query("COMMIT"); inTransaction = false; }
} catch (error) {
  if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
  console.error("Admin migration failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally { await client.end().catch(() => undefined); }
