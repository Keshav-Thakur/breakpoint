import { describe, expect, it } from "vitest";
import { problems } from "./problem-catalog";

describe("problem catalog integration", () => {
  it("lists all architecture and domain labs with distinct destinations", () => {
    expect(problems.filter((problem) => problem.type === "Architecture lab")).toHaveLength(20);
    expect(problems.filter((problem) => problem.type === "Kafka lab")).toHaveLength(4);
    expect(problems.filter((problem) => problem.type === "Kubernetes lab")).toHaveLength(4);
    expect(new Set(problems.map((problem) => problem.id)).size).toBe(problems.length);
    expect(new Set(problems.map((problem) => problem.href)).size).toBe(problems.length);
    expect(problems.filter((problem) => problem.type === "Kafka lab").every((problem) =>
      problem.href.startsWith("/labs/kafka/") && problem.topics.includes("Kafka"))).toBe(true);
    expect(problems.filter((problem) => problem.type === "Kubernetes lab").every((problem) =>
      problem.href.startsWith("/labs/kubernetes/") && problem.topics.includes("Kubernetes"))).toBe(true);
  });
});
