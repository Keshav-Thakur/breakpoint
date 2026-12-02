import { randomBytes } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { lstat, open } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { fileSha256, fingerprintSql } from "./backup-fingerprint.mjs";

const { SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_PASSWORD: password, SUPABASE_DB_CA_FILE: caFile } = process.env;
if (!host || !user || !password || !caFile) throw new Error("Database verification environment is incomplete.");
const directory = resolve("data/backups");
const archive = resolve(process.argv[2] || "");
if (!archive.startsWith(`${directory}${sep}`) || !(await lstat(archive)).isFile()) throw new Error("Choose a regular archive inside data/backups.");
const restore = process.env.PG_RESTORE_BIN || "pg_restore";
const psql = process.env.PSQL_BIN || "psql";
const schema = `breakpoint_test_${randomBytes(8).toString("hex")}`;
const env = { ...process.env, PGHOST: host, PGPORT: "5432", PGUSER: user, PGPASSWORD: password,
  PGDATABASE: "postgres", PGSSLMODE: "verify-full", PGSSLROOTCERT: caFile, PGAPPNAME: "breakpoint-backup-verification" };
const { stdout } = await promisify(execFile)(restore,
  ["--schema=breakpoint_private", "--no-owner", "--no-acl", "--file=-", archive],
  { env, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
let inCopy = false;
let copies = 0;
const restored = stdout.split("\n").map((line) => {
  if (inCopy) {
    if (line === "\\.") inCopy = false;
    return line;
  }
  const transformed = line.replaceAll("breakpoint_private", schema);
  if (/^COPY\s+.+\s+FROM stdin;$/.test(line)) { inCopy = true; copies++; }
  return transformed;
}).join("\n");
if (inCopy || copies !== 5) throw new Error("Archive does not contain the five expected Breakpoint data tables.");
const tables = ["access_keys", "administrators", "schema_migrations", "sessions", "workspaces"];
const comparisons = tables.map((table) => `
  IF EXISTS ((TABLE breakpoint_private.${table} EXCEPT TABLE ${schema}.${table})
             UNION ALL (TABLE ${schema}.${table} EXCEPT TABLE breakpoint_private.${table}))
  THEN RAISE EXCEPTION 'Backup verification mismatch for ${table}'; END IF;`).join("\n");
const sql = `BEGIN;\nSET LOCAL TIME ZONE 'UTC'; SET LOCAL datestyle = 'ISO, YMD'; SET LOCAL bytea_output = 'hex';\nCREATE SCHEMA ${schema};\n${restored}\nDO $verify$ BEGIN ${comparisons} END $verify$;\n${fingerprintSql};\nROLLBACK;\n`;
let output = "";
await new Promise((resolvePromise, reject) => {
  const child = spawn(psql, ["--no-psqlrc", "--set=ON_ERROR_STOP=1", "--quiet", "--tuples-only", "--no-align"], { env, stdio: ["pipe", "pipe", "pipe"] });
  let diagnostics = "";
  let inputFailed = false;
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { diagnostics += chunk; });
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { output += chunk; });
  child.once("error", reject);
  child.stdin.on("error", () => { inputFailed = true; });
  child.once("close", (code) => {
    if (code === 0 && !inputFailed) resolvePromise();
    else {
      const mismatch = diagnostics.match(/Backup verification mismatch for (access_keys|administrators|schema_migrations|sessions|workspaces)/);
      reject(new Error(mismatch ? mismatch[0] : `Backup restore verification failed (psql status ${code}).`));
    }
  });
  child.stdin.end(sql);
});
const fingerprints = JSON.parse(output.trim());
const manifestPath = `${archive}.manifest.json`;
const manifest = await open(manifestPath, "wx", 0o600);
try {
  await manifest.writeFile(JSON.stringify({ version: 1, archive: basename(archive), sha256: await fileSha256(archive), fingerprints }));
  await manifest.sync();
} finally { await manifest.close(); }
console.log("Restored all five Breakpoint tables into an isolated transaction and verified their contents; the transaction was rolled back.");
console.log(`Backup verification manifest saved at ${manifestPath}.`);
console.log("This checks the affected Breakpoint data, not a full-project disaster recovery restore.");
