import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LearnerSignInPage from "./page";

describe("learner sign-in page", () => {
  it("does not accept credentials before availability has been checked", () => {
    const html = renderToStaticMarkup(LearnerSignInPage());
    expect(html).toContain("Checking learner access");
    expect(html).not.toContain("<form");
    expect(html).toContain('href="/lab/01"');
  });
});
