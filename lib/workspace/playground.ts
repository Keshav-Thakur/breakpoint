import type { GraphConfig, SimMetricSnapshot, TestScenario } from "../../@types/simulation";
import { createNode } from "../../scenarios/lab-01-url-shortener";
import type { WorkspaceDocument } from "./types";

export const PLAYGROUND_ID = "playground";

export function createPlaygroundStarter(): { graph: GraphConfig; scenario: TestScenario } {
  return {
    graph: {
      version: 1, id: "playground", name: "Open playground",
      description: "An independent architecture draft.",
      nodes: [createNode("client", "client", { x: 80, y: 180 })], edges: [],
    },
    scenario: {
      id: "playground-load", name: "Custom load", description: "Deterministic offered traffic.",
      durationMs: 30_000, tickMs: 100, seed: 42,
      load: { requestsPerSecond: 100, readRatio: 0.9, rampUpMs: 0, hotKeyRatio: 0.8 },
      failures: [],
      targets: { maxP95LatencyMs: 1000, maxP99LatencyMs: 1000, maxErrorRate: 0.01, minThroughputRps: 100, maxCostPerHour: 100 },
    },
  };
}

export function createPlaygroundWorkspace(): WorkspaceDocument {
  return {
    schemaVersion: 1, revision: 0, ...createPlaygroundStarter(),
    interview: { slug: "url-shortener", stage: 0, remainingSeconds: 2700, requirements: "", notes: "", tradeoffs: "", twist: "", completed: false },
  };
}

/** Snapshot signals, not a diagnosis of unmodeled system behavior. */
export function playgroundSignals(graph: GraphConfig, snapshot: SimMetricSnapshot) {
  return graph.nodes.flatMap((node) => {
    const metrics = snapshot.nodes[node.id];
    if (!metrics) return [];
    const signals: string[] = [];
    if (metrics.utilization >= 0.8) signals.push(`${Math.round(metrics.utilization * 100)}% utilization`);
    if (metrics.queueDepth > 0) signals.push(`${metrics.queueDepth} queued`);
    if (metrics.droppedRequests > 0) signals.push(`${metrics.droppedRequests} cumulative drops`);
    return signals.length ? [{ id: node.id, label: node.label, signals }] : [];
  });
}
