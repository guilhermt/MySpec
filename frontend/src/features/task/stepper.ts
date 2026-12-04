import type { PillView, StepperGlyph } from "@/components/system/Pill";
import type { StepperStepView } from "@/components/system/Stepper";
import {
  activeStepsOf,
  screenStepOf,
  stepSituationOf,
  stepStatusLabel,
} from "@/features/task/step-status";
import { isPaused, waitingSession } from "@/features/task/task-session";
import { checkCounts, prChecks } from "@/lib/pull-requests";
import { MAX_PR_REVIEW_ROUNDS } from "@/lib/review-modes";
import { lowerFirst, situationLabel, situationPillState } from "@/lib/situations";
import { type LifecycleStage, lifecycleOf, stageLabel, stageState } from "@/lib/stages";
import type { PullRequest, SituationGroup, Step, TaskSummary } from "@/lib/wails";
import {
  asPRStatus,
  asReviewMode,
  asSessionStatus,
  asSituationGroup,
  asStepStatus,
  asTaskMode,
} from "@/lib/wails";
import { clockTime } from "@/lib/when";

export type { StepperGlyph };

/** StepperStep is one stage of the stepper of a task. */
export interface StepperStep extends StepperStepView {
  id: LifecycleStage;
}

/** PillModel is what the pill of the current stage says. */
export type PillModel = PillView;

/** StepperModel is the stepper of a task: the stages, the pill, the accessible name and the tooltip. */
export interface StepperModel {
  steps: StepperStep[];
  pill: PillModel;
  /** label is "Progress · Implementation 3/7 · pass 2 · waiting for you: question in Reviewer". */
  label: string;
  /** tooltip is the list of the stages, and "Paused since 14:52" on a second line. */
  tooltip: string[];
}

/** Moment is the pill of the moment of a stage, before a pause or a situation says otherwise. */
interface Moment {
  name: string;
  position: string;
  qualifier: string;
  keepsQualifier: boolean;
  glyph: StepperGlyph;
  word: string;
  shimmer: boolean;
  state: string;
}

const SITUATION_GLYPHS: Record<SituationGroup, StepperGlyph> = {
  error: "error",
  waiting: "wait",
  closing: "close",
};

// The states the pull request reaches once its pass wrote the report: the pass counts the reports.
const REPORTED: readonly string[] = [
  "awaiting_decision",
  "addressing_review",
  "waiting_review",
  "in_review",
  "ready_to_approve",
  "committing",
  "done",
  "trouble",
];

/**
 * stepGlyphOf is the glyph of one active step: the one of its most severe situation, else the pause
 * of the task, else the spinner while the step or its session works. null when it just rests.
 */
export function stepGlyphOf(task: TaskSummary, step: Step): StepperGlyph {
  const situation = stepSituationOf(task, step);
  if (situation !== null) {
    return SITUATION_GLYPHS[asSituationGroup(situation.group)];
  }
  if (isPaused(task)) {
    return "paused";
  }
  const status = asStepStatus(step.status);
  if (status === "preparing" || status === "not_started" || status === "committing") {
    return "work";
  }
  const session = waitingSession(task, step);
  return session !== null && asSessionStatus(session.sessionStatus) === "working" ? "work" : null;
}

function busy(name: string, state: string, extra: Partial<Moment> = {}): Moment {
  return {
    name,
    position: "",
    qualifier: "",
    keepsQualifier: false,
    glyph: "work",
    word: "working",
    shimmer: false,
    state,
    ...extra,
  };
}

function idle(name: string, extra: Partial<Moment> = {}): Moment {
  return busy(name, "idle", { glyph: null, word: "", ...extra });
}

// agent is the moment of a stage whose agent may be working: the spinner while its session works,
// also starting, and idle once it stopped on its own.
function agent(
  task: TaskSummary,
  chosen: number | undefined,
  name: string,
  extra: Partial<Moment> = {},
): Moment {
  const session = waitingSession(task, screenStepOf(task, chosen));
  if (session !== null && asSessionStatus(session.sessionStatus) === "working") {
    return busy(name, `${session.role} working`, extra);
  }
  return idle(name, extra);
}

function planningMoment(task: TaskSummary, id: LifecycleStage): Moment {
  return agent(task, undefined, stageLabel(id), { qualifier: task.revisiting ? "revisiting" : "" });
}

function stepQualifier(step: Step): string {
  switch (asStepStatus(step.status)) {
    case "committing":
      return "committing";
    case "not_started":
    case "preparing":
      return "preparing";
    default:
      break;
  }
  if (asReviewMode(step.reviewMode) === "manual") {
    return "Manual";
  }
  switch (asStepStatus(step.status)) {
    case "agent_review":
      return `pass ${step.reviewPass}`;
    case "addressing_review":
      return `round ${step.reviewRound}`;
    default:
      return "";
  }
}

// committedCount is how many steps of the plan are committed.
function committedCount(task: TaskSummary): number {
  return (task.steps ?? []).filter((step) => asStepStatus(step.status) === "done").length;
}

// parallelMoment is the moment of two or more active steps: the position counts the committed ones
// and the qualifier says how many are active.
function parallelMoment(task: TaskSummary, chosen: number | undefined, active: Step[]): Moment {
  const name = stageLabel("implementation");
  const extra = {
    position: `${committedCount(task)}/${(task.steps ?? []).length}`,
    qualifier: `${active.length} active`,
  };
  // The session of the step on screen speaks first when it works, else the first one that does.
  const screen = screenStepOf(task, chosen);
  const sessions = [...active]
    .sort((a, b) => Number(b.number === screen?.number) - Number(a.number === screen?.number))
    .map((step) => waitingSession(task, step))
    .filter((session) => session !== null);
  const working = sessions.find((session) => asSessionStatus(session.sessionStatus) === "working");
  if (working !== undefined) {
    return busy(name, `${working.role} working`, extra);
  }
  if (active.every((step) => asStepStatus(step.status) === "preparing")) {
    return busy(name, "preparing the worktree", extra);
  }
  return agent(task, chosen, name, extra);
}

function implementationMoment(task: TaskSummary, chosen: number | undefined): Moment {
  const name = stageLabel("implementation");
  const oneShot = asTaskMode(task.mode) === "one_shot";
  const total = (task.steps ?? []).length;
  const active = activeStepsOf(task);
  if (active.length > 1) {
    return parallelMoment(task, chosen, active);
  }
  const step = active[0] ?? screenStepOf(task, chosen);
  if (step === null) {
    // No current step with a plan behind it means every step is committed.
    return total > 0
      ? busy(name, "starting the pull request", { position: oneShot ? "" : `${total}/${total}` })
      : idle(name);
  }
  const extra = {
    position: oneShot ? "" : `${step.number}/${total}`,
    qualifier: stepQualifier(step),
    keepsQualifier: oneShot,
  };
  switch (asStepStatus(step.status)) {
    case "not_started":
    case "preparing":
      return busy(name, "preparing the worktree", extra);
    case "committing":
      return busy(name, "committing", extra);
    default:
      return agent(task, chosen, name, extra);
  }
}

/**
 * reviewPassOf is the pass of the review of a pull request: its reports once it wrote its own, one
 * more while it runs. A structured pass has its row from the moment it is asked for, so the current
 * pass is the one that runs.
 */
function reviewPassOf(pr: PullRequest): string {
  const reports = (pr.reports ?? []).length;
  const status = asPRStatus(pr.status);
  if (REPORTED.includes(status)) {
    return `pass ${reports}`;
  }
  if (status === "reviewing" || (status === "awaiting_reply" && pr.prNumber > 0)) {
    return `pass ${pr.currentPass > 0 ? pr.currentPass : reports + 1}`;
  }
  return "";
}

function prMoment(task: TaskSummary): Moment {
  const name = stageLabel("pr");
  switch (task.pr === null ? "" : asPRStatus(task.pr.status)) {
    case "preparing":
      return busy(name, "checking GitHub");
    case "opening":
      return busy(name, "opening the pull request");
    default:
      return agent(task, undefined, name);
  }
}

// prQualifier is what the pill of the review of the pull request adds to its pass: the commit, the
// manual review, or the round of the agent review.
function prQualifier(task: TaskSummary, pr: PullRequest): string {
  if (asPRStatus(pr.status) === "committing") {
    return "committing";
  }
  if (asReviewMode(task.prReviewMode) === "manual") {
    return "Manual";
  }
  return pr.reviewRound > 0 ? `round ${pr.reviewRound}/${MAX_PR_REVIEW_ROUNDS}` : "";
}

function prReviewMoment(task: TaskSummary, pr: PullRequest, review: string): Moment {
  const name = stageLabel("pr_review");
  switch (asPRStatus(pr.status)) {
    case "waiting_review":
      return busy(name, `waiting for the review of ${review}`, {
        position: reviewPassOf(pr),
        qualifier: prQualifier(task, pr),
        word: `Waiting for ${review}`,
      });
    case "waiting_checks": {
      const { passed, total } = checkCounts(prChecks(pr));
      if (pr.checkedAt !== "" && total > 0) {
        return busy(name, `waiting for the checks, ${passed} of ${total} passed`, {
          glyph: "github",
          word: `checks ${passed}/${total}`,
        });
      }
      return busy(name, "checking GitHub", {
        glyph: "github",
        word: "checking GitHub",
        shimmer: true,
      });
    }
    case "committing":
      return busy(name, "committing", {
        position: reviewPassOf(pr),
        qualifier: prQualifier(task, pr),
      });
    default:
      return agent(task, undefined, name, {
        position: reviewPassOf(pr),
        qualifier: prQualifier(task, pr),
      });
  }
}

function closingMoment(task: TaskSummary): Moment {
  const name = stageLabel("closing");
  return task.pr !== null && asPRStatus(task.pr.status) === "closing"
    ? busy(name, "closing the task")
    : idle(name);
}

function momentOf(
  task: TaskSummary,
  id: LifecycleStage,
  chosen: number | undefined,
  review: string,
): Moment {
  switch (id) {
    case "implementation":
      return implementationMoment(task, chosen);
    case "pr":
      return prMoment(task);
    case "pr_review":
      return task.pr === null ? idle(stageLabel(id)) : prReviewMoment(task, task.pr, review);
    case "closing":
      return closingMoment(task);
    default:
      return planningMoment(task, id);
  }
}

function pillOf(
  task: TaskSummary,
  id: LifecycleStage,
  now: number,
  chosen: number | undefined,
  review: string,
): PillModel {
  const { shimmer, glyph, word, state, ...place } = momentOf(task, id, chosen, review);
  if (isPaused(task)) {
    const pausedAt = pausedAtOf(task, chosen);
    return {
      ...place,
      glyph: "paused",
      word: "paused",
      shimmer: false,
      paused: true,
      state: pausedAt === "" ? "paused" : `paused since ${clockTime(pausedAt, now)}`,
    };
  }
  const situations = task.situations ?? [];
  const [situation] = situations;
  if (situation !== undefined) {
    return {
      ...place,
      glyph: SITUATION_GLYPHS[asSituationGroup(situation.group)],
      word: "",
      shimmer: false,
      paused: false,
      state: situationPillState(situation, situations.length),
    };
  }
  return { ...place, glyph, word, shimmer, paused: false, state };
}

// pillText is the name of the pill with its position and qualifier: "Implementation 3/7 · pass 2".
function pillText(pill: PillModel): string {
  const position = pill.position === "" ? "" : ` ${pill.position}`;
  // A qualifier that takes the place of the position is written as one: "Implementation pass 2".
  const separator = pill.keepsQualifier && pill.position === "" ? " " : " · ";
  const qualifier = pill.qualifier === "" ? "" : `${separator}${pill.qualifier}`;
  return `${pill.name}${position}${qualifier}`;
}

const MARKS: Record<StepperStep["state"], string> = { done: "✓", current: "●", upcoming: "○" };

// pausedAtOf is when the task was paused: the pause of the task in implementation, else the one of
// the conversation it waits on.
function pausedAtOf(task: TaskSummary, chosen: number | undefined): string {
  if (task.stage === "implementation" && task.pausedAt !== "") {
    return task.pausedAt;
  }
  return waitingSession(task, screenStepOf(task, chosen))?.pausedAt ?? "";
}

// parallelDetail says, for two or more active steps, how far the plan is and what each one is
// doing: "Implementation, 3 of 7 steps committed, 2 active: step 4 implementing, step 5 waits for
// you: question". null with fewer than two.
function parallelDetail(task: TaskSummary): string | null {
  const active = activeStepsOf(task);
  if (task.stage !== "implementation" || active.length < 2) {
    return null;
  }
  const each = active.map((step) => {
    const situation = stepSituationOf(task, step);
    if (situation === null) {
      return `step ${step.number} ${lowerFirst(stepStatusLabel(step))}`;
    }
    const asks = lowerFirst(situationLabel(situation));
    return asSituationGroup(situation.group) === "waiting"
      ? `step ${step.number} waits for you: ${asks}`
      : `step ${step.number} ${asks}`;
  });
  return `${stageLabel("implementation")}, ${committedCount(task)} of ${(task.steps ?? []).length} steps committed, ${active.length} active: ${each.join(", ")}`;
}

/**
 * stepperOf is the stepper of a task: its stages, the pill of the current one, its name and its
 * tooltip. chosen is the step the user put on screen, which the pill follows when it is one of the
 * active steps. review is the name of the review of the review center over the pull request, from
 * independentReviewName, which the pill names while the agent review waits for it.
 */
export function stepperOf(
  task: TaskSummary,
  now: number,
  chosen: number | undefined = undefined,
  review = "",
): StepperModel {
  const steps = lifecycleOf(asTaskMode(task.mode)).map((id) => ({
    id,
    name: stageLabel(id),
    state: stageState(task, id),
  }));
  const current = steps.find((step) => step.state === "current") ?? steps[0];
  const pill = pillOf(task, current?.id ?? "prd", now, chosen, review);
  const list = steps
    .map((step) => `${MARKS[step.state]} ${step.state === "current" ? pillText(pill) : step.name}`)
    .join("  ");
  const pausedAt = pill.paused ? pausedAtOf(task, chosen) : "";
  const detail = parallelDetail(task);
  const lines = [list];
  if (detail !== null) {
    lines.push(detail);
  }
  if (pausedAt !== "") {
    lines.push(`Paused since ${clockTime(pausedAt, now)}`);
  }
  return {
    steps,
    pill,
    label: `Progress · ${detail === null ? `${pillText(pill)} · ${pill.state}` : `${detail}${pill.paused ? " · paused" : ""}`}`,
    tooltip: lines,
  };
}

/** loadingSteps is the Structured stages with no pill, for the instant before the first snapshot. */
export function loadingSteps(): StepperStep[] {
  return lifecycleOf("structured").map((id) => ({
    id,
    name: stageLabel(id),
    state: "upcoming",
  }));
}
