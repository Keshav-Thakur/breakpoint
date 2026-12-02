import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

const tables = [
  ["access_keys", "id::text"], ["administrators", "user_id::text"],
  ["schema_migrations", "version"], ["sessions", "id::text"],
  ["workspaces", "access_key_id::text || ':' || lab_id"],
];

export const fingerprintSql = `SELECT jsonb_build_object(${tables.map(([table, order]) => `
  '${table}', (SELECT jsonb_build_object('count', count(*), 'hash', encode(extensions.digest(
    coalesce(string_agg(encode(extensions.digest(convert_to(row_to_json(t)::text, 'UTF8'), 'sha256'), 'hex'), '' ORDER BY ${order}), ''),
    'sha256'), 'hex')) FROM breakpoint_private.${table} t)`).join(",")}) AS fingerprint`;

export async function fileSha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
