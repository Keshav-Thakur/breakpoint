import type { GraphConfig, TestScenario } from "../@types/simulation";
import type { LabDefinition } from "./catalog";
import { createEdge, createNode } from "./lab-01-url-shortener";

function workload(id: string, name: string, description: string, rps: number, budget: number, maxLatency = 50): TestScenario {
  return {
    id, name, description, durationMs: 20_000, tickMs: 100, seed: 19020,
    load: { requestsPerSecond: rps, readRatio: 0, rampUpMs: 0, hotKeyRatio: 0, keyCardinality: 1, hotKeyCount: 1 },
    failures: [],
    targets: {
      maxP95LatencyMs: maxLatency, maxP99LatencyMs: maxLatency, maxErrorRate: 0.005,
      minThroughputRps: rps * 0.995, maxCostPerHour: budget,
    },
  };
}

function unevenBackends(): GraphConfig {
  return {
    version: 1, id: "lab-19-uneven-backends", name: "Uneven backend capacity",
    description: "Two service pools receive alternating requests, but one pool is too small.",
    nodes: [
      createNode("client", "client", { x: 40, y: 180 }, {}, "Visitors"),
      createNode("loadBalancer", "lb", { x: 260, y: 180 }),
      createNode("service", "small", { x: 520, y: 80 }, { capacityRps: 120, maxQueueDepth: 20, costPerHour: 0.2 }, "Small pool"),
      createNode("service", "large", { x: 520, y: 280 }, { capacityRps: 300, maxQueueDepth: 20, costPerHour: 0.2 }, "Large pool"),
      createNode("database", "db", { x: 760, y: 180 }, { capacityRps: 4_000, poolSize: 100, latencyMs: 2, costPerHour: 0.05 }, "Shared database"),
    ],
    edges: [
      createEdge("client-lb", "client", "lb"),
      createEdge("lb-small", "lb", "small"),
      createEdge("lb-large", "lb", "large"),
      createEdge("small-db", "small", "db"),
      createEdge("large-db", "large", "db"),
    ],
  };
}

function writePipeline(): GraphConfig {
  return {
    version: 1, id: "lab-20-write-pipeline", name: "Write pipeline capacity",
    description: "Application capacity and a database write lane both limit order submissions.",
    nodes: [
      createNode("client", "client", { x: 40, y: 180 }, {}, "Order submitters"),
      createNode("loadBalancer", "lb", { x: 250, y: 180 }),
      createNode("service", "api", { x: 470, y: 180 }, { capacityRps: 250, maxQueueDepth: 100, costPerHour: 0.16 }, "Orders API"),
      createNode("database", "db", { x: 710, y: 180 }, {
        replicas: 2, capacityRps: 1_000, poolSize: 1, latencyMs: 10, maxQueueDepth: 100, costPerHour: 0.2,
      }, "Orders database"),
    ],
    edges: [
      createEdge("client-lb", "client", "lb"),
      createEdge("lb-api", "lb", "api"),
      createEdge("api-db", "api", "db"),
    ],
  };
}

export const balancingLabs: LabDefinition[] = [
  {
    id: "19",
    title: "Alternating traffic, uneven pools",
    description: "Visitors see slow or failed responses because a round-robin balancer sends half its requests to a smaller service pool. The simulator alternates across positive-weight outgoing links regardless of their relative weights; zero excludes a link. It does not model weighted round robin or health-based failover.",
    topics: ["Load balancing", "Capacity", "Cost"],
    goal: "Over 20 seconds at 400 requests/s, meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 398/s, and peak illustrative cost ≤ $0.70/hour.",
    hints: [
      "Compare the two service pools' queues and capacity. A positive link weight changes nothing about the balancer's alternating selection.",
      "Excluding the small pool sends everything to the large one. Instead, give the small pool enough balanced replicas while staying within the cost ceiling.",
    ],
    lesson: "load-balancing",
    createGraph: unevenBackends,
    createScenario: () => workload(
      "lab-19-uneven-load", "Alternating visitor requests",
      "20 seconds at 400 requests/s. The load balancer alternates over positive-weight outgoing links, not proportionally to their weights; zero excludes a link. It does not model health-based failover. Meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 398/s, and peak illustrative cost ≤ $0.70/hour.",
      400, 0.7,
    ),
  },
  {
    id: "20",
    title: "The write lane behind the API",
    description: "Order submissions overwhelm both the API and its database. Balanced service replicas add API capacity, but in this simulator all writes use one database replica; extra database replicas still cost money. A larger connection pool can help only within the configured per-replica capacity. This is not a model of replication, promotion, or failover.",
    topics: ["Capacity", "Database pools", "Cost"],
    goal: "Over 20 seconds at 600 writes/s, meet p99 ≤ 80 ms, errors ≤ 0.5%, throughput ≥ 597/s, and peak illustrative cost ≤ $0.80/hour.",
    hints: [
      "Scale the balanced API and rerun; inspect the database queue and pool rather than assuming application capacity fixes the whole path.",
      "Writes use one database lane even with multiple replicas. Adjust its pool, and account for the unused replica's fixed cost when sizing the API.",
    ],
    lesson: "database-pools",
    createGraph: writePipeline,
    createScenario: () => workload(
      "lab-20-write-load", "Steady order writes",
      "20 seconds at 600 writes/s. Service replicas are distributed by the upstream balancer; all database writes use one replica in this model, and every configured replica incurs fixed cost. No replication or failover is simulated. Meet p99 ≤ 80 ms, errors ≤ 0.5%, throughput ≥ 597/s, and peak illustrative cost ≤ $0.80/hour.",
      600, 0.8, 80,
    ),
  },
];
