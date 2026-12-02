import type {
  ChaosCaseResult, ChaosSuiteResult, GraphConfig, ScenarioResult, TestScenario,
} from "../../@types/simulation";
import {
  createColdCacheScenario, createDefaultScenario, createSpikeScenario,
} from "../../scenarios/lab-01-url-shortener";
import { DeterministicSimulationEngine, SimulationError, validateConfiguration } from "./engine";

const MONTHLY_BUDGET = 1_200;
const HOURS_PER_MONTH = 730;

function findColdCacheTarget(graph: GraphConfig): string | undefined {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const outgoing = new Map(graph.nodes.map(node => [
    node.id,
    graph.edges.filter(edge => edge.source === node.id && edge.enabled && edge.weight > 0),
  ]));
  const pending = graph.nodes
    .filter(node => node.type === "client")
    .map(node => ({ nodeId: node.id, serviceSeen: false, cacheId: undefined as string | undefined }));
  const visited = new Set<string>();

  while (pending.length) {
    const state = pending.pop()!;
    const node = nodes.get(state.nodeId)!;
    const serviceSeen = state.serviceSeen || node.type === "service";
    const cacheId = state.cacheId ?? (serviceSeen && node.type === "cache" ? node.id : undefined);
    if (node.type === "database" && serviceSeen && cacheId) return cacheId;

    const key = `${node.id}:${serviceSeen}:${cacheId ?? ""}`;
    if (visited.has(key)) continue;
    visited.add(key);
    for (const edge of outgoing.get(node.id) ?? []) {
      pending.push({ nodeId: edge.target, serviceSeen, cacheId });
    }
  }
  return undefined;
}

function observe(graph: GraphConfig, scenario: TestScenario): ScenarioResult {
  const engine = new DeterministicSimulationEngine();
  try {
    engine.configure(graph, scenario);
    engine.start();
    for (let elapsed = 0; elapsed < scenario.durationMs; elapsed += scenario.tickMs) {
      engine.step();
      const completed = engine.drainEvents().find(event => event.type === "completed");
      if (completed?.type === "completed") return completed.result;
    }
    throw new SimulationError("INVALID_STATE", "Suite fixture did not complete");
  } finally {
    engine.dispose();
  }
}

/** Synchronous worker-only grading; fixtures never mutate the graph or live engine. */
export function runChaosSuite(graph: GraphConfig): ChaosSuiteResult {
  validateConfiguration(graph, createDefaultScenario());
  const baseline = createDefaultScenario();
  const spike = createSpikeScenario(10);
  const cold = createColdCacheScenario();
  const budget = createDefaultScenario();
  budget.id = "url-shortener-budget";
  budget.name = "Monthly infrastructure budget";
  const hot = createSpikeScenario(36);
  hot.id = "url-shortener-hot-key";
  hot.name = "Hot-key concentration";
  hot.load.hotKeyRatio = 0.999;
  hot.load.hotKeyCount = 1;
  const partition = createSpikeScenario(10);
  partition.id = "url-shortener-network-partition";
  partition.name = "Brief network partition";
  const target = graph.nodes.find(node => node.type === "service")
    ?? graph.nodes.find(node => node.type !== "client")
    ?? graph.nodes[0];
  partition.failures.push({
    id: "network-partition", nodeId: target.id, mode: "packetLoss",
    magnitude: 1, startAtMs: 20_000, durationMs: 100,
  });

  const coldCacheTarget = findColdCacheTarget(graph);
  const hasColdTarget = coldCacheTarget !== undefined;
  if (coldCacheTarget) cold.failures.find(failure => failure.mode === "cacheFlush")!.nodeId = coldCacheTarget;
  // Missing infrastructure is a failed case, not an invalid chaos injection.
  if (!hasColdTarget) cold.failures = cold.failures.filter(failure => failure.mode !== "cacheFlush");
  const client = graph.nodes.find(node => node.type === "client")!;
  const cases = [baseline, spike, cold, budget, hot, partition].map(scenario => {
    scenario.durationMs = 60_000;
    scenario.failures.forEach(failure => {
      if (failure.mode === "loadSpike") failure.nodeId = client.id;
    });
    scenario.targets = {
      maxP95LatencyMs: 50,
      maxP99LatencyMs: scenario === spike || scenario === budget ? 120_000 : 50,
      maxErrorRate: scenario === baseline ? 0 : scenario === budget ? 1 : 0.005,
      minThroughputRps: 0,
      maxCostPerHour: scenario === budget ? MONTHLY_BUDGET / HOURS_PER_MONTH : 1_000_000,
    };
    const result = observe(graph, scenario);
    if (!result.observation) throw new SimulationError("INVALID_STATE", "Suite requires whole-window observations");
    const observation = result.observation;
    // Grader phases have separate criteria; engine peak-cost/throughput policy
    // must not silently add an unrelated constraint to an SLO-only case.
    const checks: ChaosCaseResult["checks"] = {
      latency: observation.latencyP99Ms <= scenario.targets.maxP99LatencyMs!,
      errorRate: observation.errorRate <= scenario.targets.maxErrorRate,
      throughput: true,
      cost: true,
    };
    const feedback: string[] = [];
    if (scenario === budget) {
      const monthlyCost = observation.averageCostPerHour * HOURS_PER_MONTH;
      // Tick-by-tick cost integration can round an exact $1,200 slightly down.
      checks.cost = MONTHLY_BUDGET - monthlyCost > 1e-9;
      feedback.push(`Average infrastructure cost projects to $${monthlyCost.toFixed(2)}/month (730 hours); must be below $1,200. Resize replicas or reduce per-request charges if over budget.`);
    }
    if (!checks.latency) feedback.push(`Reduce downstream latency and queueing; add balanced API capacity and cache frequent reads to meet p99 <= ${scenario.targets.maxP99LatencyMs}ms.`);
    if (!checks.errorRate) feedback.push(`Whole-window errors exceed ${scenario.targets.maxErrorRate * 100}%. Check timeouts, downstream capacity, and database connection pools.`);
    if (scenario === cold) {
      checks.topology = hasColdTarget;
      if (!hasColdTarget) feedback.push("Connect a cache on a path from the service to the database before running the cold-cache restart test.");
      feedback.push("Cold-cache misses can create a database pool thundering herd: enable singleflight, warm hot keys, and size the DB pool for cache misses without exceeding database capacity.");
    }
    if (scenario === hot) feedback.push("Coalesce concurrent hot-key misses with singleflight and keep hot entries resident with adequate cache memory and TTL.");
    if (scenario === partition && !Object.values(checks).every(Boolean)) feedback.push("Bound retries and timeouts; use a circuit breaker or redundant path to contain a network partition.");
    const passed = Object.values(checks).every(Boolean);
    if (passed && scenario !== budget) feedback.unshift("Passed all whole-window targets.");
    const evaluatedChecks: ChaosCaseResult["evaluatedChecks"] = ["latency", "errorRate"];
    if (scenario === budget) evaluatedChecks.push("cost");
    if (scenario === cold) evaluatedChecks.push("topology");
    return { scenarioId: scenario.id, name: scenario.name, passed, checks, evaluatedChecks, durationMs: scenario.durationMs, targets: scenario.targets, observation, feedback };
  });
  const passedCount = cases.filter(result => result.passed).length;
  return { cases, passed: passedCount === cases.length, score: Math.round(passedCount / cases.length * 100) };
}
