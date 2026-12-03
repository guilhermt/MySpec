import { describe, expect, it } from "vitest";
import { hasStepGraph, taskEntry } from "@/lib/step-graph";
import { makePlanProposal, makeState, makeTask } from "@/test/wails-mock";

describe("hasStepGraph", () => {
  it.each([
    ["a Structured task in implementation", "structured", "implementation", true],
    ["a Structured task in the PR stage", "structured", "pr", true],
    ["a Structured task in the PRD", "structured", "prd", false],
    ["a Structured task in the plan", "structured", "plan", false],
    ["a One-Shot task in implementation", "one_shot", "implementation", false],
    ["a One-Shot task in its stage", "one_shot", "one_shot", false],
  ])("is %s: %s", (_name, mode, stage, has) => {
    expect(hasStepGraph(makeTask({ mode, stage }))).toBe(has);
  });

  it.each([
    ["a Structured task", "structured", true],
    ["a One-Shot task", "one_shot", false],
  ])("is %s in the plan with a proposal: %s", (_name, mode, has) => {
    expect(
      hasStepGraph(makeTask({ mode, stage: "plan", planProposals: [makePlanProposal()] })),
    ).toBe(has);
  });
});

describe("taskEntry", () => {
  const app = makeState({
    tasks: [
      makeTask({ id: "building", stage: "implementation" }),
      makeTask({ id: "shipping", stage: "pr" }),
      makeTask({ id: "planning", stage: "plan" }),
      makeTask({ id: "single", mode: "one_shot", stage: "implementation" }),
    ],
  });

  it("is the step graph of a Structured task in implementation", () => {
    expect(taskEntry(app, "building")).toEqual({ kind: "task", id: "building", graph: true });
  });

  it.each(["shipping", "planning", "single", "missing"])("is the conversation of %s", (id) => {
    expect(taskEntry(app, id)).toEqual({ kind: "task", id });
  });

  it("is the conversation without a state", () => {
    expect(taskEntry(null, "building")).toEqual({ kind: "task", id: "building" });
  });
});
