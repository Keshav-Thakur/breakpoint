import { createWorkspaceHandlers } from "../../../lib/workspace/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const { GET, PUT } = createWorkspaceHandlers();
