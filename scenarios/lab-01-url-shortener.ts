import type {
  EdgeConfig,
  GraphConfig,
  NodeConfig,
  NodeSettings,
  NodeType,
  Position,
  TestScenario,
} from "../@types/simulation";

export type { NodeType } from "../@types/simulation";

type NumericSetting = {
  [K in keyof NodeSettings]-?: NodeSettings[K] extends number ? K : never;
}[keyof NodeSettings];

export const NODE_SETTING_LIMITS = {
  replicas: { min: 1, max: 100, integer: true },
  capacityRps: { min: 1, max: 1_000_000, integer: true },
  latencyMs: { min: 0, max: 60_000, integer: false },
  timeoutMs: { min: 1, max: 120_000, integer: true },
  errorRate: { min: 0, max: 1, integer: false },
  poolSize: { min: 1, max: 10_000, integer: true },
  memoryMb: { min: 16, max: 1_048_576, integer: true },
  ttlSeconds: { min: 0, max: 604_800, integer: true },
  hitRate: { min: 0, max: 1, integer: false },
  maxQueueDepth: { min: 0, max: 1_000_000, integer: true },
  retryCount: { min: 0, max: 10, integer: true },
  circuitBreakerThreshold: { min: 0, max: 1, integer: false },
  circuitBreakerResetMs: { min: 100, max: 120_000, integer: true },
  costPerHour: { min: 0, max: 10_000, integer: false },
  costPerMillionRequests: { min: 0, max: 1_000, integer: false },
} as const satisfies Record<
  NumericSetting,
  { min: number; max: number; integer: boolean }
>;

const COMMON_DEFAULTS: Readonly<NodeSettings> = {
  replicas: 1,
  capacityRps: 1_000,
  latencyMs: 5,
  timeoutMs: 1_000,
  errorRate: 0,
  poolSize: 100,
  memoryMb: 512,
  ttlSeconds: 300,
  hitRate: 0,
  singleflight: false,
  maxQueueDepth: 1_000,
  retryCount: 0,
  circuitBreakerThreshold: 0.5,
  circuitBreakerResetMs: 5_000,
  costPerHour: 0,
  costPerMillionRequests: 0,
};

/** Illustrative sandbox prices, not quotes for a cloud provider. */
export const NODE_DEFAULTS: Readonly<Record<NodeType, Readonly<NodeSettings>>> = {
  client: { ...COMMON_DEFAULTS, capacityRps: 10_000, latencyMs: 0 },
  loadBalancer: {
    ...COMMON_DEFAULTS,
    capacityRps: 20_000,
    latencyMs: 2,
    costPerHour: 0.025,
    costPerMillionRequests: 0.008,
  },
  service: {
    ...COMMON_DEFAULTS,
    // Lightweight redirect handler, excluding downstream I/O.
    capacityRps: 1_500,
    latencyMs: 2,
    costPerHour: 0.085,
  },
  cache: {
    ...COMMON_DEFAULTS,
    capacityRps: 10_000,
    latencyMs: 1,
    hitRate: 0.9,
    memoryMb: 1_024,
    costPerHour: 0.045,
  },
  database: {
    ...COMMON_DEFAULTS,
    // Effective throughput is min(capacityRps, poolSize * 1000 / latencyMs).
    capacityRps: 10_000,
    latencyMs: 8,
    poolSize: 20,
    memoryMb: 4_096,
    costPerHour: 0.18,
  },
  queue: {
    ...COMMON_DEFAULTS,
    capacityRps: 2_000,
    latencyMs: 3,
    maxQueueDepth: 10_000,
    costPerHour: 0.02,
    costPerMillionRequests: 0.4,
  },
  cdn: {
    ...COMMON_DEFAULTS,
    capacityRps: 50_000,
    latencyMs: 5,
    hitRate: 0.95,
    ttlSeconds: 3_600,
    costPerMillionRequests: 0.75,
  },
  circuitBreaker: {
    ...COMMON_DEFAULTS,
    capacityRps: 20_000,
    latencyMs: 0,
  },
};

export const NODE_LABELS: Readonly<Record<NodeType, string>> = {
  client: "Client",
  loadBalancer: "Load Balancer",
  service: "Service",
  cache: "Cache",
  database: "Database",
  queue: "Queue",
  cdn: "CDN",
  circuitBreaker: "Circuit Breaker",
};

/** Clamp editor input; non-finite numeric values fall back to type defaults. */
export function createNodeSettings(
  type: NodeType,
  overrides: Partial<NodeSettings> = {},
): NodeSettings {
  const settings = { ...NODE_DEFAULTS[type] };
  for (const key of Object.keys(NODE_SETTING_LIMITS) as NumericSetting[]) {
    const limit = NODE_SETTING_LIMITS[key];
    const input = overrides[key];
    if (typeof input !== "number" || !Number.isFinite(input)) continue;
    const bounded = Math.min(limit.max, Math.max(limit.min, input));
    settings[key] = limit.integer ? Math.round(bounded) : bounded;
  }
  if (typeof overrides.singleflight === "boolean") {
    settings.singleflight = overrides.singleflight;
  }
  if (type === "loadBalancer") {
    settings.loadBalancingStrategy = "roundRobin";
  }
  return settings;
}

export function createNode(
  type: NodeType,
  id: string,
  position: Position,
  config: Partial<NodeSettings> = {},
  label: string = NODE_LABELS[type],
): NodeConfig {
  return { id, type, label, position: { ...position }, config: createNodeSettings(type, config) };
}

/** Weight zero disables traffic allocation without deleting an edge. */
export function createEdge(
  id: string,
  source: string,
  target: string,
  overrides: Partial<Omit<EdgeConfig, "id" | "source" | "target">> = {},
): EdgeConfig {
  const finite = (value: number | undefined, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return {
    id,
    source,
    target,
    ...(overrides.label === undefined ? {} : { label: overrides.label }),
    enabled: overrides.enabled ?? true,
    weight: Math.min(1_000, Math.max(0, finite(overrides.weight, 1))),
    latencyMs: Math.min(60_000, Math.max(0, finite(overrides.latencyMs, 1))),
    packetLoss: Math.min(1, Math.max(0, finite(overrides.packetLoss, 0))),
  };
}

/** Deliberately broken seed: one client -> one API -> small Postgres, pool 20. */
export function createUrlShortenerGraph(): GraphConfig {
  return {
    version: 1,
    id: "lab-01-url-shortener",
    name: "URL Shortener",
    description: "One unbalanced API and a small Postgres pool: healthy at 50 RPS, overloaded at 1800.",
    nodes: [
      createNode("client", "client", { x: 40, y: 180 }, {}, "Web Clients"),
      createNode("service", "redirect-service", { x: 320, y: 180 }, {}, "Redirect API"),
      createNode("database", "url-database", { x: 600, y: 180 }, {}, "Small Postgres"),
    ],
    edges: [
      createEdge("client-to-service", "client", "redirect-service"),
      createEdge("service-to-db", "redirect-service", "url-database"),
    ],
  };
}

/**
 * Same physical defaults as the editor, not test-only capacity boosts.
 * Database replicas=2 means one primary plus one read replica; writes use primary.
 * Cache-aside hits terminate at Redis; misses/writes continue to Postgres.
 */
export function createRepairedUrlShortenerGraph(
  options: { singleflight?: boolean } = {},
): GraphConfig {
  return {
    version: 1,
    id: "lab-01-url-shortener-repaired",
    name: "URL Shortener — repaired",
    description: "Round-robin LB -> four API replicas -> Redis cache-aside -> Postgres with a read replica.",
    nodes: [
      createNode("client", "client", { x: 40, y: 180 }, {}, "Web Clients"),
      createNode("loadBalancer", "load-balancer", { x: 280, y: 180 }),
      createNode("service", "redirect-service", { x: 520, y: 180 }, { replicas: 4 }, "Redirect API"),
      createNode("cache", "redirect-cache", { x: 760, y: 180 }, {
        memoryMb: 128,
        hitRate: 1,
        singleflight: options.singleflight ?? true,
      }, "Redis (cache-aside)"),
      createNode("database", "url-database", { x: 1_000, y: 180 }, {
        poolSize: 50,
        replicas: 2,
      }, "Postgres + read replica"),
    ],
    edges: [
      createEdge("client-to-lb", "client", "load-balancer"),
      createEdge("lb-to-service", "load-balancer", "redirect-service"),
      createEdge("service-to-cache", "redirect-service", "redirect-cache"),
      createEdge("cache-to-db", "redirect-cache", "url-database", { label: "Cache miss / write" }),
    ],
  };
}

export const NORMAL_RPS = 50;
export const INCIDENT_RPS = 1_800;

export function createDefaultScenario(): TestScenario {
  return {
    id: "url-shortener-baseline",
    name: "Steady redirect traffic",
    description: "50 RPS normal traffic; p99 <= 50ms, zero errors.",
    durationMs: 60_000,
    tickMs: 100,
    seed: 42,
    load: {
      requestsPerSecond: NORMAL_RPS,
      readRatio: 0.95,
      rampUpMs: 0,
      hotKeyRatio: 0.9,
      // ~6.1 GiB full working set versus 128 MiB Redis: memory must matter.
      keyCardinality: 100_000,
      hotKeyCount: 8,
      cacheEntrySizeBytes: 65_536,
    },
    failures: [],
    targets: {
      maxP95LatencyMs: 50,
      maxP99LatencyMs: 50,
      maxErrorRate: 0,
      minThroughputRps: NORMAL_RPS,
      maxCostPerHour: 1_199,
    },
  };
}

/** Normal for 10s, then 1800 RPS for 50s. */
export function createIncidentScenario(): TestScenario {
  const scenario = createSpikeScenario(INCIDENT_RPS / NORMAL_RPS);
  scenario.id = "url-shortener-incident";
  scenario.name = "Viral redirect incident";
  scenario.description = "50 RPS normal, then 1800 RPS viral traffic; p99 <= 50ms, errors <= 0.5%.";
  return scenario;
}

/** Reusable baseline-relative spike, including the required 10x (500 RPS) case. */
export function createSpikeScenario(multiplier = 10): TestScenario {
  if (!Number.isFinite(multiplier) || multiplier < 1 || NORMAL_RPS * multiplier > 100_000) {
    throw new RangeError("Spike multiplier must be finite, >= 1, and peak <= 100000 RPS");
  }
  const scenario = createDefaultScenario();
  scenario.id = "url-shortener-spike";
  scenario.name = `${multiplier}x baseline spike`;
  scenario.description = `${NORMAL_RPS} RPS for 10s, then ${NORMAL_RPS * multiplier} RPS.`;
  scenario.failures = [{
    id: "traffic-spike",
    nodeId: "client",
    mode: "loadSpike",
    magnitude: multiplier - 1,
    startAtMs: 10_000,
    durationMs: 50_000,
  }];
  scenario.targets.maxErrorRate = 0.005;
  scenario.targets.minThroughputRps = NORMAL_RPS * multiplier * 0.995;
  return scenario;
}

/** Flush at the incident boundary to compare repaired singleflight on versus off. */
export function createColdCacheScenario(): TestScenario {
  const scenario = createIncidentScenario();
  scenario.id = "url-shortener-cold-cache";
  scenario.name = "Cold cache viral incident";
  scenario.failures.push({
    id: "cold-cache",
    nodeId: "redirect-cache",
    mode: "cacheFlush",
    magnitude: 1,
    startAtMs: 10_000,
    durationMs: 100,
  });
  return scenario;
}

/** Treat these as templates; use factories for mutable store state. */
export const URL_SHORTENER_GRAPH: GraphConfig = createUrlShortenerGraph();
export const URL_SHORTENER_SCENARIO: TestScenario = createDefaultScenario();
export const URL_SHORTENER_REPAIRED_GRAPH: GraphConfig = createRepairedUrlShortenerGraph();
export const URL_SHORTENER_INCIDENT_SCENARIO: TestScenario = createIncidentScenario();
export const URL_SHORTENER_SPIKE_SCENARIO: TestScenario = createSpikeScenario();
export const URL_SHORTENER_COLD_CACHE_SCENARIO: TestScenario = createColdCacheScenario();
