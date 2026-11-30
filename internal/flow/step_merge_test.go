package flow_test

import (
	"errors"
	"slices"
	"testing"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/flow"
	"github.com/guilhermt/myspec/internal/git"
	"github.com/guilhermt/myspec/internal/review"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
	"github.com/guilhermt/myspec/internal/worktree"
)

// startedPlace brings a one-step task to a step running in a place of its own,
// whose implementer has committed and rests.
func startedPlace(t *testing.T, f *fixture) {
	t.Helper()

	f.worktrees.setStatus(git.Status{Head: startCommit})
	implementing(f, "task-1", plan())
	f.service.Sync(t.Context())
	f.waitStep(t, "task-1", 1, flow.StepImplementing)
	f.waitStepSession(t, "task-1", 1)
	f.reviews.setSnapshot(review.Snapshot{Head: commitSHA})
	f.sessions.goIdle("task-1")
}

func TestTheCommitOfAStepGoesOntoTheBranchOfTheTask(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	startedPlace(t, f)

	f.service.Check("task-1")
	f.waitStage(t, "task-1", task.StagePR)

	run := f.tasks.StepRuns("task-1")[0]
	if run.Status != task.StepDone || run.CommitSHA != commitSHA {
		t.Errorf("run = %+v, want done on the commit the integration answered with", run)
	}
	calls := f.worktrees.recorded()
	for _, want := range []string{"integrate:task-1:1:" + startCommit, "removeStep:task-1:1"} {
		if !slices.Contains(calls, want) {
			t.Errorf("worktree calls = %q, want %q", calls, want)
		}
	}
	if _, ok := f.worktrees.GetStep("task-1", 1); ok {
		t.Error("the place of the step is still registered, want it removed with the commit in")
	}
}

func TestTheCommitRecordedIsTheOneThatCameOntoTheBranch(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	startedPlace(t, f)
	f.worktrees.mu.Lock()
	f.worktrees.integrateSHA = "3333333333333333333333333333333333333333"
	f.worktrees.mu.Unlock()

	f.service.Check("task-1")
	f.waitStage(t, "task-1", task.StagePR)

	if run := f.tasks.StepRuns("task-1")[0]; run.CommitSHA != "3333333333333333333333333333333333333333" {
		t.Errorf("CommitSHA = %q, want the rebased commit", run.CommitSHA)
	}
}

func TestAStepWhoseCommitCannotGoOntoTheBranchIsADivergence(t *testing.T) {
	t.Parallel()

	for name, failure := range map[string]error{
		"git refuses":        errors.New("merge --ff-only failed"),
		"a rebase conflicts": worktree.ErrConflict,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			f := newFixture(t)
			startedPlace(t, f)
			f.worktrees.mu.Lock()
			f.worktrees.integrateErr = failure
			f.worktrees.mu.Unlock()

			f.service.Check("task-1")
			f.waitStep(t, "task-1", 1, flow.StepDiverged)

			d, ok := f.openDivergence()
			if !ok || d.Kind != divergence.KindMergeFailed || d.Stage != session.StepStage(1) {
				t.Fatalf("divergence = %+v, want merge_failed in step:1", d)
			}
			if d.Facts.Branch != "task-1" || d.Facts.Commit != task.ShortSHA(commitSHA) || d.Facts.Reason == "" {
				t.Errorf("facts = %+v, want the branch of the task, the commit and why", d.Facts)
			}
			if run := f.tasks.StepRuns("task-1")[0]; run.Status == task.StepDone {
				t.Error("the step is done, want it waiting with its place kept")
			}
			if _, ok := f.worktrees.GetStep("task-1", 1); !ok {
				t.Error("the place of the step is gone, want it kept for another try")
			}
		})
	}
}

func TestAMergeFailedIsTriedAgainOnlyWhenTheUserChecksAgain(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	startedPlace(t, f)
	f.worktrees.mu.Lock()
	f.worktrees.integrateErr = errors.New("the worktree of the task is dirty")
	f.worktrees.mu.Unlock()
	f.service.Check("task-1")
	f.waitStep(t, "task-1", 1, flow.StepDiverged)

	// Evaluating again without the user's word does not repeat git.
	f.service.Check("task-1")
	f.waitEvaluations(t, 3)
	if n := countPrefix(f.worktrees.recorded(), "integrate:"); n != 1 {
		t.Fatalf("integrations = %d, want 1 until the user asks again", n)
	}

	f.worktrees.mu.Lock()
	f.worktrees.integrateErr = nil
	f.worktrees.mu.Unlock()
	if err := f.service.CheckAgain(t.Context(), "task-1", session.StepStage(1)); err != nil {
		t.Fatalf("CheckAgain: %v", err)
	}
	f.waitStage(t, "task-1", task.StagePR)
	f.wantNoDivergence(t)
}

func TestAMergeFailedCannotBeAskedAgain(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	startedPlace(t, f)
	f.worktrees.mu.Lock()
	f.worktrees.integrateErr = errors.New("refused")
	f.worktrees.mu.Unlock()
	f.service.Check("task-1")
	f.waitStep(t, "task-1", 1, flow.StepDiverged)

	wantErrIs(t, f.service.AskAgain(t.Context(), "task-1", session.StepStage(1)), flow.ErrNotAskable)
}

func TestACommitIntegratedByOneStepDoesNotHoldTheOthers(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.worktrees.setStatus(git.Status{Head: startCommit})
	implementing(f, "task-1", parallelPlan())
	f.service.Sync(t.Context())
	f.waitStep(t, "task-1", 1, flow.StepImplementing)
	f.waitStep(t, "task-1", 2, flow.StepImplementing)

	f.worktrees.mu.Lock()
	f.worktrees.integrateErr = errors.New("refused")
	f.worktrees.mu.Unlock()
	f.reviews.setStepSnapshot("task-1", 1, review.Snapshot{Head: commitSHA})
	f.sessions.goIdleSession(implementerKey("task-1", 1))
	f.service.Check("task-1")
	f.waitStep(t, "task-1", 1, flow.StepDiverged)

	// Step 2 is not the one that diverged.
	if got := f.stepState(t, "task-1", 2); got.Divergence != nil || got.Status != flow.StepImplementing {
		t.Errorf("step 2 = %q with %+v, want it running with no divergence", got.Status, got.Divergence)
	}
	if got := f.stepState(t, "task-1", 1); got.Divergence == nil || got.Divergence.Kind != divergence.KindMergeFailed {
		t.Errorf("step 1 divergence = %+v, want merge_failed", got.Divergence)
	}
}

// countPrefix is how many of the calls start with prefix.
func countPrefix(calls []string, prefix string) int {
	n := 0
	for _, call := range calls {
		if len(call) >= len(prefix) && call[:len(prefix)] == prefix {
			n++
		}
	}
	return n
}
