import { createDefaultScenario, createUrlShortenerGraph } from "../../scenarios/lab-01-url-shortener";
export function createLabResetPatch() {
  return { graph: createUrlShortenerGraph(), scenario: createDefaultScenario() };
}
