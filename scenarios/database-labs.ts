import type { GraphConfig, TestScenario } from "../@types/simulation";
import type { LabDefinition } from "./catalog";
import { createEdge, createNode } from "./lab-01-url-shortener";

function workload(id: string, name: string, description: string, rps: number): TestScenario {
  return {
    id, name, description, durationMs: 20_000, tickMs: 100, seed: 1718,
    load: { requestsPerSecond: rps, readRatio: 0, rampUpMs: 0, hotKeyRatio: 0, keyCardinality: 1, hotKeyCount: 1 },
    failures: [],
    targets: {
      maxP95LatencyMs: 50, maxP99LatencyMs: 50, maxErrorRate: 0.005,
      minThroughputRps: rps * 0.995, maxCostPerHour: 1,
    },
  };
}

function createPoolGraph(): GraphConfig {
  return {
    version: 1, id: "lab-17-two-limits", name: "Two database limits",
    description: "A write API faces both a low database start rate and a small connection pool, while its service fleet exceeds budget.",
    nodes: [
      createNode("client", "client", { x: 40, y: 180 }, {}, "Clients"),
      createNode("loadBalancer", "lb", { x: 260, y: 180 }),
      createNode("service", "api", { x: 480, y: 180 }, {
        capacityRps: 200, replicas: 5, costPerHour: 0.22,
      }, "Write API"),
      createNode("database", "db", { x: 700, y: 180 }, {
        capacityRps: 300, poolSize: 2, latencyMs: 12, timeoutMs: 100, maxQueueDepth: 20,
      }, "Write database"),
    ],
    edges: [
      createEdge("client-lb", "client", "lb"), createEdge("lb-api", "lb", "api"),
      createEdge("api-db", "api", "db"),
    ],
  };
}

function createRoutingGraph(): GraphConfig {
  return {
    version: 1, id: "lab-18-routing", name: "Unequal database endpoints",
    description: "A service splits independent requests between two unequal database endpoints.",
    nodes: [
      createNode("client", "client", { x: 40, y: 180 }, {}, "Clients"),
      createNode("service", "api", { x: 300, y: 180 }, { capacityRps: 4_000 }, "Request router"),
      createNode("database", "large", { x: 580, y: 80 }, {
        capacityRps: 700, poolSize: 2, latencyMs: 10, timeoutMs: 100, maxQueueDepth: 20,
      }, "Larger endpoint"),
      createNode("database", "small", { x: 580, y: 280 }, {
        capacityRps: 300, poolSize: 12, latencyMs: 10, timeoutMs: 100, maxQueueDepth: 20,
      }, "Smaller endpoint"),
    ],
    edges: [
      createEdge("client-api", "client", "api"),
      createEdge("api-large", "api", "large", { weight: 1 }),
      createEdge("api-small", "api", "small", { weight: 1 }),
    ],
  };
}

export const databaseLabs: LabDefinition[] = [
  {
    id: "17",
    title: "The database with two capacity limits",
    description: "A write API overwhelms a database constrained by both its request start rate and its connection pool. A deeper queue cannot sustain more completed work, and the overprovisioned service fleet exceeds budget.",
    topics: ["Database pools", "Capacity", "Queues"],
    goal: "Over 20 seconds at 400 writes/s, achieve p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 398 completed requests/s, and peak illustrative cost ≤ $1/hour.",
    hints: [
      "Inspect the database queue and compare its 300 requests/s capacity with offered traffic. More queue space delays rejection; it does not raise the start rate.",
      "The pool also limits concurrent database operations. Try raising capacity per replica and the connection pool together, then verify the whole-window results.",
      "The load-balanced service fleet has a per-replica price. Reduce its replica count to meet the budget, but check p99: too few replicas can saturate the service.",
    ],
    lesson: "database-pools",
    createGraph: createPoolGraph,
    createScenario: () => workload(
      "lab-17-write-load", "Two limits under write load",
      "20 seconds at 400 writes/s. Meet whole-window p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 398 completed requests/s, and peak illustrative cost ≤ $1/hour. The p99 includes failed requests; throughput counts successful completions. The model generates traffic in 100 ms ticks, limits request starts and concurrent database operations independently, and increases latency with modeled utilization. Service replicas incur a fixed illustrative price; changing capacity or pool size does not automatically change price. This is not a production sizing forecast.",
      400,
    ),
  },
  {
    id: "18",
    title: "Splitting requests across unequal database endpoints",
    description: "A service randomly routes independent writes to two database endpoints with unequal capacity. Equal weights overload the smaller endpoint, while shifting traffic exposes a pool bottleneck at the larger one.",
    topics: ["Database pools", "Capacity", "Routing"],
    goal: "Over 20 seconds at 600 writes/s, achieve p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 597 completed requests/s, and peak illustrative cost ≤ $1/hour.",
    hints: [
      "Inspect both endpoint queues. Outgoing service links choose one destination by relative weight, not a broadcast or a load-balancer round robin.",
      "Give the larger endpoint more traffic by editing link weights, and size its pool for the resulting load. Sending everything to either endpoint also risks overload.",
    ],
    lesson: "capacity-queues",
    createGraph: createRoutingGraph,
    createScenario: () => workload(
      "lab-18-routed-load", "Uneven endpoint capacity",
      "20 seconds at 600 independent writes/s. Meet whole-window p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 597 completed requests/s, and peak illustrative cost ≤ $1/hour. The p99 includes failed requests; throughput counts successful completions. Traffic is generated in 100 ms ticks; the service chooses one outgoing edge by seeded relative weight per request. The endpoints are independent capacity sinks: the model has no data placement, replication, cross-endpoint consistency, or failover. Pool and capacity edits do not automatically change illustrative price.",
      600,
    ),
  },
];
