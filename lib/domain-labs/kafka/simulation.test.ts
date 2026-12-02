import { describe, expect, it } from "vitest";
import { kafkaLabs } from "./catalog";
import { getKafkaLab, labs, normalizeSettings, simulate } from "./simulation";

describe("Kafka teaching labs", () => {
  it("exports metadata for every playable route", () => {
    expect(kafkaLabs).toHaveLength(4);
    expect(new Set(kafkaLabs.map((item) => item.id)).size).toBe(4);
    for (const item of kafkaLabs) {
      expect(item.title && item.description && item.topics.length).toBeTruthy();
      expect(getKafkaLab(item.id)).toBeDefined();
    }
    expect(getKafkaLab("unknown")).toBeUndefined();
  });

  it("starts each scenario below target, deterministically and without mutating settings", () => {
    for (const lab of labs) {
      const input = { ...lab.initial };
      const first = simulate(lab.id, input);
      expect(first.passed, lab.id).toBe(false);
      expect(simulate(lab.id, input)).toEqual(first);
      expect(input).toEqual(lab.initial);
    }
  });

  it("requires the hot key itself to fit, not just more partitions", () => {
    expect(simulate("partition-skew", { partitions: 12, hotShare: 55 }).passed).toBe(false);
    expect(simulate("partition-skew", { partitions: 4, hotShare: 25 }).passed).toBe(true);
    expect(simulate("partition-skew", { partitions: 2, hotShare: 25 }).passed).toBe(false);
  });

  it("models consumer assignment, idle consumers, and capacity", () => {
    const repaired = simulate("consumer-lag", { consumers: 6, capacity: 1000 });
    expect(repaired.passed).toBe(true);
    expect(repaired.metrics[0].value).toBe("0 records");
    const extra = simulate("consumer-lag", { consumers: 10, capacity: 1000 });
    expect(extra.metrics[0]).toEqual(repaired.metrics[0]);
    expect(extra.metrics[1].detail).toContain("4 idle");
    expect(simulate("consumer-lag", { consumers: 10, capacity: 400 }).passed).toBe(false);
    expect(simulate("consumer-lag", { consumers: 4, capacity: 1000 }).passed).toBe(false);
  });

  it("balances rebalance disruption against processing headroom", () => {
    expect(simulate("rebalancing", { consumers: 6, strategy: 1, duration: 15 }).passed).toBe(true);
    expect(simulate("rebalancing", { consumers: 2, strategy: 1, duration: 3 }).passed).toBe(false);
    expect(simulate("rebalancing", { consumers: 6, strategy: 0, duration: 15 }).passed).toBe(false);
    expect(simulate("rebalancing", { consumers: 6, strategy: 0, duration: 3 }).passed).toBe(true);
  });

  it("distinguishes rejection, acknowledged loss, and surviving replicas", () => {
    expect(simulate("acknowledgments", { acks: 1, isr: 3, minIsr: 2 }).passed).toBe(true);
    expect(simulate("acknowledgments", { acks: 1, isr: 1, minIsr: 1 }).metrics[1].value).toBe("Lost");
    expect(simulate("acknowledgments", { acks: 1, isr: 1, minIsr: 2 }).metrics[0].value).toBe("Rejected");
    expect(simulate("acknowledgments", { acks: 0, isr: 1, minIsr: 3 }).metrics[0].value).toBe("Acknowledged");
    expect(simulate("acknowledgments", { acks: 0, isr: 3, minIsr: 2 }).passed).toBe(false);
  });

  it("clamps malformed settings to the control range with safe defaults", () => {
    const lab = getKafkaLab("partition-skew")!;
    expect(normalizeSettings(lab, { partitions: Infinity, hotShare: -10 })).toEqual({ partitions: 4, hotShare: 10 });
    expect(normalizeSettings(lab, { partitions: 100, hotShare: 27 })).toEqual({ partitions: 12, hotShare: 25 });
  });
});
