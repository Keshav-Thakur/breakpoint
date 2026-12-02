import { describe, expect, it, vi } from "vitest";
import type { ChaosInjection, GraphConfig, ScenarioResult, SimulationWorkerCommand, SimulationWorkerEvent, TestScenario } from "../../@types/simulation";
import {
  createColdCacheScenario, createDefaultScenario, createEdge, createIncidentScenario, createNode,
  createRepairedUrlShortenerGraph, createSpikeScenario, createUrlShortenerGraph,
} from "../../scenarios/lab-01-url-shortener";
import { DeterministicSimulationEngine, validateConfiguration } from "./engine";
import { attachSimulationWorker } from "./engine.worker";

function scenario(overrides: Partial<TestScenario> = {}): TestScenario {
  return { ...createDefaultScenario(), durationMs: 1_000, ...overrides };
}
const repaired = createRepairedUrlShortenerGraph;
function run(g: GraphConfig, s = scenario()) {
  const e = new DeterministicSimulationEngine(g, s);
  e.start();
  for (let t = 0; t < s.durationMs; t += s.tickMs) {
    const snapshot = e.step();
    expect(snapshot.generatedRequests).toBe(snapshot.completedRequests + snapshot.failedRequests + snapshot.inFlightRequests!);
  }
  return e;
}
function verdict(engine: DeterministicSimulationEngine): ScenarioResult {
  const event = engine.drainEvents().find(e => e.type === "completed");
  if (!event || event.type !== "completed") throw new Error("Missing completed verdict");
  return event.result;
}
function direct(nodes: GraphConfig["nodes"], edges: GraphConfig["edges"]): GraphConfig {
  return { version: 1, id: "test", name: "Test", description: "", nodes, edges };
}
function cacheGraph(memoryMb = 128, singleflight = true, hitRate = 1) {
  return direct([
    createNode("client", "client", { x: 0, y: 0 }),
    createNode("cache", "cache", { x: 1, y: 0 }, { memoryMb, singleflight, hitRate }),
    createNode("database", "db", { x: 2, y: 0 }),
  ], [createEdge("in", "client", "cache"), createEdge("miss", "cache", "db")]);
}

describe("deterministic simulation", () => {
  it("replays identical seeds, resets caches/counters, and detaches snapshots", () => {
    const a = run(repaired()), b = run(repaired());
    expect(a.snapshot()).toEqual(b.snapshot());
    const detached = a.snapshot();
    detached.nodes.client.utilization = 100;
    expect(a.snapshot().nodes.client.utilization).toBeLessThanOrEqual(1);
    const before = a.snapshot();
    a.reset(); a.start();
    for (let i = 0; i < 10; i++) a.step();
    expect({ ...a.snapshot(), runId: "" }).toEqual({ ...before, runId: "" });
  });

  it("passes the exact repaired defaults at baseline, 10x, 36x, and cold restart", () => {
    for (const s of [createDefaultScenario(), createSpikeScenario(), createIncidentScenario(), createColdCacheScenario()]) {
      const e = run(repaired(), s), result = verdict(e);
      expect(result.observation?.errorRate, s.id).toBeLessThanOrEqual(s.targets.maxErrorRate);
      expect(result.observation?.latencyP99Ms, s.id).toBeLessThanOrEqual(50);
      expect(result.observation?.averageCostPerHour, s.id).toBeLessThan(1_200);
      expect(result.passed, `${s.id}: ${JSON.stringify(result.observation)}`).toBe(true);
      if (s.id === "url-shortener-baseline") expect(e.snapshot().failedRequests).toBe(0);
    }
  });

  it("keeps the broken seed healthy at 50 but fails its 1800 RPS incident", () => {
    expect(verdict(run(createUrlShortenerGraph(), createDefaultScenario())).passed).toBe(true);
    const incident = verdict(run(createUrlShortenerGraph(), createIncidentScenario()));
    expect(incident.passed).toBe(false);
    expect(incident.observation!.latencyP99Ms).toBeGreaterThan(50);
    expect(incident.observation!.errorRate).toBeGreaterThan(0.005);
    expect(incident.finalSnapshot.nodes["redirect-service"].queueDepth).toBe(0);
  });

  it("does not multiply unbalanced API capacity just because replicas were edited", () => {
    const g = repaired();
    g.edges = g.edges.filter(e => e.source !== "client" && e.source !== "load-balancer");
    g.edges.push(createEdge("direct", "client", "redirect-service"));
    const s = scenario({
      durationMs: 5_000,
      load: { ...createDefaultScenario().load, requestsPerSecond: 1_800 },
      targets: { ...createDefaultScenario().targets, maxErrorRate: 0.005, minThroughputRps: 1_791 },
    });
    expect(verdict(run(g, s)).passed).toBe(false);
  });

  it("grades nonfinal transient errors over all 18000 requests, not a clean last tick", () => {
    const s = scenario({
      durationMs: 10_000,
      load: { ...createDefaultScenario().load, requestsPerSecond: 1_800 },
      failures: [{ id: "transient", nodeId: "load-balancer", mode: "offline", magnitude: 1, startAtMs: 1_000, durationMs: 1_000 }],
      targets: { ...createDefaultScenario().targets, maxErrorRate: 0.005, minThroughputRps: 1_791 },
    });
    const e = run(repaired(), s), result = verdict(e);
    expect(e.snapshot().errorRate).toBe(0);
    expect(result.observation!.generatedRequests).toBe(18_000);
    expect(result.observation!.failedRequests).toBe(1_800);
    expect(result.observation!.errorRate).toBe(0.1);
    expect(result.checks.errorRate).toBe(false);
    expect(result.checks.throughput).toBe(false);
    expect(result.passed).toBe(false);
  });

  it("enforces aggregate p99 even when aggregate p95 and the final tick pass", () => {
    const e = run(repaired(), scenario({
      durationMs: 10_000,
      failures: [{ id: "slow", nodeId: "client", mode: "latency", magnitude: 0.1, startAtMs: 1_000, durationMs: 200 }],
    }));
    const result = verdict(e);
    expect(e.snapshot().latencyP99Ms).toBeLessThan(50);
    expect(result.observation!.latencyP95Ms).toBeLessThanOrEqual(50);
    expect(result.observation!.latencyP99Ms).toBeGreaterThan(50);
    expect(result.checks.latency).toBe(false);
    expect(result.observation!.errorRate).toBe(0);
  });

  it("routes round robin with a persistent cursor, not weighted randomness", () => {
    const g = direct([
      createNode("client", "client", { x: 0, y: 0 }),
      createNode("loadBalancer", "lb", { x: 1, y: 0 }),
      ...["a", "b", "c"].map(id => createNode("database", id, { x: 2, y: 0 })),
    ], [createEdge("in", "client", "lb"),
      createEdge("a", "lb", "a", { weight: 1_000 }),
      createEdge("b", "lb", "b"), createEdge("c", "lb", "c")]);
    const e = new DeterministicSimulationEngine(g, scenario());
    const first = e.step(), second = e.step();
    expect(["a", "b", "c"].map(id => first.nodes[id].incomingRps)).toEqual([20, 20, 10]);
    expect(["a", "b", "c"].map(id => second.nodes[id].incomingRps)).toEqual([20, 10, 20]);
  });

  it("uses resident entries, configured cardinality, and finite LRU memory without a second hit coin", () => {
    const load = { ...createDefaultScenario().load, requestsPerSecond: 100, readRatio: 1, hotKeyRatio: 0, keyCardinality: 8, hotKeyCount: 1, cacheEntrySizeBytes: 16 * 1_048_576 };
    const small = run(cacheGraph(16), scenario({ load }));
    const large = run(cacheGraph(128), scenario({ load }));
    expect(small.snapshot().nodes.cache.memoryUsedMb).toBe(16);
    expect(small.snapshot().nodes.cache.cacheHitRate).toBeLessThan(0.5);
    expect(large.snapshot().nodes.cache.memoryUsedMb).toBe(128);
    expect(large.snapshot().nodes.cache.cacheHitRate).toBe(1);
    expect(large.snapshot().nodes.db.incomingRps).toBe(0);

    const uniform = run(cacheGraph(), scenario({ load: { ...load, keyCardinality: 100_000, cacheEntrySizeBytes: 65_536 } }));
    expect(uniform.snapshot().nodes.cache.cacheHitRate).toBeLessThan(0.1);
    expect(uniform.snapshot().nodes.cache.memoryUsedMb).toBeGreaterThan(5);
  });

  it("keeps a resident entry when hit eligibility misses and the backing database is unavailable", () => {
    const graph = cacheGraph(128, false, 0);
    const e = new DeterministicSimulationEngine(graph, scenario({
      durationMs: 500,
      load: { ...createDefaultScenario().load, requestsPerSecond: 10, readRatio: 1, hotKeyRatio: 1, hotKeyCount: 1 },
      failures: [{
        id: "database-down", nodeId: "db", mode: "offline", magnitude: 1, startAtMs: 100, durationMs: 100,
      }],
    }));

    expect(e.step().nodes.cache.memoryUsedMb).toBe(0.0625);
    const miss = e.step();
    expect(miss.nodes.db.incomingRps).toBe(10);
    expect(miss.errorRate).toBe(1);
    expect(miss.nodes.cache.memoryUsedMb).toBe(0.0625);
  });

  it("expires TTL entries and evicts them when available memory reaches zero", () => {
    const g = cacheGraph();
    g.nodes[1].config.ttlSeconds = 1;
    const e = new DeterministicSimulationEngine(g, scenario({
      durationMs: 2_000,
      load: { ...createDefaultScenario().load, requestsPerSecond: 100, readRatio: 1, hotKeyRatio: 1, hotKeyCount: 1 },
    }));
    expect(e.step().nodes.cache.cacheHitRate).toBe(0);
    expect(e.step().nodes.cache.cacheHitRate).toBe(1);
    for (let i = 2; i < 11; i++) e.step();
    expect(e.step().nodes.cache.cacheHitRate).toBe(0);
    e.inject({ id: "memory", nodeId: "cache", mode: "memoryPressure", magnitude: 1, startAtMs: 1_200, durationMs: 100 });
    const pressure = e.step();
    expect(pressure.nodes.cache.memoryUsedMb).toBe(0);
    expect(pressure.nodes.cache.cacheHitRate).toBe(0);
  });

  it("uses configured cache hit eligibility rather than treating every resident key as a hit", () => {
    const graph = cacheGraph();
    const baseLoad = { ...createDefaultScenario().load, requestsPerSecond: 100, readRatio: 1, hotKeyRatio: 1, hotKeyCount: 1 };
    const neverHit = run(graph, scenario({ load: baseLoad })).snapshot();
    graph.nodes[1].config.hitRate = 0;
    const disabled = run(graph, scenario({ load: baseLoad })).snapshot();
    expect(neverHit.nodes.cache.cacheHitRate).toBeGreaterThan(0.9);
    expect(disabled.nodes.cache.cacheHitRate).toBe(0);
    expect(disabled.nodes.db.incomingRps).toBeGreaterThan(0);
  });

  it("honors circuit-breaker thresholds and exponential retries", () => {
    const graph = direct([
      createNode("client", "client", { x: 0, y: 0 }),
      createNode("circuitBreaker", "breaker", { x: 1, y: 0 }, {
        errorRate: 1,
        circuitBreakerThreshold: 0.5,
        retryCount: 0,
      }),
      createNode("database", "db", { x: 2, y: 0 }),
    ], [createEdge("in", "client", "breaker"), createEdge("out", "breaker", "db")]);
    const circuit = new DeterministicSimulationEngine(graph, scenario({
      load: { ...createDefaultScenario().load, requestsPerSecond: 100 },
    }));
    expect(circuit.step().nodes.breaker.circuitState).toBe("open");

    graph.nodes[1].config.circuitBreakerThreshold = 0;
    const disabled = new DeterministicSimulationEngine(graph, scenario({
      load: { ...createDefaultScenario().load, requestsPerSecond: 100 },
    }));
    expect(disabled.step().nodes.breaker.circuitState).toBe("closed");

    const retryGraph = direct([
      createNode("client", "client", { x: 0, y: 0 }),
      createNode("database", "db", { x: 1, y: 0 }, { errorRate: 0.5, retryCount: 0 }),
    ], [createEdge("in", "client", "db")]);
    const retryScenario = scenario({
      durationMs: 10_000,
      load: { ...createDefaultScenario().load, requestsPerSecond: 100, readRatio: 0 },
    });
    const withoutRetries = verdict(run(retryGraph, retryScenario));
    retryGraph.nodes[1].config.retryCount = 2;
    const withRetries = verdict(run(retryGraph, retryScenario));
    expect(withRetries.observation!.errorRate).toBeLessThan(withoutRetries.observation!.errorRate);
  });

  it("degrades component latency as offered utilization approaches capacity", () => {
    const graph = direct([
      createNode("client", "client", { x: 0, y: 0 }),
      createNode("database", "db", { x: 1, y: 0 }, {
        capacityRps: 1_000,
        latencyMs: 40,
        poolSize: 1_000,
        timeoutMs: 2_000,
      }),
    ], [createEdge("in", "client", "db")]);
    const base = createDefaultScenario();
    const low = verdict(run(graph, scenario({
      durationMs: 10_000,
      load: { ...base.load, requestsPerSecond: 50, readRatio: 0 },
    })));
    const high = verdict(run(graph, scenario({
      durationMs: 10_000,
      load: { ...base.load, requestsPerSecond: 900, readRatio: 0 },
    })));
    expect(high.observation!.latencyP99Ms).toBeGreaterThan(low.observation!.latencyP99Ms);
  });

  it("reports stressed, overloaded, and offline node health states", () => {
    const graph = direct([
      createNode("client", "client", { x: 0, y: 0 }),
      createNode("database", "db", { x: 1, y: 0 }, {
        capacityRps: 100,
        latencyMs: 1,
        poolSize: 1_000,
      }),
    ], [createEdge("in", "client", "db")]);
    const base = createDefaultScenario();
    const make = (requestsPerSecond: number, failures: ChaosInjection[] = []) => new DeterministicSimulationEngine(graph, scenario({
      durationMs: 1_000,
      load: { ...base.load, requestsPerSecond, readRatio: 0 },
      failures,
    }));
    const stressed = make(80);
    for (let i = 0; i < 10; i++) stressed.step();
    expect(stressed.snapshot().nodes.db.health).toBe("degraded");

    const overloaded = make(100);
    for (let i = 0; i < 10; i++) overloaded.step();
    expect(overloaded.snapshot().nodes.db.health).toBe("overloaded");

    const offline = make(50, [{ id: "offline", nodeId: "db", mode: "offline", magnitude: 1, startAtMs: 0, durationMs: 1_000 }]);
    expect(offline.step().nodes.db.health).toBe("down");
  });

  it("holds singleflight across ticks until a real successful fetch completes", () => {
    const g = cacheGraph();
    Object.assign(g.nodes[2].config, { poolSize: 1, replicas: 1, latencyMs: 250 });
    const s = scenario({
      durationMs: 1_500,
      load: { ...createDefaultScenario().load, requestsPerSecond: 1_800, readRatio: 1, hotKeyRatio: 1, hotKeyCount: 1 },
      targets: { ...createDefaultScenario().targets, maxP99LatencyMs: 500, minThroughputRps: 1_800 },
    });
    const on = new DeterministicSimulationEngine(g, s);
    const offGraph = structuredClone(g);
    offGraph.nodes[1].config.singleflight = false;
    const off = new DeterministicSimulationEngine(offGraph, s);
    const first = on.step();
    expect(first.nodes.db.incomingRps).toBe(10);
    expect(first.nodes.db.activeConnections).toBe(1);
    expect(first.nodes.cache.memoryUsedMb).toBe(0);
    expect(first.inFlightRequests).toBe(180);
    const second = on.step();
    expect(second.nodes.db.incomingRps).toBe(0);
    expect(second.nodes.db.activeConnections).toBe(1);
    expect(second.nodes.cache.memoryUsedMb).toBe(0);
    expect(second.inFlightRequests).toBe(360);
    expect(on.step().nodes.cache.memoryUsedMb).toBe(0.0625);
    for (let i = 3; i < 15; i++) on.step();
    for (let i = 0; i < 15; i++) off.step();
    expect(on.snapshot().failedRequests).toBe(0);
    expect(off.snapshot().failedRequests).toBeGreaterThan(500);
    expect(verdict(on).passed).toBe(true);
    expect(verdict(off).passed).toBe(false);
  });

  it("compares the repaired cold-cache fixture with and without singleflight", () => {
    const s = createColdCacheScenario();
    const on = new DeterministicSimulationEngine(repaired(), s);
    const off = new DeterministicSimulationEngine(repaired({ singleflight: false }), s);
    for (let i = 0; i < 100; i++) { on.step(); off.step(); }
    const protectedRestart = on.step(), unprotectedRestart = off.step();
    expect(protectedRestart.nodes["url-database"].incomingRps).toBeLessThan(unprotectedRestart.nodes["url-database"].incomingRps);
    expect(protectedRestart.errorRate).toBe(0);
    expect(protectedRestart.latencyP99Ms).toBeLessThanOrEqual(50);
  });

  it("clears failed flights and never caches failed DB responses", () => {
    const g = cacheGraph();
    g.nodes[2].config.errorRate = 1;
    const e = new DeterministicSimulationEngine(g, scenario({
      load: { ...createDefaultScenario().load, requestsPerSecond: 100, readRatio: 1, hotKeyRatio: 1, hotKeyCount: 1 },
    }));
    for (let i = 0; i < 4; i++) {
      const snapshot = e.step();
      expect(snapshot.nodes.db.incomingRps).toBeGreaterThan(0);
      expect(snapshot.nodes.cache.memoryUsedMb).toBe(0);
      expect(snapshot.errorRate).toBe(1);
    }
  });

  it("persists FIFO DB queue deadlines and occupancy rather than inventing completions", () => {
    const g = direct([
      createNode("client", "client", { x: 0, y: 0 }),
      createNode("database", "db", { x: 1, y: 0 }, { poolSize: 1, latencyMs: 150, timeoutMs: 220 }),
    ], [createEdge("in", "client", "db")]);
    const e = new DeterministicSimulationEngine(g, scenario({
      load: { ...createDefaultScenario().load, requestsPerSecond: 30, readRatio: 0 },
    }));
    const first = e.step();
    expect(first.completedRequests).toBe(0);
    expect(first.failedRequests).toBe(0);
    expect(first.inFlightRequests).toBe(3);
    expect(first.nodes.db.activeConnections).toBe(1);
    expect(first.nodes.db.queueDepth).toBe(2);
    const second = e.step();
    expect(second.completedRequests).toBe(1);
    expect(second.failedRequests).toBe(0);
    expect(second.nodes.db.queueDepth).toBe(4);
    const third = e.step();
    expect(third.completedRequests).toBe(1);
    expect(third.failedRequests).toBe(2);
    expect(third.nodes.db.latencyP50Ms).toBe(220);
    expect(third.nodes.db.activeConnections).toBe(1);
    expect(third.generatedRequests).toBe(third.completedRequests + third.failedRequests + third.inFlightRequests!);
    expect(e.step().completedRequests).toBe(1);
  });

  it("bounds DB queue overflow, accounts for every request, and fails a tiny pool", () => {
    const g = direct([
      createNode("client", "client", { x: 0, y: 0 }),
      createNode("database", "db", { x: 1, y: 0 }, { poolSize: 1, latencyMs: 100, timeoutMs: 500, maxQueueDepth: 2 }),
    ], [createEdge("in", "client", "db")]);
    const s = scenario({ load: { ...createDefaultScenario().load, requestsPerSecond: 1_800, readRatio: 0 } });
    const e = new DeterministicSimulationEngine(g, s), first = e.step();
    expect(first.nodes.db.activeConnections).toBe(1);
    expect(first.nodes.db.queueDepth).toBe(2);
    expect(first.failedRequests).toBe(177);
    expect(first.completedRequests).toBe(0);
    expect(first.inFlightRequests).toBe(3);
    for (let i = 1; i < 10; i++) e.step();
    expect(e.snapshot().completedRequests + e.snapshot().failedRequests).toBe(1_800);
    expect(verdict(e).passed).toBe(false);
  });

  it("does not send upstream rejected or lost work to the DB", () => {
    const g = createUrlShortenerGraph();
    Object.assign(g.nodes[1].config, { capacityRps: 1, maxQueueDepth: 0 });
    const e = new DeterministicSimulationEngine(g, scenario({
      load: { ...createDefaultScenario().load, requestsPerSecond: 100 },
    }));
    const first = e.step();
    expect(first.nodes["redirect-service"].incomingRps).toBe(100);
    expect(first.nodes["url-database"].incomingRps).toBe(0);
    expect(first.failedRequests).toBe(9);
    const second = e.step();
    expect(second.nodes["url-database"].incomingRps).toBeGreaterThan(0);
    expect(second.completedRequests).toBe(1);
    const lossy = repaired();
    lossy.edges[0].packetLoss = 1;
    const failure = run(lossy).snapshot();
    expect(failure.errorRate).toBe(1);
    expect(failure.nodes["url-database"].incomingRps).toBe(0);
  });

  it("uses read replicas for reads, never to multiply primary write capacity", () => {
    const g = direct([
      createNode("client", "client", { x: 0, y: 0 }),
      createNode("database", "db", { x: 1, y: 0 }, { replicas: 2, poolSize: 1, latencyMs: 10, maxQueueDepth: 0 }),
    ], [createEdge("in", "client", "db")]);
    const load = { ...createDefaultScenario().load, requestsPerSecond: 20, readRatio: 1 };
    expect(run(g, scenario({ load })).snapshot().errorRate).toBe(0);
    expect(run(g, scenario({ load: { ...load, readRatio: 0 } })).snapshot().errorRate).toBe(0.5);
  });

  it("handles disconnected/zero-weight routes, cycles, invalid fields, and zero timeout atomically", () => {
    const disconnected = repaired();
    disconnected.edges.find(e => e.source === "redirect-cache")!.enabled = false;
    expect(run(disconnected).snapshot().errorRate).toBe(1);
    disconnected.edges = [createEdge("zero", "client", "url-database", { weight: 0 })];
    expect(run(disconnected).snapshot().throughputRps).toBe(0);
    const g = repaired();
    g.edges.push(createEdge("cycle", "url-database", "client", { enabled: false }));
    expect(() => validateConfiguration(g, scenario())).toThrow(/Cyclic/);
    g.edges.pop();
    g.edges[0].target = "missing";
    expect(() => validateConfiguration(g, scenario())).toThrow(/Dangling/);
    const engine = new DeterministicSimulationEngine(repaired(), scenario()), before = engine.snapshot();
    const bad = repaired();
    bad.nodes[0].config.capacityRps = NaN;
    expect(() => engine.configure(bad, scenario())).toThrow(/capacityRps/);
    expect(engine.snapshot()).toEqual(before);
    bad.nodes[0].config.capacityRps = 10_000;
    bad.nodes[0].config.timeoutMs = 0;
    expect(() => validateConfiguration(bad, scenario())).toThrow(/timeoutMs/);
    expect(() => validateConfiguration(repaired(), scenario({ tickMs: 0 }))).toThrow(/tickMs/);
    expect(() => validateConfiguration(repaired(), scenario({ load: { ...scenario().load, hotKeyCount: 100_001 } }))).toThrow(/hotKeyCount/);
    expect(() => validateConfiguration(repaired(), scenario({ failures: [{ id: "bad", nodeId: "client", mode: "loadSpike", magnitude: 2_000, startAtMs: 0, durationMs: 100 }] }))).toThrow(/Peak/);
  });

  it("accepts the repaired 60s incident but rejects peak-load and graph-complexity budgets", () => {
    expect(() => validateConfiguration(repaired(), createIncidentScenario())).not.toThrow();

    const burst = createUrlShortenerGraph();
    const burstScenario = createDefaultScenario();
    burstScenario.failures = [{
      id: "large-spike", nodeId: "client", mode: "loadSpike", magnitude: 500, startAtMs: 0, durationMs: 60_000,
    }];
    expect(() => validateConfiguration(burst, burstScenario)).toThrow(/peak 25,050 RPS.*Reduce peak traffic/);
    const dynamic = new DeterministicSimulationEngine(burst, createDefaultScenario());
    expect(() => dynamic.inject({
      id: "dynamic-spike", nodeId: "client", mode: "loadSpike", magnitude: 500, startAtMs: 0, durationMs: 60_000,
    })).toThrow(/local simulation work/);

    const complex = createUrlShortenerGraph();
    complex.nodes = [
      complex.nodes[0],
      ...Array.from({ length: 99 }, (_, index) =>
        createNode("service", `service-${index}`, { x: index, y: 0 })),
    ];
    complex.edges = [];
    for (let source = 0; source < complex.nodes.length && complex.edges.length < 500; source++) {
      for (let target = source + 1; target < complex.nodes.length && complex.edges.length < 500; target++) {
        complex.edges.push(createEdge(`edge-${complex.edges.length}`, complex.nodes[source].id, complex.nodes[target].id));
      }
    }
    const longRun = createDefaultScenario();
    expect(() => validateConfiguration(complex, longRun)).toThrow(/100 nodes, 500 edges.*Reduce peak traffic/);
  });

  it("does not skip sub-tick failures, clears offline cache, and observes cancellation", () => {
    const e = new DeterministicSimulationEngine(repaired(), scenario({
      failures: [{ id: "brief", nodeId: "redirect-cache", mode: "offline", magnitude: 1, startAtMs: 150, durationMs: 1 }],
    }));
    e.step();
    const failed = e.step();
    expect(failed.activeFailureIds).toEqual(["brief"]);
    expect(failed.nodes["redirect-cache"].memoryUsedMb).toBe(0);
    expect(failed.errorRate).toBe(1);
    expect(failed.nodes["url-database"].incomingRps).toBe(0);
    expect(e.step().activeFailureIds).toEqual([]);
    e.inject({ id: "down", nodeId: "load-balancer", mode: "offline", magnitude: 1, startAtMs: 300, durationMs: 500 });
    expect(e.step().errorRate).toBe(1);
    e.cancelFailure("down");
    expect(e.step().activeFailureIds).not.toContain("down");
  });

  it("charges USD hourly and per million actual incoming requests across the window", () => {
    const g = direct([
      createNode("client", "client", { x: 0, y: 0 }, { costPerHour: 2, costPerMillionRequests: 10 }),
      createNode("database", "db", { x: 1, y: 0 }, { costPerHour: 0 }),
    ], [createEdge("in", "client", "db")]);
    const e = run(g), result = verdict(e);
    expect(result.observation!.averageCostPerHour).toBeCloseTo(3.8);
    expect(e.snapshot().totalCost).toBeCloseTo(3.8 / 3_600);
  });
});

describe("worker protocol", () => {
  it("acks commands, clocks off-thread ticks, pauses, resets and disposes", () => {
    vi.useFakeTimers();
    try {
      const messages: SimulationWorkerEvent[] = [];
      const port = { onmessage: null as ((e: MessageEvent<SimulationWorkerCommand>) => void) | null, postMessage: (e: SimulationWorkerEvent) => messages.push(e), close: vi.fn() };
      attachSimulationWorker(port);
      const send = (command: SimulationWorkerCommand) => port.onmessage!({ data: command } as MessageEvent<SimulationWorkerCommand>);
      expect(messages[0]).toEqual({ type: "ready", protocolVersion: 1 });
      send({ type: "configure", requestId: "c", graph: repaired(), scenario: scenario() });
      send({ type: "start", requestId: "s" });
      vi.advanceTimersByTime(200);
      expect(messages.filter(e => e.type === "snapshot").at(-1)).toMatchObject({ snapshot: { tick: 2 } });
      send({ type: "pause", requestId: "p" });
      vi.advanceTimersByTime(500);
      expect(messages.filter(e => e.type === "snapshot").at(-1)).toMatchObject({ snapshot: { tick: 2, status: "paused" } });
      send({ type: "step", requestId: "step" });
      expect(messages.filter(e => e.type === "snapshot").at(-1)).toMatchObject({ snapshot: { tick: 3 } });
      send({ type: "setRate", rate: 2, requestId: "speed" });
      send({ type: "start", requestId: "s2" });
      vi.advanceTimersByTime(100);
      expect(messages.filter(e => e.type === "snapshot").at(-1)).toMatchObject({ snapshot: { tick: 5 } });
      send({ type: "setRate", rate: 0, requestId: "bad-speed" });
      expect(messages.at(-1)).toMatchObject({ type: "error", code: "INVALID_CONFIG", requestId: "bad-speed" });
      send({ type: "pause", requestId: "p2" });
      send({ type: "inject", requestId: "failure", failure: { id: "offline", nodeId: "redirect-cache", mode: "offline", magnitude: 1, startAtMs: 0, durationMs: 100 } });
      send({ type: "step", requestId: "activate-failure" });
      expect(messages.filter(e => e.type === "snapshot").at(-1)).toMatchObject({
        snapshot: { activeFailureIds: ["offline"] },
      });
      send({ type: "cancelFailure", requestId: "cancel", injectionId: "offline" });
      send({ type: "reset", requestId: "r" });
      expect(messages.filter(e => e.type === "snapshot").at(-1)).toMatchObject({ snapshot: { tick: 0 } });
      send({ type: "dispose", requestId: "d" });
      expect(messages.at(-1)).toEqual({ type: "ack", requestId: "d" });
      expect(port.close).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("emits the whole-window failure verdict through the worker and stops its clock", () => {
    vi.useFakeTimers();
    try {
      const messages: SimulationWorkerEvent[] = [];
      const port = { onmessage: null as ((e: MessageEvent<SimulationWorkerCommand>) => void) | null, postMessage: (e: SimulationWorkerEvent) => messages.push(e), close: vi.fn() };
      const cleanup = attachSimulationWorker(port);
      const send = (command: SimulationWorkerCommand) => port.onmessage!({ data: command } as MessageEvent<SimulationWorkerCommand>);
      send({ type: "configure", requestId: "c", graph: repaired(), scenario: scenario({
        failures: [{ id: "early", nodeId: "load-balancer", mode: "offline", magnitude: 1, startAtMs: 0, durationMs: 100 }],
      }) });
      send({ type: "start", requestId: "s" });
      vi.advanceTimersByTime(1_000);
      const completed = messages.find(e => e.type === "completed");
      expect(completed).toMatchObject({ result: { passed: false, checks: { errorRate: false }, observation: { generatedRequests: 50, failedRequests: 5, errorRate: 0.1 }, finalSnapshot: { errorRate: 0, status: "completed" } } });
      expect(vi.getTimerCount()).toBe(0);
      cleanup();
    } finally { vi.useRealTimers(); }
  });
});
