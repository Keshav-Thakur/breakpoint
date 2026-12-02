import { describe, expect, it, vi } from "vitest";
import type { GraphConfig, SimulationWorkerCommand, SimulationWorkerEvent } from "../../@types/simulation";
import {
  createDefaultScenario, createEdge, createNode,
  createRepairedUrlShortenerGraph, createUrlShortenerGraph,
} from "../../scenarios/lab-01-url-shortener";
import { runChaosSuite } from "./grader";
import { DeterministicSimulationEngine } from "./engine";
import { attachSimulationWorker } from "./engine.worker";

function direct(latencyMs = 49, costPerHour = 0): GraphConfig {
  return {
    version: 1, id: "direct", name: "Direct", description: "",
    nodes: [
      createNode("client", "client", { x: 0, y: 0 }),
      createNode("database", "db", { x: 1, y: 0 }, {
        latencyMs, poolSize: 1_000, costPerHour,
      }),
    ],
    edges: [createEdge("in", "client", "db")],
  };
}

describe("chaos grader", () => {
  it("returns isolated whole-window scorecards for broken and repaired graphs", () => {
    const graph = createRepairedUrlShortenerGraph();
    const before = structuredClone(graph);
    const fixed = runChaosSuite(graph);
    expect(graph).toEqual(before);
    expect(fixed.cases).toHaveLength(6);
    expect(fixed).toMatchObject({ passed: true, score: 100 });
    expect(fixed.cases.map(result => result.observation.generatedRequests)).toEqual([
      3_000, 25_500, 90_500, 3_000, 90_500, 25_500,
    ]);
    expect(fixed.cases.every(result => result.feedback.length > 0)).toBe(true);
    expect(fixed.cases[0].evaluatedChecks).toEqual(["latency", "errorRate"]);
    expect(fixed.cases[2].evaluatedChecks).toEqual(["latency", "errorRate", "topology"]);
    expect(fixed.cases[3].evaluatedChecks).toEqual(["latency", "errorRate", "cost"]);
    expect(fixed.cases[1]).toMatchObject({ durationMs: 60_000, targets: { maxP99LatencyMs: 120_000, maxErrorRate: 0.005 } });
    const broken = runChaosSuite(createUrlShortenerGraph());
    expect(broken.cases[0].passed).toBe(true);
    expect(broken.cases[2]).toMatchObject({ passed: false, checks: { topology: false } });
    expect(broken.cases[2].feedback.join(" ")).toMatch(/cache.*singleflight.*DB pool/i);
    expect(broken.passed).toBe(false);
    expect(broken.score).toBe(Math.round(broken.cases.filter(result => result.passed).length / 6 * 100));
    expect(broken.score).toBeLessThan(fixed.score);
  }, 20_000);

  it("uses an inclusive 50ms baseline p99 and zero-error target", () => {
    const atLimit = runChaosSuite(direct(48)).cases[0];
    expect(atLimit.observation.latencyP99Ms).toBe(50);
    expect(atLimit.observation.errorRate).toBe(0);
    expect(atLimit.passed).toBe(true);
    const overLimit = runChaosSuite(direct(49)).cases[0];
    expect(overLimit.observation.latencyP99Ms).toBe(51);
    expect(overLimit.checks.latency).toBe(false);
    const lossy = direct();
    lossy.nodes[1].config.errorRate = 0.001;
    const errors = runChaosSuite(lossy).cases[0];
    expect(errors.observation.errorRate).toBeGreaterThan(0);
    expect(errors.checks.errorRate).toBe(false);
  });

  it("projects average hourly cost to 730 hours and enforces a strict monthly ceiling", () => {
    const hourly = 1_200 / 730;
    const below = runChaosSuite(direct(1, hourly - 0.001)).cases[3];
    const atLimit = runChaosSuite(direct(1, hourly)).cases[3];
    const above = runChaosSuite(direct(1, hourly + 0.001)).cases[3];
    expect(below.passed).toBe(true);
    expect(atLimit).toMatchObject({ passed: false, checks: { cost: false } });
    expect(above).toMatchObject({ passed: false, checks: { cost: false } });
    const bursty = createRepairedUrlShortenerGraph();
    bursty.nodes.find(node => node.type === "database")!.config.costPerMillionRequests = 7;
    const average = runChaosSuite(bursty).cases[3];
    expect(average.observation.averageCostPerHour * 730).toBeLessThan(1_200);
    expect(average.observation.peakCostPerHour * 730).toBeGreaterThan(1_200);
    expect(average.passed).toBe(true);
    expect(average.feedback.join(" ")).toContain("/month (730 hours)");
  });

  it("allows up to 0.5% whole-window spike/cold errors, unlike the zero-error baseline", () => {
    for (const [errorRate, accepted] of [[0.0045, true], [0.0055, false]] as const) {
      const graph = direct(1);
      graph.nodes[1].config.errorRate = errorRate;
      const result = runChaosSuite(graph);
      expect(result.cases[0].checks.errorRate).toBe(false);
      for (const index of [1, 2]) {
        const testCase = result.cases[index];
        expect(testCase.checks.errorRate).toBe(accepted);
        expect(testCase.observation.errorRate <= 0.005).toBe(accepted);
      }
    }
  });

  it("grades exact error and latency boundaries independently in one suite run", () => {
    const drain = DeterministicSimulationEngine.prototype.drainEvents;
    const spy = vi.spyOn(DeterministicSimulationEngine.prototype, "drainEvents")
      .mockImplementation(function (this: DeterministicSimulationEngine) {
        const events = drain.call(this);
        for (const event of events) {
          if (event.type === "completed" && event.result.observation) {
            if (event.result.scenarioId === "url-shortener-baseline") {
              event.result.observation.errorRate = 0;
              event.result.observation.latencyP99Ms = 50.000001;
            } else if (event.result.scenarioId === "url-shortener-spike") {
              event.result.observation.errorRate = 0.005;
              event.result.observation.latencyP99Ms = 50;
            } else if (event.result.scenarioId === "url-shortener-cold-cache") {
              event.result.observation.errorRate = 0.005000001;
              event.result.observation.latencyP99Ms = 50;
            }
          }
        }
        return events;
      });
    try {
      const result = runChaosSuite(createRepairedUrlShortenerGraph());
      expect(result.cases[0].checks).toMatchObject({ errorRate: true, latency: false });
      expect(result.cases[1].checks).toMatchObject({ errorRate: true, latency: true });
      expect(result.cases[2].checks).toMatchObject({ errorRate: false, latency: true });
      expect(result.cases[3].passed).toBe(true);
    } finally { spy.mockRestore(); }
  }, 20_000);

  it("rejects invalid finite-memory settings instead of repairing or hiding invalid input", () => {
    for (const memory of [NaN, Infinity, 0, 1_048_577]) {
      const graph = createRepairedUrlShortenerGraph();
      graph.nodes.find(node => node.type === "cache")!.config.memoryMb = memory;
      expect(() => runChaosSuite(graph)).toThrow(/memoryMb/);
    }
    const dangling = direct();
    dangling.edges[0].target = "missing";
    expect(() => runChaosSuite(dangling)).toThrow(/Dangling/);
  });

  it("finds the cold-cache path by reachable topology, not a component ID", () => {
    const renamed = createRepairedUrlShortenerGraph();
    renamed.nodes.find(node => node.type === "cache")!.id = "redis-prod";
    renamed.edges.forEach(edge => {
      if (edge.source === "redirect-cache") edge.source = "redis-prod";
      if (edge.target === "redirect-cache") edge.target = "redis-prod";
    });
    const renamedCold = runChaosSuite(renamed).cases[2];
    expect(renamedCold.passed).toBe(true);
    expect(renamedCold.checks.topology).toBe(true);
    expect(renamedCold.observation.generatedRequests).toBe(90_500);

    const disconnected = createRepairedUrlShortenerGraph();
    disconnected.edges.find(edge => edge.source === "redirect-service")!.enabled = false;
    const disconnectedCold = runChaosSuite(disconnected).cases[2];
    expect(disconnectedCold).toMatchObject({ passed: false, checks: { topology: false } });
  }, 20_000);
});

describe("chaos suite worker bridge", () => {
  it("keeps live state, rejects concurrent playback, and reveals only completed suite results", () => {
    vi.useFakeTimers();
    const messages: SimulationWorkerEvent[] = [];
    const port = {
      onmessage: null as ((event: MessageEvent<SimulationWorkerCommand>) => void) | null,
      postMessage: (event: SimulationWorkerEvent) => messages.push(event), close: vi.fn(),
    };
    const cleanup = attachSimulationWorker(port);
    const send = (command: SimulationWorkerCommand) =>
      port.onmessage!({ data: command } as MessageEvent<SimulationWorkerCommand>);
    try {
      send({ type: "runSuite", requestId: "unconfigured", graph: createUrlShortenerGraph() });
      expect(messages.map(event => event.type)).toEqual(["ready", "ack", "suiteCompleted", "logs"]);
      send({ type: "configure", requestId: "configure", graph: createRepairedUrlShortenerGraph(), scenario: createDefaultScenario() });
      send({ type: "start", requestId: "start" });
      vi.advanceTimersByTime(200);
      send({ type: "runSuite", requestId: "busy", graph: createUrlShortenerGraph() });
      expect(messages.at(-1)).toMatchObject({ type: "error", requestId: "busy", code: "INVALID_STATE" });
      expect(vi.getTimerCount()).toBe(1);
      send({ type: "pause", requestId: "pause" });
      const before = messages.filter(event => event.type === "snapshot").at(-1);
      messages.length = 0;
      send({ type: "runSuite", requestId: "suite", graph: createRepairedUrlShortenerGraph() });
      expect(messages.map(event => event.type)).toEqual(["ack", "suiteCompleted", "logs"]);
      expect(messages[1]).toMatchObject({ type: "suiteCompleted", results: { passed: true, score: 100 } });
      expect(messages[1]).not.toHaveProperty("graph");
      send({ type: "snapshot", requestId: "after" });
      expect(messages.at(-1)).toEqual(before);
      expect(vi.getTimerCount()).toBe(0);
      const invalid = direct();
      invalid.nodes[0].config.memoryMb = Infinity;
      send({ type: "runSuite", requestId: "invalid", graph: invalid });
      expect(messages.at(-1)).toMatchObject({ type: "error", requestId: "invalid", code: "INVALID_CONFIG" });
      send({ type: "start", requestId: "resume" });
      vi.advanceTimersByTime(100);
      expect(messages.filter(event => event.type === "snapshot").at(-1)).toMatchObject({ snapshot: { tick: 3 } });
    } finally {
      cleanup();
      expect(vi.getTimerCount()).toBe(0);
      vi.useRealTimers();
    }
  });
});
