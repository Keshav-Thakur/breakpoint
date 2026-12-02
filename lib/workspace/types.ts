import type { GraphConfig, TestScenario } from "../../@types/simulation";

export interface WorkspaceInterview {
  slug: string;
  stage: number;
  remainingSeconds: number;
  requirements: string;
  notes: string;
  tradeoffs: string;
  twist: string;
  completed: boolean;
}

export interface WorkspaceDocument {
  schemaVersion: 1;
  revision: number;
  graph: GraphConfig;
  scenario: TestScenario;
  interview: WorkspaceInterview;
}

export type WorkspacePatch = Partial<Pick<WorkspaceDocument, "graph" | "scenario" | "interview">>;
export type WorkspaceStatus = "loading" | "saved" | "saving" | "error" | "conflict";

export const MAX_WORKSPACE_BYTES = 1_048_576;
