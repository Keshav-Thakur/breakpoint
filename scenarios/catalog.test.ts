import { describe, expect, it } from "vitest";
import type { GraphConfig, TestScenario } from "../@types/simulation";
import { DeterministicSimulationEngine } from "../lib/simulation/engine";
import { createWorkspaceBackup, readWorkspaceBackup } from "../lib/workspace/backup";
import { createWorkspace, validateWorkspace } from "../lib/workspace/validation";
import { getLab, labs } from "./catalog";
import { createEdge, createNode } from "./lab-01-url-shortener";

function run(graph: GraphConfig, scenario: TestScenario) {
  const engine = new DeterministicSimulationEngine(graph, scenario);
  try {
    engine.start();
    for (let t = 0; t < scenario.durationMs; t += scenario.tickMs) engine.step();
    const result = engine.drainEvents().find((event) => event.type === "completed");
    if (!result || result.type !== "completed") throw new Error("Missing verdict");
    return result.result;
  } finally { engine.dispose(); }
}

describe("playable lab catalog", () => {
  it("uses unique IDs and fresh independent starter objects", () => {
    expect(new Set(labs.map((lab) => lab.id)).size).toBe(labs.length);
    for (const lab of labs) {
      const graph = lab.createGraph();
      graph.nodes[0].label = "Changed";
      expect(lab.createGraph().nodes[0].label).not.toBe("Changed");
    }
    expect(getLab("not-a-lab")).toBeUndefined();
  });

  it("fails the overloaded service starter and passes after balancing replicas", () => {
    const lab = getLab("02")!;
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    expect(run(graph, scenario).passed).toBe(false);
    graph.nodes.find((node) => node.id === "api")!.config.replicas = 4;
    graph.nodes.push(createNode("loadBalancer", "lb", { x: 150, y: 180 }));
    graph.edges = graph.edges.filter((edge) => edge.id !== "client-api");
    graph.edges.push(createEdge("client-lb", "client", "lb"), createEdge("lb-api", "lb", "api"));
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
  });

  it("fails the constrained database starter and passes with a sized pool", () => {
    const lab = getLab("03")!;
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    expect(run(graph, scenario).passed).toBe(false);
    graph.nodes.find((node) => node.id === "db")!.config.poolSize = 30;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
  });

  it("fails the saturated queue and passes after increasing its processing capacity", () => {
    const lab = getLab("04")!;
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    expect(run(graph, scenario).passed).toBe(false);
    graph.nodes.find((node) => node.id === "queue")!.config.maxQueueDepth = 1000;
    expect(run(graph, scenario).passed).toBe(false);
    graph.nodes.find((node) => node.id === "queue")!.config.capacityRps = 4000;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
  });

  it("fails with zero cache TTL and passes when repeated reads can be retained", () => {
    const lab = getLab("05")!;
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    expect(run(graph, scenario).passed).toBe(false);
    graph.nodes.find((node) => node.id === "cache")!.config.ttlSeconds = 300;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
  });

  it("fails the read-heavy database starter and passes with read replicas", () => {
    const lab = getLab("06")!;
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    expect(run(graph, scenario).passed).toBe(false);
    graph.nodes.find((node) => node.id === "db")!.config.replicas = 4;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
    scenario.load.readRatio = 0;
    expect(run(graph, scenario).passed).toBe(false);
  });

  it("exceeds the fleet budget until replicas are right-sized without sacrificing capacity", () => {
    const lab = getLab("07")!;
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    const starter = run(graph, scenario);
    expect(starter.passed).toBe(false);
    expect(starter.checks).toEqual({ latency: true, errorRate: true, throughput: true, cost: false });
    graph.nodes.find((node) => node.id === "api")!.config.replicas = 3;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
    graph.nodes.find((node) => node.id === "api")!.config.replicas = 1;
    expect(run(graph, scenario).passed).toBe(false);
  });

  it("limits the cold-cache hot-key stampede with singleflight", () => {
    const lab = getLab("08")!;
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    expect(run(graph, scenario).passed).toBe(false);
    graph.nodes.find((node) => node.id === "cache")!.config.singleflight = true;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
  });

  it("fails a deadline shorter than database processing, then succeeds with a viable timeout", () => {
    const lab = getLab("09")!;
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    expect(run(graph, scenario).passed).toBe(false);
    graph.nodes.find((node) => node.id === "db")!.config.timeoutMs = 100;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
  });

  it("fails the latency target for a slow link despite capacity and passes after shortening the path", () => {
    const lab = getLab("10")!;
    const graph = lab.createGraph();
    const scenario = lab.createScenario();
    expect(run(graph, scenario).checks.latency).toBe(false);
    graph.edges.find((edge) => edge.id === "api-db")!.latencyMs = 1;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
  });

  it("requires both resident working-set space and cold-fill capacity", () => {
    const lab = getLab("11")!;
    const graph = lab.createGraph(), scenario = lab.createScenario();
    const starter = run(graph, scenario);
    expect(starter.passed).toBe(false);
    expect(starter.checks.errorRate || starter.checks.latency).toBe(false);
    graph.nodes.find((node) => node.id === "db")!.config.poolSize = 4;
    expect(run(graph, scenario).passed).toBe(false);
    graph.nodes.find((node) => node.id === "db")!.config.poolSize = 1;
    graph.nodes.find((node) => node.id === "cache")!.config.ttlSeconds = 600;
    expect(run(graph, scenario).passed).toBe(false);
    graph.nodes.find((node) => node.id === "cache")!.config.memoryMb = 128;
    const memoryOnly = run(graph, scenario);
    expect(memoryOnly.passed, JSON.stringify(memoryOnly.observation)).toBe(false);
    graph.nodes.find((node) => node.id === "db")!.config.poolSize = 20;
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
    expect(repaired.observation!.generatedRequests).toBe(8000);
    expect(repaired.observation!.throughputRps).toBeGreaterThanOrEqual(398);
    expect(repaired.checks).toEqual({ latency: true, errorRate: true, throughput: true, cost: true });
  });

  it("trades burst-dependent edge cost for a cache rather than an overloaded origin", () => {
    const lab = getLab("12")!;
    const graph = lab.createGraph(), scenario = lab.createScenario();
    const starter = run(graph, scenario);
    expect(starter.checks).toEqual({ latency: true, errorRate: true, throughput: true, cost: false });
    expect(starter.observation!.peakCostPerHour).toBeGreaterThan(1);
    const steady = structuredClone(scenario);
    steady.failures = [];
    expect(run(graph, steady).checks.cost).toBe(true);
    graph.nodes = graph.nodes.filter((node) => node.id !== "edge");
    graph.edges = graph.edges.filter((edge) => edge.id !== "api-edge" && edge.id !== "edge-db");
    graph.edges.push(createEdge("api-db", "api", "db"));
    const bypass = run(graph, scenario);
    expect(bypass.checks.cost).toBe(true);
    expect(bypass.passed, JSON.stringify(bypass.observation)).toBe(false);
    expect(bypass.checks.errorRate || bypass.checks.latency).toBe(false);
    graph.nodes.push(createNode("cache", "cache", { x: 700, y: 180 }, { hitRate: 1, singleflight: true }));
    graph.edges = graph.edges.filter((edge) => edge.id !== "api-db");
    graph.edges.push(createEdge("api-cache", "api", "cache"), createEdge("cache-db", "cache", "db"));
    const repaired = run(graph, scenario);
    expect(repaired.passed, JSON.stringify(repaired.observation)).toBe(true);
    expect(repaired.checks).toEqual({ latency: true, errorRate: true, throughput: true, cost: true });
    expect(repaired.observation!.generatedRequests).toBe(12_000);
    expect(repaired.observation!.requiredThroughputRps).toBeCloseTo(597.5);
  });

  it("replays new labs deterministically after reset and workspace serialization", () => {
    for (const id of ["11", "12"]) {
      const workspace = createWorkspace(id);
      if (id === "11") {
        workspace.graph.nodes.find((node) => node.id === "cache")!.config.memoryMb = 128;
        workspace.graph.nodes.find((node) => node.id === "db")!.config.poolSize = 20;
      } else {
        workspace.graph.nodes = workspace.graph.nodes.filter((node) => node.id !== "edge");
        workspace.graph.edges = workspace.graph.edges.filter((edge) => edge.id !== "api-edge" && edge.id !== "edge-db");
        workspace.graph.nodes.push(createNode("cache", "cache", { x: 700, y: 180 }, { hitRate: 1, singleflight: true }));
        workspace.graph.edges.push(createEdge("api-cache", "api", "cache"), createEdge("cache-db", "cache", "db"));
      }
      const restored = readWorkspaceBackup(createWorkspaceBackup(id, workspace), id);
      expect(() => validateWorkspace(restored)).not.toThrow();
      expect(restored).toEqual(workspace);
      const engine = new DeterministicSimulationEngine(restored.graph, restored.scenario);
      try {
        const execute = () => {
          engine.start();
          for (let t = 0; t < restored.scenario.durationMs; t += restored.scenario.tickMs) engine.step();
          const event = engine.drainEvents().find((item) => item.type === "completed");
          if (!event || event.type !== "completed") throw new Error("Missing verdict");
          return event.result;
        };
        const first = execute();
        expect(first.passed).toBe(true);
        engine.reset();
        const second = execute();
        expect(second.checks).toEqual(first.checks);
        expect(second.observation).toEqual(first.observation);
        expect(second.finalSnapshot.nodes).toEqual(first.finalSnapshot.nodes);
        expect(run(workspace.graph, workspace.scenario).observation).toEqual(first.observation);
      } finally { engine.dispose(); }
    }
  });

  it("creates valid independent workspaces for the new labs", () => {
    for (const id of ["04", "05", "06", "07", "08", "09", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20"]) {
      const workspace = createWorkspace(id);
      expect(() => validateWorkspace(workspace)).not.toThrow();
      workspace.scenario.load.requestsPerSecond = 1;
      expect(createWorkspace(id).scenario.load.requestsPerSecond).not.toBe(1);
    }
  });
});
