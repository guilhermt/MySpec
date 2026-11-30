import { describe, expect, it } from "vitest";
import {
  blockHint,
  canApprove,
  canReviewMyself,
  currentStepDisplay,
  divergenceOf,
  editorPathOf,
  editorStepOf,
  hasStepSession,
  loopSession,
  reviewCountLabel,
  screenStepOf,
  stepPhaseLabel,
  stepStatusLabel,
  stepStatusTone,
} from "@/features/task/step-status";
import type { Step, TaskSummary } from "@/lib/wails";
import {
  makeDivergence,
  makeReview,
  makeStep,
  makeStepImplementer,
  makeStepReviewer,
  makeTask,
} from "@/test/wails-mock";

function implementing(step: Partial<Step>, task: Partial<TaskSummary> = {}): TaskSummary {
  return makeTask({
    stage: "implementation",
    currentStep: 1,
    steps: [makeStep(step), makeStep({ number: 2, file: "2-wire-the-api.md" })],
    ...task,
  });
}

describe("screenStepOf", () => {
  function twoActive(task: Partial<TaskSummary> = {}): TaskSummary {
    return makeTask({
      stage: "implementation",
      currentStep: 1,
      activeSteps: [1, 2],
      steps: [
        makeStep({ status: "implementing" }),
        makeStep({ number: 2, file: "2-wire-the-api.md", status: "implementing" }),
        makeStep({ number: 3, file: "3-polish.md" }),
      ],
      ...task,
    });
  }

  it("is the step the user chose when it is active", () => {
    expect(screenStepOf(twoActive(), 2)?.number).toBe(2);
  });

  it("falls back on the step Go points at when the choice is not active or absent", () => {
    expect(screenStepOf(twoActive(), 3)?.number).toBe(1);
    expect(screenStepOf(twoActive(), 9)?.number).toBe(1);
    expect(screenStepOf(twoActive(), undefined)?.number).toBe(1);
    expect(screenStepOf(twoActive({ currentStep: 2 }), undefined)?.number).toBe(2);
  });

  it("shows the next step to start when none is active", () => {
    const task = twoActive({ activeSteps: [], currentStep: 3 });

    expect(screenStepOf(task, 1)?.number).toBe(3);
  });

  it("has no step before the implementation or without steps", () => {
    expect(screenStepOf(makeTask(), undefined)).toBeNull();
    expect(screenStepOf(makeTask({ stage: "implementation", steps: null }), 1)).toBeNull();
    expect(
      screenStepOf(makeTask({ stage: "pr", steps: [makeStep()], currentStep: 1 }), 1),
    ).toBeNull();
  });

  it("has no step when every step is committed", () => {
    expect(
      screenStepOf(implementing({ status: "done" }, { currentStep: 0 }), undefined),
    ).toBeNull();
  });
});

describe("hasStepSession", () => {
  it.each([
    ["not_started", false],
    ["preparing", false],
    ["blocked", false],
    ["implementing", true],
    ["agent_review", true],
    ["addressing_review", true],
    ["awaiting_review", true],
    ["in_review", true],
    ["ready_to_approve", true],
    ["nothing_to_commit", true],
    ["review_failed", true],
    ["committing", true],
    ["resolving_conflict", true],
    ["diverged", true],
    ["done", false],
  ])("knows whether %s has a conversation", (status, expected) => {
    expect(hasStepSession(makeStep({ status }))).toBe(expected);
  });

  it("has no conversation without a step", () => {
    expect(hasStepSession(null)).toBe(false);
  });
});

describe("step status", () => {
  it.each([
    ["not_started", "Not started", "idle"],
    ["preparing", "Preparing", "working"],
    ["blocked", "Blocked", "idle"],
    ["implementing", "Implementing", "working"],
    ["agent_review", "Agent review", "working"],
    ["addressing_review", "Addressing review", "working"],
    ["awaiting_review", "Awaiting review", "idle"],
    ["in_review", "In review", "idle"],
    ["ready_to_approve", "Ready to approve", "idle"],
    ["nothing_to_commit", "Nothing to approve", "idle"],
    ["review_failed", "Can't read the worktree", "idle"],
    ["committing", "Committing", "working"],
    ["resolving_conflict", "Resolving conflict", "working"],
    ["diverged", "Not as expected", "idle"],
    ["done", "Done", "done"],
  ])("reads %s", (status, label, tone) => {
    const step = makeStep({ status });

    expect(stepStatusLabel(step)).toBe(label);
    expect(stepStatusTone(step)).toBe(tone);
  });

  it("treats a status it does not know as not started", () => {
    expect(stepStatusLabel(makeStep({ status: "rebasing" }))).toBe("Not started");
    expect(stepStatusTone(makeStep({ status: "rebasing" }))).toBe("idle");
  });
});

describe("loopSession", () => {
  const reviewer = makeStepReviewer({ sessionStatus: "needs_answer", contextPercent: 40 });

  it("is the reviewer during a pass", () => {
    const step = makeStep({ status: "agent_review", reviewer });

    expect(loopSession(step)).toMatchObject({
      stage: "step_review:1",
      sessionStatus: "needs_answer",
      contextPercent: 40,
    });
  });

  it("is the implementer of the step while it addresses a report", () => {
    const step = makeStep({
      status: "addressing_review",
      reviewer,
      implementer: makeStepImplementer({ sessionStatus: "working", contextPercent: 12 }),
    });

    expect(loopSession(step)).toMatchObject({
      stage: "step:1",
      sessionStatus: "working",
      contextPercent: 12,
    });
  });

  it("is the implementer during a pass whose reviewer the snapshot does not carry", () => {
    const step = makeStep({
      status: "agent_review",
      implementer: makeStepImplementer({ sessionStatus: "paused" }),
    });

    expect(loopSession(step)).toMatchObject({ stage: "step:1", sessionStatus: "paused" });
  });

  it("names the stage by the step number, so each of two active steps has its own", () => {
    const second = makeStep({
      number: 2,
      status: "implementing",
      implementer: makeStepImplementer({ sessionStage: "step:2", sessionStatus: "error" }),
    });

    expect(loopSession(second)).toMatchObject({ stage: "step:2", sessionStatus: "error" });
  });
});

describe("canReviewMyself", () => {
  it.each([
    ["not_started", false],
    ["preparing", false],
    ["implementing", true],
    ["agent_review", true],
    ["addressing_review", true],
    ["committing", false],
    ["resolving_conflict", false],
    ["done", false],
  ])("knows whether a step under the agent review in %s can be taken back", (status, expected) => {
    expect(canReviewMyself(makeStep({ status, reviewMode: "agent" }))).toBe(expected);
  });

  it("has nothing to take back from a step the user reviews", () => {
    expect(canReviewMyself(makeStep({ status: "implementing" }))).toBe(false);
  });

  it("has nothing to take back from a step that went to the user", () => {
    const step = makeStep({
      status: "awaiting_review",
      reviewMode: "manual",
      reviewFallback: "rounds_exhausted",
    });

    expect(canReviewMyself(step)).toBe(false);
  });
});

describe("reviewCountLabel", () => {
  it.each([
    [1, 2, "1 of 2 files staged"],
    [0, 1, "0 of 1 file staged"],
    [1, 1, "1 of 1 file staged"],
  ])("counts %d of %d", (staged, total, expected) => {
    expect(reviewCountLabel(makeReview({ staged, total }))).toBe(expected);
  });
});

describe("canApprove", () => {
  it.each([
    ["awaiting_review", false],
    ["in_review", false],
    ["ready_to_approve", true],
    ["nothing_to_commit", false],
    ["review_failed", false],
    ["committing", false],
  ])("knows whether %s can be approved", (status, expected) => {
    expect(canApprove(makeStep({ status }))).toBe(expected);
  });
});

describe("stepPhaseLabel", () => {
  it.each([
    ["fetching", "Fetching origin…"],
    ["creating", "Creating the worktree…"],
    ["checking", "Checking the worktree…"],
    ["", "Preparing the worktree…"],
  ])("names the %s phase", (phase, expected) => {
    expect(stepPhaseLabel(phase)).toBe(expected);
  });
});

describe("currentStepDisplay", () => {
  it("says so when the task has no step", () => {
    expect(currentStepDisplay(makeTask({ stage: "implementation" }), null)).toEqual({
      label: "No steps",
      tone: "idle",
    });
  });

  it("says the implementation is over when every step is committed", () => {
    const task = implementing({ status: "done" }, { currentStep: 0 });

    expect(currentStepDisplay(task, screenStepOf(task, undefined))).toEqual({
      label: "Implemented",
      tone: "done",
    });
  });

  it.each([
    ["not_started", "Not started", "idle"],
    ["preparing", "Preparing", "working"],
    ["blocked", "Blocked", "idle"],
    ["awaiting_review", "Awaiting review", "idle"],
    ["nothing_to_commit", "Nothing to approve", "idle"],
    ["review_failed", "Can't read the worktree", "idle"],
    ["committing", "Committing", "working"],
  ])("reads %s from the step alone", (status, label, tone) => {
    const task = implementing({
      status,
      implementer: makeStepImplementer({ sessionStatus: "paused" }),
    });

    expect(currentStepDisplay(task, screenStepOf(task, undefined))).toEqual({ label, tone });
  });

  it.each([
    ["in_review", 60],
    ["ready_to_approve", 100],
  ])("carries the percentage of a step %s", (status, percent) => {
    const task = implementing({ status, review: makeReview({ percent }) });

    expect(currentStepDisplay(task, screenStepOf(task, undefined))).toEqual({
      label: `Review ${percent}%`,
      tone: "idle",
    });
  });

  it("reads a review the backend did not send as no progress", () => {
    const task = implementing({ status: "in_review" });

    expect(currentStepDisplay(task, screenStepOf(task, undefined))).toEqual({
      label: "Review 0%",
      tone: "idle",
    });
  });

  it.each([
    ["working", "Implementing", "working"],
    ["waiting", "Implementing", "working"],
    ["needs_permission", "Permission", "idle"],
    ["needs_answer", "Question", "idle"],
    ["paused", "Paused", "paused"],
    ["error", "Error", "idle"],
  ])("reads an implementing step through a %s session", (sessionStatus, label, tone) => {
    const task = implementing({
      status: "implementing",
      implementer: makeStepImplementer({ sessionStatus }),
    });

    expect(currentStepDisplay(task, screenStepOf(task, undefined))).toEqual({ label, tone });
  });

  it.each([
    ["agent_review", "Agent review"],
    ["addressing_review", "Addressing review"],
  ])("reads a step in %s without the pass or the round", (status, label) => {
    const task = implementing({ status, reviewPass: 2, reviewRound: 1 });

    expect(currentStepDisplay(task, screenStepOf(task, undefined))).toEqual({
      label,
      tone: "working",
    });
  });

  it("reads the session of the reviewer during a pass", () => {
    const task = implementing({
      status: "agent_review",
      reviewer: makeStepReviewer({ sessionStatus: "needs_permission" }),
      implementer: makeStepImplementer({ sessionStatus: "working" }),
    });

    expect(currentStepDisplay(task, screenStepOf(task, undefined))).toEqual({
      label: "Permission",
      tone: "idle",
    });
  });

  it("reads the step on screen, not the other active step", () => {
    const task = makeTask({
      stage: "implementation",
      currentStep: 1,
      activeSteps: [1, 2],
      steps: [
        makeStep({
          status: "implementing",
          implementer: makeStepImplementer({ sessionStatus: "working" }),
        }),
        makeStep({
          number: 2,
          status: "implementing",
          implementer: makeStepImplementer({ sessionStage: "step:2", sessionStatus: "error" }),
        }),
      ],
    });

    expect(currentStepDisplay(task, screenStepOf(task, 1)).label).toBe("Implementing");
    expect(currentStepDisplay(task, screenStepOf(task, 2)).label).toBe("Error");
  });
});

describe("blockHint", () => {
  function blockedStep(reason: string, files = 0): Step {
    return makeStep({ status: "blocked", block: { reason, detail: "", files } });
  }

  it.each([
    ["fetch_failed", "Check the network and the credentials of origin, then try again."],
    [
      "no_base_branch",
      "Neither origin/dev nor origin/main exists. Create one of them, then try again.",
    ],
    ["path_exists", "Move or delete the folder, then try again."],
    ["git_failed", "Fix what git reports, then try again."],
    [
      "clone_missing",
      "The clone of the repository isn't there. Change its path, or clone it again.",
    ],
  ])("tells the user what to do about %s", (reason, expected) => {
    expect(blockHint(blockedStep(reason), makeTask())).toBe(expected);
  });

  it("names the branch that is in the way", () => {
    expect(blockHint(blockedStep("branch_exists"), makeTask())).toBe(
      'Delete or rename the branch "add-login", then try again.',
    );
  });

  it.each([
    [1, "1 changed file in the worktree."],
    [3, "3 changed files in the worktree."],
  ])("counts the %d changed files of a dirty worktree", (files, start) => {
    expect(blockHint(blockedStep("dirty_worktree", files), makeTask())).toBe(
      `${start} Clean it yourself and try again, or let the app discard every change and start the step.`,
    );
  });

  it("falls back on a reason it does not know", () => {
    expect(blockHint(blockedStep("rebase_in_progress"), makeTask())).toBe(
      "Fix what git reports, then try again.",
    );
  });
});

describe("divergenceOf", () => {
  it("is the divergence of the step on screen in the implementation", () => {
    const divergence = makeDivergence({ stage: "step:1", kind: "merge_failed" });
    const task = implementing({ divergence });

    expect(divergenceOf(task, screenStepOf(task, undefined))).toEqual(divergence);
  });

  it("is the one of the step on screen, not of the other active step", () => {
    const divergence = makeDivergence({ stage: "step:2", kind: "conflict_unresolved" });
    const task = makeTask({
      stage: "implementation",
      currentStep: 1,
      activeSteps: [1, 2],
      steps: [
        makeStep({ status: "implementing" }),
        makeStep({ number: 2, status: "diverged", divergence }),
      ],
    });

    expect(divergenceOf(task, screenStepOf(task, 1))).toBeNull();
    expect(divergenceOf(task, screenStepOf(task, 2))).toEqual(divergence);
  });

  it("is the one the task carries in the PR stage", () => {
    const divergence = makeDivergence({ stage: "pr" });

    expect(divergenceOf(makeTask({ stage: "pr", divergence }), null)).toEqual(divergence);
    const task = implementing({});
    expect(divergenceOf(task, screenStepOf(task, undefined))).toBeNull();
  });
});

describe("the worktree the editor opens", () => {
  it("is the place of the step on screen in the implementation", () => {
    const task = implementing(
      { number: 1, worktreePath: "/w/add-login_step-1" },
      { worktreePath: "/w/add-login" },
    );
    const step = screenStepOf(task, undefined);

    expect(editorStepOf(task, step)).toBe(1);
    expect(editorPathOf(task, step)).toBe("/w/add-login_step-1");
  });

  it("follows the step the user put on screen among two active steps", () => {
    const task = makeTask({
      stage: "implementation",
      currentStep: 1,
      activeSteps: [1, 2],
      worktreePath: "/w/add-login",
      steps: [
        makeStep({ status: "implementing", worktreePath: "/w/add-login_step-1" }),
        makeStep({ number: 2, status: "implementing", worktreePath: "/w/add-login_step-2" }),
      ],
    });
    const second = screenStepOf(task, 2);

    expect(editorStepOf(task, second)).toBe(2);
    expect(editorPathOf(task, second)).toBe("/w/add-login_step-2");
  });

  it("is empty while the step on screen has no place yet", () => {
    const task = implementing({ status: "preparing" });

    expect(editorPathOf(task, screenStepOf(task, undefined))).toBe("");
  });

  it("is the worktree of the task in the other stages", () => {
    const task = makeTask({ stage: "pr", worktreePath: "/w/add-login" });

    expect(editorStepOf(task, null)).toBe(0);
    expect(editorPathOf(task, null)).toBe("/w/add-login");
  });
});
