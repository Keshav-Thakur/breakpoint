import { randomBytes } from "node:crypto";
import { chmod, mkdir, open, unlink } from "node:fs/promises";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const { SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_PASSWORD: password, SUPABASE_DB_CA_FILE: caFile } = process.env;
if (!host || !user || !password || !caFile) throw new Error("Database backup environment is incomplete.");
const dump = process.env.PG_DUMP_BIN || "pg_dump";
const restore = process.env.PG_RESTORE_BIN || "pg_restore";
const directory = resolve("data/backups");
await mkdir(directory, { recursive: true, mode: 0o700 });
const filename = `breakpoint-pre-learner-${new Date().toISOString().replaceAll(":", "-")}-${randomBytes(4).toString("hex")}.dump`;
const file = resolve(directory, filename);
const reservation = await open(file, "wx", 0o600);
await reservation.close();
const env = { ...process.env, PGHOST: host, PGPORT: "5432", PGUSER: user, PGPASSWORD: password,
  PGDATABASE: "postgres", PGSSLMODE: "verify-full", PGSSLROOTCERT: caFile, PGAPPNAME: "breakpoint-backup" };

function run(command, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "ignore", "inherit"] });
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolvePromise() : reject(new Error(`${command} failed with status ${code}.`)));
  });
}

try {
  await run(dump, ["--format=custom", `--file=${file}`, "postgres"]);
  await chmod(file, 0o600);
  await run(restore, ["--list", file]);
  console.log(`Database archive created and structurally checked: ${file}`);
  console.log("The archive contains sensitive data. Keep it private; a separate restore test is still required.");
} catch (error) {
  await unlink(file);
  throw error;
}
