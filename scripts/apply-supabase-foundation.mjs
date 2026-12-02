import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";

const version = "202611270001";
const sql = await readFile(new URL("../supabase/migrations/202611270001_breakpoint_foundation.sql", import.meta.url), "utf8");
const checksum = createHash("sha256").update(sql).digest("hex");
const { SUPABASE_DB_PASSWORD: password, SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_CA_FILE: caFile } = process.env;
if (!password || !host || !user || !caFile) {
  throw new Error("Set SUPABASE_DB_PASSWORD, SUPABASE_DB_HOST, SUPABASE_DB_USER and SUPABASE_DB_CA_FILE in the local environment.");
}
const client = new pg.Client({
  host, port: 5432, user, password, database: "postgres",
  ssl: { ca: await readFile(caFile), rejectUnauthorized: true },
  connectionTimeoutMillis: 10_000,
});
let inTransaction = false;
try {
  await client.connect();
  await client.query("BEGIN");
  inTransaction = true;
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["breakpoint-foundation-migration"]);
  const found = await client.query("SELECT to_regnamespace($1) IS NOT NULL AS present", ["breakpoint_private"]);
  if (found.rows[0].present) {
    const table = await client.query("SELECT to_regclass($1) IS NOT NULL AS present", ["breakpoint_private.schema_migrations"]);
    if (!table.rows[0].present) throw new Error("An existing breakpoint_private schema has no migration ledger; no changes made.");
    const existing = await client.query("SELECT checksum FROM breakpoint_private.schema_migrations WHERE version = $1", [version]);
    if (existing.rows.length !== 1 || existing.rows[0].checksum !== checksum) {
      throw new Error("Existing Breakpoint schema does not match this migration; no changes made.");
    }
    console.log("Breakpoint foundation already applied with matching checksum.");
  } else {
    await client.query(sql);
    await client.query("INSERT INTO breakpoint_private.schema_migrations(version, checksum) VALUES ($1, $2)", [version, checksum]);
    const result = await client.query(`
      SELECT count(*)::int AS count
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'breakpoint_private' AND c.relkind = 'r' AND c.relrowsecurity
    `);
    if (result.rows[0].count !== 5) throw new Error("Expected RLS on all five foundation tables.");
    if (process.argv.includes("--check")) {
      console.log("Foundation validated; rolling back dry run.");
      await client.query("ROLLBACK");
      inTransaction = false;
      process.exitCode = 0;
    } else {
      console.log("Breakpoint private database foundation applied.");
    }
  }
  if (inTransaction) { await client.query("COMMIT"); inTransaction = false; }
} catch (error) {
  if (inTransaction) await client.query("ROLLBACK").catch(() => undefined);
  console.error("Foundation migration failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
