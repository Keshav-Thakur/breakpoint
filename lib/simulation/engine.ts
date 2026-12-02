import type {
  ChaosInjection, ChaosResult, EdgeConfig, GraphConfig, NodeConfig, NodeMetrics,
  ScenarioResult, SimLogEntry, SimMetricSnapshot, SimulationEngine, SimulationWorkerEvent,
  TestScenario,
} from "../../@types/simulation";
import { NODE_DEFAULTS, NODE_SETTING_LIMITS } from "../../scenarios/lab-01-url-shortener";

const MAX_SIMULATION_WORK_UNITS = 2_000_000;

export class SimulationError extends Error {
  constructor(public readonly code: "INVALID_CONFIG" | "INVALID_STATE", message: string) {
    super(message);
    this.name = "SimulationError";
  }
}
function requireConfig(ok: unknown, message: string): asserts ok {
  if (!ok) throw new SimulationError("INVALID_CONFIG", message);
}
function range(value: number, min: number, max: number, label: string, integer = false) {
  requireConfig(Number.isFinite(value) && value >= min && value <= max &&
    (!integer || Number.isInteger(value)), `${label} must be ${integer ? "an integer " : ""}in [${min}, ${max}]`);
}
const copy = <T>(value: T): T => structuredClone(value);
const percentile = (values: number[], p: number) =>
  values.length ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] : 0;

function validateFailure(f: ChaosInjection, graph: GraphConfig, duration: number) {
  requireConfig(f && typeof f.id === "string" && f.id.length > 0, "Failure requires an id");
  requireConfig(graph.nodes.some(n => n.id === f.nodeId), `Unknown failure node ${f.nodeId}`);
  requireConfig(["offline", "latency", "errorRate", "cpuPressure", "memoryPressure", "packetLoss", "cacheFlush", "loadSpike"].includes(f.mode), "Unknown failure mode");
  range(f.magnitude, 0, f.mode === "loadSpike" ? 100_000 : 1, "Failure magnitude");
  range(f.startAtMs, 0, duration - 1, "Failure start");
  range(f.durationMs, 1, 3_600_000, "Failure duration");
  if (f.mode === "cacheFlush") requireConfig(graph.nodes.some(n => n.id === f.nodeId && ["cache", "cdn"].includes(n.type)), "cacheFlush requires a cache/CDN");
  if (f.mode === "loadSpike") requireConfig(graph.nodes.some(n => n.id === f.nodeId && n.type === "client"), "loadSpike requires a client");
}

function validateWorkBudget(
  graph: GraphConfig,
  scenario: TestScenario,
  failures: ChaosInjection[],
  elapsedMs = 0,
  alreadyGenerated = 0,
) {
  const remainingTicks = (scenario.durationMs - elapsedMs) / 100;
  const peakSpike = failures.reduce((peak, failure) =>
    failure.mode === "loadSpike" && failure.startAtMs + failure.durationMs > elapsedMs
      ? Math.max(peak, failure.magnitude)
      : peak, 0);
  const peakRps = scenario.load.requestsPerSecond * (1 + peakSpike);
  const projectedRequests = alreadyGenerated + Math.ceil(peakRps / 10) * remainingTicks;
  const retryWork = graph.nodes.reduce((sum, node) => sum + node.config.retryCount, 0);
  const workPerRequest = graph.nodes.length + graph.edges.length + retryWork;
  const workPerTick = graph.nodes.length + graph.edges.length + failures.length;
  const estimatedWork = projectedRequests * workPerRequest +
    scenario.durationMs / 100 * workPerTick;
  requireConfig(
    Number.isFinite(estimatedWork) && estimatedWork <= MAX_SIMULATION_WORK_UNITS,
    `Estimated local simulation work is ${Math.ceil(estimatedWork).toLocaleString()} units, above the ${MAX_SIMULATION_WORK_UNITS.toLocaleString()}-unit v1 limit (peak ${peakRps.toLocaleString()} RPS; ${graph.nodes.length} nodes, ${graph.edges.length} edges, ${retryWork} configured retries across the graph). Reduce peak traffic, duration, graph size, or retries.`,
  );
}

export function validateConfiguration(graph: GraphConfig, scenario: TestScenario) {
  requireConfig(graph && scenario && graph.version === 1, "Expected graph version 1 and scenario");
  requireConfig(scenario.load && scenario.targets, "Scenario requires load and targets");
  requireConfig(Array.isArray(graph.nodes) && graph.nodes.length > 0 && graph.nodes.length <= 100, "Graph must contain 1–100 nodes");
  requireConfig(Array.isArray(graph.edges) && graph.edges.length <= 500, "Graph supports at most 500 edges");
  const ids = new Set<string>();
  for (const n of graph.nodes) {
    requireConfig(n && typeof n.id === "string" && n.id.length > 0 && !ids.has(n.id), "Node IDs must be unique and nonempty");
    ids.add(n.id);
    requireConfig(Object.hasOwn(NODE_DEFAULTS, n.type), `Unknown node type ${n.type}`);
    requireConfig(n.config && typeof n.config.singleflight === "boolean", "singleflight must be boolean");
    requireConfig(n.config.loadBalancingStrategy === undefined || n.config.loadBalancingStrategy === "roundRobin", "Unknown load balancing strategy");
    for (const [key, limit] of Object.entries(NODE_SETTING_LIMITS)) {
      range(n.config[key as keyof typeof NODE_SETTING_LIMITS], limit.min, limit.max, `${n.id}.${key}`, limit.integer);
    }
  }
  requireConfig(graph.nodes.some(n => n.type === "client"), "Graph requires a client");
  const edgeIds = new Set<string>();
  for (const e of graph.edges) {
    requireConfig(e && typeof e.id === "string" && e.id.length > 0 && !edgeIds.has(e.id), "Edge IDs must be unique and nonempty");
    edgeIds.add(e.id);
    requireConfig(ids.has(e.source) && ids.has(e.target), `Dangling edge ${e.id}`);
    requireConfig(typeof e.enabled === "boolean", "Edge enabled must be boolean");
    range(e.weight, 0, 1_000, "Edge weight");
    range(e.latencyMs, 0, 60_000, "Edge latency");
    range(e.packetLoss, 0, 1, "Edge packet loss");
  }
  const active = new Set<string>(), visited = new Set<string>();
  const visit = (id: string) => {
    requireConfig(!active.has(id), "Cyclic graphs are unsupported");
    if (visited.has(id)) return;
    active.add(id);
    for (const e of graph.edges.filter(e => e.source === id)) visit(e.target);
    active.delete(id);
    visited.add(id);
  };
  graph.nodes.forEach(n => visit(n.id));
  range(scenario.tickMs, 100, 100, "tickMs");
  range(scenario.durationMs, 100, 3_600_000, "durationMs", true);
  requireConfig(scenario.durationMs % 100 === 0, "durationMs must be a multiple of 100ms");
  range(scenario.seed, 0, 0xffff_ffff, "seed", true);
  range(scenario.load.requestsPerSecond, 0, 100_000, "requestsPerSecond");
  range(scenario.load.readRatio, 0, 1, "readRatio");
  range(scenario.load.hotKeyRatio, 0, 1, "hotKeyRatio");
  range(scenario.load.keyCardinality ?? 100_000, 1, 1_000_000, "keyCardinality", true);
  range(scenario.load.hotKeyCount ?? 1, 1, scenario.load.keyCardinality ?? 100_000, "hotKeyCount", true);
  range(scenario.load.cacheEntrySizeBytes ?? 65_536, 1, 1_099_511_627_776, "cacheEntrySizeBytes", true);
  range(scenario.load.rampUpMs, 0, scenario.durationMs, "rampUpMs");
  range(scenario.targets.maxP95LatencyMs, 1, 120_000, "Latency target");
  if (scenario.targets.maxP99LatencyMs !== undefined) range(scenario.targets.maxP99LatencyMs, 1, 120_000, "p99 target");
  range(scenario.targets.maxErrorRate, 0, 1, "Error target");
  range(scenario.targets.minThroughputRps, 0, 100_000, "Throughput target");
  range(scenario.targets.maxCostPerHour, 0, 1_000_000, "Cost target");
  requireConfig(Array.isArray(scenario.failures) && scenario.failures.length <= 100, "At most 100 failures are supported");
  const failures = new Set<string>();
  for (const f of scenario.failures) {
    validateFailure(f, graph, scenario.durationMs);
    if (f.mode === "loadSpike") range(scenario.load.requestsPerSecond * (1 + f.magnitude), 0, 100_000, "Peak requestsPerSecond");
    requireConfig(!failures.has(f.id), "Failure IDs must be unique");
    failures.add(f.id);
  }
  validateWorkBudget(graph, scenario, scenario.failures);
}

type Outcome = { ok: boolean; dropped: boolean };
type Modes = Partial<Record<ChaosInjection["mode"], number>>;
interface Job {
  node: NodeConfig;
  entered: number;
  deadline: number;
  read: boolean;
  key: number;
  balanced: boolean;
  coalesce: boolean;
  alive: () => boolean;
  reply: (result: Outcome) => void;
  done: boolean;
  started: boolean;
  replica: number;
  retryAttempt: number;
}
interface Lane { queue: Job[]; active: number; nextStart: number; wakeAt: number }
interface Flight { waiters: ((result: Outcome) => void)[]; active: boolean }
interface Runtime {
  cache: Map<number, number>;
  flights: Map<number, Flight>;
  lanes: Lane[];
  jobs: Set<Job>;
  cursor: number;
  routeCursor: number;
  epoch: number;
  completed: number;
  failed: number;
  dropped: number;
  circuitUntil: number;
  circuitWindow: { at: number; ok: boolean }[];
  poolActive: number;
  poolMeasuredAt: number;
}
interface TickStats {
  incoming: number; good: number; bad: number; dropped: number; hits: number;
  busy: number; poolBusy: number; replicas: number; latency: number[];
}
interface Event { at: number; order: number; run: () => void }

/** Event-driven, seeded simulation. The worker alone supplies the 100ms clock. */
export class DeterministicSimulationEngine implements SimulationEngine {
  private graph!: GraphConfig;
  private scenario!: TestScenario;
  private disposed = false;
  private configured = false;
  private randomState = 1;
  private generation = 0;
  private remainder = 0;
  private runtime = new Map<string, Runtime>();
  private nodes = new Map<string, NodeConfig>();
  private outgoing = new Map<string, EdgeConfig[]>();
  private failures: ChaosInjection[] = [];
  private results = new Map<string, ChaosResult>();
  private cancelled = new Set<string>();
  private events: SimulationWorkerEvent[] = [];
  private logIndex = 0;
  private current!: SimMetricSnapshot;
  private clock = 0;
  private heap: Event[] = [];
  private eventOrder = 0;
  private severity = new Map<string, Modes>();
  private stats = new Map<string, TickStats>();
  private edgeCounts = new Map<string, number>();
  private edgeDrops = new Map<string, number>();
  private pending = new Map<number, (outcome: Outcome) => void>();
  private offered = 0;
  private requiredCompletions = 0;
  private peakCost = 0;
  private histogram = new Map<number, number>();
  private rootLatencies: number[] = [];
  private rootGood = 0;
  private rootBad = 0;
  private rootDropped = 0;
  private hotCdf: number[] = [];

  constructor(graph?: GraphConfig, scenario?: TestScenario) {
    if (graph && scenario) this.configure(graph, scenario);
  }
  private assertReady() {
    if (this.disposed || !this.configured) throw new SimulationError("INVALID_STATE", this.disposed ? "Engine disposed" : "Configure the engine first");
  }
  private random() {
    this.randomState = (this.randomState + 0x6d2b79f5) >>> 0;
    let t = this.randomState;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  }
  private at(at: number, run: () => void) {
    const event = { at: Math.max(at, this.clock), order: ++this.eventOrder, run };
    const h = this.heap;
    h.push(event);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.before(h[i], h[p])) break;
      [h[i], h[p]] = [h[p], h[i]];
      i = p;
    }
  }
  private before(a: Event, b: Event) { return a.at < b.at || a.at === b.at && a.order < b.order; }
  private advance(end: number) {
    const h = this.heap;
    while (h.length && h[0].at <= end) {
      const event = h[0], tail = h.pop()!;
      if (h.length) {
        h[0] = tail;
        let i = 0;
        for (;;) {
          let child = i * 2 + 1;
          if (child >= h.length) break;
          if (child + 1 < h.length && this.before(h[child + 1], h[child])) child++;
          if (!this.before(h[child], h[i])) break;
          [h[i], h[child]] = [h[child], h[i]];
          i = child;
        }
      }
      this.clock = event.at;
      event.run();
    }
    this.clock = end;
  }
  private emitEvent(event: SimulationWorkerEvent) {
    if (event.type === "chaos") {
      const pending = this.events.findIndex(e => e.type === "chaos" && e.result.injectionId === event.result.injectionId);
      if (pending >= 0) this.events.splice(pending, 1);
    }
    this.events.push(event);
    if (this.events.length > 500) this.events.splice(0, this.events.length - 500);
  }
  private log(level: SimLogEntry["level"], category: SimLogEntry["category"], message: string, nodeId?: string) {
    const entry: SimLogEntry = { id: `${this.current.runId}:${++this.logIndex}`, runId: this.current.runId, elapsedMs: this.current.elapsedMs, level, category, message, ...(nodeId ? { nodeId } : {}) };
    this.emitEvent({ type: "logs", runId: this.current.runId, entries: [entry] });
  }
  configure(graph: GraphConfig, scenario: TestScenario) {
    if (this.disposed || (this.configured && !["idle", "paused"].includes(this.current.status))) throw new SimulationError("INVALID_STATE", "Configure only while idle or paused");
    validateConfiguration(graph, scenario);
    this.graph = copy(graph);
    this.scenario = copy(scenario);
    this.configured = true;
    this.reset();
  }
  reset() {
    this.assertReady();
    this.randomState = this.scenario.seed;
    this.remainder = this.clock = this.eventOrder = this.offered = this.requiredCompletions = this.peakCost = 0;
    this.events = [];
    this.heap = [];
    this.pending.clear();
    this.histogram.clear();
    this.severity.clear();
    this.logIndex = 0;
    this.nodes = new Map(this.graph.nodes.map(n => [n.id, n]));
    this.outgoing = new Map(this.graph.nodes.map(n => [n.id, this.graph.edges.filter(e => e.source === n.id && e.enabled && e.weight > 0)]));
    this.runtime = new Map(this.graph.nodes.map(n => [n.id, {
      cache: new Map(), flights: new Map(), lanes: Array.from({ length: n.config.replicas }, () => ({
        queue: [], active: 0, nextStart: -Math.max(100, 1_000 / n.config.capacityRps), wakeAt: Infinity,
      })),
      jobs: new Set(), cursor: 0, routeCursor: 0, epoch: 0, completed: 0, failed: 0, dropped: 0, circuitUntil: 0,
      circuitWindow: [],
      poolActive: 0, poolMeasuredAt: 0,
    }]));
    this.hotCdf = [];
    let sum = 0;
    for (let i = 1; i <= (this.scenario.load.hotKeyCount ?? 1); i++) this.hotCdf.push(sum += 1 / i);
    this.hotCdf = this.hotCdf.map(x => x / sum);
    this.failures = copy(this.scenario.failures);
    this.results.clear();
    this.cancelled.clear();
    this.current = {
      runId: `${this.graph.id}:${this.scenario.seed}:${++this.generation}`,
      tick: 0, elapsedMs: 0, status: "idle", incomingRps: 0, throughputRps: 0,
      completedRequests: 0, failedRequests: 0, droppedRequests: 0, errorRate: 0,
      latencyP50Ms: 0, latencyP90Ms: 0, latencyP95Ms: 0, latencyP99Ms: 0,
      estimatedCostPerHour: 0, totalCost: 0, nodes: {}, edges: {}, activeFailureIds: [],
      generatedRequests: 0, inFlightRequests: 0,
    };
    for (const f of this.failures) this.schedule(f);
    this.log("info", "lifecycle", "Reset: deterministic seed restored; caches are cold");
  }
  start() {
    this.assertReady();
    if (this.current.status === "completed") throw new SimulationError("INVALID_STATE", "Reset before restarting a completed run");
    this.current.status = "running";
  }
  pause() { this.assertReady(); if (this.current.status === "running") this.current.status = "paused"; }
  snapshot() { this.assertReady(); return copy(this.current); }
  drainEvents(): SimulationWorkerEvent[] { this.assertReady(); return this.events.splice(0); }
  private schedule(f: ChaosInjection) {
    const result: ChaosResult = { injectionId: f.id, nodeId: f.nodeId, mode: f.mode, status: "scheduled", startedAtMs: null, endedAtMs: null, recoveryTimeMs: null, affectedRequests: 0, peakErrorRate: 0, peakP95LatencyMs: 0 };
    this.results.set(f.id, result);
    this.emitEvent({ type: "chaos", runId: this.current.runId, result: copy(result) });
  }
  inject(failure: ChaosInjection) {
    this.assertReady();
    if (this.current.status === "completed") throw new SimulationError("INVALID_STATE", "Run already completed");
    validateFailure(failure, this.graph, this.scenario.durationMs);
    if (failure.mode === "loadSpike") range(this.scenario.load.requestsPerSecond * (1 + failure.magnitude), 0, 100_000, "Peak requestsPerSecond");
    requireConfig(failure.startAtMs >= this.current.elapsedMs, "Cannot inject into the past");
    requireConfig(this.failures.length < 100 && !this.results.has(failure.id), "Failure IDs must be unique; at most 100 injections per run");
    validateWorkBudget(this.graph, this.scenario, [...this.failures, failure], this.current.elapsedMs, this.offered);
    this.failures.push(copy(failure));
    this.schedule(failure);
  }
  cancelFailure(id: string) {
    this.assertReady();
    const result = this.results.get(id);
    requireConfig(result, `Unknown failure ${id}`);
    this.cancelled.add(id);
    result.status = "cancelled";
    result.endedAtMs = this.current.elapsedMs;
    this.emitEvent({ type: "chaos", runId: this.current.runId, result: copy(result) });
  }
  dispose() {
    this.disposed = true;
    this.runtime.clear();
    this.pending.clear();
    this.heap = [];
    this.events = [];
  }
  private cacheLimit(node: NodeConfig) {
    return Math.floor(node.config.memoryMb * node.config.replicas * 1_048_576 *
      (1 - (this.severity.get(node.id)?.memoryPressure ?? 0)) / (this.scenario.load.cacheEntrySizeBytes ?? 65_536));
  }
  private clearCache(node: NodeConfig) {
    const state = this.runtime.get(node.id)!;
    state.cache.clear();
    state.epoch++;
    for (const flight of state.flights.values()) {
      flight.active = false;
      flight.waiters.forEach(reply => reply({ ok: false, dropped: false }));
    }
    state.flights.clear();
  }
  private key() {
    const load = this.scenario.load, cardinality = load.keyCardinality ?? 100_000;
    const hot = load.hotKeyCount ?? 1;
    if (this.random() < load.hotKeyRatio) {
      const u = this.random();
      let lo = 0, hi = this.hotCdf.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (u <= this.hotCdf[mid]) hi = mid; else lo = mid + 1;
      }
      return lo;
    }
    const offset = load.hotKeyRatio > 0 && hot < cardinality ? hot : 0;
    return offset + Math.floor(this.random() * (cardinality - offset));
  }
  private settle(job: Job, outcome: Outcome) {
    if (job.done) return;
    job.done = true;
    const state = this.runtime.get(job.node.id)!, stats = this.stats.get(job.node.id)!;
    state.jobs.delete(job);
    if (outcome.ok) { state.completed++; stats.good++; }
    else { state.failed++; stats.bad++; }
    if (outcome.dropped) { state.dropped++; stats.dropped++; }
    stats.latency.push(this.clock - job.entered);
    if (job.node.type === "circuitBreaker") {
      if (state.circuitUntil <= this.clock) {
        state.circuitWindow = state.circuitWindow.filter((sample) => sample.at > this.clock - 1_000);
        state.circuitWindow.push({ at: this.clock, ok: outcome.ok });
        const failures = state.circuitWindow.filter((sample) => !sample.ok).length;
        const threshold = job.node.config.circuitBreakerThreshold;
        if (threshold > 0 && failures / state.circuitWindow.length >= threshold) {
          state.circuitUntil = this.clock + job.node.config.circuitBreakerResetMs;
          this.log("warn", "circuitBreaker", `Circuit opened for ${job.node.config.circuitBreakerResetMs}ms`, job.node.id);
        } else if (outcome.ok) {
          state.circuitUntil = 0;
        }
      }
    }
    job.reply(outcome);
  }
  private request(node: NodeConfig, read: boolean, key: number, balanced: boolean, coalesce: boolean,
    alive: () => boolean, reply: (result: Outcome) => void) {
    const state = this.runtime.get(node.id)!, stats = this.stats.get(node.id)!;
    stats.incoming++;
    const replicaCount = node.type === "service" && !balanced || node.type === "database" && !read ? 1 : node.config.replicas;
    stats.replicas = Math.max(stats.replicas, replicaCount);
    const replica = state.cursor++ % replicaCount;
    const job: Job = { node, entered: this.clock, deadline: this.clock + node.config.timeoutMs, read, key, balanced, coalesce, alive, reply, done: false, started: false, replica, retryAttempt: 0 };
    state.jobs.add(job);
    this.at(job.deadline, () => {
      if (!job.done) {
        this.settle(job, { ok: false, dropped: true });
        this.dispatch(node, replica);
      }
    });
    const f = this.severity.get(node.id) ?? {};
    if (!alive() || f.offline !== undefined || node.type === "circuitBreaker" && state.circuitUntil > this.clock) {
      this.settle(job, { ok: false, dropped: false });
      return;
    }
    const lane = state.lanes[replica];
    this.dispatch(node, replica);
    const queued = state.lanes.reduce((sum, l) => sum + l.queue.filter(j => !j.done).length, 0);
    const capacity = node.config.capacityRps * (1 - (f.cpuPressure ?? 0));
    const canStart = capacity > 0 && this.readyAt(lane, capacity) <= this.clock + 1e-8 &&
      (node.type !== "database" || lane.active < node.config.poolSize) && lane.queue.length === 0;
    if (!canStart && queued >= node.config.maxQueueDepth) {
      this.settle(job, { ok: false, dropped: true });
      return;
    }
    lane.queue.push(job);
    this.dispatch(node, replica);
  }
  private dispatch(node: NodeConfig, replica: number) {
    const state = this.runtime.get(node.id)!, lane = state.lanes[replica];
    for (;;) {
      while (lane.queue.length && (lane.queue[0].done || !lane.queue[0].alive())) {
        const dead = lane.queue.shift()!;
        if (!dead.done) this.settle(dead, { ok: false, dropped: true });
      }
      if (!lane.queue.length || node.type === "database" && lane.active >= node.config.poolSize) return;
      const f = this.severity.get(node.id) ?? {};
      const capacity = node.config.capacityRps * (1 - (f.cpuPressure ?? 0));
      if (!capacity) return;
      const readyAt = this.readyAt(lane, capacity);
      if (readyAt > this.clock + 1e-8) {
        if (lane.wakeAt > readyAt) {
          lane.wakeAt = readyAt;
          this.at(readyAt, () => { lane.wakeAt = Infinity; this.dispatch(node, replica); });
        }
        return;
      }
      const job = lane.queue.shift()!;
      if (this.clock >= job.deadline || f.offline !== undefined) {
        this.settle(job, { ok: false, dropped: true });
        continue;
      }
      job.started = true;
      lane.nextStart = readyAt;
      this.measurePool(node);
      lane.active++;
      state.poolActive++;
      this.stats.get(node.id)!.busy += 1_000 / capacity;
      const demandRps = this.stats.get(node.id)!.incoming * 10;
      const totalCapacity = Math.max(1, capacity * this.stats.get(node.id)!.replicas);
      const utilization = Math.min(0.98, demandRps / totalCapacity);
      const duration = node.config.latencyMs / (1 - utilization) +
        (f.latency ?? 0) * node.config.timeoutMs;
      this.at(this.clock + duration, () => {
        this.measurePool(node);
        lane.active--;
        state.poolActive--;
        if (!job.done) {
          const unavailable = !job.alive() || this.severity.get(node.id)?.offline !== undefined;
          const failed = this.random() < Math.max(node.config.errorRate, this.severity.get(node.id)?.errorRate ?? 0, this.severity.get(node.id)?.packetLoss ?? 0);
          if (failed && !unavailable && job.retryAttempt < node.config.retryCount) {
            const backoff = Math.min(1_000, Math.max(10, node.config.latencyMs) * 2 ** job.retryAttempt);
            job.retryAttempt++;
            this.at(this.clock + backoff, () => {
              if (job.done || !job.alive()) {
                if (!job.done) this.settle(job, { ok: false, dropped: true });
                return;
              }
              const queued = state.lanes.reduce((sum, item) => sum + item.queue.filter((queuedJob) => !queuedJob.done).length, 0);
              if (queued >= node.config.maxQueueDepth || this.clock >= job.deadline) {
                this.settle(job, { ok: false, dropped: true });
                return;
              }
              lane.queue.unshift(job);
              this.dispatch(node, replica);
            });
          } else if (unavailable || failed) {
            this.settle(job, { ok: false, dropped: false });
          } else this.forward(job);
        }
        this.dispatch(node, replica);
      });
    }
  }
  private readyAt(lane: Lane, capacity: number) {
    const interval = 1_000 / capacity;
    // A one-tick token bucket permits bursts without increasing sustained capacity.
    return Math.max(lane.nextStart, this.clock - Math.max(100, interval)) + interval;
  }
  private measurePool(node: NodeConfig) {
    const state = this.runtime.get(node.id)!;
    this.stats.get(node.id)!.poolBusy += (this.clock - state.poolMeasuredAt) * state.poolActive;
    state.poolMeasuredAt = this.clock;
  }
  private route(job: Job, alive: () => boolean, reply: (result: Outcome) => void) {
    const state = this.runtime.get(job.node.id)!, edges = this.outgoing.get(job.node.id)!;
    let edge: EdgeConfig | undefined;
    if (job.node.type === "loadBalancer") edge = edges[state.routeCursor++ % edges.length];
    else {
      let choice = this.random() * edges.reduce((sum, e) => sum + e.weight, 0);
      edge = edges.find(e => (choice -= e.weight) < 0);
    }
    if (!edge) { reply({ ok: false, dropped: false }); return; }
    this.edgeCounts.set(edge.id, (this.edgeCounts.get(edge.id) ?? 0) + 1);
    if (this.random() < edge.packetLoss) {
      this.edgeDrops.set(edge.id, (this.edgeDrops.get(edge.id) ?? 0) + 1);
      this.at(this.clock + edge.latencyMs, () => reply({ ok: false, dropped: true }));
      return;
    }
    this.at(this.clock + edge.latencyMs, () => {
      if (!alive()) { reply({ ok: false, dropped: true }); return; }
      this.request(this.nodes.get(edge.target)!, job.read, job.key,
        job.balanced || job.node.type === "loadBalancer",
        job.coalesce || job.node.type === "service" && job.node.config.singleflight, alive, reply);
    });
  }
  private forward(job: Job) {
    const node = job.node, state = this.runtime.get(node.id)!;
    if (node.type === "database") { this.settle(job, { ok: true, dropped: false }); return; }
    if (!["cache", "cdn"].includes(node.type)) {
      this.route(job, () => !job.done && job.alive(), outcome => this.settle(job, outcome));
      return;
    }
    if (!job.read) {
      state.cache.delete(job.key);
      this.route(job, () => !job.done && job.alive(), outcome => this.settle(job, outcome));
      return;
    }
    const expiry = state.cache.get(job.key);
    if (expiry !== undefined) {
      if (expiry <= this.clock) {
        state.cache.delete(job.key);
      } else {
        if (this.random() < node.config.hitRate) {
          state.cache.delete(job.key);
          state.cache.set(job.key, expiry);
          this.stats.get(node.id)!.hits++;
          this.settle(job, { ok: true, dropped: false });
          return;
        }
      }
    }
    const coalesce = node.config.singleflight || job.coalesce;
    const existing = coalesce ? state.flights.get(job.key) : undefined;
    if (existing) { existing.waiters.push(outcome => this.settle(job, outcome)); return; }
    const flight: Flight = { active: true, waiters: [outcome => this.settle(job, outcome)] };
    if (coalesce) state.flights.set(job.key, flight);
    const epoch = state.epoch;
    const finish = (outcome: Outcome) => {
      if (!flight.active) return;
      flight.active = false;
      if (state.flights.get(job.key) === flight) state.flights.delete(job.key);
      if (outcome.ok && epoch === state.epoch && this.cacheLimit(node) > 0 && node.config.ttlSeconds > 0) {
        state.cache.delete(job.key);
        state.cache.set(job.key, this.clock + node.config.ttlSeconds * 1_000);
        while (state.cache.size > this.cacheLimit(node)) state.cache.delete(state.cache.keys().next().value!);
      }
      flight.waiters.forEach(reply => reply(outcome));
    };
    this.at(job.deadline, () => finish({ ok: false, dropped: true }));
    this.route(job, () => flight.active, finish);
  }
  private windowPercentile(p: number) {
    const rank = Math.ceil(this.offered * p);
    let count = 0;
    for (const [latency, samples] of [...this.histogram].sort((a, b) => a[0] - b[0])) {
      count += samples;
      if (count >= rank) return latency;
    }
    return 0;
  }
  step(): SimMetricSnapshot {
    this.assertReady();
    if (this.current.status === "completed") return this.snapshot();
    const previous = this.current, start = previous.elapsedMs, end = start + 100;
    this.stats = new Map(this.graph.nodes.map(n => [n.id, {
      incoming: 0, good: 0, bad: 0, dropped: 0, hits: 0, busy: 0, poolBusy: 0,
      replicas: 1, latency: [],
    }]));
    for (const state of this.runtime.values()) state.poolMeasuredAt = start;
    this.edgeCounts.clear();
    this.edgeDrops.clear();
    this.rootGood = this.rootBad = this.rootDropped = 0;
    this.rootLatencies = [];
    this.severity.clear();
    const active: string[] = [];
    for (const f of this.failures) {
      const r = this.results.get(f.id)!;
      if (this.cancelled.has(f.id)) continue;
      if (end > f.startAtMs && start < f.startAtMs + f.durationMs) {
        active.push(f.id);
        const modes = this.severity.get(f.nodeId) ?? {};
        modes[f.mode] = Math.max(modes[f.mode] ?? 0, f.magnitude);
        this.severity.set(f.nodeId, modes);
        if (r.status === "scheduled") {
          r.status = "active";
          r.startedAtMs = Math.max(start, f.startAtMs);
          const node = this.nodes.get(f.nodeId)!;
          if (f.mode === "cacheFlush" || f.mode === "offline" && ["cache", "cdn"].includes(node.type)) this.clearCache(node);
          this.log("warn", "chaos", `${f.mode} started (${f.id})`, f.nodeId);
        }
      } else if (r.status === "active") {
        r.status = "recovered";
        r.endedAtMs = f.startAtMs + f.durationMs;
      }
    }
    for (const node of this.graph.nodes) {
      const state = this.runtime.get(node.id)!;
      for (const [key, expiry] of state.cache) if (expiry <= start) state.cache.delete(key);
      while (state.cache.size > this.cacheLimit(node)) state.cache.delete(state.cache.keys().next().value!);
      for (let replica = 0; replica < state.lanes.length; replica++) this.dispatch(node, replica);
    }
    this.advance(start);
    const ramp = this.scenario.load.rampUpMs ? Math.min(1, end / this.scenario.load.rampUpMs) : 1;
    const spike = Math.max(0, ...[...this.severity.values()].map(m => m.loadSpike ?? 0));
    const exact = this.scenario.load.requestsPerSecond * (1 + spike) * ramp / 10 + this.remainder;
    const count = Math.floor(exact);
    this.remainder = exact - count;
    this.requiredCompletions += Math.min(count, this.scenario.targets.minThroughputRps / 10);
    const clients = this.graph.nodes.filter(n => n.type === "client");
    for (let i = 0; i < count; i++) {
      const id = ++this.offered;
      const finish = (outcome: Outcome) => {
        if (!this.pending.delete(id)) return;
        if (outcome.ok) this.rootGood++; else this.rootBad++;
        if (outcome.dropped) this.rootDropped++;
        const latency = this.clock - start;
        this.rootLatencies.push(latency);
        // Millisecond ceilings never make a tail-latency target easier to pass.
        const bin = Math.ceil(latency);
        this.histogram.set(bin, (this.histogram.get(bin) ?? 0) + 1);
      };
      this.pending.set(id, finish);
      this.request(clients[i % clients.length], this.random() < this.scenario.load.readRatio, this.key(), false, false,
        () => this.pending.has(id), finish);
    }
    this.advance(end);
    const completed = end >= this.scenario.durationMs;
    if (completed) {
      for (const finish of [...this.pending.values()]) finish({ ok: false, dropped: true });
      for (const state of this.runtime.values()) {
        for (const job of [...state.jobs]) this.settle(job, { ok: false, dropped: true });
        state.flights.clear();
        for (const lane of state.lanes) lane.queue = [];
      }
      this.heap = [];
    }
    const metrics: Record<string, NodeMetrics> = {};
    for (const n of this.graph.nodes) {
      const s = this.stats.get(n.id)!, state = this.runtime.get(n.id)!, c = n.config;
      this.measurePool(n);
      const utilization = Math.min(1, Math.max(s.busy / (100 * s.replicas),
        n.type === "database" ? s.poolBusy / (100 * c.poolSize * c.replicas) : 0));
      const settled = s.good + s.bad;
      metrics[n.id] = {
        nodeId: n.id,
        health: this.severity.get(n.id)?.offline !== undefined
          ? "down"
          : utilization >= 0.95 ? "overloaded" : utilization >= 0.7 ? "degraded" : "healthy",
        incomingRps: s.incoming * 10, throughputRps: s.good * 10, completedRequests: state.completed,
        failedRequests: state.failed, droppedRequests: state.dropped,
        latencyP50Ms: percentile(s.latency, 0.5), latencyP90Ms: percentile(s.latency, 0.9),
        latencyP95Ms: percentile(s.latency, 0.95), latencyP99Ms: percentile(s.latency, 0.99),
        errorRate: settled ? s.bad / settled : 0, utilization,
        memoryUsedMb: state.cache.size * (this.scenario.load.cacheEntrySizeBytes ?? 65_536) / 1_048_576,
        activeConnections: n.type === "database" ? state.lanes.reduce((sum, lane) => sum + lane.active, 0) : 0,
        queueDepth: state.lanes.reduce((sum, lane) => sum + lane.queue.filter(j => !j.done).length, 0),
        cacheHitRate: s.incoming ? s.hits / s.incoming : 0,
        circuitState: state.circuitUntil > end ? "open" : state.circuitUntil ? "halfOpen" : "closed",
        estimatedCostPerHour: c.costPerHour * c.replicas + c.costPerMillionRequests * s.incoming * 36_000 / 1_000_000,
      };
    }
    const cost = Object.values(metrics).reduce((sum, m) => sum + m.estimatedCostPerHour, 0);
    this.peakCost = Math.max(this.peakCost, cost);
    const settled = this.rootGood + this.rootBad;
    this.current = {
      runId: previous.runId, tick: previous.tick + 1, elapsedMs: end, status: completed ? "completed" : previous.status,
      incomingRps: count * 10, throughputRps: this.rootGood * 10,
      completedRequests: previous.completedRequests + this.rootGood, failedRequests: previous.failedRequests + this.rootBad,
      droppedRequests: previous.droppedRequests + this.rootDropped,
      errorRate: settled ? this.rootBad / settled : 0,
      latencyP50Ms: percentile(this.rootLatencies, 0.5), latencyP90Ms: percentile(this.rootLatencies, 0.9),
      latencyP95Ms: percentile(this.rootLatencies, 0.95), latencyP99Ms: percentile(this.rootLatencies, 0.99),
      estimatedCostPerHour: cost, totalCost: previous.totalCost + cost / 36_000,
      nodes: metrics, edges: Object.fromEntries(this.graph.edges.map(e => [e.id, {
        edgeId: e.id, throughputRps: ((this.edgeCounts.get(e.id) ?? 0) - (this.edgeDrops.get(e.id) ?? 0)) * 10,
        droppedRequests: (previous.edges[e.id]?.droppedRequests ?? 0) + (this.edgeDrops.get(e.id) ?? 0), latencyMs: e.latencyMs,
      }])), activeFailureIds: active, generatedRequests: this.offered, inFlightRequests: this.pending.size,
    };
    for (const f of this.failures) {
      const r = this.results.get(f.id)!;
      if (active.includes(f.id)) {
        r.affectedRequests += this.stats.get(f.nodeId)!.incoming;
        r.peakErrorRate = Math.max(r.peakErrorRate, this.current.errorRate);
        r.peakP95LatencyMs = Math.max(r.peakP95LatencyMs, this.current.latencyP95Ms);
      }
      const t = this.scenario.targets;
      if (r.endedAtMs !== null && r.recoveryTimeMs === null && this.current.errorRate <= t.maxErrorRate &&
        (t.maxP99LatencyMs !== undefined ? this.current.latencyP99Ms <= t.maxP99LatencyMs : this.current.latencyP95Ms <= t.maxP95LatencyMs) &&
        this.current.throughputRps >= Math.min(t.minThroughputRps, this.current.incomingRps)) r.recoveryTimeMs = end - r.endedAtMs;
      this.emitEvent({ type: "chaos", runId: previous.runId, result: copy(r) });
    }
    if (completed) {
      const t = this.scenario.targets;
      const observation = {
        generatedRequests: this.offered, completedRequests: this.current.completedRequests, failedRequests: this.current.failedRequests,
        errorRate: this.offered ? this.current.failedRequests / this.offered : 0,
        latencyP95Ms: this.windowPercentile(0.95), latencyP99Ms: this.windowPercentile(0.99),
        throughputRps: this.current.completedRequests * 1_000 / end,
        requiredThroughputRps: this.requiredCompletions * 1_000 / end,
        averageCostPerHour: this.current.totalCost * 3_600_000 / end,
        peakCostPerHour: this.peakCost,
      };
      const checks = {
        latency: t.maxP99LatencyMs !== undefined ? observation.latencyP99Ms <= t.maxP99LatencyMs : observation.latencyP95Ms <= t.maxP95LatencyMs,
        errorRate: observation.errorRate <= t.maxErrorRate,
        throughput: this.current.completedRequests + 1e-8 >= this.requiredCompletions,
        cost: observation.peakCostPerHour <= t.maxCostPerHour,
      };
      const result: ScenarioResult = { scenarioId: this.scenario.id, passed: Object.values(checks).every(Boolean), checks, observation, finalSnapshot: this.snapshot(), chaosResults: copy([...this.results.values()]) };
      this.log("info", "lifecycle", `Run completed: ${result.passed ? "PASS" : "FAIL"}`);
      this.emitEvent({ type: "completed", runId: previous.runId, result });
    }
    return this.snapshot();
  }
}

export const createSimulationEngine = (graph?: GraphConfig, scenario?: TestScenario) =>
  new DeterministicSimulationEngine(graph, scenario);
