import { describe, expect, it } from "vitest";
import type { GraphConfig, TestScenario } from "../@types/simulation";
import { DeterministicSimulationEngine } from "../lib/simulation/engine";
import { createWorkspaceBackup, readWorkspaceBackup } from "../lib/workspace/backup";
import type { WorkspaceDocument } from "../lib/workspace/types";
import { cachingLabs } from "./caching-labs";

function run(graph: GraphConfig, scenario: TestScenario) {
  const engine = new DeterministicSimulationEngine(graph, scenario);
  try {
    engine.start();
    for (let t = 0; t < scenario.durationMs; t += scenario.tickMs) engine.step();
    const event = engine.drainEvents().find((item) => item.type === "completed");
    if (!event || event.type !== "completed") throw new Error("Missing simulation verdict");
    return event.result;
  } finally {
    engine.dispose();
  }
}

function workspace(id: string): WorkspaceDocument {
  const lab = cachingLabs.find((item) => item.id === id)!;
  return {
    schemaVersion: 1,
    revision: 0,
    graph: lab.createGraph(),
    scenario: lab.createScenario(),
    interview: {
      slug: "url-shortener", stage: 0, remainingSeconds: 2_700,
      requirements: "", notes: "", tradeoffs: "", twist: "", completed: false,
    },
  };
}

describe("standalone caching labs 13–14", () => {
  it("uses distinct IDs and returns independent graph and workload fixtures", () => {
    expect(cachingLabs.map((lab) => lab.id)).toEqual(["13", "14"]);
    for (const lab of cachingLabs) {
      const graph = lab.createGraph();
      const scenario = lab.createScenario();
      graph.nodes[0].label = "mutated";
      scenario.load.requestsPerSecond = 1;
      expect(lab.createGraph().nodes[0].label).not.toBe("mutated");
      expect(lab.createScenario().load.requestsPerSecond).not.toBe(1);
    }
  });

  it("shows that a longer TTL cannot repair dispatch write invalidation", () => {
    const lab = cachingLabs[0];
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    const starter = run(graph, scenario);
    expect(starter.passed).toBe(false);
    expect(starter.checks.throughput).toBe(false);
    expect(starter.observation!.generatedRequests).toBe(10_000);
    expect(starter.observation!.throughputRps).toBeLessThan(scenario.targets.minThroughputRps);
    expect(starter.checks.errorRate || starter.checks.latency).toBe(false);
    expect(starter.observation!.errorRate > 0.005 || starter.observation!.latencyP99Ms > 50).toBe(true);

    graph.nodes.find((node) => node.id === "cache")!.config.ttlSeconds = 3_600;
    const longerTtl = run(graph, scenario);
    expect(longerTtl.passed).toBe(false);
    expect(longerTtl.observation!.throughputRps).toBeLessThan(scenario.targets.minThroughputRps);

    graph.nodes.find((node) => node.id === "cache")!.config.ttlSeconds = 600;
    graph.nodes.find((node) => node.id === "db")!.config.poolSize = 8;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
    expect(repaired.observation!.generatedRequests).toBe(10_000);
    expect(repaired.observation!.throughputRps).toBeGreaterThanOrEqual(497.5);
    expect(repaired.observation!.latencyP99Ms).toBeLessThanOrEqual(50);
    expect(repaired.observation!.errorRate).toBeLessThanOrEqual(0.005);
    expect(repaired.observation!.peakCostPerHour).toBeLessThanOrEqual(1);
  });

  it("distinguishes hot-set memory from unavoidable archive-miss capacity", () => {
    const lab = cachingLabs[1];
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    const starter = run(graph, scenario);
    expect(starter.passed).toBe(false);
    expect(starter.observation!.generatedRequests).toBe(16_000);
    expect(starter.observation!.throughputRps).toBeLessThan(scenario.targets.minThroughputRps);
    expect(starter.finalSnapshot.nodes.cache.cacheHitRate).toBeLessThan(0.8);

    graph.nodes.find((node) => node.id === "cache")!.config.singleflight = true;
    const coalesced = run(graph, scenario);
    expect(coalesced.passed).toBe(false);
    expect(coalesced.observation!.throughputRps).toBeLessThan(scenario.targets.minThroughputRps);

    graph.nodes.find((node) => node.id === "cache")!.config.memoryMb = 64;
    const cacheSized = run(graph, scenario);
    expect(cacheSized.passed).toBe(false);
    expect(cacheSized.checks.latency).toBe(false);
    expect(cacheSized.observation!.latencyP99Ms).toBeGreaterThan(50);

    graph.nodes.find((node) => node.id === "db")!.config.poolSize = 4;
    graph.nodes.find((node) => node.id === "cache")!.config.singleflight = false;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
    expect(repaired.observation!.generatedRequests).toBe(16_000);
    expect(repaired.observation!.throughputRps).toBeGreaterThanOrEqual(796);
    expect(repaired.observation!.latencyP99Ms).toBeLessThanOrEqual(50);
    expect(repaired.observation!.errorRate).toBeLessThanOrEqual(0.005);
    expect(repaired.observation!.peakCostPerHour).toBeLessThanOrEqual(1);
    expect(repaired.finalSnapshot.nodes.cache.cacheHitRate).toBeGreaterThan(0.8);
  });

  it("replays deterministically after reset and round-trips each workspace backup", () => {
    for (const id of ["13", "14"]) {
      const document = workspace(id);
      if (id === "13") document.graph.nodes.find((node) => node.id === "db")!.config.poolSize = 8;
      else {
        document.graph.nodes.find((node) => node.id === "cache")!.config.memoryMb = 64;
        document.graph.nodes.find((node) => node.id === "cache")!.config.singleflight = true;
        document.graph.nodes.find((node) => node.id === "db")!.config.poolSize = 4;
      }
      const restored = readWorkspaceBackup(createWorkspaceBackup(id, document), id);
      expect(restored).toEqual(document);

      const engine = new DeterministicSimulationEngine(restored.graph, restored.scenario);
      try {
        const execute = () => {
          engine.start();
          for (let t = 0; t < restored.scenario.durationMs; t += restored.scenario.tickMs) engine.step();
          const event = engine.drainEvents().find((item) => item.type === "completed");
          if (!event || event.type !== "completed") throw new Error("Missing simulation verdict");
          return event.result;
        };
        const first = execute();
        expect(first.passed).toBe(true);
        engine.reset();
        const replay = execute();
        expect(replay.checks).toEqual(first.checks);
        expect(replay.observation).toEqual(first.observation);
        expect(replay.finalSnapshot.nodes).toEqual(first.finalSnapshot.nodes);
      } finally {
        engine.dispose();
      }
    }
  });
});
