import * as AttentionService from "@bindings/attentionservice";
import * as BoardService from "@bindings/boardservice";
import * as DeployService from "@bindings/deployservice";
import * as DiscussionService from "@bindings/discussionservice";
import * as HistoryService from "@bindings/historyservice";
import type {
  ActionEntry,
  ActionOutput,
  AgentSession,
  ArchivedDiscussion,
  ArchivedItem,
  ArchivedPR,
  ArchivedPRReport,
  ArchivedReview,
  ArchivedStep,
  ArchivedTask,
  AssistantEntry,
  BackgroundItem,
  Board,
  BoardCard,
  BoardDeploys,
  BoardFailure,
  BoardPreview,
  BoardRemoval,
  BoardRepositoryChoice,
  BoardRepositoryOption,
  BoardStatus,
  BranchPreview,
  CardAssignee,
  CardDeletion,
  CardDependency,
  CardField,
  CardImage,
  CardImageFailure,
  CardImages,
  CardIssue,
  CardPullRequest,
  CardRelated,
  CatalogModel,
  CloseResult,
  CloseStep,
  CreateTaskCard,
  CreateTaskRequest,
  DeletePreview,
  DeleteResult,
  DeployBoard,
  DeployBranchOption,
  DeployEnvironment,
  DeployEnvironmentSettings,
  DeployFailure,
  DeployFinished,
  DeployOpen,
  DeployRepository,
  DeployRepositoryChoice,
  DeployRepositoryOptions,
  DeployRepositorySettings,
  DeployRun,
  DeploySettings,
  Deploys,
  DeployWorkflow,
  DiscussionCard,
  DiscussionContextRequest,
  DiscussionRepository,
  DiscussionSummary,
  Divergence,
  DivergentPR,
  Draft,
  DraftBefore,
  DraftCurrent,
  DraftDependency,
  DraftHold,
  DraftImage,
  DraftRef,
  Entry,
  ErrorEntry,
  HistoryPage,
  HistoryRequest,
  HistorySummary,
  Image,
  IndependentReview,
  Leftover,
  LeftoverBranch,
  LeftoverWorktree,
  LocalBoardRemoval,
  Machine,
  MachineItem,
  MarkerCommit,
  MarkerEntry,
  Migration,
  MigrationCase,
  MigrationTask,
  ModelCatalog,
  NewDiscussionDraft,
  NewerData,
  PermissionEntry,
  Place,
  PlanProblem,
  PlanProposal,
  PRBlock,
  PRCheck,
  PRDraft,
  PRPreview,
  PRReport,
  PRTrouble,
  Prompt,
  PromptListing,
  PullCard,
  PullLabel,
  PullRequest,
  PullRequestRow,
  PullReview,
  PullsFailure,
  Question,
  QuestionEntry,
  QuestionOption,
  QuitRequest,
  QuitSession,
  Repository,
  RepositoryCandidate,
  Review,
  ReviewCenter,
  ReviewFile,
  ReviewFilters,
  ReviewFinding,
  ReviewPass,
  ReviewSummary,
  RunningTask,
  SaveBoardRequest,
  SaveDeploySettingsRequest,
  SaveLocalBoardRequest,
  SaveLocalBoardResult,
  SaveNewDiscussionDraftRequest,
  SessionTasks,
  Situation,
  SituationOpen,
  SituationStarted,
  StageModel,
  StartDiscussionRequest,
  StartReviewRequest,
  Startup,
  StartupFailure,
  StartupStep,
  State,
  Step,
  StepBlock,
  StepReport,
  TaskCard,
  TaskConversation,
  TaskStageModel,
  TaskSummary,
  Transcript,
  TranscriptEvent,
  Update,
  UpdateFailure,
  UpdateInstall,
  UpdateInstallFailure,
  UpdateRelease,
  UpdateWorking,
  UserEntry,
  Wake,
  WorktreePreview,
  WritingDiscussion,
} from "@bindings/models";
import * as RepositoryService from "@bindings/repositoryservice";
import * as ReviewService from "@bindings/reviewservice";
import * as SettingsService from "@bindings/settingsservice";
import * as StartupService from "@bindings/startupservice";
import * as StateService from "@bindings/stateservice";
import * as TaskService from "@bindings/taskservice";
import { Browser, Events } from "@wailsio/runtime";

export type {
  ActionEntry,
  ActionOutput,
  AgentSession,
  ArchivedDiscussion,
  ArchivedItem,
  ArchivedPR,
  ArchivedPRReport,
  ArchivedReview,
  ArchivedStep,
  ArchivedTask,
  AssistantEntry,
  BackgroundItem,
  Board,
  BoardCard,
  BoardDeploys,
  BoardFailure,
  BoardPreview,
  BoardRemoval,
  BoardRepositoryChoice,
  BoardRepositoryOption,
  BoardStatus,
  BranchPreview,
  CardAssignee,
  CardDeletion,
  CardDependency,
  CardField,
  CardImage,
  CardImageFailure,
  CardImages,
  CardIssue,
  CardPullRequest,
  CardRelated,
  CatalogModel,
  CloseResult,
  CloseStep,
  CreateTaskCard,
  CreateTaskRequest,
  DeletePreview,
  DeleteResult,
  DeployBoard,
  DeployBranchOption,
  DeployEnvironment,
  DeployEnvironmentSettings,
  DeployFailure,
  DeployFinished,
  DeployOpen,
  DeployRepository,
  DeployRepositoryChoice,
  DeployRepositoryOptions,
  DeployRepositorySettings,
  DeployRun,
  DeploySettings,
  Deploys,
  DeployWorkflow,
  DiscussionCard,
  DiscussionContextRequest,
  DiscussionRepository,
  DiscussionSummary,
  Divergence,
  DivergentPR,
  Draft,
  DraftBefore,
  DraftCurrent,
  DraftDependency,
  DraftHold,
  DraftImage,
  DraftRef,
  Entry,
  ErrorEntry,
  HistoryPage,
  HistoryRequest,
  HistorySummary,
  Image,
  IndependentReview,
  Leftover,
  LeftoverBranch,
  LeftoverWorktree,
  LocalBoardRemoval,
  Machine,
  MachineItem,
  MarkerCommit,
  MarkerEntry,
  Migration,
  MigrationCase,
  MigrationTask,
  ModelCatalog,
  NewDiscussionDraft,
  NewerData,
  PermissionEntry,
  Place,
  PlanProblem,
  PlanProposal,
  PRBlock,
  PRCheck,
  PRDraft,
  PRPreview,
  PRReport,
  PRTrouble,
  Prompt,
  PromptListing,
  PullCard,
  PullLabel,
  PullRequest,
  PullRequestRow,
  PullReview,
  PullsFailure,
  Question,
  QuestionEntry,
  QuestionOption,
  QuitRequest,
  QuitSession,
  Repository,
  RepositoryCandidate,
  Review,
  ReviewCenter,
  ReviewFile,
  ReviewFilters,
  ReviewFinding,
  ReviewPass,
  ReviewSummary,
  RunningTask,
  SaveBoardRequest,
  SaveDeploySettingsRequest,
  SaveLocalBoardRequest,
  SaveLocalBoardResult,
  SaveNewDiscussionDraftRequest,
  SessionTasks,
  Situation,
  SituationOpen,
  SituationStarted,
  StageModel,
  StartDiscussionRequest,
  StartReviewRequest,
  Startup,
  StartupFailure,
  StartupStep,
  State,
  Step,
  StepBlock,
  StepReport,
  TaskCard,
  TaskConversation,
  TaskStageModel,
  TaskSummary,
  Transcript,
  TranscriptEvent,
  Update,
  UpdateFailure,
  UpdateInstall,
  UpdateInstallFailure,
  UpdateRelease,
  UpdateWorking,
  UserEntry,
  Wake,
  WorktreePreview,
  WritingDiscussion,
};

export type ThemePreference = "system" | "light" | "dark";
/** TaskMode is how a task is conducted: the structured flow, or One-Shot. */
export type TaskMode = "structured" | "one_shot";
/** DiscussionMode is how the agent conducts a discussion: it refines the demand, or registers it as a card. */
export type DiscussionMode = "refine" | "register";
export type TaskStage = "prd" | "tech_spec" | "plan" | "one_shot" | "implementation" | "pr";

/** ModelStage is a stage that carries a model and an effort of its own. */
export type ModelStage =
  | "prd"
  | "tech_spec"
  | "plan"
  | "one_shot"
  | "implementation"
  | "step_review"
  | "pr"
  | "pr_review"
  | "pr_fix"
  | "discussion";

/** CatalogFailure is why the app has no catalog of models: "" when it has one or is still reading. */
export type CatalogFailure = "" | "not_found" | "unsupported" | "failed";

/** PromptStage names one of the prompts the settings show, in workflow order. */
export type PromptStage =
  | "prd"
  | "tech_spec"
  | "plan"
  | "one_shot"
  | "step_review"
  | "commit"
  | "pr"
  | "pr_review"
  | "pr_fix"
  | "discussion"
  | "discussion_register";

export type StepStatus =
  | "not_started"
  | "preparing"
  | "blocked"
  | "implementing"
  | "agent_review"
  | "addressing_review"
  | "awaiting_review"
  | "in_review"
  | "ready_to_approve"
  | "nothing_to_commit"
  | "review_failed"
  | "committing"
  | "resolving_conflict"
  | "diverged"
  | "done";
/** PRStatus is where the pull request of a task stands in the PR stage. */
export type PRStatus =
  | "preparing"
  | "blocked"
  | "drafting"
  | "draft_ready"
  | "awaiting_reply"
  | "opening"
  | "reviewing"
  | "addressing_review"
  | "waiting_checks"
  | "waiting_review"
  | "awaiting_decision"
  | "in_review"
  | "ready_to_approve"
  | "committing"
  | "pushing"
  | "diverged"
  | "done"
  | "trouble"
  | "merged"
  | "pr_closed"
  | "closing"
  | "closed";

/** DivergenceKind is what the app expected of an item and did not find. */
export type DivergenceKind =
  | "commit_missing"
  | "report_missing"
  | "report_unreadable"
  | "reports_ambiguous"
  | "draft_missing"
  | "draft_unreadable"
  | "no_changes"
  | "pr_wrong_base"
  | "pr_other_branch"
  | "prs_ambiguous"
  | "pr_not_opened"
  | "push_rejected"
  | "drafts_unreadable"
  | "conflict_unresolved"
  | "merge_failed";

/** CloseOutcome is what became of one part of the closing of a task. */
export type CloseOutcome = "done" | "skipped" | "failed";

/** CloseSkipReason is why one part of the closing was left alone. */
export type CloseSkipReason =
  | "missing"
  | "not_merged"
  | "not_checked_out"
  | "dirty"
  | "no_upstream"
  | "diverged"
  | "up_to_date";

/** PRBlockReason is why the PR stage of a task cannot go on. */
export type PRBlockReason =
  | "gh_missing"
  | "gh_unauthenticated"
  | "gh_failed"
  | "git_failed"
  | "no_worktree"
  | "push_failed"
  | "open_failed"
  | "receive_failed";

/** PRState is what GitHub last said about a pull request; "" before it is read. */
export type PRState = "open" | "merged" | "closed" | "";
/** CheckState is where a check of a pull request stands at the last reading. */
export type CheckState = "passed" | "skipped" | "neutral" | "failed" | "running" | "queued";
export type ReviewFileKind = "added" | "modified" | "deleted" | "renamed" | "untracked";
export type BlockReason =
  | "dirty_worktree"
  | "fetch_failed"
  | "no_base_branch"
  | "path_exists"
  | "branch_exists"
  | "git_failed"
  | "clone_missing";
export type SessionStatus =
  | "working"
  | "waiting"
  | "needs_permission"
  | "needs_answer"
  | "paused"
  | "error";
export type EntryKind =
  | "user"
  | "assistant"
  | "action"
  | "permission"
  | "question"
  | "marker"
  | "error";
export type ActionStatus = "running" | "done" | "error" | "interrupted";
export type PermissionStatus = "pending" | "allowed" | "allowed_session" | "denied" | "cancelled";
export type MarkerType =
  | "prd_written"
  | "prd_updated"
  | "tech_spec_written"
  | "tech_spec_updated"
  | "plan_written"
  | "plan_updated"
  | "one_shot_written"
  | "one_shot_updated"
  | "pr_review_written"
  | "pr_review_revised"
  | "findings_decided"
  | "review_published"
  | "new_commits"
  | "step_review_started"
  | "step_review_written"
  | "review_started"
  | "discussion_started"
  | "drafts_written"
  | "drafts_revised"
  | "drafts_unreadable"
  | "drafts_published"
  | "stage_started"
  | "step_started"
  | "compacted"
  | "interrupted"
  | "retried"
  | "woke"
  | "committed"
  | "pr_opened"
  | "checks_read"
  | "draft_approved"
  | "changes_approved"
  | "paused"
  | "plan_invalid"
  | "background_stopped"
  | "background_lost"
  | "divergence"
  | "conflict"
  | "conflict_resolved";
/** AppKind is which message of the workflow the app sent; "" for any other message. */
export type AppKind =
  | ""
  | "report"
  | "pass"
  | "commit"
  | "commit_all"
  | "commit_all_push"
  | "commit_push"
  | "correction"
  | "drafts_correction"
  | "again"
  | "open"
  | "pr_pass"
  | "apply"
  | "conflict"
  | "resolution_pass";
/**
 * InterruptedBy is who cut a text, an action or a turn short; "" when nobody did.
 * "agent" is the agent stopping a task in the background itself.
 */
export type InterruptedBy = "" | "user" | "crash" | "agent";
/** RetryReason is why an API call the CLI retries failed; "" without a retry. */
export type RetryReason = "" | "overloaded" | "rate_limit" | "server" | "connection" | "other";
/** WakeKind is the kind of task in the background whose return woke the agent. */
export type WakeKind = "agent" | "command" | "monitor";
/** RunningKind is the kind of a task the CLI runs: a subagent, a command or a monitor. */
export type RunningKind = "agent" | "command" | "monitor";
/** WakeStatus is how a task in the background ended. */
export type WakeStatus = "completed" | "failed" | "stopped";
export type ErrorKind =
  | "process_exit"
  | "start_failed"
  | "not_found"
  | "not_logged_in"
  | "turn_error";
export type PermissionDecision = "allow" | "allow_session" | "deny";
export type TranscriptEventKind = "entry" | "text" | "remove" | "reset";

/** SituationKind is what a situation asks of the user. */
export type SituationKind =
  | "session_error"
  | "step_blocked"
  | "worktree_unreadable"
  | "pr_blocked"
  | "plan_invalid"
  | "pr_closed"
  | "permission"
  | "question"
  | "reply"
  | "ready_to_continue"
  | "step_review"
  | "step_empty"
  | "draft"
  | "findings"
  | "changes_review"
  | "merge"
  | "review_report"
  | "new_commits"
  | "pr_trouble"
  | "drafts"
  | "epic_cant_publish"
  | "epic_discarded"
  | "ready_to_archive"
  | "publish_failed"
  | "pass_blocked"
  | "divergence";

/** SituationGroup is how urgent a situation is, from the most urgent. */
export type SituationGroup = "error" | "waiting" | "closing";

/** SituationForm is the shape of the kinds that have more than one. */
export type SituationForm =
  | ""
  | "review"
  | "staged"
  | "approve"
  | "merge"
  | "close"
  | "decide"
  | "publish"
  | "apply"
  | "checks"
  | "conflict"
  | "checks_conflict";

/** PlaceKind is the part of an item a situation is in: of a task, or a review or a discussion of its own. */
export type PlaceKind =
  | "stage"
  | "step"
  | "step_review"
  | "pr"
  | "pr_fix"
  | "review"
  | "discussion";

/** ReviewMode is who reviews the steps: the user, or an agent. */
export type ReviewMode = "manual" | "agent";

/** ReviewFallback is why a step that started under the agent review is reviewed by the user; "" while its mode holds. */
export type ReviewFallback = "" | "taken_over" | "rounds_exhausted" | "commit_failed";

/** MigrationCaseKind is what kept a task from being carried over by the migration. */
export type MigrationCaseKind = "root_task" | "no_origin" | "name_conflict";

/** BoardKind is where a board lives: a project of GitHub, or a board kept only in MySpec. */
export type BoardKind = "github" | "local";

/** CardAction is what Start task does for a card. */
export type CardAction =
  | "start"
  | "clone"
  | "clone_missing"
  | "add_to_board"
  | "other_board"
  | "has_task"
  | "closed"
  | "done"
  | "epic";

/** BoardFailureReason is why the last reading of a board failed. */
export type BoardFailureReason =
  | "gh_missing"
  | "gh_unauthenticated"
  | "missing_scope"
  | "not_found"
  | "rate_limited"
  | "failed";

/** RepositoryLinkKind is how a repository of a board ties to the app. */
export type RepositoryLinkKind = "registered" | "clone" | "uncloned" | "other_board";

/** IssueState is whether an issue is open or closed. */
export type IssueState = "open" | "closed";

/** PullRequestState is what GitHub says of a pull request linked to an issue. */
export type PullRequestState = "open" | "merged" | "closed";

/** PullReviewMode is what a review of a pull request does with the findings the user approves: publish them, or fix them. */
export type PullReviewMode = "publish" | "apply";

/** PullReviewStatus is where a review of a pull request stands. */
export type PullReviewStatus =
  | "reviewing"
  | "waiting_checks"
  | "pass_blocked"
  | "awaiting_reply"
  | "awaiting_decision"
  | "ready_to_publish"
  | "publish_failed"
  | "published"
  | "new_commits"
  | "ready_to_apply"
  | "applying"
  | "in_review"
  | "ready_to_approve"
  | "committing"
  | "pushing"
  | "diverged"
  | "ready_to_merge"
  | "trouble";

/** ReviewVerdict is what a published review says of the pull request. */
export type ReviewVerdict = "approve" | "request_changes" | "comment";

/** FindingDecision is what the user decided about a finding; "" while they have not. */
export type FindingDecision = "" | "approved" | "discarded";

/** FindingPlacement is where a finding went when its pass was published; "" when it was not published. */
export type FindingPlacement = "" | "inline" | "body";

/** PullRequestAction is what the Reviews view offers for one pull request. */
export type PullRequestAction =
  | "review"
  | "open_review"
  | "open_task"
  | "clone"
  | "clone_missing"
  | "fork";

/** DeployProblem is what keeps an environment from being read: its branch or its workflow is gone; "" when it reads. */
export type DeployProblem = "" | "branch_missing" | "workflow_missing";

/** DeployAvailable is the action an environment offers now; "" when none. */
export type DeployAvailable = "" | "deploy" | "merge";

/** DeployHealth is what the environment before one is doing that is worth a warning; "" when nothing. */
export type DeployHealth = "" | "deploying" | "failed";

/** DeployState is the main state of an environment; "" for a value the app doesn't know. */
export type DeployState =
  | ""
  | "problem"
  | "unread"
  | "running"
  | "failed"
  | "pr_ready"
  | "pending"
  | "up_to_date"
  | "no_deploy";

/** DeployActionKind is what an action of the app does on an environment. */
export type DeployActionKind = "" | "deploy" | "merge";

/** DeployPhase is where an action of the app stands; "" when there is none. */
export type DeployPhase = "" | "creating" | "merging" | "waiting_run" | "running" | "failed";

/** DeployRunStatus is where a deploy run stands. */
export type DeployRunStatus = "queued" | "running" | "succeeded" | "failed";

/** DeployFilterGone is why the board of the filter of Deploys is no longer on the screen; "" when it is. */
export type DeployFilterGone = "" | "no_deploys" | "removed";

/** YourReviewState is the state of the last review the account of gh submitted on a pull request. */
export type YourReviewState = "approved" | "changes_requested" | "commented" | "dismissed";

/** Mergeable is whether GitHub says the branch of a pull request merges clean into its base; "" while unread. */
export type Mergeable = "mergeable" | "conflicting" | "unknown" | "";

/** PullRequestOutcome is what became of the pull request of an archived review. */
export type PullRequestOutcome = "merged" | "closed";

/** DiscussionStatus is where a discussion of a demand of a board stands. */
export type DiscussionStatus =
  | "discussing"
  | "diverged"
  | "deciding"
  | "publishing"
  | "publish_failed"
  | "epic_discarded"
  | "epic_cant_publish"
  | "ready_to_archive";

/** DraftKind is what a draft does on GitHub: a new card, an update of one, or an epic over them. */
export type DraftKind = "new" | "update" | "epic";

/** DraftSource is who the draft came from: the agent, or the user. */
export type DraftSource = "agent" | "user";

/** DraftDecision is what the user decided about a draft; "" while they have not. */
export type DraftDecision = "" | "approved" | "discarded";

/** DraftOutcome is what the publication of a draft did on GitHub; "" when it published nothing. */
export type DraftOutcome = "" | "created" | "updated";

/** DependencyDrop is why a dependency of a draft went nowhere; "" while it holds. */
export type DependencyDrop = "" | "discarded" | "unavailable";

/** HoldReason is what keeps an approved draft out of the next publication; "" when nothing does. */
export type HoldReason = "" | "epic_discarded" | "cards" | "epic_short" | "epic" | "draft";

/** REVIEW_STAGE is the stage of the conversation of a review: a review has one. */
export const REVIEW_STAGE = "review";

/** DISCUSSION_STAGE is the stage of the conversation of a discussion: a discussion has one. */
export const DISCUSSION_STAGE = "discussion";

/** sessionKey identifies one conversation: a task and the stage it belongs to. */
export function sessionKey(taskId: string, stage: string): string {
  return `${taskId}|${stage}`;
}

export function asThemePreference(value: string): ThemePreference {
  switch (value) {
    case "light":
    case "dark":
    case "system":
      return value;
    default:
      return "system";
  }
}

/** StartupPhase is where the startup of the app stands. */
export type StartupPhase = "starting" | "failed" | "ready";
/** StartupStepId is a step that holds the first screen. */
export type StartupStepId = "data" | "clones";
export type StartupStepState = "todo" | "running" | "done";
/** StartupCase is why the startup failed. */
export type StartupCase = "permission" | "disk_full" | "other";

export function asStartupPhase(value: string): StartupPhase {
  switch (value) {
    case "starting":
    case "failed":
    case "ready":
      return value;
    default:
      return "starting";
  }
}

export function asStartupStepId(value: string): StartupStepId {
  return value === "clones" ? "clones" : "data";
}

export function asStartupStepState(value: string): StartupStepState {
  switch (value) {
    case "running":
    case "done":
      return value;
    default:
      return "todo";
  }
}

export function asStartupCase(value: string): StartupCase {
  switch (value) {
    case "permission":
    case "disk_full":
      return value;
    default:
      return "other";
  }
}

/** ReleaseKind is where a repository unchecked from its board goes; "" outside an edit of its own board. */
export type ReleaseKind = "" | "no_board" | "leave";

export function asReleaseKind(value: string): ReleaseKind {
  switch (value) {
    case "no_board":
    case "leave":
      return value;
    default:
      return "";
  }
}

/** MachineItemId names an item of the check of the machine, in the order of the check. */
export type MachineItemId =
  | "claude_found"
  | "claude_login"
  | "claude_version"
  | "gh_found"
  | "gh_login"
  | "gh_scopes"
  | "gh_version";

/** MachineResult is how an item of the check ended. */
export type MachineResult = "ok" | "missing" | "unchecked";

export function asMachineResult(value: string): MachineResult {
  switch (value) {
    case "ok":
    case "missing":
      return value;
    default:
      return "unchecked";
  }
}

/** MachineReason is why an item is unchecked, or a missing gh_login whose token GitHub refused. */
export type MachineReason =
  | ""
  | "depends"
  | "timeout"
  | "unreadable"
  | "no_scopes"
  | "failed"
  | "invalid_token";

export function asMachineReason(value: string): MachineReason {
  switch (value) {
    case "":
    case "depends":
    case "timeout":
    case "unreadable":
    case "no_scopes":
    case "invalid_token":
      return value;
    default:
      return "failed";
  }
}

/** UpdateFailureKind is why a check for updates the user asked for failed. */
export type UpdateFailureKind = "offline" | "rate_limited" | "timeout" | "failed";

/** asUpdateFailureKind narrows a kind from the Go; an unknown one is failed, whose detail says what. */
export function asUpdateFailureKind(value: string): UpdateFailureKind {
  switch (value) {
    case "offline":
    case "rate_limited":
    case "timeout":
      return value;
    default:
      return "failed";
  }
}

/** InstallPhase is where the installation of a newer version stands. */
export type InstallPhase = "idle" | "installing" | "installed" | "failed";

/** asInstallPhase narrows a phase from the Go; an unknown one is idle. */
export function asInstallPhase(value: string): InstallPhase {
  switch (value) {
    case "installing":
    case "installed":
    case "failed":
      return value;
    default:
      return "idle";
  }
}

/** InstallFailureKind is why an installation failed. */
export type InstallFailureKind =
  | "offline"
  | "rate_limited"
  | "timeout"
  | "libraries"
  | "system"
  | "replace"
  | "failed";

/** asInstallFailureKind narrows a kind from the Go; an unknown one is failed, whose reason says what. */
export function asInstallFailureKind(value: string): InstallFailureKind {
  switch (value) {
    case "offline":
    case "rate_limited":
    case "timeout":
    case "libraries":
    case "system":
    case "replace":
      return value;
    default:
      return "failed";
  }
}

export function asDiscussionMode(value: string): DiscussionMode {
  return value === "register" ? "register" : "refine";
}

export function asTaskMode(value: string): TaskMode {
  switch (value) {
    case "structured":
    case "one_shot":
      return value;
    default:
      return "structured";
  }
}

export function asTaskStage(value: string): TaskStage {
  switch (value) {
    case "prd":
    case "tech_spec":
    case "plan":
    case "one_shot":
    case "implementation":
    case "pr":
      return value;
    default:
      return "prd";
  }
}

export function asModelStage(value: string): ModelStage {
  switch (value) {
    case "prd":
    case "tech_spec":
    case "plan":
    case "one_shot":
    case "implementation":
    case "step_review":
    case "pr":
    case "pr_review":
    case "pr_fix":
    case "discussion":
      return value;
    default:
      return "prd";
  }
}

export function asCatalogFailure(value: string): CatalogFailure {
  switch (value) {
    case "not_found":
    case "unsupported":
    case "failed":
      return value;
    default:
      return "";
  }
}

export function asPromptStage(value: string): PromptStage {
  switch (value) {
    case "prd":
    case "tech_spec":
    case "plan":
    case "one_shot":
    case "step_review":
    case "commit":
    case "pr":
    case "pr_review":
    case "pr_fix":
    case "discussion":
    case "discussion_register":
      return value;
    default:
      return "prd";
  }
}

export function asStepStatus(value: string): StepStatus {
  switch (value) {
    case "not_started":
    case "preparing":
    case "blocked":
    case "implementing":
    case "agent_review":
    case "addressing_review":
    case "awaiting_review":
    case "in_review":
    case "ready_to_approve":
    case "nothing_to_commit":
    case "review_failed":
    case "committing":
    case "resolving_conflict":
    case "diverged":
    case "done":
      return value;
    default:
      return "not_started";
  }
}

export function asPRStatus(value: string): PRStatus {
  switch (value) {
    case "preparing":
    case "blocked":
    case "drafting":
    case "draft_ready":
    case "awaiting_reply":
    case "opening":
    case "reviewing":
    case "addressing_review":
    case "waiting_checks":
    case "waiting_review":
    case "awaiting_decision":
    case "in_review":
    case "ready_to_approve":
    case "committing":
    case "pushing":
    case "diverged":
    case "done":
    case "trouble":
    case "merged":
    case "pr_closed":
    case "closing":
    case "closed":
      return value;
    default:
      return "preparing";
  }
}

export function asDivergenceKind(value: string): DivergenceKind {
  switch (value) {
    case "commit_missing":
    case "report_missing":
    case "report_unreadable":
    case "reports_ambiguous":
    case "draft_missing":
    case "draft_unreadable":
    case "no_changes":
    case "pr_wrong_base":
    case "pr_other_branch":
    case "prs_ambiguous":
    case "pr_not_opened":
    case "push_rejected":
    case "drafts_unreadable":
    case "conflict_unresolved":
    case "merge_failed":
      return value;
    default:
      return "commit_missing";
  }
}

export function asCloseOutcome(value: string): CloseOutcome {
  switch (value) {
    case "done":
    case "skipped":
    case "failed":
      return value;
    default:
      return "failed";
  }
}

export function asCloseSkipReason(value: string): CloseSkipReason {
  switch (value) {
    case "missing":
    case "not_merged":
    case "not_checked_out":
    case "dirty":
    case "no_upstream":
    case "diverged":
    case "up_to_date":
      return value;
    default:
      return "missing";
  }
}

export function asPRBlockReason(value: string): PRBlockReason {
  switch (value) {
    case "gh_missing":
    case "gh_unauthenticated":
    case "gh_failed":
    case "git_failed":
    case "no_worktree":
    case "push_failed":
    case "open_failed":
    case "receive_failed":
      return value;
    default:
      return "gh_failed";
  }
}

export function asPRState(value: string): PRState {
  switch (value) {
    case "open":
    case "merged":
    case "closed":
      return value;
    default:
      return "";
  }
}

export function asCheckState(value: string): CheckState {
  switch (value) {
    case "passed":
    case "skipped":
    case "neutral":
    case "failed":
    case "running":
    case "queued":
      return value;
    default:
      return "queued";
  }
}

export function asReviewFileKind(value: string): ReviewFileKind {
  switch (value) {
    case "added":
    case "modified":
    case "deleted":
    case "renamed":
    case "untracked":
      return value;
    default:
      return "modified";
  }
}

export function asBlockReason(value: string): BlockReason {
  switch (value) {
    case "dirty_worktree":
    case "fetch_failed":
    case "no_base_branch":
    case "path_exists":
    case "branch_exists":
    case "git_failed":
    case "clone_missing":
      return value;
    default:
      return "git_failed";
  }
}

export function asSessionStatus(value: string): SessionStatus {
  switch (value) {
    case "working":
    case "waiting":
    case "needs_permission":
    case "needs_answer":
    case "paused":
    case "error":
      return value;
    default:
      return "waiting";
  }
}

export function asEntryKind(value: string): EntryKind {
  switch (value) {
    case "user":
    case "assistant":
    case "action":
    case "permission":
    case "question":
    case "marker":
    case "error":
      return value;
    default:
      return "marker";
  }
}

export function asActionStatus(value: string): ActionStatus {
  switch (value) {
    case "running":
    case "done":
    case "error":
    case "interrupted":
      return value;
    default:
      return "done";
  }
}

export function asPermissionStatus(value: string): PermissionStatus {
  switch (value) {
    case "pending":
    case "allowed":
    case "allowed_session":
    case "denied":
    case "cancelled":
      return value;
    default:
      return "cancelled";
  }
}

export function asMarkerType(value: string): MarkerType {
  switch (value) {
    case "prd_written":
    case "prd_updated":
    case "tech_spec_written":
    case "tech_spec_updated":
    case "plan_written":
    case "plan_updated":
    case "one_shot_written":
    case "one_shot_updated":
    case "pr_review_written":
    case "pr_review_revised":
    case "findings_decided":
    case "review_published":
    case "new_commits":
    case "step_review_started":
    case "step_review_written":
    case "review_started":
    case "discussion_started":
    case "drafts_written":
    case "drafts_revised":
    case "drafts_unreadable":
    case "drafts_published":
    case "stage_started":
    case "step_started":
    case "compacted":
    case "interrupted":
    case "retried":
    case "woke":
    case "committed":
    case "pr_opened":
    case "checks_read":
    case "draft_approved":
    case "changes_approved":
    case "paused":
    case "plan_invalid":
    case "background_stopped":
    case "background_lost":
    case "divergence":
    case "conflict":
    case "conflict_resolved":
      return value;
    default:
      return "compacted";
  }
}

export function asAppKind(value: string): AppKind {
  switch (value) {
    case "report":
    case "pass":
    case "commit":
    case "commit_all":
    case "commit_all_push":
    case "commit_push":
    case "correction":
    case "drafts_correction":
    case "again":
    case "open":
    case "pr_pass":
    case "apply":
    case "conflict":
    case "resolution_pass":
      return value;
    default:
      return "";
  }
}

export function asInterruptedBy(value: string): InterruptedBy {
  switch (value) {
    case "user":
    case "crash":
    case "agent":
      return value;
    default:
      return "";
  }
}

export function asRetryReason(value: string): RetryReason {
  switch (value) {
    case "":
    case "overloaded":
    case "rate_limit":
    case "server":
    case "connection":
      return value;
    default:
      return "other";
  }
}

export function asRunningKind(value: string): RunningKind | null {
  switch (value) {
    case "agent":
    case "command":
    case "monitor":
      return value;
    default:
      return null;
  }
}

export function asWakeKind(value: string): WakeKind | null {
  switch (value) {
    case "agent":
    case "command":
    case "monitor":
      return value;
    default:
      return null;
  }
}

export function asWakeStatus(value: string): WakeStatus | null {
  switch (value) {
    case "completed":
    case "failed":
    case "stopped":
      return value;
    default:
      return null;
  }
}

export function asErrorKind(value: string): ErrorKind {
  switch (value) {
    case "process_exit":
    case "start_failed":
    case "not_found":
    case "not_logged_in":
    case "turn_error":
      return value;
    default:
      return "turn_error";
  }
}

export function asTranscriptEventKind(value: string): TranscriptEventKind {
  switch (value) {
    case "entry":
    case "text":
    case "remove":
    case "reset":
      return value;
    default:
      return "reset";
  }
}

export function asSituationKind(value: string): SituationKind {
  switch (value) {
    case "session_error":
    case "step_blocked":
    case "worktree_unreadable":
    case "pr_blocked":
    case "plan_invalid":
    case "pr_closed":
    case "permission":
    case "question":
    case "reply":
    case "ready_to_continue":
    case "step_review":
    case "step_empty":
    case "draft":
    case "findings":
    case "changes_review":
    case "merge":
    case "review_report":
    case "new_commits":
    case "pr_trouble":
    case "drafts":
    case "epic_cant_publish":
    case "epic_discarded":
    case "ready_to_archive":
    case "publish_failed":
    case "pass_blocked":
    case "divergence":
      return value;
    default:
      return "reply";
  }
}

export function asSituationGroup(value: string): SituationGroup {
  switch (value) {
    case "error":
    case "waiting":
    case "closing":
      return value;
    default:
      return "waiting";
  }
}

export function asSituationForm(value: string): SituationForm {
  switch (value) {
    case "":
    case "review":
    case "staged":
    case "approve":
    case "merge":
    case "close":
    case "decide":
    case "publish":
    case "apply":
    case "checks":
    case "conflict":
    case "checks_conflict":
      return value;
    default:
      return "";
  }
}

export function asPlaceKind(value: string): PlaceKind {
  switch (value) {
    case "stage":
    case "step":
    case "step_review":
    case "pr":
    case "pr_fix":
    case "review":
    case "discussion":
      return value;
    default:
      return "stage";
  }
}

export function asReviewMode(value: string): ReviewMode {
  switch (value) {
    case "manual":
    case "agent":
      return value;
    default:
      return "manual";
  }
}

export function asReviewFallback(value: string): ReviewFallback {
  switch (value) {
    case "":
    case "taken_over":
    case "rounds_exhausted":
    case "commit_failed":
      return value;
    default:
      return "";
  }
}

export function asMigrationCaseKind(value: string): MigrationCaseKind {
  switch (value) {
    case "root_task":
    case "no_origin":
    case "name_conflict":
      return value;
    default:
      return "root_task";
  }
}

export function asCardAction(value: string): CardAction {
  switch (value) {
    case "start":
    case "clone":
    case "clone_missing":
    case "add_to_board":
    case "other_board":
    case "has_task":
    case "closed":
    case "done":
    case "epic":
      return value;
    default:
      return "add_to_board";
  }
}

export function asBoardKind(value: string): BoardKind {
  return value === "local" ? "local" : "github";
}

export function asBoardFailureReason(value: string): BoardFailureReason {
  switch (value) {
    case "gh_missing":
    case "gh_unauthenticated":
    case "missing_scope":
    case "not_found":
    case "rate_limited":
    case "failed":
      return value;
    default:
      return "failed";
  }
}

export function asRepositoryLinkKind(value: string): RepositoryLinkKind {
  switch (value) {
    case "registered":
    case "clone":
    case "uncloned":
    case "other_board":
      return value;
    default:
      return "uncloned";
  }
}

export function asIssueState(value: string): IssueState {
  switch (value) {
    case "open":
    case "closed":
      return value;
    default:
      return "open";
  }
}

export function asPullRequestState(value: string): PullRequestState {
  switch (value) {
    case "open":
    case "merged":
    case "closed":
      return value;
    default:
      return "open";
  }
}

export function asPullReviewMode(value: string): PullReviewMode {
  switch (value) {
    case "publish":
    case "apply":
      return value;
    default:
      return "publish";
  }
}

export function asPullReviewStatus(value: string): PullReviewStatus {
  switch (value) {
    case "reviewing":
    case "waiting_checks":
    case "pass_blocked":
    case "awaiting_reply":
    case "awaiting_decision":
    case "ready_to_publish":
    case "publish_failed":
    case "published":
    case "new_commits":
    case "ready_to_apply":
    case "applying":
    case "in_review":
    case "ready_to_approve":
    case "committing":
    case "pushing":
    case "diverged":
    case "ready_to_merge":
    case "trouble":
      return value;
    default:
      return "reviewing";
  }
}

export function asReviewVerdict(value: string): ReviewVerdict {
  switch (value) {
    case "approve":
    case "request_changes":
    case "comment":
      return value;
    // Comment is the verdict that judges nothing, which is what an unknown one
    // is worth.
    default:
      return "comment";
  }
}

export function asFindingDecision(value: string): FindingDecision {
  switch (value) {
    case "":
    case "approved":
    case "discarded":
      return value;
    default:
      return "";
  }
}

export function asFindingPlacement(value: string): FindingPlacement {
  switch (value) {
    case "":
    case "inline":
    case "body":
      return value;
    default:
      return "";
  }
}

export function asPullRequestAction(value: string): PullRequestAction {
  switch (value) {
    case "review":
    case "open_review":
    case "open_task":
    case "clone":
    case "clone_missing":
    case "fork":
      return value;
    // A fork is the action that does nothing, which is the safe answer to an
    // action the app does not know.
    default:
      return "fork";
  }
}

export function asDeployProblem(value: string): DeployProblem {
  switch (value) {
    case "branch_missing":
    case "workflow_missing":
      return value;
    default:
      return "";
  }
}

export function asDeployState(value: string): DeployState {
  switch (value) {
    case "problem":
    case "unread":
    case "running":
    case "failed":
    case "pr_ready":
    case "pending":
    case "up_to_date":
    case "no_deploy":
      return value;
    default:
      return "";
  }
}

export function asDeployActionKind(value: string): DeployActionKind {
  switch (value) {
    case "deploy":
    case "merge":
      return value;
    default:
      return "";
  }
}

export function asDeployPhase(value: string): DeployPhase {
  switch (value) {
    case "creating":
    case "merging":
    case "waiting_run":
    case "running":
    case "failed":
      return value;
    default:
      return "";
  }
}

export function asDeployAvailable(value: string): DeployAvailable {
  switch (value) {
    case "deploy":
    case "merge":
      return value;
    default:
      return "";
  }
}

export function asDeployHealth(value: string): DeployHealth {
  switch (value) {
    case "deploying":
    case "failed":
      return value;
    default:
      return "";
  }
}

export function asDeployRunStatus(value: string): DeployRunStatus {
  switch (value) {
    case "queued":
    case "running":
    case "succeeded":
    case "failed":
      return value;
    // Queued claims the least of a run the app cannot place.
    default:
      return "queued";
  }
}

export function asDeployFilterGone(value: string): DeployFilterGone {
  switch (value) {
    case "":
    case "no_deploys":
    case "removed":
      return value;
    default:
      return "";
  }
}

export function asYourReviewState(value: string): YourReviewState {
  switch (value) {
    case "approved":
    case "changes_requested":
    case "commented":
    case "dismissed":
      return value;
    // Commented claims the least of a review the app cannot place.
    default:
      return "commented";
  }
}

export function asMergeable(value: string): Mergeable {
  switch (value) {
    case "mergeable":
    case "conflicting":
    case "unknown":
      return value;
    default:
      return "";
  }
}

export function asPullRequestOutcome(value: string): PullRequestOutcome {
  switch (value) {
    case "merged":
    case "closed":
      return value;
    // Closed claims the least of a pull request the app cannot place.
    default:
      return "closed";
  }
}

export function asDiscussionStatus(value: string): DiscussionStatus {
  switch (value) {
    case "discussing":
    case "diverged":
    case "deciding":
    case "publishing":
    case "publish_failed":
    case "epic_discarded":
    case "epic_cant_publish":
    case "ready_to_archive":
      return value;
    default:
      return "discussing";
  }
}

export function asDraftKind(value: string): DraftKind {
  switch (value) {
    case "new":
    case "update":
    case "epic":
      return value;
    default:
      return "new";
  }
}

export function asDraftSource(value: string): DraftSource {
  switch (value) {
    case "agent":
    case "user":
      return value;
    default:
      return "agent";
  }
}

export function asDraftDecision(value: string): DraftDecision {
  switch (value) {
    case "":
    case "approved":
    case "discarded":
      return value;
    default:
      return "";
  }
}

export function asDraftOutcome(value: string): DraftOutcome {
  switch (value) {
    case "":
    case "created":
    case "updated":
      return value;
    default:
      return "";
  }
}

export function asDependencyDrop(value: string): DependencyDrop {
  switch (value) {
    case "":
    case "discarded":
    case "unavailable":
      return value;
    default:
      return "";
  }
}

export function asHoldReason(value: string): HoldReason {
  switch (value) {
    case "epic_discarded":
    case "cards":
    case "epic_short":
    case "epic":
    case "draft":
      return value;
    default:
      return "";
  }
}

export const api = {
  getStartup: (): Promise<Startup> => StartupService.GetStartup(),
  tryStartupAgain: (): Promise<void> => StartupService.TryAgain(),
  getState: (): Promise<State> => StateService.GetState(),
  quitAnyway: (): Promise<void> => StateService.QuitAnyway(),
  cancelQuit: (): Promise<void> => StateService.CancelQuit(),
  scanRepositories: async (): Promise<RepositoryCandidate[]> =>
    (await RepositoryService.ScanRepositories()) ?? [],
  addRepository: (path: string): Promise<void> => RepositoryService.AddRepository(path),
  browseRepository: (): Promise<boolean> => RepositoryService.BrowseRepository(),
  changeRepositoryPath: (id: string): Promise<boolean> =>
    RepositoryService.ChangeRepositoryPath(id),
  removeRepository: (id: string): Promise<void> => RepositoryService.RemoveRepository(id),
  setRepositoryFilter: (id: string): Promise<void> => RepositoryService.SetRepositoryFilter(id),
  cloneRepository: (id: string): Promise<boolean> => RepositoryService.CloneRepository(id),
  chooseCloneFolder: (): Promise<void> => RepositoryService.ChooseCloneFolder(),
  setReviewInstructions: (id: string, text: string): Promise<void> =>
    RepositoryService.SetReviewInstructions(id, text),

  previewBoard: (url: string): Promise<BoardPreview> => BoardService.PreviewBoard(url),
  previewEditBoard: (id: string): Promise<BoardPreview> => BoardService.PreviewEditBoard(id),
  checkBoardRepository: (boardId: string, fullName: string): Promise<BoardRepositoryOption> =>
    BoardService.CheckBoardRepository(boardId, fullName),
  addBoard: (url: string, req: SaveBoardRequest): Promise<void> => BoardService.AddBoard(url, req),
  updateBoard: (id: string, req: SaveBoardRequest): Promise<void> =>
    BoardService.UpdateBoard(id, req),
  previewRemoveBoard: (id: string): Promise<BoardRemoval> => BoardService.PreviewRemoveBoard(id),
  removeBoard: (id: string): Promise<void> => BoardService.RemoveBoard(id),
  addLocalBoard: (req: SaveLocalBoardRequest): Promise<SaveLocalBoardResult> =>
    BoardService.AddLocalBoard(req),
  updateLocalBoard: (id: string, req: SaveLocalBoardRequest): Promise<SaveLocalBoardResult> =>
    BoardService.UpdateLocalBoard(id, req),
  previewRemoveLocalBoard: (id: string): Promise<LocalBoardRemoval> =>
    BoardService.PreviewRemoveLocalBoard(id),
  removeLocalBoard: (id: string): Promise<void> => BoardService.RemoveLocalBoard(id),
  previewDeleteCard: async (boardId: string, number: number): Promise<CardDeletion> => {
    const deletion = await BoardService.PreviewDeleteCard(boardId, number);
    return {
      ...deletion,
      dependents: deletion.dependents ?? [],
      children: deletion.children ?? [],
    };
  },
  deleteCard: (boardId: string, number: number): Promise<void> =>
    BoardService.DeleteCard(boardId, number),
  refreshBoard: (id: string): Promise<void> => BoardService.RefreshBoard(id),
  refreshDeploys: (): Promise<void> => DeployService.RefreshDeploys(),
  refreshDeployRepository: (repositoryId: string): Promise<void> =>
    DeployService.RefreshDeployRepository(repositoryId),
  setDeployFilter: (boardId: string): Promise<void> => DeployService.SetDeployFilter(boardId),
  deploy: (repositoryId: string, position: number): Promise<void> =>
    DeployService.Deploy(repositoryId, position),
  merge: (repositoryId: string, position: number): Promise<void> =>
    DeployService.Merge(repositoryId, position),
  deploySettings: (boardId: string): Promise<DeploySettings> =>
    DeployService.DeploySettings(boardId),
  readDeployRepository: (
    repositoryId: string,
    branches: string[],
  ): Promise<DeployRepositoryOptions> => DeployService.ReadDeployRepository(repositoryId, branches),
  saveDeploySettings: (req: SaveDeploySettingsRequest): Promise<void> =>
    DeployService.SaveDeploySettings(req),
  refreshCard: (boardId: string, key: string): Promise<void> =>
    BoardService.RefreshCard(boardId, key),
  cardContext: (boardId: string, key: string): Promise<string> =>
    BoardService.CardContext(boardId, key),
  cardImages: async (boardId: string, keys: string[]): Promise<CardImages> => {
    const read = await BoardService.CardImages(boardId, keys);
    return { ...read, images: read.images ?? [], failures: read.failures ?? [] };
  },
  addRepositoryToBoard: (boardId: string, choice: BoardRepositoryChoice): Promise<void> =>
    BoardService.AddRepositoryToBoard(boardId, choice),
  setTheme: (preference: ThemePreference): Promise<void> => SettingsService.SetTheme(preference),
  setModelDefault: (stage: ModelStage, model: string, effort: string): Promise<void> =>
    SettingsService.SetModelDefault(stage, model, effort),
  setReviewModeDefault: (mode: ReviewMode): Promise<void> =>
    SettingsService.SetReviewModeDefault(mode),
  setPRReviewModeDefault: (mode: ReviewMode): Promise<void> =>
    SettingsService.SetPRReviewModeDefault(mode),
  getPrompt: (stage: PromptStage): Promise<Prompt> => SettingsService.GetPrompt(stage),
  savePrompt: (stage: PromptStage, text: string): Promise<Prompt> =>
    SettingsService.SavePrompt(stage, text),
  restorePrompt: (stage: PromptStage): Promise<Prompt> => SettingsService.RestorePrompt(stage),
  listPrompts: async (): Promise<PromptListing[]> => (await SettingsService.ListPrompts()) ?? [],
  checkMachine: (): Promise<Machine> => SettingsService.CheckMachine(),
  checkForUpdates: (): Promise<Update> => SettingsService.CheckForUpdates(),
  installUpdate: (): Promise<Update> => SettingsService.InstallUpdate(),
  restartForUpdate: (): Promise<void> => SettingsService.RestartForUpdate(),

  createTask: (req: CreateTaskRequest): Promise<string> => TaskService.CreateTask(req),
  deleteTask: (taskId: string): Promise<DeleteResult> => TaskService.DeleteTask(taskId),
  previewDelete: (taskId: string): Promise<DeletePreview> => TaskService.PreviewDelete(taskId),
  getTranscript: (taskId: string, stage: string): Promise<Transcript> =>
    TaskService.GetTranscript(taskId, stage),
  getActionOutput: (itemId: string, stage: string, entryId: string): Promise<ActionOutput> =>
    TaskService.GetActionOutput(itemId, stage, entryId),
  stopTasks: (itemId: string, stage: string, taskIds: string[]): Promise<void> =>
    TaskService.StopTasks(itemId, stage, taskIds),
  getTaskOutput: (itemId: string, stage: string, taskId: string): Promise<ActionOutput> =>
    TaskService.GetTaskOutput(itemId, stage, taskId),
  sendMessage: (taskId: string, stage: string, text: string, images: string[]): Promise<void> =>
    TaskService.SendMessage(taskId, stage, text, images),
  removePending: (taskId: string, stage: string, entryId: string): Promise<void> =>
    TaskService.RemovePending(taskId, stage, entryId),
  interrupt: (taskId: string, stage: string): Promise<void> => TaskService.Interrupt(taskId, stage),
  pause: (taskId: string, stage: string): Promise<void> => TaskService.Pause(taskId, stage),
  resume: (taskId: string, stage: string): Promise<void> => TaskService.Resume(taskId, stage),
  retry: (taskId: string, stage: string): Promise<void> => TaskService.Retry(taskId, stage),
  answerPermission: (
    taskId: string,
    stage: string,
    requestId: string,
    decision: PermissionDecision,
    message: string,
  ): Promise<void> => TaskService.AnswerPermission(taskId, stage, requestId, decision, message),
  answerQuestion: (
    taskId: string,
    stage: string,
    requestId: string,
    answers: Record<string, string>,
  ): Promise<void> => TaskService.AnswerQuestion(taskId, stage, requestId, answers),
  readArtifact: (taskId: string, name: string): Promise<string> =>
    TaskService.ReadArtifact(taskId, name),
  backToStage: (taskId: string, stage: TaskStage): Promise<void> =>
    TaskService.BackToStage(taskId, stage),
  discardStage: (taskId: string, stage: TaskStage): Promise<void> =>
    TaskService.DiscardStage(taskId, stage),
  continueStage: (taskId: string): Promise<void> => TaskService.ContinueStage(taskId),
  retryStep: (taskId: string, step: number): Promise<void> => TaskService.RetryStep(taskId, step),
  cleanAndStartStep: (taskId: string, step: number): Promise<void> =>
    TaskService.CleanAndStartStep(taskId, step),
  discardStep: (taskId: string, step: number, cleanWorktree: boolean): Promise<void> =>
    TaskService.DiscardStep(taskId, step, cleanWorktree),
  setStageModel: (
    taskId: string,
    stage: ModelStage,
    model: string,
    effort: string,
  ): Promise<void> => TaskService.SetStageModel(taskId, stage, model, effort),
  setStepModel: (taskId: string, step: number, model: string, effort: string): Promise<void> =>
    TaskService.SetStepModel(taskId, step, model, effort),
  setSessionModel: (taskId: string, stage: string, model: string, effort: string): Promise<void> =>
    TaskService.SetSessionModel(taskId, stage, model, effort),
  setReviewMode: (taskId: string, mode: ReviewMode): Promise<void> =>
    TaskService.SetReviewMode(taskId, mode),
  setPRReviewMode: (taskId: string, mode: ReviewMode): Promise<void> =>
    TaskService.SetPRReviewMode(taskId, mode),
  setStepReviewMode: (taskId: string, step: number, mode: ReviewMode): Promise<void> =>
    TaskService.SetStepReviewMode(taskId, step, mode),
  clearStepReviewMode: (taskId: string, step: number): Promise<void> =>
    TaskService.ClearStepReviewMode(taskId, step),
  reviewStepMyself: (taskId: string, step: number): Promise<void> =>
    TaskService.ReviewStepMyself(taskId, step),
  reviewPRMyself: (taskId: string): Promise<void> => TaskService.ReviewPRMyself(taskId),
  approveStep: (taskId: string, step: number): Promise<void> =>
    TaskService.ApproveStep(taskId, step),
  openPR: (taskId: string, title: string, body: string): Promise<void> =>
    TaskService.OpenPR(taskId, title, body),
  approvePR: (taskId: string): Promise<void> => TaskService.ApprovePR(taskId),
  decidePRFinding: (
    taskId: string,
    pass: number,
    number: number,
    decision: FindingDecision,
  ): Promise<void> => TaskService.DecidePRFinding(taskId, pass, number, decision),
  setPRFindingText: (taskId: string, pass: number, number: number, text: string): Promise<void> =>
    TaskService.SetPRFindingText(taskId, pass, number, text),
  approveRestOfPRFindings: (taskId: string, pass: number): Promise<void> =>
    TaskService.ApproveRestOfPRFindings(taskId, pass),
  applyPRFindings: (taskId: string): Promise<void> => TaskService.ApplyPRFindings(taskId),
  openPRFindingInEditor: (taskId: string, pass: number, number: number): Promise<void> =>
    TaskService.OpenPRFindingInEditor(taskId, pass, number),
  reviewAgain: (taskId: string): Promise<void> => TaskService.ReviewAgain(taskId),
  discardDraft: (taskId: string): Promise<void> => TaskService.DiscardDraft(taskId),
  checkAgainTask: (taskId: string, stage: string): Promise<void> =>
    TaskService.CheckAgain(taskId, stage),
  askAgainTask: (taskId: string, stage: string): Promise<void> =>
    TaskService.AskAgain(taskId, stage),
  adoptTask: (taskId: string, stage: string, choice: string): Promise<void> =>
    TaskService.Adopt(taskId, stage, choice),
  pauseTask: (taskId: string): Promise<void> => TaskService.PauseTask(taskId),
  resumeTask: (taskId: string): Promise<void> => TaskService.ResumeTask(taskId),
  retryPR: (taskId: string): Promise<void> => TaskService.RetryPR(taskId),
  refreshPR: (taskId: string): Promise<void> => TaskService.RefreshPR(taskId),
  closeTask: (taskId: string): Promise<void> => TaskService.CloseTask(taskId),
  openInEditor: (taskId: string, step: number): Promise<void> =>
    TaskService.OpenInEditor(taskId, step),
  openFileInEditor: (taskId: string, step: number, path: string): Promise<void> =>
    TaskService.OpenFileInEditor(taskId, step, path),
  openExternal: (url: string): Promise<void> => Browser.OpenURL(url),

  refreshPullRequests: (): Promise<void> => ReviewService.RefreshPullRequests(),
  setReviewFilters: (filters: ReviewFilters): Promise<void> =>
    ReviewService.SetReviewFilters(filters),
  startReview: (req: StartReviewRequest): Promise<string> => ReviewService.StartReview(req),
  // The review of the pull request of a task already answers to reviewAgain.
  askReviewAgain: (id: string, instructions: string): Promise<void> =>
    ReviewService.ReviewAgain(id, instructions),
  decideFinding: (
    id: string,
    pass: number,
    number: number,
    decision: FindingDecision,
  ): Promise<void> => ReviewService.DecideFinding(id, pass, number, decision),
  setFindingText: (id: string, pass: number, number: number, text: string): Promise<void> =>
    ReviewService.SetFindingText(id, pass, number, text),
  setReviewSummary: (id: string, pass: number, text: string): Promise<void> =>
    ReviewService.SetReviewSummary(id, pass, text),
  publishReview: (id: string, verdict: ReviewVerdict, withSummary: boolean): Promise<void> =>
    ReviewService.PublishReview(id, verdict, withSummary),
  checkAgainReview: (id: string): Promise<void> => ReviewService.CheckAgain(id),
  askAgainReview: (id: string): Promise<void> => ReviewService.AskAgain(id),
  adoptReview: (id: string, choice: string): Promise<void> => ReviewService.Adopt(id, choice),
  retryPushReview: (id: string): Promise<void> => ReviewService.RetryPush(id),
  refreshReviewPR: (id: string): Promise<void> => ReviewService.RefreshPR(id),
  applyReview: (id: string): Promise<void> => ReviewService.ApplyReview(id),
  approveReview: (id: string): Promise<void> => ReviewService.ApproveReview(id),
  approveRestOfFindings: (id: string, pass: number): Promise<void> =>
    ReviewService.ApproveRestOfFindings(id, pass),
  deleteReview: (id: string): Promise<DeleteResult> => ReviewService.DeleteReview(id),
  readReviewArtifact: (id: string, name: string): Promise<string> =>
    ReviewService.ReadReviewArtifact(id, name),
  openReviewInEditor: (id: string): Promise<void> => ReviewService.OpenReviewInEditor(id),
  openFindingInEditor: (id: string, pass: number, number: number): Promise<void> =>
    ReviewService.OpenFindingInEditor(id, pass, number),

  startDiscussion: (req: StartDiscussionRequest): Promise<string> =>
    DiscussionService.StartDiscussion(req),
  saveNewDiscussionDraft: (req: SaveNewDiscussionDraftRequest): Promise<string> =>
    DiscussionService.SaveNewDiscussionDraft(req),
  deleteNewDiscussionDraft: (id: string): Promise<void> =>
    DiscussionService.DeleteNewDiscussionDraft(id),
  checkAgainDiscussion: (id: string): Promise<void> => DiscussionService.CheckAgain(id),
  askAgainDiscussion: (id: string): Promise<void> => DiscussionService.AskAgain(id),
  discussionContext: (req: DiscussionContextRequest): Promise<string> =>
    DiscussionService.DiscussionContext(req),
  addDraftImage: (id: string, draftId: string, image: string): Promise<string> =>
    DiscussionService.AddDraftImage(id, draftId, image),
  setDraftText: (id: string, draftId: string, title: string, body: string): Promise<void> =>
    DiscussionService.SetDraftText(id, draftId, title, body),
  setDraftRepository: (id: string, draftId: string, repositoryId: string): Promise<void> =>
    DiscussionService.SetDraftRepository(id, draftId, repositoryId),
  setDraftModule: (id: string, draftId: string, module: string): Promise<void> =>
    DiscussionService.SetDraftModule(id, draftId, module),
  setDraftEpic: (id: string, draftId: string, ref: string): Promise<void> =>
    DiscussionService.SetDraftEpic(id, draftId, ref),
  addDraftDependency: (id: string, draftId: string, ref: string): Promise<void> =>
    DiscussionService.AddDraftDependency(id, draftId, ref),
  removeDraftDependency: (id: string, draftId: string, ref: string): Promise<void> =>
    DiscussionService.RemoveDraftDependency(id, draftId, ref),
  decideDraft: (id: string, draftId: string, decision: DraftDecision): Promise<void> =>
    DiscussionService.DecideDraft(id, draftId, decision),
  groupIntoEpic: (
    id: string,
    draftIds: string[],
    title: string,
    repositoryId: string,
  ): Promise<string> => DiscussionService.GroupIntoEpic(id, draftIds, title, repositoryId),
  retryPublish: (id: string, draftId: string): Promise<void> =>
    DiscussionService.RetryPublish(id, draftId),
  archiveDiscussion: (id: string): Promise<void> => DiscussionService.ArchiveDiscussion(id),
  deleteDiscussion: (id: string): Promise<void> => DiscussionService.DeleteDiscussion(id),
  readDiscussionArtifact: (id: string, name: string): Promise<string> =>
    DiscussionService.ReadDiscussionArtifact(id, name),

  viewSituation: (id: string): Promise<void> => AttentionService.ViewSituation(id),

  listArchived: async (request: HistoryRequest): Promise<HistoryPage> => {
    const page = await HistoryService.ListArchived(request);
    return {
      ...page,
      tasks: page.tasks ?? [],
      reviews: page.reviews ?? [],
      discussions: page.discussions ?? [],
    };
  },
  getArchived: (id: string): Promise<ArchivedItem> => HistoryService.GetArchived(id),
};

export function onStartupChanged(handler: (startup: Startup) => void): () => void {
  return Events.On("startup:changed", (event) => handler(event.data));
}

export function onStateChanged(handler: (state: State) => void): () => void {
  return Events.On("state:changed", (event) => handler(event.data));
}

export function onTranscriptChanged(handler: (event: TranscriptEvent) => void): () => void {
  return Events.On("transcript:changed", (event) => handler(event.data));
}

export function onSituationStarted(handler: (event: SituationStarted) => void): () => void {
  return Events.On("situation:started", (event) => handler(event.data));
}

export function onSituationOpen(handler: (event: SituationOpen) => void): () => void {
  return Events.On("situation:open", (event) => handler(event.data));
}

export function onDeployFinished(handler: (event: DeployFinished) => void): () => void {
  return Events.On("deploy:finished", (event) => handler(event.data));
}

export function onDeployOpen(handler: (event: DeployOpen) => void): () => void {
  return Events.On("deploy:open", (event) => handler(event.data));
}
