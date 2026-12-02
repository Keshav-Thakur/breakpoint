import { describe, expect, it } from "vitest";
import { concepts, filterConcepts, getConcept, tracks } from "./content";

describe("learning library", () => {
  it("searches case-insensitively and respects the selected area", () => {
    expect(filterConcepts("  SINGLEFLIGHT ", "Caching").map((item) => item.id)).toContain("hot-keys");
    expect(filterConcepts("SINGLEFLIGHT", "Storage")).toHaveLength(0);
    expect(filterConcepts("", "All areas")).toHaveLength(concepts.length);
  });

  it("links each track to an existing, uniquely identified lesson", () => {
    expect(new Set(concepts.map((item) => item.id)).size).toBe(concepts.length);
    for (const track of tracks) {
      expect(track.concepts.length).toBeGreaterThan(0);
      for (const id of track.concepts) expect(getConcept(id), `${track.id}: ${id}`).toBeDefined();
    }
  });

  it("finds lessons by their example and caveat while respecting area filters", () => {
    expect(filterConcepts("payment succeeds", "Reliability").map((item) => item.id)).toContain("idempotency");
    expect(filterConcepts("linearizability", "Storage").map((item) => item.id)).toContain("nosql-quorums");
    expect(filterConcepts("payment succeeds", "Messaging")).toHaveLength(0);
  });
});
