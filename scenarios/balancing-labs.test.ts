import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import type { GraphConfig, ScenarioResult, TestScenario } from "../@types/simulation";
import { inspectorFields } from "../components/labInspector";
import { DeterministicSimulationEngine } from "../lib/simulation/engine";
import { browserWorkspaceRequest } from "../lib/workspace/browser-storage";
import type { WorkspaceDocument } from "../lib/workspace/types";
import { balancingLabs } from "./balancing-labs";

function execute(engine: DeterministicSimulationEngine, scenario: TestScenario): ScenarioResult {
  engine.start();
  for (let elapsed = 0; elapsed < scenario.durationMs; elapsed += scenario.tickMs) engine.step();
  const completed = engine.drainEvents().find((event) => event.type === "completed");
  if (!completed || completed.type !== "completed") throw new Error("Missing completed verdict");
  return completed.result;
}

function run(graph: GraphConfig, scenario: TestScenario): ScenarioResult {
  const engine = new DeterministicSimulationEngine(graph, scenario);
  try { return execute(engine, scenario); } finally { engine.dispose(); }
}

function replay(graph: GraphConfig, scenario: TestScenario): ScenarioResult {
  const engine = new DeterministicSimulationEngine(graph, scenario);
  try {
    const first = execute(engine, scenario);
    expect(first.passed, JSON.stringify(first.observation)).toBe(true);
    engine.reset();
    const second = execute(engine, scenario);
    expect(second.checks).toEqual(first.checks);
    expect(second.observation).toEqual(first.observation);
    expect(second.finalSnapshot.nodes).toEqual(first.finalSnapshot.nodes);
    expect(second.finalSnapshot.edges).toEqual(first.finalSnapshot.edges);
    return first;
  } finally { engine.dispose(); }
}

describe("balancing labs", () => {
  it("creates independent graph and scenario fixtures and uses inspector-editable settings", () => {
    expect(balancingLabs.map((lab) => lab.id)).toEqual(["19", "20"]);
    expect(inspectorFields("service")).toContain("replicas");
    expect(inspectorFields("database")).toEqual(expect.arrayContaining(["replicas", "poolSize"]));
    for (const lab of balancingLabs) {
      const graph = lab.createGraph();
      const otherGraph = lab.createGraph();
      graph.nodes[0].config.capacityRps = 1;
      graph.edges[0].weight = 0;
      expect(otherGraph.nodes[0].config.capacityRps).not.toBe(1);
      expect(otherGraph.edges[0].weight).toBe(1);
      const scenario = lab.createScenario();
      const otherScenario = lab.createScenario();
      scenario.load.requestsPerSecond = 1;
      scenario.targets.maxCostPerHour = 100;
      scenario.failures.push({ id: "test", nodeId: "client", mode: "offline", magnitude: 1, startAtMs: 0, durationMs: 100 });
      expect(otherScenario.load.requestsPerSecond).not.toBe(1);
      expect(otherScenario.targets.maxCostPerHour).toBeLessThan(1);
      expect(otherScenario.failures).toEqual([]);
    }
  });

  it("requires sizing the small pool rather than changing round-robin weights or excluding it", () => {
    const lab = balancingLabs[0];
    const scenario = lab.createScenario();
    const graph = lab.createGraph();
    const starter = run(graph, scenario);
    expect(starter.passed).toBe(false);
    expect(starter.observation!.generatedRequests).toBe(8_000);
    expect(starter.checks.errorRate).toBe(false);

    const reweighted = structuredClone(graph);
    reweighted.edges.find((edge) => edge.id === "lb-small")!.weight = 0.1;
    reweighted.edges.find((edge) => edge.id === "lb-large")!.weight = 10;
    const weightedResult = run(reweighted, scenario);
    expect(weightedResult.passed).toBe(false);
    expect(weightedResult.observation).toEqual(starter.observation);
    expect(weightedResult.finalSnapshot.edges).toEqual(starter.finalSnapshot.edges);

    const excluded = structuredClone(graph);
    excluded.edges.find((edge) => edge.id === "lb-small")!.weight = 0;
    const excludedResult = run(excluded, scenario);
    expect(excludedResult.passed).toBe(false);
    expect(excludedResult.checks.errorRate).toBe(false);

    const oversized = structuredClone(graph);
    oversized.nodes.find((node) => node.id === "small")!.config.replicas = 3;
    const oversizedResult = run(oversized, scenario);
    expect(oversizedResult.checks.cost).toBe(false);
    expect(oversizedResult.passed).toBe(false);

    const repaired = structuredClone(graph);
    repaired.nodes.find((node) => node.id === "small")!.config.replicas = 2;
    const result = replay(repaired, scenario);
    expect(result.checks).toEqual({ latency: true, errorRate: true, throughput: true, cost: true });
    expect(result.observation!.generatedRequests).toBe(8_000);
    expect(result.observation!.peakCostPerHour).toBeLessThanOrEqual(0.7);
  });

  it("needs API capacity, write-pool capacity, and an affordable replica count", () => {
    const lab = balancingLabs[1];
    const scenario = lab.createScenario();
    const graph = lab.createGraph();
    const starter = run(graph, scenario);
    expect(starter.passed).toBe(false);
    expect(starter.observation!.generatedRequests).toBe(12_000);
    expect(starter.checks.errorRate).toBe(false);

    const apiOnly = structuredClone(graph);
    apiOnly.nodes.find((node) => node.id === "api")!.config.replicas = 3;
    const apiResult = run(apiOnly, scenario);
    expect(apiResult.passed).toBe(false);
    expect(apiResult.checks.errorRate).toBe(false);
    expect(apiResult.checks.cost).toBe(false);

    const poolOnly = structuredClone(graph);
    poolOnly.nodes.find((node) => node.id === "db")!.config.poolSize = 20;
    const poolResult = run(poolOnly, scenario);
    expect(poolResult.passed).toBe(false);
    expect(poolResult.checks.errorRate).toBe(false);

    const extraDbReplicas = structuredClone(apiOnly);
    extraDbReplicas.nodes.find((node) => node.id === "db")!.config.replicas = 4;
    const extraResult = run(extraDbReplicas, scenario);
    expect(extraResult.passed).toBe(false);
    expect(extraResult.checks.errorRate).toBe(false);
    expect(extraResult.observation!.completedRequests).toBe(apiResult.observation!.completedRequests);

    const capacityOnly = structuredClone(apiOnly);
    capacityOnly.nodes.find((node) => node.id === "db")!.config.poolSize = 20;
    const capacityResult = run(capacityOnly, scenario);
    expect(capacityResult.checks.errorRate, JSON.stringify(capacityResult.observation)).toBe(true);
    expect(capacityResult.checks.latency).toBe(true);
    expect(capacityResult.checks.throughput).toBe(true);
    expect(capacityResult.checks.cost).toBe(false);
    expect(capacityResult.passed).toBe(false);

    const repaired = structuredClone(capacityOnly);
    repaired.nodes.find((node) => node.id === "db")!.config.replicas = 1;
    const result = replay(repaired, scenario);
    expect(result.checks).toEqual({ latency: true, errorRate: true, throughput: true, cost: true });
    expect(result.observation!.generatedRequests).toBe(12_000);
    expect(result.observation!.peakCostPerHour).toBeLessThanOrEqual(0.8);
  });

  it("persists separate lab drafts and restores each fresh starter", async () => {
    const load = async (id: string) => (await (await browserWorkspaceRequest(id, "GET")).json()) as WorkspaceDocument;
    const first = await load("19");
    const second = await load("20");
    first.graph.nodes.find((node) => node.id === "small")!.config.replicas = 2;
    second.graph.nodes.find((node) => node.id === "api")!.config.replicas = 3;
    second.graph.nodes.find((node) => node.id === "db")!.config.poolSize = 20;
    second.graph.nodes.find((node) => node.id === "db")!.config.replicas = 1;
    expect((await browserWorkspaceRequest("19", "PUT", first)).status).toBe(200);
    expect((await browserWorkspaceRequest("20", "PUT", second)).status).toBe(200);
    const savedFirst = await load("19");
    const savedSecond = await load("20");
    expect(savedFirst.graph).toEqual(first.graph);
    expect(savedSecond.graph).toEqual(second.graph);
    expect((await browserWorkspaceRequest("19", "PUT", {
      ...savedFirst, graph: balancingLabs[0].createGraph(), scenario: balancingLabs[0].createScenario(),
    })).status).toBe(200);
    const restored = await load("19");
    expect(restored.graph).toEqual(balancingLabs[0].createGraph());
    expect(restored.scenario).toEqual(balancingLabs[0].createScenario());
    expect(await load("20")).toEqual(savedSecond);
    expect((await browserWorkspaceRequest("20", "PUT", {
      ...savedSecond, graph: balancingLabs[1].createGraph(), scenario: balancingLabs[1].createScenario(),
    })).status).toBe(200);
    const restoredSecond = await load("20");
    expect(restoredSecond.graph).toEqual(balancingLabs[1].createGraph());
    expect(restoredSecond.scenario).toEqual(balancingLabs[1].createScenario());
  });
});
