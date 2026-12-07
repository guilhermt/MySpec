import type { RequestButton, RequestModel } from "@/components/system/RequestBar";
import { pendingOf } from "@/features/chat/composer";
import { voiceInSentence, voiceOf } from "@/features/chat/markers";
import {
  discardedPass,
  findingsBar,
  findingsFormOf,
  REWRITE_UNREADABLE,
} from "@/features/task/pr-findings";
import { canCloseTask, closeHint, draftAtHand } from "@/features/task/pr-status";
import {
  divergenceOf,
  hasStepSession,
  reviewCountLabel,
  stepStage,
} from "@/features/task/step-status";
import { isPaused } from "@/features/task/task-session";
import { type DivergenceAction, divergenceActions, divergenceText } from "@/lib/divergences";
import type { RequestFocus } from "@/lib/focus";
import { hasReviewConversation, prBaseName, troubleLabel } from "@/lib/pull-requests";
import { fallbackReason, prFallbackReason } from "@/lib/review-modes";
import {
  compactWait,
  compareSeverity,
  compareSituations,
  counted,
  isSessionKind,
  lowerFirst,
  prFixSituation,
  prSituation,
  prTabSituation,
  reviewerSituation,
  situationLabel,
  spokenWait,
  stageSituation,
  stepSituation,
} from "@/lib/situations";
import { asLifecycleStage, stageLabel } from "@/lib/stages";
import type {
  BlockReason,
  Divergence,
  Entry,
  Place,
  PRBlockReason,
  PullRequest,
  Repository,
  Review,
  ReviewFallback,
  Situation,
  SituationGroup,
  SituationKind,
  Step,
  TaskSummary,
} from "@/lib/wails";
import {
  asBlockReason,
  asPlaceKind,
  asPRBlockReason,
  asPRStatus,
  asReviewFallback,
  asSituationForm,
  asSituationGroup,
  asSituationKind,
  asStepStatus,
  asTaskMode,
  asTaskStage,
} from "@/lib/wails";
import { PR_TAB_SLOT, type PrDraft, type StepTab } from "@/store/app-store";

/** TaskRequestAction is what a button of the request bar of a task does. */
export type TaskRequestAction =
  | "openInEditor"
  | "approveStep"
  | "discardStep"
  | "continue"
  | "approveDraft"
  | "discardDraft"
  | "approvePR"
  | "openPR"
  | "closeTask"
  | "reviewAgain"
  | "deleteTask"
  | "show"
  | "retrySession"
  | "cleanAndStart"
  | "changePath"
  | "retryStep"
  | "retryPR"
  | "showProblems"
  | "nextToDecide"
  | "approveRest"
  | "applyFindings"
  | "checkAgain"
  | "askAgain"
  | "adopt";

/** TaskRequestButton is one button of the request bar of a task. */
export type TaskRequestButton = RequestButton<TaskRequestAction>;

/** TaskRequestModel is the request bar of the task screen. */
export type TaskRequestModel = RequestModel<TaskRequestAction, RequestFocus>;

/** PendingRequest is the card the conversation on screen holds pending, read from its transcript. */
export type PendingRequest =
  | { kind: "question"; questions: number }
  | { kind: "permission"; defaultToNo: boolean };

/** OtherConversationModel is the bar of a step, or of a PR review, whose other conversation asks, and not the one on screen. */
export interface OtherConversationModel {
  /** failed is the other conversation having stopped on an error; otherwise it waits. */
  failed: boolean;
  /** label is "The reviewer waits · Question", or "Session error · Reviewer". */
  label: string;
  /** goLabel is "Go to reviewer", "Go to implementer". */
  goLabel: string;
  /** goTab is the tab of the other conversation. */
  goTab: StepTab;
  /** slot is where the tabs are stored: the number of the step, or PR_TAB_SLOT. */
  slot: number;
  /** status is what the bar's status says. */
  status: string;
  situationId: string;
  time?: { short: string; long: string };
}

/** RequestKind is each situation whose bar the task screen draws. */
export type RequestKind = Extract<
  SituationKind,
  | "step_review"
  | "step_empty"
  | "ready_to_continue"
  | "draft"
  | "changes_review"
  | "merge"
  | "pr_trouble"
  | "pr_closed"
  | "findings"
  | "divergence"
>;

/** Want is what the bar asks for: the kind of the request and its form, from a situation or from the state. */
interface Want {
  kind: RequestKind;
  /** approve is the review with every file staged; close, the merge whose closing is offered; decide, apply and text are the findings. */
  form: "" | "approve" | "close" | "decide" | "apply" | "text";
}

/**
 * Bar is the part of the bar both sources draw the same; without a focus of its own, the focus is
 * the primary when an action can be pressed, else the bar.
 */
export type Bar<A extends string = TaskRequestAction> = Omit<
  RequestModel<A, RequestFocus>,
  "glyph" | "time" | "situationId" | "focus"
> & {
  focus?: RequestFocus;
};

/** Drawn is a bar as the task screen draws it, before the glyph, the wait and the situation. */
type Drawn<A extends string> = Omit<
  RequestModel<A, RequestFocus>,
  "glyph" | "time" | "situationId"
>;

const DIVERGENCE_LOADING: Record<DivergenceAction["kind"], string> = {
  checkAgain: "Checking…",
  askAgain: "Asking…",
  adopt: "Adopting…",
  openPR: "Opening…",
};

/**
 * divergenceBar is the bar of a divergence, in the three screens: what the app expected, what it
 * found and the ways out, the first of them primary. openPR is the button of the screen whose
 * action opens the pull request; without one, the divergence has no such way out.
 */
export function divergenceBar<A extends string>(
  d: Divergence,
  place: string,
  openPR?: RequestButton<A>,
): Bar<A> {
  const { expected, found, paths } = divergenceText(d);
  const label = "Not as expected";
  const actions = divergenceActions(d).flatMap((action, index): RequestButton<A>[] => {
    const variant = index === 0 ? "primary" : "secondary";
    if (action.kind === "openPR") {
      return openPR === undefined
        ? []
        : [{ ...openPR, label: action.label, variant, loadingLabel: DIVERGENCE_LOADING.openPR }];
    }
    return [
      {
        action: action.kind as A,
        label: action.label,
        variant,
        loadingLabel: DIVERGENCE_LOADING[action.kind],
        ...(action.kind === "adopt" ? { choice: action.choice } : {}),
      },
    ];
  });
  return {
    form: "error",
    label,
    place,
    progress: `Expected ${expected} · found ${found}`,
    progressTooltip: `MySpec expected ${expected}. It found ${found}${paths === undefined ? "" : `: ${paths.join(", ")}`}.`,
    status: statusOf(label, place),
    actions,
    focus: "primary",
  };
}

/** divergencePlace is where in a task the conversation of a divergence is: Implementer, Reviewer, PR or PR review. */
export function divergencePlace(stage: string): string {
  switch (stage.split(":")[0]) {
    case "step_review":
      return "Reviewer";
    case "pr":
      return "PR";
    case "pr_review":
      return "PR review";
    default:
      return "Implementer";
  }
}

const STEP_KINDS: readonly SituationKind[] = ["step_review", "step_empty"];
const PR_KINDS: readonly SituationKind[] = [
  "draft",
  "changes_review",
  "merge",
  "pr_trouble",
  "pr_closed",
];

export const TONES: Record<SituationGroup, "wait" | "error" | "close"> = {
  error: "error",
  waiting: "wait",
  closing: "close",
};

function openInEditor(disabledReason?: string): TaskRequestButton {
  return {
    action: "openInEditor",
    label: "Open in VS Code",
    variant: "secondary",
    shortcut: "Ctrl E",
    loadingLabel: "",
    ...(disabledReason === undefined ? {} : { disabledReason }),
  };
}

/** approveButton is Approve of a review of changes, dashed with what is left to stage while the review isn't whole. */
export function approveButton<A extends string>(
  action: A,
  review: Review | null,
): RequestButton<A> {
  const button: RequestButton<A> = {
    action,
    label: "Approve",
    variant: "primary",
    loadingLabel: "Approving…",
  };
  if (review === null) {
    return button;
  }
  if (review.error !== "") {
    return { ...button, disabledReason: "The worktree couldn't be read" };
  }
  if (review.percent < 100) {
    const left = review.total - review.staged;
    return { ...button, disabledReason: `Stage ${left} more ${left === 1 ? "file" : "files"}` };
  }
  return button;
}

// heldButton keeps a button that works on the code disabled while held says why, unless the button
// already has a reason of its own.
function heldButton<A extends string>(
  button: RequestButton<A>,
  held: string | undefined,
): RequestButton<A> {
  return held === undefined || button.disabledReason !== undefined
    ? button
    : { ...button, disabledReason: held };
}

/** approveRestButton approves at once the findings with no decision, on the bar of either review; it has no key. */
export function approveRestButton<A extends string>(left: number): RequestButton<A> {
  return {
    action: "approveRest" as A,
    label: "Approve the rest",
    variant: "secondary",
    tooltip: `Approve the ${counted(left, "finding")} not decided yet`,
    loadingLabel: "Approving…",
  };
}

// staged is how far a review got: "5 of 7 files staged · 71%"; "" when the worktree couldn't be read.
function staged(review: Review | null): string[] {
  return review === null || review.error !== ""
    ? []
    : [`${reviewCountLabel(review)} · ${review.percent}%`];
}

function joined(parts: readonly string[]): string {
  return parts.join(" · ");
}

function stepBar(task: TaskSummary, step: Step, want: Want): Bar {
  if (want.kind === "step_empty") {
    const label = `Step ${step.number} has no changes`;
    const discard =
      asTaskMode(task.mode) === "one_shot"
        ? "Discard the implementation…"
        : `Discard step ${step.number}…`;
    return {
      form: "tinted",
      label,
      status: label,
      actions: [{ action: "discardStep", label: discard, variant: "secondary", loadingLabel: "" }],
    };
  }
  const notes = [...staged(step.review)];
  const fallback = asReviewFallback(step.reviewFallback);
  if (fallback === "rounds_exhausted" || fallback === "commit_failed") {
    notes.push(lowerFirst(fallbackReason(fallback)));
  }
  const label =
    want.form === "approve" ? `Approve step ${step.number}` : `Review step ${step.number}`;
  return {
    form: "tinted",
    label,
    progress: joined(notes),
    status: label,
    actions: [
      openInEditor(step.worktreePath === "" ? "The worktree doesn't exist yet" : undefined),
      approveButton("approveStep", step.review),
    ],
  };
}

function continueBar(task: TaskSummary): Bar {
  const stage = asLifecycleStage(task.stage);
  const place = stage === null ? "" : stageLabel(stage);
  return {
    form: "tinted",
    label: "Ready to continue",
    place,
    status: `Ready to continue · ${place}`,
    actions: [
      { action: "continue", label: "Continue", variant: "primary", loadingLabel: "Continuing…" },
    ],
  };
}

// effectiveDraft is the title and the body the user would send: what the user edited, field by
// field, falling back to the agent's draft on disk.
function effectiveDraft(pr: PullRequest, edited: PrDraft | null): PrDraft {
  return {
    title: edited?.title ?? pr.draft?.title ?? "",
    body: edited?.body ?? pr.draft?.body ?? "",
  };
}

function draftRefusal(pr: PullRequest, draft: PrDraft): string | undefined {
  if (pr.turnRunning) {
    return "Wait for the agent to finish";
  }
  if (draft.title.trim() === "" || draft.body.trim() === "") {
    return "Write a title and a description";
  }
  return undefined;
}

// approveDraftButton is Approve draft, disabled with the reason the draft can't be sent yet.
export function approveDraftButton(pr: PullRequest, edited: PrDraft | null): TaskRequestButton {
  const refusal = draftRefusal(pr, effectiveDraft(pr, edited));
  return {
    action: "approveDraft",
    label: "Approve draft",
    variant: "primary",
    loadingLabel: "Approving…",
    ...(refusal === undefined ? {} : { disabledReason: refusal }),
  };
}

function closeTaskButton(
  variant: "primary" | "secondary",
  disabledReason?: string,
): TaskRequestButton {
  return {
    action: "closeTask",
    label: "Close task",
    variant,
    loadingLabel: "Closing…",
    ...(disabledReason === undefined || disabledReason === "" ? {} : { disabledReason }),
  };
}

const OPEN_PR: TaskRequestButton = {
  action: "openPR",
  label: "Open PR",
  variant: "secondary",
  loadingLabel: "",
};

function mergeBar(pr: PullRequest, want: Want, repository: Repository | null): Bar {
  const number = `#${pr.prNumber}`;
  const updates = `Removes the worktree and the branch, then updates ${prBaseName(pr)}`;
  if (asPRStatus(pr.status) === "merged") {
    const place = `${number} merged`;
    return {
      form: "closing",
      label: "Ready to close",
      place,
      progress: updates,
      status: `Ready to close · ${place}`,
      actions: [
        closeTaskButton("primary", canCloseTask(pr) ? undefined : closeHint(pr, repository)),
      ],
    };
  }
  if (want.form === "close") {
    return {
      form: "closing",
      label: "Ready to close",
      place: number,
      progress: `Couldn't confirm the merge · ${updates}`,
      progressTooltip: pr.checkError,
      status: `Ready to close · ${number}`,
      actions: [OPEN_PR, closeTaskButton("primary")],
    };
  }
  const base = { form: "tinted" as const, label: "Ready to merge", place: number };
  const status = `Ready to merge · ${number}`;
  if (pr.cloneMissing) {
    return { ...base, progress: closeHint(pr, repository), status, actions: [OPEN_PR] };
  }
  if (discardedPass(pr)) {
    const unreadable = pr.unreadableReport !== "";
    return {
      ...base,
      progress: joined([
        `Nothing approved in pass ${pr.currentPass}`,
        ...(unreadable ? [REWRITE_UNREADABLE] : []),
      ]),
      ...(unreadable ? { progressTooltip: pr.unreadableReport } : {}),
      status,
      actions: [OPEN_PR],
    };
  }
  return { ...base, progress: "", status, actions: [OPEN_PR] };
}

/** REVIEW_AGAIN_TOOLTIP is what Review again does to a pull request in trouble. */
export const REVIEW_AGAIN_TOOLTIP =
  "Review again reads GitHub and turns this into findings of a new pass.";

function troubleBar(pr: PullRequest): Bar {
  const failed = pr.trouble.failedChecks ?? [];
  const notes: string[] = [];
  if (failed.length > 0) {
    notes.push(`Failed: ${failed.join(", ")}`);
  }
  if (pr.trouble.conflict) {
    notes.push(`Conflict with ${prBaseName(pr)}`);
  }
  if (pr.canClose) {
    notes.push("Couldn't confirm the merge");
  }
  const label = troubleLabel(pr.trouble);
  const actions: TaskRequestButton[] = [
    {
      action: "reviewAgain",
      label: "Review again",
      variant: "primary",
      loadingLabel: "Asking…",
      tooltip: REVIEW_AGAIN_TOOLTIP,
    },
  ];
  if (pr.canClose) {
    actions.push(closeTaskButton("secondary"));
  }
  return {
    form: "error",
    label,
    progress: joined(notes),
    ...(pr.canClose ? { progressTooltip: pr.checkError } : {}),
    status: label,
    actions,
  };
}

function prBar(
  pr: PullRequest,
  fallback: ReviewFallback,
  want: Want,
  repository: Repository | null,
  editedDraft: PrDraft | null,
  held: string | undefined,
): Bar {
  switch (want.kind) {
    case "draft":
      return {
        form: "tinted",
        label: "Draft to approve",
        status: "Draft to approve",
        actions: [
          approveDraftButton(pr, editedDraft),
          {
            action: "discardDraft",
            label: "Discard draft",
            variant: "secondary",
            loadingLabel: "",
          },
        ],
      };
    case "changes_review": {
      const notes = [...staged(pr.review)];
      if (fallback === "commit_failed") {
        notes.push(lowerFirst(prFallbackReason(fallback)));
      }
      const label = want.form === "approve" ? "Approve changes" : "Review changes";
      const place = "PR review";
      return {
        form: "tinted",
        label,
        place,
        progress: joined(notes),
        status: statusOf(label, place),
        actions: [openInEditor(), heldButton(approveButton("approvePR", pr.review), held)],
      };
    }
    case "findings":
      return findingsBar(
        pr,
        want.form === "decide" || want.form === "apply" ? want.form : "text",
        fallback,
        held,
      );
    case "merge":
      return mergeBar(pr, want, repository);
    case "pr_trouble":
      return troubleBar(pr);
    default: {
      const place = `#${pr.prNumber}`;
      return {
        form: "error",
        label: "PR closed unmerged",
        place,
        status: `PR closed unmerged · ${place}`,
        actions: [
          { action: "deleteTask", label: "Delete task…", variant: "secondary", loadingLabel: "" },
        ],
      };
    }
  }
}

function barOf(
  task: TaskSummary,
  step: Step | null,
  want: Want,
  repository: Repository | null,
  editedDraft: PrDraft | null,
  held: string | undefined,
): Bar | null {
  switch (want.kind) {
    case "step_review":
    case "step_empty": {
      return step === null ? null : stepBar(task, step, want);
    }
    case "ready_to_continue":
      return continueBar(task);
    case "divergence": {
      const divergence = divergenceOf(task, step);
      const { pr } = task;
      if (divergence === null) {
        return null;
      }
      return divergenceBar(
        divergence,
        divergencePlace(divergence.stage),
        pr === null ? undefined : approveDraftButton(pr, editedDraft),
      );
    }
    default:
      return task.pr === null
        ? null
        : prBar(
            task.pr,
            asReviewFallback(task.prReviewFallback),
            want,
            repository,
            editedDraft,
            held,
          );
  }
}

// focusOf is the focus of a bar without one of its own: the primary, or the first action that can
// be pressed, when there is one; else the bar.
function focusOf(actions: readonly RequestButton<string>[]): RequestFocus {
  return actions.some((action) => action.disabledReason === undefined) ? "primary" : "bar";
}

// clean drops the parts a bar doesn't have and settles its focus, so a bar reads the same
// whichever source drew it.
export function clean<A extends string>(bar: Bar<A>): Drawn<A> {
  const { place, progress, progressTooltip, focus, ...rest } = bar;
  return {
    ...rest,
    ...(place === undefined || place === "" ? {} : { place }),
    ...(progress === undefined || progress === "" ? {} : { progress }),
    ...(progressTooltip === undefined || progressTooltip === "" ? {} : { progressTooltip }),
    focus: focus ?? focusOf(rest.actions),
  };
}

// drawn is the bar of a situation, with its glyph, without the wait, which the screen adds.
export function drawn<A extends string>(
  situation: Situation,
  bar: Bar<A>,
): RequestModel<A, RequestFocus> {
  return {
    ...clean(bar),
    glyph: TONES[asSituationGroup(situation.group)],
    situationId: situation.id,
  };
}

function formOf(situation: Situation): Want["form"] {
  switch (asSituationForm(situation.form)) {
    case "approve":
      return "approve";
    case "close":
      return "close";
    case "decide":
      return "decide";
    case "apply":
      return "apply";
    default:
      return "";
  }
}

// TASK_KINDS are the situations of a task whose bar the task screen draws.
const TASK_KINDS: readonly SituationKind[] = [
  ...STEP_KINDS,
  ...PR_KINDS,
  "ready_to_continue",
  "question",
  "permission",
  "reply",
  "session_error",
  "step_blocked",
  "worktree_unreadable",
  "pr_blocked",
  "plan_invalid",
  "findings",
  "divergence",
];

// prScreenSituation is the situation of the pull request on screen: of the tab chosen with the two
// conversations of its review. The findings, the changes, the merge, the trouble and the block are
// on both tabs; a question is only on the tab of the agent that asks.
function prScreenSituation(task: TaskSummary, tab: StepTab): Situation | null {
  return hasReviewConversation(task) ? prTabSituation(task, tab) : prSituation(task);
}

// screenSituation is the situation of the conversation on screen, null when there is none: the one
// of the step (step_review and step_empty are on both tabs), of the tab on screen, of the stage or
// of the pull request.
export function screenSituationOf(
  task: TaskSummary,
  step: Step | null,
  tab: StepTab,
): Situation | null {
  let found: Situation | null = null;
  if (step !== null) {
    const inStep = stepSituation(task, step.number);
    const onReviewer = tab === "reviewer" && step.reviewer !== null;
    found =
      inStep !== null && STEP_KINDS.includes(asSituationKind(inStep.kind))
        ? inStep
        : onReviewer
          ? reviewerSituation(task, step.number)
          : inStep;
  }
  found ??= stageSituation(task) ?? prScreenSituation(task, tab);
  return found !== null && TASK_KINDS.includes(asSituationKind(found.kind)) ? found : null;
}

/**
 * stepScreenSituationOf is the most serious situation of the step on screen, in either of its tabs,
 * which is what decides whether another step asks more; without a step, the situation of the tab.
 */
export function stepScreenSituationOf(
  task: TaskSummary,
  step: Step | null,
  tab: StepTab,
): Situation | null {
  if (step === null) {
    return screenSituationOf(task, null, tab);
  }
  const found = [
    screenSituationOf(task, step, "implementer"),
    screenSituationOf(task, step, "reviewer"),
  ].filter((situation): situation is Situation => situation !== null);
  return found.sort(compareSeverity)[0] ?? null;
}

/** screenSituationKindOf is the kind of the situation of the conversation on screen, null without one. */
export function screenSituationKindOf(
  task: TaskSummary,
  step: Step | null,
  tab: StepTab,
): SituationKind | null {
  const situation = screenSituationOf(task, step, tab);
  return situation === null ? null : asSituationKind(situation.kind);
}

// pausedWant is what the state of the step or of the pull request asks for while the task is paused.
function pausedWant(task: TaskSummary, step: Step | null): Want | null {
  if (step !== null) {
    switch (asStepStatus(step.status)) {
      case "awaiting_review":
      case "in_review":
        return { kind: "step_review", form: "" };
      case "ready_to_approve":
        return { kind: "step_review", form: "approve" };
      case "nothing_to_commit":
        return { kind: "step_empty", form: "" };
      case "diverged":
        return { kind: "divergence", form: "" };
      default:
        return null;
    }
  }
  const pr = task.pr;
  if (pr === null) {
    return null;
  }
  switch (asPRStatus(pr.status)) {
    case "draft_ready":
      return { kind: "draft", form: "" };
    case "in_review":
      return { kind: "changes_review", form: "" };
    case "ready_to_approve":
      return { kind: "changes_review", form: "approve" };
    case "done":
      return { kind: "merge", form: pr.canClose ? "close" : "" };
    case "merged":
      return { kind: "merge", form: "close" };
    case "trouble":
      return { kind: "pr_trouble", form: "" };
    case "pr_closed":
      return { kind: "pr_closed", form: "" };
    case "awaiting_decision":
      return { kind: "findings", form: findingsFormOf(pr) };
    case "diverged":
      return { kind: "divergence", form: "" };
    default:
      return null;
  }
}

/**
 * pausedRequestOf is the paused half: what the state of the step or the PR asks for, quiet, without
 * a chip. held is why the task can't work on the code of its pull request, from codeHeldReason.
 */
export function pausedRequestOf(
  task: TaskSummary,
  step: Step | null,
  repository: Repository | null = null,
  editedDraft: PrDraft | null = null,
  held?: string,
): TaskRequestModel | null {
  const want = pausedWant(task, step);
  const bar = want === null ? null : barOf(task, step, want, repository, editedDraft, held);
  return bar === null ? null : { ...clean(bar), form: "quiet", glyph: "paused", situationId: null };
}

// situationRequestOf is the bar of a situation of the task, without the wait.
function situationRequestOf(
  situation: Situation,
  task: TaskSummary,
  step: Step | null,
  pending: PendingRequest | null,
  repository: Repository | null,
  editedDraft: PrDraft | null,
  held: string | undefined,
): TaskRequestModel | null {
  const kind = asSituationKind(situation.kind);
  switch (kind) {
    case "question":
    case "permission":
    case "reply":
    case "session_error": {
      const { pr } = task;
      const session = situationSession(situation, task);
      const actions =
        asPlaceKind(situation.place.kind) === "pr" &&
        pr !== null &&
        draftAtHand(pr, task.divergence)
          ? [approveDraftButton(pr, editedDraft)]
          : [];
      return sessionRequestOf(situation, session, conversationName(session.stage), pending, {
        label: "Waiting for reply",
        actions,
      });
    }
    case "step_blocked":
    case "worktree_unreadable":
    case "pr_blocked":
      return blockRequestOf(situation, task);
    case "plan_invalid":
      return planRequestOf(situation, task);
    default: {
      const form = formOf(situation);
      const bar = barOf(
        task,
        step,
        { kind: kind as RequestKind, form: kind === "findings" && form === "" ? "text" : form },
        repository,
        editedDraft,
        held,
      );
      return bar === null ? null : drawn(situation, bar);
    }
  }
}

/**
 * taskRequestOf is the request bar of the task screen: the situation of the conversation on screen
 * (not paused), or what the state of the step or the PR asks for (paused); null for everything
 * else. pending is the card the conversation on screen holds pending; held is why the task can't
 * work on the code of its pull request, from codeHeldReason.
 */
export function taskRequestOf(
  task: TaskSummary,
  step: Step | null,
  tab: StepTab,
  now: number,
  repository: Repository | null = null,
  editedDraft: PrDraft | null = null,
  pending: PendingRequest | null = null,
  held?: string,
): TaskRequestModel | null {
  if (isPaused(task)) {
    return pausedRequestOf(task, step, repository, editedDraft, held);
  }
  const situation = screenSituationOf(task, step, tab);
  const request =
    situation === null
      ? null
      : situationRequestOf(situation, task, step, pending, repository, editedDraft, held);
  if (situation === null || request === null) {
    return null;
  }
  return {
    ...request,
    time: {
      short: compactWait(situation.startedAt, now),
      long: spokenWait(situation.startedAt, now),
      tone: TONES[asSituationGroup(situation.group)],
    },
  };
}

/** pendingRequestOf is the card a conversation holds pending, from its entries: the last question or permission still unanswered. */
export function pendingRequestOf(entries: readonly Entry[]): PendingRequest | null {
  const { question, permission, last } = pendingOf(entries);
  if (last === "question" && question !== null) {
    return { kind: "question", questions: (question.questions ?? []).length };
  }
  if (last === "permission" && permission !== null) {
    return { kind: "permission", defaultToNo: permission.defaultToNo };
  }
  return null;
}

/**
 * screenStageOf is the session stage of the conversation on screen: the tab of the step that runs
 * in the implementation, the tab of the review in the PR stage (the pull request's session before
 * the review has a conversation), the stage itself before; "" when the place has none yet.
 */
export function screenStageOf(task: TaskSummary, step: Step | null, tab: StepTab): string {
  switch (asTaskStage(task.stage)) {
    case "implementation": {
      if (step === null) {
        return "";
      }
      return tab === "reviewer" && step.reviewer !== null
        ? step.reviewer.sessionStage
        : stepStage(step.number);
    }
    case "pr": {
      const { pr } = task;
      if (pr === null) {
        return "";
      }
      if (!hasReviewConversation(task)) {
        return pr.sessionStage;
      }
      if (tab === "implementer") {
        return "pr_fix";
      }
      return pr.sessionStage === "" ? "pr_review" : pr.sessionStage;
    }
    default:
      return task.stage;
  }
}

/** BLOCK_WORDS are the short reasons of a blocked step, the place of its bar. */
const BLOCK_WORDS: Record<BlockReason, string> = {
  dirty_worktree: "worktree not clean",
  fetch_failed: "fetch failed",
  no_base_branch: "no base branch",
  path_exists: "path exists",
  branch_exists: "branch exists",
  git_failed: "git failed",
  clone_missing: "clone missing",
};

/** PR_BLOCK_WORDS are the short reasons of a blocked pull request, the place of its bar. */
const PR_BLOCK_WORDS: Record<PRBlockReason, string> = {
  gh_missing: "gh not installed",
  gh_unauthenticated: "gh not signed in",
  gh_failed: "gh failed",
  git_failed: "git failed",
  no_worktree: "no worktree",
  push_failed: "push failed",
  open_failed: "opening failed",
  receive_failed: "receive failed",
};

/** SESSION_WORDS are the short words of what a conversation asks, on the bar of the other one. */
const SESSION_WORDS: Partial<Record<SituationKind, string>> = {
  permission: "Permission",
  question: "Question",
  reply: "Reply",
};

/** TAB_NAMES are the conversations of the two tabs of a step, as the bar names them. */
const TAB_NAMES: Record<StepTab, string> = { implementer: "Implementer", reviewer: "Reviewer" };

/** SHOW is the action of a bar whose card holds the answer: it goes to the card. */
const SHOW: RequestButton<SessionAction> = {
  action: "show",
  label: "Show",
  variant: "secondary",
  loadingLabel: "",
};

// statusOf is what the bar's status says: the label and the place.
export function statusOf(label: string, place = ""): string {
  return place === "" ? label : `${label} · ${place}`;
}

// conversationName is what the bar calls a conversation of a task, by its session stage.
export function conversationName(stage: string): string {
  switch (stage.split(":")[0]) {
    case "prd":
      return "PRD";
    case "tech_spec":
      return "Tech spec";
    case "plan":
      return "Plan";
    case "one_shot":
      return "Planning";
    case "step":
      return "Implementer";
    case "step_review":
      return "Reviewer";
    case "pr":
      return "PR";
    case "pr_review":
      return "Reviewer";
    case "pr_fix":
      return "Implementer";
    default:
      return "";
  }
}

/** retryLabelOf is the label of Retry on a session that stopped: "Retry implementer", "Retry PRD agent". */
export function retryLabelOf(stage: string): string {
  const who = voiceInSentence(voiceOf(stage));
  return who === "" ? "Retry" : `Retry ${who}`;
}

function stepOf(task: TaskSummary, number: number): Step | null {
  return (task.steps ?? []).find((step) => step.number === number) ?? null;
}

/** SituationSessionView is the session a situation is in. */
export interface SituationSessionView {
  /** stage is the session stage: prd, step:4, pr_review, review. */
  stage: string;
  lastError: string;
}

// situationSession is the session a situation is in, by its place.
export function situationSession(situation: Situation, task: TaskSummary): SituationSessionView {
  const { place } = situation;
  switch (asPlaceKind(place.kind)) {
    case "step":
      return {
        stage: stepStage(place.step),
        lastError: stepOf(task, place.step)?.implementer?.lastError ?? "",
      };
    case "step_review": {
      const reviewer = stepOf(task, place.step)?.reviewer ?? null;
      return {
        stage: reviewer?.sessionStage ?? `step_review:${place.step}`,
        lastError: reviewer?.lastError ?? "",
      };
    }
    case "pr":
      return {
        stage: task.pr === null || task.pr.sessionStage === "" ? "pr" : task.pr.sessionStage,
        lastError: task.pr?.lastError ?? "",
      };
    case "pr_fix":
      return { stage: "pr_fix", lastError: task.pr?.implementer?.lastError ?? "" };
    default:
      return { stage: place.stage, lastError: task.lastError };
  }
}

/** SessionAction is what a bar of a conversation's situation does on its own: Show and Retry. */
export type SessionAction = "show" | "retrySession";

/**
 * sessionRequestOf is the bar of what a conversation asks: a question or a permission, quiet with
 * Show; a reply, tinted, with what the caller says of it; a session error, with Retry when the
 * session stopped and none when only its turn failed. The place is the conversation. Without the
 * wait, which the screen adds.
 */
export function sessionRequestOf<A extends string>(
  s: Situation,
  session: SituationSessionView,
  place: string,
  pending: PendingRequest | null,
  reply: { label: string; progress?: string; actions: RequestButton<A>[] },
): RequestModel<A | SessionAction, RequestFocus> {
  switch (asSituationKind(s.kind)) {
    case "question": {
      const questions = pending?.kind === "question" ? pending.questions : 0;
      return drawn(s, {
        form: "quiet",
        label: "Question",
        place,
        progress: questions > 1 ? `${questions} questions` : "",
        status: statusOf("Question", place),
        actions: [SHOW],
        focus: "question",
      });
    }
    case "permission":
      return drawn(s, {
        form: "quiet",
        label: "Permission",
        place,
        status: statusOf("Permission", place),
        actions: [SHOW],
        focus: "permission",
      });
    case "session_error": {
      // A turn that failed leaves the session alive: the answer goes through the composer, and
      // Retry would do nothing.
      const actions: RequestButton<SessionAction>[] =
        session.lastError === ""
          ? []
          : [
              {
                action: "retrySession",
                label: retryLabelOf(session.stage),
                variant: "primary",
                loadingLabel: "Retrying…",
                stage: session.stage,
              },
            ];
      return drawn(s, {
        form: "error",
        label: "Session error",
        place,
        status: statusOf("Session error", place),
        actions,
        focus: actions.length > 0 ? "primary" : "composer",
      });
    }
    default:
      return drawn(s, {
        form: "tinted",
        label: reply.label,
        place,
        ...(reply.progress === undefined
          ? {}
          : { progress: reply.progress, progressTooltip: reply.progress }),
        status: statusOf(reply.label, place),
        actions: reply.actions,
        focus: reply.actions.length > 0 ? "primary" : "composer",
      });
  }
}

/**
 * blockRequestOf is the bar of a block: the step blocked, with the short reason and Try again (and
 * Clean and start… or Change path… when they help); the worktree unreadable, which clears on its
 * own; the pull request blocked, with Try again. Without the wait, which taskRequestOf adds.
 */
export function blockRequestOf(s: Situation, task: TaskSummary): TaskRequestModel {
  switch (asSituationKind(s.kind)) {
    case "step_blocked": {
      const step = stepOf(task, s.place.step);
      const reason = asBlockReason(step?.block?.reason ?? "");
      const label =
        asTaskMode(task.mode) === "one_shot"
          ? "Implementation blocked"
          : `Step ${s.place.step} blocked`;
      const place = BLOCK_WORDS[reason];
      const actions: TaskRequestButton[] = [];
      if (reason === "dirty_worktree") {
        actions.push({
          action: "cleanAndStart",
          label: "Clean and start…",
          variant: "secondary",
          loadingLabel: "",
        });
      }
      if (reason === "clone_missing") {
        actions.push({
          action: "changePath",
          label: "Change path…",
          variant: "secondary",
          loadingLabel: "",
        });
      }
      actions.push({
        action: "retryStep",
        label: "Try again",
        variant: "primary",
        loadingLabel: "Checking…",
      });
      return drawn(s, {
        form: "error",
        label,
        place,
        status: statusOf(label, place),
        actions,
        focus: "primary",
      });
    }
    case "pr_blocked": {
      const place = PR_BLOCK_WORDS[asPRBlockReason(task.pr?.block?.reason ?? "")];
      return drawn(s, {
        form: "error",
        label: "PR blocked",
        place,
        status: statusOf("PR blocked", place),
        actions: [
          { action: "retryPR", label: "Try again", variant: "primary", loadingLabel: "Trying…" },
        ],
        focus: "primary",
      });
    }
    default:
      // The whole message is on the card of the changed files.
      return drawn(s, {
        form: "error",
        label: "Can't read worktree",
        status: "Can't read worktree",
        actions: [],
        focus: "bar",
      });
  }
}

/**
 * planRequestOf is the bar of a plan still invalid after the corrections: how many problems, and
 * Show problems, which opens the marker that lists them. Without the wait, which taskRequestOf adds.
 */
export function planRequestOf(s: Situation, task: TaskSummary): TaskRequestModel {
  const problems = (task.planProblems ?? []).length;
  return drawn(s, {
    form: "tinted",
    label: "Plan still invalid",
    progress: problems === 0 ? "" : `${problems} ${problems === 1 ? "problem" : "problems"}`,
    status: "Plan still invalid",
    actions: [
      {
        action: "showProblems",
        label: "Show problems",
        variant: "secondary",
        loadingLabel: "",
      },
    ],
    focus: "composer",
  });
}

/**
 * otherConversationOf is the bar of a step, or of the review of a pull request, with both tabs when the conversation on screen asks
 * nothing and the other one asks: it waits (a permission, a question, a reply) or it failed. Null
 * otherwise; step_review and step_empty are the step's, and their bar is on both tabs.
 */
export function otherConversationOf(
  task: TaskSummary,
  step: Step | null,
  tab: StepTab,
  now: number,
): OtherConversationModel | null {
  const inPR = asTaskStage(task.stage) === "pr" && hasReviewConversation(task);
  let slot: number;
  let onScreen: Situation | null;
  let other: Situation | null;
  if (inPR) {
    slot = PR_TAB_SLOT;
    const ofPR = prSituation(task);
    onScreen = prTabSituation(task, tab);
    other =
      tab === "reviewer"
        ? prFixSituation(task)
        : ofPR !== null && isSessionKind(ofPR)
          ? ofPR
          : null;
  } else {
    if (step === null || !hasStepSession(step) || step.reviewer === null) {
      return null;
    }
    const ofStep = stepSituation(task, step.number);
    const ofReviewer = reviewerSituation(task, step.number);
    if (ofStep !== null && STEP_KINDS.includes(asSituationKind(ofStep.kind))) {
      return null;
    }
    slot = step.number;
    [onScreen, other] = tab === "reviewer" ? [ofReviewer, ofStep] : [ofStep, ofReviewer];
  }
  if (onScreen !== null || other === null) {
    return null;
  }
  const goTab: StepTab = tab === "reviewer" ? "implementer" : "reviewer";
  const kind = asSituationKind(other.kind);
  const word = SESSION_WORDS[kind];
  let label: string;
  if (kind === "session_error") {
    label = `Session error · ${TAB_NAMES[goTab]}`;
  } else if (word !== undefined) {
    label = `The ${goTab} waits · ${word}`;
  } else {
    return null;
  }
  return {
    failed: kind === "session_error",
    label,
    goLabel: `Go to ${goTab}`,
    goTab,
    slot,
    status: label,
    situationId: other.id,
    time: { short: compactWait(other.startedAt, now), long: spokenWait(other.startedAt, now) },
  };
}

/** OtherStepModel is the note and the way to another step of the task that waits for the user. */
export interface OtherStepModel {
  /** failed is the situation of the other step being an error; otherwise it waits. */
  failed: boolean;
  /** label is "Step 5 waits · Question", or the label of the situation when it already names the step. */
  label: string;
  /** goLabel is "Go to step 5". */
  goLabel: string;
  /** place is where the situation is, for openSituation. */
  place: Place;
  status: string;
  situationId: string;
  time: { short: string; long: string };
}

/**
 * otherStepWaitingOf is the other step of the task that asks the user, the most severe and then the
 * oldest, when the step on screen asks nothing or asks less. Null when no other step asks.
 */
export function otherStepWaitingOf(
  task: TaskSummary,
  screenStep: Step | null,
  onScreen: Situation | null,
  now: number,
): OtherStepModel | null {
  const found = (task.situations ?? [])
    .filter((situation) => {
      const kind = asPlaceKind(situation.place.kind);
      return (
        (kind === "step" || kind === "step_review") &&
        situation.place.step !== (screenStep?.number ?? 0)
      );
    })
    .sort(compareSituations)[0];
  if (found === undefined || (onScreen !== null && compareSeverity(found, onScreen) >= 0)) {
    return null;
  }
  const n = found.place.step;
  const asks = situationLabel(found);
  const label = asks.toLowerCase().includes(`step ${n}`)
    ? asks
    : `Step ${n} ${asSituationGroup(found.group) === "error" ? "·" : "waits ·"} ${asks}`;
  return {
    failed: asSituationGroup(found.group) === "error",
    label,
    goLabel: `Go to step ${n}`,
    place: found.place,
    status: label,
    situationId: found.id,
    time: { short: compactWait(found.startedAt, now), long: spokenWait(found.startedAt, now) },
  };
}
