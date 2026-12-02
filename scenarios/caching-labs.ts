import type { GraphConfig, TestScenario } from "../@types/simulation";
import type { LabDefinition } from "./catalog";
import { createDefaultScenario, createEdge, createNode } from "./lab-01-url-shortener";

function scenario(
  id: string,
  name: string,
  description: string,
  rps: number,
  readRatio: number,
  hotKeyRatio: number,
  keyCardinality: number,
  hotKeyCount: number,
  cacheEntrySizeBytes: number,
): TestScenario {
  const result = createDefaultScenario();
  result.id = id;
  result.name = name;
  result.description = description;
  result.durationMs = 20_000;
  result.load = {
    requestsPerSecond: rps,
    readRatio,
    rampUpMs: 0,
    hotKeyRatio,
    keyCardinality,
    hotKeyCount,
    cacheEntrySizeBytes,
  };
  result.targets.maxP95LatencyMs = 50;
  result.targets.maxP99LatencyMs = 50;
  result.targets.maxErrorRate = 0.005;
  result.targets.minThroughputRps = rps * 0.995;
  result.targets.maxCostPerHour = 1;
  return result;
}

function createDispatchGraph(): GraphConfig {
  return {
    version: 1,
    id: "lab-13-dispatch",
    name: "Live dispatch status",
    description: "Frequent status writes invalidate a hot cached record, so the origin must handle the resulting read misses.",
    nodes: [
      createNode("client", "client", { x: 40, y: 180 }, {}, "Dispatch clients"),
      createNode("service", "api", { x: 280, y: 180 }, { capacityRps: 4_000 }, "Dispatch API"),
      createNode("cache", "cache", { x: 520, y: 180 }, {
        memoryMb: 64, ttlSeconds: 600, hitRate: 1, singleflight: true,
      }, "Status cache"),
      createNode("database", "db", { x: 760, y: 180 }, {
        poolSize: 1, latencyMs: 20, maxQueueDepth: 10,
      }, "Status database"),
    ],
    edges: [
      createEdge("client-api", "client", "api"),
      createEdge("api-cache", "api", "cache"),
      createEdge("cache-db", "cache", "db", { label: "Miss / write" }),
    ],
  };
}

function createDispatchScenario(): TestScenario {
  const result = scenario(
    "lab-13-dispatch-load",
    "Dispatch status churn",
    "20 seconds at 500 requests/s; 80% are reads of one shared status record and 20% are writes. Meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 497.5/s, and peak illustrative cost ≤ $1/hour.",
    500, 0.8, 1, 1, 1, 65_536,
  );
  result.description += " Cache writes delete that key in this simulator; TTL does not preserve entries across writes.";
  return result;
}

function createBulletinGraph(): GraphConfig {
  return {
    version: 1,
    id: "lab-14-bulletin",
    name: "Regional bulletin archive",
    description: "A small set of popular bulletins shares cache space with a long tail of one-off archive reads.",
    nodes: [
      createNode("client", "client", { x: 40, y: 180 }, {}, "Readers"),
      createNode("service", "api", { x: 280, y: 180 }, { capacityRps: 4_000 }, "Bulletin API"),
      createNode("cache", "cache", { x: 520, y: 180 }, {
        memoryMb: 16, ttlSeconds: 300, hitRate: 1, singleflight: false,
      }, "Bulletin cache"),
      createNode("database", "db", { x: 760, y: 180 }, {
        poolSize: 1, latencyMs: 20, maxQueueDepth: 20,
      }, "Archive database"),
    ],
    edges: [
      createEdge("client-api", "client", "api"),
      createEdge("api-cache", "api", "cache"),
      createEdge("cache-db", "cache", "db"),
    ],
  };
}

function createBulletinScenario(): TestScenario {
  const result = scenario(
    "lab-14-bulletin-load",
    "Popular bulletins plus archive tail",
    "20 seconds at 800 reads/s: 95% of requests target 32 popular bulletins and 5% draw from a 5,000-item archive. Entries are 1 MiB. Meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 796/s, and peak illustrative cost ≤ $1/hour.",
    800, 1, 0.95, 5_000, 32, 1_048_576,
  );
  result.description += " The access mix is seeded and approximate; this is a single shared LRU cache, not a model of admission policies or distributed cache shards.";
  return result;
}

export const cachingLabs: LabDefinition[] = [
  {
    id: "13",
    title: "The dispatch cache invalidated by every update",
    description: "Dispatchers poll a live status record while updates arrive continuously. Increasing TTL cannot retain an entry after a write invalidates it; size the origin for the write and miss load.",
    topics: ["Caching", "Write invalidation", "Database pools"],
    goal: "Over 20 seconds at 500 requests/s (400 reads/s and 100 writes/s), meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 497.5/s, and peak illustrative cost ≤ $1/hour.",
    hints: [
      "Compare the database queue and throughput with the nominal read hit rate; writes still go to the database.",
      "Try a longer TTL first, then size the database pool for writes and reads made cold by invalidation.",
    ],
    lesson: "cache-aside",
    createGraph: createDispatchGraph,
    createScenario: createDispatchScenario,
  },
  {
    id: "14",
    title: "Popular bulletins amid an archive scan",
    description: "A regional bulletin service has 32 frequently read items and a broad trickle of one-off archive reads. Fit the recurring hot set while ensuring the database can absorb unavoidable long-tail misses.",
    topics: ["Caching", "Hot sets", "Database pools"],
    goal: "Over 20 seconds at 800 reads/s, 95% of reads target 32 popular 1 MiB entries and 5% draw from 5,000 archive items. Meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 796/s, and peak illustrative cost ≤ $1/hour.",
    hints: [
      "The starter cache holds only 16 entries. Compare observed cache hits and database queue depth; singleflight cannot combine different keys.",
      "Make room for the popular set, then size the origin for the remaining archive misses. Increasing memory alone does not increase database service capacity.",
    ],
    lesson: "hot-keys",
    createGraph: createBulletinGraph,
    createScenario: createBulletinScenario,
  },
];
