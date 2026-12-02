import type { GraphConfig, TestScenario } from "../@types/simulation";
import { createDefaultScenario, createEdge, createNode, createUrlShortenerGraph } from "./lab-01-url-shortener";
import { cachingLabs } from "./caching-labs";
import { reliabilityLabs } from "./reliability-labs";
import { databaseLabs } from "./database-labs";
import { balancingLabs } from "./balancing-labs";

export interface LabDefinition {
  id: string;
  title: string;
  description: string;
  topics: string[];
  goal: string;
  hints: string[];
  lesson: string;
  createGraph(): GraphConfig;
  createScenario(): TestScenario;
}

function scenario(id: string, name: string, rps: number): TestScenario {
  const result = createDefaultScenario();
  result.id = id;
  result.name = name;
  result.description = `${rps} requests/s throughout the exercise. Meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ ${rps * 0.995} requests/s, and cost ≤ $1/hour.`;
  result.durationMs = 20_000;
  result.load.requestsPerSecond = rps;
  result.targets.maxErrorRate = 0.005;
  result.targets.minThroughputRps = rps * 0.995;
  result.targets.maxCostPerHour = 1;
  return result;
}

export const labs: LabDefinition[] = [
  {
    id: "01", title: "URL shortener redirect outage",
    description: "Investigate a saturated redirect service and database as a popular link drives a traffic spike.",
    topics: ["Caching", "Database pools", "Load balancing"],
    goal: "Keep redirect requests reliable as traffic increases.",
    hints: ["Run the baseline and viral incident, then inspect utilization and queues.", "Pause and change one thing at a time; compare latency, errors, and cost."],
    lesson: "cache-aside", createGraph: createUrlShortenerGraph, createScenario: createDefaultScenario,
  },
  {
    id: "02", title: "The overloaded application server",
    description: "A single service instance cannot keep up with steady traffic. Distribute work without overloading its database.",
    topics: ["Load balancing", "Capacity"],
    goal: "At 900 requests/s offered, sustain at least 895.5 requests/s with p99 ≤ 50 ms, errors ≤ 0.5%, and cost ≤ $1/hour.",
    hints: ["Run the scenario and inspect service utilization and errors.", "Try adding service replicas and a load balancer. Connect the path and rerun."],
    lesson: "load-balancing",
    createGraph: () => ({
      version: 1, id: "lab-02", name: "Overloaded application server", description: "One service replica receives more work than it can process.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("service", "api", { x: 320, y: 180 }, { capacityRps: 400, maxQueueDepth: 20 }, "Application API"),
        createNode("database", "db", { x: 600, y: 180 }, { poolSize: 100 }, "Database"),
      ],
      edges: [createEdge("client-api", "client", "api"), createEdge("api-db", "api", "db")],
    }),
    createScenario: () => scenario("lab-02-load", "Steady application traffic", 900),
  },
  {
    id: "03", title: "The exhausted database pool",
    description: "The service has spare capacity, but a small database connection pool causes requests to wait and time out.",
    topics: ["Database pools", "Capacity"],
    goal: "At 500 requests/s offered, sustain at least 497.5 requests/s with p99 ≤ 50 ms, errors ≤ 0.5%, and cost ≤ $1/hour.",
    hints: ["Run the scenario and compare service and database utilization and queue depth.", "Inspect the database pool size. Increase it cautiously and rerun."],
    lesson: "database-pools",
    createGraph: () => ({
      version: 1, id: "lab-03", name: "Exhausted database pool", description: "A constrained database pool is the bottleneck.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("service", "api", { x: 320, y: 180 }, { capacityRps: 2000 }, "Catalog API"),
        createNode("database", "db", { x: 600, y: 180 }, { poolSize: 2, latencyMs: 8, timeoutMs: 100, maxQueueDepth: 20 }, "Database"),
      ],
      edges: [createEdge("client-api", "client", "api"), createEdge("api-db", "api", "db")],
    }),
    createScenario: () => scenario("lab-03-load", "Steady catalog traffic", 500),
  },
  {
    id: "04", title: "A saturated processing queue",
    description: "A generic queue on a synchronous request path cannot keep pace with incoming work. This models queue capacity, not Kafka partitions, offsets, or consumer groups.",
    topics: ["Queues", "Capacity"],
    goal: "At 800 requests/s offered, sustain at least 796 requests/s with p99 ≤ 50 ms, errors ≤ 0.5%, and cost ≤ $1.50/hour.",
    hints: ["Compare queue utilization and depth with the service and database.", "Increase the queue's capacity and rerun. A larger buffer alone cannot fix sustained overload."],
    lesson: "capacity-queues",
    createGraph: () => ({
      version: 1, id: "lab-04", name: "Saturated processing queue", description: "A bounded queue on the request path is undersized for steady traffic.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("queue", "queue", { x: 280, y: 180 }, { capacityRps: 300, maxQueueDepth: 20 }, "Processing queue"),
        createNode("service", "worker", { x: 520, y: 180 }, { capacityRps: 4000 }, "Processing service"),
        createNode("database", "db", { x: 760, y: 180 }, { poolSize: 100 }, "Database"),
      ],
      edges: [createEdge("client-queue", "client", "queue"), createEdge("queue-worker", "queue", "worker"), createEdge("worker-db", "worker", "db")],
    }),
    createScenario: () => {
      const result = scenario("lab-04-load", "Steady processing traffic", 800);
      result.targets.maxCostPerHour = 1.5;
      result.description = "800 requests/s throughout the exercise. Meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 796 requests/s, and cost ≤ $1.50/hour.";
      return result;
    },
  },
  {
    id: "05", title: "The cache that never retains entries",
    description: "A cache with a zero TTL sends repeated reads to a small database pool instead of retaining successful fills.",
    topics: ["Caching", "Database pools"],
    goal: "At 800 requests/s offered, sustain at least 796 requests/s with p99 ≤ 50 ms, errors ≤ 0.5%, and cost ≤ $1/hour.",
    hints: ["Inspect cache hits and database utilization. This workload repeatedly reads one key.", "Set a positive cache TTL and rerun. Singleflight can also reduce duplicate initial fills."],
    lesson: "cache-aside",
    createGraph: () => ({
      version: 1, id: "lab-05", name: "Zero-TTL cache", description: "A zero TTL prevents cache fills from being retained.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("service", "api", { x: 280, y: 180 }, { capacityRps: 4000 }, "Read API"),
        createNode("cache", "cache", { x: 520, y: 180 }, { ttlSeconds: 0, hitRate: 1 }, "Read cache"),
        createNode("database", "db", { x: 760, y: 180 }, { poolSize: 2, maxQueueDepth: 20 }, "Database"),
      ],
      edges: [createEdge("client-api", "client", "api"), createEdge("api-cache", "api", "cache"), createEdge("cache-db", "cache", "db")],
    }),
    createScenario: () => {
      const result = scenario("lab-05-load", "Repeated reads", 800);
      Object.assign(result.load, { readRatio: 1, hotKeyRatio: 1, keyCardinality: 1, hotKeyCount: 1 });
      return result;
    },
  },
  {
    id: "06", title: "Read-heavy database pressure",
    description: "A read-only workload overwhelms one database replica's connection pool. Explore the simulator's read distribution, not replication lag or failover.",
    topics: ["Read replicas", "Database pools"],
    goal: "At 800 requests/s offered, sustain at least 796 requests/s with p99 ≤ 50 ms, errors ≤ 0.5%, and cost ≤ $1/hour.",
    hints: ["Inspect database pool pressure while the API has spare capacity.", "Add database replicas to distribute reads. In this model, writes still use the primary."],
    lesson: "database-pools",
    createGraph: () => ({
      version: 1, id: "lab-06", name: "Read-heavy database", description: "One small database pool handles all reads.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("service", "api", { x: 320, y: 180 }, { capacityRps: 4000 }, "Read API"),
        createNode("database", "db", { x: 600, y: 180 }, { poolSize: 4, maxQueueDepth: 100 }, "Database"),
      ],
      edges: [createEdge("client-api", "client", "api"), createEdge("api-db", "api", "db")],
    }),
    createScenario: () => {
      const result = scenario("lab-06-load", "Read-only traffic", 800);
      result.load.readRatio = 1;
      return result;
    },
  },
  {
    id: "07", title: "Overprovisioned service fleet",
    description: "An already balanced service meets traffic demand but exceeds the hourly budget. Right-size its replicas without losing reliability.",
    topics: ["Capacity", "Cost", "Load balancing"],
    goal: "At 700 requests/s offered, sustain at least 696.5 requests/s with p99 ≤ 50 ms, errors ≤ 0.5%, and cost ≤ $1/hour.",
    hints: ["Run the starter and check which target fails.", "Reduce service replicas, then rerun to check both cost and capacity. The prices are illustrative."],
    lesson: "cost-tradeoffs",
    createGraph: () => ({
      version: 1, id: "lab-07", name: "Overprovisioned fleet", description: "A load-balanced service fleet costs more than its budget.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("loadBalancer", "lb", { x: 280, y: 180 }),
        createNode("service", "api", { x: 520, y: 180 }, { replicas: 12, capacityRps: 400 }, "Application API"),
        createNode("database", "db", { x: 760, y: 180 }, { poolSize: 100 }, "Database"),
      ],
      edges: [createEdge("client-lb", "client", "lb"), createEdge("lb-api", "lb", "api"), createEdge("api-db", "api", "db")],
    }),
    createScenario: () => scenario("lab-07-load", "Steady application traffic", 700),
  },
  {
    id: "08", title: "Cold-cache request stampede",
    description: "Concurrent requests for the same cold key overwhelm the database before the cache can fill. Investigate miss coalescing in this simplified model.",
    topics: ["Caching", "Hot keys", "Database pools"],
    goal: "At 800 requests/s offered, sustain at least 796 requests/s with p99 ≤ 50 ms, errors ≤ 0.5%, and cost ≤ $1/hour.",
    hints: ["Inspect the first seconds of the run and compare cache misses with database queue pressure.", "Enable singleflight on the cache to coalesce simultaneous misses for the same key."],
    lesson: "hot-keys",
    createGraph: () => ({
      version: 1, id: "lab-08", name: "Cold-cache stampede", description: "A cold cache receives simultaneous requests for one hot key.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("service", "api", { x: 280, y: 180 }, { capacityRps: 4000 }, "Read API"),
        createNode("cache", "cache", { x: 520, y: 180 }, { hitRate: 1, singleflight: false }, "Read cache"),
        createNode("database", "db", { x: 760, y: 180 }, { poolSize: 1, latencyMs: 30, maxQueueDepth: 0 }, "Database"),
      ],
      edges: [createEdge("client-api", "client", "api"), createEdge("api-cache", "api", "cache"), createEdge("cache-db", "cache", "db")],
    }),
    createScenario: () => {
      const result = scenario("lab-08-load", "Cold hot-key traffic", 800);
      result.durationMs = 5_000;
      Object.assign(result.load, { readRatio: 1, hotKeyRatio: 1, keyCardinality: 1, hotKeyCount: 1 });
      return result;
    },
  },
  {
    id: "09", title: "Database deadline too short",
    description: "A database timeout is shorter than its own query latency, causing failures even when capacity is available.",
    topics: ["Timeouts", "Database pools"],
    goal: "At 400 requests/s offered, sustain at least 398 requests/s with p99 ≤ 50 ms, errors ≤ 0.5%, and cost ≤ $1/hour.",
    hints: ["Compare the database's base latency and timeout rather than assuming a capacity shortage.", "Increase the database timeout enough for normal queries, then verify the latency target."],
    lesson: "timeouts-retries",
    createGraph: () => ({
      version: 1, id: "lab-09", name: "Database deadline", description: "The query deadline expires before a normal query can finish.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("service", "api", { x: 320, y: 180 }, { capacityRps: 4000 }, "Catalog API"),
        createNode("database", "db", { x: 600, y: 180 }, { poolSize: 100, latencyMs: 8, timeoutMs: 5 }, "Database"),
      ],
      edges: [createEdge("client-api", "client", "api"), createEdge("api-db", "api", "db")],
    }),
    createScenario: () => scenario("lab-09-load", "Steady catalog reads", 400),
  },
  {
    id: "10", title: "The slow network hop",
    description: "A high-latency connection dominates an otherwise healthy request path. Compare component utilization and end-to-end latency.",
    topics: ["Latency", "Networking"],
    goal: "At 400 requests/s offered, sustain at least 398 requests/s with p99 ≤ 50 ms, errors ≤ 0.5%, and cost ≤ $1/hour.",
    hints: ["Inspect the connection between the API and database, not just component utilization.", "Select the connection and reduce its configured latency to model a shorter network path."],
    lesson: "latency-throughput",
    createGraph: () => ({
      version: 1, id: "lab-10", name: "Slow network hop", description: "A slow connection inflates request latency despite spare capacity.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("service", "api", { x: 320, y: 180 }, { capacityRps: 4000 }, "Catalog API"),
        createNode("database", "db", { x: 600, y: 180 }, { poolSize: 100 }, "Database"),
      ],
      edges: [createEdge("client-api", "client", "api"), createEdge("api-db", "api", "db", { latencyMs: 80 })],
    }),
    createScenario: () => scenario("lab-10-load", "Steady catalog traffic", 400),
  },
  {
    id: "11", title: "The catalog's working set no longer fits",
    description: "A ticketing catalog now repeatedly reads 128 equally likely event records. Its 16 MiB cache holds only 16 of the 1 MiB modeled entries, sending misses to a small database pool; shoppers see slow or failed listings.",
    topics: ["Caching", "Memory", "Database pools"],
    goal: "Over 20 seconds at 400 reads/s, meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 398/s, and peak illustrative cost ≤ $1/hour.",
    hints: ["A longer TTL cannot prevent eviction when the working set exceeds cache memory. Compare cache memory, hit rate, and database pressure.", "Size the cache for the repeated set and check the cold-fill burst against the database pool. Singleflight only combines concurrent misses for the same key."],
    lesson: "cache-aside",
    createGraph: () => ({
      version: 1, id: "lab-11", name: "Catalog working set", description: "Finite LRU cache memory and database pool capacity both matter during cold fills.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("service", "api", { x: 280, y: 180 }, { capacityRps: 4000 }, "Catalog API"),
        createNode("cache", "cache", { x: 520, y: 180 }, { memoryMb: 16, ttlSeconds: 300, hitRate: 1, singleflight: true }, "Event cache"),
        createNode("database", "db", { x: 760, y: 180 }, { poolSize: 1, maxQueueDepth: 20 }, "Catalog database"),
      ],
      edges: [createEdge("client-api", "client", "api"), createEdge("api-cache", "api", "cache"), createEdge("cache-db", "cache", "db")],
    }),
    createScenario: () => {
      const result = scenario("lab-11-load", "Repeated event catalog reads", 400);
      Object.assign(result.load, { readRatio: 1, hotKeyRatio: 0, keyCardinality: 128, hotKeyCount: 1, cacheEntrySizeBytes: 1_048_576 });
      result.description = "20 seconds of 400 reads/s, uniformly drawn from 128 keys with 1 MiB modeled entries. Meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 398/s, and peak illustrative cost ≤ $1/hour. Cache starts cold; LRU and a fixed entry size are approximations.";
      return result;
    },
  },
  {
    id: "12", title: "A flash sale's expensive read path",
    description: "A storefront's cached product reads become costly during a sale burst. Removing the per-request-priced layer saves money, but the small database pool cannot serve every read directly.",
    topics: ["Caching", "Cost", "Traffic spikes"],
    goal: "Over 20 seconds, serve 200 reads/s with a 10-second 1,000 reads/s burst: p99 ≤ 50 ms, errors ≤ 0.5%, window throughput ≥ 597.5/s, and peak illustrative cost ≤ $1/hour.",
    hints: ["Compare peak cost during the burst with the rest of the window; the edge node charges per request in this model.", "Try replacing the expensive edge node with a cache, not simply bypassing it. Check cold fills and the database pool as well as peak cost."],
    lesson: "cost-tradeoffs",
    createGraph: () => ({
      version: 1, id: "lab-12", name: "Flash-sale read path", description: "An illustrative per-request edge charge grows during a burst; a direct origin path overloads the pool.",
      nodes: [
        createNode("client", "client", { x: 40, y: 180 }),
        createNode("loadBalancer", "lb", { x: 260, y: 180 }),
        createNode("service", "api", { x: 480, y: 180 }, { replicas: 3, capacityRps: 500 }, "Storefront API"),
        createNode("cdn", "edge", { x: 700, y: 180 }, { hitRate: 1, singleflight: true, costPerMillionRequests: 0.4 }, "Priced edge"),
        createNode("database", "db", { x: 920, y: 180 }, { poolSize: 4, maxQueueDepth: 20 }, "Product database"),
      ],
      edges: [createEdge("client-lb", "client", "lb"), createEdge("lb-api", "lb", "api"), createEdge("api-edge", "api", "edge"), createEdge("edge-db", "edge", "db")],
    }),
    createScenario: () => {
      const result = scenario("lab-12-load", "Sale burst", 200);
      Object.assign(result.load, { readRatio: 1, hotKeyRatio: 1, keyCardinality: 16, hotKeyCount: 16 });
      result.failures = [{ id: "sale-burst", nodeId: "client", mode: "loadSpike", magnitude: 4, startAtMs: 5_000, durationMs: 10_000 }];
      result.targets.minThroughputRps = 995;
      result.description = "20 seconds: 200 reads/s, rising to 1,000 reads/s from 5–15 seconds. Meet p99 ≤ 50 ms, errors ≤ 0.5%, window throughput ≥ 597.5/s, and peak illustrative cost ≤ $1/hour. Costs are simulator units, not cloud quotes; no autoscaling is modeled.";
      return result;
    },
  },
  ...cachingLabs,
  ...reliabilityLabs,
  ...databaseLabs,
  ...balancingLabs,
];

export function getLab(id: string) {
  return labs.find((lab) => lab.id === id);
}
