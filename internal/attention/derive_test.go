package attention_test

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/attention"
	"github.com/guilhermt/myspec/internal/flow"
	"github.com/guilhermt/myspec/internal/gh"
	"github.com/guilhermt/myspec/internal/prreport"
	"github.com/guilhermt/myspec/internal/review"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
)

func TestDeriveAPlanningStage(t *testing.T) {
	t.Parallel()

	waiting := summary(session.StatusWaiting, true)
	failedTurn := waiting
	failedTurn.TurnFailed = true
	corrected, uncorrected := waiting, waiting
	corrected.Corrections, uncorrected.Corrections = 2, flow.MaxCorrections

	written := task.Artifacts{PRD: true, TechSpec: true}
	invalidPlan := task.Artifacts{PRD: true, TechSpec: true, Plan: task.Plan{
		Present:  true,
		Problems: []task.PlanProblem{{File: "1-session-api.md", Message: "the file is empty"}},
	}}
	revisited := stageInput(task.StageTechSpec, written, waiting)
	revisited.Task.Revisiting = true
	document := task.Artifacts{OneShot: true}
	revisitedOneShot := stageInput(task.StageOneShot, document, waiting)
	revisitedOneShot.Task.Revisiting = true

	// situation is the one situation of the task, in the stage given.
	situation := func(stage task.Stage, kind attention.Kind, body string) []attention.Found {
		return []attention.Found{{
			TaskID: taskID, Place: attention.Place{Kind: attention.PlaceStage, Stage: stage},
			Kind: kind, Title: taskName, Body: body,
		}}
	}

	tests := []struct {
		name string
		in   attention.Input
		want []attention.Found
	}{
		{"no session", stageInput(task.StagePRD, task.Artifacts{}), nil},
		{"the agent is working", stageInput(task.StagePRD, task.Artifacts{}, summary(session.StatusWorking, false)), nil},
		{"the agent works in the background", stageInput(task.StageTechSpec, written, summary(session.StatusWorking, false)), nil},
		{"a message waits in the queue", stageInput(task.StagePRD, task.Artifacts{}, summary(session.StatusWaiting, false)), nil},
		{"the session is paused", stageInput(task.StagePRD, task.Artifacts{}, summary(session.StatusPaused, false)), nil},
		{
			"the agent waits in the PRD",
			stageInput(task.StagePRD, task.Artifacts{}, waiting),
			situation(task.StagePRD, attention.KindReply, "The agent is waiting for your reply in the PRD."),
		},
		{
			"the agent waits in the tech spec",
			stageInput(task.StageTechSpec, task.Artifacts{PRD: true}, waiting),
			situation(task.StageTechSpec, attention.KindReply, "The agent is waiting for your reply in the tech spec."),
		},
		{"the document is written", stageInput(task.StageTechSpec, written, waiting), nil},
		{
			"a reopened stage has its document",
			revisited,
			situation(task.StageTechSpec, attention.KindReadyToContinue, "The tech spec is revised and ready to continue."),
		},
		{"the plan is invalid with corrections left", stageInput(task.StagePlan, invalidPlan, corrected), nil},
		{
			"the plan is invalid after every correction",
			stageInput(task.StagePlan, invalidPlan, uncorrected),
			situation(task.StagePlan, attention.KindPlanInvalid, "The plan is still invalid after 3 automatic corrections."),
		},
		{
			"the session stopped with an error",
			stageInput(task.StagePlan, written, summary(session.StatusError, false)),
			situation(task.StagePlan, attention.KindSessionError, "The session stopped with an error in the plan."),
		},
		{
			"the last turn failed",
			stageInput(task.StagePlan, written, failedTurn),
			situation(task.StagePlan, attention.KindSessionError, "The session stopped with an error in the plan."),
		},
		{
			"a permission waits",
			stageInput(task.StagePRD, task.Artifacts{}, summary(session.StatusNeedsPermission, false)),
			situation(task.StagePRD, attention.KindPermission, "Permission requested in the PRD."),
		},
		{
			"a question waits",
			stageInput(task.StagePRD, task.Artifacts{}, summary(session.StatusNeedsAnswer, false)),
			situation(task.StagePRD, attention.KindQuestion, "The agent has a question in the PRD."),
		},
		{
			"the agent waits in the One-Shot planning",
			stageInput(task.StageOneShot, task.Artifacts{}, waiting),
			situation(task.StageOneShot, attention.KindReply, "The agent is waiting for your reply in One-Shot planning."),
		},
		{
			"a question waits in the One-Shot planning",
			stageInput(task.StageOneShot, task.Artifacts{}, summary(session.StatusNeedsAnswer, false)),
			situation(task.StageOneShot, attention.KindQuestion, "The agent has a question in One-Shot planning."),
		},
		{"the One-Shot document is written", stageInput(task.StageOneShot, document, waiting), nil},
		{
			"a reopened One-Shot planning has its document",
			revisitedOneShot,
			situation(task.StageOneShot, attention.KindReadyToContinue, "The One-Shot document is revised and ready to continue."),
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			if diff := cmp.Diff(test.want, attention.Derive(test.in)); diff != "" {
				t.Errorf("Derive() mismatch (-want +got):\n%s", diff)
			}
		})
	}
}

func TestDeriveTheCurrentStep(t *testing.T) {
	t.Parallel()

	working := summary(session.StatusWorking, false)
	waiting := summary(session.StatusWaiting, true)

	// A step still to come after the one under review: the current step is the
	// first one that is not done, not the last.
	followed := stepInput(flow.StepState{Status: flow.StepAwaitingReview, Review: &review.Snapshot{Total: 3}}, waiting)
	followed.Steps = append(followed.Steps, flow.StepState{
		Step:   task.Step{Number: 3, File: "3-logout.md", Title: "Logout"},
		Status: flow.StepNotStarted,
	})

	// situation is the one situation of the task, in step 2.
	situation := func(kind attention.Kind, form attention.Form, percent int, body string) []attention.Found {
		return []attention.Found{{
			TaskID: taskID, Place: attention.Place{Kind: attention.PlaceStep, Step: 2},
			Kind: kind, Form: form, Percent: percent, Title: taskName, Body: body,
		}}
	}

	tests := []struct {
		name string
		in   attention.Input
		want []attention.Found
	}{
		{
			"blocked by a dirty worktree",
			stepInput(flow.StepState{Status: flow.StepBlocked, Block: &task.StepBlock{Reason: task.BlockDirty, Files: 2}}),
			situation(attention.KindStepBlocked, attention.FormNone, 0, "Step 2 can't start: the worktree has uncommitted changes."),
		},
		{"the agent is implementing", stepInput(flow.StepState{Status: flow.StepImplementing}, working), nil},
		{
			"awaiting review",
			stepInput(flow.StepState{Status: flow.StepAwaitingReview, Review: &review.Snapshot{Total: 3}}, waiting),
			situation(attention.KindStepReview, attention.FormReview, 0, "Step 2 is ready for your review. 3 files changed."),
		},
		{
			"awaiting review, the reading of its files failed",
			stepInput(flow.StepState{
				Status: flow.StepAwaitingReview, Review: &review.Snapshot{Total: 3, Err: "git status: exit status 128"},
			}, waiting),
			situation(attention.KindStepReview, attention.FormReview, 0, "Step 2 is ready for your review."),
		},
		{
			"a step not started after the one awaiting review",
			followed,
			situation(attention.KindStepReview, attention.FormReview, 0, "Step 2 is ready for your review. 3 files changed."),
		},
		{
			"one of three files staged",
			stepInput(flow.StepState{Status: flow.StepInReview, Review: &review.Snapshot{Staged: 1, Total: 3}}, waiting),
			situation(attention.KindStepReview, attention.FormStaged, 33, "Step 2 is ready for your review. 3 files changed."),
		},
		{
			"ready to approve",
			stepInput(flow.StepState{Status: flow.StepReadyToApprove, Review: &review.Snapshot{Staged: 3, Total: 3}}, waiting),
			situation(attention.KindStepReview, attention.FormApprove, 0, "Step 2 is ready for your review. 3 files changed."),
		},
		{
			"nothing to commit",
			stepInput(flow.StepState{Status: flow.StepNothingToCommit, Review: &review.Snapshot{}}, waiting),
			situation(attention.KindStepEmpty, attention.FormNone, 0, "Step 2 finished without changes."),
		},
		{
			"the worktree cannot be read",
			stepInput(flow.StepState{Status: flow.StepReviewFailed, Review: &review.Snapshot{Err: "git status: exit status 128"}}, waiting),
			situation(attention.KindWorktreeUnreadable, attention.FormNone, 0, "Step 2: the worktree can't be read."),
		},
		{
			"the session is paused in review",
			stepInput(flow.StepState{Status: flow.StepAwaitingReview, Review: &review.Snapshot{Total: 3}}, summary(session.StatusPaused, false)),
			nil,
		},
		{
			"a question waits",
			stepInput(flow.StepState{Status: flow.StepImplementing}, summary(session.StatusNeedsAnswer, false)),
			situation(attention.KindQuestion, attention.FormNone, 0, "The agent has a question in step 2."),
		},
		{"every step is done", stepInput(flow.StepState{Status: flow.StepDone}), nil},
		{"agent review under way", stepInput(flow.StepState{Status: flow.StepAgentReview, ReviewPass: 1}, waiting), nil},
		{"addressing a report", stepInput(flow.StepState{Status: flow.StepAddressingReview, ReviewRound: 1}, working), nil},
		{
			"fell to the user after three rounds",
			stepInput(flow.StepState{
				Status: flow.StepAwaitingReview, Review: &review.Snapshot{Total: 3}, Fallback: task.FallbackRoundsExhausted,
			}, waiting),
			situation(attention.KindStepReview, attention.FormReview, 0, "Step 2: the agent review didn't come clean after 3 rounds. It's yours now."),
		},
		{
			"fell to the user without the commit",
			stepInput(flow.StepState{
				Status: flow.StepAwaitingReview, Review: &review.Snapshot{Total: 3},
				Fallback: task.FallbackNoCommit,
			}, waiting),
			situation(attention.KindStepReview, attention.FormReview, 0, "Step 2: the last approval didn't produce a commit."),
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			if diff := cmp.Diff(test.want, attention.Derive(test.in)); diff != "" {
				t.Errorf("Derive() mismatch (-want +got):\n%s", diff)
			}
		})
	}
}

func TestDeriveTheReviewerOfTheCurrentStep(t *testing.T) {
	t.Parallel()

	waiting := summary(session.StatusWaiting, true)
	failedTurn := waiting
	failedTurn.TurnFailed = true

	// underReview is step 2 in a pass of the agent review, with its implementer
	// in the state given and its reviewer in the one given.
	underReview := func(implementer, reviewer session.Summary) attention.Input {
		return stepInput(flow.StepState{
			Status: flow.StepAgentReview, ReviewPass: 1,
			ReviewerStage: session.StepReviewStage(2), Reviewer: reviewer,
		}, implementer)
	}
	// reviewer is a situation in the conversation that reviews step 2.
	reviewer := func(kind attention.Kind, body string) attention.Found {
		return attention.Found{
			TaskID: taskID, Place: attention.Place{Kind: attention.PlaceStepReview, Step: 2},
			Kind: kind, Title: taskName, Body: body,
		}
	}

	tests := []struct {
		name string
		in   attention.Input
		want []attention.Found
	}{
		{"no reviewer", stepInput(flow.StepState{Status: flow.StepImplementing}, summary(session.StatusWorking, false)), nil},
		{"the reviewer is working", underReview(waiting, summary(session.StatusWorking, false)), nil},
		{"the reviewer is paused", underReview(waiting, summary(session.StatusPaused, false)), nil},
		{
			"the reviewer has a question",
			underReview(waiting, summary(session.StatusNeedsAnswer, false)),
			[]attention.Found{reviewer(attention.KindQuestion, "The reviewer of step 2 has a question.")},
		},
		{
			"the reviewer asks for a permission",
			underReview(waiting, summary(session.StatusNeedsPermission, false)),
			[]attention.Found{reviewer(attention.KindPermission, "The reviewer of step 2 asks for a permission.")},
		},
		{
			"the reviewer stopped with an error",
			underReview(waiting, summary(session.StatusError, false)),
			[]attention.Found{reviewer(attention.KindSessionError, "The review of step 2 stopped with an error.")},
		},
		{
			"the last turn of the reviewer failed",
			underReview(waiting, failedTurn),
			[]attention.Found{reviewer(attention.KindSessionError, "The review of step 2 stopped with an error.")},
		},
		{
			"the implementer and the reviewer both wait",
			underReview(summary(session.StatusNeedsPermission, false), summary(session.StatusNeedsAnswer, false)),
			[]attention.Found{
				{
					TaskID: taskID, Place: attention.Place{Kind: attention.PlaceStep, Step: 2},
					Kind: attention.KindPermission, Title: taskName, Body: "Permission requested in step 2.",
				},
				reviewer(attention.KindQuestion, "The reviewer of step 2 has a question."),
			},
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			if diff := cmp.Diff(test.want, attention.Derive(test.in)); diff != "" {
				t.Errorf("Derive() mismatch (-want +got):\n%s", diff)
			}
		})
	}
}

// structuredPass is the current structured pass of a pull request under review:
// recorded, with one finding for each decision.
func structuredPass(decisions ...prreport.Decision) *task.PRPass {
	pass := &task.PRPass{Pass: 1, Recorded: true}
	for i, d := range decisions {
		pass.Findings = append(pass.Findings, prreport.Finding{Number: i + 1, Decision: d})
	}
	return pass
}

const (
	approved  = prreport.DecisionApproved
	discarded = prreport.DecisionDiscarded
	undecided = prreport.DecisionNone
)

func TestDeriveThePullRequestOfThePRStage(t *testing.T) {
	t.Parallel()

	waiting := summary(session.StatusWaiting, true)

	// situation is the one situation of the task, at its pull request.
	situation := func(kind attention.Kind, form attention.Form, percent int, body string) []attention.Found {
		return []attention.Found{{
			TaskID: taskID, Place: prPlace, Kind: kind, Form: form, Percent: percent, Title: taskName, Body: body,
		}}
	}

	tests := []struct {
		name string
		in   attention.Input
		want []attention.Found
	}{
		{
			"blocked",
			prInput(flow.PullRequest{
				Status: flow.PRBlocked,
				Block:  &task.PRBlock{Reason: task.PRBlockGHAuth, Detail: "You are not logged into any GitHub hosts."},
			}),
			situation(attention.KindPRBlocked, attention.FormNone, 0,
				"The pull request is blocked: the GitHub CLI isn't authenticated."),
		},
		{
			"the pull request was closed without a merge",
			prInput(flow.PullRequest{Status: flow.PRClosedUnmerged, PR: task.PRDetails{Number: 1284}}),
			situation(attention.KindPRClosed, attention.FormNone, 0, "PR #1284 was closed without a merge."),
		},
		{
			"the agent stopped short of what the app waits for",
			prInput(flow.PullRequest{
				Status: flow.PRAwaitingReply, SessionStage: session.PRStage, Session: waiting,
			}),
			situation(attention.KindReply, attention.FormNone, 0,
				"The agent is waiting for your reply in the pull request."),
		},
		{
			"a draft to approve",
			prInput(flow.PullRequest{
				Status: flow.PRDraftReady, SessionStage: session.PRStage, Session: waiting,
			}),
			situation(attention.KindDraft, attention.FormNone, 0, "The pull request draft is ready for your OK."),
		},
		{
			"findings to decide",
			prInput(flow.PullRequest{
				Status: flow.PRAwaitingDecision, SessionStage: session.PRReviewStage, Session: waiting,
			}),
			situation(attention.KindFindings, attention.FormNone, 0,
				"The review of the pull request found changes for you to decide."),
		},
		{
			"four findings to decide",
			prInput(flow.PullRequest{
				Status: flow.PRAwaitingDecision, SessionStage: session.PRReviewStage, Session: waiting,
				Pass: structuredPass(approved, undecided, undecided, undecided),
			}),
			situation(attention.KindFindings, attention.FormDecide, 0,
				"The review of the pull request found 4 changes for you to decide."),
		},
		{
			"one finding to decide",
			prInput(flow.PullRequest{
				Status: flow.PRAwaitingDecision, SessionStage: session.PRReviewStage, Session: waiting,
				Pass: structuredPass(undecided),
			}),
			situation(attention.KindFindings, attention.FormDecide, 0,
				"The review of the pull request found 1 change for you to decide."),
		},
		{
			"the approved findings to apply",
			prInput(flow.PullRequest{
				Status: flow.PRAwaitingDecision, SessionStage: session.PRReviewStage, Session: waiting,
				Pass: structuredPass(approved, discarded, approved),
			}),
			situation(attention.KindFindings, attention.FormApply, 0,
				"The approved findings of the pull request review are ready to apply."),
		},
		{
			"findings to decide with the conversation paused",
			prInput(flow.PullRequest{
				Status: flow.PRAwaitingDecision, SessionStage: session.PRReviewStage,
				Session: summary(session.StatusPaused, false),
				Pass:    structuredPass(approved, undecided),
			}),
			nil,
		},
		{
			"every finding discarded with the conversation paused",
			prInput(flow.PullRequest{
				Status: flow.PRDone, SessionStage: session.PRReviewStage,
				Session: summary(session.StatusPaused, false),
				Pass:    structuredPass(discarded, discarded),
			}),
			nil,
		},
		{
			"the agent rewrites the report",
			prInput(flow.PullRequest{
				Status: flow.PRReviewing, SessionStage: session.PRReviewStage,
				Session: summary(session.StatusWorking, false),
				Pass:    structuredPass(approved, undecided),
			}),
			nil,
		},
		{
			"ready to merge with every finding discarded",
			prInput(flow.PullRequest{
				Status: flow.PRDone, PR: task.PRDetails{Number: 1284}, SessionStage: session.PRReviewStage,
				Session: waiting, Pass: structuredPass(discarded, discarded),
			}),
			situation(attention.KindMerge, attention.FormMerge, 0,
				"PR #1284 is ready to merge: every finding of the review was discarded."),
		},
		{
			"ready to close with every finding discarded",
			prInput(flow.PullRequest{
				Status: flow.PRDone, PR: task.PRDetails{Number: 1284}, CheckError: "gh pr view: timeout", CanClose: true,
				Pass: structuredPass(discarded, discarded),
			}),
			situation(attention.KindMerge, attention.FormClose, 0,
				"PR #1284 is ready to close: MySpec couldn't confirm the merge."),
		},
		{
			"ready to merge after a clean pass",
			prInput(flow.PullRequest{
				Status: flow.PRDone, PR: task.PRDetails{Number: 1284},
				Pass: &task.PRPass{Pass: 2, Recorded: true, Clean: true},
			}),
			situation(attention.KindMerge, attention.FormMerge, 0, "PR #1284 is ready to merge."),
		},
		{
			"changes with nothing staged",
			prInput(flow.PullRequest{
				Status: flow.PRInReview, Review: &review.Snapshot{Total: 2},
				SessionStage: session.PRReviewStage, Session: waiting,
			}),
			situation(attention.KindChangesReview, attention.FormReview, 0,
				"The changes from the review of the pull request are ready for your review."),
		},
		{
			"changes with one of two files staged",
			prInput(flow.PullRequest{
				Status: flow.PRInReview, Review: &review.Snapshot{Staged: 1, Total: 2},
				SessionStage: session.PRReviewStage, Session: waiting,
			}),
			situation(attention.KindChangesReview, attention.FormStaged, 50,
				"The changes from the review of the pull request are ready for your review."),
		},
		{
			"changes ready to approve",
			prInput(flow.PullRequest{
				Status: flow.PRReadyToApprove, Review: &review.Snapshot{Staged: 2, Total: 2},
				SessionStage: session.PRReviewStage, Session: waiting,
			}),
			situation(attention.KindChangesReview, attention.FormApprove, 0,
				"The changes from the review of the pull request are ready for your review."),
		},
		{
			"the implementer addresses the review",
			prInput(flow.PullRequest{
				Status: flow.PRAddressingReview, SessionStage: session.PRReviewStage, Session: waiting,
				FixerStage: session.PRFixStage, Fixer: summary(session.StatusWorking, false),
			}),
			nil,
		},
		{
			"the agent review gave up with findings to decide",
			prInput(flow.PullRequest{
				Status: flow.PRAwaitingDecision, SessionStage: session.PRReviewStage, Session: waiting,
				Fallback: task.FallbackRoundsExhausted, Pass: structuredPass(undecided),
			}),
			situation(attention.KindFindings, attention.FormDecide, 0,
				"The agent review of the pull request didn't come clean after 5 rounds. The review of the pull request found 1 change for you to decide."),
		},
		{
			"the commit after the agent review did not happen",
			prInput(flow.PullRequest{
				Status: flow.PRReadyToApprove, Review: &review.Snapshot{Staged: 2, Total: 2},
				Fallback: task.FallbackNoCommit, SessionStage: session.PRReviewStage, Session: waiting,
			}),
			situation(attention.KindChangesReview, attention.FormApprove, 0,
				"Review the changes of the review: the commit after the agent review didn't happen."),
		},
		{
			"ready to merge",
			prInput(flow.PullRequest{Status: flow.PRDone, PR: task.PRDetails{Number: 1284}}),
			situation(attention.KindMerge, attention.FormMerge, 0, "PR #1284 is ready to merge."),
		},
		{
			"the merge could not be confirmed",
			prInput(flow.PullRequest{Status: flow.PRDone, PR: task.PRDetails{Number: 1284}, CheckError: "gh pr view: timeout", CanClose: true}),
			situation(attention.KindMerge, attention.FormClose, 0,
				"PR #1284 is ready to close: MySpec couldn't confirm the merge."),
		},
		{
			"a check failed after the review",
			prInput(flow.PullRequest{
				Status: flow.PRTrouble, PR: task.PRDetails{Base: "main"},
				Trouble: gh.Trouble{FailedChecks: []string{"ci"}},
			}),
			situation(attention.KindPRTrouble, attention.FormChecks, 0, "A check failed after the review: ci."),
		},
		{
			"a conflict with the base GitHub names",
			prInput(flow.PullRequest{
				Status: flow.PRTrouble, PR: task.PRDetails{Base: "main"}, BaseBranch: "origin/develop",
				Trouble: gh.Trouble{FailedChecks: []string{}, Conflict: true},
			}),
			situation(attention.KindPRTrouble, attention.FormConflict, 0,
				"The pull request has a conflict with main."),
		},
		{
			"a conflict with the base of the worktree before gh names one",
			prInput(flow.PullRequest{
				Status: flow.PRTrouble, BaseBranch: "origin/develop", Trouble: gh.Trouble{Conflict: true},
			}),
			situation(attention.KindPRTrouble, attention.FormConflict, 0,
				"The pull request has a conflict with develop."),
		},
		{
			"checks failed and a conflict",
			prInput(flow.PullRequest{
				Status: flow.PRTrouble, PR: task.PRDetails{Base: "main"},
				Trouble: gh.Trouble{FailedChecks: []string{"ci", "lint"}, Conflict: true},
			}),
			situation(attention.KindPRTrouble, attention.FormChecksConflict, 0,
				"Checks failed after the review: ci, lint. The pull request has a conflict with main."),
		},
		{
			"the conversation of a pull request in trouble is paused",
			prInput(flow.PullRequest{
				Status: flow.PRTrouble, Trouble: gh.Trouble{Conflict: true},
				SessionStage: session.PRReviewStage, Session: summary(session.StatusPaused, false),
			}),
			nil,
		},
		{
			"merged",
			prInput(flow.PullRequest{Status: flow.PRMerged, PR: task.PRDetails{Number: 1284}, CanClose: true}),
			situation(attention.KindMerge, attention.FormClose, 0, "PR #1284 was merged. The task is ready to close."),
		},
		{
			"the agent is drafting",
			prInput(flow.PullRequest{
				Status: flow.PRDrafting, SessionStage: session.PRStage,
				Session: summary(session.StatusWorking, false),
			}),
			nil,
		},
		{"waiting for the checks", prInput(flow.PullRequest{Status: flow.PRWaitingChecks}), nil},
		{
			"waiting for the checks with the conversation at rest",
			prInput(flow.PullRequest{
				Status: flow.PRWaitingChecks, SessionStage: session.PRReviewStage,
				Session: summary(session.StatusWaiting, true),
			}),
			nil,
		},
		{"closing", prInput(flow.PullRequest{Status: flow.PRClosing}), nil},
		{"closed", prInput(flow.PullRequest{Status: flow.PRClosed}), nil},
		{
			"the session of a draft is paused",
			prInput(flow.PullRequest{
				Status: flow.PRDraftReady, SessionStage: session.PRStage,
				Session: summary(session.StatusPaused, false),
			}),
			nil,
		},
		{
			"a permission waits",
			prInput(flow.PullRequest{
				Status: flow.PRDrafting, SessionStage: session.PRStage,
				Session: summary(session.StatusNeedsPermission, false),
			}),
			situation(attention.KindPermission, attention.FormNone, 0,
				"Permission requested in the pull request."),
		},
		{
			"a permission waits in the review",
			prInput(flow.PullRequest{
				Status: flow.PRReviewing, SessionStage: session.PRReviewStage,
				Session: summary(session.StatusNeedsPermission, false),
			}),
			situation(attention.KindPermission, attention.FormNone, 0,
				"Permission requested in the review."),
		},
		{
			"a task in the PR stage before its run exists",
			attention.Input{
				Task:     task.Task{ID: taskID, Name: taskName, Stage: task.StagePR},
				Sessions: map[session.Key]session.Summary{},
			},
			nil,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			if diff := cmp.Diff(test.want, attention.Derive(test.in)); diff != "" {
				t.Errorf("Derive() mismatch (-want +got):\n%s", diff)
			}
		})
	}
}

func TestDeriveTheImplementerOfThePullRequestReview(t *testing.T) {
	t.Parallel()

	implementerPlace := attention.Place{Kind: attention.PlacePRFix}
	fixer := func(sum session.Summary) flow.PullRequest {
		return flow.PullRequest{
			Status: flow.PRAwaitingDecision, SessionStage: session.PRReviewStage,
			Session: summary(session.StatusWaiting, true), Pass: structuredPass(undecided),
			FixerStage: session.PRFixStage, Fixer: sum,
		}
	}

	t.Run("a question and a finding to decide, in two places", func(t *testing.T) {
		t.Parallel()

		want := []attention.Found{
			{
				TaskID: taskID, Place: prPlace, Kind: attention.KindFindings, Form: attention.FormDecide, Title: taskName,
				Body: "The review of the pull request found 1 change for you to decide.",
			},
			{
				TaskID: taskID, Place: implementerPlace, Kind: attention.KindQuestion, Title: taskName,
				Body: "The agent has a question in the review fixes.",
			},
		}
		if diff := cmp.Diff(want, attention.Derive(prInput(fixer(summary(session.StatusNeedsAnswer, false))))); diff != "" {
			t.Errorf("Derive() mismatch (-want +got):\n%s", diff)
		}
	})

	t.Run("a permission", func(t *testing.T) {
		t.Parallel()

		got := attention.Derive(prInput(fixer(summary(session.StatusNeedsPermission, false))))
		if len(got) != 2 || got[1].Place != implementerPlace || got[1].Body != "Permission requested in the review fixes." {
			t.Errorf("Derive() = %+v, want the permission at the review fixes", got)
		}
	})

	t.Run("the agent at rest, working or paused holds nothing", func(t *testing.T) {
		t.Parallel()

		for _, sum := range []session.Summary{
			summary(session.StatusWaiting, true), summary(session.StatusWorking, false), summary(session.StatusPaused, false),
		} {
			if got := attention.Derive(prInput(fixer(sum))); len(got) != 1 || got[0].Place != prPlace {
				t.Errorf("Derive() with %s = %+v, want only the situation of the pull request", sum.Status, got)
			}
		}
	})

	t.Run("a conversation that is not open holds nothing", func(t *testing.T) {
		t.Parallel()

		pr := fixer(summary(session.StatusNeedsAnswer, false))
		pr.FixerStage = ""
		if got := attention.Derive(prInput(pr)); len(got) != 1 || got[0].Place != prPlace {
			t.Errorf("Derive() = %+v, want only the situation of the pull request", got)
		}
	})
}

func TestParsePlaceReadsThePlaceOfThePullRequest(t *testing.T) {
	t.Parallel()

	if got := prPlace.Key(); got != "pr" {
		t.Errorf("Key() = %q, want %q", got, "pr")
	}
	got, ok := attention.ParsePlace("pr")
	if !ok {
		t.Fatal("ParsePlace(\"pr\") = false, want the place of the pull request")
	}
	if diff := cmp.Diff(prPlace, got); diff != "" {
		t.Errorf("ParsePlace() mismatch (-want +got):\n%s", diff)
	}
	if _, ok := attention.ParsePlace("repo:/ws/api"); ok {
		t.Error("ParsePlace(\"repo:/ws/api\") = true, want a key nothing carries any more refused")
	}
}

func TestStepAndPRBlockPhrases(t *testing.T) {
	t.Parallel()

	stepBlocked := func(block *task.StepBlock) attention.Input {
		return stepInput(flow.StepState{Status: flow.StepBlocked, Block: block})
	}
	prBlocked := func(block *task.PRBlock) attention.Input {
		return prInput(flow.PullRequest{Status: flow.PRBlocked, Block: block})
	}

	tests := []struct {
		name string
		in   attention.Input
		body string
	}{
		{"dirty worktree", stepBlocked(&task.StepBlock{Reason: task.BlockDirty}), "Step 2 can't start: the worktree has uncommitted changes."},
		{"fetch failed", stepBlocked(&task.StepBlock{Reason: task.BlockFetchFailed}), "Step 2 can't start: couldn't fetch origin."},
		{"no base branch", stepBlocked(&task.StepBlock{Reason: task.BlockNoBase}), "Step 2 can't start: no base branch."},
		{"worktree folder exists", stepBlocked(&task.StepBlock{Reason: task.BlockPathExists}), "Step 2 can't start: the worktree folder already exists."},
		{"branch exists", stepBlocked(&task.StepBlock{Reason: task.BlockBranchExists}), "Step 2 can't start: the branch already exists."},
		{"git failed for a step", stepBlocked(&task.StepBlock{Reason: task.BlockGitFailed}), "Step 2 can't start: git failed."},
		{"the clone is missing", stepBlocked(&task.StepBlock{Reason: task.BlockCloneMissing}), "Step 2 can't start: the clone of the repository is missing."},
		{"a step blocked with no reason", stepBlocked(nil), "Step 2 can't start: git failed."},
		{"gh missing", prBlocked(&task.PRBlock{Reason: task.PRBlockGHMissing}), "The pull request is blocked: the GitHub CLI was not found."},
		{"gh not authenticated", prBlocked(&task.PRBlock{Reason: task.PRBlockGHAuth}), "The pull request is blocked: the GitHub CLI isn't authenticated."},
		{"gh failed", prBlocked(&task.PRBlock{Reason: task.PRBlockGHFailed}), "The pull request is blocked: the GitHub CLI failed."},
		{"git failed for a pull request", prBlocked(&task.PRBlock{Reason: task.PRBlockGitFailed}), "The pull request is blocked: git failed."},
		{"worktree gone", prBlocked(&task.PRBlock{Reason: task.PRBlockNoWorktree}), "The pull request is blocked: the worktree is gone."},
		{"a pull request blocked with no reason", prBlocked(nil), "The pull request is blocked: git failed."},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			got := attention.Derive(test.in)
			if len(got) != 1 {
				t.Fatalf("Derive() = %v, want one situation", got)
			}
			if got[0].Body != test.body {
				t.Errorf("body = %q, want %q", got[0].Body, test.body)
			}
		})
	}
}

func TestTroubleBodies(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		trouble gh.Trouble
		base    string
		body    string
	}{
		{"one check", gh.Trouble{FailedChecks: []string{"ci"}}, "main", "A check failed after the review: ci."},
		{
			"several checks",
			gh.Trouble{FailedChecks: []string{"build", "ci", "lint"}},
			"main",
			"Checks failed after the review: build, ci, lint.",
		},
		{"a conflict", gh.Trouble{Conflict: true}, "main", "The pull request has a conflict with main."},
		{"a conflict with no base known", gh.Trouble{Conflict: true}, "", "The pull request has a conflict with its base."},
		{
			"a check and a conflict",
			gh.Trouble{FailedChecks: []string{"ci"}, Conflict: true},
			"",
			"A check failed after the review: ci. The pull request has a conflict with its base.",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			got := attention.Derive(prInput(flow.PullRequest{
				Status: flow.PRTrouble, PR: task.PRDetails{Base: test.base}, Trouble: test.trouble,
			}))
			if len(got) != 1 {
				t.Fatalf("Derive() = %v, want one situation", got)
			}
			if got[0].Body != test.body {
				t.Errorf("body = %q, want %q", got[0].Body, test.body)
			}
		})
	}
}

func TestPlaceKeysReadBack(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name  string
		place attention.Place
		key   string
	}{
		{"stage", attention.Place{Kind: attention.PlaceStage, Stage: task.StageTechSpec}, "stage:tech_spec"},
		{"step", attention.Place{Kind: attention.PlaceStep, Step: 12}, "step:12"},
		{"step review", attention.Place{Kind: attention.PlaceStepReview, Step: 3}, "step_review:3"},
		{"the pull request", attention.Place{Kind: attention.PlacePR}, "pr"},
		{"the implementer of the review of the pull request", attention.Place{Kind: attention.PlacePRFix}, "pr_fix"},
		{"the review of a pull request", attention.Place{Kind: attention.PlaceReview}, "review"},
		{"the discussion of a demand", attention.Place{Kind: attention.PlaceDiscussion}, "discussion"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			if got := test.place.Key(); got != test.key {
				t.Errorf("Key() = %q, want %q", got, test.key)
			}
			got, ok := attention.ParsePlace(test.key)
			if !ok {
				t.Fatalf("ParsePlace(%q) = false, want true", test.key)
			}
			if diff := cmp.Diff(test.place, got); diff != "" {
				t.Errorf("ParsePlace(%q) mismatch (-want +got):\n%s", test.key, diff)
			}
		})
	}

	for _, key := range []string{
		"", "stage:", "stage:closing", "step:0", "step:x", "step_review:0", "step_review:x", "other:1", "repo:/ws/api",
	} {
		if place, ok := attention.ParsePlace(key); ok {
			t.Errorf("ParsePlace(%q) = %+v, true; want false", key, place)
		}
	}
}

func TestKindsBelongToTheirGroup(t *testing.T) {
	t.Parallel()

	groups := map[attention.Kind]attention.Group{
		attention.KindSessionError:       attention.GroupError,
		attention.KindStepBlocked:        attention.GroupError,
		attention.KindWorktreeUnreadable: attention.GroupError,
		attention.KindPRBlocked:          attention.GroupError,
		attention.KindPlanInvalid:        attention.GroupError,
		attention.KindPRClosed:           attention.GroupError,
		attention.KindPublishFailed:      attention.GroupError,
		attention.KindPassBlocked:        attention.GroupError,

		attention.KindPermission:      attention.GroupWaiting,
		attention.KindQuestion:        attention.GroupWaiting,
		attention.KindReply:           attention.GroupWaiting,
		attention.KindReadyToContinue: attention.GroupWaiting,
		attention.KindStepReview:      attention.GroupWaiting,
		attention.KindStepEmpty:       attention.GroupWaiting,
		attention.KindDraft:           attention.GroupWaiting,
		attention.KindFindings:        attention.GroupWaiting,
		attention.KindChangesReview:   attention.GroupWaiting,
		attention.KindReviewReport:    attention.GroupWaiting,
		attention.KindNewCommits:      attention.GroupWaiting,
		attention.KindDrafts:          attention.GroupWaiting,
		attention.KindPRTrouble:       attention.GroupWaiting,
		attention.KindEpicCantPublish: attention.GroupWaiting,
		attention.KindEpicDiscarded:   attention.GroupWaiting,

		attention.KindMerge:          attention.GroupClosing,
		attention.KindReadyToArchive: attention.GroupClosing,
	}
	for kind, want := range groups {
		if got := kind.Group(); got != want {
			t.Errorf("%s.Group() = %q, want %q", kind, got, want)
		}
	}
}

func TestDeriveTheStepTheDependencyGraphRunsNext(t *testing.T) {
	t.Parallel()

	// Step 1 waits for step 2, which is the one under review.
	in := stepInput(
		flow.StepState{Status: flow.StepAwaitingReview, Review: &review.Snapshot{Total: 3}},
		summary(session.StatusWaiting, true),
	)
	in.Steps[0] = flow.StepState{
		Step:   task.Step{Number: 1, File: "1-session-api.md", Title: "Session API", DependsOn: []int{2}},
		Status: flow.StepNotStarted,
	}

	want := []attention.Found{{
		TaskID: taskID, Place: attention.Place{Kind: attention.PlaceStep, Step: 2},
		Kind: attention.KindStepReview, Form: attention.FormReview, Title: taskName,
		Body: "Step 2 is ready for your review. 3 files changed.",
	}}
	if diff := cmp.Diff(want, attention.Derive(in)); diff != "" {
		t.Errorf("Derive() mismatch (-want +got):\n%s", diff)
	}
}

func TestDeriveEveryActiveStepOnItsOwn(t *testing.T) {
	t.Parallel()

	waiting := summary(session.StatusWaiting, true)
	in := attention.Input{
		Task: task.Task{ID: taskID, Name: taskName, Stage: task.StageImplementation},
		Steps: []flow.StepState{
			{
				Step: task.Step{Number: 1, File: "1-a.md", Title: "A"}, Status: flow.StepAwaitingReview,
				Review: &review.Snapshot{Total: 3}, ImplementerStage: session.StepStage(1), Implementer: waiting,
			},
			{
				Step: task.Step{Number: 2, File: "2-b.md", Title: "B"}, Status: flow.StepImplementing,
				ImplementerStage: session.StepStage(2), Implementer: summary(session.StatusNeedsAnswer, false),
			},
			{
				// The agent works on the conflict: no situation.
				Step: task.Step{Number: 3, File: "3-c.md", Title: "C"}, Status: flow.StepResolvingConflict,
				ImplementerStage: session.StepStage(3), Implementer: waiting,
			},
			{Step: task.Step{Number: 4, File: "4-d.md", Title: "D"}, Status: flow.StepNotStarted},
		},
	}

	want := []attention.Found{
		{
			TaskID: taskID, Place: attention.Place{Kind: attention.PlaceStep, Step: 1},
			Kind: attention.KindStepReview, Form: attention.FormReview, Title: taskName,
			Body: "Step 1 is ready for your review. 3 files changed.",
		},
		{
			TaskID: taskID, Place: attention.Place{Kind: attention.PlaceStep, Step: 2},
			Kind: attention.KindQuestion, Title: taskName, Body: "The agent has a question in step 2.",
		},
	}
	if diff := cmp.Diff(want, attention.Derive(in)); diff != "" {
		t.Errorf("Derive() mismatch (-want +got):\n%s", diff)
	}
}
