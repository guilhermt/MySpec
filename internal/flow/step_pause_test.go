package flow_test

import (
	"slices"
	"testing"
	"time"

	"github.com/guilhermt/myspec/internal/flow"
	"github.com/guilhermt/myspec/internal/git"
	"github.com/guilhermt/myspec/internal/review"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
)

// runningTogether brings a task of two independent steps to both of them
// running.
func runningTogether(t *testing.T, f *fixture) {
	t.Helper()

	f.worktrees.setStatus(git.Status{Head: startCommit})
	implementing(f, "task-1", parallelPlan())
	f.service.Sync(t.Context())
	f.waitStep(t, "task-1", 1, flow.StepImplementing)
	f.waitStep(t, "task-1", 2, flow.StepImplementing)
	f.waitStepSession(t, "task-1", 1)
	f.waitStepSession(t, "task-1", 2)
}

func TestPausingATaskPausesEveryActiveStep(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	runningTogether(t, f)

	if err := f.service.PauseSteps(t.Context(), "task-1"); err != nil {
		t.Fatalf("PauseSteps: %v", err)
	}

	if got, _ := f.tasks.Get("task-1"); !got.Paused() {
		t.Error("the task is not paused, want PausedAt recorded")
	}
	for number := 1; number <= 2; number++ {
		if sum, _ := f.sessions.Summary(implementerKey("task-1", number)); sum.Status != session.StatusPaused {
			t.Errorf("step %d session status = %q, want paused", number, sum.Status)
		}
	}
	wantErrIs(t, f.service.PauseSteps(t.Context(), "task-1"), flow.ErrPaused)
}

func TestAPausedTaskStartsNoStep(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.worktrees.setStatus(git.Status{Head: startCommit})
	f.reviews.setSnapshot(review.Snapshot{Head: startCommit})
	implementing(f, "task-1", twoStepPlan())
	f.service.Sync(t.Context())
	f.waitStep(t, "task-1", 1, flow.StepImplementing)
	f.waitStepSession(t, "task-1", 1)
	if err := f.service.PauseSteps(t.Context(), "task-1"); err != nil {
		t.Fatalf("PauseSteps: %v", err)
	}

	// Step 1 commits while the task is paused: it is concluded, and step 2,
	// which it released, stays where it is.
	f.reviews.setSnapshot(review.Snapshot{Head: commitSHA})
	f.sessions.goIdleSession(implementerKey("task-1", 1))
	f.service.Check("task-1")
	f.waitStep(t, "task-1", 1, flow.StepDone)
	if state := f.stepState(t, "task-1", 2); state.Status != flow.StepNotStarted {
		t.Errorf("step 2 status = %q, want not_started on a paused task", state.Status)
	}

	if err := f.service.ResumeSteps(t.Context(), "task-1"); err != nil {
		t.Fatalf("ResumeSteps: %v", err)
	}
	f.waitStep(t, "task-1", 2, flow.StepImplementing)
}

func TestResumingATaskResumesTheSessionsAndStartsTheReleasedSteps(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	runningTogether(t, f)
	if err := f.service.PauseSteps(t.Context(), "task-1"); err != nil {
		t.Fatalf("PauseSteps: %v", err)
	}
	wantErrIs(t, f.service.ResumeSteps(t.Context(), "nobody"), task.ErrNotFound)

	if err := f.service.ResumeSteps(t.Context(), "task-1"); err != nil {
		t.Fatalf("ResumeSteps: %v", err)
	}

	if got, _ := f.tasks.Get("task-1"); got.Paused() {
		t.Error("the task is still paused")
	}
	calls := f.sessions.recorded()
	for _, want := range []string{"resume:task-1:step:1", "resume:task-1:step:2"} {
		if !slices.Contains(calls, want) {
			t.Errorf("session calls = %q, want %q", calls, want)
		}
	}
	wantErrIs(t, f.service.ResumeSteps(t.Context(), "task-1"), flow.ErrNotPaused)
}

func TestAStepPreparedOnAPausedTaskWaitsForTheResume(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.worktrees.setStatus(git.Status{Head: startCommit})
	tk := implementing(f, "task-1", plan())
	f.tasks.setRun("task-1", task.StepRun{Number: 1, Status: task.StepPreparing})
	if _, err := f.tasks.SetPaused(t.Context(), tk.ID, time.Now()); err != nil {
		t.Fatalf("SetPaused: %v", err)
	}

	f.service.Sync(t.Context())
	f.service.Check("task-1")
	f.waitEvaluations(t, 2)
	if state := f.stepState(t, "task-1", 1); state.Status != flow.StepPreparing {
		t.Fatalf("step 1 status = %q, want preparing while paused", state.Status)
	}

	if err := f.service.ResumeSteps(t.Context(), "task-1"); err != nil {
		t.Fatalf("ResumeSteps: %v", err)
	}
	f.waitStep(t, "task-1", 1, flow.StepImplementing)
}

func TestPauseAndResumeNeedATaskInImplementation(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.tasks.add("task-1", task.StagePlan, task.Artifacts{PRD: true, TechSpec: true, Plan: plan()})

	wantErrIs(t, f.service.PauseSteps(t.Context(), "task-1"), flow.ErrNotImplementing)
	wantErrIs(t, f.service.ResumeSteps(t.Context(), "task-1"), flow.ErrNotImplementing)
}

func TestPausingCancelsAPreparationUnderWay(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.worktrees.setStatus(git.Status{Head: startCommit})
	release := f.worktrees.blockEnsure()
	defer close(release)
	implementing(f, "task-1", plan())
	f.service.Sync(t.Context())
	f.waitWorktreeCalls(t, "ensure:task-1:dev/web")

	// The preparation holds the lock of the task while it fetches: Pause gets
	// through only by cancelling it.
	done := make(chan error, 1)
	go func() { done <- f.service.PauseSteps(t.Context(), "task-1") }()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("PauseSteps: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("PauseSteps waited for the preparation instead of cancelling it")
	}

	if state := f.stepState(t, "task-1", 1); state.Status != flow.StepPreparing {
		t.Errorf("step 1 status = %q, want preparing until the resume", state.Status)
	}
	if calls := f.sessions.recorded(); slices.ContainsFunc(calls, func(c string) bool { return c == "start:task-1:step:1:restarted=false" }) {
		t.Errorf("session calls = %v, want the step not started while paused", calls)
	}
}
