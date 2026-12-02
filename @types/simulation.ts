/** All contracts are structured-cloneable; times use simulation milliseconds, costs USD. */
export type NodeType =
  | "client"
  | "loadBalancer"
  | "service"
  | "cache"
  | "database"
  | "queue"
  | "cdn"
  | "circuitBreaker";

export interface Position {
  x: number;
  y: number;
}

/**
 * Common settings keep editors, factories, and workers on one stable shape.
 * Engines ignore settings irrelevant to a type. Capacity, memory, connections,
 * and fixed hourly cost are per replica; probabilities are fractions [0, 1].
 * Costs are charged per node replica-hour and per million incoming requests.
 */
export interface NodeSettings {
  replicas: number;
  capacityRps: number;
  latencyMs: number;
  timeoutMs: number;
  errorRate: number;
  poolSize: number;
  memoryMb: number;
  ttlSeconds: number;
  hitRate: number;
  singleflight: boolean;
  /** LB routing across service replicas; omitted means round robin. */
  loadBalancingStrategy?: "roundRobin";
  maxQueueDepth: number;
  retryCount: number;
  circuitBreakerThreshold: number;
  circuitBreakerResetMs: number;
  costPerHour: number;
  costPerMillionRequests: number;
}

export interface NodeConfig {
  id: string;
  type: NodeType;
  label: string;
  position: Position;
  config: NodeSettings;
}

/** Positive enabled edges split by weight, except round-robin load balancers. */
export interface EdgeConfig {
  id: string;
  source: string;
  target: string;
  label?: string;
  enabled: boolean;
  weight: number;
  latencyMs: number;
  packetLoss: number;
}

export interface GraphConfig {
  version: 1;
  id: string;
  name: string;
  description: string;
  nodes: NodeConfig[];
  edges: EdgeConfig[];
}

export type FailureMode =
  | "offline"
  | "latency"
  | "errorRate"
  | "cpuPressure"
  | "memoryPressure"
  | "packetLoss"
  /** Client-only: multiplies configured RPS by 1 + magnitude. */
  | "loadSpike"
  | "cacheFlush";

export interface ChaosInjection {
  id: string;
  nodeId: string;
  mode: FailureMode;
  /** Fraction [0, 1], except loadSpike: any nonnegative multiplier increment.
   * A 10x spike uses 9; 50 -> 1800 RPS uses 35.
   * Latency adds magnitude * node timeoutMs.
   */
  magnitude: number;
  startAtMs: number;
  /** Positive duration; cacheFlush is a one-time event at startAtMs. */
  durationMs: number;
}

export interface LoadProfile {
  requestsPerSecond: number;
  /** Fraction [0, 1]; write fraction is 1 - readRatio. */
  readRatio: number;
  /** Linear ramp from zero to requestsPerSecond; zero disables ramping. */
  rampUpMs: number;
  /** Fraction [0, 1] of requests drawn from the shared hot-key set. */
  hotKeyRatio: number;
  /** Total distinct keys, including hot keys; omitted means 100000. */
  keyCardinality?: number;
  /** Distinct hot keys, in [1, keyCardinality]; omitted means one hot key. */
  hotKeyCount?: number;
  /** Resident bytes per cache entry, including overhead; omitted means 65536. */
  cacheEntrySizeBytes?: number;
}

export interface ScenarioTargets {
  /** Compatibility ceiling for older engines; use p99 when provided. */
  maxP95LatencyMs: number;
  /** Authoritative tail-latency target when present. */
  maxP99LatencyMs?: number;
  maxErrorRate: number;
  minThroughputRps: number;
  maxCostPerHour: number;
}

export interface TestScenario {
  id: string;
  name: string;
  description: string;
  durationMs: number;
  tickMs: number;
  /** Seeded randomness must make identical graph/scenario runs reproducible. */
  seed: number;
  load: LoadProfile;
  failures: ChaosInjection[];
  targets: ScenarioTargets;
}

export type SimulationStatus = "idle" | "running" | "paused" | "completed";
export type NodeHealth = "healthy" | "degraded" | "overloaded" | "down";
export type CircuitState = "closed" | "open" | "halfOpen";

/** Counters are cumulative; rates/percentiles refer to settlements in the latest tick. */
export interface NodeMetrics {
  nodeId: string;
  health: NodeHealth;
  incomingRps: number;
  throughputRps: number;
  completedRequests: number;
  failedRequests: number;
  droppedRequests: number;
  latencyP50Ms: number;
  /** Optional for compatibility with existing transports; supplied by the engine. */
  latencyP90Ms?: number;
  latencyP95Ms: number;
  latencyP99Ms: number;
  errorRate: number;
  /** Utilization is [0, 1]; queueDepth exposes demand exceeding capacity. */
  utilization: number;
  memoryUsedMb: number;
  activeConnections: number;
  queueDepth: number;
  cacheHitRate: number;
  circuitState: CircuitState;
  estimatedCostPerHour: number;
}

export interface EdgeMetrics {
  edgeId: string;
  throughputRps: number;
  droppedRequests: number;
  latencyMs: number;
}

export interface SimMetricSnapshot {
  runId: string;
  tick: number;
  elapsedMs: number;
  status: SimulationStatus;
  incomingRps: number;
  throughputRps: number;
  completedRequests: number;
  failedRequests: number;
  droppedRequests: number;
  errorRate: number;
  latencyP50Ms: number;
  latencyP90Ms?: number;
  latencyP95Ms: number;
  latencyP99Ms: number;
  estimatedCostPerHour: number;
  totalCost: number;
  nodes: Record<string, NodeMetrics>;
  edges: Record<string, EdgeMetrics>;
  activeFailureIds: string[];
  /** Conservation: generated = completed + failed + inFlight. */
  generatedRequests?: number;
  inFlightRequests?: number;
}

export interface SimLogEntry {
  id: string;
  runId: string;
  elapsedMs: number;
  level: "debug" | "info" | "warn" | "error";
  category: "lifecycle" | "traffic" | "capacity" | "chaos" | "circuitBreaker";
  nodeId?: string;
  message: string;
}

export interface ChaosResult {
  injectionId: string;
  nodeId: string;
  mode: FailureMode;
  status: "scheduled" | "active" | "recovered" | "cancelled";
  startedAtMs: number | null;
  endedAtMs: number | null;
  /** Null until recovery is observed; measured from injection end. */
  recoveryTimeMs: number | null;
  affectedRequests: number;
  peakErrorRate: number;
  peakP95LatencyMs: number;
}

export interface ScenarioResult {
  scenarioId: string;
  passed: boolean;
  checks: {
    latency: boolean;
    errorRate: boolean;
    throughput: boolean;
    cost: boolean;
  };
  finalSnapshot: SimMetricSnapshot;
  /** Verdict evidence across the entire observation window, not the final tick. */
  observation?: {
    generatedRequests: number;
    completedRequests: number;
    failedRequests: number;
    errorRate: number;
    latencyP95Ms: number;
    latencyP99Ms: number;
    throughputRps: number;
    /** Integral of min(offered RPS, throughput target) / window duration. */
    requiredThroughputRps: number;
    averageCostPerHour: number;
    peakCostPerHour: number;
  };
  chaosResults: ChaosResult[];
}

/** Only returned after all grader fixtures have completed; score is a percentage. */
export interface ChaosCaseResult {
  scenarioId: string;
  name: string;
  passed: boolean;
  checks: ScenarioResult["checks"] & { topology?: boolean };
  evaluatedChecks: Array<keyof ChaosCaseResult["checks"]>;
  durationMs: number;
  targets: ScenarioTargets;
  observation: NonNullable<ScenarioResult["observation"]>;
  feedback: string[];
}

export interface ChaosSuiteResult {
  cases: ChaosCaseResult[];
  passed: boolean;
  score: number;
}

/**
 * Intended synchronous, deterministic engine seam (no implementation in phase 1).
 * start/pause change status; caller's clock calls step once per scenario tick.
 * reset restores the configured seed and clears counters/failures.
 * configure replaces graph/scenario while idle or paused, then resets.
 * inject schedules a failure at/after current elapsedMs; cancelFailure ends it.
 * snapshot returns detached data; dispose releases resources.
 */
export interface SimulationEngine {
  configure(graph: GraphConfig, scenario: TestScenario): void;
  start(): void;
  pause(): void;
  reset(): void;
  step(): SimMetricSnapshot;
  inject(failure: ChaosInjection): void;
  cancelFailure(injectionId: string): void;
  snapshot(): SimMetricSnapshot;
  dispose(): void;
}

/** requestId correlates commands with ack/error; unsolicited events carry runId. */
export type SimulationWorkerCommand = { requestId: string } & (
  | { type: "configure"; graph: GraphConfig; scenario: TestScenario }
  /** Run isolated hidden fixtures; the live engine must not be running. */
  | { type: "runSuite"; graph: GraphConfig }
  | { type: "start" }
  | { type: "pause" }
  /** Wall-clock playback speed only; simulation ticks remain 100ms. */
  | { type: "setRate"; rate: number }
  | { type: "reset" }
  | { type: "step" }
  | { type: "snapshot" }
  | { type: "inject"; failure: ChaosInjection }
  | { type: "cancelFailure"; injectionId: string }
  | { type: "dispose" }
);

export type SimulationWorkerEvent =
  | { type: "ready"; protocolVersion: 1 }
  | { type: "ack"; requestId: string }
  | { type: "snapshot"; runId: string; snapshot: SimMetricSnapshot }
  | { type: "logs"; runId: string; entries: SimLogEntry[] }
  | { type: "chaos"; runId: string; result: ChaosResult }
  | { type: "completed"; runId: string; result: ScenarioResult }
  | { type: "suiteCompleted"; runId: string; results: ChaosSuiteResult }
  | {
      type: "error";
      requestId?: string;
      code: "INVALID_CONFIG" | "INVALID_STATE" | "INTERNAL_ERROR";
      message: string;
    };

/** Future Zustand store; keep Worker/engine instances outside persisted state. */
export interface LabState {
  graph: GraphConfig;
  scenario: TestScenario;
  status: SimulationStatus;
  selectedNodeId: string | null;
  snapshot: SimMetricSnapshot | null;
  history: SimMetricSnapshot[];
  logs: SimLogEntry[];
  chaosResults: ChaosResult[];
}

export interface LabActions {
  setGraph(graph: GraphConfig): void;
  updateNodeConfig(nodeId: string, patch: Partial<NodeSettings>): void;
  setScenario(scenario: TestScenario): void;
  selectNode(nodeId: string | null): void;
  /** Transport validates runId; stale run events must not mutate current state. */
  consumeWorkerEvent(event: SimulationWorkerEvent): void;
  resetResults(): void;
}
