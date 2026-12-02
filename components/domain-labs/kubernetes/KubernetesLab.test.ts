import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { kubernetesLabs } from "../../../lib/domain-labs/kubernetes/catalog";
import { getScenario } from "../../../lib/domain-labs/kubernetes/simulation";
import KubernetesLab from "./KubernetesLab";

describe("Kubernetes lab page", () => {
  it("renders labeled controls, initial feedback, navigation and storage disclosure", () => {
    const metadata = kubernetesLabs[0];
    const html = renderToStaticMarkup(createElement(KubernetesLab, { metadata, scenario: getScenario(metadata.id)! }));
    expect(html).toContain('for="request"');
    expect(html).toContain('id="request"');
    expect(html).toContain("NOT YET");
    expect(html).toContain("/labs/kubernetes/rolling-update");
    expect(html).toContain("Drafts are not saved");
    expect(html).toContain("not cloud synced");
    expect(html).toContain("not exact predictions");
  });
});
