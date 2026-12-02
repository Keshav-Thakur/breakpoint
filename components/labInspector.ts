import type { NodeType } from "../@types/simulation";
import { NODE_SETTING_LIMITS } from "../scenarios/lab-01-url-shortener";

type NumericSetting = keyof typeof NODE_SETTING_LIMITS;

export const SETTING_LABELS: Record<NumericSetting, string> = {
  replicas: "Replicas",
  capacityRps: "Capacity per replica (req/s)",
  latencyMs: "Base latency (ms)",
  timeoutMs: "Timeout (ms)",
  errorRate: "Error probability (0–1)",
  poolSize: "Connection pool per replica",
  memoryMb: "Cache memory per replica (MB)",
  ttlSeconds: "Cache TTL (seconds)",
  hitRate: "Resident entry hit probability (0–1)",
  maxQueueDepth: "Maximum queue depth",
  retryCount: "Retry count",
  circuitBreakerThreshold: "Failure ratio threshold (0–1)",
  circuitBreakerResetMs: "Circuit reset delay (ms)",
  costPerHour: "Cost per replica ($/hour)",
  costPerMillionRequests: "Cost per million incoming requests ($)",
};

const common: NumericSetting[] = [
  "replicas", "capacityRps", "latencyMs", "timeoutMs", "errorRate",
  "maxQueueDepth", "retryCount", "costPerHour", "costPerMillionRequests",
];
const specific: Partial<Record<NodeType, NumericSetting[]>> = {
  database: ["poolSize"],
  cache: ["memoryMb", "ttlSeconds", "hitRate"],
  cdn: ["memoryMb", "ttlSeconds", "hitRate"],
  circuitBreaker: ["circuitBreakerThreshold", "circuitBreakerResetMs"],
};

export function inspectorFields(type: NodeType): NumericSetting[] {
  return [...common, ...(specific[type] ?? [])];
}

export function supportsSingleflight(type: NodeType): boolean {
  return type === "service" || type === "cache" || type === "cdn";
}
