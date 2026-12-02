import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import KafkaLabPage from "./page";
import { kafkaLabs } from "../../../../lib/domain-labs/kafka/catalog";

vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT_FOUND"); },
}));

describe("Kafka lab route", () => {
  it("renders each exercise with controls, results, model notes and save disclosure", async () => {
    for (const lab of kafkaLabs) {
      const page = await KafkaLabPage({ params: Promise.resolve({ id: lab.id }) });
      const html = renderToStaticMarkup(page);
      expect(html).toContain(lab.title);
      expect(html).toContain("Simulated telemetry");
      expect(html).toContain("Settings are not saved");
      expect(html).toContain("cloud sync");
      expect(html).toContain("What this simulation leaves out");
      expect(html).toContain("aria-describedby");
      expect(html).toContain("TARGET NOT MET");
    }
  });

  it("rejects unknown ids", async () => {
    await expect(KafkaLabPage({ params: Promise.resolve({ id: "missing" }) })).rejects.toThrow("NOT_FOUND");
  });
});
