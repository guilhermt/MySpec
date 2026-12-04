import type { StatusTone } from "@/features/task/status";
import { prBaseName, troubleText } from "@/lib/pull-requests";
import { cloneMissingText } from "@/lib/repositories";
import { reviewName } from "@/lib/situations";
import type {
  Divergence,
  PRBlockReason,
  PRStatus,
  PullRequest,
  Repository,
  State,
  TaskSummary,
} from "@/lib/wails";
import { asPRState, asPRStatus, asReviewMode, asSessionStatus } from "@/lib/wails";

/**
 * prStatusLabel is where the pull request of a task stands, in the words of the product. review
 * names the review of the review center the agent review waits for, from independentReviewName;
 * without it, the label says the review center, as the Go side tells the sessions.
 */
export function prStatusLabel(pr: PullRequest, review = "the review center"): string {
  switch (asPRStatus(pr.status)) {
    case "preparing":
      return "Checking GitHub";
    case "blocked":
      return "Blocked";
    case "drafting":
      return "Preparing the draft";
    case "draft_ready":
      return "Draft waiting for your OK";
    case "awaiting_reply":
      return "Waiting for your reply";
    case "opening":
      return "Opening the pull request";
    case "reviewing":
      return "Reviewing the pull request";
    case "addressing_review":
      return "Addressing the review";
    case "waiting_checks":
      return "Waiting for checks";
    case "waiting_review":
      return `Waiting for the review of ${review}`;
    case "awaiting_decision":
      return "Waiting for your decision";
    case "in_review":
      return "In review";
    case "ready_to_approve":
      return "Ready to approve";
    case "committing":
      return "Committing";
    case "pushing":
      return "Pushing the commit";
    case "diverged":
      return "Not as expected";
    case "done":
      return "Waiting for the merge";
    case "trouble":
      return troubleText(pr.trouble, prBaseName(pr));
    case "merged":
      return "Merged · ready to close";
    case "pr_closed":
      return "Closed without merge";
    case "closing":
      return "Closing";
    case "closed":
      return "Closed";
  }
}

/**
 * prStatusTone maps the state of the pull request to the colour that carries
 * it. It never calls for the user: that colour comes from the situation of the
 * task alone.
 */
export function prStatusTone(pr: PullRequest): StatusTone {
  switch (asPRStatus(pr.status)) {
    case "preparing":
    case "drafting":
    case "opening":
    case "reviewing":
    case "addressing_review":
    case "waiting_checks":
    case "waiting_review":
    case "committing":
    case "pushing":
    case "closing":
      return "working";
    case "closed":
      return "done";
    case "blocked":
    case "draft_ready":
    case "awaiting_reply":
    case "awaiting_decision":
    case "in_review":
    case "ready_to_approve":
    case "diverged":
    case "done":
    case "trouble":
    case "merged":
    case "pr_closed":
      return "idle";
  }
}

/**
 * independentReviewName is the name of the review of the review center over the pull request of a
 * task, as the Reviews view names it, and #N when the state doesn't hold it.
 */
export function independentReviewName(app: State, pr: PullRequest): string {
  const id = pr.independentReview?.id ?? "";
  const review = (app.reviews ?? []).find((one) => one.id === id);
  return review === undefined
    ? `#${pr.independentReview?.number ?? pr.prNumber}`
    : reviewName(review);
}

/**
 * codeHeldReason is why the task can't start working on the code of its pull request: the review
 * of the review center is fixing it, from Apply approved to the push of its commit. undefined when
 * nothing holds it.
 */
export function codeHeldReason(app: State, pr: PullRequest): string | undefined {
  return pr.independentReview?.working === true
    ? `The review of ${independentReviewName(app, pr)} is fixing the code`
    : undefined;
}

/**
 * draftAtHand reports whether the draft is the user's to send: a ready draft,
 * the one an opening that failed left while the agent waits for a reply, so
 * that trying again needs no message to the agent first, or the one approved
 * before a pull request that GitHub doesn't have (the divergence pr_not_opened). Once the pull request
 * exists the draft is only a record, even when the agent waits for a reply
 * during the review.
 */
export function draftAtHand(pr: PullRequest, divergence?: Divergence | null): boolean {
  const status = asPRStatus(pr.status);
  return (
    status === "draft_ready" ||
    (status === "awaiting_reply" && pr.draft !== null && pr.prNumber === 0) ||
    (status === "diverged" && divergence?.kind === "pr_not_opened")
  );
}

/**
 * canOpenPR reports whether the draft can be sent right now: it is at hand and
 * the agent is not in a turn. The text itself still has to say something,
 * which the card checks.
 */
export function canOpenPR(pr: PullRequest): boolean {
  return draftAtHand(pr) && !pr.turnRunning;
}

/** canDiscardDraft reports whether the draft can still be thrown away. */
export function canDiscardDraft(pr: PullRequest): boolean {
  switch (asPRStatus(pr.status)) {
    // Once the pull request exists the draft is a record, not a proposal.
    case "drafting":
    case "draft_ready":
      return true;
    // The agent waits for a reply both before the pull request and during its
    // review; only the first still has a draft to throw away.
    case "awaiting_reply":
      return pr.prNumber === 0;
    default:
      return false;
  }
}

// The states in which the agent review no longer runs: past it, over or blocked, each with its own
// answer to Review again.
const AGENT_LOOP_OVER: readonly PRStatus[] = [
  "done",
  "trouble",
  "merged",
  "pr_closed",
  "closing",
  "closed",
  "blocked",
];

// agentRefusal is why the agent review or the implementer holds another pass back; null when neither does.
function agentRefusal(task: TaskSummary): string | null {
  const status = task.pr === null ? null : asPRStatus(task.pr.status);
  if (
    asReviewMode(task.prReviewMode) === "agent" &&
    status !== null &&
    !AGENT_LOOP_OVER.includes(status)
  ) {
    return "The agent is reviewing the pull request. Take it over with Review myself first.";
  }
  if (asSessionStatus(task.pr?.implementer?.sessionStatus ?? "") === "working") {
    return "The implementer is still working.";
  }
  return null;
}

// statusAllowsReviewAgain reports whether the state of the pull request has a pass to ask for.
function statusAllowsReviewAgain(pr: PullRequest): boolean {
  switch (asPRStatus(pr.status)) {
    case "reviewing":
    case "awaiting_decision":
    case "in_review":
    case "ready_to_approve":
    case "done":
    case "trouble":
    case "merged":
      return true;
    // A pass that ended without its report can be asked for again, once there
    // is a pull request to review.
    case "awaiting_reply":
      return pr.prNumber > 0;
    default:
      return false;
  }
}

/** canReviewAgain reports whether another review pass can be asked for. */
export function canReviewAgain(task: TaskSummary): boolean {
  return task.pr !== null && agentRefusal(task) === null && statusAllowsReviewAgain(task.pr);
}

/** reviewAgainRefusal is why another review pass can't be asked for right now; null when it can. */
export function reviewAgainRefusal(task: TaskSummary): string | null {
  const pr = task.pr;
  if (pr === null) {
    return null;
  }
  const held = agentRefusal(task);
  if (held !== null) {
    return held;
  }
  if (statusAllowsReviewAgain(pr)) {
    return null;
  }
  switch (asPRStatus(pr.status)) {
    case "waiting_checks":
      return "a pass waits for the checks";
    case "committing":
      return "the changes are being committed";
    case "pushing":
      return "the commit is being pushed";
    case "diverged":
      return "the pull request isn't as expected";
    case "pr_closed":
      return "the pull request was closed";
    case "blocked":
      return "the pull request stage is blocked";
    case "closing":
      return "the task is closing";
    default:
      return null;
  }
}

/**
 * canReviewPRMyself reports whether the review of the pull request can be taken back from the
 * agent: it runs in Agent mode over a pull request that exists and is not over.
 */
export function canReviewPRMyself(task: TaskSummary): boolean {
  const pr = task.pr;
  if (pr === null || asReviewMode(task.prReviewMode) !== "agent" || pr.prNumber <= 0) {
    return false;
  }
  const state = asPRState(pr.prState);
  if (state === "merged" || state === "closed") {
    return false;
  }
  switch (asPRStatus(pr.status)) {
    case "merged":
    case "pr_closed":
    case "closing":
    case "closed":
      return false;
    default:
      return true;
  }
}

/** canCloseTask reports whether the closing is the user's to ask for right now. */
export function canCloseTask(pr: PullRequest): boolean {
  return pr.canClose && asPRStatus(pr.status) !== "closing";
}

/** closeHint says why the task can't be closed yet. */
export function closeHint(pr: PullRequest, repository: Repository | null): string {
  if (pr.cloneMissing && repository !== null) {
    return cloneMissingText(repository);
  }
  switch (asPRStatus(pr.status)) {
    case "done":
    case "trouble":
      return "The pull request hasn't been merged yet";
    case "pr_closed":
      return "The pull request was closed without a merge";
    default:
      return "";
  }
}

/** prBlockHint tells the user what to do about a block. */
export function prBlockHint(reason: PRBlockReason): string {
  switch (reason) {
    case "gh_missing":
      return "Install the GitHub CLI and make sure gh is on the PATH, then try again.";
    case "gh_unauthenticated":
      return "Run gh auth login in a terminal, then try again.";
    case "gh_failed":
      return "Fix what gh reports, then try again.";
    case "git_failed":
      return "Fix what git reports, then try again.";
    case "no_worktree":
      return "The app no longer knows the worktree of this task. Discard the plan to start the implementation over.";
    case "push_failed":
      return "Fix what git reports, then try again.";
    case "open_failed":
      return "Fix what gh reports, then try again.";
    case "receive_failed":
      return "Commit, stash or undo the changes git names in the worktree, then try again.";
  }
}
