import { describe, expect, it } from "vitest";
import {
  approveDraftButton,
  blockRequestOf,
  conversationName,
  type OtherConversationModel,
  otherConversationOf as otherConversationOfStep,
  otherStepWaitingOf,
  type PendingRequest,
  pausedRequestOf as pausedRequestOfStep,
  pendingRequestOf,
  planRequestOf,
  retryLabelOf,
  screenSituationOf,
  screenStageOf as screenStageOfStep,
  sessionRequestOf,
  situationSession,
  type TaskRequestModel,
  taskRequestOf as taskRequestOfStep,
} from "@/features/task/request";
import { screenStepOf } from "@/features/task/step-status";
import { cloneMissingText } from "@/lib/repositories";
import type {
  AgentSession,
  Divergence,
  Entry,
  PullRequest,
  Repository,
  Situation,
  Step,
  TaskSummary,
} from "@/lib/wails";
import type { PrDraft, StepTab } from "@/store/app-store";
import {
  makeDivergence,
  makeEntry,
  makePRImplementer,
  makePRReport,
  makePullRequest,
  makeRepository,
  makeReview,
  makeReviewFinding,
  makeSituation,
  makeStep,
  makeStepImplementer,
  makeStepReviewer,
  makeTask,
  makeTaskConversation,
} from "@/test/wails-mock";

const NOW = Date.parse("2026-09-27T15:00:00Z");

// The step on screen is the one Go points at, unless a test chooses another.
const taskRequestOf = (
  task: TaskSummary,
  tab: StepTab,
  now: number,
  repository?: Repository | null,
  editedDraft?: PrDraft | null,
  pending?: PendingRequest | null,
  chosen?: number,
) =>
  taskRequestOfStep(task, screenStepOf(task, chosen), tab, now, repository, editedDraft, pending);
const pausedRequestOf = (task: TaskSummary, repository?: Repository | null) =>
  pausedRequestOfStep(task, screenStepOf(task, undefined), repository);
const screenStageOf = (task: TaskSummary, tab: StepTab, chosen?: number) =>
  screenStageOfStep(task, screenStepOf(task, chosen), tab);
const otherConversationOf = (task: TaskSummary, tab: StepTab, now: number, chosen?: number) =>
  otherConversationOfStep(task, screenStepOf(task, chosen), tab, now);
const NINE_MINUTES_AGO = new Date(NOW - 9 * 60_000).toISOString();
const REPOSITORY = makeRepository();

const STEP_PLACE = { kind: "step", stage: "", step: 4 };
const PR_PLACE = { kind: "pr", stage: "", step: 0 };

function situation(kind: string, group: string, form: string, place = PR_PLACE): Situation {
  return makeSituation({ id: `s-${kind}`, kind, group, form, place, startedAt: NINE_MINUTES_AGO });
}

/** Scene is a state of the task twice: waiting on its situation, and paused with the same state. */
interface Scene {
  waiting: TaskSummary;
  paused: TaskSummary;
}

function inStep(step: Partial<Step>, found: Situation): Scene {
  const task = (sessionStatus: string, situations: Situation[]) =>
    makeTask({
      stage: "implementation",
      currentStep: 4,
      sessionStatus,
      pausedAt: sessionStatus === "paused" ? "2026-09-27T14:52:00Z" : "",
      steps: [
        makeStep({
          number: 4,
          reviewMode: "manual",
          status: "in_review",
          worktreePath: "/w/add-login_step-4",
          ...step,
        }),
      ],
      situations,
    });
  return { waiting: task("waiting", [found]), paused: task("paused", []) };
}

function inPR(pr: Partial<PullRequest>, found: Situation): Scene {
  const task = (sessionStatus: string, situations: Situation[]) =>
    makeTask({
      stage: "pr",
      pr: makePullRequest({ prNumber: 1284, sessionStage: "pr_review", sessionStatus, ...pr }),
      situations,
    });
  return { waiting: task("waiting", [found]), paused: task("paused", []) };
}

// recorded is a structured pass recorded with a finding for each decision.
function recorded(decisions: string[], pass = 1) {
  return makePRReport({
    pass,
    findings: decisions.map((decision, index) =>
      makeReviewFinding({ number: index + 1, decision }),
    ),
  });
}

const NEXT_TO_DECIDE = {
  action: "nextToDecide",
  label: "Next to decide",
  variant: "secondary",
  shortcut: "Alt ↓",
  tooltip: "The next finding to decide · Alt+↓",
  loadingLabel: "",
} as const;
const APPROVE_REST = (left: number) => ({
  action: "approveRest" as const,
  label: "Approve the rest",
  variant: "secondary" as const,
  tooltip: `Approve the ${left} finding${left === 1 ? "" : "s"} not decided yet`,
  loadingLabel: "Approving…",
});
const APPLY_FINDINGS = {
  action: "applyFindings",
  label: "Apply approved",
  variant: "primary",
  loadingLabel: "Sending…",
} as const;

const WAIT = { short: "9m", long: "9 minutes", tone: "wait" } as const;
const ERROR = { short: "9m", long: "9 minutes", tone: "error" } as const;
const CLOSE = { short: "9m", long: "9 minutes", tone: "close" } as const;

const OPEN_IN_EDITOR = {
  action: "openInEditor",
  label: "Open in VS Code",
  variant: "secondary",
  shortcut: "Ctrl E",
  loadingLabel: "",
} as const;
const OPEN_PR = {
  action: "openPR",
  label: "Open PR",
  variant: "secondary",
  loadingLabel: "",
} as const;
const approve = (action: "approveStep" | "approvePR", disabledReason?: string) => ({
  action,
  label: "Approve",
  variant: "primary" as const,
  loadingLabel: "Approving…",
  ...(disabledReason === undefined ? {} : { disabledReason }),
});
const REVIEW_AGAIN = {
  action: "reviewAgain",
  label: "Review again",
  variant: "primary",
  loadingLabel: "Asking…",
  tooltip: "Review again reads GitHub and turns this into findings of a new pass.",
} as const;
const closeTask = (variant: "primary" | "secondary", disabledReason?: string) => ({
  action: "closeTask" as const,
  label: "Close task",
  variant,
  loadingLabel: "Closing…",
  ...(disabledReason === undefined ? {} : { disabledReason }),
});

const staged = (staged: number, total: number, error = "") =>
  makeReview({ staged, total, percent: Math.round((staged / total) * 100), error });

const DRAFT = { title: "Rate limit per API key", body: "Adds a limiter.", file: "pr.md" };

// Each situation of §4.2 and the paused state that would give it, on the same row: the two sources
// draw the same bar, the paused one quiet, without a chip.
describe("taskRequestOf and pausedRequestOf", () => {
  it.each<[string, Scene, TaskRequestModel]>([
    [
      "step_review, reviewing",
      inStep({ review: staged(5, 7) }, situation("step_review", "waiting", "review", STEP_PLACE)),
      {
        form: "tinted",
        glyph: "wait",
        label: "Review step 4",
        time: WAIT,
        progress: "5 of 7 files staged · 71%",
        status: "Review step 4",
        actions: [OPEN_IN_EDITOR, approve("approveStep", "Stage 2 more files")],
        situationId: "s-step_review",
        focus: "primary",
      },
    ],
    [
      "step_review, one file left",
      inStep({ review: staged(6, 7) }, situation("step_review", "waiting", "staged", STEP_PLACE)),
      {
        form: "tinted",
        glyph: "wait",
        label: "Review step 4",
        time: WAIT,
        progress: "6 of 7 files staged · 86%",
        status: "Review step 4",
        actions: [OPEN_IN_EDITOR, approve("approveStep", "Stage 1 more file")],
        situationId: "s-step_review",
        focus: "primary",
      },
    ],
    [
      "step_review, to approve",
      inStep(
        { status: "ready_to_approve", review: staged(7, 7) },
        situation("step_review", "waiting", "approve", STEP_PLACE),
      ),
      {
        form: "tinted",
        glyph: "wait",
        label: "Approve step 4",
        time: WAIT,
        progress: "7 of 7 files staged · 100%",
        status: "Approve step 4",
        actions: [OPEN_IN_EDITOR, approve("approveStep")],
        situationId: "s-step_review",
        focus: "primary",
      },
    ],
    [
      "step_review, after three rounds",
      inStep(
        { review: staged(5, 7), reviewFallback: "rounds_exhausted" },
        situation("step_review", "waiting", "review", STEP_PLACE),
      ),
      {
        form: "tinted",
        glyph: "wait",
        label: "Review step 4",
        time: WAIT,
        progress:
          "5 of 7 files staged · 71% · the agent review didn't come clean after three rounds",
        status: "Review step 4",
        actions: [OPEN_IN_EDITOR, approve("approveStep", "Stage 2 more files")],
        situationId: "s-step_review",
        focus: "primary",
      },
    ],
    [
      "step_review, the worktree unreadable",
      inStep(
        { review: staged(0, 0, "git status failed") },
        situation("step_review", "waiting", "review", STEP_PLACE),
      ),
      {
        form: "tinted",
        glyph: "wait",
        label: "Review step 4",
        time: WAIT,
        status: "Review step 4",
        actions: [OPEN_IN_EDITOR, approve("approveStep", "The worktree couldn't be read")],
        situationId: "s-step_review",
        focus: "primary",
      },
    ],
    [
      "step_empty",
      inStep({ status: "nothing_to_commit" }, situation("step_empty", "waiting", "", STEP_PLACE)),
      {
        form: "tinted",
        glyph: "wait",
        label: "Step 4 has no changes",
        time: WAIT,
        status: "Step 4 has no changes",
        actions: [
          {
            action: "discardStep",
            label: "Discard step 4…",
            variant: "secondary",
            loadingLabel: "",
          },
        ],
        situationId: "s-step_empty",
        focus: "primary",
      },
    ],
    [
      "draft",
      inPR(
        { status: "draft_ready", prNumber: 0, sessionStage: "pr", draft: DRAFT },
        situation("draft", "waiting", ""),
      ),
      {
        form: "tinted",
        glyph: "wait",
        label: "Draft to approve",
        time: WAIT,
        status: "Draft to approve",
        actions: [
          {
            action: "approveDraft",
            label: "Approve draft",
            variant: "primary",
            loadingLabel: "Approving…",
          },
          {
            action: "discardDraft",
            label: "Discard draft",
            variant: "secondary",
            loadingLabel: "",
          },
        ],
        situationId: "s-draft",
        focus: "primary",
      },
    ],
    [
      "draft, without a title",
      inPR(
        { status: "draft_ready", prNumber: 0, sessionStage: "pr", draft: { ...DRAFT, title: " " } },
        situation("draft", "waiting", ""),
      ),
      {
        form: "tinted",
        glyph: "wait",
        label: "Draft to approve",
        time: WAIT,
        status: "Draft to approve",
        actions: [
          {
            action: "approveDraft",
            label: "Approve draft",
            variant: "primary",
            loadingLabel: "Approving…",
            disabledReason: "Write a title and a description",
          },
          {
            action: "discardDraft",
            label: "Discard draft",
            variant: "secondary",
            loadingLabel: "",
          },
        ],
        situationId: "s-draft",
        focus: "primary",
      },
    ],
    [
      "changes_review",
      inPR(
        { status: "in_review", review: staged(3, 5) },
        situation("changes_review", "waiting", "review"),
      ),
      {
        form: "tinted",
        glyph: "wait",
        label: "Review changes",
        place: "PR review",
        time: WAIT,
        progress: "3 of 5 files staged · 60%",
        status: "Review changes · PR review",
        actions: [OPEN_IN_EDITOR, approve("approvePR", "Stage 2 more files")],
        situationId: "s-changes_review",
        focus: "primary",
      },
    ],
    [
      "findings, in text",
      inPR({ status: "awaiting_decision" }, situation("findings", "waiting", "")),
      {
        form: "tinted",
        glyph: "wait",
        label: "Decide findings",
        place: "PR review · pass 1",
        time: WAIT,
        status: "Decide findings · PR review · pass 1",
        actions: [],
        situationId: "s-findings",
        focus: "composer",
      },
    ],
    [
      "findings, to decide",
      inPR(
        { status: "awaiting_decision", currentPass: 1, reports: [recorded(["approved", ""])] },
        situation("findings", "waiting", "decide"),
      ),
      {
        form: "decision",
        glyph: "wait",
        label: "Decide findings",
        place: "PR review · pass 1",
        time: WAIT,
        progress: "1 of 2 decided",
        status: "Decide findings · PR review · pass 1",
        actions: [
          NEXT_TO_DECIDE,
          APPROVE_REST(1),
          { ...APPLY_FINDINGS, disabledReason: "Decide 1 more" },
        ],
        situationId: "s-findings",
        focus: "finding",
      },
    ],
    [
      "findings, ready to apply",
      inPR(
        {
          status: "awaiting_decision",
          currentPass: 1,
          reports: [recorded(["approved", "discarded"])],
        },
        situation("findings", "waiting", "apply"),
      ),
      {
        form: "decision",
        glyph: "wait",
        label: "Ready to apply",
        place: "PR review · pass 1",
        time: WAIT,
        progress: "1 approved finding goes to the implementer",
        status: "Ready to apply · PR review · pass 1",
        actions: [APPLY_FINDINGS],
        situationId: "s-findings",
        focus: "primary",
      },
    ],
    [
      "findings, with the worktree changed and the rewrite unreadable",
      inPR(
        {
          status: "awaiting_decision",
          currentPass: 2,
          reports: [recorded(["approved", ""], 2)],
          review: makeReview({ staged: 0, total: 2, percent: 0 }),
          unreadableReport: "no heading for the finding 3",
        },
        situation("findings", "waiting", "decide"),
      ),
      {
        form: "decision",
        glyph: "wait",
        label: "Decide findings",
        place: "PR review · pass 2",
        time: WAIT,
        progress: "1 of 2 decided · the worktree has changes · the rewritten report can't be read",
        progressTooltip:
          "They go to review with the changes of the approved findings. no heading for the finding 3",
        status: "Decide findings · PR review · pass 2",
        actions: [
          NEXT_TO_DECIDE,
          APPROVE_REST(1),
          { ...APPLY_FINDINGS, disabledReason: "Decide 1 more" },
        ],
        situationId: "s-findings",
        focus: "finding",
      },
    ],
    [
      "merge, with every finding of the pass discarded",
      inPR(
        {
          status: "done",
          currentPass: 1,
          reports: [recorded(["discarded", "discarded"])],
          unreadableReport: "no heading for the finding 3",
        },
        situation("merge", "waiting", "merge"),
      ),
      {
        form: "tinted",
        glyph: "wait",
        label: "Ready to merge",
        place: "#1284",
        time: WAIT,
        progress: "Nothing approved in pass 1 · the rewritten report can't be read",
        progressTooltip: "no heading for the finding 3",
        status: "Ready to merge · #1284",
        actions: [OPEN_PR],
        situationId: "s-merge",
        focus: "primary",
      },
    ],
    [
      "merge, waiting for the merge",
      inPR({ status: "done" }, situation("merge", "waiting", "merge")),
      {
        form: "tinted",
        glyph: "wait",
        label: "Ready to merge",
        place: "#1284",
        time: WAIT,
        status: "Ready to merge · #1284",
        actions: [OPEN_PR],
        situationId: "s-merge",
        focus: "primary",
      },
    ],
    [
      "merge, waiting for the merge without the clone",
      inPR({ status: "done", cloneMissing: true }, situation("merge", "waiting", "merge")),
      {
        form: "tinted",
        glyph: "wait",
        label: "Ready to merge",
        place: "#1284",
        time: WAIT,
        progress: cloneMissingText(REPOSITORY),
        status: "Ready to merge · #1284",
        actions: [OPEN_PR],
        situationId: "s-merge",
        focus: "primary",
      },
    ],
    [
      "merge, the closing offered without a confirmed merge",
      inPR({ status: "done", canClose: true }, situation("merge", "closing", "close")),
      {
        form: "closing",
        glyph: "close",
        label: "Ready to close",
        place: "#1284",
        time: CLOSE,
        progress:
          "Couldn't confirm the merge · Removes the worktree and the branch, then updates dev",
        status: "Ready to close · #1284",
        actions: [OPEN_PR, closeTask("primary")],
        situationId: "s-merge",
        focus: "primary",
      },
    ],
    [
      "merge, the closing offered after the merge couldn't be read",
      inPR(
        { status: "done", canClose: true, checkError: "gh: HTTP 502" },
        situation("merge", "closing", "close"),
      ),
      {
        form: "closing",
        glyph: "close",
        label: "Ready to close",
        place: "#1284",
        time: CLOSE,
        progress:
          "Couldn't confirm the merge · Removes the worktree and the branch, then updates dev",
        progressTooltip: "gh: HTTP 502",
        status: "Ready to close · #1284",
        actions: [OPEN_PR, closeTask("primary")],
        situationId: "s-merge",
        focus: "primary",
      },
    ],
    [
      "merge, merged",
      inPR({ status: "merged", canClose: true }, situation("merge", "closing", "close")),
      {
        form: "closing",
        glyph: "close",
        label: "Ready to close",
        place: "#1284 merged",
        time: CLOSE,
        progress: "Removes the worktree and the branch, then updates dev",
        status: "Ready to close · #1284 merged",
        actions: [closeTask("primary")],
        situationId: "s-merge",
        focus: "primary",
      },
    ],
    [
      "merge, merged without the clone",
      inPR({ status: "merged", cloneMissing: true }, situation("merge", "closing", "close")),
      {
        form: "closing",
        glyph: "close",
        label: "Ready to close",
        place: "#1284 merged",
        time: CLOSE,
        progress: "Removes the worktree and the branch, then updates dev",
        status: "Ready to close · #1284 merged",
        actions: [closeTask("primary", cloneMissingText(REPOSITORY))],
        situationId: "s-merge",
        focus: "bar",
      },
    ],
    [
      "pr_trouble, checks and a conflict",
      inPR(
        { status: "trouble", trouble: { failedChecks: ["lint", "test"], conflict: true } },
        situation("pr_trouble", "error", "checks_conflict"),
      ),
      {
        form: "error",
        glyph: "error",
        label: "Checks failed · conflict",
        time: ERROR,
        progress: "Failed: lint, test · Conflict with dev",
        status: "Checks failed · conflict",
        actions: [REVIEW_AGAIN],
        situationId: "s-pr_trouble",
        focus: "primary",
      },
    ],
    [
      "pr_trouble, the closing offered",
      inPR(
        { status: "trouble", canClose: true, trouble: { failedChecks: ["lint"], conflict: false } },
        situation("pr_trouble", "error", "checks"),
      ),
      {
        form: "error",
        glyph: "error",
        label: "Checks failed",
        time: ERROR,
        progress: "Failed: lint · Couldn't confirm the merge",
        status: "Checks failed",
        actions: [REVIEW_AGAIN, closeTask("secondary")],
        situationId: "s-pr_trouble",
        focus: "primary",
      },
    ],
    [
      "pr_trouble, the closing offered after the merge couldn't be read",
      inPR(
        {
          status: "trouble",
          canClose: true,
          checkError: "gh: HTTP 502",
          trouble: { failedChecks: [], conflict: true },
        },
        situation("pr_trouble", "error", "conflict"),
      ),
      {
        form: "error",
        glyph: "error",
        label: "Conflict with base",
        time: ERROR,
        progress: "Conflict with dev · Couldn't confirm the merge",
        progressTooltip: "gh: HTTP 502",
        status: "Conflict with base",
        actions: [REVIEW_AGAIN, closeTask("secondary")],
        situationId: "s-pr_trouble",
        focus: "primary",
      },
    ],
    [
      "pr_closed",
      inPR({ status: "pr_closed" }, situation("pr_closed", "error", "")),
      {
        form: "error",
        glyph: "error",
        label: "PR closed unmerged",
        place: "#1284",
        time: ERROR,
        status: "PR closed unmerged · #1284",
        actions: [
          { action: "deleteTask", label: "Delete task…", variant: "secondary", loadingLabel: "" },
        ],
        situationId: "s-pr_closed",
        focus: "primary",
      },
    ],
  ])("draws %s the same from both sources", (_name, scene, bar) => {
    expect(taskRequestOf(scene.waiting, "implementer", NOW, REPOSITORY)).toEqual(bar);
    expect(pausedRequestOf(scene.paused, REPOSITORY)).toEqual({
      ...bar,
      form: "quiet",
      glyph: "paused",
      time: undefined,
      situationId: null,
    });
    expect(taskRequestOf(scene.paused, "reviewer", NOW, REPOSITORY)).toEqual(
      pausedRequestOf(scene.paused, REPOSITORY),
    );
  });

  it("draws no bar for a paused step whose worktree became unreadable", () => {
    // review_failed carries the situation worktree_unreadable, which task 3 doesn't show; a paused
    // task in this state waits on nothing the bar can draw.
    const { paused } = inStep(
      { status: "review_failed", review: staged(0, 0, "git status failed") },
      situation("step_review", "waiting", "review", STEP_PLACE),
    );

    expect(pausedRequestOf(paused, REPOSITORY)).toBeNull();
    expect(taskRequestOf(paused, "implementer", NOW, REPOSITORY)).toBeNull();
  });

  it("draws ready_to_continue from its situation, and nothing once paused", () => {
    const task = (sessionStatus: string, situations: Situation[]) =>
      makeTask({
        stage: "tech_spec",
        revisiting: true,
        canContinue: true,
        sessionStatus,
        situations,
      });
    const found = situation("ready_to_continue", "waiting", "", {
      kind: "stage",
      stage: "tech_spec",
      step: 0,
    });

    expect(taskRequestOf(task("waiting", [found]), "implementer", NOW)).toEqual({
      form: "tinted",
      glyph: "wait",
      label: "Ready to continue",
      place: "Tech spec",
      time: WAIT,
      status: "Ready to continue · Tech spec",
      actions: [
        { action: "continue", label: "Continue", variant: "primary", loadingLabel: "Continuing…" },
      ],
      situationId: "s-ready_to_continue",
      focus: "primary",
    });
    expect(pausedRequestOf(task("paused", []))).toBeNull();
    expect(taskRequestOf(task("paused", []), "implementer", NOW)).toBeNull();
  });

  // The situations of task 4 reach the bar through taskRequestOf: the one of the conversation on
  // screen, with the wait.
  const REVIEWER_PLACE = { kind: "step_review", stage: "", step: 4 };
  const withReviewer = (found: Situation, overrides: Partial<TaskSummary> = {}) =>
    makeTask({
      stage: "implementation",
      currentStep: 4,
      steps: [
        makeStep({
          number: 4,
          status: "agent_review",
          reviewer: makeStepReviewer({ sessionStage: "step_review:4", lastError: "claude exited" }),
        }),
      ],
      situations: [found],
      ...overrides,
    });

  it("draws the question of the reviewer on its tab, with the questions pending", () => {
    const task = withReviewer(situation("question", "waiting", "", REVIEWER_PLACE));

    expect(
      taskRequestOf(task, "reviewer", NOW, null, null, { kind: "question", questions: 2 }),
    ).toMatchObject({
      label: "Question",
      place: "Reviewer",
      progress: "2 questions",
      time: WAIT,
      focus: "question",
    });
  });

  it("leaves the situation of the other tab to the bar of the other conversation", () => {
    const task = withReviewer(situation("question", "waiting", "", REVIEWER_PLACE));

    expect(taskRequestOf(task, "implementer", NOW)).toBeNull();
  });

  it("retries the session of the reviewer that stopped", () => {
    const task = withReviewer(situation("session_error", "error", "", REVIEWER_PLACE));

    expect(taskRequestOf(task, "reviewer", NOW)).toMatchObject({
      label: "Session error",
      place: "Reviewer",
      time: ERROR,
      actions: [{ action: "retrySession", label: "Retry reviewer", stage: "step_review:4" }],
      focus: "primary",
    });
  });

  it("draws the blocked step on the implementer's tab", () => {
    const task = makeTask({
      stage: "implementation",
      currentStep: 4,
      steps: [
        makeStep({
          number: 4,
          status: "blocked",
          block: { reason: "fetch_failed", detail: "", files: 0 },
        }),
      ],
      situations: [situation("step_blocked", "error", "", STEP_PLACE)],
    });

    expect(taskRequestOf(task, "implementer", NOW)).toMatchObject({
      label: "Step 4 blocked",
      place: "fetch failed",
      actions: [{ action: "retryStep", label: "Try again" }],
    });
  });

  it("offers the draft a failed opening left on the reply of the PR", () => {
    const task = makeTask({
      stage: "pr",
      pr: makePullRequest({ status: "awaiting_reply", sessionStage: "pr", draft: DRAFT }),
      situations: [situation("reply", "waiting", "")],
    });

    expect(taskRequestOf(task, "implementer", NOW)).toMatchObject({
      label: "Waiting for reply",
      place: "PR",
      actions: [{ action: "approveDraft", label: "Approve draft" }],
      focus: "primary",
    });
  });

  it("leaves the reason a report can't be read to the divergence on the reply of the PR review", () => {
    const task = makeTask({
      stage: "pr",
      pr: makePullRequest({
        sessionStage: "pr_review",
        currentPass: 1,
        reports: [makePRReport({ recorded: false, findings: [] })],
        unreadableReport: "no heading for the finding 3",
      }),
      situations: [situation("reply", "waiting", "")],
    });

    const request = taskRequestOf(task, "implementer", NOW);
    expect(request).toMatchObject({ label: "Waiting for reply", place: "Reviewer" });
    expect(request?.progress).toBeUndefined();
  });

  it("draws the findings of the PR review, the plan still invalid and the PR blocked", () => {
    const findings = makeTask({
      stage: "pr",
      pr: makePullRequest({ sessionStage: "pr_review" }),
      situations: [situation("findings", "waiting", "")],
    });
    const plan = makeTask({
      stage: "plan",
      planProblems: [{ file: "03.md", message: "no title" }],
      situations: [
        situation("plan_invalid", "waiting", "", { kind: "stage", stage: "plan", step: 0 }),
      ],
    });
    const blocked = makeTask({
      stage: "pr",
      pr: makePullRequest({ status: "blocked", block: { reason: "gh_missing", detail: "" } }),
      situations: [situation("pr_blocked", "error", "")],
    });

    expect(taskRequestOf(findings, "implementer", NOW)?.label).toBe("Decide findings");
    expect(taskRequestOf(plan, "implementer", NOW)?.label).toBe("Plan still invalid");
    expect(taskRequestOf(blocked, "implementer", NOW)).toMatchObject({
      label: "PR blocked",
      place: "gh not installed",
    });
  });

  it("draws the One-Shot step_empty with the discard of the implementation", () => {
    const task = makeTask({
      mode: "one_shot",
      stage: "implementation",
      currentStep: 1,
      steps: [makeStep({ number: 1, status: "nothing_to_commit" })],
      situations: [situation("step_empty", "waiting", "", { kind: "step", stage: "", step: 1 })],
    });

    expect(taskRequestOf(task, "implementer", NOW)?.actions).toEqual([
      {
        action: "discardStep",
        label: "Discard the implementation…",
        variant: "secondary",
        loadingLabel: "",
      },
    ]);
  });

  it("asks to wait for the agent before the draft is approved", () => {
    const task = makeTask({
      stage: "pr",
      pr: makePullRequest({
        status: "draft_ready",
        sessionStage: "pr",
        turnRunning: true,
        draft: DRAFT,
      }),
      situations: [situation("draft", "waiting", "")],
    });

    expect(taskRequestOf(task, "implementer", NOW)?.actions[0]?.disabledReason).toBe(
      "Wait for the agent to finish",
    );
  });

  it("disables approving the draft once the edited title is blank, even with a full draft on disk", () => {
    const task = makeTask({
      stage: "pr",
      pr: makePullRequest({ status: "draft_ready", sessionStage: "pr", draft: DRAFT }),
      situations: [situation("draft", "waiting", "")],
    });

    expect(
      taskRequestOf(task, "implementer", NOW, null, { title: " ", body: "still here" })?.actions[0]
        ?.disabledReason,
    ).toBe("Write a title and a description");
  });

  it("enables approving the draft once the user fills what the agent left blank", () => {
    const task = makeTask({
      stage: "pr",
      pr: makePullRequest({ status: "draft_ready", sessionStage: "pr", draft: null }),
      situations: [situation("draft", "waiting", "")],
    });

    expect(
      taskRequestOf(task, "implementer", NOW, null, {
        title: "Add the login form",
        body: "Closes #12",
      })?.actions[0]?.disabledReason,
    ).toBeUndefined();
  });
});

const STEP_4 = { kind: "step", stage: "", step: 4 };
const REVIEWER_4 = { kind: "step_review", stage: "", step: 4 };
const stagePlace = (stage: string) => ({ kind: "stage", stage, step: 0 });

const reviewer = (overrides: Partial<AgentSession> = {}) =>
  makeStepReviewer({ sessionStage: "step_review:4", ...overrides });

// stepTask is a task in step 4, under a pass of the agent review: it has both tabs.
function stepTask(
  task: Partial<TaskSummary> = {},
  step: Partial<Step> = {},
  situations: Situation[] = [],
): TaskSummary {
  return makeTask({
    stage: "implementation",
    currentStep: 4,
    steps: [
      makeStep({
        number: 4,
        status: "agent_review",
        reviewer: reviewer(),
        worktreePath: "/w/add-login_step-4",
        ...step,
      }),
    ],
    situations,
    ...task,
  });
}

function prTask(pr: Partial<PullRequest> = {}): TaskSummary {
  return makeTask({ stage: "pr", pr: makePullRequest({ prNumber: 1284, ...pr }) });
}

const SHOW = { action: "show", label: "Show", variant: "secondary", loadingLabel: "" } as const;

const retry = (label: string, stage: string) => ({
  action: "retrySession" as const,
  label,
  variant: "primary" as const,
  loadingLabel: "Retrying…",
  stage,
});

const TRY_AGAIN_STEP = {
  action: "retryStep",
  label: "Try again",
  variant: "primary",
  loadingLabel: "Checking…",
} as const;

describe("taskRequestOf, the code held by the review of the review center", () => {
  const HELD = "The review of web#1284 is fixing the code";
  const changes = (review: ReturnType<typeof staged>) =>
    inPR({ status: "ready_to_approve", review }, situation("changes_review", "waiting", "approve"))
      .waiting;
  const approveOf = (task: TaskSummary, held?: string) =>
    taskRequestOfStep(
      task,
      screenStepOf(task, undefined),
      "implementer",
      NOW,
      null,
      null,
      null,
      held,
    )?.actions.find((button) => button.action === "approvePR");

  it("holds Approve back while the review fixes the code", () => {
    expect(approveOf(changes(staged(2, 2)), HELD)?.disabledReason).toBe(HELD);
  });

  it("lets the files left to stage speak first", () => {
    expect(approveOf(changes(staged(1, 2)), HELD)?.disabledReason).toBe("Stage 1 more file");
  });

  it("holds Apply approved back on the paused bar too", () => {
    const task = inPR(
      {
        status: "awaiting_decision",
        currentPass: 1,
        reports: [recorded(["approved", "discarded"])],
      },
      situation("findings", "waiting", "apply"),
    ).paused;

    const request = pausedRequestOfStep(task, screenStepOf(task, undefined), null, null, HELD);

    expect(
      request?.actions.find((button) => button.action === "applyFindings")?.disabledReason,
    ).toBe(HELD);
  });
});

// The nine situations of task 4 come each from the function of its kinds, without the wait, which
// taskRequestOf adds.
describe("sessionRequestOf", () => {
  it.each<
    [
      string,
      Situation,
      TaskSummary,
      PendingRequest | null,
      boolean,
      PrDraft | null,
      TaskRequestModel,
    ]
  >([
    [
      "a question of the reviewer",
      situation("question", "waiting", "", REVIEWER_4),
      stepTask(),
      { kind: "question", questions: 1 },
      false,
      null,
      {
        form: "quiet",
        glyph: "wait",
        label: "Question",
        place: "Reviewer",
        status: "Question · Reviewer",
        actions: [SHOW],
        situationId: "s-question",
        focus: "question",
      },
    ],
    [
      "two questions of the PRD agent",
      situation("question", "waiting", "", stagePlace("prd")),
      makeTask({ stage: "prd" }),
      { kind: "question", questions: 2 },
      false,
      null,
      {
        form: "quiet",
        glyph: "wait",
        label: "Question",
        place: "PRD",
        progress: "2 questions",
        status: "Question · PRD",
        actions: [SHOW],
        situationId: "s-question",
        focus: "question",
      },
    ],
    [
      "a question before the transcript is read",
      situation("question", "waiting", "", STEP_4),
      stepTask(),
      null,
      false,
      null,
      {
        form: "quiet",
        glyph: "wait",
        label: "Question",
        place: "Implementer",
        status: "Question · Implementer",
        actions: [SHOW],
        situationId: "s-question",
        focus: "question",
      },
    ],
    [
      "a permission that defaults to no",
      situation("permission", "waiting", "", STEP_4),
      stepTask(),
      { kind: "permission", defaultToNo: true },
      false,
      null,
      {
        form: "quiet",
        glyph: "wait",
        label: "Permission",
        place: "Implementer",
        status: "Permission · Implementer",
        actions: [SHOW],
        situationId: "s-permission",
        focus: "permission",
      },
    ],
    [
      "a permission of the PR agent",
      situation("permission", "waiting", "", PR_PLACE),
      prTask({ sessionStage: "pr" }),
      { kind: "permission", defaultToNo: false },
      false,
      null,
      {
        form: "quiet",
        glyph: "wait",
        label: "Permission",
        place: "PR",
        status: "Permission · PR",
        actions: [SHOW],
        situationId: "s-permission",
        focus: "permission",
      },
    ],
    [
      "a reply in the tech spec",
      situation("reply", "waiting", "", stagePlace("tech_spec")),
      makeTask({ stage: "tech_spec" }),
      null,
      false,
      null,
      {
        form: "tinted",
        glyph: "wait",
        label: "Waiting for reply",
        place: "Tech spec",
        status: "Waiting for reply · Tech spec",
        actions: [],
        situationId: "s-reply",
        focus: "composer",
      },
    ],
    [
      "a reply in One-Shot planning",
      situation("reply", "waiting", "", stagePlace("one_shot")),
      makeTask({ mode: "one_shot", stage: "one_shot" }),
      null,
      false,
      null,
      {
        form: "tinted",
        glyph: "wait",
        label: "Waiting for reply",
        place: "Planning",
        status: "Waiting for reply · Planning",
        actions: [],
        situationId: "s-reply",
        focus: "composer",
      },
    ],
    [
      "a reply in the PR review",
      situation("reply", "waiting", "", PR_PLACE),
      prTask({ status: "awaiting_reply", sessionStage: "pr_review" }),
      null,
      false,
      null,
      {
        form: "tinted",
        glyph: "wait",
        label: "Waiting for reply",
        place: "Reviewer",
        status: "Waiting for reply · Reviewer",
        actions: [],
        situationId: "s-reply",
        focus: "composer",
      },
    ],
    [
      "a reply with the draft at hand",
      situation("reply", "waiting", "", PR_PLACE),
      prTask({ status: "awaiting_reply", prNumber: 0, sessionStage: "pr", draft: DRAFT }),
      null,
      true,
      null,
      {
        form: "tinted",
        glyph: "wait",
        label: "Waiting for reply",
        place: "PR",
        status: "Waiting for reply · PR",
        actions: [
          {
            action: "approveDraft",
            label: "Approve draft",
            variant: "primary",
            loadingLabel: "Approving…",
          },
        ],
        situationId: "s-reply",
        focus: "primary",
      },
    ],
    [
      "a reply with the draft at hand, its title emptied",
      situation("reply", "waiting", "", PR_PLACE),
      prTask({ status: "awaiting_reply", prNumber: 0, sessionStage: "pr", draft: DRAFT }),
      null,
      true,
      { title: " ", body: "Adds a limiter." },
      {
        form: "tinted",
        glyph: "wait",
        label: "Waiting for reply",
        place: "PR",
        status: "Waiting for reply · PR",
        actions: [
          {
            action: "approveDraft",
            label: "Approve draft",
            variant: "primary",
            loadingLabel: "Approving…",
            disabledReason: "Write a title and a description",
          },
        ],
        situationId: "s-reply",
        focus: "primary",
      },
    ],
    [
      "a session of the implementer that stopped",
      situation("session_error", "error", "", STEP_4),
      stepTask(
        {},
        {
          implementer: makeStepImplementer({
            sessionStage: "step:4",
            lastError: "claude exited with status 1",
          }),
        },
      ),
      null,
      false,
      null,
      {
        form: "error",
        glyph: "error",
        label: "Session error",
        place: "Implementer",
        status: "Session error · Implementer",
        actions: [retry("Retry implementer", "step:4")],
        situationId: "s-session_error",
        focus: "primary",
      },
    ],
    [
      "a session of the reviewer that stopped",
      situation("session_error", "error", "", REVIEWER_4),
      stepTask({}, { reviewer: reviewer({ lastError: "claude not found" }) }),
      null,
      false,
      null,
      {
        form: "error",
        glyph: "error",
        label: "Session error",
        place: "Reviewer",
        status: "Session error · Reviewer",
        actions: [retry("Retry reviewer", "step_review:4")],
        situationId: "s-session_error",
        focus: "primary",
      },
    ],
    [
      "a turn of the reviewer that failed",
      situation("session_error", "error", "", REVIEWER_4),
      stepTask(
        { lastError: "the implementer's error" },
        { reviewer: reviewer({ turnFailed: true }) },
      ),
      null,
      false,
      null,
      {
        form: "error",
        glyph: "error",
        label: "Session error",
        place: "Reviewer",
        status: "Session error · Reviewer",
        actions: [],
        situationId: "s-session_error",
        focus: "composer",
      },
    ],
    [
      "a session of the PRD agent that stopped",
      situation("session_error", "error", "", stagePlace("prd")),
      makeTask({ stage: "prd", lastError: "not logged in" }),
      null,
      false,
      null,
      {
        form: "error",
        glyph: "error",
        label: "Session error",
        place: "PRD",
        status: "Session error · PRD",
        actions: [retry("Retry PRD agent", "prd")],
        situationId: "s-session_error",
        focus: "primary",
      },
    ],
    [
      "a session of the PR review that stopped",
      situation("session_error", "error", "", PR_PLACE),
      prTask({ sessionStage: "pr_review", lastError: "claude exited" }),
      null,
      false,
      null,
      {
        form: "error",
        glyph: "error",
        label: "Session error",
        place: "Reviewer",
        status: "Session error · Reviewer",
        actions: [retry("Retry reviewer", "pr_review")],
        situationId: "s-session_error",
        focus: "primary",
      },
    ],
    [
      "a session error of an old state, without its error or a failed turn",
      situation("session_error", "error", "", stagePlace("plan")),
      makeTask({ stage: "plan" }),
      null,
      false,
      null,
      {
        form: "error",
        glyph: "error",
        label: "Session error",
        place: "Plan",
        status: "Session error · Plan",
        actions: [],
        situationId: "s-session_error",
        focus: "composer",
      },
    ],
  ])("draws %s", (_name, found, task, pending, draftAtHand, edited, bar) => {
    const session = situationSession(found, task);
    const actions = draftAtHand && task.pr !== null ? [approveDraftButton(task.pr, edited)] : [];
    expect(
      sessionRequestOf(found, session, conversationName(session.stage), pending, {
        label: "Waiting for reply",
        actions,
      }),
    ).toEqual(bar);
  });

  it("draws the reply of a review with its label and the reason, without an action", () => {
    const reason = "The report can't be read: finding 2 does not open with its location.";
    const found = situation("reply", "waiting", "", { kind: "review", stage: "review", step: 0 });

    expect(
      sessionRequestOf(found, { stage: "review", lastError: "" }, "pass 1", null, {
        label: "Waiting for the report",
        progress: reason,
        actions: [],
      }),
    ).toEqual({
      form: "tinted",
      glyph: "wait",
      label: "Waiting for the report",
      place: "pass 1",
      progress: reason,
      progressTooltip: reason,
      status: "Waiting for the report · pass 1",
      actions: [],
      situationId: "s-reply",
      focus: "composer",
    });
  });
});

describe("blockRequestOf", () => {
  const STEP_5 = { kind: "step", stage: "", step: 5 };
  const blocked = (reason: string, task: Partial<TaskSummary> = {}) =>
    stepTask(
      { currentStep: 5, ...task },
      { number: 5, status: "blocked", reviewer: null, block: { reason, detail: "", files: 0 } },
    );

  it.each<[string, string, TaskRequestModel["actions"]]>([
    [
      "dirty_worktree",
      "worktree not clean",
      [
        {
          action: "cleanAndStart",
          label: "Clean and start…",
          variant: "secondary",
          loadingLabel: "",
        },
        TRY_AGAIN_STEP,
      ],
    ],
    ["fetch_failed", "fetch failed", [TRY_AGAIN_STEP]],
    ["no_base_branch", "no base branch", [TRY_AGAIN_STEP]],
    ["path_exists", "path exists", [TRY_AGAIN_STEP]],
    ["branch_exists", "branch exists", [TRY_AGAIN_STEP]],
    ["git_failed", "git failed", [TRY_AGAIN_STEP]],
    [
      "clone_missing",
      "clone missing",
      [
        { action: "changePath", label: "Change path…", variant: "secondary", loadingLabel: "" },
        TRY_AGAIN_STEP,
      ],
    ],
  ])("draws a step blocked by %s", (reason, place, actions) => {
    expect(blockRequestOf(situation("step_blocked", "error", "", STEP_5), blocked(reason))).toEqual(
      {
        form: "error",
        glyph: "error",
        label: "Step 5 blocked",
        place,
        status: `Step 5 blocked · ${place}`,
        actions,
        situationId: "s-step_blocked",
        focus: "primary",
      },
    );
  });

  it("names the block of One-Shot after the implementation", () => {
    const task = blocked("fetch_failed", { mode: "one_shot" });

    expect(blockRequestOf(situation("step_blocked", "error", "", STEP_5), task)).toMatchObject({
      label: "Implementation blocked",
      status: "Implementation blocked · fetch failed",
    });
  });

  it("reads a block without its reason as git failing", () => {
    const task = stepTask({ currentStep: 5 }, { number: 5, status: "blocked", reviewer: null });

    expect(blockRequestOf(situation("step_blocked", "error", "", STEP_5), task)).toMatchObject({
      place: "git failed",
      actions: [TRY_AGAIN_STEP],
    });
  });

  it("draws the worktree that can't be read without an action, the focus on the bar", () => {
    expect(
      blockRequestOf(
        situation("worktree_unreadable", "error", "", STEP_4),
        stepTask({}, { status: "review_failed" }),
      ),
    ).toEqual({
      form: "error",
      glyph: "error",
      label: "Can't read worktree",
      status: "Can't read worktree",
      actions: [],
      situationId: "s-worktree_unreadable",
      focus: "bar",
    });
  });

  it.each([
    ["gh_missing", "gh not installed"],
    ["gh_unauthenticated", "gh not signed in"],
    ["gh_failed", "gh failed"],
    ["git_failed", "git failed"],
    ["no_worktree", "no worktree"],
    ["push_failed", "push failed"],
    ["open_failed", "opening failed"],
    ["receive_failed", "receive failed"],
  ])("draws a pull request blocked by %s", (reason, place) => {
    const task = prTask({ status: "blocked", block: { reason, detail: "" } });

    expect(blockRequestOf(situation("pr_blocked", "error", ""), task)).toEqual({
      form: "error",
      glyph: "error",
      label: "PR blocked",
      place,
      status: `PR blocked · ${place}`,
      actions: [
        { action: "retryPR", label: "Try again", variant: "primary", loadingLabel: "Trying…" },
      ],
      situationId: "s-pr_blocked",
      focus: "primary",
    });
  });
});

describe("planRequestOf", () => {
  const SHOW_PROBLEMS = {
    action: "showProblems",
    label: "Show problems",
    variant: "secondary",
    loadingLabel: "",
  } as const;
  const problem = (file: string) => ({ file, message: "no title" });

  it.each([
    [
      "three problems",
      [problem("steps/01.md"), problem("steps/02.md"), problem("steps/03.md")],
      "3 problems",
    ],
    ["one problem", [problem("steps/01.md")], "1 problem"],
    ["no problems read", null, undefined],
  ])("draws a plan still invalid with %s", (_name, planProblems, progress) => {
    const task = makeTask({ stage: "plan", planProblems });

    expect(planRequestOf(situation("plan_invalid", "error", "", stagePlace("plan")), task)).toEqual(
      {
        form: "tinted",
        glyph: "error",
        label: "Plan still invalid",
        ...(progress === undefined ? {} : { progress }),
        status: "Plan still invalid",
        actions: [SHOW_PROBLEMS],
        situationId: "s-plan_invalid",
        focus: "composer",
      },
    );
  });
});

describe("retryLabelOf", () => {
  it.each([
    ["prd", "Retry PRD agent"],
    ["tech_spec", "Retry tech spec agent"],
    ["plan", "Retry plan agent"],
    ["one_shot", "Retry planning agent"],
    ["step:4", "Retry implementer"],
    ["step_review:4", "Retry reviewer"],
    ["pr", "Retry PR agent"],
    ["pr_review", "Retry reviewer"],
    ["pr_fix", "Retry implementer"],
    ["", "Retry"],
  ])("names the retry of %s", (stage, label) => {
    expect(retryLabelOf(stage)).toBe(label);
  });
});

describe("otherConversationOf", () => {
  const onStep = (kind: string, group = "waiting") => ({
    ...situation(kind, group, "", STEP_4),
    id: `step-${kind}`,
  });
  const onReviewer = (kind: string, group = "waiting") => ({
    ...situation(kind, group, "", REVIEWER_4),
    id: `reviewer-${kind}`,
  });
  const TIME = { short: "9m", long: "9 minutes" };

  it.each<[string, StepTab, Situation, OtherConversationModel]>([
    [
      "the reviewer's question",
      "implementer",
      onReviewer("question"),
      {
        failed: false,
        label: "The reviewer waits · Question",
        goLabel: "Go to reviewer",
        goTab: "reviewer",
        slot: 4,
        status: "The reviewer waits · Question",
        situationId: "reviewer-question",
        time: TIME,
      },
    ],
    [
      "the reviewer's permission",
      "implementer",
      onReviewer("permission"),
      {
        failed: false,
        label: "The reviewer waits · Permission",
        goLabel: "Go to reviewer",
        goTab: "reviewer",
        slot: 4,
        status: "The reviewer waits · Permission",
        situationId: "reviewer-permission",
        time: TIME,
      },
    ],
    [
      "the reviewer waiting for a reply",
      "implementer",
      onReviewer("reply"),
      {
        failed: false,
        label: "The reviewer waits · Reply",
        goLabel: "Go to reviewer",
        goTab: "reviewer",
        slot: 4,
        status: "The reviewer waits · Reply",
        situationId: "reviewer-reply",
        time: TIME,
      },
    ],
    [
      "the reviewer's session error",
      "implementer",
      onReviewer("session_error", "error"),
      {
        failed: true,
        label: "Session error · Reviewer",
        goLabel: "Go to reviewer",
        goTab: "reviewer",
        slot: 4,
        status: "Session error · Reviewer",
        situationId: "reviewer-session_error",
        time: TIME,
      },
    ],
    [
      "the implementer's question",
      "reviewer",
      onStep("question"),
      {
        failed: false,
        label: "The implementer waits · Question",
        goLabel: "Go to implementer",
        goTab: "implementer",
        slot: 4,
        status: "The implementer waits · Question",
        situationId: "step-question",
        time: TIME,
      },
    ],
    [
      "the implementer's session error",
      "reviewer",
      onStep("session_error", "error"),
      {
        failed: true,
        label: "Session error · Implementer",
        goLabel: "Go to implementer",
        goTab: "implementer",
        slot: 4,
        status: "Session error · Implementer",
        situationId: "step-session_error",
        time: TIME,
      },
    ],
  ])("points to %s", (_name, tab, found, bar) => {
    expect(otherConversationOf(stepTask({}, {}, [found]), tab, NOW)).toEqual(bar);
  });

  it.each<[string, StepTab, TaskSummary]>([
    [
      "both conversations ask",
      "implementer",
      stepTask({}, {}, [onStep("permission"), onReviewer("question")]),
    ],
    ["the conversation on screen asks", "reviewer", stepTask({}, {}, [onReviewer("question")])],
    ["nothing asks", "implementer", stepTask()],
    [
      "the step asks for its review, on both tabs",
      "reviewer",
      stepTask({}, { status: "in_review" }, [onStep("step_review")]),
    ],
    [
      "the step asks for something no conversation asks",
      "reviewer",
      stepTask({}, { status: "review_failed" }, [onStep("worktree_unreadable", "error")]),
    ],
    [
      "the step has one tab",
      "implementer",
      stepTask({}, { status: "implementing", reviewer: null }, [onReviewer("question")]),
    ],
    [
      "the step has no conversation yet",
      "implementer",
      stepTask({}, { status: "preparing" }, [onReviewer("question")]),
    ],
    [
      "the task is in its pull request",
      "implementer",
      stepTask({ stage: "pr" }, {}, [onReviewer("question")]),
    ],
  ])("draws nothing when %s", (_name, tab, task) => {
    expect(otherConversationOf(task, tab, NOW)).toBeNull();
  });
});

describe("pendingRequestOf", () => {
  const pendingPermission = makeEntry("permission");
  const answered = (entry: Entry): Entry =>
    entry.question !== null
      ? { ...entry, question: { ...entry.question, status: "answered" } }
      : { ...entry, permission: entry.permission && { ...entry.permission, status: "allowed" } };

  it.each<[string, Entry[], PendingRequest | null]>([
    ["a conversation that asks nothing", [makeEntry("assistant")], null],
    ["a pending question", [makeEntry("question")], { kind: "question", questions: 1 }],
    [
      "a pending permission that defaults to no",
      [
        {
          ...pendingPermission,
          permission: pendingPermission.permission && {
            ...pendingPermission.permission,
            defaultToNo: true,
          },
        },
      ],
      { kind: "permission", defaultToNo: true },
    ],
    ["a question already answered", [answered(makeEntry("question"))], null],
    [
      "an answered permission before a pending question",
      [answered(makeEntry("permission")), makeEntry("question")],
      { kind: "question", questions: 1 },
    ],
  ])("reads %s", (_name, entries, pending) => {
    expect(pendingRequestOf(entries)).toEqual(pending);
  });
});

describe("screenStageOf", () => {
  const implementing = makeTask({
    stage: "implementation",
    currentStep: 2,
    steps: [makeStep({ number: 2, reviewer: makeStepReviewer({ sessionStage: "step_review:2" }) })],
  });

  it.each<[string, TaskSummary, StepTab, string]>([
    [
      "the stage before the implementation",
      makeTask({ stage: "tech_spec" }),
      "implementer",
      "tech_spec",
    ],
    ["the implementer's tab", implementing, "implementer", "step:2"],
    ["the reviewer's tab", implementing, "reviewer", "step_review:2"],
    [
      "the reviewer's tab of a step without one",
      makeTask({ stage: "implementation", currentStep: 1, steps: [makeStep()] }),
      "reviewer",
      "step:1",
    ],
    [
      "the pull request",
      makeTask({ stage: "pr", pr: makePullRequest({ sessionStage: "pr_review" }) }),
      "implementer",
      "pr_review",
    ],
    ["the PR stage before its session", makeTask({ stage: "pr", pr: null }), "implementer", ""],
  ])("is %s", (_name, task, tab, stage) => {
    expect(screenStageOf(task, tab)).toBe(stage);
  });
});

describe("the request of the review of the pull request with two conversations", () => {
  const FIX_PLACE = { kind: "pr_fix", stage: "", step: 0 };
  const reviewed = (
    task: Partial<TaskSummary> = {},
    pr: Partial<PullRequest> = {},
    situations: Situation[] = [],
  ): TaskSummary =>
    makeTask({
      stage: "pr",
      prReviewMode: "agent",
      conversations: [makeTaskConversation({ stage: "pr_review" })],
      pr: makePullRequest({
        status: "addressing_review",
        prNumber: 1284,
        sessionStage: "pr_review",
        implementer: makePRImplementer(),
        ...pr,
      }),
      situations,
      ...task,
    });
  const ofReviewer = (kind: string, group = "waiting") => situation(kind, group, "", PR_PLACE);
  const ofFix = (kind: string, group = "waiting") => situation(kind, group, "", FIX_PLACE);

  describe("screenStageOf", () => {
    it.each<[string, StepTab, string]>([
      ["the implementer's tab", "implementer", "pr_fix"],
      ["the reviewer's tab", "reviewer", "pr_review"],
    ])("is the conversation of %s", (_name, tab, stage) => {
      expect(screenStageOf(reviewed(), tab)).toBe(stage);
    });

    it("falls back to the reviewer's conversation once the review closed its session", () => {
      expect(screenStageOf(reviewed({}, { sessionStage: "" }), "reviewer")).toBe("pr_review");
    });
  });

  describe("the bar by tab", () => {
    it("asks the implementer's question only on its tab", () => {
      const task = reviewed({}, { implementer: makePRImplementer() }, [ofFix("question")]);

      expect(taskRequestOf(task, "implementer", NOW)).toMatchObject({
        label: "Question",
        place: "Implementer",
      });
      expect(taskRequestOf(task, "reviewer", NOW)).toBeNull();
    });

    it("asks the reviewer's question only on its tab", () => {
      const task = reviewed({}, {}, [ofReviewer("question")]);

      expect(taskRequestOf(task, "reviewer", NOW)).toMatchObject({
        label: "Question",
        place: "Reviewer",
      });
      expect(taskRequestOf(task, "implementer", NOW)).toBeNull();
    });

    it("draws the findings on both tabs", () => {
      const task = reviewed({}, { status: "awaiting_decision", currentPass: 1 }, [
        situation("findings", "waiting", "text"),
      ]);

      expect(taskRequestOf(task, "reviewer", NOW)?.label).toBe("Decide findings");
      expect(taskRequestOf(task, "implementer", NOW)?.label).toBe("Decide findings");
    });

    it("names the retry of the implementer's session that stopped", () => {
      const task = reviewed(
        {},
        { implementer: makePRImplementer({ lastError: "claude exited" }) },
        [ofFix("session_error", "error")],
      );

      expect(taskRequestOf(task, "implementer", NOW)).toMatchObject({
        label: "Session error",
        place: "Implementer",
        actions: [retry("Retry implementer", "pr_fix")],
      });
    });
  });

  describe("situationSession", () => {
    it("is the session of the implementer, with its error", () => {
      const task = reviewed({}, { implementer: makePRImplementer({ lastError: "boom" }) });

      expect(situationSession(ofFix("session_error", "error"), task)).toEqual({
        stage: "pr_fix",
        lastError: "boom",
      });
    });
  });

  describe("conversationName", () => {
    it.each([
      ["pr_review", "Reviewer"],
      ["pr_fix", "Implementer"],
    ])("calls %s %s", (stage, name) => {
      expect(conversationName(stage)).toBe(name);
    });
  });

  describe("otherConversationOf", () => {
    it("points to the implementer's question from the reviewer's tab, in the slot of the PR", () => {
      const task = reviewed({}, {}, [ofFix("question")]);

      expect(otherConversationOf(task, "reviewer", NOW)).toEqual({
        failed: false,
        label: "The implementer waits · Question",
        goLabel: "Go to implementer",
        goTab: "implementer",
        slot: 0,
        status: "The implementer waits · Question",
        situationId: "s-question",
        time: { short: "9m", long: "9 minutes" },
      });
    });

    it("points to the reviewer's session error from the implementer's tab", () => {
      const task = reviewed({}, {}, [ofReviewer("session_error", "error")]);

      expect(otherConversationOf(task, "implementer", NOW)).toMatchObject({
        failed: true,
        label: "Session error · Reviewer",
        goLabel: "Go to reviewer",
        goTab: "reviewer",
        slot: 0,
      });
    });

    it.each<[string, StepTab, Situation[]]>([
      ["both conversations ask", "reviewer", [ofReviewer("question"), ofFix("question")]],
      ["the conversation on screen asks", "reviewer", [ofReviewer("question")]],
      ["nothing asks", "implementer", []],
      [
        "the pull request asks for the findings, on both tabs",
        "reviewer",
        [ofReviewer("findings")],
      ],
      [
        "the pull request asks for the findings, on the other tab",
        "implementer",
        [ofReviewer("findings")],
      ],
    ])("is none when %s", (_name, tab, situations) => {
      expect(otherConversationOf(reviewed({}, {}, situations), tab, NOW)).toBeNull();
    });

    it("is none before the reviewer has its conversation", () => {
      const task = reviewed({ conversations: [] }, {}, [ofFix("question")]);

      expect(otherConversationOf(task, "reviewer", NOW)).toBeNull();
    });
  });

  describe("the fallback of the agent review on the bar", () => {
    it("tells the commit that didn't happen on the changes to review", () => {
      const task = reviewed(
        { prReviewMode: "manual", prReviewFallback: "commit_failed" },
        {
          status: "in_review",
          review: staged(2, 3),
        },
      );
      const found = situation("changes_review", "waiting", "");

      expect(taskRequestOf({ ...task, situations: [found] }, "reviewer", NOW)?.progress).toBe(
        "2 of 3 files staged · 67% · the commit after the agent review didn't happen",
      );
    });

    it("keeps the changes bar as it was for the other fallbacks", () => {
      const task = reviewed(
        { prReviewMode: "manual", prReviewFallback: "taken_over" },
        {
          status: "in_review",
          review: staged(2, 3),
        },
      );
      const found = situation("changes_review", "waiting", "");

      expect(taskRequestOf({ ...task, situations: [found] }, "reviewer", NOW)?.progress).toBe(
        "2 of 3 files staged · 67%",
      );
    });
  });
});

describe("the bar of a divergence", () => {
  const DIVERGED = "Not as expected";

  const inStepDiverged = (divergence: Divergence, sessionStatus = "waiting") =>
    makeTask({
      stage: "implementation",
      currentStep: 4,
      sessionStatus,
      pausedAt: sessionStatus === "paused" ? "2026-09-27T14:52:00Z" : "",
      steps: [makeStep({ number: 4, reviewMode: "manual", status: "diverged", divergence })],
      situations:
        sessionStatus === "paused"
          ? []
          : [situation("divergence", "error", "", { kind: "step", stage: "", step: 4 })],
    });

  const inPRDiverged = (divergence: Divergence, pr: Partial<PullRequest> = {}) =>
    makeTask({
      stage: "pr",
      pr: makePullRequest({ prNumber: 0, status: "diverged", sessionStage: "pr", ...pr }),
      divergence,
      situations: [situation("divergence", "error", "")],
    });

  it("draws what the app expected and found, with its two ways out of a missing commit", () => {
    const divergence = makeDivergence({
      stage: "step:4",
      kind: "commit_missing",
      branch: "feature/login",
      commit: "abc1234",
      files: 4,
    });

    expect(taskRequestOf(inStepDiverged(divergence), "implementer", NOW)).toEqual({
      form: "error",
      glyph: "error",
      label: DIVERGED,
      place: "Implementer",
      time: ERROR,
      progress:
        "Expected a commit on feature/login after abc1234 · found no commit, and 4 files changed in the worktree",
      progressTooltip:
        "MySpec expected a commit on feature/login after abc1234. It found no commit, and 4 files changed in the worktree.",
      status: "Not as expected · Implementer",
      actions: [
        {
          action: "askAgain",
          label: "Ask the agent again",
          variant: "primary",
          loadingLabel: "Asking…",
        },
        {
          action: "checkAgain",
          label: "Check again",
          variant: "secondary",
          loadingLabel: "Checking…",
        },
      ],
      situationId: "s-divergence",
      focus: "primary",
    });
  });

  it("lists the files of a conflict left unresolved in the tooltip, with the implementer to ask again", () => {
    const divergence = makeDivergence({
      stage: "step:4",
      kind: "conflict_unresolved",
      conflicts: ["a.go", "b/c.go"],
    });

    expect(taskRequestOf(inStepDiverged(divergence), "implementer", NOW)).toMatchObject({
      progress: "Expected the conflict resolved · found 2 files still in conflict",
      progressTooltip:
        "MySpec expected the conflict resolved. It found 2 files still in conflict: a.go, b/c.go.",
      actions: [
        { action: "askAgain", label: "Ask the implementer again", variant: "primary" },
        { action: "checkAgain", label: "Check again", variant: "secondary" },
      ],
    });
  });

  it("offers only to check again a commit git refused to bring onto the branch of the task", () => {
    const divergence = makeDivergence({
      stage: "step:4",
      kind: "merge_failed",
      branch: "feature/login",
      reason: "not possible to fast-forward",
    });

    expect(taskRequestOf(inStepDiverged(divergence), "implementer", NOW)).toMatchObject({
      progress:
        "Expected the commit of step 4 on feature/login · found git refused it: not possible to fast-forward",
      actions: [{ action: "checkAgain", label: "Check again", variant: "primary" }],
    });
  });

  it("is quiet, without a chip, while the task is paused", () => {
    const divergence = makeDivergence({ stage: "step:4", kind: "commit_missing", files: 0 });
    const paused = inStepDiverged(divergence, "paused");

    expect(taskRequestOf(paused, "implementer", NOW)).toMatchObject({
      form: "quiet",
      glyph: "paused",
      label: DIVERGED,
      situationId: null,
    });
    expect(pausedRequestOf(paused)?.time).toBeUndefined();
  });

  it("names the conversation of the reviewer", () => {
    const divergence = makeDivergence({
      stage: "step_review:4",
      kind: "report_missing",
      pass: 1,
      path: "step-reviews/step-4-pass-1.md",
    });
    const task = inStepDiverged(divergence);
    task.situations = [
      situation("divergence", "error", "", { kind: "step_review", stage: "", step: 4 }),
    ];
    task.steps = [
      makeStep({
        number: 4,
        status: "diverged",
        divergence,
        reviewer: makeStepReviewer({ sessionStage: "step_review:4" }),
      }),
    ];

    expect(taskRequestOf(task, "reviewer", NOW)).toMatchObject({
      place: "Reviewer",
      actions: [{ label: "Ask the reviewer again" }, { label: "Check again" }],
    });
  });

  it("offers one adoption for each pull request the app found", () => {
    const divergence = makeDivergence({
      stage: "pr",
      kind: "prs_ambiguous",
      branch: "feature/login",
      prs: [
        { number: 12, url: "", base: "main", head: "feature/login" },
        { number: 14, url: "", base: "main", head: "feature/login" },
      ],
    });

    expect(taskRequestOf(inPRDiverged(divergence), "reviewer", NOW)).toMatchObject({
      place: "PR",
      progress: "Expected one pull request from feature/login · found #12 and #14",
      actions: [
        { action: "adopt", label: "Adopt #12", variant: "primary", choice: "12" },
        { action: "adopt", label: "Adopt #14", variant: "secondary", choice: "14" },
        { action: "checkAgain", label: "Check again", variant: "secondary" },
      ],
    });
  });

  it("opens the pull request with the approval of the draft", () => {
    const divergence = makeDivergence({ stage: "pr", kind: "pr_not_opened", base: "main" });
    const task = inPRDiverged(divergence, { draft: DRAFT });

    expect(taskRequestOf(task, "reviewer", NOW)?.actions).toEqual([
      {
        action: "approveDraft",
        label: "Open the pull request",
        variant: "primary",
        loadingLabel: "Opening…",
      },
      {
        action: "checkAgain",
        label: "Check again",
        variant: "secondary",
        loadingLabel: "Checking…",
      },
    ]);
  });

  it("puts the implementer of the review of the pull request in its place", () => {
    const divergence = makeDivergence({
      stage: "pr_fix",
      kind: "no_changes",
      approved: 2,
      pass: 1,
    });
    const task = inPRDiverged(divergence, { prNumber: 1284, sessionStage: "pr_review" });
    task.situations = [
      situation("divergence", "error", "", { kind: "pr_fix", stage: "", step: 0 }),
    ];
    task.conversations = [makeTaskConversation({ stage: "pr_review" })];

    expect(taskRequestOf(task, "implementer", NOW)).toMatchObject({
      place: "Implementer",
      progress: "Expected changes for the 2 approved findings of pass 1 · found no file changed",
      actions: [
        { action: "adopt", label: "Continue without changes", variant: "primary", choice: "" },
        { action: "askAgain", label: "Ask the implementer again" },
        { action: "checkAgain", label: "Check again" },
      ],
    });
  });
});

describe("two active steps", () => {
  const place = (kind: string, step: number) => ({ kind, stage: "", step });
  const OLDER = new Date(NOW - 20 * 60_000).toISOString();

  /** twoActive is a task with the steps 4 and 5 running, each asking what its situation says. */
  function twoActive(situations: Situation[], steps: Partial<Step>[] = [{}, {}]): TaskSummary {
    return makeTask({
      stage: "implementation",
      currentStep: 4,
      activeSteps: [4, 5],
      steps: [
        makeStep({
          number: 4,
          reviewMode: "manual",
          status: "implementing",
          worktreePath: "/w/step-4",
          implementer: makeStepImplementer({ sessionStage: "step:4" }),
          ...steps[0],
        }),
        makeStep({
          number: 5,
          reviewMode: "manual",
          status: "implementing",
          worktreePath: "/w/step-5",
          implementer: makeStepImplementer({ sessionStage: "step:5" }),
          ...steps[1],
        }),
      ],
      situations,
    });
  }

  it("draws the bar of the situation of the step on screen", () => {
    const task = twoActive(
      [situation("step_review", "waiting", "", place("step", 5))],
      [{}, { status: "in_review" }],
    );

    expect(taskRequestOf(task, "implementer", NOW, null, null, null, 4)).toBeNull();
    expect(taskRequestOf(task, "implementer", NOW, null, null, null, 5)).toMatchObject({
      label: "Review step 5",
    });
  });

  it("names the stage of the conversation on screen by the step on screen", () => {
    const task = twoActive([]);

    expect(screenStageOf(task, "implementer", 4)).toBe("step:4");
    expect(screenStageOf(task, "implementer", 5)).toBe("step:5");
  });

  it("reads the error of the implementer of the step the situation is in", () => {
    const stopped = situation("session_error", "error", "", place("step", 5));
    const task = twoActive(
      [stopped],
      [
        {},
        {
          implementer: makeStepImplementer({
            sessionStage: "step:5",
            lastError: "claude exited with status 1",
          }),
        },
      ],
    );

    expect(taskRequestOf(task, "implementer", NOW, null, null, null, 5)?.actions).toEqual([
      retry("Retry implementer", "step:5"),
    ]);
    expect(situationSession(stopped, task)).toEqual({
      stage: "step:5",
      lastError: "claude exited with status 1",
    });
  });

  it("draws the divergence of the step on screen, with the buttons of its conversation", () => {
    const divergence = makeDivergence({ stage: "step:5", kind: "conflict_unresolved" });
    const task = twoActive(
      [situation("divergence", "error", "", place("step", 5))],
      [{}, { status: "diverged", divergence }],
    );

    expect(taskRequestOf(task, "implementer", NOW, null, null, null, 4)).toBeNull();
    expect(taskRequestOf(task, "implementer", NOW, null, null, null, 5)).toMatchObject({
      label: "Not as expected",
      place: "Implementer",
    });
  });

  it("holds every active step while the task is paused, drawing the quiet bar of the one on screen", () => {
    const task = {
      ...twoActive([], [{}, { status: "ready_to_approve" }]),
      pausedAt: "2026-09-27T14:52:00Z",
    };

    expect(taskRequestOf(task, "implementer", NOW, null, null, null, 4)).toBeNull();
    expect(taskRequestOf(task, "implementer", NOW, null, null, null, 5)).toMatchObject({
      form: "quiet",
      glyph: "paused",
      label: "Approve step 5",
    });
  });

  it("disables Open in VS Code while the step on screen has no place yet", () => {
    const task = twoActive(
      [situation("step_review", "waiting", "", place("step", 5))],
      [{}, { status: "in_review", worktreePath: "" }],
    );
    const open = taskRequestOf(task, "implementer", NOW, null, null, null, 5)?.actions[0];

    expect(open).toMatchObject({
      action: "openInEditor",
      disabledReason: "The worktree doesn't exist yet",
    });
  });

  describe("otherStepWaitingOf", () => {
    const waits = (kind: string, group: string, step: number, startedAt = NINE_MINUTES_AGO) =>
      makeSituation({
        id: `s-${kind}-${step}`,
        kind,
        group,
        place: place("step", step),
        startedAt,
      });
    const other = (task: TaskSummary, chosen: number) => {
      const step = screenStepOf(task, chosen);
      return otherStepWaitingOf(task, step, screenSituationOf(task, step, "implementer"), NOW);
    };

    it("shows the step that waits when the step on screen asks nothing", () => {
      const task = twoActive([waits("question", "waiting", 5)]);

      expect(other(task, 4)).toMatchObject({
        failed: false,
        label: "Step 5 waits · Question",
        goLabel: "Go to step 5",
        place: place("step", 5),
        situationId: "s-question-5",
      });
      expect(other(task, 5)).toBeNull();
    });

    it("shows it over a less severe situation of the step on screen, not over an equal one", () => {
      const task = twoActive([waits("session_error", "error", 5), waits("question", "waiting", 4)]);

      expect(other(task, 4)).toMatchObject({ failed: true, label: "Step 5 · Session error" });
      const same = twoActive([
        waits("question", "waiting", 4, OLDER),
        waits("question", "waiting", 5),
      ]);
      expect(other(same, 4)).toBeNull();
      // The same group never leads away, however much older the other wait is.
      expect(other(same, 5)).toBeNull();
    });

    it("picks the most severe and then the oldest of the other steps", () => {
      const task = makeTask({
        ...twoActive([]),
        activeSteps: [4, 5, 6],
        situations: [waits("question", "waiting", 5), waits("permission", "waiting", 6, OLDER)],
      });

      expect(other(task, 4)).toMatchObject({
        goLabel: "Go to step 6",
        label: "Step 6 waits · Permission",
      });
    });

    it("uses the label of a situation that already names the step", () => {
      const task = twoActive([
        waits("step_review", "waiting", 5),
        waits("step_blocked", "error", 5),
      ]);

      expect(other(task, 4)).toMatchObject({ label: "Step 5 blocked" });
      expect(other(twoActive([waits("step_review", "waiting", 5)]), 4)).toMatchObject({
        label: "Review step 5",
      });
    });

    it("leaves out the situations of the task outside the steps", () => {
      const task = twoActive([
        makeSituation({ id: "s-pr", kind: "pr_blocked", group: "error", place: PR_PLACE }),
      ]);

      expect(other(task, 4)).toBeNull();
    });

    it("counts the reviewer of another step", () => {
      const task = twoActive([
        makeSituation({
          id: "s-reviewer",
          kind: "question",
          group: "waiting",
          place: place("step_review", 5),
          startedAt: NINE_MINUTES_AGO,
        }),
      ]);

      expect(other(task, 4)).toMatchObject({ label: "Step 5 waits · Question" });
    });
  });
});
