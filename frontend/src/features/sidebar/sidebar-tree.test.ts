import { describe, expect, it } from "vitest";
import {
  discussionRow,
  emptyTreeText,
  flashOf,
  type ItemRow,
  nodeRows,
  nodeStatus,
  nodeSummary,
  nodesOfItem,
  type RowTone,
  reviewRow,
  sidebarTree,
  TONE_RANK,
  type TreeNode,
  taskRow,
  visibleEntries,
} from "@/features/sidebar/sidebar-tree";
import { ALL_REPOSITORIES } from "@/lib/repositories";
import type { DiscussionSummary, Place, ReviewSummary, Situation, TaskSummary } from "@/lib/wails";
import {
  makeBoard,
  makeDeployBoard,
  makeDeploys,
  makeDiscussion,
  makeDiscussionCard,
  makeDivergence,
  makeDraft,
  makeLocalBoard,
  makePRCheck,
  makePRImplementer,
  makePRReport,
  makePullRequest,
  makeRepository,
  makeReviewFinding,
  makeReviewPass,
  makeReviewSummary,
  makeRunningTask,
  makeSituation,
  makeState,
  makeStep,
  makeStepImplementer,
  makeStepReviewer,
  makeTask,
  makeTaskCard,
} from "@/test/wails-mock";

const NOW = Date.parse("2026-09-05T12:00:00Z");
const TWO_HOURS_AGO = "2026-09-05T10:00:00Z";
const THREE_MINUTES_AGO = "2026-09-05T11:57:00Z";

const STAGE_PLACE: Place = { kind: "stage", stage: "plan", step: 0 };
const STEP_PLACE: Place = { kind: "step", stage: "", step: 3 };
const REVIEWER_PLACE: Place = { kind: "step_review", stage: "", step: 3 };
const PR_PLACE: Place = { kind: "pr", stage: "", step: 0 };
const PR_FIX_PLACE: Place = { kind: "pr_fix", stage: "", step: 0 };
const REVIEW_PLACE: Place = { kind: "review", stage: "", step: 0 };
const DISCUSSION_PLACE: Place = { kind: "discussion", stage: "", step: 0 };

const STEPS = [1, 2, 3, 4, 5, 6, 7].map((number) => makeStep({ number, status: "done" }));

// A task at step 3 of 7, with an open pull request #1279 on its second pass.
function taskWith(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makeTask({
    stage: "implementation",
    steps: STEPS,
    currentStep: 3,
    pr: makePullRequest({
      status: "awaiting_decision",
      prNumber: 1279,
      reports: [
        makePRReport({
          pass: 1,
          file: "",
          clean: false,
          structured: false,
          recorded: false,
          findings: [],
          revision: 0,
          recordedAt: "",
        }),
        makePRReport({
          pass: 2,
          file: "",
          clean: false,
          structured: false,
          recorded: false,
          findings: [],
          revision: 0,
          recordedAt: "",
        }),
      ],
    }),
    ...overrides,
  });
}

// A review on its second pass, with one of two findings decided.
function reviewWith(overrides: Partial<ReviewSummary> = {}): ReviewSummary {
  return makeReviewSummary({
    sessionStatus: "waiting",
    status: "awaiting_decision",
    passes: [
      makeReviewPass({ pass: 1 }),
      makeReviewPass({
        pass: 2,
        findings: [
          makeReviewFinding({ number: 1, decision: "approved" }),
          makeReviewFinding({ number: 2, decision: "" }),
        ],
      }),
    ],
    ...overrides,
  });
}

function discussionWith(overrides: Partial<DiscussionSummary> = {}): DiscussionSummary {
  return makeDiscussion({ sessionStatus: "waiting", ...overrides });
}

const situation = (overrides: Partial<Situation>) =>
  makeSituation({ startedAt: TWO_HOURS_AGO, ...overrides });

const taskLine = (task: TaskSummary) => taskRow(makeState(), task, NOW).line2;

describe("the line 2 of a task with a situation", () => {
  it.each<[string, Partial<Situation>, Partial<TaskSummary>, string, string]>([
    [
      "a question in a stage",
      { kind: "question", place: STAGE_PLACE },
      {},
      "Question · Plan · 7/7",
      "Question · Plan · 7/7",
    ],
    [
      "a reply in a step",
      { kind: "reply", place: STEP_PLACE },
      {},
      "Reply · Implementer · Step 3 · 7/7",
      "Reply · Step 3 · 7/7",
    ],
    [
      "a permission to the reviewer",
      { kind: "permission", place: REVIEWER_PLACE },
      {},
      "Permission · Reviewer · Step 3 · 7/7",
      "Permission · Step 3 · 7/7",
    ],
    [
      "a session error on the PR before it opens",
      { kind: "session_error", group: "error", place: PR_PLACE },
      { pr: makePullRequest({ status: "drafting" }) },
      "Session error · PR · 7/7",
      "Session error · PR · 7/7",
    ],
    [
      "a session error on the PR review",
      { kind: "session_error", group: "error", place: PR_PLACE },
      {},
      "Session error · PR review · Reviewer · pass 2 · 7/7",
      "Session error · PR review · Reviewer · pass 2 · 7/7",
    ],
    [
      "a question of the implementer of the agent PR review, in its round",
      { kind: "question", place: PR_FIX_PLACE },
      {
        prReviewMode: "agent",
        pr: makePullRequest({ status: "addressing_review", prNumber: 1279, reviewRound: 2 }),
      },
      "Question · PR review · Implementer · round 2 · 7/7",
      "Question · PR review · Implementer · round 2 · 7/7",
    ],
    [
      "a question of the implementer of the manual PR review",
      { kind: "question", place: PR_FIX_PLACE },
      {
        prReviewMode: "manual",
        pr: makePullRequest({ status: "in_review", prNumber: 1279, reviewRound: 2 }),
      },
      "Question · PR review · Implementer · 7/7",
      "Question · PR review · Implementer · 7/7",
    ],
    [
      "a blocked step",
      { kind: "step_blocked", group: "error", place: STEP_PLACE },
      {
        steps: STEPS.map((step) =>
          step.number === 3
            ? {
                ...step,
                status: "blocked",
                block: { reason: "dirty_worktree", detail: "", files: 2 },
              }
            : step,
        ),
      },
      "Step 3 blocked · worktree not clean · 6/7",
      "Step 3 blocked · 6/7",
    ],
    [
      "an unreadable worktree",
      { kind: "worktree_unreadable", group: "error", place: STEP_PLACE },
      {},
      "Can't read worktree · Step 3 · 7/7",
      "Can't read worktree · Step 3 · 7/7",
    ],
    [
      "a plan still invalid",
      { kind: "plan_invalid", group: "error", place: STAGE_PLACE },
      {
        planProblems: [
          { file: "", message: "a" },
          { file: "", message: "b" },
        ],
      },
      "Plan still invalid · 2 problems · 7/7",
      "Plan still invalid · 7/7",
    ],
    [
      "a stage ready to continue",
      { kind: "ready_to_continue", place: STAGE_PLACE },
      {},
      "Ready to continue · Plan · 7/7",
      "Ready to continue · Plan · 7/7",
    ],
    [
      "a step to review",
      { kind: "step_review", form: "review", place: STEP_PLACE },
      {},
      "Review · Step 3 · 7/7",
      "Review · Step 3 · 7/7",
    ],
    [
      "a step being staged",
      { kind: "step_review", form: "staged", percent: 40, place: STEP_PLACE },
      {},
      "Review · Step 3 · 40% staged · 7/7",
      "Review · Step 3 · 7/7",
    ],
    [
      "a step to approve",
      { kind: "step_review", form: "approve", place: STEP_PLACE },
      {},
      "Approve · Step 3 · 7/7",
      "Approve · Step 3 · 7/7",
    ],
    [
      "a step with no changes",
      { kind: "step_empty", place: STEP_PLACE },
      {},
      "No changes · Step 3 · 7/7",
      "No changes · Step 3 · 7/7",
    ],
    [
      "a blocked PR",
      { kind: "pr_blocked", group: "error", place: PR_PLACE },
      {
        pr: makePullRequest({
          status: "blocked",
          block: { reason: "gh_unauthenticated", detail: "" },
        }),
      },
      "PR blocked · gh not signed in · 7/7",
      "PR blocked · 7/7",
    ],
    [
      "a PR whose worktree couldn't receive the commits of the review",
      { kind: "pr_blocked", group: "error", place: PR_PLACE },
      {
        pr: makePullRequest({
          status: "blocked",
          block: { reason: "receive_failed", detail: "" },
        }),
      },
      "PR blocked · receive failed · 7/7",
      "PR blocked · 7/7",
    ],
    [
      "a draft",
      { kind: "draft", place: PR_PLACE },
      {},
      "Draft to approve · PR · 7/7",
      "Draft · PR · 7/7",
    ],
    [
      "findings to decide",
      { kind: "findings", place: PR_PLACE },
      {},
      "Decide findings · PR review · pass 2 · 7/7",
      "Decide findings · PR review · 7/7",
    ],
    [
      "findings to decide, counted",
      { kind: "findings", form: "decide", place: PR_PLACE },
      {
        pr: makePullRequest({
          currentPass: 3,
          reports: [
            makePRReport({
              pass: 3,
              findings: [
                makeReviewFinding({ number: 1, decision: "approved" }),
                makeReviewFinding({ number: 2 }),
                makeReviewFinding({ number: 3 }),
              ],
            }),
          ],
        }),
      },
      "Decide findings · PR review · pass 3 · 1 of 3 · 7/7",
      "Decide findings · 1/3 · 7/7",
    ],
    [
      "findings ready to apply",
      { kind: "findings", form: "apply", place: PR_PLACE },
      { pr: makePullRequest({ currentPass: 3 }) },
      "Ready to apply · PR review · pass 3 · 7/7",
      "Ready to apply · PR review · 7/7",
    ],
    [
      "changes to review",
      { kind: "changes_review", form: "review", place: PR_PLACE },
      {},
      "Review changes · PR review · 7/7",
      "Review changes · PR review · 7/7",
    ],
    [
      "changes being staged",
      { kind: "changes_review", form: "staged", percent: 60, place: PR_PLACE },
      {},
      "Review changes · PR review · 60% staged · 7/7",
      "Review changes · PR review · 7/7",
    ],
    [
      "changes to approve",
      { kind: "changes_review", form: "approve", place: PR_PLACE },
      {},
      "Approve changes · PR review · 7/7",
      "Approve changes · PR review · 7/7",
    ],
    [
      "failed checks",
      { kind: "pr_trouble", group: "error", form: "checks", place: PR_PLACE },
      {},
      "Checks failed · PR #1279 · 7/7",
      "Checks failed · #1279 · 7/7",
    ],
    [
      "a conflict",
      { kind: "pr_trouble", group: "error", form: "conflict", place: PR_PLACE },
      {},
      "Conflict with base · PR #1279 · 7/7",
      "Conflict with base · #1279 · 7/7",
    ],
    [
      "failed checks and a conflict",
      { kind: "pr_trouble", group: "error", form: "checks_conflict", place: PR_PLACE },
      {},
      "Checks failed · conflict · PR #1279 · 7/7",
      "Checks failed · conflict · #1279 · 7/7",
    ],
    [
      "a PR closed unmerged",
      { kind: "pr_closed", group: "error", place: PR_PLACE },
      {},
      "PR closed unmerged · #1279 · 7/7",
      "PR closed unmerged · #1279 · 7/7",
    ],
    [
      "a PR ready to merge",
      { kind: "merge", group: "closing", form: "merge", place: PR_PLACE },
      {},
      "Ready to merge · PR #1279 · 7/7",
      "Ready to merge · #1279 · 7/7",
    ],
    [
      "a merged PR ready to close",
      { kind: "merge", group: "closing", form: "close", place: PR_PLACE },
      { pr: makePullRequest({ status: "merged", prNumber: 1279 }) },
      "Ready to close · PR #1279 merged · 7/7",
      "Ready to close · #1279 merged · 7/7",
    ],
    [
      "a PR ready to close without the merge confirmed",
      { kind: "merge", group: "closing", form: "close", place: PR_PLACE },
      { pr: makePullRequest({ status: "done", prNumber: 1279, canClose: true }) },
      "Ready to close · PR #1279 · 7/7",
      "Ready to close · #1279 · 7/7",
    ],
  ])("reads %s", (_case, fields, task, long, short) => {
    expect(taskLine(taskWith({ ...task, situations: [situation(fields)] }))).toEqual({
      long,
      short,
    });
  });

  it("says what the app found when the task is not as expected", () => {
    const task = taskWith({
      situations: [situation({ kind: "divergence", group: "error", place: PR_PLACE })],
      divergence: makeDivergence({ stage: "pr", kind: "pr_not_opened", base: "main" }),
    });

    expect(taskLine(task)).toEqual({
      long: "Not as expected · none on GitHub · 7/7",
      short: "Not as expected · 7/7",
    });
  });
});

describe("the line 2 of a review with a situation", () => {
  it.each<[Partial<Situation>, string, string]>([
    [{ kind: "question", place: REVIEW_PLACE }, "Question · pass 2", "Question · pass 2"],
    [
      { kind: "reply", place: REVIEW_PLACE },
      "Waiting for the report · pass 2",
      "Waiting for the report · pass 2",
    ],
    [
      { kind: "review_report", form: "decide", place: REVIEW_PLACE },
      "Decide findings · pass 2 · 1 of 2",
      "Decide findings · 1/2",
    ],
    [
      { kind: "review_report", form: "publish", place: REVIEW_PLACE },
      "Ready to publish · pass 2",
      "Ready to publish · pass 2",
    ],
    [
      { kind: "review_report", form: "apply", place: REVIEW_PLACE },
      "Ready to apply · pass 2",
      "Ready to apply · pass 2",
    ],
    [
      { kind: "changes_review", form: "staged", percent: 25, place: REVIEW_PLACE },
      "Review changes · pass 2 · 25% staged",
      "Review changes · pass 2",
    ],
    [
      { kind: "pr_trouble", group: "error", form: "checks", place: REVIEW_PLACE },
      "Checks failed · pass 2",
      "Checks failed · pass 2",
    ],
    [
      { kind: "merge", group: "closing", form: "merge", place: REVIEW_PLACE },
      "Ready to merge · pass 2",
      "Ready to merge · pass 2",
    ],
    [{ kind: "new_commits", place: REVIEW_PLACE }, "New commits · pass 2", "New commits · pass 2"],
    [
      { kind: "pass_blocked", group: "error", place: REVIEW_PLACE },
      "Pass blocked · pass 2",
      "Pass blocked · pass 2",
    ],
    [
      { kind: "publish_failed", group: "error", place: REVIEW_PLACE },
      "Publish failed · pass 2",
      "Publish failed · pass 2",
    ],
  ])("reads %o as %s", (fields, long, short) => {
    expect(reviewRow(reviewWith({ situations: [situation(fields)] }), NOW).line2).toEqual({
      long,
      short,
    });
  });

  it("says what the app found when the review is not as expected", () => {
    const review = reviewWith({
      situations: [situation({ kind: "divergence", group: "error", place: REVIEW_PLACE })],
      divergence: makeDivergence({ stage: "review", kind: "report_missing" }),
    });

    expect(reviewRow(review, NOW).line2).toEqual({
      long: "Not as expected · no report",
      short: "Not as expected",
    });
  });
});

describe("the line 2 of a discussion with a situation", () => {
  it.each<[Partial<Situation>, Partial<DiscussionSummary>, string, string]>([
    [{ kind: "reply", place: DISCUSSION_PLACE }, {}, "Reply · Discussing", "Reply · Discussing"],
    [
      { kind: "question", place: DISCUSSION_PLACE },
      { round: 2 },
      "Question · Round 2",
      "Question · Round 2",
    ],
    [
      { kind: "drafts", place: DISCUSSION_PLACE },
      {
        round: 1,
        drafts: [
          makeDraft({ id: "a", decision: "approved" }),
          makeDraft({ id: "b" }),
          makeDraft({ id: "c" }),
        ],
      },
      "Decide drafts · Round 1 · 1 of 3",
      "Decide drafts · 1/3",
    ],
    [
      { kind: "drafts", place: DISCUSSION_PLACE },
      {
        round: 2,
        drafts: [
          makeDraft({ id: "a", round: 1, published: true }),
          makeDraft({ id: "b", round: 1, decision: "discarded" }),
          makeDraft({ id: "c", round: 2, decision: "approved" }),
          makeDraft({ id: "d", round: 2 }),
        ],
      },
      "Decide drafts · Round 2 · 1 of 2",
      "Decide drafts · 1/2",
    ],
    [
      { kind: "epic_cant_publish", place: DISCUSSION_PLACE },
      { round: 1 },
      "Epic can't publish · Round 1",
      "Epic can't publish",
    ],
    [
      { kind: "epic_discarded", place: DISCUSSION_PLACE },
      { round: 1 },
      "Epic discarded · Round 1",
      "Epic discarded",
    ],
    [
      { kind: "publish_failed", group: "error", place: DISCUSSION_PLACE },
      { round: 1 },
      "Publish failed · Round 1",
      "Publish failed",
    ],
    [
      { kind: "ready_to_archive", group: "closing", place: DISCUSSION_PLACE },
      {
        drafts: [
          makeDraft({ id: "a", published: true }),
          makeDraft({ id: "b", published: true }),
          makeDraft({ id: "c", published: true }),
          makeDraft({ id: "d", published: true }),
          makeDraft({ id: "e", published: true }),
        ],
      },
      "Ready to archive · 5 published",
      "Ready to archive",
    ],
    [
      { kind: "ready_to_archive", group: "closing", place: DISCUSSION_PLACE },
      {
        boardKind: "local",
        drafts: [makeDraft({ id: "a", published: true }), makeDraft({ id: "b", published: true })],
      },
      "Ready to archive · 2 added",
      "Ready to archive",
    ],
    [
      { kind: "ready_to_archive", group: "closing", place: DISCUSSION_PLACE },
      { drafts: [makeDraft({ id: "a", decision: "discarded" })] },
      "Ready to archive · nothing published",
      "Ready to archive",
    ],
    [
      { kind: "publish_failed", group: "error", place: DISCUSSION_PLACE },
      {},
      "Publish failed",
      "Publish failed",
    ],
  ])("reads %o as %s", (fields, discussion, long, short) => {
    expect(
      discussionRow(discussionWith({ ...discussion, situations: [situation(fields)] }), NOW).line2,
    ).toEqual({
      long,
      short,
    });
  });
});

describe("a task with two active steps", () => {
  const steps = (fields: Record<number, object> = {}) =>
    STEPS.map((candidate) => {
      if (candidate.number > 4) {
        return makeStep({ number: candidate.number });
      }
      return candidate.number < 3
        ? candidate
        : { ...candidate, status: "implementing", ...(fields[candidate.number] ?? {}) };
    });
  const both = (overrides: Partial<TaskSummary> = {}) =>
    taskWith({
      stage: "implementation",
      pr: null,
      activeSteps: [3, 4],
      steps: steps(),
      ...overrides,
    });

  it("counts the committed steps and the active ones, in both forms", () => {
    const row = taskRow(makeState(), both(), NOW);

    expect(row.line2).toEqual({ long: "2 active · 2/7", short: "2 active · 2/7" });
    expect(row.tone).toBe("idle");
  });

  it("is the app's work while every active step prepares", () => {
    const task = both({ steps: steps({ 3: { status: "preparing" }, 4: { status: "preparing" } }) });

    expect(taskRow(makeState(), task, NOW)).toMatchObject({
      tone: "app",
      line2: { long: "2 active · preparing · 2/7" },
    });
  });

  it("is the agent working when the session of any active step works", () => {
    const task = both({
      steps: steps({
        4: {
          implementer: makeStepImplementer({
            sessionStage: "step:4",
            sessionStatus: "working",
            turnRunning: true,
            turnStartedAt: THREE_MINUTES_AGO,
          }),
        },
      }),
    });

    expect(taskRow(makeState(), task, NOW)).toMatchObject({
      tone: "agent",
      line2: { long: "2 active · 2/7" },
    });
  });

  it("puts the step of a situation in its place and in the position of the name", () => {
    const task = both({
      situations: [
        situation({ kind: "question", place: { kind: "step", stage: "", step: 4 } }),
        situation({ id: "other", kind: "reply", place: STEP_PLACE }),
      ],
    });
    const row = taskRow(makeState(), task, NOW);

    expect(row.line2).toEqual({
      long: "Question · Implementer · Step 4 · 2/7 · and 1 more",
      short: "Question · Step 4 · 2/7 · +1",
    });
    expect(row.more?.count).toBe(1);
    expect(row.label).toContain("2 active, 2 of 7 steps committed.");
  });

  it("reads the divergence from the step of the situation", () => {
    const task = both({
      situations: [
        situation({
          kind: "divergence",
          group: "error",
          place: { kind: "step", stage: "", step: 4 },
        }),
      ],
      steps: steps({
        4: {
          status: "diverged",
          divergence: makeDivergence({ stage: "step:4", kind: "commit_missing" }),
        },
      }),
    });

    expect(taskRow(makeState(), task, NOW).line2.long).toMatch(/^Not as expected · /);
    expect(taskRow(makeState(), task, NOW).line2.long).not.toBe("Not as expected · 7/7");
  });
});

describe("a row with a situation", () => {
  const row = taskRow(
    makeState(),
    taskWith({
      situations: [
        situation({
          id: "later",
          kind: "question",
          place: STEP_PLACE,
          startedAt: THREE_MINUTES_AGO,
        }),
        situation({ id: "error", kind: "session_error", group: "error", place: REVIEWER_PLACE }),
        situation({ id: "draft", kind: "draft", place: PR_PLACE }),
      ],
    }),
    NOW,
  );

  it("speaks of the most severe situation, waiting, with the user's clock", () => {
    expect(row).toMatchObject({
      tone: "error",
      waiting: true,
      line2: {
        long: "Session error · Reviewer · Step 3 · 7/7 · and 2 more",
        short: "Session error · Step 3 · 7/7 · +2",
      },
      clock: { kind: "chip", tone: "error", time: "2h", longTime: "2 hours" },
      situationIds: ["error", "draft", "later"],
    });
  });

  it("lists the others, the oldest first, behind +N", () => {
    expect(row.more).toEqual({
      count: 2,
      tooltip: "Draft to approve · PR · 2h, Question · Implementer · Step 3 · 3m",
    });
  });
});

describe("the line of an item without a situation", () => {
  const working = { sessionStatus: "working", turnRunning: true, turnStartedAt: THREE_MINUTES_AGO };
  const step = (status: string, fields = {}) =>
    STEPS.map((candidate) =>
      candidate.number === 3 ? { ...candidate, status, ...fields } : candidate,
    );

  it.each<[string, TaskSummary, RowTone, string, string, string | null]>([
    [
      "a planning stage with its agent working",
      taskWith({ stage: "plan", ...working }),
      "agent",
      "Plan",
      "Plan",
      "turn",
    ],
    [
      "a step the app prepares",
      taskWith({ steps: step("preparing") }),
      "app",
      "Step 3 · preparing the worktree · 6/7",
      "Step 3 · preparing · 6/7",
      null,
    ],
    [
      "a step being implemented",
      taskWith({ steps: step("implementing"), ...working }),
      "agent",
      "Step 3 · 6/7",
      "Step 3 · 6/7",
      "turn",
    ],
    [
      "a step on the reviewer's pass",
      taskWith({
        steps: step("agent_review", {
          reviewPass: 2,
          reviewer: makeStepReviewer({ sessionStatus: "working", turnRunning: true }),
        }),
      }),
      "agent",
      "Step 3 · Reviewer · pass 2 · 6/7",
      "Step 3 · pass 2 · 6/7",
      "turn",
    ],
    [
      "a step addressing the review",
      taskWith({ steps: step("addressing_review", { reviewRound: 1 }), ...working }),
      "agent",
      "Step 3 · Addressing review · round 1 · 6/7",
      "Step 3 · round 1 · 6/7",
      "turn",
    ],
    [
      "a step the app commits",
      taskWith({ steps: step("committing") }),
      "app",
      "Step 3 · committing · 6/7",
      "Step 3 · committing · 6/7",
      null,
    ],
    [
      "a PR the app prepares",
      taskWith({ stage: "pr", pr: makePullRequest({ status: "preparing" }) }),
      "app",
      "PR · preparing",
      "PR · preparing",
      null,
    ],
    [
      "a PR the app opens",
      taskWith({ stage: "pr", pr: makePullRequest({ status: "opening" }) }),
      "app",
      "PR · opening",
      "PR · opening",
      null,
    ],
    [
      "a PR being drafted",
      taskWith({
        stage: "pr",
        pr: makePullRequest({ status: "drafting", sessionStage: "pr", ...working }),
      }),
      "agent",
      "PR · drafting",
      "PR · drafting",
      "turn",
    ],
    [
      "a PR on its review pass",
      taskWith({
        stage: "pr",
        pr: makePullRequest({
          status: "reviewing",
          prNumber: 7,
          sessionStage: "pr_review",
          ...working,
        }),
      }),
      "agent",
      "PR review · pass 1",
      "PR review · pass 1",
      "turn",
    ],
    [
      "a PR addressing the review in a round, the implementer working",
      taskWith({
        stage: "pr",
        prReviewMode: "agent",
        pr: makePullRequest({
          status: "addressing_review",
          prNumber: 7,
          sessionStage: "pr_review",
          reviewRound: 2,
          implementer: makePRImplementer(working),
        }),
      }),
      "agent",
      "PR review · Implementer · round 2",
      "PR review · Implementer · round 2",
      "turn",
    ],
    [
      "a PR addressing the review, in Manual",
      taskWith({
        stage: "pr",
        prReviewMode: "manual",
        pr: makePullRequest({
          status: "addressing_review",
          prNumber: 7,
          sessionStage: "pr_review",
          reviewRound: 0,
          implementer: makePRImplementer(working),
        }),
      }),
      "agent",
      "PR review · Implementer",
      "PR review · Implementer",
      "turn",
    ],
    [
      "a PR pushing the commit",
      taskWith({ stage: "pr", pr: makePullRequest({ status: "pushing", prNumber: 7 }) }),
      "app",
      "PR review · pushing",
      "PR review · pushing",
      null,
    ],
    [
      "a PR committing the changes",
      taskWith({ stage: "pr", pr: makePullRequest({ status: "committing", prNumber: 7 }) }),
      "app",
      "PR review · committing",
      "PR review · committing",
      null,
    ],
    [
      "a PR waiting for the checks, before GitHub's first reading",
      taskWith({ stage: "pr", pr: makePullRequest({ status: "waiting_checks", prNumber: 7 }) }),
      "github",
      "PR review · checking GitHub",
      "PR review · checking GitHub",
      "word",
    ],
    [
      "a PR waiting for the checks, read without any check",
      taskWith({
        stage: "pr",
        pr: makePullRequest({
          status: "waiting_checks",
          prNumber: 7,
          checkedAt: "2026-09-05T11:59:00Z",
        }),
      }),
      "github",
      "PR review · checking GitHub",
      "PR review · checking GitHub",
      "word",
    ],
    [
      "a PR waiting for the checks, counting skipped and neutral as passed",
      taskWith({
        stage: "pr",
        pr: makePullRequest({
          status: "waiting_checks",
          prNumber: 7,
          checkedAt: "2026-09-05T11:59:00Z",
          checks: [
            makePRCheck({ name: "go" }),
            makePRCheck({ name: "docs", state: "skipped", conclusion: "skipped" }),
            makePRCheck({ name: "lint", state: "neutral", conclusion: "neutral" }),
            makePRCheck({ name: "web", state: "running", conclusion: "", completedAt: "" }),
            makePRCheck({ name: "build", state: "failed", conclusion: "failure" }),
          ],
        }),
      }),
      "github",
      "PR review · checks 3/5",
      "PR review · checks 3/5",
      "word",
    ],
    [
      "a PR waiting for the review of the review center, not in the state",
      taskWith({
        stage: "pr",
        pr: makePullRequest({
          status: "waiting_review",
          prNumber: 7,
          independentReview: { id: "review-9", number: 7, working: true },
        }),
      }),
      "app",
      "Waiting for the review of #7",
      "Waiting for #7",
      null,
    ],
    [
      "a task the app closes",
      taskWith({ stage: "pr", pr: makePullRequest({ status: "closing", prNumber: 7 }) }),
      "app",
      "Closing",
      "Closing",
      null,
    ],
    [
      "a paused session",
      taskWith({ steps: step("implementing"), sessionStatus: "paused" }),
      "paused",
      "Paused · Step 3 · 6/7",
      "Paused · Step 3 · 6/7",
      null,
    ],
    ["an idle session", taskWith({ stage: "prd" }), "idle", "PRD", "PRD", "word"],
    [
      "a session stopped on an error",
      taskWith({ stage: "tech_spec", sessionStatus: "error" }),
      "idle",
      "Session stopped · Tech spec",
      "Session stopped · Tech spec",
      "word",
    ],
  ])("reads %s", (_case, task, tone, long, short, clock) => {
    const row = taskRow(makeState(), task, NOW);

    expect(row).toMatchObject({ tone, waiting: false, line2: { long, short } });
    expect(row.clock?.kind ?? null).toBe(clock);
  });

  it("names the review of the review center a PR waits for as the Reviews view does", () => {
    const review = makeReviewSummary({ id: "review-1", repository: "dev/web", number: 7 });
    const task = taskWith({
      stage: "pr",
      pr: makePullRequest({
        status: "waiting_review",
        prNumber: 7,
        independentReview: { id: "review-1", number: 7, working: true },
      }),
    });

    expect(taskRow(makeState({ reviews: [review] }), task, NOW).line2).toEqual({
      long: "Waiting for the review of web#7",
      short: "Waiting for web#7",
    });
  });

  it("shimmers the line of a PR until a reading of GitHub lists a check, and only then", () => {
    const pr = (checkedAt: string, checks = [makePRCheck()]) =>
      taskWith({
        stage: "pr",
        pr: makePullRequest({ status: "waiting_checks", prNumber: 7, checkedAt, checks }),
      });

    expect(taskRow(makeState(), pr(""), NOW).reading).toBe(true);
    expect(taskRow(makeState(), pr("2026-09-05T11:59:00Z", []), NOW).reading).toBe(true);
    expect(taskRow(makeState(), pr("2026-09-05T11:59:00Z"), NOW).reading).toBe(false);
    expect(taskRow(makeState(), taskWith({ stage: "prd" }), NOW).reading).toBe(false);
  });

  it.each<[string, ReviewSummary, RowTone, string, string]>([
    [
      "a review with its pass running",
      reviewWith({ status: "reviewing", sessionStatus: "working" }),
      "agent",
      "Pass 2",
      "Pass 2",
    ],
    [
      "a review waiting for the checks, before GitHub's first reading",
      reviewWith({ status: "waiting_checks" }),
      "github",
      "Pass 2 · checking GitHub",
      "Pass 2 · checking GitHub",
    ],
    [
      "a review waiting for the checks, counting skipped and neutral as passed",
      reviewWith({
        status: "waiting_checks",
        checkedAt: "2026-09-05T11:59:00Z",
        checks: [
          makePRCheck({ name: "go" }),
          makePRCheck({ name: "docs", state: "skipped", conclusion: "skipped" }),
          makePRCheck({ name: "lint", state: "neutral", conclusion: "neutral" }),
          makePRCheck({ name: "web", state: "running", conclusion: "", completedAt: "" }),
          makePRCheck({ name: "build", state: "failed", conclusion: "failure" }),
          makePRCheck({ name: "e2e", state: "queued", conclusion: "", completedAt: "" }),
        ],
      }),
      "github",
      "Pass 2 · checks 3/6",
      "checks 3/6",
    ],
    [
      "the first pass waiting for the checks, before GitHub's first reading",
      reviewWith({ status: "waiting_checks", passes: [] }),
      "github",
      "Pass 1 · checking GitHub",
      "Pass 1 · checking GitHub",
    ],
    [
      "the first pass waiting for the checks, four of six passed",
      reviewWith({
        status: "waiting_checks",
        passes: [],
        checkedAt: "2026-09-05T11:59:00Z",
        checks: [
          ...["lint", "unit", "build", "docs"].map((name) => makePRCheck({ name })),
          makePRCheck({ name: "e2e", state: "running", conclusion: "", completedAt: "" }),
          makePRCheck({ name: "deploy", state: "queued", conclusion: "", completedAt: "" }),
        ],
      }),
      "github",
      "Pass 1 · checks 4/6",
      "checks 4/6",
    ],
    [
      "a review applying",
      reviewWith({ status: "applying", sessionStatus: "working" }),
      "agent",
      "Pass 2 · applying",
      "Pass 2 · applying",
    ],
    [
      "a review the app pushes",
      reviewWith({ status: "pushing" }),
      "app",
      "Pass 2 · pushing",
      "Pass 2 · pushing",
    ],
    [
      "a review the app commits",
      reviewWith({ status: "committing" }),
      "app",
      "Pass 2 · committing",
      "Pass 2 · committing",
    ],
    [
      "a published review",
      reviewWith({ status: "published", passes: [makeReviewPass({ verdict: "request_changes" })] }),
      "idle",
      "Published · changes requested",
      "Published · changes requested",
    ],
  ])("reads %s", (_case, review, tone, long, short) => {
    expect(reviewRow(review, NOW)).toMatchObject({ tone, line2: { long, short } });
  });

  it("shimmers the line of a review until a reading lists a check, and only then, with GitHub on the right", () => {
    const waiting = (checkedAt: string, checks = [makePRCheck()]) =>
      reviewRow(reviewWith({ status: "waiting_checks", checkedAt, checks }), NOW);

    expect(waiting("").reading).toBe(true);
    expect(waiting("2026-09-05T11:59:00Z", []).reading).toBe(true);
    expect(waiting("2026-09-05T11:59:00Z").reading).toBe(false);
    expect(reviewRow(reviewWith(), NOW).reading).toBe(false);
    for (const row of [waiting(""), waiting("2026-09-05T11:59:00Z")]) {
      expect(row.clock).toEqual({ kind: "word", word: "GitHub" });
    }
  });

  it.each<[string, DiscussionSummary, RowTone, string]>([
    [
      "a discussion with its agent working",
      discussionWith({ sessionStatus: "working" }),
      "agent",
      "Discussing",
    ],
    ["a quiet discussion", discussionWith({}), "idle", "Discussing"],
    ["a quiet discussion in a round", discussionWith({ round: 2 }), "idle", "Round 2"],
    [
      "a discussion in a round with its agent working",
      discussionWith({ round: 1, sessionStatus: "working" }),
      "agent",
      "Round 1",
    ],
    [
      "a paused discussion in a round",
      discussionWith({ round: 1, sessionStatus: "paused" }),
      "paused",
      "Paused · Round 1",
    ],
  ])("reads %s", (_case, discussion, tone, long) => {
    expect(discussionRow(discussion, NOW)).toMatchObject({ tone, line2: { long, short: long } });
  });

  it("tells a publication in the round, short without it", () => {
    expect(discussionRow(discussionWith({ round: 1, publishing: true }), NOW)).toMatchObject({
      tone: "app",
      line2: { long: "Round 1 · publishing", short: "publishing" },
    });
  });

  it.each<[string, Partial<Situation>, Partial<DiscussionSummary>, string, string, string]>([
    [
      "drafts to decide",
      { kind: "drafts", place: DISCUSSION_PLACE },
      { drafts: [makeDraft({ id: "a", decision: "approved" }), makeDraft({ id: "b" })] },
      "Decide drafts · Round 1 · 1 of 2",
      "Decide drafts · 1/2",
      "wait",
    ],
    [
      "a publication that failed",
      { kind: "publish_failed", group: "error", place: DISCUSSION_PLACE },
      {},
      "Publish failed · Round 1",
      "Publish failed",
      "error",
    ],
  ])(
    "keeps a publication on the row with %s standing, the situation on line 3",
    (_case, fields, discussion, long, short, tone) => {
      const row = discussionRow(
        discussionWith({
          round: 1,
          publishing: true,
          situations: [situation(fields)],
          ...discussion,
        }),
        NOW,
      );

      expect(row).toMatchObject({
        tone: "app",
        waiting: true,
        line2: { long: "Round 1 · publishing", short: "publishing" },
        clock: null,
        line3: { kind: "situation", long, short, chip: { kind: "chip", tone, time: "2h" } },
      });
      expect(row.label).toContain(`working, Round 1 · publishing. `);
    },
  );
});

describe("line 3", () => {
  const working = {
    sessionStatus: "working",
    turnRunning: true,
    processRunning: true,
    turnStartedAt: THREE_MINUTES_AGO,
    contextPercent: 42,
  };

  it.each<[string, Partial<TaskSummary>, string, string, string]>([
    [
      "the action, verb first",
      { actionLabel: "Editing", actionTarget: "internal/api/ratelimit/limiter.go" },
      "Editing internal/api/ratelimit/limiter.go",
      "Editing …/limiter.go",
      "Editing",
    ],
    ["thinking, with no action", {}, "Thinking…", "Thinking…", "Thinking…"],
    [
      "a session starting",
      { turnRunning: false, processRunning: false },
      "Starting session…",
      "Starting session…",
      "Starting session…",
    ],
    [
      "work in the background, with no turn",
      { turnRunning: false, processRunning: true },
      "Working in the background…",
      "Working in the background…",
      "Working in the background…",
    ],
    [
      "a retry",
      { retryAttempt: 2 },
      "Retrying · attempt 2",
      "Retrying · attempt 2",
      "Retrying · attempt 2",
    ],
  ])("tells %s", (_case, fields, long, short, verb) => {
    const row = taskRow(makeState(), taskWith({ stage: "plan", ...working, ...fields }), NOW);

    expect(row.line3).toEqual({ kind: "work", long, short, verb, contextPercent: 42 });
  });

  it("follows the session in the oldest turn, with its clock", () => {
    const task = taskWith({
      ...working,
      actionLabel: "Reading",
      actionTarget: "a.go",
      steps: STEPS.map((step) =>
        step.number === 3
          ? {
              ...step,
              status: "agent_review",
              reviewer: makeStepReviewer({
                sessionStatus: "working",
                turnRunning: true,
                turnStartedAt: TWO_HOURS_AGO,
                actionLabel: "Running",
                actionTarget: "go test ./internal/api/ratelimit",
                contextPercent: 10,
              }),
            }
          : step,
      ),
    });

    expect(taskRow(makeState(), task, NOW)).toMatchObject({
      line3: {
        kind: "work",
        long: "Running go test ./internal/api/ratelimit",
        short: "Running go test …/ratelimit",
        verb: "Running",
        contextPercent: 10,
      },
      clock: { kind: "turn", time: "2h", tooltip: "Agent working on this turn for 2 hours" },
    });
  });

  it("reads the action of an item that is not open from its summary", () => {
    const row = taskRow(
      makeState(),
      makeTask({ stage: "prd", ...working, actionLabel: "Writing", actionTarget: "PRD.md" }),
      NOW,
    );

    expect(row.line3).toEqual({
      kind: "work",
      long: "Writing PRD.md",
      short: "Writing PRD.md",
      verb: "Writing",
      contextPercent: 42,
    });
  });

  it("is null while the agent does not work", () => {
    expect(taskRow(makeState(), taskWith({ stage: "prd" }), NOW).line3).toBeNull();
  });
});

describe("line 3 with work in the background", () => {
  const ofStage = (stage: string, tasks = [makeRunningTask({ kind: "monitor" })]) => [
    { stage, tasks },
  ];
  const idle = { sessionStatus: "waiting", turnRunning: false, processRunning: true };

  it("says what runs when the agent does not work, with the count", () => {
    const row = taskRow(
      makeState(),
      taskWith({ ...idle, stage: "prd", running: ofStage("prd") }),
      NOW,
    );

    expect(row.line3).toEqual({
      kind: "background",
      long: "1 monitor running",
      short: "1 monitor running",
      count: 1,
    });
    expect(row.background).toBe(1);
    expect(row.label).toContain("1 running in the background.");
  });

  it("keeps the action of the agent that works and adds the count", () => {
    const row = taskRow(
      makeState(),
      taskWith({
        stage: "prd",
        sessionStatus: "working",
        turnRunning: true,
        processRunning: true,
        turnStartedAt: THREE_MINUTES_AGO,
        actionLabel: "Editing",
        actionTarget: "a/b.go",
        running: ofStage("prd", [
          makeRunningTask(),
          makeRunningTask({ taskId: "x", kind: "command" }),
        ]),
      }),
      NOW,
    );

    expect(row.line3).toMatchObject({ kind: "work", verb: "Editing" });
    expect(row.background).toBe(2);
  });

  it("is absent without background tasks, or for tasks the turn waits for", () => {
    const none = taskRow(makeState(), taskWith({ ...idle, stage: "prd" }), NOW);
    const foreground = taskRow(
      makeState(),
      taskWith({
        ...idle,
        stage: "prd",
        running: ofStage("prd", [makeRunningTask({ background: false })]),
      }),
      NOW,
    );

    expect(none.line3).toBeNull();
    expect(none.background).toBe(0);
    expect(foreground.line3).toBeNull();
  });
});

describe("the accessible name", () => {
  it("tells a task with situations, each with its time, then the position and the meta", () => {
    const task = taskWith({
      card: makeTaskCard({ number: 42 }),
      situations: [
        situation({ kind: "question", place: STEP_PLACE }),
        situation({ kind: "draft", place: PR_PLACE, startedAt: THREE_MINUTES_AGO }),
      ],
    });

    expect(taskRow(makeState(), task, NOW).label).toBe(
      "task add-login. waiting for you: Question · Implementer · Step 3, for 2 hours; waiting for you: Draft to approve · PR, for 3 minutes. Step 3, 7 of 7 steps committed. web#42.",
    );
  });

  it("leaves the context out of the name before the first reading", () => {
    const task = makeTask({
      mode: "one_shot",
      stage: "one_shot",
      sessionStatus: "working",
      turnRunning: true,
      turnStartedAt: THREE_MINUTES_AGO,
      contextPercent: null,
      actionLabel: "Reading",
      actionTarget: "go.mod",
    });

    expect(taskRow(makeState(), task, NOW).label).toBe(
      "One-Shot task add-login. agent working, Planning. Planning agent working for 3 minutes: Reading go.mod. web · One-Shot.",
    );
  });

  it("tells a One-Shot task with its agent working", () => {
    const task = makeTask({
      mode: "one_shot",
      stage: "one_shot",
      sessionStatus: "working",
      turnRunning: true,
      turnStartedAt: THREE_MINUTES_AGO,
      contextPercent: 30,
      actionLabel: "Reading",
      actionTarget: "go.mod",
    });

    expect(taskRow(makeState(), task, NOW)).toMatchObject({
      itemKind: "one-shot",
      meta: "web · One-Shot",
      label:
        "One-Shot task add-login. agent working, Planning. Planning agent working for 3 minutes: Reading go.mod. context 30% used. web · One-Shot.",
    });
  });

  it.each([
    [true, "working in the background"],
    [false, "starting session"],
  ])("tells a session with no turn, process running %s", (processRunning, spoken) => {
    const task = makeTask({
      mode: "one_shot",
      stage: "one_shot",
      sessionStatus: "working",
      turnRunning: false,
      processRunning,
      turnStartedAt: THREE_MINUTES_AGO,
    });

    expect(taskRow(makeState(), task, NOW).label).toContain(`for 3 minutes: ${spoken}.`);
  });

  it("tells a review waiting on GitHub", () => {
    expect(reviewRow(reviewWith({ status: "waiting_checks" }), NOW).label).toBe(
      "pull request review Add the login screen. waiting on GitHub, Pass 2 · checking GitHub. web#31.",
    );
  });

  it("tells a discussion thinking", () => {
    const discussion = discussionWith({
      sessionStatus: "working",
      turnRunning: true,
      turnStartedAt: "2026-09-05T11:59:40Z",
      cards: [makeDiscussionCard({ number: 12 }), makeDiscussionCard({ number: 14 })],
    });

    expect(discussionRow(discussion, NOW).label).toBe(
      "discussion Invoices. agent working, Discussing. Discussion agent working for less than a minute: thinking. #12 #14.",
    );
  });
});

describe("a discussion ready to archive", () => {
  const ready = () =>
    discussionRow(
      discussionWith({
        status: "ready_to_archive",
        situations: [
          situation({ kind: "ready_to_archive", group: "closing", place: DISCUSSION_PLACE }),
        ],
      }),
      NOW,
    );

  it("takes the close tone with the chip of its situation", () => {
    expect(ready()).toMatchObject({
      tone: "close",
      clock: { kind: "chip", tone: "close" },
      line2: { short: "Ready to archive" },
    });
  });

  it("counts in a collapsed node as ready to close", () => {
    expect(nodeSummary([ready()])?.label).toBe("1 ready to close");
  });
});

describe("the severity", () => {
  it("ranks the tones from the error to the idle", () => {
    const tones: RowTone[] = ["idle", "github", "wait", "paused", "error", "agent", "close"];

    expect(tones.sort((a, b) => TONE_RANK[a] - TONE_RANK[b])).toEqual([
      "error",
      "wait",
      "close",
      "agent",
      "github",
      "paused",
      "idle",
    ]);
    expect(TONE_RANK.app).toBe(TONE_RANK.agent);
  });
});

describe("nodeStatus", () => {
  const reviews = (overrides: Partial<Extract<TreeNode, { kind: "reviews" }>>): TreeNode => ({
    kind: "reviews",
    id: "reviews",
    rows: [],
    pending: 0,
    reading: false,
    failures: [],
    ...overrides,
  });
  const board = (overrides: Parameters<typeof makeBoard>[0]): TreeNode => ({
    kind: "board",
    id: "board:board-1",
    board: makeBoard(overrides),
    notices: [],
    epics: [],
    rows: [],
  });
  const failure = { reason: "gh_failed", message: "gh is not signed in", failedAt: "" };
  const deploys = (overrides: Partial<Extract<TreeNode, { kind: "deploys" }>>): TreeNode => ({
    kind: "deploys",
    id: "deploys",
    waiting: 0,
    failed: false,
    reading: false,
    failure: null,
    ...overrides,
  });

  it.each<[string, TreeNode, string | null]>([
    ["Deploys waiting", deploys({ waiting: 3 }), "3 to deploy"],
    ["Deploys failed", deploys({ failed: true }), "a deploy failed"],
    [
      "Deploys waiting and failed",
      deploys({ waiting: 3, failed: true }),
      "3 to deploy, a deploy failed",
    ],
    ["Deploys reading", deploys({ reading: true, waiting: 3 }), "reading"],
    [
      "Deploys failing",
      deploys({ failure: "gh is not signed in", reading: true, waiting: 3 }),
      "read failed: gh is not signed in",
    ],
    ["Deploys quiet", deploys({}), null],
    ["Reviews pending", reviews({ pending: 4 }), "4 pending"],
    ["Reviews reading", reviews({ reading: true, pending: 4 }), "reading"],
    [
      "Reviews failing",
      reviews({ failures: ["dev/web: gh failed", "dev/api: gh failed"], reading: true }),
      "read failed: dev/web: gh failed, dev/api: gh failed",
    ],
    ["Reviews quiet", reviews({}), null],
    ["a board reading", board({ reading: true }), "reading"],
    ["a board failing", board({ failure, reading: true }), "read failed: gh is not signed in"],
    ["a quiet board", board({}), null],
    ["No board", { kind: "no-board", id: "no-board", notices: [], rows: [] }, null],
  ])("tells %s", (_, node, expected) => {
    expect(nodeStatus(node)).toBe(expected);
  });
});

describe("nodeSummary", () => {
  const row = (tone: RowTone, id: string) => ({ tone, situationIds: [id] }) as ItemRow;

  it("counts each state from the most severe, the agent and the app together", () => {
    const rows = [
      row("wait", "a"),
      row("agent", "b"),
      row("error", "c"),
      row("wait", "d"),
      row("app", "e"),
      row("github", "f"),
      row("paused", "g"),
      row("close", "h"),
      row("idle", "i"),
    ];

    expect(nodeSummary(rows)).toEqual({
      parts: [
        { tone: "error", count: 1 },
        { tone: "wait", count: 2 },
        { tone: "close", count: 1 },
        { tone: "agent", count: 2 },
        { tone: "github", count: 1 },
        { tone: "paused", count: 1 },
      ],
      word: "error",
      label: "1 error, 2 waiting, 1 ready to close, 2 working, 1 on GitHub, 1 paused",
      situationIds: ["a", "b", "c", "d", "e", "f", "g", "h", "i"],
    });
  });

  it.each<[RowTone[], string, string]>([
    [["error", "error"], "errors", "2 errors"],
    [["wait"], "waiting", "1 waiting"],
    [["close"], "to close", "1 ready to close"],
    [["app"], "working", "1 working"],
    [["github"], "checks", "1 on GitHub"],
    [["paused"], "paused", "1 paused"],
  ])("names %o by %s", (tones, word, label) => {
    expect(nodeSummary(tones.map((tone, index) => row(tone, `${index}`)))).toMatchObject({
      word,
      label,
    });
  });

  it("is null when nothing counts", () => {
    expect(nodeSummary([row("idle", "a")])).toBeNull();
  });
});

describe("the tree", () => {
  const app = makeState({
    repositories: [
      makeRepository({ id: "repo-1", name: "web", fullName: "dev/web", boardId: "board-1" }),
      makeRepository({
        id: "repo-2",
        name: "api",
        fullName: "dev/api",
        boardId: "board-1",
        missing: true,
        path: "/src/api",
      }),
      makeRepository({
        id: "repo-3",
        name: "cli",
        fullName: "dev/cli",
        missing: true,
        path: "/src/cli",
      }),
      makeRepository({ id: "repo-4", name: "docs", fullName: "dev/docs" }),
    ],
    boards: [makeBoard({ id: "board-1", title: "Roadmap" })],
    tasks: [
      makeTask({ id: "loose", repositoryId: "repo-4", repository: "dev/docs" }),
      makeTask({
        id: "epic-a",
        card: makeTaskCard({
          epic: {
            key: "e1",
            repository: "dev/web",
            number: 9,
            title: "Billing",
            url: "",
            state: "open",
          },
        }),
      }),
      makeTask({ id: "plain" }),
      makeTask({ id: "api", repositoryId: "repo-2", repository: "dev/api" }),
    ],
    reviews: [reviewWith({ id: "review-1" })],
    discussions: [
      discussionWith({ id: "on-board", boardId: "board-1" }),
      discussionWith({ id: "orphan", boardId: "gone" }),
    ],
  });
  app.reviewCenter.pendingCount = 4;

  const shape = (filter: string) =>
    sidebarTree(app, filter, NOW).map((node) => ({
      id: node.id,
      notices:
        node.kind === "reviews" || node.kind === "deploys"
          ? []
          : node.notices.map((notice) => notice.id),
      epics:
        node.kind === "board"
          ? node.epics.map((epic) => [epic.id, epic.rows.map((row) => row.id)])
          : [],
      rows: node.kind === "deploys" ? [] : node.rows.map((row) => row.id),
    }));

  it("orders Reviews, each board, then No board", () => {
    expect(shape(ALL_REPOSITORIES)).toEqual([
      { id: "reviews", notices: [], epics: [], rows: ["review-1"] },
      {
        id: "board:board-1",
        notices: ["notice:repo-2"],
        epics: [["epic:board-1:e1", ["epic-a"]]],
        rows: ["plain", "api", "on-board"],
      },
      { id: "no-board", notices: ["notice:repo-3"], epics: [], rows: ["loose", "orphan"] },
    ]);
  });

  it("keeps the tasks and the notices of the filter, and every review and discussion", () => {
    expect(shape("repo-2")).toEqual([
      { id: "reviews", notices: [], epics: [], rows: ["review-1"] },
      { id: "board:board-1", notices: ["notice:repo-2"], epics: [], rows: ["api", "on-board"] },
      { id: "no-board", notices: [], epics: [], rows: ["orphan"] },
    ]);
  });

  it("leaves No board out with nothing in it", () => {
    const quiet = { ...app, discussions: [], repositories: (app.repositories ?? []).slice(0, 2) };

    expect(sidebarTree(quiet, "repo-1", NOW).map((node) => node.id)).toEqual([
      "reviews",
      "board:board-1",
    ]);
  });

  it("puts Deploys after Reviews, only when a board has deploys, whatever the filter", () => {
    const withDeploys = makeState({
      ...app,
      deploys: makeDeploys({
        boards: [makeDeployBoard({ id: "board-1" })],
        waiting: 3,
        failed: true,
      }),
    });

    for (const filter of [ALL_REPOSITORIES, "repo-2"]) {
      const nodes = sidebarTree(withDeploys, filter, NOW);
      expect(nodes.slice(0, 3).map((node) => node.id)).toEqual([
        "reviews",
        "deploys",
        "board:board-1",
      ]);
    }
    expect(sidebarTree(withDeploys, ALL_REPOSITORIES, NOW)[1]).toEqual({
      kind: "deploys",
      id: "deploys",
      waiting: 3,
      failed: true,
      reading: false,
      failure: null,
    });
    expect(sidebarTree(app, ALL_REPOSITORIES, NOW).map((node) => node.id)).not.toContain("deploys");
  });

  it("walks Deploys as a line with no children, and it holds no item", () => {
    const withDeploys = makeState({
      ...app,
      deploys: makeDeploys({ boards: [makeDeployBoard()] }),
    });
    const nodes = sidebarTree(withDeploys, ALL_REPOSITORIES, NOW);

    expect(
      visibleEntries(nodes, new Set(["reviews"]))
        .slice(0, 2)
        .map((entry) => [entry.id, entry.level]),
    ).toEqual([
      ["reviews", 1],
      ["deploys", 1],
    ]);
    expect(nodes.flatMap(nodeRows).map((row) => row.id)).toEqual(
      sidebarTree(app, ALL_REPOSITORIES, NOW)
        .flatMap(nodeRows)
        .map((row) => row.id),
    );
    expect(nodesOfItem(nodes, "plain")).toEqual(["board:board-1"]);
  });

  it("tells the pending reviews and a missing clone", () => {
    const [reviews, board] = sidebarTree(app, ALL_REPOSITORIES, NOW);

    expect(reviews).toMatchObject({ pending: 4, reading: false, failures: [] });
    expect(board?.kind === "board" && board.notices[0]).toEqual({
      kind: "notice",
      id: "notice:repo-2",
      repositoryId: "repo-2",
      text: "api · clone missing",
      label: "dev/api: the clone at /src/api is missing. Enter to change the path.",
      tooltip: "The clone at /src/api is missing",
    });
  });

  it("walks the visible lines, skipping what collapsed nodes hold", () => {
    const nodes = sidebarTree(app, ALL_REPOSITORIES, NOW);
    const lines = (collapsed: string[]) =>
      visibleEntries(nodes, new Set(collapsed)).map((entry) => [
        entry.id,
        entry.level,
        entry.parentId,
      ]);

    expect(lines(["reviews", "epic:board-1:e1", "no-board"])).toEqual([
      ["reviews", 1, null],
      ["board:board-1", 1, null],
      ["notice:repo-2", 2, "board:board-1"],
      ["epic:board-1:e1", 2, "board:board-1"],
      ["plain", 2, "board:board-1"],
      ["api", 2, "board:board-1"],
      ["on-board", 2, "board:board-1"],
      ["no-board", 1, null],
    ]);
    expect(lines(["board:board-1"]).slice(1, 3)).toEqual([
      ["review-1", 2, "reviews"],
      ["board:board-1", 1, null],
    ]);
    expect(lines([]).find((line) => line[0] === "epic-a")).toEqual([
      "epic-a",
      3,
      "epic:board-1:e1",
    ]);
  });

  it("lists every row of the nodes in tree order, as the strip shows them", () => {
    expect(
      sidebarTree(app, ALL_REPOSITORIES, NOW)
        .flatMap(nodeRows)
        .map((row) => row.id),
    ).toEqual(["review-1", "epic-a", "plain", "api", "on-board", "loose", "orphan"]);
  });

  it.each([
    ["epic-a", ["board:board-1", "epic:board-1:e1"]],
    ["on-board", ["board:board-1"]],
    ["review-1", ["reviews"]],
    ["orphan", ["no-board"]],
    ["nothing", []],
  ])("finds the nodes holding %s", (id, expected) => {
    expect(nodesOfItem(sidebarTree(app, ALL_REPOSITORIES, NOW), id)).toEqual(expected);
  });

  it.each([
    [ALL_REPOSITORIES, null],
    ["repo-1", null],
    ["repo-3", "No tasks in cli."],
  ])("says of the filter %s: %s", (filter, expected) => {
    expect(emptyTreeText(app, filter)).toBe(expected);
  });
});

describe("flashOf", () => {
  const waiting = situation({ id: "reply", group: "waiting" });
  const closing = situation({ id: "close", group: "closing", kind: "close" });
  const failed = situation({ id: "failed", group: "error", kind: "session_error" });
  const row = (situations: Situation[]) => taskRow(makeState(), taskWith({ situations }), NOW);

  it.each([
    ["nothing when none of the situations blinks", [waiting], [], null],
    ["the wait veil for a waiting situation", [waiting], ["reply"], "wait"],
    ["the wait veil for a closing situation", [closing], ["close"], "wait"],
    [
      "the error veil when an error blinks among others",
      [waiting, failed],
      ["reply", "failed"],
      "error",
    ],
    ["only the veil of what blinks", [waiting, failed], ["reply"], "wait"],
  ] as const)("gives %s", (_, situations, flashing, flash) => {
    expect(flashOf([row([...situations])], new Set(flashing))).toBe(flash);
  });
});

describe("the tree with a local board", () => {
  const local = makeLocalBoard({ id: "local-1", title: "Notes" });
  const epic = {
    key: "#3",
    repository: "dev/web",
    number: 3,
    title: "Accounts",
    url: "",
    state: "open",
  };
  const app = makeState({
    repositories: [
      makeRepository({ id: "repo-1", name: "web", fullName: "dev/web", boardId: "board-1" }),
    ],
    boards: [makeBoard({ id: "board-1", title: "Roadmap" }), local],
    tasks: [
      makeTask({
        id: "local-card",
        card: makeTaskCard({ boardId: "local-1", key: "#4", number: 4, local: true }),
      }),
      makeTask({
        id: "local-epic",
        card: makeTaskCard({ boardId: "local-1", key: "#5", number: 5, local: true, epic }),
      }),
      makeTask({ id: "no-card" }),
      makeTask({
        id: "removed",
        card: makeTaskCard({ boardId: "gone", key: "#6", number: 6, local: true }),
      }),
    ],
  });

  const nodes = sidebarTree(app, ALL_REPOSITORIES, NOW);

  it("puts a task of a local card under the local board, with its epic", () => {
    const node = nodes.find((candidate) => candidate.id === "board:local-1");

    expect(node?.kind === "board" && node.rows.map((row) => row.id)).toEqual(["local-card"]);
    expect(node?.kind === "board" && node.epics.map((entry) => entry.id)).toEqual([
      "epic:local-1:#3",
    ]);
  });

  it("puts a task without a card under the GitHub board of its repository", () => {
    const node = nodes.find((candidate) => candidate.id === "board:board-1");

    expect(node?.kind === "board" && node.rows.map((row) => row.id)).toEqual(["no-card"]);
  });

  it("puts a task whose card board was removed under No board", () => {
    const node = nodes.find((candidate) => candidate.id === "no-board");

    expect(node?.kind === "no-board" && node.rows.map((row) => row.id)).toEqual(["removed"]);
  });

  it("keeps the local board of a filtered task and gives it no reading status", () => {
    const filtered = sidebarTree(app, "repo-1", NOW).map((node) => node.id);
    const node = nodes.find((candidate) => candidate.id === "board:local-1");

    expect(filtered).toContain("board:local-1");
    expect(node === undefined ? "missing" : nodeStatus(node)).toBeNull();
  });
});
