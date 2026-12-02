import { describe, expect, it } from "vitest";
import {
  createDefaultScenario,
  createColdCacheScenario,
  createEdge,
  createNode,
  createNodeSettings,
  createRepairedUrlShortenerGraph,
  createSpikeScenario,
  createUrlShortenerGraph,
} from "./lab-01-url-shortener";

describe("editor config factories", () => {
  it("bounds and rounds numeric edits while rejecting non-finite input", () => {
    const defaults = createNodeSettings("service");
    const settings = createNodeSettings("service", {
      replicas: 2.7,
      poolSize: -5,
      timeoutMs: Infinity,
      memoryMb: NaN,
      hitRate: 4,
      costPerHour: -1,
      singleflight: true,
    });
    expect(settings).toMatchObject({
      replicas: 3,
      poolSize: 1,
      timeoutMs: defaults.timeoutMs,
      memoryMb: defaults.memoryMb,
      hitRate: 1,
      costPerHour: 0,
      singleflight: true,
    });
    expect(createEdge("a-b", "a", "b", {
      weight: -10,
      packetLoss: 3,
      latencyMs: NaN,
    })).toMatchObject({ weight: 0, packetLoss: 1, latencyMs: 1 });
  });

  it("does not share editable positions, configs, or scenario state", () => {
    const position = { x: 0, y: 0 };
    const node = createNode("service", "api", position);
    node.position.x = 9;
    node.config.replicas = 5;
    expect(position.x).toBe(0);
    expect(createNodeSettings("service").replicas).toBe(1);

    const first = createUrlShortenerGraph();
    first.nodes[0].config.replicas = 99;
    expect(createUrlShortenerGraph().nodes[0].config.replicas).toBe(1);
    const scenario = createDefaultScenario();
    scenario.load.requestsPerSecond = 0;
    expect(createDefaultScenario().load.requestsPerSecond).toBe(50);
  });

  it("isolates repair toggles and cold-cache workload edits between fixtures", () => {
    const disabled = createRepairedUrlShortenerGraph({ singleflight: false });
    const enabled = createRepairedUrlShortenerGraph();
    expect(disabled.nodes.find(n => n.type === "cache")!.config.singleflight).toBe(false);
    expect(enabled.nodes.find(n => n.type === "cache")!.config.singleflight).toBe(true);
    disabled.nodes.find(n => n.type === "database")!.config.poolSize = 1;
    expect(enabled.nodes.find(n => n.type === "database")!.config.poolSize).toBe(50);
    const cold = createColdCacheScenario();
    cold.failures[0].magnitude = 0;
    cold.load.keyCardinality = 1;
    expect(createColdCacheScenario().failures[0].magnitude).toBe(35);
    expect(createColdCacheScenario().load.keyCardinality).toBeGreaterThan(2_048);
  });

  it("bounds baseline-relative spike traffic without clamping away overload", () => {
    for (const invalid of [NaN, Infinity, 0, -1, 2_001]) {
      expect(() => createSpikeScenario(invalid)).toThrow(RangeError);
    }
    for (const [multiplier, peak] of [[10, 500], [36, 1_800], [2_000, 100_000]]) {
      const scenario = createSpikeScenario(multiplier);
      expect(scenario.load.requestsPerSecond * (1 + scenario.failures[0].magnitude)).toBe(peak);
      expect(scenario.failures[0].startAtMs + scenario.failures[0].durationMs).toBe(scenario.durationMs);
    }
  });
});
