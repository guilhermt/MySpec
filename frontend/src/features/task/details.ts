import { hasReviewConversation, prPlaceOf } from "@/features/task/place";
import { stepStatusLabel } from "@/features/task/step-status";
import type { StepperGlyph } from "@/features/task/stepper";
import { stepGlyphOf } from "@/features/task/stepper";
import { baseName, prBaseName } from "@/lib/pull-requests";
import { fallbackReason, prFallbackReason, stepReportLabel } from "@/lib/review-modes";
import { asLifecycleStage, lifecycleOf, stageLabel } from "@/lib/stages";
import { taskModeLabel } from "@/lib/task-modes";
import type {
  CardIssue,
  Repository,
  ReviewMode,
  Step,
  TaskCard,
  TaskConversation,
  TaskSummary,
} from "@/lib/wails";
import { asReviewFallback, asReviewMode, asStepStatus, asTaskMode, asTaskStage } from "@/lib/wails";
import type { StepTab } from "@/store/app-store";

/** DetailsConversation is a row of a conversation; now is the one on screen, not a button. */
export interface DetailsConversation {
  stage: string;
  label: string;
  startedAt: string;
  now: boolean;
}

/** DetailsReport is a row of a review report; file is the artifact name for readArtifact. */
export interface DetailsReport {
  key: string;
  label: string;
  file: string;
  title: string;
}

/** DetailsStepRow is a step in Details: committed, the current one, or not started. */
export type DetailsStepRow =
  | {
      kind: "committed";
      number: number;
      title: string;
      sha: string;
      committedAt: string;
      subject: string;
      conversations: DetailsConversation[];
      reports: DetailsReport[];
    }
  | {
      kind: "current";
      number: number;
      title: string;
      glyph: StepperGlyph;
      /** now is the step on screen. */
      now: boolean;
      /** parallel is a step among two or more active ones: it says its status and opens the step. */
      parallel: boolean;
      /** status is how the step reads on its own, "" with a single active step. */
      status: string;
      mode: "Agent" | "Manual";
      fallbackReason: string;
      reports: DetailsReport[];
    }
  | { kind: "not_started"; step: Step };

/** DetailsModel is what the Details panel of a task lists, group by group. */
export interface DetailsModel {
  /** steps is the Steps group of a Structured task; empty is "Steps come from the plan." before it. */
  steps: { legend: string; rows: DetailsStepRow[]; empty: string | null } | null;
  /** implementation is the Implementation row of a One-Shot task, from the implementation on. */
  implementation: DetailsStepRow | null;
  /** planning is the planning conversations; [] hides the group. */
  planning: DetailsConversation[];
  pullRequest: {
    /** mode is how the review of the pull request runs: the mode, the round of the agent review and why it fell back to Manual. */
    mode: { mode: "Agent" | "Manual"; round: number; fallbackReason: string };
    conversations: DetailsConversation[];
    reports: DetailsReport[];
    pr: { number: number; url: string; base: string; state: string } | null;
  } | null;
  task: {
    repository: string;
    path: string;
    cloneMissing: boolean;
    card: TaskCard | null;
    epic: CardIssue | null;
    mode: string;
    reviewMode: ReviewMode;
    prReviewMode: ReviewMode;
    branch: string;
    base: string;
    worktree: string;
    /** stepWorktree is the place of the step on screen, null when it has none of its own. */
    stepWorktree: { path: string; branch: string } | null;
    startedAt: string;
  };
}

const PLANNING_STAGES: readonly string[] = ["prd", "tech_spec", "plan", "one_shot"];

function conversationRow(
  conversation: TaskConversation,
  label: string,
  onScreenStage: string | null,
): DetailsConversation {
  return {
    stage: conversation.stage,
    label,
    startedAt: conversation.startedAt,
    now: conversation.stage === onScreenStage,
  };
}

function conversationsOf(task: TaskSummary): TaskConversation[] {
  return task.conversations ?? [];
}

function stepConversations(
  task: TaskSummary,
  number: number,
  onScreenStage: string | null,
): DetailsConversation[] {
  const roles = [
    { stage: `step:${number}`, label: "Implementer" },
    { stage: `step_review:${number}`, label: "Reviewer" },
  ];
  return roles.flatMap(({ stage, label }) =>
    conversationsOf(task)
      .filter((conversation) => conversation.stage === stage)
      .map((conversation) => conversationRow(conversation, label, onScreenStage)),
  );
}

// placeOfStep is how a step is named in front of its reports: "Step 3", or "Implementation" in a One-Shot task.
function placeOfStep(task: TaskSummary, number: number): string {
  return asTaskMode(task.mode) === "one_shot" ? "Implementation" : `Step ${number}`;
}

function stepReports(task: TaskSummary, step: Step): DetailsReport[] {
  return (step.reports ?? []).map((report) => {
    const label = stepReportLabel(report.pass, report.clean);
    return {
      key: `step-${step.number}-${report.pass}`,
      label,
      file: `step-reviews/${report.file}`,
      title: `${placeOfStep(task, step.number)} · ${label}`,
    };
  });
}

function stepRow(
  task: TaskSummary,
  step: Step,
  onScreenStage: string | null,
  screenStep: number,
): DetailsStepRow {
  if (asStepStatus(step.status) === "done") {
    return {
      kind: "committed",
      number: step.number,
      title: step.title,
      sha: step.commitSha.slice(0, 7),
      committedAt: step.committedAt,
      subject: step.commitSubject,
      conversations: stepConversations(task, step.number, onScreenStage),
      reports: stepReports(task, step),
    };
  }
  const active = task.activeSteps ?? [];
  if (
    asTaskStage(task.stage) === "implementation" &&
    (active.includes(step.number) || step.number === task.currentStep)
  ) {
    const parallel = active.length > 1;
    return {
      kind: "current",
      number: step.number,
      title: step.title,
      glyph: stepGlyphOf(task, step),
      now: step.number === screenStep,
      parallel,
      status: parallel ? stepStatusLabel(step) : "",
      mode: asReviewMode(step.reviewMode) === "agent" ? "Agent" : "Manual",
      fallbackReason: fallbackReason(asReviewFallback(step.reviewFallback)),
      reports: stepReports(task, step),
    };
  }
  return { kind: "not_started", step };
}

function stepsGroup(
  task: TaskSummary,
  onScreenStage: string | null,
  screenStep: number,
): DetailsModel["steps"] {
  const steps = task.steps ?? [];
  if (steps.length === 0) {
    return { legend: "Steps", rows: [], empty: "Steps come from the plan." };
  }
  const committed = steps.filter((step) => asStepStatus(step.status) === "done").length;
  return {
    legend:
      committed === steps.length
        ? `Steps · ${committed} committed`
        : `Steps · ${committed} of ${steps.length} committed`,
    rows: steps.map((step) => stepRow(task, step, onScreenStage, screenStep)),
    empty: null,
  };
}

function implementationRow(
  task: TaskSummary,
  onScreenStage: string | null,
  screenStep: number,
): DetailsStepRow | null {
  const stage = asTaskStage(task.stage);
  const [step] = task.steps ?? [];
  if ((stage !== "implementation" && stage !== "pr") || step === undefined) {
    return null;
  }
  return stepRow(task, step, onScreenStage, screenStep);
}

function planningConversations(
  task: TaskSummary,
  onScreenStage: string | null,
): DetailsConversation[] {
  return lifecycleOf(asTaskMode(task.mode))
    .filter((id) => PLANNING_STAGES.includes(id))
    .flatMap((id) =>
      conversationsOf(task)
        .filter((conversation) => conversation.stage === id)
        .map((conversation) => conversationRow(conversation, stageLabel(id), onScreenStage)),
    );
}

function pullRequestGroup(
  task: TaskSummary,
  onScreenStage: string | null,
  tab: StepTab,
): DetailsModel["pullRequest"] {
  const pr = task.pr;
  if (asTaskStage(task.stage) !== "pr" || pr === null) {
    return null;
  }
  const open = pr.prNumber > 0;
  // Past its review, the place of the pull request is the conversation of the review, closed: the
  // one on screen.
  const screen =
    prPlaceOf(task, pr, hasReviewConversation(task)).kind === "closedReview"
      ? tab === "implementer"
        ? "pr_fix"
        : "pr_review"
      : onScreenStage;
  const labels = [
    { stage: "pr", label: open ? `Draft and opening · #${pr.prNumber}` : "Draft and opening" },
    // The reviewer is the last row: the reports of its passes sit under it.
    { stage: "pr_fix", label: "PR review · Implementer" },
    { stage: "pr_review", label: "PR review · Reviewer" },
  ];
  const agent = asReviewMode(task.prReviewMode) === "agent";
  const conversations = labels.flatMap(({ stage, label }) =>
    conversationsOf(task)
      .filter((conversation) => conversation.stage === stage)
      .map((conversation) => conversationRow(conversation, label, screen)),
  );
  // A pass without a file (asked, running or unreadable) has no report to open yet.
  const reports = (pr.reports ?? [])
    .filter((report) => report.file !== "")
    .map((report) => {
      const label = stepReportLabel(report.pass, report.clean);
      return {
        key: `pr-${report.pass}`,
        label,
        file: `pr/${report.file}`,
        title: `PR review · ${label}`,
      };
    });
  return {
    mode: {
      mode: agent ? "Agent" : "Manual",
      round: agent ? pr.reviewRound : 0,
      fallbackReason: prFallbackReason(asReviewFallback(task.prReviewFallback)),
    },
    conversations,
    reports,
    pr: open
      ? { number: pr.prNumber, url: pr.prUrl, base: prBaseName(pr), state: pr.prState }
      : null,
  };
}

/**
 * detailsOf is the Details panel of a task: Steps or Implementation, Planning, Pull request and Task.
 * With the step graph on screen no step and no conversation is the one on screen: nothing says now.
 */
export function detailsOf(
  task: TaskSummary,
  repository: Repository | null,
  onScreenStage: string | null,
  tab: StepTab = "reviewer",
  screenStep: Step | null = null,
  graph = false,
): DetailsModel {
  const oneShot = asTaskMode(task.mode) === "one_shot";
  const screen = graph ? 0 : (screenStep?.number ?? task.currentStep);
  const stepPlace =
    asTaskStage(task.stage) === "implementation" &&
    screenStep !== null &&
    screenStep.worktreePath !== ""
      ? { path: screenStep.worktreePath, branch: screenStep.branch }
      : null;
  return {
    steps: oneShot ? null : stepsGroup(task, onScreenStage, screen),
    implementation: oneShot ? implementationRow(task, onScreenStage, screen) : null,
    planning: planningConversations(task, onScreenStage),
    pullRequest: pullRequestGroup(task, onScreenStage, tab),
    task: {
      repository: task.repository,
      path: repository?.path ?? "",
      cloneMissing: repository?.missing ?? false,
      card: task.card,
      epic: task.card?.epic ?? null,
      mode: taskModeLabel(asTaskMode(task.mode)),
      reviewMode: asReviewMode(task.reviewMode),
      prReviewMode: asReviewMode(task.prReviewMode),
      branch: task.branch,
      base: baseName(task.baseBranch),
      worktree: task.worktreePath,
      stepWorktree: stepPlace,
      startedAt: task.createdAt,
    },
  };
}

/** reportOf is the report of Details read from a file, null when Details doesn't list it. */
export function reportOf(model: DetailsModel, file: string): DetailsReport | null {
  const rows = [
    ...(model.steps?.rows ?? []),
    ...(model.implementation ? [model.implementation] : []),
  ];
  const reports = [
    ...rows.flatMap((row) => (row.kind === "not_started" ? [] : row.reports)),
    ...(model.pullRequest?.reports ?? []),
  ];
  return file === "" ? null : (reports.find((report) => report.file === file) ?? null);
}

/** earlierPlace is the <Lugar> of an earlier conversation: PRD, Step 2 · Implementer, Draft and opening… */
export function earlierPlace(task: TaskSummary, stage: string): string {
  const step = /^(step|step_review):(\d+)$/.exec(stage);
  if (step !== null) {
    const role = step[1] === "step" ? "Implementer" : "Reviewer";
    return `${placeOfStep(task, Number(step[2]))} · ${role}`;
  }
  if (stage === "pr") {
    return "Draft and opening";
  }
  if (stage === "pr_fix") {
    return "PR review · Implementer";
  }
  const id = asLifecycleStage(stage);
  return id === null ? stage : stageLabel(id);
}

/** backTarget is the <agora> of Back to …: step 3, the implementation, the PRD, the pull request… */
export function backTarget(
  task: TaskSummary,
  screenStage: string | null,
  step: Step | null,
): string {
  switch (asTaskStage(task.stage)) {
    case "prd":
      return "the PRD";
    case "tech_spec":
      return "the tech spec";
    case "plan":
      return "the plan";
    case "one_shot":
      return "planning";
    case "implementation":
      return asTaskMode(task.mode) === "one_shot" || step === null
        ? "the implementation"
        : `step ${step.number}`;
    case "pr":
      switch (screenStage) {
        case "pr_review":
          return "the PR review";
        case "pr_fix":
          return "the implementer of the PR review";
        default:
          return "the pull request";
      }
  }
}
