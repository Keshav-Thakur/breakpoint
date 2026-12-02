import { getLab } from "../../../../../scenarios/catalog";
import { createWorkspaceHandlers, localWorkspaceEnabled, unavailableWorkspaceResponse } from "../../../../../lib/workspace/http";
import { WorkspaceRepository } from "../../../../../lib/workspace/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(request: Request, context: { params: Promise<{ id: string }> }, method: "GET" | "PUT") {
  if (!localWorkspaceEnabled()) return unavailableWorkspaceResponse();
  const { id } = await context.params;
  if (!getLab(id) || id === "01") return Response.json({ error: "Lab not found" }, { status: 404 });
  return createWorkspaceHandlers(new WorkspaceRepository(undefined, undefined, id))[method](request);
}

export function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(request, context, "GET");
}

export function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  return handle(request, context, "PUT");
}
