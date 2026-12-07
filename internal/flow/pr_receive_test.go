package flow_test

import (
	"fmt"
	"slices"
	"testing"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/flow"
	"github.com/guilhermt/myspec/internal/reviewmode"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
	"github.com/guilhermt/myspec/internal/worktree"
)

// reviewCenter is the review of the review center over pull request 7, working
// on its code or not.
func reviewCenter(working bool) *flow.IndependentReview {
	return &flow.IndependentReview{ID: "review-1", Number: 7, Working: working}
}

// receiveRefused is what Receive fails with when git won't move the branch.
func receiveRefused() error {
	return fmt.Errorf("%w: error: Your local changes would be overwritten by merge", worktree.ErrReceiveFailed)
}

func TestApplyingTheFindingsReceivesTheCommitsOfTheReviewAndCoversTheirHead(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	structured(t, f, decidedPass(1, approved))
	f.worktrees.setRemoteHead(commitSHA)

	if err := f.service.ApplyPRFindings(t.Context(), "task-1"); err != nil {
		t.Fatalf("ApplyPRFindings() = %v, want nil", err)
	}

	if !slices.Contains(f.worktrees.recorded(), "receive:task-1:task-1") {
		t.Errorf("worktree calls = %q, want the commits of the pull request received", f.worktrees.recorded())
	}
	run, _ := f.tasks.prRun("task-1")
	if run.ReviewedCommit != commitSHA || run.ReportedPass != 1 {
		t.Errorf("run = %+v, want the received head covered by pass 1", run)
	}
	if !currentPassOf(t, f).Sent() {
		t.Error("the pass is not marked as sent")
	}
}

func TestTheTaskIsKeptOffTheCodeWhileTheReviewOfTheReviewCenterWorksOnIt(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		act  func(f *fixture) error
	}{
		{"Apply approved", func(f *fixture) error {
			structured(t, f, decidedPass(1, approved))
			return f.service.ApplyPRFindings(t.Context(), "task-1")
		}},
		{"Approve", func(f *fixture) error {
			structured(t, f, cleanPass(1))
			f.reviews.setSnapshot(staged(2, 2))
			return f.service.ApprovePR(t.Context(), "task-1")
		}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			f := newFixture(t)
			f.independent.set(reviewCenter(true))

			wantErrIs(t, test.act(f), flow.ErrReviewWorking)

			if sent := f.sessions.sent(); len(sent) != 0 {
				t.Errorf("sent = %q, want nothing", sent)
			}
			if run, _ := f.tasks.prRun("task-1"); run.Status != task.PRReviewing {
				t.Errorf("status = %q, want the review where it was", run.Status)
			}
		})
	}
}

func TestTheAgentLoopWaitsForTheReviewOfTheReviewCenter(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	agentReview(t, f, recordedPass(1, reportedFinding(1)))
	f.independent.set(reviewCenter(true))

	f.service.Check("task-1")
	f.waitEvaluations(t, 1)
	f.service.Check("task-1")
	f.waitEvaluations(t, 2)

	if _, ok := f.sessions.info(fixKeyOf); ok {
		t.Error("the report went to the implementer while the review of the review center works")
	}
	if got := f.prState(t, "task-1").Status; got != flow.PRWaitingReview {
		t.Errorf("status = %q, want waiting_review", got)
	}

	f.independent.set(reviewCenter(false))
	f.service.Check("task-1")

	waitFor(t, "the report handed to the implementer", func() bool {
		_, ok := f.sessions.info(fixKeyOf)
		return ok
	})
}

func TestTheAgentLoopDoesNotCommitWhileTheReviewOfTheReviewCenterWorks(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	agentReview(t, f, cleanPass(1))
	dirtyWorktree(f)
	f.reviews.setSnapshot(staged(0, 1))
	f.independent.set(reviewCenter(true))

	f.service.Check("task-1")
	f.waitEvaluations(t, 1)
	f.service.Check("task-1")
	f.waitEvaluations(t, 2)

	if apps := appMessagesOf(f, session.AppCommitAll); len(apps) != 0 {
		t.Errorf("commit messages = %v, want none while the review works", apps)
	}
	if got := f.prState(t, "task-1").Status; got != flow.PRWaitingReview {
		t.Errorf("status = %q, want waiting_review", got)
	}
}

func TestTheIndependentReviewChangesNothingOfAManualReview(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	structured(t, f, recordedPass(1, reportedFinding(1)))
	f.independent.set(reviewCenter(true))

	pr := f.prState(t, "task-1")
	if pr.Status != flow.PRAwaitingDecision {
		t.Errorf("status = %q, want awaiting_decision", pr.Status)
	}
	if pr.IndependentReview == nil || *pr.IndependentReview != *reviewCenter(true) {
		t.Errorf("independent review = %+v, want the review of the review center", pr.IndependentReview)
	}
}

func TestACommitOfTheTaskIsNotPushedWhileTheReviewOfTheReviewCenterWorks(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	unpushed(t, f)
	f.independent.set(reviewCenter(true))

	f.service.Check("task-1")
	f.waitEvaluations(t, 1)
	f.service.Check("task-1")
	f.waitEvaluations(t, 2)
	if pushed := f.worktrees.pushed(); len(pushed) != 0 {
		t.Errorf("pushes = %q, want none while the review works", pushed)
	}

	f.independent.set(reviewCenter(false))
	f.service.Check("task-1")
	waitFor(t, "the push", func() bool { return len(f.worktrees.pushed()) == 1 })
}

func TestAReceivingThatFailsBlocksTheStageAndTryAgainReceives(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	structured(t, f, decidedPass(1, approved))
	f.worktrees.setRemoteHead(commitSHA)
	f.worktrees.failReceive(receiveRefused())

	wantErrIs(t, f.service.ApplyPRFindings(t.Context(), "task-1"), flow.ErrReceiveFailed)

	run, _ := f.tasks.prRun("task-1")
	if run.Status != task.PRBlocked || run.Block == nil || run.Block.Reason != task.PRBlockReceiveFailed {
		t.Fatalf("run = %+v, want blocked by receive_failed", run)
	}
	if currentPassOf(t, f).Sent() {
		t.Error("the pass is marked as sent, want the findings as they were")
	}

	f.worktrees.failReceive(nil)
	if err := f.service.RetryPR(t.Context(), "task-1"); err != nil {
		t.Fatalf("RetryPR() = %v, want nil", err)
	}

	waitFor(t, "the commits received", func() bool {
		return countCalls(f.worktrees.recorded(), "receive:task-1:task-1") == 2
	})
	f.waitPRStatus(t, "task-1", task.PRReviewing)
	if pass := currentPassOf(t, f); pass.Sent() || !pass.Decided() {
		t.Errorf("pass = %+v, want the decision kept for the user", pass)
	}
}

func TestReviewAgainReceivesTheCommitsBeforeAskingThePass(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	underReview(t, f)
	reportsWritten(t, f, reports(1, true))
	f.waitPRRun(t, "the review to end", func(run task.PRRun) bool { return run.Status == task.PRDone })
	f.gh.setPR("task-1", withChecks(passedChecks()))
	f.worktrees.setRemoteHead(commitSHA)

	if err := f.service.ReviewAgain(t.Context(), "task-1"); err != nil {
		t.Fatalf("ReviewAgain() = %v, want nil", err)
	}

	waitFor(t, "the second pass", func() bool {
		return slices.ContainsFunc(f.sessions.sentApps(), func(app session.AppMessage) bool {
			return app.Kind == session.AppPRPass && app.Pass == 2
		})
	})
	if !slices.Contains(f.worktrees.recorded(), "receive:task-1:task-1") {
		t.Errorf("worktree calls = %q, want the commits of the pull request received", f.worktrees.recorded())
	}
}

func TestTheTaskWorksOnTheCodeFromTheStartOfTheWorkToThePush(t *testing.T) {
	t.Parallel()

	fixerWorks := session.Summary{Stage: session.PRFixStage, Status: session.StatusWorking, TurnRunning: true}
	tests := []struct {
		name    string
		status  task.PRStatus
		block   *task.PRBlock
		state   task.PRState
		agent   bool
		pass    task.PRPass
		fixer   *session.Summary
		diverge bool
		changes int
		want    bool
	}{
		{name: "committing", status: task.PRCommitting, pass: cleanPass(1), want: true},
		{name: "pushing", status: task.PRPushing, pass: cleanPass(1), want: true},
		{
			name: "the push failed", status: task.PRBlocked, pass: cleanPass(1),
			block: &task.PRBlock{Reason: task.PRBlockPushFailed, Detail: "git push: could not resolve host"}, want: true,
		},
		{name: "the implementer works", status: task.PRReviewing, pass: cleanPass(1), fixer: &fixerWorks, want: true},
		{name: "a commit is missing", status: task.PRReviewing, pass: cleanPass(1), diverge: true, want: true},
		{name: "agent, changes in the worktree", status: task.PRReviewing, agent: true, pass: cleanPass(1), changes: 2, want: true},
		{name: "manual, sent, nothing changed yet", status: task.PRReviewing, pass: sentPass(decidedPass(1, approved)), want: true},
		{
			name: "manual, sent and changed, changes in the worktree", status: task.PRReviewing,
			pass: changedPass(decidedPass(1, approved)), changes: 2, want: true,
		},
		{name: "manual, awaiting the decision", status: task.PRReviewing, pass: recordedPass(1, reportedFinding(1))},
		{name: "manual, sent and changed, committed", status: task.PRReviewing, pass: changedPass(decidedPass(1, approved))},
		{name: "agent, nothing in the worktree", status: task.PRReviewing, agent: true, pass: recordedPass(1, reportedFinding(1))},
		{name: "done", status: task.PRDone, pass: cleanPass(1)},
		{name: "merged", status: task.PRCommitting, state: task.PRStateMerged, pass: cleanPass(1)},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			f := newFixture(t)
			tk := inPR(f, "task-1", plan(), test.status)
			if test.agent {
				f.tasks.setReviewModes("task-1", task.ReviewModes{PR: reviewmode.Agent})
			}
			pr := openPR()
			if test.state != "" {
				pr.State = test.state
			}
			f.tasks.setPRRun("task-1", task.PRRun{
				Status: test.status, Block: test.block, PR: pr, ReportedPass: 1, ReviewedCommit: startCommit,
			})
			f.tasks.setPRPasses("task-1", test.pass)
			if test.fixer != nil {
				f.sessions.setSummary("task-1", *test.fixer)
			}
			if test.diverge {
				f.diverge(t, tk, session.PRFixStage, divergence.KindCommitMissing, divergence.Facts{Branch: "task-1"})
			}
			snap := staged(test.changes, test.changes)
			f.reviews.setSnapshot(snap)

			if got := f.service.WorkingOnCode("task-1"); got != test.want {
				t.Errorf("WorkingOnCode() = %v, want %v", got, test.want)
			}
		})
	}
}

func TestATaskWithoutAPullRequestDoesNotWorkOnTheCodeOfOne(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	inPR(f, "task-1", plan(), task.PRCommitting)

	if f.service.WorkingOnCode("task-1") {
		t.Error("WorkingOnCode() = true for a task with no pull request")
	}
	if f.service.WorkingOnCode("task-9") {
		t.Error("WorkingOnCode() = true for a task that does not exist")
	}
}
