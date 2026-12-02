import { describe, expect, it } from "vitest";
import type { GraphConfig, ScenarioResult, TestScenario } from "../@types/simulation";
import { DeterministicSimulationEngine } from "../lib/simulation/engine";
import { createEdge, createNode } from "./lab-01-url-shortener";
import { reliabilityLabs } from "./reliability-labs";

function execute(engine: DeterministicSimulationEngine, scenario: TestScenario): ScenarioResult {
  engine.start();
  for (let elapsed = 0; elapsed < scenario.durationMs; elapsed += scenario.tickMs) engine.step();
  const completed = engine.drainEvents().find((event) => event.type === "completed");
  if (!completed || completed.type !== "completed") throw new Error("Missing completed verdict");
  return completed.result;
}

function run(graph: GraphConfig, scenario: TestScenario): ScenarioResult {
  const engine = new DeterministicSimulationEngine(graph, scenario);
  try {
    return execute(engine, scenario);
  } finally {
    engine.dispose();
  }
}

describe("reliability labs", () => {
  it("uses fresh, uniquely identified fixtures with explicit workload windows", () => {
    expect(reliabilityLabs.map((lab) => lab.id)).toEqual(["15", "16"]);
    expect(reliabilityLabs.map((lab) => lab.lesson)).toEqual(["timeouts-retries", "cost-tradeoffs"]);
    for (const lab of reliabilityLabs) {
      const graph = lab.createGraph();
      graph.nodes[0].label = "Changed";
      expect(lab.createGraph().nodes[0].label).not.toBe("Changed");
      const scenario = lab.createScenario();
      expect(scenario.durationMs).toBe(20_000);
      expect(scenario.load.requestsPerSecond).toBe(200);
      expect(scenario.targets).toMatchObject({
        maxErrorRate: 0.005,
        minThroughputRps: 199,
        maxCostPerHour: 1,
      });
      expect(scenario.targets.maxP99LatencyMs).toBe(lab.id === "16" ? 15 : 50);
    }
    expect(reliabilityLabs[0].createScenario().failures).toMatchObject([
      { nodeId: "ledger", mode: "errorRate", magnitude: 0.2, startAtMs: 5_000, durationMs: 10_000 },
    ]);
    expect(reliabilityLabs[0].createScenario().description).toMatch(/idempotency|duplicate write effects/i);
  });

  it("requires bounded retries for a transient ledger error burst; a breaker alone is not a repair", () => {
    const lab = reliabilityLabs[0];
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    const starter = run(graph, scenario);
    expect(starter.passed).toBe(false);
    expect(starter.observation!.generatedRequests).toBe(4_000);
    expect(starter.observation!.errorRate).toBeGreaterThan(0.005);

    const oneRetry = structuredClone(graph);
    oneRetry.nodes.find((node) => node.id === "ledger")!.config.retryCount = 1;
    expect(run(oneRetry, scenario).checks.errorRate).toBe(false);

    const breakerOnly = structuredClone(graph);
    breakerOnly.nodes.splice(2, 0, createNode("circuitBreaker", "breaker", { x: 470, y: 180 }, {
      circuitBreakerThreshold: 0.1,
    }));
    breakerOnly.edges = [
      createEdge("client-checkout", "client", "checkout"),
      createEdge("checkout-breaker", "checkout", "breaker"),
      createEdge("breaker-ledger", "breaker", "ledger"),
    ];
    const masked = run(breakerOnly, scenario);
    expect(masked.passed).toBe(false);
    expect(masked.observation!.errorRate).toBeGreaterThan(0.005);

    const repaired = structuredClone(graph);
    repaired.nodes.find((node) => node.id === "ledger")!.config.retryCount = 2;
    const engine = new DeterministicSimulationEngine(repaired, scenario);
    try {
      const result = execute(engine, scenario);
      expect(result.passed, JSON.stringify(result.observation)).toBe(true);
      expect(result.checks).toEqual({ latency: true, errorRate: true, throughput: true, cost: true });
      expect(result.observation!.generatedRequests).toBe(4_000);
      expect(result.observation!.errorRate).toBeLessThanOrEqual(0.005);
      expect(result.observation!.latencyP99Ms).toBeLessThanOrEqual(50);
      engine.reset();
      const replay = execute(engine, scenario);
      expect(replay.observation).toEqual(result.observation);
      expect(replay.finalSnapshot.nodes).toEqual(result.finalSnapshot.nodes);
    } finally {
      engine.dispose();
    }
  });

  it("models a bad-release rollback instead of treating a circuit breaker as an error fix", () => {
    const lab = reliabilityLabs[1];
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    const starter = run(graph, scenario);
    expect(starter.passed).toBe(false);
    expect(starter.observation!.generatedRequests).toBe(4_000);
    expect(starter.observation!.errorRate).toBeGreaterThan(0.005);
    expect(starter.checks.cost).toBe(false);

    const rollbackOnly = structuredClone(graph);
    rollbackOnly.nodes.find((node) => node.id === "checkout")!.config.errorRate = 0;
    const errorOnlyRepair = run(rollbackOnly, scenario);
    expect(errorOnlyRepair.checks.errorRate).toBe(true);
    expect(errorOnlyRepair.checks.cost).toBe(false);
    expect(errorOnlyRepair.passed).toBe(false);

    const sizeOnly = structuredClone(graph);
    sizeOnly.nodes.find((node) => node.id === "checkout")!.config.replicas = 2;
    const costOnlyRepair = run(sizeOnly, scenario);
    expect(costOnlyRepair.checks.cost).toBe(true);
    expect(costOnlyRepair.checks.errorRate).toBe(false);
    expect(costOnlyRepair.passed).toBe(false);

    const undersized = structuredClone(graph);
    undersized.nodes.find((node) => node.id === "checkout")!.config.errorRate = 0;
    undersized.nodes.find((node) => node.id === "checkout")!.config.replicas = 1;
    const latencyOnlyFailure = run(undersized, scenario);
    expect(latencyOnlyFailure.checks.latency).toBe(false);
    expect(latencyOnlyFailure.checks.cost).toBe(true);
    expect(latencyOnlyFailure.checks.errorRate).toBe(true);
    expect(latencyOnlyFailure.passed).toBe(false);

    const breakerOnly = structuredClone(graph);
    breakerOnly.nodes.splice(2, 0, createNode("circuitBreaker", "breaker", { x: 400, y: 180 }, {
      circuitBreakerThreshold: 0.1,
    }));
    breakerOnly.edges = [
      createEdge("client-lb", "client", "lb"),
      createEdge("lb-breaker", "lb", "breaker"),
      createEdge("breaker-checkout", "breaker", "checkout"),
      createEdge("checkout-orders", "checkout", "orders"),
    ];
    const masked = run(breakerOnly, scenario);
    expect(masked.passed).toBe(false);
    expect(masked.observation!.errorRate).toBeGreaterThan(0.005);

    const repaired = structuredClone(graph);
    repaired.nodes.find((node) => node.id === "checkout")!.config.errorRate = 0;
    repaired.nodes.find((node) => node.id === "checkout")!.config.replicas = 2;
    const engine = new DeterministicSimulationEngine(repaired, scenario);
    try {
      const first = execute(engine, scenario);
      expect(first.passed, JSON.stringify(first.observation)).toBe(true);
      expect(first.observation!.generatedRequests).toBe(4_000);
      expect(first.observation!.errorRate).toBe(0);
      expect(first.observation!.latencyP99Ms).toBeLessThanOrEqual(15);
      expect(first.observation!.peakCostPerHour).toBeLessThanOrEqual(1);
      engine.reset();
      const replay = execute(engine, scenario);
      expect(replay.observation).toEqual(first.observation);
      expect(replay.finalSnapshot.nodes).toEqual(first.finalSnapshot.nodes);
    } finally {
      engine.dispose();
    }
  });
});
