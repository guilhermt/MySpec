import { Browser, Call, Events } from "@wailsio/runtime";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  asActionStatus,
  asAppKind,
  asBlockReason,
  asBoardFailureReason,
  asBoardKind,
  asCardAction,
  asCatalogFailure,
  asCloseOutcome,
  asCloseSkipReason,
  asDependencyDrop,
  asDeployFilterGone,
  asDiscussionStatus,
  asDivergenceKind,
  asDraftDecision,
  asDraftKind,
  asDraftOutcome,
  asDraftSource,
  asEntryKind,
  asErrorKind,
  asFindingDecision,
  asFindingPlacement,
  asHoldReason,
  asInstallFailureKind,
  asInstallPhase,
  asInterruptedBy,
  asIssueState,
  asMachineReason,
  asMachineResult,
  asMarkerType,
  asMergeable,
  asMigrationCaseKind,
  asModelStage,
  asPermissionStatus,
  asPlaceKind,
  asPRBlockReason,
  asPRState,
  asPRStatus,
  asPromptStage,
  asPullRequestAction,
  asPullRequestOutcome,
  asPullRequestState,
  asPullReviewMode,
  asPullReviewStatus,
  asReleaseKind,
  asRepositoryLinkKind,
  asRetryReason,
  asReviewFallback,
  asReviewFileKind,
  asReviewMode,
  asReviewVerdict,
  asSessionStatus,
  asSituationForm,
  asSituationGroup,
  asSituationKind,
  asStartupCase,
  asStartupPhase,
  asStartupStepId,
  asStartupStepState,
  asStepStatus,
  asTaskMode,
  asTaskStage,
  asThemePreference,
  asTranscriptEventKind,
  asYourReviewState,
} from "@/lib/wails";
import { makeSituation, makeState } from "@/test/wails-mock";

// The mock of @/lib/wails replaces the boundary; these cases exercise the real
// module against a fake runtime.
const wails = await vi.importActual<typeof import("@/lib/wails")>("@/lib/wails");

beforeEach(() => {
  vi.mocked(Call.ByID).mockClear();
  vi.mocked(Events.On).mockClear();
  vi.mocked(Browser.OpenURL).mockClear();
});

describe("asThemePreference", () => {
  it("keeps the known preferences", () => {
    expect(asThemePreference("light")).toBe("light");
    expect(asThemePreference("dark")).toBe("dark");
    expect(asThemePreference("system")).toBe("system");
  });

  it("falls back to system", () => {
    expect(asThemePreference("sepia")).toBe("system");
  });
});

describe("the startup unions", () => {
  it("keep the values Go sends", () => {
    expect(asStartupPhase("failed")).toBe("failed");
    expect(asStartupPhase("ready")).toBe("ready");
    expect(asStartupStepId("clones")).toBe("clones");
    expect(asStartupStepState("running")).toBe("running");
    expect(asStartupStepState("done")).toBe("done");
    expect(asStartupCase("permission")).toBe("permission");
    expect(asStartupCase("disk_full")).toBe("disk_full");
  });

  it("fall back to the first thing a startup shows", () => {
    expect(asStartupPhase("paused")).toBe("starting");
    expect(asStartupStepId("network")).toBe("data");
    expect(asStartupStepState("stuck")).toBe("todo");
    expect(asStartupCase("no_power")).toBe("other");
  });

  it("reach the startup service and its event", async () => {
    await wails.api.getStartup();
    await wails.api.tryStartupAgain();
    wails.onStartupChanged(() => {});

    expect(vi.mocked(Events.On).mock.calls.map(([name]) => name)).toContain("startup:changed");
    expect(vi.mocked(Call.ByID)).toHaveBeenCalledTimes(2);
  });
});

describe("asReleaseKind", () => {
  it("keeps the values Go sends and turns anything else into none", () => {
    expect(asReleaseKind("no_board")).toBe("no_board");
    expect(asReleaseKind("leave")).toBe("leave");
    expect(asReleaseKind("")).toBe("");
    expect(asReleaseKind("delete")).toBe("");
  });
});

describe("asMachineResult", () => {
  it("keeps the values Go sends and turns anything else into unchecked", () => {
    expect(asMachineResult("ok")).toBe("ok");
    expect(asMachineResult("missing")).toBe("missing");
    expect(asMachineResult("unchecked")).toBe("unchecked");
    expect(asMachineResult("broken")).toBe("unchecked");
  });
});

describe("asMachineReason", () => {
  it("keeps the values Go sends and turns anything else into failed", () => {
    for (const reason of ["", "depends", "timeout", "unreadable", "no_scopes", "invalid_token"]) {
      expect(asMachineReason(reason)).toBe(reason);
    }
    expect(asMachineReason("failed")).toBe("failed");
    expect(asMachineReason("broken")).toBe("failed");
  });
});

describe("asInstallPhase", () => {
  it("keeps the phases Go sends", () => {
    for (const phase of ["idle", "installing", "installed", "failed"]) {
      expect(asInstallPhase(phase)).toBe(phase);
    }
  });

  it("takes an unknown phase as idle", () => {
    expect(asInstallPhase("")).toBe("idle");
    expect(asInstallPhase("paused")).toBe("idle");
  });
});

describe("asInstallFailureKind", () => {
  it("keeps the kinds Go sends", () => {
    for (const kind of [
      "offline",
      "rate_limited",
      "timeout",
      "libraries",
      "system",
      "replace",
      "failed",
    ]) {
      expect(asInstallFailureKind(kind)).toBe(kind);
    }
  });

  it("takes an unknown kind as failed", () => {
    expect(asInstallFailureKind("")).toBe("failed");
    expect(asInstallFailureKind("disk_full")).toBe("failed");
  });
});

describe("narrowing", () => {
  it("keeps the values Go sends", () => {
    expect(asTaskMode("structured")).toBe("structured");
    expect(asTaskMode("one_shot")).toBe("one_shot");
    expect(asTaskStage("tech_spec")).toBe("tech_spec");
    expect(asTaskStage("plan")).toBe("plan");
    expect(asTaskStage("one_shot")).toBe("one_shot");
    expect(asTaskStage("implementation")).toBe("implementation");
    expect(asTaskStage("pr")).toBe("pr");
    expect(asModelStage("prd")).toBe("prd");
    expect(asModelStage("tech_spec")).toBe("tech_spec");
    expect(asModelStage("plan")).toBe("plan");
    expect(asModelStage("one_shot")).toBe("one_shot");
    expect(asModelStage("implementation")).toBe("implementation");
    expect(asModelStage("step_review")).toBe("step_review");
    expect(asModelStage("pr")).toBe("pr");
    expect(asModelStage("pr_review")).toBe("pr_review");
    expect(asPromptStage("prd")).toBe("prd");
    expect(asPromptStage("tech_spec")).toBe("tech_spec");
    expect(asPromptStage("plan")).toBe("plan");
    expect(asPromptStage("one_shot")).toBe("one_shot");
    expect(asPromptStage("step_review")).toBe("step_review");
    expect(asPromptStage("commit")).toBe("commit");
    expect(asPromptStage("pr")).toBe("pr");
    expect(asPromptStage("pr_review")).toBe("pr_review");
    expect(asSessionStatus("needs_permission")).toBe("needs_permission");
    expect(asSessionStatus("needs_answer")).toBe("needs_answer");
    expect(asEntryKind("permission")).toBe("permission");
    expect(asActionStatus("interrupted")).toBe("interrupted");
    expect(asPermissionStatus("allowed_session")).toBe("allowed_session");
    expect(asMarkerType("prd_updated")).toBe("prd_updated");
    expect(asMarkerType("divergence")).toBe("divergence");
    expect(asSituationKind("divergence")).toBe("divergence");
    expect(asStepStatus("diverged")).toBe("diverged");
    expect(asPRStatus("diverged")).toBe("diverged");
    expect(asPRStatus("pushing")).toBe("pushing");
    expect(asPullReviewStatus("diverged")).toBe("diverged");
    expect(asPullReviewStatus("pushing")).toBe("pushing");
    expect(asDiscussionStatus("diverged")).toBe("diverged");
    expect(asAppKind("again")).toBe("again");
    expect(asAppKind("drafts_correction")).toBe("drafts_correction");
    expect(asAppKind("conflict")).toBe("conflict");
    expect(asAppKind("resolution_pass")).toBe("resolution_pass");
    expect(asMarkerType("conflict")).toBe("conflict");
    expect(asMarkerType("conflict_resolved")).toBe("conflict_resolved");
    for (const kind of [
      "commit_missing",
      "report_missing",
      "report_unreadable",
      "reports_ambiguous",
      "draft_missing",
      "draft_unreadable",
      "no_changes",
      "pr_wrong_base",
      "pr_other_branch",
      "prs_ambiguous",
      "pr_not_opened",
      "push_rejected",
      "drafts_unreadable",
      "conflict_unresolved",
      "merge_failed",
    ]) {
      expect(asDivergenceKind(kind)).toBe(kind);
    }
    expect(asMarkerType("tech_spec_written")).toBe("tech_spec_written");
    expect(asMarkerType("tech_spec_updated")).toBe("tech_spec_updated");
    expect(asMarkerType("plan_written")).toBe("plan_written");
    expect(asMarkerType("plan_updated")).toBe("plan_updated");
    expect(asMarkerType("one_shot_written")).toBe("one_shot_written");
    expect(asMarkerType("one_shot_updated")).toBe("one_shot_updated");
    expect(asMarkerType("pr_review_written")).toBe("pr_review_written");
    expect(asMarkerType("step_review_started")).toBe("step_review_started");
    expect(asMarkerType("step_review_written")).toBe("step_review_written");
    expect(asMarkerType("stage_started")).toBe("stage_started");
    expect(asMarkerType("step_started")).toBe("step_started");
    expect(asMarkerType("retried")).toBe("retried");
    expect(asMarkerType("committed")).toBe("committed");
    expect(asMarkerType("pr_opened")).toBe("pr_opened");
    expect(asMarkerType("checks_read")).toBe("checks_read");
    expect(asMarkerType("draft_approved")).toBe("draft_approved");
    expect(asMarkerType("changes_approved")).toBe("changes_approved");
    expect(asMarkerType("paused")).toBe("paused");
    expect(asMarkerType("plan_invalid")).toBe("plan_invalid");
    for (const kind of [
      "report",
      "pass",
      "commit",
      "commit_all",
      "commit_push",
      "correction",
      "open",
      "pr_pass",
      "apply",
    ] as const) {
      expect(asAppKind(kind)).toBe(kind);
    }
    expect(asInterruptedBy("user")).toBe("user");
    expect(asInterruptedBy("crash")).toBe("crash");
    expect(asRetryReason("")).toBe("");
    expect(asRetryReason("overloaded")).toBe("overloaded");
    expect(asRetryReason("rate_limit")).toBe("rate_limit");
    expect(asRetryReason("server")).toBe("server");
    expect(asRetryReason("connection")).toBe("connection");
    expect(asRetryReason("other")).toBe("other");
    expect(asStepStatus("preparing")).toBe("preparing");
    expect(asStepStatus("blocked")).toBe("blocked");
    expect(asStepStatus("implementing")).toBe("implementing");
    expect(asStepStatus("agent_review")).toBe("agent_review");
    expect(asStepStatus("addressing_review")).toBe("addressing_review");
    expect(asStepStatus("awaiting_review")).toBe("awaiting_review");
    expect(asStepStatus("in_review")).toBe("in_review");
    expect(asStepStatus("ready_to_approve")).toBe("ready_to_approve");
    expect(asStepStatus("nothing_to_commit")).toBe("nothing_to_commit");
    expect(asStepStatus("review_failed")).toBe("review_failed");
    expect(asStepStatus("committing")).toBe("committing");
    expect(asStepStatus("resolving_conflict")).toBe("resolving_conflict");
    expect(asStepStatus("done")).toBe("done");
    expect(asPRStatus("preparing")).toBe("preparing");
    expect(asPRStatus("blocked")).toBe("blocked");
    expect(asPRStatus("drafting")).toBe("drafting");
    expect(asPRStatus("draft_ready")).toBe("draft_ready");
    expect(asPRStatus("awaiting_reply")).toBe("awaiting_reply");
    expect(asPRStatus("opening")).toBe("opening");
    expect(asPRStatus("reviewing")).toBe("reviewing");
    expect(asPRStatus("waiting_checks")).toBe("waiting_checks");
    expect(asPRStatus("awaiting_decision")).toBe("awaiting_decision");
    expect(asPRStatus("in_review")).toBe("in_review");
    expect(asPRStatus("ready_to_approve")).toBe("ready_to_approve");
    expect(asPRStatus("committing")).toBe("committing");
    expect(asPRStatus("done")).toBe("done");
    expect(asPRStatus("trouble")).toBe("trouble");
    expect(asPRStatus("merged")).toBe("merged");
    expect(asPRStatus("pr_closed")).toBe("pr_closed");
    expect(asPRStatus("closing")).toBe("closing");
    expect(asPRStatus("closed")).toBe("closed");
    expect(asCloseOutcome("done")).toBe("done");
    expect(asCloseOutcome("skipped")).toBe("skipped");
    expect(asCloseOutcome("failed")).toBe("failed");
    expect(asCloseSkipReason("missing")).toBe("missing");
    expect(asCloseSkipReason("not_merged")).toBe("not_merged");
    expect(asCloseSkipReason("not_checked_out")).toBe("not_checked_out");
    expect(asCloseSkipReason("dirty")).toBe("dirty");
    expect(asCloseSkipReason("no_upstream")).toBe("no_upstream");
    expect(asCloseSkipReason("diverged")).toBe("diverged");
    expect(asCloseSkipReason("up_to_date")).toBe("up_to_date");
    expect(asPRState("open")).toBe("open");
    expect(asPRState("merged")).toBe("merged");
    expect(asPRState("closed")).toBe("closed");
    expect(asReviewFileKind("added")).toBe("added");
    expect(asReviewFileKind("modified")).toBe("modified");
    expect(asReviewFileKind("deleted")).toBe("deleted");
    expect(asReviewFileKind("renamed")).toBe("renamed");
    expect(asReviewFileKind("untracked")).toBe("untracked");
    expect(asBlockReason("dirty_worktree")).toBe("dirty_worktree");
    expect(asBlockReason("fetch_failed")).toBe("fetch_failed");
    expect(asBlockReason("no_base_branch")).toBe("no_base_branch");
    expect(asBlockReason("path_exists")).toBe("path_exists");
    expect(asBlockReason("branch_exists")).toBe("branch_exists");
    expect(asBlockReason("clone_missing")).toBe("clone_missing");
    expect(asPRBlockReason("push_failed")).toBe("push_failed");
    expect(asPRBlockReason("open_failed")).toBe("open_failed");
    expect(asErrorKind("not_logged_in")).toBe("not_logged_in");
    expect(asTranscriptEventKind("text")).toBe("text");
    expect(asSituationKind("session_error")).toBe("session_error");
    expect(asSituationKind("step_blocked")).toBe("step_blocked");
    expect(asSituationKind("worktree_unreadable")).toBe("worktree_unreadable");
    expect(asSituationKind("pr_blocked")).toBe("pr_blocked");
    expect(asSituationKind("plan_invalid")).toBe("plan_invalid");
    expect(asSituationKind("pr_closed")).toBe("pr_closed");
    expect(asSituationKind("permission")).toBe("permission");
    expect(asSituationKind("question")).toBe("question");
    expect(asSituationKind("reply")).toBe("reply");
    for (const action of [
      "start",
      "clone",
      "clone_missing",
      "add_to_board",
      "other_board",
      "has_task",
      "closed",
      "done",
      "epic",
    ]) {
      expect(asCardAction(action)).toBe(action);
    }
    expect(asBoardKind("local")).toBe("local");
    expect(asBoardKind("github")).toBe("github");
    expect(asBoardKind("")).toBe("github");
    for (const reason of [
      "gh_missing",
      "gh_unauthenticated",
      "missing_scope",
      "not_found",
      "rate_limited",
      "failed",
    ]) {
      expect(asBoardFailureReason(reason)).toBe(reason);
    }
    for (const link of ["registered", "clone", "uncloned", "other_board"]) {
      expect(asRepositoryLinkKind(link)).toBe(link);
    }
    expect(asIssueState("closed")).toBe("closed");
    expect(asPullRequestState("merged")).toBe("merged");
    expect(asPullRequestState("closed")).toBe("closed");
    expect(asSituationKind("ready_to_continue")).toBe("ready_to_continue");
    expect(asSituationKind("step_review")).toBe("step_review");
    expect(asSituationKind("step_empty")).toBe("step_empty");
    expect(asSituationKind("draft")).toBe("draft");
    expect(asSituationKind("findings")).toBe("findings");
    expect(asSituationKind("changes_review")).toBe("changes_review");
    expect(asSituationKind("merge")).toBe("merge");
    expect(asSituationGroup("error")).toBe("error");
    expect(asSituationGroup("waiting")).toBe("waiting");
    expect(asSituationGroup("closing")).toBe("closing");
    expect(asSituationForm("")).toBe("");
    expect(asSituationForm("review")).toBe("review");
    expect(asSituationForm("staged")).toBe("staged");
    expect(asSituationForm("approve")).toBe("approve");
    expect(asSituationForm("merge")).toBe("merge");
    expect(asSituationForm("close")).toBe("close");
    expect(asPlaceKind("stage")).toBe("stage");
    expect(asPlaceKind("step")).toBe("step");
    expect(asPlaceKind("step_review")).toBe("step_review");
    expect(asPlaceKind("pr")).toBe("pr");
    expect(asPlaceKind("pr_fix")).toBe("pr_fix");
    expect(asPRStatus("addressing_review")).toBe("addressing_review");
    expect(asAppKind("commit_all_push")).toBe("commit_all_push");
    expect(asModelStage("pr_fix")).toBe("pr_fix");
    expect(asPromptStage("pr_fix")).toBe("pr_fix");
    expect(asReviewMode("manual")).toBe("manual");
    expect(asReviewMode("agent")).toBe("agent");
    expect(asReviewFallback("")).toBe("");
    expect(asReviewFallback("taken_over")).toBe("taken_over");
    expect(asReviewFallback("rounds_exhausted")).toBe("rounds_exhausted");
    expect(asReviewFallback("commit_failed")).toBe("commit_failed");
    expect(asMigrationCaseKind("root_task")).toBe("root_task");
    expect(asMigrationCaseKind("no_origin")).toBe("no_origin");
    expect(asMigrationCaseKind("name_conflict")).toBe("name_conflict");
    expect(asMarkerType("review_started")).toBe("review_started");
    expect(asSituationKind("review_report")).toBe("review_report");
    expect(asSituationKind("new_commits")).toBe("new_commits");
    expect(asSituationKind("publish_failed")).toBe("publish_failed");
    expect(asSituationKind("pass_blocked")).toBe("pass_blocked");
    expect(asSituationKind("pr_trouble")).toBe("pr_trouble");
    expect(asSituationForm("decide")).toBe("decide");
    expect(asSituationForm("publish")).toBe("publish");
    expect(asSituationForm("apply")).toBe("apply");
    expect(asSituationForm("checks")).toBe("checks");
    expect(asSituationForm("conflict")).toBe("conflict");
    expect(asSituationForm("checks_conflict")).toBe("checks_conflict");
    expect(asPlaceKind("review")).toBe("review");
    expect(asPullReviewMode("publish")).toBe("publish");
    expect(asPullReviewMode("apply")).toBe("apply");
    for (const status of [
      "reviewing",
      "waiting_checks",
      "pass_blocked",
      "awaiting_reply",
      "awaiting_decision",
      "ready_to_publish",
      "publish_failed",
      "published",
      "new_commits",
      "ready_to_apply",
      "applying",
      "in_review",
      "ready_to_approve",
      "committing",
      "ready_to_merge",
      "trouble",
    ]) {
      expect(asPullReviewStatus(status)).toBe(status);
    }
    expect(asReviewVerdict("approve")).toBe("approve");
    expect(asReviewVerdict("request_changes")).toBe("request_changes");
    expect(asReviewVerdict("comment")).toBe("comment");
    expect(asFindingDecision("")).toBe("");
    expect(asFindingDecision("approved")).toBe("approved");
    expect(asFindingDecision("discarded")).toBe("discarded");
    expect(asFindingPlacement("")).toBe("");
    expect(asFindingPlacement("inline")).toBe("inline");
    expect(asFindingPlacement("body")).toBe("body");
    for (const action of ["review", "open_review", "open_task", "clone", "clone_missing", "fork"]) {
      expect(asPullRequestAction(action)).toBe(action);
    }
    for (const state of ["approved", "changes_requested", "commented", "dismissed"]) {
      expect(asYourReviewState(state)).toBe(state);
    }
    for (const mergeable of ["mergeable", "conflicting", "unknown", ""]) {
      expect(asMergeable(mergeable)).toBe(mergeable);
    }
    for (const gone of ["", "no_deploys", "removed"]) {
      expect(asDeployFilterGone(gone)).toBe(gone);
    }
    expect(asDeployFilterGone("something else")).toBe("");
    expect(asPullRequestOutcome("merged")).toBe("merged");
    expect(asPullRequestOutcome("closed")).toBe("closed");
    expect(asModelStage("discussion")).toBe("discussion");
    expect(asPromptStage("discussion")).toBe("discussion");
    expect(asMarkerType("discussion_started")).toBe("discussion_started");
    expect(asSituationKind("drafts")).toBe("drafts");
    expect(asPlaceKind("discussion")).toBe("discussion");
    for (const status of [
      "discussing",
      "diverged",
      "deciding",
      "publishing",
      "publish_failed",
      "epic_discarded",
      "epic_cant_publish",
      "ready_to_archive",
    ]) {
      expect(asDiscussionStatus(status)).toBe(status);
    }
    for (const kind of ["new", "update", "epic"]) {
      expect(asDraftKind(kind)).toBe(kind);
    }
    expect(asDraftSource("agent")).toBe("agent");
    expect(asDraftSource("user")).toBe("user");
    for (const decision of ["", "approved", "discarded"]) {
      expect(asDraftDecision(decision)).toBe(decision);
    }
    for (const outcome of ["", "created", "updated"]) {
      expect(asDraftOutcome(outcome)).toBe(outcome);
    }
    for (const dropped of ["", "discarded", "unavailable"]) {
      expect(asDependencyDrop(dropped)).toBe(dropped);
    }
    for (const reason of ["", "epic_discarded", "cards", "epic_short", "epic", "draft"]) {
      expect(asHoldReason(reason)).toBe(reason);
    }
    for (const status of ["epic_discarded", "epic_cant_publish", "ready_to_archive"]) {
      expect(asDiscussionStatus(status)).toBe(status);
    }
    for (const kind of ["epic_cant_publish", "epic_discarded", "ready_to_archive"]) {
      expect(asSituationKind(kind)).toBe(kind);
    }
    for (const failure of ["not_found", "unsupported", "failed"]) {
      expect(asCatalogFailure(failure)).toBe(failure);
    }
  });

  it("falls back on a value a newer backend invented", () => {
    expect(asTaskMode("guided")).toBe("structured");
    expect(asTaskStage("archived")).toBe("prd");
    // The commit has no model of its own, and a step has no editable prompt.
    expect(asModelStage("commit")).toBe("prd");
    expect(asPromptStage("implementation")).toBe("prd");
    expect(asSessionStatus("hibernating")).toBe("waiting");
    expect(asEntryKind("diagram")).toBe("marker");
    expect(asActionStatus("queued")).toBe("done");
    expect(asPermissionStatus("expired")).toBe("cancelled");
    expect(asMarkerType("branched")).toBe("compacted");
    expect(asStepStatus("rebasing")).toBe("not_started");
    expect(asPRStatus("rebasing")).toBe("preparing");
    expect(asCloseOutcome("pending")).toBe("failed");
    expect(asCloseSkipReason("detached")).toBe("missing");
    // "" is what the app carries before gh has said anything.
    expect(asPRState("draft")).toBe("");
    expect(asPRState("")).toBe("");
    expect(asReviewFileKind("copied")).toBe("modified");
    expect(asBlockReason("rebase_in_progress")).toBe("git_failed");
    expect(asErrorKind("out_of_quota")).toBe("turn_error");
    expect(asTranscriptEventKind("patch")).toBe("reset");
    expect(asSituationKind("reminder")).toBe("reply");
    expect(asCardAction("archive")).toBe("add_to_board");
    expect(asBoardFailureReason("timeout")).toBe("failed");
    expect(asRepositoryLinkKind("fork")).toBe("uncloned");
    expect(asIssueState("draft")).toBe("open");
    expect(asPullRequestState("draft")).toBe("open");
    expect(asSituationGroup("someday")).toBe("waiting");
    expect(asSituationForm("rebase")).toBe("");
    expect(asPlaceKind("workspace")).toBe("stage");
    expect(asReviewMode("auto")).toBe("manual");
    expect(asReviewFallback("paused")).toBe("");
    expect(asMigrationCaseKind("multi_repository")).toBe("root_task");
    expect(asPullReviewMode("suggest")).toBe("publish");
    expect(asPullReviewStatus("rebasing")).toBe("reviewing");
    // Comment judges nothing, and a fork is the action that does nothing.
    expect(asReviewVerdict("reject")).toBe("comment");
    expect(asPullRequestAction("merge")).toBe("fork");
    expect(asPullRequestOutcome("open")).toBe("closed");
    expect(asYourReviewState("pending")).toBe("commented");
    expect(asMergeable("clean")).toBe("");
    expect(asFindingDecision("deferred")).toBe("");
    expect(asFindingPlacement("thread")).toBe("");
    expect(asDiscussionStatus("archived")).toBe("discussing");
    expect(asDiscussionStatus("awaiting_drafts")).toBe("discussing");
    expect(asDivergenceKind("lost")).toBe("commit_missing");
    expect(asDraftKind("close")).toBe("new");
    expect(asDraftSource("board")).toBe("agent");
    expect(asDraftDecision("deferred")).toBe("");
    expect(asDraftOutcome("closed")).toBe("");
    expect(asDependencyDrop("cycle")).toBe("");
    expect(asHoldReason("waiting")).toBe("");
    // A message of the user, or of the app in a transcript that has no kind.
    expect(asAppKind("")).toBe("");
    expect(asAppKind("merge")).toBe("");
    // "" is what the app carries while the reading of the catalog runs.
    expect(asCatalogFailure("")).toBe("");
    expect(asCatalogFailure("timeout")).toBe("");
  });
});

describe("REVIEW_STAGE", () => {
  it("is the stage of the conversation of a review", () => {
    expect(wails.REVIEW_STAGE).toBe("review");
  });
});

describe("DISCUSSION_STAGE", () => {
  it("is the stage of the conversation of a discussion", () => {
    expect(wails.DISCUSSION_STAGE).toBe("discussion");
  });
});

describe("sessionKey", () => {
  it("names a conversation by its task and stage", () => {
    expect(wails.sessionKey("task-1", "prd")).toBe("task-1|prd");
    expect(wails.sessionKey("task-1", "step:2")).toBe("task-1|step:2");
  });

  it("tells the stages of one task apart", () => {
    expect(wails.sessionKey("task-1", "prd")).not.toBe(wails.sessionKey("task-1", "tech_spec"));
  });
});

describe("api", () => {
  it("calls one binding per method", async () => {
    await wails.api.getState();
    await wails.api.scanRepositories();
    await wails.api.addRepository("/home/dev/web");
    await wails.api.browseRepository();
    await wails.api.changeRepositoryPath("repo-1");
    await wails.api.removeRepository("repo-1");
    await wails.api.setRepositoryFilter("repo-1");
    await wails.api.setTheme("dark");
    await wails.api.setModelDefault("pr", "claude-opus-5-5[1m]", "medium");
    await wails.api.setReviewModeDefault("agent");
    await wails.api.setPRReviewModeDefault("agent");
    await wails.api.getPrompt("prd");
    await wails.api.savePrompt("prd", "# PRD");
    await wails.api.restorePrompt("prd");

    await wails.api.createTask({
      name: "add-login",
      repositoryId: "repo-1",
      initialContext: "a login",
      mode: "",
      models: [],
      reviewMode: "",
      prReviewMode: "",
      card: null,
      images: [],
      cardImages: [],
    });
    await wails.api.deleteTask("task-1");
    await wails.api.getTranscript("task-1", "prd");
    await wails.api.sendMessage("task-1", "prd", "go on", ["aGk="]);
    await wails.api.removePending("task-1", "prd", "entry-1");
    await wails.api.interrupt("task-1", "prd");
    await wails.api.pause("task-1", "prd");
    await wails.api.resume("task-1", "prd");
    await wails.api.retry("task-1", "prd");
    await wails.api.answerPermission("task-1", "prd", "req-1", "allow", "");
    await wails.api.answerQuestion("task-1", "prd", "req-1", { "Which database?": "SQLite" });
    await wails.api.readArtifact("task-1", "PRD.md");
    await wails.api.backToStage("task-1", "prd");
    await wails.api.discardStage("task-1", "tech_spec");
    await wails.api.continueStage("task-1");
    await wails.api.retryStep("task-1", 2);
    await wails.api.cleanAndStartStep("task-1", 2);
    await wails.api.discardStep("task-1", 2, true);
    await wails.api.setStageModel("task-1", "plan", "claude-fable-5-1", "high");
    await wails.api.setStepModel("task-1", 2, "claude-opus-5-5[1m]", "xhigh");
    await wails.api.setSessionModel("task-1", "prd", "claude-sonnet-5", "low");
    await wails.api.setReviewMode("task-1", "agent");
    await wails.api.setStepReviewMode("task-1", 2, "manual");
    await wails.api.reviewStepMyself("task-1", 2);
    await wails.api.setPRReviewMode("task-1", "agent");
    await wails.api.reviewPRMyself("task-1");
    await wails.api.openInEditor("task-1", 2);
    await wails.api.approveStep("task-1", 2);
    await wails.api.openFileInEditor("task-1", 2, "src/login.ts");
    await wails.api.openPR("task-1", "Log in", "why");
    await wails.api.approvePR("task-1");
    await wails.api.reviewAgain("task-1");
    await wails.api.discardDraft("task-1");
    await wails.api.retryPR("task-1");
    await wails.api.checkAgainTask("task-1", "step:2");
    await wails.api.askAgainTask("task-1", "step:2");
    await wails.api.adoptTask("task-1", "pr", "12");
    await wails.api.refreshPR("task-1");
    await wails.api.closeTask("task-1");
    await wails.api.previewDelete("task-1");
    await wails.api.viewSituation("situation-1");
    await wails.api.cloneRepository("repo-1");
    await wails.api.chooseCloneFolder();
    const request = { finalStatuses: ["done"], newCardStatus: "todo", repositories: [] };
    const choice = { owner: "dev", name: "web", path: "" };
    await wails.api.previewBoard("https://github.com/orgs/dev/projects/3");
    await wails.api.previewEditBoard("board-1");
    await wails.api.checkBoardRepository("board-1", "dev/web");
    await wails.api.addBoard("https://github.com/orgs/dev/projects/3", request);
    await wails.api.updateBoard("board-1", request);
    await wails.api.previewRemoveBoard("board-1");
    await wails.api.removeBoard("board-1");
    await wails.api.refreshBoard("board-1");
    await wails.api.refreshCard("board-1", "dev/web#12");
    await wails.api.cardContext("board-1", "dev/web#12");
    await wails.api.addRepositoryToBoard("board-1", choice);
    await wails.api.setReviewInstructions("repo-1", "Look at the migrations.");
    await wails.api.refreshPullRequests();
    await wails.api.setReviewFilters({
      boardId: "",
      repositoryId: "repo-1",
      authorsInclude: [],
      authorsExclude: ["dependabot"],
      labelsInclude: [],
      labelsExclude: [],
      boardName: "",
      repositoryName: "dev/web",
    });
    await wails.api.startReview({
      repositoryId: "repo-1",
      number: 31,
      instructions: "",
      model: "claude-opus-5-5[1m]",
      effort: "high",
      mode: "publish",
    });
    await wails.api.askReviewAgain("review-1", "look at the tests");
    await wails.api.decideFinding("review-1", 1, 2, "approved");
    await wails.api.setFindingText("review-1", 1, 2, "The token is never cleared.");
    await wails.api.setReviewSummary("review-1", 1, "Two things to fix.");
    await wails.api.publishReview("review-1", "request_changes", false);
    await wails.api.refreshReviewPR("review-1");
    await wails.api.applyReview("review-1");
    await wails.api.approveReview("review-1");
    await wails.api.deleteReview("review-1");
    await wails.api.readReviewArtifact("review-1", "review-1.md");
    await wails.api.openReviewInEditor("review-1");
    await wails.api.openFindingInEditor("review-1", 1, 2);
    await wails.api.startDiscussion({
      boardId: "board-1",
      title: "Invoices",
      text: "Split the invoices screen.",
      mode: "refine",
      cards: ["dev/web#12"],
      draftId: "",
      model: "claude-fable-5-1",
      effort: "high",
      images: [],
      cardImages: [],
    });
    await wails.api.discussionContext({
      boardId: "board-1",
      text: "Split the invoices screen.",
      cards: ["dev/web#12"],
    });
    await wails.api.setDraftText("discussion-1", "draft-1", "Export", "A button.");
    await wails.api.setDraftRepository("discussion-1", "draft-1", "repo-1");
    await wails.api.setDraftModule("discussion-1", "draft-1", "Billing");
    await wails.api.setDraftEpic("discussion-1", "draft-1", "draft-2");
    await wails.api.addDraftDependency("discussion-1", "draft-1", "dev/web#12");
    await wails.api.removeDraftDependency("discussion-1", "draft-1", "dev/web#12");
    await wails.api.decideDraft("discussion-1", "draft-1", "approved");
    await wails.api.groupIntoEpic("discussion-1", ["draft-1", "draft-2"], "Epic", "repo-1");
    await wails.api.retryPublish("discussion-1", "draft-1");
    await wails.api.checkAgainDiscussion("discussion-1");
    await wails.api.askAgainDiscussion("discussion-1");
    await wails.api.checkAgainReview("review-1");
    await wails.api.askAgainReview("review-1");
    await wails.api.adoptReview("review-1", "a/one.md");
    await wails.api.retryPushReview("review-1");
    await wails.api.archiveDiscussion("discussion-1");
    await wails.api.deleteDiscussion("discussion-1");
    await wails.api.readDiscussionArtifact("discussion-1", "context.md");

    expect(Call.ByID).toHaveBeenCalledTimes(104);
    const ids = vi.mocked(Call.ByID).mock.calls.map(([id]) => id);
    expect(new Set(ids).size).toBe(104);
  });

  it("opens a link in the browser of the desktop, never in the webview", async () => {
    await wails.api.openExternal("https://anthropic.com");

    expect(Browser.OpenURL).toHaveBeenCalledWith("https://anthropic.com");
    expect(Call.ByID).not.toHaveBeenCalled();
  });
});

describe("onTranscriptChanged", () => {
  it("hands the event payload to the handler", () => {
    const handler = vi.fn();
    const event = { taskId: "task-1", kind: "reset", entry: null, entryId: "", text: "" };

    wails.onTranscriptChanged(handler);
    const registered = vi.mocked(Events.On).mock.calls[0]?.[1];
    registered?.({ name: "transcript:changed", data: event });

    expect(vi.mocked(Events.On).mock.calls[0]?.[0]).toBe("transcript:changed");
    expect(handler).toHaveBeenCalledWith(event);
  });
});

describe("onStateChanged", () => {
  it("hands the event payload to the handler and returns the unsubscribe", () => {
    const unsubscribe = vi.fn();
    vi.mocked(Events.On).mockReturnValueOnce(unsubscribe);
    const handler = vi.fn();
    const state = makeState();

    const stop = wails.onStateChanged(handler);
    const registered = vi.mocked(Events.On).mock.calls[0]?.[1];
    registered?.({ name: "state:changed", data: state });

    expect(vi.mocked(Events.On).mock.calls[0]?.[0]).toBe("state:changed");
    expect(handler).toHaveBeenCalledWith(state);
    expect(stop).toBe(unsubscribe);
  });
});

describe("onSituationStarted", () => {
  it("hands the event payload to the handler and returns the unsubscribe", () => {
    const unsubscribe = vi.fn();
    vi.mocked(Events.On).mockReturnValueOnce(unsubscribe);
    const handler = vi.fn();
    const event = { situation: makeSituation(), focused: false };

    const stop = wails.onSituationStarted(handler);
    const registered = vi.mocked(Events.On).mock.calls[0]?.[1];
    registered?.({ name: "situation:started", data: event });

    expect(vi.mocked(Events.On).mock.calls[0]?.[0]).toBe("situation:started");
    expect(handler).toHaveBeenCalledWith(event);
    expect(stop).toBe(unsubscribe);
  });
});

describe("onSituationOpen", () => {
  it("hands the event payload to the handler and returns the unsubscribe", () => {
    const unsubscribe = vi.fn();
    vi.mocked(Events.On).mockReturnValueOnce(unsubscribe);
    const handler = vi.fn();
    const event = { taskId: "task-1", place: makeSituation().place };

    const stop = wails.onSituationOpen(handler);
    const registered = vi.mocked(Events.On).mock.calls[0]?.[1];
    registered?.({ name: "situation:open", data: event });

    expect(vi.mocked(Events.On).mock.calls[0]?.[0]).toBe("situation:open");
    expect(handler).toHaveBeenCalledWith(event);
    expect(stop).toBe(unsubscribe);
  });
});

describe("onDeployFinished and onDeployOpen", () => {
  it.each([
    ["deploy:finished", wails.onDeployFinished],
    ["deploy:open", wails.onDeployOpen],
  ] as const)("hand the payload of %s to the handler and return the unsubscribe", (name, on) => {
    const unsubscribe = vi.fn();
    vi.mocked(Events.On).mockReturnValueOnce(unsubscribe);
    const handler = vi.fn();
    const event = { repositoryId: "repo-1", position: 1 } as never;

    const stop = on(handler);
    const registered = vi.mocked(Events.On).mock.calls[0]?.[1];
    registered?.({ name, data: event });

    expect(vi.mocked(Events.On).mock.calls[0]?.[0]).toBe(name);
    expect(handler).toHaveBeenCalledWith(event);
    expect(stop).toBe(unsubscribe);
  });
});
