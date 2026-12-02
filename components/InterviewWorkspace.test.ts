import { describe, expect, it } from "vitest";
import { advanceInterviewClock, nextInterviewPhase } from "./InterviewWorkspace";
import type { WorkspaceInterview } from "../lib/workspace/types";

const session = (patch: Partial<WorkspaceInterview> = {}): WorkspaceInterview => ({
  slug: "url-shortener", stage: 0, remainingSeconds: 2700,
  requirements: "50 million redirects/day", notes: "Protect the database",
  tradeoffs: "Consistency versus availability", twist: "", completed: false, ...patch,
});

describe("interview phase clock", () => {
  it("uses the allotted phase durations and preserves notes at an automatic boundary", () => {
    const current = session({ remainingSeconds: 2221 });
    expect(advanceInterviewClock(current, 1)).toEqual({ ...current, stage: 1, remainingSeconds: 2220 });
    expect(current.stage).toBe(0);
  });

  it("handles background-tab elapsed time across phases with a deterministic twist", () => {
    const first = advanceInterviewClock(session(), 1400);
    const second = advanceInterviewClock(session(), 1400);
    expect(first.stage).toBe(2);
    expect(first.remainingSeconds).toBe(1300);
    expect(first.twist).not.toBe("");
    expect(first.twist).toBe(second.twist);
    expect(advanceInterviewClock(first, 900).twist).toBe(first.twist);
  });

  it("clamps expiry to zero and never restarts a completed interview", () => {
    const expired = advanceInterviewClock(session({ stage: 3, remainingSeconds: 2 }), 60);
    expect(expired).toMatchObject({ remainingSeconds: 0, stage: 3, completed: true });
    expect(advanceInterviewClock(expired, 1)).toBe(expired);
    expect(nextInterviewPhase(expired)).toBe(expired);
  });

  it("skips only unused phase time, and finishing preserves the remaining time and notes", () => {
    const current = session({ remainingSeconds: 2500 });
    const design = nextInterviewPhase(current);
    expect(design).toEqual({ ...current, stage: 1, remainingSeconds: 2220 });
    const dive = nextInterviewPhase(design);
    expect(dive.stage).toBe(2);
    expect(dive.twist).not.toBe("");
    const review = nextInterviewPhase(dive);
    expect(review.remainingSeconds).toBe(420);
    expect(nextInterviewPhase(review)).toEqual({ ...review, completed: true });
  });
});
