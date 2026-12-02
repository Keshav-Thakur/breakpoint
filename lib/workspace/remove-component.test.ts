import { describe, expect, it } from "vitest";
import { createColdCacheScenario, createDefaultScenario, createRepairedUrlShortenerGraph } from "../../scenarios/lab-01-url-shortener";
import { removeComponent } from "./remove-component";

describe("removing a component", () => {
  it("removes the selected node and its connections without changing unrelated graph data", () => {
    const graph = createRepairedUrlShortenerGraph();
    const scenario = createDefaultScenario();
    const result = removeComponent(graph, scenario, "url-database", createDefaultScenario());
    expect(result.graph.nodes.some((node) => node.id === "url-database")).toBe(false);
    expect(result.graph.edges.some((edge) => edge.source === "url-database" || edge.target === "url-database")).toBe(false);
    expect(result.graph.nodes).toEqual(graph.nodes.filter((node) => node.id !== "url-database"));
    expect(result.scenario).toEqual(scenario);
    expect(result.resetScenario).toBe(false);
    expect(graph.nodes.some((node) => node.id === "url-database")).toBe(true);
  });

  it("resets a scenario that injects a failure into the removed component", () => {
    const fallback = createDefaultScenario();
    const result = removeComponent(createRepairedUrlShortenerGraph(), createColdCacheScenario(), "redirect-cache", fallback);
    expect(result.resetScenario).toBe(true);
    expect(result.scenario).toEqual(fallback);
  });

  it("leaves a graph unchanged when the component does not exist", () => {
    const graph = createRepairedUrlShortenerGraph();
    const scenario = createDefaultScenario();
    expect(removeComponent(graph, scenario, "missing", scenario)).toEqual({ graph, scenario, resetScenario: false });
  });
});
