import { readFile } from "node:fs/promises";
import pg from "pg";

const userId = process.argv[2];
if (!userId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
  throw new Error("Provide the UUID of an existing Supabase Auth user.");
}
const { SUPABASE_DB_PASSWORD: password, SUPABASE_DB_HOST: host, SUPABASE_DB_USER: user, SUPABASE_DB_CA_FILE: caFile } = process.env;
if (!password || !host || !user || !caFile) throw new Error("Database migration environment is incomplete.");
const client = new pg.Client({
  host, port: 5432, user, password, database: "postgres",
  ssl: { ca: await readFile(caFile), rejectUnauthorized: true }, connectionTimeoutMillis: 10_000,
});
try {
  await client.connect();
  const result = await client.query(`
    INSERT INTO breakpoint_private.administrators(user_id)
    SELECT id FROM auth.users WHERE id = $1
    ON CONFLICT (user_id) DO NOTHING RETURNING user_id
  `, [userId]);
  if (!result.rowCount) {
    const user = await client.query("SELECT EXISTS(SELECT 1 FROM auth.users WHERE id = $1) AS exists", [userId]);
    if (!user.rows[0].exists) throw new Error("No Supabase Auth user has that UUID.");
    console.log("This user already has Breakpoint administrator access.");
  } else console.log("Breakpoint administrator access granted.");
} catch (error) {
  console.error("Could not grant administrator access:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally { await client.end().catch(() => undefined); }
