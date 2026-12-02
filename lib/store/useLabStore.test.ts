import { describe, expect, it } from "vitest";
import { createDefaultScenario, createUrlShortenerGraph } from "../../scenarios/lab-01-url-shortener";
import { simulationModelKey } from "./useLabStore";

describe("simulation model identity", () => {
  it("keeps a verdict current when only a node position changes", () => {
    const graph = createUrlShortenerGraph();
    const scenario = createDefaultScenario();
    const moved = { ...graph, nodes: graph.nodes.map((node) => ({ ...node, position: { x: 123, y: 456 } })) };
    expect(simulationModelKey(moved, scenario)).toBe(simulationModelKey(graph, scenario));
  });

  it("invalidates a verdict when configuration, topology or scenario changes", () => {
    const graph = createUrlShortenerGraph();
    const scenario = createDefaultScenario();
    const original = simulationModelKey(graph, scenario);
    const changed = structuredClone(graph);
    changed.nodes[0].config.capacityRps++;
    expect(simulationModelKey(changed, scenario)).not.toBe(original);
    expect(simulationModelKey({ ...graph, edges: [] }, scenario)).not.toBe(original);
    expect(simulationModelKey(graph, { ...scenario, seed: scenario.seed + 1 })).not.toBe(original);
  });
});
