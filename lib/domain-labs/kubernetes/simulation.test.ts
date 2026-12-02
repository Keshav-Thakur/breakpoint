import { describe, expect, it } from "vitest";
import { kubernetesLabs } from "./catalog";
import { getScenario, scenarios, simulate, type LabId, type Settings } from "./simulation";

function run(id: LabId, changes: Settings = {}) {
  const scenario = getScenario(id)!;
  return simulate(id, { ...scenario.defaults, ...changes });
}

describe("Kubernetes teaching labs", () => {
  it("exports four unique server-safe catalog entries with corresponding scenarios", () => {
    expect(kubernetesLabs).toHaveLength(4);
    expect(new Set(kubernetesLabs.map((lab) => lab.id)).size).toBe(4);
    for (const lab of kubernetesLabs) {
      expect(lab.title && lab.description && lab.topics.length).toBeTruthy();
      expect(getScenario(lab.id)).toBeDefined();
    }
    expect(getScenario("unknown")).toBeUndefined();
  });

  it("starts each scenario with a failure", () => {
    for (const scenario of scenarios) expect(simulate(scenario.id, scenario.defaults).success).toBe(false);
  });

  it("places pods subject to per-node CPU and the exercise request floor", () => {
    expect(run("pod-placement").metrics[1].value).toBe("2");
    expect(run("pod-placement", { request: 500 }).success).toBe(true);
    expect(run("pod-placement", { nodeCpu: 1500 }).success).toBe(true);
    expect(run("pod-placement", { request: 100 }).success).toBe(false);
    expect(run("pod-placement", { request: 750, nodeCpu: 1500 }).metrics[1].value).toBe("0");
    expect(run("pod-placement", { request: 600, nodeCpu: 1000 }).success).toBe(false);
  });

  it("counts only ready endpoints for service capacity", () => {
    expect(run("service-capacity", { replicas: 5 }).success).toBe(true);
    expect(run("service-capacity", { replicas: 5, unready: 1 }).success).toBe(false);
    expect(run("service-capacity", { replicas: 6, unready: 1 }).success).toBe(true);
    expect(run("service-capacity", { replicas: 1, unready: 8 }).metrics[0].value).toBe("0 / 1");
  });

  it("distinguishes spread from packed placement under the same failure", () => {
    expect(run("node-failure", { replicas: 4, placement: 0 }).success).toBe(false);
    expect(run("node-failure", { replicas: 4, placement: 1 }).success).toBe(true);
    expect(run("node-failure", { replicas: 5, placement: 0 }).success).toBe(true);
    expect(run("node-failure", { replicas: 5, placement: 1 }).success).toBe(true);
    expect(run("node-failure", { replicas: 4, placement: 0 }).metrics[1].value).toBe("2");
    expect(run("node-failure", { replicas: 6, placement: 1 }).metrics[1].value).toBe("4");
    expect(run("node-failure", { replicas: 3, placement: 1 }).metrics[1].value).toBe("2");
    expect(run("node-failure", { replicas: 3, placement: 0 }).metrics[1].value).toBe("2");
  });

  it("requires readiness and a viable rollout budget, and detects availability loss", () => {
    expect(run("rolling-update", { ready: 1 }).success).toBe(true);
    expect(run("rolling-update", { ready: 1, surge: 0, unavailable: 0 }).success).toBe(false);
    expect(run("rolling-update", { ready: 1, surge: 0, unavailable: 1 }).success).toBe(true);
    expect(run("rolling-update", { ready: 0, surge: 2, unavailable: 1 }).success).toBe(false);
    const unsafe = run("rolling-update", { ready: 1, surge: 1, unavailable: 2 });
    expect(unsafe.success).toBe(false);
    expect(unsafe.metrics[2].value).toBe("1 / 3");
  });

  it("is deterministic and rejects invalid settings", () => {
    for (const scenario of scenarios) {
      const combinations = scenario.fields.reduce<Settings[]>((acc, field) =>
        acc.flatMap((settings) => field.options.map((option) => ({ ...settings, [field.key]: option.value }))), [{}]);
      for (const settings of combinations) {
        const snapshot = { ...settings };
        expect(simulate(scenario.id, settings)).toEqual(simulate(scenario.id, snapshot));
        expect(settings).toEqual(snapshot);
      }
      expect(() => simulate(scenario.id, {})).toThrow("Invalid Kubernetes lab settings");
      expect(() => simulate(scenario.id, { ...scenario.defaults, [scenario.fields[0].key]: 999 })).toThrow("Invalid Kubernetes lab settings");
    }
  });
});
