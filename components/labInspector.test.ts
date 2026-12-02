import { describe, expect, it } from "vitest";
import type { NodeType } from "../@types/simulation";
import { createNodeSettings } from "../scenarios/lab-01-url-shortener";
import { inspectorFields, supportsSingleflight } from "./labInspector";

describe("node inspector", () => {
  const types: NodeType[] = ["client", "loadBalancer", "service", "cache", "database", "queue", "cdn", "circuitBreaker"];

  it("offers engine-used type-specific settings only to relevant nodes", () => {
    for (const type of types) {
      const fields = inspectorFields(type);
      expect(fields).toContain("capacityRps");
      expect(fields).toContain("retryCount");
      expect(fields.includes("poolSize")).toBe(type === "database");
      for (const field of ["memoryMb", "ttlSeconds", "hitRate"] as const) {
        expect(fields.includes(field)).toBe(type === "cache" || type === "cdn");
      }
      for (const field of ["circuitBreakerThreshold", "circuitBreakerResetMs"] as const) {
        expect(fields.includes(field)).toBe(type === "circuitBreaker");
      }
      expect(supportsSingleflight(type)).toBe(["service", "cache", "cdn"].includes(type));
    }
  });

  it("preserves hidden settings when an exposed setting is edited", () => {
    const saved = createNodeSettings("service", { poolSize: 321, ttlSeconds: 42, singleflight: true });
    const edited = createNodeSettings("service", { ...saved, capacityRps: 500 });
    expect(edited).toMatchObject({ capacityRps: 500, poolSize: 321, ttlSeconds: 42, singleflight: true });
  });
});
