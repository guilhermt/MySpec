import { describe, expect, it } from "vitest";
import type { GraphStep } from "@/features/task/step-graph";
import { graphRequestOf, graphSummaryOf, stepNodeOf } from "@/features/task/step-graph-view";
import type { Situation, Step, TaskSummary } from "@/lib/wails";
import {
  makeSituation,
  makeStep,
  makeStepImplementer,
  makeStepReviewer,
  makeTask,
  makeTaskConversation,
} from "@/test/wails-mock";

const NOW = Date.parse("2026-09-27T15:00:00Z");
const AT = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const graphOf = (steps: readonly Step[]): GraphStep[] =>
  steps.map((step) => ({ number: step.number, dependsOn: step.dependsOn ?? [] }));

// taskOf is a task in implementation with these steps; the active ones are the ones started.
function taskOf(steps: Step[], overrides: Partial<TaskSummary> = {}): TaskSummary {
  const active = steps
    .filter((step) => step.status !== "not_started" && step.status !== "done")
    .map((step) => step.number);
  return makeTask({
    stage: "implementation",
    steps,
    activeSteps: active,
    currentStep: active[0] ?? 0,
    ...overrides,
  });
}

// nodeOf is the node of step n of a task.
function nodeOf(task: TaskSummary, n: number, now = NOW) {
  const step = (task.steps ?? []).find((one) => one.number === n);
  if (step === undefined) throw new Error(`no step ${n}`);
  return stepNodeOf(task, step, graphOf(task.steps ?? []), now);
}

const DONE = (number: number, extra: Partial<Step> = {}) =>
  makeStep({
    number,
    title: `Step ${number} title`,
    status: "done",
    commitSha: "a1b2c3d4e5f",
    ...extra,
  });

function stepSituation(kind: string, group: string, place: Situation["place"], extra = {}) {
  return makeSituation({
    id: `s-${kind}-${place.step}`,
    kind,
    group,
    place,
    startedAt: AT(5),
    ...extra,
  });
}
const STEP_2 = { kind: "step", stage: "", step: 2 };
const REVIEW_2 = { kind: "step_review", stage: "", step: 2 };

describe("stepNodeOf, the state of the node", () => {
  it("1: a situation takes the node, error or wait, with the chip", () => {
    const wait = taskOf(
      [DONE(1), makeStep({ number: 2, status: "implementing", dependsOn: [1] })],
      {
        situations: [stepSituation("question", "waiting", STEP_2)],
      },
    );
    expect(nodeOf(wait, 2)).toMatchObject({
      tone: "wait",
      glyph: "wait",
      word: "Question · Implementer",
      wordTone: "wait",
      waiting: true,
      chip: { tone: "wait", time: "5m", longTime: "5 minutes" },
      more: null,
    });
    const failed = taskOf([makeStep({ number: 2, status: "implementing" })], {
      situations: [stepSituation("session_error", "error", REVIEW_2)],
    });
    expect(nodeOf(failed, 2)).toMatchObject({
      tone: "error",
      glyph: "error",
      word: "Session error · Reviewer",
      wordTone: "error",
      chip: { tone: "error" },
    });
  });

  it("2: a committed step says Committed and its short SHA, in mono", () => {
    expect(nodeOf(taskOf([DONE(1)]), 1)).toMatchObject({
      tone: "done",
      glyph: "done",
      word: "Committed",
      detail: "a1b2c3d",
      detailMono: true,
      waiting: false,
    });
  });

  it("3: a step that has not started says so, and its pending dependencies are in needs", () => {
    const task = taskOf([
      DONE(1),
      makeStep({ number: 2, status: "implementing" }),
      makeStep({ number: 3, status: "implementing" }),
      makeStep({ number: 4, dependsOn: [1, 2, 3] }),
      makeStep({ number: 5, dependsOn: [2] }),
    ]);
    expect(nodeOf(task, 4)).toMatchObject({ tone: "todo", glyph: "todo", word: "Not started" });
    expect(nodeOf(task, 4).needs).toEqual([
      { number: 1, done: true },
      { number: 2, done: false },
      { number: 3, done: false },
    ]);
    expect(nodeOf(task, 5).needs).toEqual([{ number: 2, done: false }]);
    expect(nodeOf(task, 1).needs).toEqual([]);
  });

  it("says the commit subject of a committed step only, and running only while an agent works", () => {
    const task = taskOf([
      DONE(1, { commitSubject: "Add the page" }),
      makeStep({ number: 2, status: "implementing", dependsOn: [1] }),
    ]);
    expect(nodeOf(task, 1)).toMatchObject({ subject: "Add the page", running: false });
    expect(nodeOf(task, 2)).toMatchObject({ subject: "", running: false });
    const working = taskOf([
      makeStep({ number: 1, status: "preparing" }),
      makeStep({ number: 2, status: "implementing", implementer: makeStepImplementer() }),
    ]);
    expect(nodeOf(working, 1).running).toBe(true);
  });

  it("4: ready but paused says Paused, ready to start", () => {
    const task = taskOf([DONE(1), makeStep({ number: 2, dependsOn: [1] })], { pausedAt: AT(1) });
    expect(nodeOf(task, 2)).toMatchObject({
      tone: "todo",
      glyph: "paused",
      word: "Paused",
      detail: "Ready to start",
    });
  });

  it("5: ready and not paused says Starting…", () => {
    const task = taskOf([DONE(1), makeStep({ number: 2, dependsOn: [1] })]);
    expect(nodeOf(task, 2)).toMatchObject({ tone: "active", glyph: "work", word: "Starting…" });
  });

  it("6: an active step in a paused task says Paused with the word it would give", () => {
    const task = taskOf([makeStep({ number: 1, status: "agent_review", reviewPass: 2 })], {
      pausedAt: AT(1),
    });
    expect(nodeOf(task, 1)).toMatchObject({
      tone: "active",
      glyph: "paused",
      word: "Paused",
      detail: "Agent review · pass 2",
      agents: [],
    });
  });

  it.each<[string, Partial<Step>, string, string, string]>([
    ["7", { status: "preparing", phase: "fetching" }, "work", "Fetching origin…", ""],
    [
      "8",
      { status: "blocked", block: { reason: "fetch_failed", detail: "", files: 0 } },
      "blocked",
      "Blocked",
      "fetch failed",
    ],
    [
      "9",
      { status: "resolving_conflict", conflicts: ["a.go", "b.go"] },
      "work",
      "Resolving conflict",
      "2 files",
    ],
    [
      "9 with one",
      { status: "resolving_conflict", conflicts: ["a.go"] },
      "work",
      "Resolving conflict",
      "1 file",
    ],
    [
      "9 with none",
      { status: "resolving_conflict", conflicts: [] },
      "work",
      "Resolving conflict",
      "",
    ],
    ["10", { status: "committing" }, "work", "Committing", ""],
    ["11", { status: "agent_review", reviewPass: 2 }, "work", "Agent review · pass 2", ""],
    [
      "12",
      { status: "addressing_review", reviewRound: 3 },
      "work",
      "Addressing review · round 3",
      "",
    ],
    ["14 awaiting", { status: "awaiting_review" }, "idle", "Awaiting review", ""],
    ["14 ready", { status: "ready_to_approve" }, "idle", "Ready to approve", ""],
    ["14 nothing", { status: "nothing_to_commit" }, "idle", "Nothing to approve", ""],
  ])("%s", (_name, step, glyph, word, detail) => {
    const task = taskOf([makeStep({ number: 1, ...step })]);
    expect(nodeOf(task, 1)).toMatchObject({
      tone: "active",
      glyph,
      word,
      detail,
      wordTone: "neutral",
    });
  });

  it("13: implementing spins only while the implementer works, and stops with an error", () => {
    const implementing = (status: string) =>
      taskOf([
        makeStep({
          number: 1,
          status: "implementing",
          implementer: makeStepImplementer({
            sessionStatus: status,
            processRunning: true,
            turnRunning: true,
          }),
        }),
      ]);
    expect(nodeOf(implementing("working"), 1)).toMatchObject({
      glyph: "work",
      word: "Implementing",
    });
    expect(nodeOf(implementing("waiting"), 1)).toMatchObject({
      glyph: "idle",
      word: "Implementing",
    });
    expect(nodeOf(implementing("error"), 1)).toMatchObject({
      glyph: "idle",
      word: "Session stopped",
    });
  });
});

describe("stepNodeOf, the text of a situation", () => {
  const withSituation = (step: Partial<Step>, situation: Situation) =>
    nodeOf(taskOf([makeStep({ number: 2, ...step })], { situations: [situation] }), 2).word;

  it.each<[string, string, string, Situation["place"], string]>([
    ["session_error", "error", "", STEP_2, "Session error · Implementer"],
    ["permission", "waiting", "", REVIEW_2, "Permission · Reviewer"],
    ["question", "waiting", "", STEP_2, "Question · Implementer"],
    ["reply", "waiting", "", REVIEW_2, "Reply · Reviewer"],
    ["worktree_unreadable", "error", "", STEP_2, "Can't read worktree"],
    ["step_review", "waiting", "staged", STEP_2, "Review · 40% staged"],
    ["step_review", "waiting", "approve", STEP_2, "Approve"],
    ["step_review", "waiting", "review", STEP_2, "Review"],
    ["step_empty", "waiting", "", STEP_2, "No changes"],
    ["divergence", "error", "", STEP_2, "Not as expected · Implementer"],
    ["divergence", "error", "", REVIEW_2, "Not as expected · Reviewer"],
  ])("%s %s → %s", (kind, group, form, place, text) => {
    expect(
      withSituation(
        { status: "implementing" },
        stepSituation(kind, group, place, { form, percent: 40 }),
      ),
    ).toBe(text);
  });

  it("step_blocked names the reason, or nothing without one", () => {
    const blocked = stepSituation("step_blocked", "error", STEP_2);
    expect(
      withSituation(
        { status: "blocked", block: { reason: "path_exists", detail: "", files: 0 } },
        blocked,
      ),
    ).toBe("Blocked · path exists");
    expect(withSituation({ status: "blocked" }, blocked)).toBe("Blocked");
  });
});

describe("stepNodeOf, the other situations", () => {
  it("counts them in +N, most severe first, with the tooltip listing the rest", () => {
    const task = taskOf([makeStep({ number: 2, status: "implementing" })], {
      situations: [
        stepSituation("question", "waiting", STEP_2, { id: "q", startedAt: AT(3) }),
        stepSituation("session_error", "error", REVIEW_2, { id: "e", startedAt: AT(10) }),
        stepSituation("permission", "waiting", STEP_2, { id: "p", startedAt: AT(30) }),
      ],
    });
    const node = nodeOf(task, 2);
    expect(node.word).toBe("Session error · Reviewer");
    expect(node.chip?.time).toBe("10m");
    expect(node.more).toEqual({
      count: 2,
      tooltip: "Permission · Implementer · 30m, Question · Implementer · 3m",
    });
    expect(node.situationIds).toEqual(["e", "p", "q"]);
  });
});

describe("stepNodeOf, the agent lines", () => {
  const working = (extra = {}) =>
    makeStepImplementer({
      sessionStatus: "working",
      processRunning: true,
      turnRunning: true,
      turnStartedAt: AT(2),
      ...extra,
    });
  const nodeWith = (step: Partial<Step>) =>
    nodeOf(taskOf([makeStep({ number: 1, status: "implementing", ...step })]), 1);

  it("an action: the short form on the line, the long one in the name, in mono", () => {
    const node = nodeWith({
      implementer: working({ actionLabel: "Edit", actionTarget: "/repo/internal/flow/graph.go" }),
    });
    expect(node.agents).toHaveLength(1);
    expect(node.agents[0]).toMatchObject({
      role: "Implementer",
      full: "Edit /repo/internal/flow/graph.go",
      mono: true,
      clock: "2m",
      clockTooltip: "Agent working on this turn for 2 minutes",
      spoken: "Implementer working for 2 minutes: Edit /repo/internal/flow/graph.go",
    });
    expect(node.agents[0]?.text.startsWith("Edit ")).toBe(true);
    expect(node.label).toContain(
      "Implementer working for 2 minutes: Edit /repo/internal/flow/graph.go.",
    );
  });

  it("no action: the word of the activity, not mono", () => {
    expect(nodeWith({ implementer: working() }).agents[0]).toMatchObject({
      text: "Thinking…",
      full: "Thinking…",
      mono: false,
      spoken: "Implementer working for 2 minutes: Thinking…",
    });
  });

  it("retrying and without a process", () => {
    expect(nodeWith({ implementer: working({ retryAttempt: 2 }) }).agents[0]?.text).toBe(
      "Retrying · attempt 2",
    );
    expect(nodeWith({ implementer: working({ processRunning: false }) }).agents[0]?.text).toBe(
      "Starting session…",
    );
    expect(nodeWith({ implementer: working({ turnRunning: false }) }).agents[0]?.text).toBe(
      "Working in the background…",
    );
  });

  it("the implementer comes first, and a session that does not work has no line", () => {
    const both = nodeWith({
      status: "agent_review",
      implementer: working({ actionLabel: "Edit", actionTarget: "a.go" }),
      reviewer: makeStepReviewer({
        sessionStatus: "working",
        processRunning: true,
        turnRunning: true,
        turnStartedAt: AT(1),
      }),
    });
    expect(both.agents.map((line) => line.role)).toEqual(["Implementer", "Reviewer"]);
    const idle = nodeWith({ implementer: makeStepImplementer({ sessionStatus: "waiting" }) });
    expect(idle.agents).toEqual([]);
  });
});

describe("stepNodeOf, where it leads", () => {
  const conversations = [
    makeTaskConversation({ stage: "step:1" }),
    makeTaskConversation({ stage: "step_review:1" }),
  ];

  it("a committed step leads to its earlier conversation when it exists", () => {
    expect(nodeOf(taskOf([DONE(1)], { conversations }), 1).open).toEqual({
      kind: "earlier",
      stage: "step:1",
    });
    expect(nodeOf(taskOf([DONE(1)]), 1).open).toEqual({ kind: "none" });
  });

  it("a step that has not started leads nowhere", () => {
    expect(nodeOf(taskOf([makeStep({ number: 1 })]), 1).open).toEqual({ kind: "none" });
  });

  it("an active step opens its conversation, and the node has no links of its own", () => {
    const some = nodeOf(
      taskOf([makeStep({ number: 1, status: "implementing", implementer: makeStepImplementer() })]),
      1,
    );
    expect(some.open).toEqual({ kind: "conversation" });
    expect(some).not.toHaveProperty("implementer");
    expect(some).not.toHaveProperty("reviewer");
    expect(nodeOf(taskOf([makeStep({ number: 1, status: "preparing" })]), 1).open).toEqual({
      kind: "conversation",
    });
  });

  it("names the file of the artifact", () => {
    expect(nodeOf(taskOf([makeStep({ number: 1, file: "1-a.md" })]), 1).file).toBe("steps/1-a.md");
  });
});

describe("stepNodeOf, the accessible name", () => {
  const plan = [
    DONE(1),
    makeStep({ number: 2, title: "Add the form", status: "implementing", dependsOn: [1] }),
    makeStep({ number: 3, title: "Add the page", dependsOn: [1, 2] }),
    makeStep({ number: 4, title: "Wire it", dependsOn: [2] }),
  ];

  it("a step waiting for the user", () => {
    const task = taskOf(plan, { situations: [stepSituation("question", "waiting", STEP_2)] });
    expect(nodeOf(task, 2).label).toBe(
      "Step 2, Add the form. waiting for you: Question · Implementer, for 5 minutes. Depends on step 1, committed. Steps 3 and 4 depend on it.",
    );
  });

  it("a step running", () => {
    const task = taskOf([
      DONE(1),
      makeStep({
        number: 2,
        title: "Add the form",
        status: "implementing",
        dependsOn: [1],
        implementer: makeStepImplementer({
          sessionStatus: "working",
          processRunning: true,
          turnRunning: true,
          turnStartedAt: AT(2),
          actionLabel: "Edit",
          actionTarget: "a.go",
        }),
      }),
      makeStep({ number: 3, title: "Add the page", dependsOn: [2] }),
    ]);
    expect(nodeOf(task, 2).label).toBe(
      "Step 2, Add the form. Implementing. Depends on step 1, committed. Step 3 depends on it. Implementer working for 2 minutes: Edit a.go.",
    );
  });

  it("a step committed, with no dependency and one that waits", () => {
    expect(nodeOf(taskOf(plan), 1).label).toBe(
      "Step 1, Step 1 title. Committed, a1b2c3d. Depends on no step. Steps 2 and 3 depend on it.",
    );
    expect(nodeOf(taskOf(plan), 3).label).toBe(
      "Step 3, Add the page. Not started. Depends on steps 1 and 2; waits for step 2.",
    );
  });
});

describe("graphSummaryOf", () => {
  it("counts committed, running and not started", () => {
    const task = taskOf([
      DONE(1),
      DONE(2),
      DONE(3),
      makeStep({ number: 4, status: "implementing" }),
      makeStep({ number: 5, status: "implementing" }),
      makeStep({ number: 6, dependsOn: [4] }),
      makeStep({ number: 7, dependsOn: [5] }),
    ]);
    expect(graphSummaryOf(task)).toEqual({
      title: "3 of 7 committed",
      body: "",
      counts: { running: 2, forYou: 0, errors: 0, notStarted: 2, paused: false },
      segments: { committed: 3, active: 2, notStarted: 2 },
    });
  });

  it("counts a step by its most severe situation: for you or error, and not as running", () => {
    const task = taskOf(
      [
        makeStep({ number: 1, status: "implementing" }),
        makeStep({ number: 2, status: "implementing" }),
        makeStep({ number: 3, status: "implementing" }),
      ],
      {
        situations: [
          stepSituation("question", "waiting", STEP_2, { id: "q" }),
          stepSituation(
            "session_error",
            "error",
            { kind: "step", stage: "", step: 3 },
            { id: "e" },
          ),
        ],
      },
    );
    const { counts, segments } = graphSummaryOf(task);
    expect(counts).toMatchObject({ running: 1, forYou: 1, errors: 1, notStarted: 0 });
    expect(segments).toEqual({ committed: 0, active: 3, notStarted: 0 });
  });

  it("does not count a situation of the closing group as waiting for you", () => {
    const task = taskOf([makeStep({ number: 2, status: "implementing" })], {
      situations: [stepSituation("question", "closing", STEP_2, { id: "c" })],
    });
    expect(graphSummaryOf(task).counts).toMatchObject({ running: 0, forYou: 0, errors: 0 });
  });

  it("says the pause", () => {
    const task = taskOf([DONE(1), makeStep({ number: 2, status: "implementing" })], {
      pausedAt: AT(1),
    });
    expect(graphSummaryOf(task).counts?.paused).toBe(true);
  });

  it("every step committed, in the implementation and in the PR stage", () => {
    const steps = [DONE(1), DONE(2)];
    expect(graphSummaryOf(taskOf(steps))).toEqual({
      title: "Every step is committed",
      body: "2 steps in dev/web. The pull request stage starts next.",
      counts: null,
      segments: null,
    });
    expect(graphSummaryOf(taskOf(steps, { stage: "pr" }))).toEqual({
      title: "Every step is committed",
      body: "2 steps in dev/web.",
      counts: null,
      segments: null,
    });
  });

  it("a plan without steps", () => {
    expect(graphSummaryOf(taskOf([]))).toEqual({
      title: "No steps were found",
      body: "The plan has no step files.",
      counts: null,
      segments: null,
    });
  });
});

describe("graphRequestOf", () => {
  it("is the most severe situation of any step, with its label and place", () => {
    const task = taskOf(
      [
        makeStep({ number: 2, status: "implementing" }),
        makeStep({ number: 5, status: "implementing" }),
      ],
      {
        situations: [
          stepSituation("question", "waiting", { kind: "step", stage: "", step: 5 }, { id: "q" }),
        ],
      },
    );
    expect(graphRequestOf(task, NOW)).toEqual({
      kind: "situation",
      failed: false,
      label: "Step 5 waits · Question",
      time: { short: "5m", long: "5 minutes" },
      step: 5,
      place: { kind: "step", stage: "", step: 5 },
      situationId: "q",
    });
  });

  it("an error wins over a wait and says so", () => {
    const task = taskOf(
      [
        makeStep({ number: 2, status: "implementing" }),
        makeStep({ number: 5, status: "implementing" }),
      ],
      {
        situations: [
          stepSituation("question", "waiting", { kind: "step", stage: "", step: 2 }),
          stepSituation("session_error", "error", { kind: "step", stage: "", step: 5 }),
        ],
      },
    );
    expect(graphRequestOf(task, NOW)).toMatchObject({
      kind: "situation",
      failed: true,
      label: "Step 5 · Session error",
      step: 5,
    });
  });

  it("paused: the first active step with something to approve", () => {
    const task = taskOf(
      [
        makeStep({ number: 2, status: "implementing" }),
        makeStep({ number: 3, status: "ready_to_approve" }),
      ],
      { pausedAt: AT(1) },
    );
    expect(graphRequestOf(task, NOW)).toMatchObject({
      kind: "paused",
      step: 3,
      label: expect.stringMatching(/^Step 3 · /),
    });
  });

  it("paused with nothing to ask, and nobody waiting, give nothing", () => {
    const steps = [makeStep({ number: 2, status: "implementing" })];
    expect(graphRequestOf(taskOf(steps, { pausedAt: AT(1) }), NOW)).toBeNull();
    expect(graphRequestOf(taskOf(steps), NOW)).toBeNull();
  });
});
