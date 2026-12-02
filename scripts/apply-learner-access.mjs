import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { lstat, open, readFile } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";
import pg from "pg";
import { fileSha256, fingerprintSql } from "./backup-fingerprint.mjs";

const checkOnly = process.argv.includes("--check");
const argument = process.argv.find((arg) => arg.startsWith("--backup="));
if (!checkOnly && !argument) throw new Error("Provide --backup=<verified backup manifest> before applying learner migrations.");
let backup;
if (argument) {
  const directoryPath = resolve("data/backups");
  const manifestPath = resolve(argument.slice("--backup=".length));
  if (!manifestPath.startsWith(`${directoryPath}${sep}`) || !(await lstat(manifestPath)).isFile()) throw new Error("Backup manifest must be a regular file inside data/backups.");
  backup = JSON.parse(await readFile(manifestPath, "utf8"));
  if (backup.version !== 1 || typeof backup.archive !== "string" || basename(backup.archive) !== backup.archive ||
      typeof backup.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(backup.sha256) || !backup.fingerprints) {
    throw new Error("Invalid backup manifest.");
  }
  const archive = resolve(directoryPath, backup.archive);
  if (!(await lstat(archive)).isFile() || await fileSha256(archive) !== backup.sha256) throw new Error("Backup archive integrity check failed.");
}
const directory = new URL("../supabase/drafts/", import.meta.url);
const files = [
  "202611300001_learner_identity.sql", "202611300002_learner_runtime.sql",
  "202611300003_key_replacement.sql", "202611300004_runtime_privileges.sql",
];
const drafts = await Promise.all(files.map(async (file) => {
  const sql = await readFile(new URL(file, directory), "utf8");
  return { version: file.slice(0, 12), sql, checksum: createHash("sha256").update(sql).digest("hex") };
}));
const prerequisites = await Promise.all([
  "202611270001_breakpoint_foundation.sql", "202611270002_admin_key_management.sql",
].map(async (file) => {
  const sql = await readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), "utf8");
  return { version: file.slice(0, 12), checksum: createHash("sha256").update(sql).digest("hex") };
}));
const { SUPABASE_DB_PASSWORD: password, SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_CA_FILE: caFile } = process.env;
if (!password || !host || !user || !caFile) throw new Error("Database migration environment is incomplete.");
const runtimePassword = randomBytes(32).toString("hex");
const salt = randomBytes(16);
const salted = pbkdf2Sync(runtimePassword, salt, 4096, 32, "sha256");
const clientKey = createHmac("sha256", salted).update("Client Key").digest();
const storedKey = createHash("sha256").update(clientKey).digest("base64");
const serverKey = createHmac("sha256", salted).update("Server Key").digest("base64");
const verifier = `SCRAM-SHA-256$4096:${salt.toString("base64")}$${storedKey}:${serverKey}`;
const connection = new pg.Client({
  host, port: 5432, user, password, database: "postgres",
  ssl: { ca: await readFile(caFile), rejectUnauthorized: true }, connectionTimeoutMillis: 10_000,
});
const secretPath = resolve(".env.breakpoint-runtime.local");
let transaction = false;
let secretWritten = false;
try {
  await connection.connect();
  await connection.query("BEGIN");
  transaction = true;
  await connection.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["breakpoint-foundation-migration"]);
  const versions = await connection.query("SELECT version, checksum FROM breakpoint_private.schema_migrations");
  const ledger = new Map(versions.rows.map((row) => [row.version, row.checksum]));
  for (const migration of prerequisites) {
    if (ledger.get(migration.version) !== migration.checksum) throw new Error("Foundation or admin migration checksum does not match.");
  }
  const applied = drafts.filter((migration) => ledger.has(migration.version));
  if (applied.length > 0) {
    if (applied.length !== drafts.length || applied.some((migration) => ledger.get(migration.version) !== migration.checksum)) {
      throw new Error("Learner migrations are incomplete or have a checksum mismatch.");
    }
    const role = await connection.query("SELECT to_regrole('breakpoint_runtime') IS NOT NULL AS present");
    if (!role.rows[0].present) throw new Error("Runtime role is missing.");
    await connection.query("ROLLBACK");
    transaction = false;
    console.log("Learner migrations are already recorded. Existing runtime credentials cannot be recovered by this script.");
  } else {
    const role = await connection.query("SELECT to_regrole('breakpoint_runtime') IS NOT NULL AS present");
    if (role.rows[0].present) throw new Error("The runtime role already exists; no changes made.");
    if (backup) {
      await connection.query("SET LOCAL TIME ZONE 'UTC'; SET LOCAL datestyle = 'ISO, YMD'; SET LOCAL bytea_output = 'hex'");
      await connection.query(`LOCK TABLE breakpoint_private.access_keys, breakpoint_private.administrators,
        breakpoint_private.schema_migrations, breakpoint_private.sessions, breakpoint_private.workspaces IN ACCESS EXCLUSIVE MODE`);
      const current = (await connection.query(fingerprintSql)).rows[0].fingerprint;
      if (JSON.stringify(current) !== JSON.stringify(backup.fingerprints)) throw new Error("Breakpoint data changed after the verified backup; create and verify a new backup.");
    }
    if (!checkOnly) {
      const runtimeUrl = new URL("postgresql://localhost/postgres");
      runtimeUrl.hostname = host;
      runtimeUrl.username = user.startsWith("postgres.") ? `breakpoint_runtime.${user.slice("postgres.".length)}` : "breakpoint_runtime";
      runtimeUrl.password = runtimePassword;
      const file = await open(secretPath, "wx", 0o600);
      try {
        await file.writeFile(`BREAKPOINT_DATABASE_URL=${runtimeUrl.toString()}\nBREAKPOINT_RATE_LIMIT_SECRET=${randomBytes(32).toString("hex")}\n`);
        await file.sync();
      } finally { await file.close(); }
      secretWritten = true;
    }
    await connection.query(`CREATE ROLE breakpoint_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '${verifier}'`);
    for (const migration of drafts) {
      await connection.query(migration.sql);
      await connection.query("INSERT INTO breakpoint_private.schema_migrations(version, checksum) VALUES ($1, $2)", [migration.version, migration.checksum]);
    }
    const grants = await connection.query(`
      SELECT has_table_privilege('breakpoint_runtime', 'breakpoint_private.workspaces', 'SELECT') AS table_access,
             has_function_privilege('breakpoint_runtime', 'breakpoint_private.read_learner_workspace(bytea,text)', 'EXECUTE') AS function_access,
             has_function_privilege('anon', 'breakpoint_private.read_learner_workspace(bytea,text)', 'EXECUTE') AS anonymous_access
    `);
    if (grants.rows[0].table_access || !grants.rows[0].function_access || grants.rows[0].anonymous_access) throw new Error("Unexpected runtime privileges.");
    await connection.query(checkOnly ? "ROLLBACK" : "COMMIT");
    transaction = false;
    if (checkOnly) {
      console.log("Learner migration dry run rolled back.");
    } else {
      const runtimeUser = user.startsWith("postgres.") ? `breakpoint_runtime.${user.slice("postgres.".length)}` : "breakpoint_runtime";
      const runtimeConnection = new pg.Client({
        host, port: 5432, user: runtimeUser, password: runtimePassword, database: "postgres",
        ssl: { ca: await readFile(caFile), rejectUnauthorized: true }, connectionTimeoutMillis: 10_000,
      });
      try {
        await runtimeConnection.connect();
        const verification = await runtimeConnection.query(`
          SELECT has_table_privilege(current_user, 'breakpoint_private.workspaces', 'SELECT') AS table_access,
                 breakpoint_private.learner_session_info(NULL) AS session
        `);
        if (verification.rows[0].table_access || verification.rows[0].session?.status !== "unauthorized") {
          throw new Error("Runtime role verification failed.");
        }
      } finally { await runtimeConnection.end(); }
      console.log(`Learner migrations applied and runtime role verified. Runtime credentials were saved locally at ${secretPath}.`);
    }
  }
} catch (error) {
  if (transaction) {
    try { await connection.query("ROLLBACK"); }
    catch { console.error("Could not confirm rollback; inspect the migration ledger before retrying."); }
  }
  const detail = error instanceof Error && !("code" in error) ? error.message :
    error && typeof error === "object" && "code" in error && typeof error.code === "string" && /^[A-Z0-9]+$/.test(error.code)
      ? `Database error (${error.code}).` : "Database error.";
  console.error("Learner migration was not confirmed.", detail);
  if (secretWritten) console.error(`The credential file at ${secretPath} was retained. Check the migration ledger before retrying.`);
  process.exitCode = 1;
} finally {
  await connection.end().catch(() => undefined);
}
