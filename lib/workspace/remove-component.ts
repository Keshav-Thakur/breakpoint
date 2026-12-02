import type { GraphConfig, TestScenario } from "../../@types/simulation";

export function removeComponent(graph: GraphConfig, scenario: TestScenario, nodeId: string, fallback: TestScenario) {
  const removed = graph.nodes.some((node) => node.id === nodeId);
  if (!removed) return { graph, scenario, resetScenario: false };
  const resetScenario = scenario.failures.some((failure) => failure.nodeId === nodeId);
  return {
    graph: {
      ...graph,
      nodes: graph.nodes.filter((node) => node.id !== nodeId),
      edges: graph.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
    },
    scenario: resetScenario ? fallback : scenario,
    resetScenario,
  };
}
