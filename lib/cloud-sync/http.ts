import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

export const COOKIE = "__Host-breakpoint-session";
export const LOCAL_COOKIE = "breakpoint-local-session";
export const sessionDigest = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");
export const jsonResponse = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export function sessionToken(request: NextRequest, local: boolean): string | null {
  const token = request.cookies.get(local ? LOCAL_COOKIE : COOKIE)?.value;
  return token && /^[0-9a-f]{64}$/.test(token) ? token : null;
}

export async function readBoundedJson(request: Request, maxBytes: number): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") throw new Error("Unsupported content type");
  if (Number(request.headers.get("content-length")) > maxBytes) throw new Error("Body too large");
  if (!request.body) throw new Error("Missing body");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) { await reader.cancel(); throw new Error("Body too large"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
}
