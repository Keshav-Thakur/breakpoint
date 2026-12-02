import { kafkaLabs } from "./catalog";

export type LabId = "partition-skew" | "consumer-lag" | "rebalancing" | "acknowledgments";
export type Settings = Record<string, number>;
type Control = { key: string; label: string; min: number; max: number; step: number; suffix?: string; help: string; options?: { value: number; label: string }[] };
type Metric = { label: string; value: string; detail: string };
export type Result = { passed: boolean; verdict: string; metrics: Metric[]; rows: { label: string; value: string }[]; explanation: string };
export type Lab = { id: LabId; objective: string; assumptions: string[]; controls: Control[]; initial: Settings };

export const labs: Lab[] = [
  {
    id: "partition-skew",
    objective: "Accept all 3,600 records/s without any partition exceeding 1,000 records/s.",
    assumptions: [
      "One hot key always maps to one partition; the remaining traffic is spread evenly over the other partitions. Splitting a hot key can sacrifice per-key ordering.",
      "Every partition has a fixed 1,000 records/s write budget. There are no broker, network, batching, or replication bottlenecks.",
    ],
    initial: { partitions: 4, hotShare: 55 },
    controls: [
      { key: "partitions", label: "Partitions", min: 2, max: 12, step: 1, help: "Increasing partitions spreads only the non-hot traffic in this model." },
      { key: "hotShare", label: "Traffic on hottest key", min: 10, max: 90, step: 5, suffix: "%", help: "Imagine changing the key distribution, not moving one key between partitions." },
    ],
  },
  {
    id: "consumer-lag",
    objective: "Keep total lag at or below its starting 12,000 records after 60 seconds.",
    assumptions: [
      "Six equally loaded partitions each receive 600 records/s and begin with 2,000 records of lag. Partitions are assigned round-robin.",
      "Each consumer processes up to its configured budget, shared equally among assigned partitions. Extra consumers are idle; no rebalance or processing variability is modeled.",
    ],
    initial: { consumers: 2, capacity: 1000 },
    controls: [
      { key: "consumers", label: "Consumers in group", min: 1, max: 10, step: 1, help: "A partition has at most one consumer in a group." },
      { key: "capacity", label: "Capacity per consumer", min: 400, max: 1400, step: 100, suffix: " records/s", help: "This budget is shared among partitions assigned to that consumer." },
    ],
  },
  {
    id: "rebalancing",
    objective: "Keep peak group lag at or below 15,000 records and finish below 1,000 records.",
    assumptions: [
      "Six partitions each receive 600 records/s; each consumer has 1,000 records/s shared equally across its assigned partitions. Initially there is no lag.",
      "For six membership events, 90 seconds apart, the eager model pauses every partition; the cooperative model pauses just one. This is a deliberately simplified comparison, not a Kafka protocol trace.",
      "Assignments stay balanced after each pause; joins, revocations, coordinator timing, and uneven partition traffic are not modeled.",
    ],
    initial: { consumers: 6, strategy: 0, duration: 15 },
    controls: [
      { key: "consumers", label: "Consumers in group", min: 1, max: 6, step: 1, help: "More consumers leave more processing headroom after a pause." },
      { key: "strategy", label: "Pause model", min: 0, max: 1, step: 1, options: [{ value: 0, label: "Eager: all partitions" }, { value: 1, label: "Cooperative: one partition" }], help: "The cooperative setting models a single partition moving per event." },
      { key: "duration", label: "Pause per event", min: 3, max: 30, step: 3, suffix: " seconds", help: "Each event starts every 90 seconds, starting at second 90." },
    ],
  },
  {
    id: "acknowledgments",
    objective: "Accept the write and retain it after the leader fails.",
    assumptions: [
      "A topic has three replicas. The configured in-sync replica count (ISR) includes the leader and is fixed before the write; min.insync.replicas is enforced only for acks=all.",
      "The leader fails immediately after acknowledgment. For this illustrative worst case, acks=1 has not replicated yet; acks=all has reached every current ISR member. Unclean leader election is disabled.",
      "This is not a durability guarantee: disk persistence, retries, producer idempotence, changing ISR and other failures are omitted.",
    ],
    initial: { acks: 0, isr: 2, minIsr: 2 },
    controls: [
      { key: "acks", label: "Producer acknowledgment", min: 0, max: 1, step: 1, options: [{ value: 0, label: "acks=1 (leader)" }, { value: 1, label: "acks=all (current ISR)" }], help: "An acknowledgment is not itself a guarantee against every failure." },
      { key: "isr", label: "In-sync replicas, including leader", min: 1, max: 3, step: 1, help: "Other replicas are assumed out of sync for this write." },
      { key: "minIsr", label: "Minimum in-sync replicas", min: 1, max: 3, step: 1, help: "With acks=all, writes are rejected if ISR is smaller than this threshold." },
    ],
  },
];

export function getKafkaLab(id: string): Lab | undefined {
  return labs.find((lab) => lab.id === id);
}

// Normalize all input, including programmatic callers, to the displayed controls.
export function normalizeSettings(lab: Lab, settings: Settings): Settings {
  return Object.fromEntries(lab.controls.map((control) => {
    const raw = settings[control.key];
    const value = Number.isFinite(raw) ? raw : lab.initial[control.key];
    const bounded = Math.max(control.min, Math.min(control.max, value));
    return [control.key, control.min + Math.round((bounded - control.min) / control.step) * control.step];
  }));
}

const format = (value: number) => Math.round(value).toLocaleString("en-US");

export function simulate(id: LabId, input: Settings): Result {
  const lab = getKafkaLab(id);
  if (!lab) throw new Error(`Unknown Kafka lab: ${id}`);
  const s = normalizeSettings(lab, input);
  if (id === "partition-skew") {
    const rates = Array.from({ length: s.partitions }, (_, i) => i === 0 ? 3600 * s.hotShare / 100 : 3600 * (1 - s.hotShare / 100) / (s.partitions - 1));
    const accepted = rates.reduce((sum, rate) => sum + Math.min(rate, 1000), 0);
    const passed = rates.every((rate) => rate <= 1000 + 1e-9);
    return {
      passed, verdict: passed ? "All partitions fit their budget." : "At least one partition is overloaded.",
      metrics: [
        { label: "Incoming", value: "3,600 records/s", detail: "Fixed producer demand" },
        { label: "Accepted", value: `${format(accepted)} records/s`, detail: "Excess demand is throttled" },
        { label: "Busiest partition", value: `${format(Math.max(...rates))} records/s`, detail: "Budget: 1,000 records/s" },
      ],
      rows: rates.map((rate, i) => ({ label: `Partition ${i}${i === 0 ? " · hot key" : ""}`, value: `${format(rate)} in / ${format(Math.min(rate, 1000))} accepted records/s` })),
      explanation: "Adding partitions does not split a single key. Check both the hot partition and the remaining partitions.",
    };
  }
  if (id === "consumer-lag") {
    const active = Math.min(s.consumers, 6);
    const assignments = Array.from({ length: active }, (_, i) => Array.from({ length: 6 }, (_, p) => p).filter((p) => p % active === i));
    const lag = assignments.flatMap((partitions) => partitions.map((p) => ({ p, lag: Math.max(0, 2000 + (600 - s.capacity / partitions.length) * 60) }))).sort((a, b) => a.p - b.p);
    const total = lag.reduce((sum, item) => sum + item.lag, 0);
    const passed = total <= 12000 + 1e-9;
    return {
      passed, verdict: passed ? "The group is keeping up over this window." : "The group is falling behind.",
      metrics: [
        { label: "Ending lag", value: `${format(total)} records`, detail: "Started at 12,000 records" },
        { label: "Active consumers", value: `${active} of ${s.consumers}`, detail: `${s.consumers - active} idle; 6 partitions` },
        { label: "Lag change", value: `${total - 12000 >= 0 ? "+" : "−"}${format(Math.abs(total - 12000))} records`, detail: "Over 60 seconds" },
      ],
      rows: lag.map(({ p, lag: value }) => ({ label: `Partition ${p} · consumer ${(p % active) + 1}`, value: `${format(value)} records lag` })),
      explanation: "A consumer can own multiple partitions, but a partition cannot be shared within one group. Idle consumers add no capacity.",
    };
  }
  if (id === "rebalancing") {
    const lag = Array<number>(6).fill(0);
    let peak = 0;
    for (let second = 0; second < 600; second++) {
      const event = Math.floor(second / 90);
      const paused = event >= 1 && event <= 6 && second % 90 < s.duration;
      for (let p = 0; p < 6; p++) {
        const owner = p % s.consumers;
        const owned = Array.from({ length: 6 }, (_, index) => index).filter((index) => index % s.consumers === owner).length;
        const partitionPaused = paused && (s.strategy === 0 || p === (event - 1) % 6);
        lag[p] = Math.max(0, lag[p] + 600 - (partitionPaused ? 0 : 1000 / owned));
      }
      peak = Math.max(peak, lag.reduce((sum, item) => sum + item, 0));
    }
    const ending = lag.reduce((sum, item) => sum + item, 0);
    const passed = peak <= 15000 + 1e-9 && ending < 1000;
    return {
      passed, verdict: passed ? "The group stays within both lag targets." : "The group exceeds a lag target.",
      metrics: [
        { label: "Peak lag", value: `${format(peak)} records`, detail: "Target: at most 15,000" },
        { label: "Ending lag", value: `${format(ending)} records`, detail: "Target: below 1,000" },
        { label: "Events", value: "6 in 10 minutes", detail: "Every 90 seconds" },
      ],
      rows: lag.map((value, p) => ({ label: `Partition ${p} · consumer ${(p % s.consumers) + 1}`, value: `${format(value)} records ending lag` })),
      explanation: "A smaller pause can reduce the spike, but insufficient steady-state capacity can still prevent recovery.",
    };
  }
  const accepted = s.acks === 0 || s.isr >= s.minIsr;
  const survived = accepted && s.acks === 1 && s.isr >= 2;
  return {
    passed: survived, verdict: survived ? "The write is accepted and survives this failure." : accepted ? "The acknowledged write is lost in this failure case." : "The write is rejected before the failure.",
    metrics: [
      { label: "Write", value: accepted ? "Acknowledged" : "Rejected", detail: s.acks === 1 ? "acks=all checks minimum ISR" : "acks=1 does not check minimum ISR" },
      { label: "After leader failure", value: survived ? "Retained" : accepted ? "Lost" : "No acknowledged write", detail: "Under the stated failure assumptions" },
      { label: "ISR / minimum", value: `${s.isr} / ${s.minIsr}`, detail: "Three configured replicas" },
    ],
    rows: [
      { label: "Leader", value: "Fails immediately after the write attempt" },
      { label: "Other in-sync replicas", value: `${s.isr - 1} available before failure` },
      { label: "Acknowledged replicas", value: accepted ? (s.acks === 1 ? `${s.isr} in the ISR` : "Leader only in this worst case") : "None" },
    ],
    explanation: "acks=all waits for the current ISR, not necessarily every configured replica. A minimum ISR greater than one can trade availability for protection.",
  };
}

// Keep the route and metadata in lockstep.
export function getKafkaMetadata(id: string) {
  return kafkaLabs.find((item) => item.id === id);
}
