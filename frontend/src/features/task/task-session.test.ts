import { describe, expect, it } from "vitest";
import { screenStepOf } from "@/features/task/step-status";
import {
  isPaused,
  pauseRefusal,
  pauseSessionOf,
  screenSession as screenSessionOf,
  speaker,
  type TaskSession,
  waitingSession as waitingSessionOf,
} from "@/features/task/task-session";
import type { PullRequest, Step, TaskSummary } from "@/lib/wails";
import type { StepTab } from "@/store/app-store";
import {
  makePRImplementer,
  makePullRequest,
  makeStep,
  makeStepImplementer,
  makeStepReviewer,
  makeTask,
} from "@/test/wails-mock";

/** waitingSession is the conversation the task waits on, in the step on screen by default. */
function waitingSession(task: TaskSummary, chosen?: number) {
  return waitingSessionOf(task, screenStepOf(task, chosen));
}

function screenSession(task: TaskSummary, tab: StepTab, chosen?: number) {
  return screenSessionOf(task, tab, screenStepOf(task, chosen));
}

const PAUSED_AT = "2026-09-27T14:52:00Z";

function inStep(step: Partial<Step>, task: Partial<TaskSummary> = {}): TaskSummary {
  return makeTask({
    stage: "implementation",
    currentStep: 3,
    steps: [
      makeStep({
        number: 3,
        implementer: makeStepImplementer({ sessionStage: "step:3" }),
        ...step,
      }),
    ],
    ...task,
  });
}

/** twoActive is a task with the steps 3 and 4 running at once, each with its own implementer. */
function twoActive(first: Partial<Step> = {}, second: Partial<Step> = {}): TaskSummary {
  return makeTask({
    stage: "implementation",
    currentStep: 3,
    activeSteps: [3, 4],
    steps: [
      makeStep({
        number: 3,
        status: "implementing",
        implementer: makeStepImplementer({ sessionStage: "step:3", contextPercent: 10 }),
        ...first,
      }),
      makeStep({
        number: 4,
        status: "implementing",
        implementer: makeStepImplementer({ sessionStage: "step:4", contextPercent: 20 }),
        ...second,
      }),
    ],
  });
}

const reviewer = makeStepReviewer({
  sessionStage: "step_review:3",
  sessionStatus: "working",
  contextPercent: 30,
  pausedAt: PAUSED_AT,
});

describe("waitingSession", () => {
  it.each([
    ["the PRD", makeTask({ stage: "prd" }), "prd", "PRD agent"],
    ["the tech spec", makeTask({ stage: "tech_spec" }), "tech_spec", "Tech spec agent"],
    ["the plan", makeTask({ stage: "plan" }), "plan", "Plan agent"],
    [
      "One-Shot planning",
      makeTask({ mode: "one_shot", stage: "one_shot" }),
      "one_shot",
      "Planning agent",
    ],
    ["a step implementing", inStep({ status: "implementing" }), "step:3", "Implementer"],
    [
      "a step under a pass",
      inStep({ status: "agent_review", reviewer }),
      "step_review:3",
      "Reviewer",
    ],
    [
      "a step addressing a review",
      inStep({ status: "addressing_review", reviewer }),
      "step:3",
      "Implementer",
    ],
    [
      "a step between the turn and the reviewer",
      inStep({ status: "agent_review" }),
      "step:3",
      "Implementer",
    ],
    [
      "the pull request draft",
      makeTask({ stage: "pr", pr: makePullRequest({ status: "drafting", sessionStage: "pr" }) }),
      "pr",
      "PR agent",
    ],
    [
      "the pull request review",
      makeTask({
        stage: "pr",
        pr: makePullRequest({ status: "reviewing", prNumber: 12, sessionStage: "pr_review" }),
      }),
      "pr_review",
      "Reviewer",
    ],
    [
      "the implementer of the pull request review while it addresses the findings",
      makeTask({
        stage: "pr",
        pr: makePullRequest({
          status: "addressing_review",
          prNumber: 12,
          sessionStage: "pr_review",
          implementer: makePRImplementer({ sessionStatus: "working" }),
        }),
      }),
      "pr_fix",
      "Implementer",
    ],
    [
      "the reviewer once the changes are under review without an implementer",
      makeTask({
        stage: "pr",
        pr: makePullRequest({ status: "in_review", prNumber: 12, sessionStage: "pr_review" }),
      }),
      "pr_review",
      "Reviewer",
    ],
  ])("is the conversation of %s", (_, task, stage, role) => {
    expect(waitingSession(task)).toMatchObject({ stage, role });
  });

  it.each([
    ["a step not started", inStep({ status: "not_started" })],
    ["a step preparing", inStep({ status: "preparing" })],
    ["a step blocked", inStep({ status: "blocked" })],
    [
      "every step committed",
      makeTask({ stage: "implementation", currentStep: 0, steps: [makeStep({ status: "done" })] }),
    ],
    [
      "a pull request waiting for its checks",
      makeTask({
        stage: "pr",
        pr: makePullRequest({ status: "waiting_checks", sessionStage: "" }),
      }),
    ],
  ])("is none in %s", (_, task) => {
    expect(waitingSession(task)).toBeNull();
  });

  it("is the conversation of the step on screen, whichever of two active steps it is", () => {
    const task = twoActive();

    expect(waitingSession(task, 3)).toMatchObject({ stage: "step:3", role: "Implementer" });
    expect(waitingSession(task, 4)).toMatchObject({ stage: "step:4", role: "Implementer" });
  });

  it("reads the implementer session of the step, not the fields of the task", () => {
    const task = inStep(
      {
        status: "implementing",
        implementer: makeStepImplementer({ sessionStage: "step:3", sessionStatus: "needs_answer" }),
      },
      { sessionStatus: "working" },
    );

    expect(waitingSession(task)).toMatchObject({ sessionStatus: "needs_answer" });
  });

  it("carries the state of the reviewer, with the time of its pause", () => {
    expect(waitingSession(inStep({ status: "agent_review", reviewer }))).toMatchObject({
      sessionStatus: "working",
      contextPercent: 30,
      pausedAt: PAUSED_AT,
    });
  });
});

describe("screenSession", () => {
  const both = inStep({
    status: "addressing_review",
    reviewer,
    implementer: makeStepImplementer({ sessionStage: "step:3", contextPercent: 60 }),
  });

  it.each([
    ["the implementer tab", both, "implementer", "step:3", 60],
    ["the reviewer tab", both, "reviewer", "step_review:3", 30],
    [
      "a step without a reviewer",
      inStep({
        status: "implementing",
        implementer: makeStepImplementer({ sessionStage: "step:3", contextPercent: null }),
      }),
      "reviewer",
      "step:3",
      null,
    ],
    ["the PRD", makeTask({ stage: "prd", contextPercent: 12 }), "implementer", "prd", 12],
  ] as const)("is the conversation of %s", (_, task, tab, stage, contextPercent) => {
    expect(screenSession(task, tab)).toMatchObject({ stage, contextPercent });
  });

  it.each([
    ["a step blocked", inStep({ status: "blocked" })],
    ["a step preparing", inStep({ status: "preparing" })],
    ["a step not started", inStep({ status: "not_started" })],
    [
      "a pull request waiting for its checks without a conversation",
      makeTask({
        stage: "pr",
        pr: makePullRequest({ status: "waiting_checks", sessionStage: "" }),
      }),
    ],
    [
      "a pull request done",
      makeTask({ stage: "pr", pr: makePullRequest({ status: "done", sessionStage: "pr_review" }) }),
    ],
    [
      "a pull request merged",
      makeTask({
        stage: "pr",
        pr: makePullRequest({ status: "merged", sessionStage: "pr_review" }),
      }),
    ],
  ])("is none in %s", (_, task) => {
    expect(screenSession(task, "implementer")).toBeNull();
  });
});

describe("screenSession of two active steps", () => {
  it("is the tab of the step on screen, with the context of its own session", () => {
    const task = twoActive();

    expect(screenSession(task, "implementer", 3)).toMatchObject({
      stage: "step:3",
      contextPercent: 10,
    });
    expect(screenSession(task, "implementer", 4)).toMatchObject({
      stage: "step:4",
      contextPercent: 20,
    });
  });

  it("names the reviewer of the step on screen", () => {
    const task = twoActive(
      {},
      {
        status: "agent_review",
        reviewer: makeStepReviewer({ sessionStage: "step_review:4", sessionStatus: "working" }),
      },
    );

    expect(screenSession(task, "reviewer", 4)).toMatchObject({
      stage: "step_review:4",
      role: "Reviewer",
    });
  });
});

describe("screenSession in the review of the pull request", () => {
  const reviewing = (pr: Partial<PullRequest> = {}) =>
    makeTask({
      stage: "pr",
      conversations: [{ stage: "pr_review", startedAt: "2026-09-27T09:14:00Z" }],
      pr: makePullRequest({
        status: "in_review",
        prNumber: 12,
        sessionStage: "pr_review",
        contextPercent: 30,
        ...pr,
      }),
    });

  it("is the implementer's session on its tab, with its own context", () => {
    const task = reviewing({ implementer: makePRImplementer({ contextPercent: 61 }) });

    expect(screenSession(task, "implementer")).toMatchObject({
      stage: "pr_fix",
      role: "Implementer",
      contextPercent: 61,
    });
  });

  it("is the reviewer's session on its tab", () => {
    const task = reviewing({ implementer: makePRImplementer({ contextPercent: 61 }) });

    expect(screenSession(task, "reviewer")).toMatchObject({
      stage: "pr_review",
      role: "Reviewer",
      contextPercent: 30,
    });
  });

  it("is none on the implementer's tab once its session is closed", () => {
    expect(screenSession(reviewing({ implementerStarted: true }), "implementer")).toBeNull();
  });

  it("is none once the pull request is done, on either tab", () => {
    const task = reviewing({ status: "done", implementer: makePRImplementer() });

    expect(screenSession(task, "implementer")).toBeNull();
    expect(screenSession(task, "reviewer")).toBeNull();
  });
});

describe("isPaused", () => {
  it.each([
    ["a paused planning stage", makeTask({ sessionStatus: "paused" }), true],
    ["a working planning stage", makeTask({ sessionStatus: "working" }), false],
    [
      "a paused pull request",
      makeTask({
        stage: "pr",
        pr: makePullRequest({ status: "drafting", sessionStatus: "paused" }),
      }),
      true,
    ],
    [
      "a task paused in the implementation",
      inStep({ status: "blocked" }, { pausedAt: PAUSED_AT }),
      true,
    ],
    ["a task running in the implementation", inStep({ status: "implementing" }), false],
    [
      "a step whose own session paused, with the task not paused",
      inStep({
        status: "implementing",
        implementer: makeStepImplementer({ sessionStage: "step:3", sessionStatus: "paused" }),
      }),
      false,
    ],
    ["two active steps with the task paused", { ...twoActive(), pausedAt: PAUSED_AT }, true],
    ["two active steps with the task running", twoActive(), false],
  ])("tells %s", (_, task, paused) => {
    expect(isPaused(task)).toBe(paused);
  });
});

describe("pauseSessionOf", () => {
  it("is one session for the task under the stage steps, working when any active step works", () => {
    const task = twoActive(
      {
        implementer: makeStepImplementer({ sessionStage: "step:3", sessionStatus: "waiting" }),
      },
      { implementer: makeStepImplementer({ sessionStage: "step:4", sessionStatus: "working" }) },
    );

    expect(pauseSessionOf(task)).toMatchObject({ stage: "steps", sessionStatus: "working" });
  });

  it("is waiting when no active step works and paused with the time of the pause", () => {
    const idle = twoActive({
      implementer: makeStepImplementer({ sessionStage: "step:3", sessionStatus: "waiting" }),
    });

    expect(pauseSessionOf(idle)).toMatchObject({ stage: "steps", sessionStatus: "waiting" });
    expect(pauseSessionOf({ ...idle, pausedAt: PAUSED_AT })).toMatchObject({
      sessionStatus: "paused",
      pausedAt: PAUSED_AT,
    });
  });

  it("is none in the implementation without an active step, unless paused", () => {
    const none = makeTask({ stage: "implementation", activeSteps: [], steps: [makeStep()] });

    expect(pauseSessionOf(none)).toBeNull();
    expect(pauseSessionOf({ ...none, pausedAt: PAUSED_AT })).toMatchObject({
      sessionStatus: "paused",
    });
  });

  it("is the conversation the task waits on in the other stages", () => {
    expect(pauseSessionOf(makeTask({ stage: "prd" }))).toMatchObject({ stage: "prd" });
  });
});

/** sessionOf is the session a task waits on, which the task of a test always has. */
function sessionOf(task: TaskSummary): TaskSession {
  const session = pauseSessionOf(task) ?? waitingSession(task);
  if (session === null) {
    throw new Error("the task waits on no session");
  }
  return session;
}

describe("speaker", () => {
  it.each([
    [makeTask({ stage: "prd" }), "PRD agent"],
    [makeTask({ stage: "tech_spec" }), "tech spec agent"],
    [makeTask({ stage: "plan" }), "plan agent"],
    [makeTask({ mode: "one_shot", stage: "one_shot" }), "planning agent"],
    [inStep({ status: "implementing" }), "implementer"],
    [inStep({ status: "agent_review", reviewer }), "reviewer"],
    [makeTask({ stage: "pr", pr: makePullRequest({ status: "drafting" }) }), "PR agent"],
  ])("names who talks inside a sentence %#", (task, name) => {
    expect(speaker(sessionOf(task))).toBe(name);
  });
});

describe("pauseRefusal", () => {
  it.each([
    [
      "the PRD",
      makeTask({ sessionStatus: "error" }),
      "Nothing is running to pause: the PRD agent's session stopped with an error. Retry it, or discard and restart the PRD.",
    ],
    [
      "the tech spec",
      makeTask({ stage: "tech_spec", sessionStatus: "error" }),
      "Nothing is running to pause: the tech spec agent's session stopped with an error. Retry it, or discard and restart the tech spec.",
    ],
    [
      "One-Shot planning",
      makeTask({ mode: "one_shot", stage: "one_shot", sessionStatus: "error" }),
      "Nothing is running to pause: the planning agent's session stopped with an error. Retry it, or discard and restart planning.",
    ],
    [
      "the pull request",
      makeTask({
        stage: "pr",
        pr: makePullRequest({ status: "drafting", sessionStatus: "error" }),
      }),
      "Nothing is running to pause: the PR agent's session stopped with an error. Retry it.",
    ],
  ])("says nothing runs to pause after an error in %s", (_, task, reason) => {
    expect(pauseRefusal(task, sessionOf(task))).toBe(reason);
  });

  it("refuses in the implementation only when no active step has a session that can pause", () => {
    const stopped = (stage: string) =>
      makeStepImplementer({ sessionStage: stage, sessionStatus: "error" });
    const both = twoActive({ implementer: stopped("step:3") }, { implementer: stopped("step:4") });
    const one = twoActive({ implementer: stopped("step:3") });

    expect(pauseRefusal(both, sessionOf(both))).toBe(
      "Nothing is running to pause: every active step is blocked or stopped with an error.",
    );
    expect(pauseRefusal(one, sessionOf(one))).toBeNull();
  });

  it("refuses when every active step is blocked, and pauses while a step is being prepared", () => {
    const blocked = twoActive(
      { status: "blocked", implementer: null },
      { status: "blocked", implementer: null },
    );
    const preparing = twoActive(
      { status: "preparing", implementer: null },
      { status: "blocked", implementer: null },
    );

    expect(pauseSessionOf(blocked)).toMatchObject({ stage: "steps", sessionStatus: "waiting" });
    expect(pauseRefusal(blocked, sessionOf(blocked))).toBe(
      "Nothing is running to pause: every active step is blocked or stopped with an error.",
    );
    expect(pauseRefusal(preparing, sessionOf(preparing))).toBeNull();
  });

  it("refuses with a single active step stopped with an error", () => {
    const task = inStep(
      {
        status: "implementing",
        implementer: makeStepImplementer({ sessionStage: "step:3", sessionStatus: "error" }),
      },
      { activeSteps: [3] },
    );

    expect(pauseRefusal(task, sessionOf(task))).toBe(
      "Nothing is running to pause: every active step is blocked or stopped with an error.",
    );
  });

  it("counts the reviewer of an active step among the sessions that can pause", () => {
    const task = twoActive({
      status: "agent_review",
      implementer: makeStepImplementer({ sessionStage: "step:3", sessionStatus: "error" }),
      reviewer,
    });
    const alone = { ...task, steps: (task.steps ?? []).slice(0, 1), activeSteps: [3] };

    expect(pauseRefusal(alone, sessionOf(alone))).toBeNull();
  });

  it.each(["working", "waiting", "paused", "needs_permission"])(
    "lets a %s session be paused or resumed",
    (sessionStatus) => {
      const task = makeTask({ sessionStatus });
      expect(pauseRefusal(task, sessionOf(task))).toBeNull();
    },
  );
});
