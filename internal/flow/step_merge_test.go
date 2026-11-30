package flow_test

import (
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/flow"
	"github.com/guilhermt/myspec/internal/git"
	"github.com/guilhermt/myspec/internal/review"
	"github.com/guilhermt/myspec/internal/reviewmode"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
	"github.com/guilhermt/myspec/internal/worktree"
)

// taskTip is what the fake answers when the branch of the task is read.
const taskTip = "refs/heads/task-1"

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

	f := newFixture(t)
	startedPlace(t, f)
	f.worktrees.mu.Lock()
	f.worktrees.integrateErr = errors.New("merge --ff-only failed")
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

// conflicting brings a one-step task to a step whose commit conflicts with the
// branch of the task in the given files, with the implementer asked to resolve
// it and at work.
func conflicting(t *testing.T, f *fixture, files ...string) {
	t.Helper()

	startedPlace(t, f)
	f.worktrees.mu.Lock()
	f.worktrees.integrateErr = worktree.ErrConflict
	f.worktrees.mu.Unlock()
	f.worktrees.setConflict(files...)

	f.service.Check("task-1")
	f.waitStep(t, "task-1", 1, flow.StepResolvingConflict)
	waitFor(t, "the conflict to be asked", func() bool { return f.tasks.StepRuns("task-1")[0].ConflictAsked })
}

// resolves is the implementer ending its turn with the place on the branch of
// the task again, which is what its reading says once it is resolved.
func resolves(f *fixture) {
	f.reviews.setSnapshot(review.Snapshot{Head: taskTip, Total: 1})
	f.sessions.goIdleSession(implementerKey("task-1", 1))
}

func TestACommitThatConflictsWithTheBranchOpensAConflict(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	conflicting(t, f, "a/b.go", "c.go")

	run := f.tasks.StepRuns("task-1")[0]
	if run.Status != task.StepConflicted || run.ConflictCommit != commitSHA || run.ConflictBase != startCommit ||
		run.StartCommit != taskTip {
		t.Errorf("run = %+v, want the conflict recorded with the commit, its base and the tip of the task", run)
	}
	if want := []string{"a/b.go", "c.go"}; !slices.Equal(run.ConflictFiles, want) {
		t.Errorf("ConflictFiles = %q, want %q", run.ConflictFiles, want)
	}
	if want := "applyConflict:task-1:1:" + taskTip + ":" + startCommit + ":" + commitSHA; !slices.Contains(f.worktrees.recorded(), want) {
		t.Errorf("worktree calls = %q, want %q", f.worktrees.recorded(), want)
	}
	f.wantNoDivergence(t)

	markers := f.sessions.marked(session.MarkerConflict)
	if len(markers) != 1 || markers[0].Key != implementerKey("task-1", 1) ||
		!slices.Equal(markers[0].Marker.Paths, []string{"a/b.go", "c.go"}) {
		t.Errorf("markers = %+v, want the conflict marked in the implementer with its paths", markers)
	}
	want := []session.AppMessage{{Kind: session.AppConflict, Count: 2}}
	if diff := cmp.Diff(want, f.sessions.sentApps()); diff != "" {
		t.Errorf("app messages mismatch (-want +got):\n%s", diff)
	}
	sent := f.sessions.sent()
	for _, part := range []string{"`task-1`", "- `a/b.go`\n- `c.go`\n", "git add <file>", "Do not commit"} {
		if !strings.Contains(sent[0], part) {
			t.Errorf("message = %q, want it to carry %q", sent[0], part)
		}
	}
	if state := f.stepState(t, "task-1", 1); state.Status != flow.StepResolvingConflict || len(state.Conflicts) != 2 {
		t.Errorf("step 1 = %q with %q, want it resolving the conflict in two files", state.Status, state.Conflicts)
	}
}

func TestAConflictTheImplementerResolvedReturnsTheStepToReview(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	conflicting(t, f, "a/b.go")
	f.worktrees.setLeft()

	resolves(f)
	f.service.Check("task-1")
	f.waitStep(t, "task-1", 1, flow.StepAwaitingReview)

	run := f.tasks.StepRuns("task-1")[0]
	if run.Status != task.StepStarted || run.ConflictCommit != "" || run.ConflictAsked || run.ResolutionReview {
		t.Errorf("run = %+v, want the step started again, reviewed by the user", run)
	}
	if !slices.Equal(run.ConflictFiles, []string{"a/b.go"}) {
		t.Errorf("ConflictFiles = %q, want them kept for the review", run.ConflictFiles)
	}
	if !slices.Contains(f.worktrees.recorded(), "unstage:task-1:1") {
		t.Errorf("worktree calls = %q, want what the implementer staged unstaged", f.worktrees.recorded())
	}
	resolved := f.sessions.marked(session.MarkerConflictResolved)
	if len(resolved) != 1 || resolved[0].Marker.Count != 1 {
		t.Errorf("markers = %+v, want the resolution marked with one file", resolved)
	}
	if state := f.stepState(t, "task-1", 1); !slices.Equal(state.Conflicts, []string{"a/b.go"}) {
		t.Errorf("Conflicts = %q, want the files the review has an eye on", state.Conflicts)
	}
}

func TestAConflictLeftInFilesIsADivergenceThatCanBeAskedAgain(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	conflicting(t, f, "a/b.go", "c.go")
	f.worktrees.setLeft("c.go")

	f.sessions.goIdleSession(implementerKey("task-1", 1))
	f.service.Check("task-1")
	f.waitStep(t, "task-1", 1, flow.StepDiverged)

	f.wantDivergence(t, session.StepStage(1), divergence.KindConflictUnresolved, divergence.Facts{
		Branch: "task-1_step-1", Files: 1, Conflicts: []string{"c.go"},
	})
	if run := f.tasks.StepRuns("task-1")[0]; run.Status != task.StepConflicted {
		t.Errorf("status = %q, want the step still conflicted", run.Status)
	}

	if err := f.service.AskAgain(t.Context(), "task-1", session.StepStage(1)); err != nil {
		t.Fatalf("AskAgain: %v", err)
	}
	f.wantNoDivergence(t)
	apps := f.sessions.sentApps()
	if len(apps) != 2 || apps[1].Kind != session.AppConflict || apps[1].Count != 1 {
		t.Fatalf("app messages = %+v, want the conflict asked again with the one file left", apps)
	}
	if again := f.sessions.sent()[1]; strings.Contains(again, "a/b.go") || !strings.Contains(again, "- `c.go`") {
		t.Errorf("message = %q, want the file still in conflict only", again)
	}
}

func TestAFailedAskAgainAboutAConflictKeepsTheDivergence(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	conflicting(t, f, "a/b.go")
	f.worktrees.setLeft("a/b.go")
	f.sessions.goIdleSession(implementerKey("task-1", 1))
	f.service.Check("task-1")
	f.waitStep(t, "task-1", 1, flow.StepDiverged)

	f.sessions.failWith(errors.New("the process is gone"))
	if err := f.service.AskAgain(t.Context(), "task-1", session.StepStage(1)); err == nil {
		t.Fatal("AskAgain = nil, want the error of the send")
	}
	if d, ok := f.openDivergence(); !ok || d.Kind != divergence.KindConflictUnresolved {
		t.Errorf("divergence = %+v, want it back", d)
	}
}

func TestAConflictResolvedByHandIsRecognizedByCheckAgain(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	conflicting(t, f, "a/b.go")
	f.worktrees.setLeft("a/b.go")
	f.sessions.goIdleSession(implementerKey("task-1", 1))
	f.service.Check("task-1")
	f.waitStep(t, "task-1", 1, flow.StepDiverged)

	// Nothing the user did yet, so another evaluation changes nothing.
	f.service.Check("task-1")
	f.waitEvaluations(t, 4)
	if run := f.tasks.StepRuns("task-1")[0]; run.Status != task.StepConflicted {
		t.Fatalf("status = %q, want the conflict kept while a file is in conflict", run.Status)
	}

	f.worktrees.setLeft()
	if err := f.service.CheckAgain(t.Context(), "task-1", session.StepStage(1)); err != nil {
		t.Fatalf("CheckAgain: %v", err)
	}
	waitFor(t, "the conflict to be resolved", func() bool {
		return f.tasks.StepRuns("task-1")[0].Status == task.StepStarted
	})
	f.wantNoDivergence(t)
	if n := len(f.sessions.marked(session.MarkerConflictResolved)); n != 1 {
		t.Errorf("resolution markers = %d, want 1", n)
	}
}

func TestAConflictThatCouldNotBeAppliedIsAMergeFailedAndIsTriedOnTheUsersWord(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	startedPlace(t, f)
	f.worktrees.mu.Lock()
	f.worktrees.integrateErr = worktree.ErrConflict
	f.worktrees.applyErr = errors.New("git apply failed")
	f.worktrees.mu.Unlock()

	f.service.Check("task-1")
	waitFor(t, "the divergence", func() bool { _, ok := f.openDivergence(); return ok })

	f.wantDivergence(t, session.StepStage(1), divergence.KindMergeFailed, divergence.Facts{
		Branch: "task-1", Commit: task.ShortSHA(commitSHA), Reason: "git apply failed",
	})
	if len(f.sessions.sentApps()) != 0 {
		t.Error("the implementer was asked, want nothing asked of it until the work is applied")
	}

	f.service.Check("task-1")
	f.waitEvaluations(t, 4)
	if n := countPrefix(f.worktrees.recorded(), "applyConflict:"); n != 1 {
		t.Fatalf("applications = %d, want 1 until the user asks again", n)
	}

	f.worktrees.mu.Lock()
	f.worktrees.applyErr = nil
	f.worktrees.mu.Unlock()
	f.worktrees.setConflict("a.go")
	if err := f.service.CheckAgain(t.Context(), "task-1", session.StepStage(1)); err != nil {
		t.Fatalf("CheckAgain: %v", err)
	}
	f.waitSessionCall(t, "send:task-1:step:1")
	f.wantNoDivergence(t)
}

func TestAWorkThatEntersCleanlyIsAResolvedConflict(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	startedPlace(t, f)
	f.worktrees.mu.Lock()
	f.worktrees.integrateErr = worktree.ErrConflict
	f.worktrees.mu.Unlock()
	f.reviews.setSnapshot(review.Snapshot{Head: taskTip, Total: 1})

	f.service.Check("task-1")
	waitFor(t, "the resolution", func() bool { return len(f.sessions.marked(session.MarkerConflictResolved)) == 1 })

	if len(f.sessions.sentApps()) != 0 {
		t.Error("the implementer was asked to resolve nothing")
	}
	if resolved := f.sessions.marked(session.MarkerConflictResolved); len(resolved) != 1 || resolved[0].Marker.Count != 0 {
		t.Errorf("markers = %+v, want a resolution of no file", resolved)
	}
}

func TestTheAppClosingBeforeTheConflictWasSetUpSetsItUpAgain(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	created := implementing(f, "task-1", plan())
	f.worktrees.seed(created)
	f.worktrees.seedStep(created, 1)
	f.worktrees.setConflict("a/b.go")
	f.tasks.setStepRun("task-1", task.StepRun{
		Number: 1, Status: task.StepConflicted, StartCommit: taskTip, ConflictCommit: commitSHA, ConflictBase: startCommit,
	})

	f.service.Sync(t.Context())
	f.waitSessionCall(t, "send:task-1:step:1")

	run := f.tasks.StepRuns("task-1")[0]
	if !slices.Equal(run.ConflictFiles, []string{"a/b.go"}) || !run.ConflictAsked {
		t.Errorf("run = %+v, want the work applied and the conflict asked", run)
	}
}

func TestTheAppClosingBeforeTheConflictWasAskedAsksIt(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	created := implementing(f, "task-1", plan())
	f.worktrees.seed(created)
	f.worktrees.seedStep(created, 1)
	f.tasks.setStepRun("task-1", task.StepRun{
		Number: 1, Status: task.StepConflicted, StartCommit: taskTip, ConflictCommit: commitSHA,
		ConflictBase: startCommit, ConflictFiles: []string{"a/b.go"},
	})

	f.service.Sync(t.Context())
	f.waitSessionCall(t, "send:task-1:step:1")

	if n := countPrefix(f.worktrees.recorded(), "applyConflict:"); n != 0 {
		t.Errorf("applications = %d, want the work not applied twice", n)
	}
	if run := f.tasks.StepRuns("task-1")[0]; !run.ConflictAsked {
		t.Errorf("run = %+v, want the conflict asked", run)
	}
}

func TestAMessageThatDoesNotGoLeavesTheConflictToBeAskedAgain(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	startedPlace(t, f)
	f.worktrees.mu.Lock()
	f.worktrees.integrateErr = worktree.ErrConflict
	f.worktrees.mu.Unlock()
	f.worktrees.setConflict("a/b.go")
	f.sessions.failWith(errors.New("the process is gone"))

	f.service.Check("task-1")
	waitFor(t, "the conflict", func() bool { return f.tasks.StepRuns("task-1")[0].Status == task.StepConflicted })
	f.waitSessionCall(t, "send:task-1:step:1")
	if run := f.tasks.StepRuns("task-1")[0]; run.ConflictAsked {
		t.Fatal("ConflictAsked = true, want it false after a message that did not go")
	}

	f.sessions.failWith(nil)
	f.service.Check("task-1")
	waitFor(t, "the conflict to be asked", func() bool { return f.tasks.StepRuns("task-1")[0].ConflictAsked })
}

func TestAConflictCanComeBackAfterItsResolution(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	conflicting(t, f, "a/b.go")
	f.worktrees.setLeft()
	resolves(f)
	f.service.Check("task-1")
	f.waitStep(t, "task-1", 1, flow.StepAwaitingReview)

	// The branch moved again before the commit went onto it.
	f.reviews.setSnapshot(review.Snapshot{Head: commitSHA})
	f.worktrees.setConflict("d.go")
	f.service.Check("task-1")
	waitFor(t, "the second conflict to be asked", func() bool { return len(f.sessions.sentApps()) == 2 })

	run := f.tasks.StepRuns("task-1")[0]
	if run.Status != task.StepConflicted || !slices.Equal(run.ConflictFiles, []string{"d.go"}) || !run.ConflictAsked {
		t.Errorf("run = %+v, want a new conflict in d.go, asked", run)
	}
	if n := len(f.sessions.marked(session.MarkerConflict)); n != 2 {
		t.Errorf("conflict markers = %d, want 2", n)
	}
}

func TestAConflictedStepCanBeDiscarded(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	conflicting(t, f, "a/b.go")

	if err := f.service.DiscardStep(t.Context(), "task-1", 1, true); err != nil {
		t.Fatalf("DiscardStep: %v", err)
	}
	f.waitStep(t, "task-1", 1, flow.StepImplementing)
	if run := f.tasks.StepRuns("task-1")[0]; run.ConflictAsked || len(run.ConflictFiles) != 0 || run.ConflictCommit != "" {
		t.Errorf("run = %+v, want the conflict forgotten", run)
	}
}

func TestAConflictedStepIsNotReviewedByTheUserInsteadOfTheAgent(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.tasks.setReviewModes("task-1", task.ReviewModes{Task: reviewmode.Agent})
	implementing(f, "task-1", plan())
	f.tasks.setStepRun("task-1", task.StepRun{
		Number: 1, Status: task.StepConflicted, StartCommit: taskTip, ConflictAsked: true,
	})

	wantErrIs(t, f.service.ReviewStepMyself(t.Context(), "task-1", 1), flow.ErrNoAgentReview)
}
