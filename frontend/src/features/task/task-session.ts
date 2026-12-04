import { STEPS_STAGE } from "@/components/background-work";
import { IDLE_SESSION, type SessionState } from "@/features/chat/session";
import { taskSessions } from "@/features/sidebar/sessions";
import { stageNoun } from "@/features/task/stage-actions";
import { hasStepSession, loopSession, stepStage } from "@/features/task/step-status";
import { hasReviewConversation } from "@/lib/pull-requests";
import { lowerFirst } from "@/lib/situations";
import type { AgentSession, Step, TaskSummary } from "@/lib/wails";
import { asPRStatus, asSessionStatus, asStepStatus, asTaskStage } from "@/lib/wails";
import type { StepTab } from "@/store/app-store";

/** TaskSession is a session of a task seen from its screen: where it talks, who talks, and its state. */
export interface TaskSession extends SessionState {
  /** stage is the session stage: prd, step:<n>, step_review:<n>, pr, pr_review, pr_fix… */
  stage: string;
  /** role is who talks: Implementer, Reviewer (also in the PR review), PRD agent, Tech spec agent, Plan agent, Planning agent, PR agent. */
  role: string;
}

function sessionOf(task: TaskSummary, stage: string, block: SessionState): TaskSession {
  // The name of each conversation is the one the sidebar gives it, so the app has one. The steps
  // are named by their stage: any of the active ones can be on screen, not only the one the sidebar lists.
  const role = stage.startsWith("step_review:")
    ? "Reviewer"
    : stage.startsWith("step:")
      ? "Implementer"
      : (taskSessions(task).find((session) => session.stage === stage)?.role ?? "");
  return {
    stage,
    role,
    sessionStatus: block.sessionStatus,
    sessionModel: block.sessionModel,
    sessionEffort: block.sessionEffort,
    turnRunning: block.turnRunning,
    processRunning: block.processRunning,
    retryAttempt: block.retryAttempt,
    retryMax: block.retryMax,
    retryAt: block.retryAt,
    retryReason: block.retryReason,
    turnStartedAt: block.turnStartedAt,
    lastError: block.lastError,
    turnFailed: block.turnFailed,
    contextPercent: block.contextPercent,
    pausedAt: block.pausedAt,
  };
}

function implementerOf(task: TaskSummary, step: Step): TaskSession {
  return sessionOf(task, stepStage(step.number), step.implementer ?? IDLE_SESSION);
}

function reviewerOf(task: TaskSummary, reviewer: AgentSession): TaskSession {
  return sessionOf(task, reviewer.sessionStage, reviewer);
}

// IMPLEMENTER_STATUSES are the states of the pull request whose conversation is the implementer's
// when it has a session: it applies the findings, commits, and answers the changes under review.
const IMPLEMENTER_STATUSES: readonly string[] = [
  "addressing_review",
  "waiting_review",
  "committing",
  "in_review",
  "ready_to_approve",
];

/**
 * waitingSession is the conversation the task waits on: the planning stage's; in the step on screen, the
 * reviewer's in agent_review and the implementer's in the rest, only with a session; in the PR, the implementer's
 * while it applies the findings or its changes are under review, else pr.sessionStage's.
 * Null when there is none.
 */
export function waitingSession(task: TaskSummary, step: Step | null): TaskSession | null {
  switch (asTaskStage(task.stage)) {
    case "prd":
    case "tech_spec":
    case "plan":
    case "one_shot":
      return sessionOf(task, task.stage, task);
    case "implementation": {
      if (step === null || !hasStepSession(step)) {
        return null;
      }
      const loop = loopSession(step);
      return step.reviewer !== null && loop.stage === step.reviewer.sessionStage
        ? reviewerOf(task, step.reviewer)
        : implementerOf(task, step);
    }
    case "pr": {
      const pr = task.pr;
      if (
        pr !== null &&
        pr.implementer !== null &&
        IMPLEMENTER_STATUSES.includes(asPRStatus(pr.status))
      ) {
        return sessionOf(task, "pr_fix", pr.implementer);
      }
      return pr === null || pr.sessionStage === "" ? null : sessionOf(task, pr.sessionStage, pr);
    }
  }
}

/**
 * screenSession is the conversation on screen: the chosen tab's in a step or a PR review with both,
 * else waitingSession; null without a session on screen (step blocked or preparing, PR waiting for checks
 * without a conversation, PR done or merged).
 */
export function screenSession(
  task: TaskSummary,
  tab: StepTab,
  step: Step | null,
): TaskSession | null {
  if (task.pr !== null && asTaskStage(task.stage) === "pr") {
    const status = asPRStatus(task.pr.status);
    if (status === "done" || status === "merged") {
      return null;
    }
  }
  const pr = task.pr;
  if (pr !== null && asTaskStage(task.stage) === "pr" && hasReviewConversation(task)) {
    if (tab === "implementer") {
      return pr.implementer === null ? null : sessionOf(task, "pr_fix", pr.implementer);
    }
    return pr.sessionStage === "" ? null : sessionOf(task, pr.sessionStage, pr);
  }
  if (
    asTaskStage(task.stage) === "implementation" &&
    step !== null &&
    hasStepSession(step) &&
    step.reviewer !== null
  ) {
    return tab === "reviewer" ? reviewerOf(task, step.reviewer) : implementerOf(task, step);
  }
  return waitingSession(task, step);
}

/**
 * isPaused is whether the task is paused. In the implementation the pause is the task's, which holds
 * every active step; elsewhere it is the one of the conversation the task waits on.
 */
export function isPaused(task: TaskSummary): boolean {
  if (asTaskStage(task.stage) === "implementation") {
    return task.pausedAt !== "";
  }
  const session = waitingSession(task, null);
  return session !== null && asSessionStatus(session.sessionStatus) === "paused";
}

/** speaker is who talks in a session inside a sentence: implementer, reviewer, PRD agent, tech spec agent. */
export function speaker(session: TaskSession): string {
  return lowerFirst(session.role);
}

/**
 * pauseSessionOf is the session the Pause of the header acts on. In the implementation it is one for
 * the whole task, under the stage "steps": paused when the task is, working when a session of an active
 * step is, null without an active step; whether it can pause is for pauseRefusal. In the other
 * stages, the one the task waits on.
 */
export function pauseSessionOf(task: TaskSummary): TaskSession | null {
  if (asTaskStage(task.stage) !== "implementation") {
    return waitingSession(task, null);
  }
  const paused = task.pausedAt !== "";
  const sessions = activeSessionsOf(task);
  if (!paused && (task.activeSteps ?? []).length === 0) {
    return null;
  }
  const working = sessions.some((one) => asSessionStatus(one.sessionStatus) === "working");
  return {
    ...IDLE_SESSION,
    stage: STEPS_STAGE,
    role: "Implementer",
    sessionStatus: paused ? "paused" : working ? "working" : "waiting",
    pausedAt: task.pausedAt,
  };
}

/**
 * activeSessionsOf is every open conversation of the active steps of a task in implementation: the
 * implementer's of each and the reviewer's of the ones that have one.
 */
export function activeSessionsOf(task: TaskSummary): AgentSession[] {
  const active = task.activeSteps ?? [];
  return (task.steps ?? [])
    .filter((step) => active.includes(step.number))
    .flatMap((step) => [step.implementer, step.reviewer])
    .filter((session): session is AgentSession => session !== null);
}

/**
 * pauseRefusal is why Pause can't act: the conversation the task waits on stopped with an error, so
 * nothing runs. In the implementation it refuses only when no active step is being prepared or has
 * a session that can pause, every one blocked, in error or without a session. Null when it can.
 */
export function pauseRefusal(task: TaskSummary, session: TaskSession): string | null {
  const stage = asTaskStage(task.stage);
  if (stage === "implementation") {
    // A step being prepared pauses too: its preparation stops and waits for Resume.
    const active = task.activeSteps ?? [];
    const preparing = (task.steps ?? []).some(
      (step) => active.includes(step.number) && asStepStatus(step.status) === "preparing",
    );
    const pausable =
      preparing ||
      activeSessionsOf(task).some((one) => asSessionStatus(one.sessionStatus) !== "error");
    return pausable
      ? null
      : "Nothing is running to pause: every active step is blocked or stopped with an error.";
  }
  if (asSessionStatus(session.sessionStatus) !== "error") {
    return null;
  }
  const way =
    stage === "pr"
      ? "."
      : `, or discard and restart ${stage === "one_shot" ? "planning" : `the ${stageNoun(stage)}`}.`;
  return `Nothing is running to pause: the ${speaker(session)}'s session stopped with an error. Retry it${way}`;
}
