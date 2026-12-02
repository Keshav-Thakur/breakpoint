import { NODE_DEFAULTS, NODE_SETTING_LIMITS } from "../../scenarios/lab-01-url-shortener";
import { MAX_WORKSPACE_BYTES, type WorkspaceDocument } from "./types";
import { getLab } from "../../scenarios/catalog";

export class WorkspaceError extends Error {
  constructor(public readonly code: "INVALID_DOCUMENT" | "UNSUPPORTED_VERSION" | "CORRUPT_FILE" | "CONFLICT" | "STORAGE_BUSY" | "STORAGE_ERROR", message: string) {
    super(message);
    this.name = "WorkspaceError";
  }
}

function invalid(message: string): never {
  throw new WorkspaceError("INVALID_DOCUMENT", message);
}

function object(value: unknown, name: string, required: string[], optional: string[] = []): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(`${name} must be an object.`);
  const record = value as Record<string, unknown>;
  if (required.some((key) => !Object.hasOwn(record, key)) || Object.keys(record).some((key) => !required.includes(key) && !optional.includes(key))) {
    invalid(`${name} has missing or unsupported fields.`);
  }
  return record;
}

function number(value: unknown, name: string, min: number, max: number, integer = false): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) {
    invalid(`${name} must be ${integer ? "an integer " : ""}between ${min} and ${max}.`);
  }
}

function text(value: unknown, name: string, max = 4_000): asserts value is string {
  if (typeof value !== "string" || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)) invalid(`${name} must be text of at most ${max} characters.`);
}

function id(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(value) || ["__proto__", "constructor", "prototype"].includes(value)) invalid(`${name} is not a supported identifier.`);
}

function boolean(value: unknown, name: string) {
  if (typeof value !== "boolean") invalid(`${name} must be boolean.`);
}

function array(value: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid(`${name} supports at most ${max} entries.`);
  return value;
}

function unique(ids: Set<string>, value: unknown, name: string) {
  id(value, name);
  if (ids.has(value)) invalid(`${name} must be unique.`);
  ids.add(value);
}

/** Drafts may be empty, disconnected or cyclic; run-time topology validation stays in the worker. */
export function validateWorkspace(value: unknown): asserts value is WorkspaceDocument {
  const d = object(value, "Workspace", ["schemaVersion", "revision", "graph", "scenario", "interview"]);
  if (d.schemaVersion !== 1) throw new WorkspaceError("UNSUPPORTED_VERSION", "This workspace version is unsupported. The existing file has not been changed.");
  number(d.revision, "Revision", 0, Number.MAX_SAFE_INTEGER, true);
  const graph = object(d.graph, "Graph", ["version", "id", "name", "description", "nodes", "edges"]);
  if (graph.version !== 1) invalid("Graph version must be 1.");
  id(graph.id, "Graph ID");
  text(graph.name, "Graph name", 200);
  text(graph.description, "Graph description");
  const nodeIds = new Set<string>();
  for (const raw of array(graph.nodes, "Nodes", 100)) {
    const node = object(raw, "Node", ["id", "type", "label", "position", "config"]);
    unique(nodeIds, node.id, "Node ID");
    if (typeof node.type !== "string" || !Object.hasOwn(NODE_DEFAULTS, node.type)) invalid("Unsupported node type.");
    text(node.label, "Node label", 200);
    const position = object(node.position, "Position", ["x", "y"]);
    number(position.x, "Position x", -1_000_000, 1_000_000);
    number(position.y, "Position y", -1_000_000, 1_000_000);
    const settings = object(node.config, "Node settings", [...Object.keys(NODE_SETTING_LIMITS), "singleflight"], ["loadBalancingStrategy"]);
    boolean(settings.singleflight, "Singleflight");
    if (settings.loadBalancingStrategy !== undefined && settings.loadBalancingStrategy !== "roundRobin") invalid("Unsupported load balancing strategy.");
    for (const [key, limit] of Object.entries(NODE_SETTING_LIMITS)) number(settings[key], key, limit.min, limit.max, limit.integer);
  }
  const edgeIds = new Set<string>();
  for (const raw of array(graph.edges, "Edges", 500)) {
    const edge = object(raw, "Edge", ["id", "source", "target", "enabled", "weight", "latencyMs", "packetLoss"], ["label"]);
    unique(edgeIds, edge.id, "Edge ID");
    id(edge.source, "Edge source");
    id(edge.target, "Edge target");
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) invalid("Edges must reference existing nodes.");
    if (edge.label !== undefined) text(edge.label, "Edge label", 200);
    boolean(edge.enabled, "Edge enabled");
    number(edge.weight, "Edge weight", 0, 1_000);
    number(edge.latencyMs, "Edge latency", 0, 60_000);
    number(edge.packetLoss, "Edge packet loss", 0, 1);
  }
  const s = object(d.scenario, "Scenario", ["id", "name", "description", "durationMs", "tickMs", "seed", "load", "failures", "targets"]);
  id(s.id, "Scenario ID");
  text(s.name, "Scenario name", 200);
  text(s.description, "Scenario description");
  number(s.durationMs, "Duration", 100, 3_600_000, true);
  if (s.durationMs % 100) invalid("Duration must be a multiple of 100ms.");
  number(s.tickMs, "Tick", 100, 100, true);
  number(s.seed, "Seed", 0, 0xffff_ffff, true);
  const load = object(s.load, "Load", ["requestsPerSecond", "readRatio", "rampUpMs", "hotKeyRatio"], ["keyCardinality", "hotKeyCount", "cacheEntrySizeBytes"]);
  number(load.requestsPerSecond, "RPS", 0, 100_000);
  number(load.readRatio, "Read ratio", 0, 1);
  number(load.hotKeyRatio, "Hot key ratio", 0, 1);
  number(load.rampUpMs, "Ramp", 0, s.durationMs);
  if (load.keyCardinality !== undefined) number(load.keyCardinality, "Key cardinality", 1, 1_000_000, true);
  if (load.hotKeyCount !== undefined) number(load.hotKeyCount, "Hot key count", 1, (load.keyCardinality as number | undefined) ?? 100_000, true);
  if (load.cacheEntrySizeBytes !== undefined) number(load.cacheEntrySizeBytes, "Cache entry size", 1, 1_099_511_627_776, true);
  const targets = object(s.targets, "Targets", ["maxP95LatencyMs", "maxErrorRate", "minThroughputRps", "maxCostPerHour"], ["maxP99LatencyMs"]);
  number(targets.maxP95LatencyMs, "P95 target", 1, 120_000);
  if (targets.maxP99LatencyMs !== undefined) number(targets.maxP99LatencyMs, "P99 target", 1, 120_000);
  number(targets.maxErrorRate, "Error target", 0, 1);
  number(targets.minThroughputRps, "Throughput target", 0, 100_000);
  number(targets.maxCostPerHour, "Cost target", 0, 1_000_000);
  const failureIds = new Set<string>();
  for (const raw of array(s.failures, "Failures", 100)) {
    const f = object(raw, "Failure", ["id", "nodeId", "mode", "magnitude", "startAtMs", "durationMs"]);
    unique(failureIds, f.id, "Failure ID");
    id(f.nodeId, "Failure node");
    if (!["offline", "latency", "errorRate", "cpuPressure", "memoryPressure", "packetLoss", "cacheFlush", "loadSpike"].includes(f.mode as string)) invalid("Unsupported failure mode.");
    number(f.magnitude, "Failure magnitude", 0, f.mode === "loadSpike" ? 100_000 : 1);
    number(f.startAtMs, "Failure start", 0, s.durationMs - 1);
    number(f.durationMs, "Failure duration", 1, 3_600_000);
    if (f.mode === "loadSpike" && load.requestsPerSecond * (1 + f.magnitude) > 100_000) invalid("Peak load exceeds 100,000 RPS.");
  }
  const interview = object(d.interview, "Interview", ["slug", "stage", "remainingSeconds", "requirements", "notes", "tradeoffs", "twist", "completed"]);
  if (interview.slug !== "url-shortener") invalid("Only the URL shortener interview is supported.");
  number(interview.stage, "Interview stage", 0, 3, true);
  number(interview.remainingSeconds, "Interview time", 0, 2_700, true);
  for (const key of ["requirements", "notes", "tradeoffs"]) text(interview[key], key, 20_000);
  text(interview.twist, "Twist", 4_000);
  boolean(interview.completed, "Completed");
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_WORKSPACE_BYTES) invalid("Workspace exceeds the 1 MiB size limit.");
}

export function createWorkspace(labId = "01"): WorkspaceDocument {
  const lab = getLab(labId);
  if (!lab) throw new Error(`Unknown lab: ${labId}`);
  return {
    schemaVersion: 1, revision: 0,
    graph: lab.createGraph(), scenario: lab.createScenario(),
    interview: { slug: "url-shortener", stage: 0, remainingSeconds: 2_700, requirements: "", notes: "", tradeoffs: "", twist: "", completed: false },
  };
}
