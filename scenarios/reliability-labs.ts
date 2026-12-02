import type { GraphConfig, TestScenario } from "../@types/simulation";
import type { LabDefinition } from "./catalog";
import { createEdge, createNode } from "./lab-01-url-shortener";

function scenario(
  id: string,
  name: string,
  description: string,
  requestsPerSecond: number,
  maxErrorRate: number,
): TestScenario {
  return {
    id,
    name,
    description,
    durationMs: 20_000,
    tickMs: 100,
    seed: 15016,
    load: {
      requestsPerSecond,
      readRatio: 0,
      rampUpMs: 0,
      hotKeyRatio: 0,
      keyCardinality: 1,
      hotKeyCount: 1,
    },
    failures: [],
    targets: {
      maxP95LatencyMs: 50,
      maxP99LatencyMs: 50,
      maxErrorRate,
      minThroughputRps: requestsPerSecond * (1 - maxErrorRate),
      maxCostPerHour: 1,
    },
  };
}

function transientDependencyGraph(): GraphConfig {
  return {
    version: 1,
    id: "lab-15-transient-dependency",
    name: "Transient payment dependency errors",
    description: "A brief burst of rejected ledger writes tests bounded request retries.",
    nodes: [
      createNode("client", "client", { x: 40, y: 180 }, {}, "Checkout traffic"),
      createNode("service", "checkout", { x: 320, y: 180 }, { capacityRps: 2_000 }, "Checkout API"),
      createNode("database", "ledger", { x: 600, y: 180 }, {
        capacityRps: 2_000,
        poolSize: 50,
        latencyMs: 2,
        timeoutMs: 250,
      }, "Payment ledger"),
    ],
    edges: [
      createEdge("client-checkout", "client", "checkout"),
      createEdge("checkout-ledger", "checkout", "ledger"),
    ],
  };
}

function transientDependencyScenario(): TestScenario {
  const result = scenario(
    "lab-15-transient-load",
    "Brief ledger error burst",
    "20 seconds at 200 checkout writes/s; the ledger rejects 20% of attempts from seconds 5–15. The model uses deterministic capped exponential retry delays with no jitter and does not model duplicate write effects or idempotency; do not infer that retrying real payment writes is safe. Meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 199/s, and illustrative cost ≤ $1/hour.",
    200,
    0.005,
  );
  result.failures.push({
    id: "ledger-error-burst",
    nodeId: "ledger",
    mode: "errorRate",
    magnitude: 0.2,
    startAtMs: 5_000,
    durationMs: 10_000,
  });
  return result;
}

function faultyServiceGraph(): GraphConfig {
  return {
    version: 1,
    id: "lab-16-faulty-checkout",
    name: "Checkout regression",
    description: "A faulty checkout release returns errors even though its dependencies are healthy. The six-replica fleet is also over budget; the balanced service needs enough replicas to meet the strict p99 objective.",
    nodes: [
      createNode("client", "client", { x: 40, y: 180 }, {}, "Shoppers"),
      createNode("loadBalancer", "lb", { x: 260, y: 180 }),
      createNode("service", "checkout", { x: 520, y: 180 }, {
        replicas: 6,
        capacityRps: 220,
        errorRate: 0.05,
        costPerHour: 0.35,
      }, "Checkout API (regressed release)"),
      createNode("database", "orders", { x: 760, y: 180 }, {
        capacityRps: 2_000,
        poolSize: 50,
        latencyMs: 2,
      }, "Orders database"),
    ],
    edges: [
      createEdge("client-lb", "client", "lb"),
      createEdge("lb-checkout", "lb", "checkout"),
      createEdge("checkout-orders", "checkout", "orders"),
    ],
  };
}

export const reliabilityLabs: LabDefinition[] = [
  {
    id: "15",
    title: "Recovering from transient ledger errors",
    description: "A payment ledger briefly rejects writes. Keep the checkout error budget with bounded retries. Important: the simulator has deterministic capped exponential retry delays without jitter and does not model duplicate write effects or idempotency; retry success here does not establish that retrying real payment writes is safe.",
    topics: ["Reliability", "Retries", "Error budgets"],
    goal: "During a 20-second, 200-write/s window with a 10-second ledger error burst, meet p99 ≤ 50 ms, errors ≤ 0.5%, throughput ≥ 199/s, and cost ≤ $1/hour.",
    hints: [
      "Compare whole-window errors and p99, not just the final healthy tick.",
      "Try a small retry count on the ledger. A circuit breaker can reject calls quickly, but it does not make a rejected write succeed.",
    ],
    lesson: "timeouts-retries",
    createGraph: transientDependencyGraph,
    createScenario: transientDependencyScenario,
  },
  {
    id: "16",
    title: "A bad checkout release",
    description: "A checkout release introduces application errors while the database remains healthy. The six-replica fleet also exceeds budget; size the balanced service to meet both the tail-latency target and the cost ceiling. Circuit-breaker behavior here is only simulated fail-fast behavior: it does not repair errors, provide real failover, or model controlled half-open probes.",
    topics: ["Reliability", "Error budgets", "Capacity", "Cost"],
    goal: "At 200 checkout writes/s for 20 seconds, meet p99 ≤ 15 ms, errors ≤ 0.5%, throughput ≥ 199/s, and cost ≤ $1/hour.",
    hints: [
      "Inspect which component is generating failures; the database has capacity and no configured errors.",
      "A breaker may reduce calls reaching the service but cannot repair its failed responses. Model a rollback by correcting the service's error rate.",
      "Correcting the release alone still leaves the fleet over budget. Right-size the balanced service without letting p99 exceed 15 ms; replicas do not distribute traffic without a load balancer.",
    ],
    lesson: "cost-tradeoffs",
    createGraph: faultyServiceGraph,
    createScenario: () => {
      const result = scenario(
        "lab-16-checkout-load",
        "Checkout after a bad release",
        "20 seconds at 200 checkout writes/s. A regressed service fails 5% of requests; its six-replica fleet costs more than $1/hour. Correct the modeled release regression and right-size the balanced service. Meet p99 ≤ 15 ms, errors ≤ 0.5%, throughput ≥ 199/s, and illustrative cost ≤ $1/hour. The error-rate setting represents an aggregate failure probability, not code execution or an actual rollback; prices are illustrative.",
        200,
        0.005,
      );
      result.targets.maxP95LatencyMs = 15;
      result.targets.maxP99LatencyMs = 15;
      return result;
    },
  },
];
