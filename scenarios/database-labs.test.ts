import { describe, expect, it } from "vitest";
import type { GraphConfig, ScenarioResult, TestScenario } from "../@types/simulation";
import { inspectorFields } from "../components/labInspector";
import { DeterministicSimulationEngine } from "../lib/simulation/engine";
import { databaseLabs } from "./database-labs";

function execute(engine: DeterministicSimulationEngine, scenario: TestScenario): ScenarioResult {
  engine.start();
  for (let t = 0; t < scenario.durationMs; t += scenario.tickMs) engine.step();
  const completed = engine.drainEvents().find((event) => event.type === "completed");
  if (!completed || completed.type !== "completed") throw new Error("Missing verdict");
  return completed.result;
}

function run(graph: GraphConfig, scenario: TestScenario): ScenarioResult {
  const engine = new DeterministicSimulationEngine(graph, scenario);
  try { return execute(engine, scenario); } finally { engine.dispose(); }
}

function node(graph: GraphConfig, id: string) {
  const found = graph.nodes.find((item) => item.id === id);
  if (!found) throw new Error(`Missing node ${id}`);
  return found;
}

function edge(graph: GraphConfig, id: string) {
  const found = graph.edges.find((item) => item.id === id);
  if (!found) throw new Error(`Missing edge ${id}`);
  return found;
}

function repair(graph: GraphConfig, id: string) {
  if (id === "17") {
    node(graph, "db").config.capacityRps = 2_000;
    node(graph, "db").config.poolSize = 40;
    node(graph, "api").config.replicas = 3;
  } else {
    edge(graph, "api-large").weight = 4;
    node(graph, "large").config.poolSize = 50;
  }
}

describe("database labs 17–18", () => {
  it("creates independent fixtures and uses inspector-editable settings", () => {
    expect(databaseLabs.map((lab) => lab.id)).toEqual(["17", "18"]);
    expect(inspectorFields("database")).toEqual(expect.arrayContaining(["capacityRps", "poolSize", "maxQueueDepth"]));
    for (const lab of databaseLabs) {
      const graph = lab.createGraph();
      const scenario = lab.createScenario();
      graph.nodes[0].config.replicas = 99;
      graph.edges[0].weight = 99;
      scenario.load.requestsPerSecond = 1;
      scenario.targets.maxErrorRate = 1;
      scenario.failures.push({ id: "x", nodeId: "client", mode: "offline", magnitude: 1, startAtMs: 0, durationMs: 100 });
      expect(lab.createGraph().nodes[0].config.replicas).toBe(1);
      expect(lab.createGraph().edges[0].weight).toBe(1);
      expect(lab.createScenario().load.requestsPerSecond).not.toBe(1);
      expect(lab.createScenario().targets.maxErrorRate).toBe(0.005);
      expect(lab.createScenario().failures).toEqual([]);
    }
  });

  it("requires both database start capacity and pool concurrency, not a deeper queue", () => {
    const lab = databaseLabs[0];
    const scenario = lab.createScenario();
    const starterGraph = lab.createGraph();
    const starter = run(starterGraph, scenario);
    expect(starter.passed).toBe(false);
    expect(starter.observation!.generatedRequests).toBe(8_000);
    expect(starter.checks.throughput).toBe(false);
    expect(starter.checks.cost).toBe(false);

    const deeperQueue = structuredClone(starterGraph);
    node(deeperQueue, "db").config.maxQueueDepth = 1_000;
    expect(run(deeperQueue, scenario).checks.throughput).toBe(false);

    const capacityOnly = structuredClone(starterGraph);
    node(capacityOnly, "db").config.capacityRps = 2_000;
    expect(run(capacityOnly, scenario).checks.throughput).toBe(false);

    const poolOnly = structuredClone(starterGraph);
    node(poolOnly, "db").config.poolSize = 40;
    expect(run(poolOnly, scenario).checks.throughput).toBe(false);

    const databaseOnly = structuredClone(starterGraph);
    node(databaseOnly, "db").config.capacityRps = 2_000;
    node(databaseOnly, "db").config.poolSize = 40;
    expect(run(databaseOnly, scenario).checks.cost).toBe(false);

    const tooSmall = structuredClone(databaseOnly);
    node(tooSmall, "api").config.replicas = 2;
    const undersized = run(tooSmall, scenario);
    expect(undersized.checks.cost).toBe(true);
    expect(undersized.checks.latency).toBe(false);

    repair(starterGraph, lab.id);
    const result = run(starterGraph, scenario);
    expect(result.passed, JSON.stringify(result.observation)).toBe(true);
    expect(result.observation).toMatchObject({
      generatedRequests: 8_000, completedRequests: 8_000, errorRate: 0,
      latencyP99Ms: 27, throughputRps: 400, peakCostPerHour: 0.87652,
    });
  });

  it("requires a weighted split and pool capacity, while an extreme split misses p99", () => {
    const lab = databaseLabs[1];
    const scenario = lab.createScenario();
    const graph = lab.createGraph();
    const starter = run(graph, scenario);
    expect(starter.passed).toBe(false);
    expect(starter.observation!.generatedRequests).toBe(12_000);
    expect(starter.checks.throughput).toBe(false);

    const weightOnly = structuredClone(graph);
    edge(weightOnly, "api-large").weight = 4;
    expect(run(weightOnly, scenario).checks.throughput).toBe(false);

    const poolOnly = structuredClone(graph);
    node(poolOnly, "large").config.poolSize = 50;
    const equalSplit = run(poolOnly, scenario);
    expect(equalSplit.passed).toBe(false);
    expect(equalSplit.checks.latency || equalSplit.checks.throughput).toBe(false);
    expect(equalSplit.finalSnapshot.nodes.small.failedRequests).toBeGreaterThan(0);

    repair(graph, lab.id);
    const result = run(graph, scenario);
    expect(result.passed, JSON.stringify(result.observation)).toBe(true);
    expect(result.observation).toMatchObject({
      generatedRequests: 12_000, completedRequests: 12_000, errorRate: 0,
      latencyP99Ms: 48, throughputRps: 600, peakCostPerHour: 0.445,
    });

    edge(graph, "api-small").weight = 0;
    const allLarge = run(graph, scenario);
    expect(allLarge.checks.latency).toBe(false);
    expect(allLarge.observation!.latencyP99Ms).toBeGreaterThan(50);
    expect(allLarge.checks.throughput).toBe(true);
  });

  it("replays each repaired fixture deterministically after reset", () => {
    for (const lab of databaseLabs) {
      const graph = lab.createGraph();
      const scenario = lab.createScenario();
      repair(graph, lab.id);
      const engine = new DeterministicSimulationEngine(graph, scenario);
      try {
        const first = execute(engine, scenario);
        expect(first.passed).toBe(true);
        engine.reset();
        const second = execute(engine, scenario);
        expect(second.checks).toEqual(first.checks);
        expect(second.observation).toEqual(first.observation);
        expect(second.finalSnapshot.nodes).toEqual(first.finalSnapshot.nodes);
        expect(second.finalSnapshot.edges).toEqual(first.finalSnapshot.edges);
      } finally {
        engine.dispose();
      }
    }
  });
});
