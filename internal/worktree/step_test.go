package worktree_test

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/guilhermt/myspec/internal/git/gittest"
	"github.com/guilhermt/myspec/internal/task"
	"github.com/guilhermt/myspec/internal/worktree"
)

// ensureStep creates the place of a step of the fixture task, failing the test
// on error.
func (f fixture) ensureStep(t *testing.T, number int) worktree.Worktree {
	t.Helper()

	place, err := f.svc.EnsureStep(t.Context(), f.task, f.repo, number, nil)
	if err != nil {
		t.Fatalf("EnsureStep(%d) = %v, want nil", number, err)
	}
	return place
}

// stepFixture is a fixture with the worktree of the task and the place of
// step 1, both on the commit the step starts from.
type stepFixture struct {
	fixture
	taskWT worktree.Worktree
	place  worktree.Worktree
	start  string
}

func newStepFixture(t *testing.T) stepFixture {
	t.Helper()

	f := newFixture(t, false)
	taskWT := f.ensure(t)
	place := f.ensureStep(t, 1)
	return stepFixture{fixture: f, taskWT: taskWT, place: place, start: headOf(t, taskWT.Path, "HEAD")}
}

// integrate is Integrate for step 1, failing the test on error.
func (f stepFixture) integrate(t *testing.T) string {
	t.Helper()

	sha, err := f.svc.Integrate(t.Context(), f.taskWT, f.place, f.start)
	if err != nil {
		t.Fatalf("Integrate() = %v, want nil", err)
	}
	return sha
}

// conflicting leaves the place with a commit and the branch of the task with
// another, both changing the same line of a file.
func (f stepFixture) conflicting(t *testing.T) (stepCommit string) {
	t.Helper()

	gittest.Commit(t, f.place.Path, "shared.txt", "step\n", "Step work")
	gittest.Commit(t, f.taskWT.Path, "shared.txt", "task\n", "Task work")
	return headOf(t, f.place.Path, "HEAD")
}

func TestEnsureStepCreatesThePlaceFromTheBranchOfTheTask(t *testing.T) {
	t.Parallel()
	f := newFixture(t, false)
	taskWT := f.ensure(t)
	gittest.Commit(t, taskWT.Path, "task.txt", "task\n", "Work of an earlier step")
	var phases []worktree.Phase

	place, err := f.svc.EnsureStep(t.Context(), f.task, f.repo, 2, func(p worktree.Phase) { phases = append(phases, p) })
	if err != nil {
		t.Fatalf("EnsureStep(2) = %v, want nil", err)
	}

	name := worktree.StepDirName(taskName, 2)
	want := worktree.Worktree{
		TaskID: f.task.ID, Step: 2, RepoPath: f.repo.Path, Branch: name, Base: taskName,
		Path: worktree.Path(f.dataDir, "dev", "web", name),
	}
	place.CreatedAt = want.CreatedAt
	if place != want {
		t.Errorf("EnsureStep(2) = %+v, want %+v", place, want)
	}
	if !slices.Equal(phases, []worktree.Phase{worktree.PhaseCreating}) {
		t.Errorf("phases = %v, want only creating", phases)
	}
	if got, want := headOf(t, place.Path, "HEAD"), headOf(t, taskWT.Path, "HEAD"); got != want {
		t.Errorf("HEAD of the place = %s, want the tip of the task %s", got, want)
	}
	if got := upstreamOf(t, f.repo.Path, name); got != "" {
		t.Errorf("upstream of %s = %q, want none", name, got)
	}
	if got, ok := f.svc.GetStep(f.task.ID, 2); !ok || got.Path != place.Path {
		t.Errorf("GetStep(2) = %+v, %v, want the place", got, ok)
	}
	if got, ok := f.svc.Get(f.task.ID); !ok || got.Path != taskWT.Path {
		t.Errorf("Get() = %+v, %v, want the worktree of the task untouched", got, ok)
	}
	if rows := f.store.all(); len(rows) != 2 {
		t.Errorf("store has %d rows, want the task and the place", len(rows))
	}
}

func TestEnsureStepReturnsThePlaceThatIsThere(t *testing.T) {
	t.Parallel()
	f := newFixture(t, false)
	f.ensure(t)
	first := f.ensureStep(t, 1)
	commands := f.git.count()

	again := f.ensureStep(t, 1)
	if again != first {
		t.Errorf("EnsureStep(1) again = %+v, want %+v", again, first)
	}
	if ran := f.git.since(commands); len(ran) != 0 {
		t.Errorf("git ran %q, want nothing for a place that exists", ran)
	}
}

func TestEnsureStepNeedsTheWorktreeOfTheTask(t *testing.T) {
	t.Parallel()
	f := newFixture(t, false)

	_, err := f.svc.EnsureStep(t.Context(), f.task, f.repo, 1, nil)
	if !errors.Is(err, worktree.ErrNoTaskWorktree) {
		t.Fatalf("EnsureStep without a task worktree = %v, want ErrNoTaskWorktree", err)
	}

	taskWT := f.ensure(t)
	if err = os.RemoveAll(taskWT.Path); err != nil {
		t.Fatalf("RemoveAll = %v, want nil", err)
	}
	_, err = f.svc.EnsureStep(t.Context(), f.task, f.repo, 1, nil)
	if !errors.Is(err, worktree.ErrNoTaskWorktree) {
		t.Errorf("EnsureStep with the folder gone = %v, want ErrNoTaskWorktree", err)
	}
}

func TestEnsureStepRefusesWhatIsAlreadyThere(t *testing.T) {
	t.Parallel()
	f := newFixture(t, false)
	f.ensure(t)
	name := worktree.StepDirName(taskName, 1)

	gittest.Run(t, f.repo.Path, "branch", name)
	_, err := f.svc.EnsureStep(t.Context(), f.task, f.repo, 1, nil)
	if !errors.Is(err, worktree.ErrBranchExists) {
		t.Fatalf("EnsureStep with the branch there = %v, want ErrBranchExists", err)
	}
	gittest.Run(t, f.repo.Path, "branch", "-D", name)

	path := worktree.Path(f.dataDir, "dev", "web", name)
	if err = os.MkdirAll(path, 0o750); err != nil {
		t.Fatalf("MkdirAll = %v, want nil", err)
	}
	_, err = f.svc.EnsureStep(t.Context(), f.task, f.repo, 1, nil)
	if !errors.Is(err, worktree.ErrPathExists) {
		t.Errorf("EnsureStep with the path there = %v, want ErrPathExists", err)
	}
	if _, ok := f.svc.GetStep(f.task.ID, 1); ok {
		t.Error("GetStep(1) found a place, want none after a refusal")
	}
}

func TestEnsureStepTakesBackAPlaceWhoseFolderWasDeleted(t *testing.T) {
	t.Parallel()
	f := newFixture(t, false)
	f.ensure(t)
	first := f.ensureStep(t, 1)
	if err := os.RemoveAll(first.Path); err != nil {
		t.Fatalf("RemoveAll = %v, want nil", err)
	}

	again := f.ensureStep(t, 1)
	if !exists(t, again.Path) {
		t.Errorf("place %s is not on disk, want it created again", again.Path)
	}
	if rows := f.store.all(); len(rows) != 2 {
		t.Errorf("store has %d rows, want the task and one place", len(rows))
	}
}

func TestEnsureStepRollsBackWhenGitFails(t *testing.T) {
	t.Parallel()
	f := newFixture(t, false)
	taskWT := f.ensure(t)
	// The branch of the task is gone, so git has nothing to start the place from.
	gittest.Run(t, taskWT.Path, "checkout", "--detach")
	gittest.Run(t, f.repo.Path, "branch", "-D", taskName)

	if _, err := f.svc.EnsureStep(t.Context(), f.task, f.repo, 1, nil); err == nil {
		t.Fatal("EnsureStep = nil, want git's error")
	}
	if rows := f.store.all(); len(rows) != 1 {
		t.Errorf("store has %d rows, want only the task after the rollback", len(rows))
	}
	if _, ok := f.svc.GetStep(f.task.ID, 1); ok {
		t.Error("GetStep(1) found a place, want none")
	}
}

func TestRemoveStepRemovesThePlaceAndItsBranchOnly(t *testing.T) {
	t.Parallel()
	f := newFixture(t, false)
	taskWT := f.ensure(t)
	one := f.ensureStep(t, 1)
	two := f.ensureStep(t, 2)

	if err := f.svc.RemoveStep(t.Context(), f.task.ID, 1); err != nil {
		t.Fatalf("RemoveStep(1) = %v, want nil", err)
	}
	if exists(t, one.Path) || branchExists(t, f.repo.Path, one.Branch) {
		t.Error("place of step 1 or its branch is still there, want both gone")
	}
	if !exists(t, two.Path) || !branchExists(t, f.repo.Path, two.Branch) {
		t.Error("place of step 2 or its branch is gone, want both kept")
	}
	if !exists(t, taskWT.Path) {
		t.Error("worktree of the task is gone, want it kept")
	}
	if got := f.svc.Steps(f.task.ID); len(got) != 1 || got[0].Step != 2 {
		t.Errorf("Steps() = %+v, want only step 2", got)
	}
	if err := f.svc.RemoveStep(t.Context(), f.task.ID, 1); err != nil {
		t.Errorf("RemoveStep(1) again = %v, want nil for a step with no place", err)
	}
}

func TestIntegrateFastForwardsATaskThatDidNotMove(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	gittest.Commit(t, f.place.Path, "step.txt", "step\n", "Step work")
	want := headOf(t, f.place.Path, "HEAD")

	got := f.integrate(t)

	if got != want {
		t.Errorf("Integrate() = %s, want the commit of the step %s", got, want)
	}
	if tip := headOf(t, f.repo.Path, "refs/heads/"+taskName); tip != want {
		t.Errorf("branch of the task = %s, want %s", tip, want)
	}
	if read(t, filepath.Join(f.taskWT.Path, "step.txt")) != "step\n" {
		t.Error("step.txt is not in the worktree of the task, want the files moved with the branch")
	}
	if ran := strings.Join(f.git.since(0), "\n"); strings.Contains(ran, "rebase --quiet") {
		t.Errorf("git ran a rebase, want a plain fast-forward:\n%s", ran)
	}
}

func TestIntegrateRebasesOntoATaskThatMoved(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	gittest.Commit(t, f.place.Path, "step.txt", "step\n", "Step work")
	gittest.Commit(t, f.taskWT.Path, "task.txt", "task\n", "Another step")
	tip := headOf(t, f.taskWT.Path, "HEAD")

	got := f.integrate(t)

	if parent := headOf(t, f.repo.Path, got+"~1"); parent != tip {
		t.Errorf("parent of the integrated commit = %s, want the old tip %s", parent, tip)
	}
	if now := headOf(t, f.repo.Path, "refs/heads/"+taskName); now != got {
		t.Errorf("branch of the task = %s, want %s", now, got)
	}
	if subject := gittest.Run(t, f.repo.Path, "log", "-1", "--format=%s", got); subject != "Step work" {
		t.Errorf("subject = %q, want the message of the step kept", subject)
	}
	for _, file := range []string{"step.txt", "task.txt"} {
		if !exists(t, filepath.Join(f.taskWT.Path, file)) {
			t.Errorf("%s is not in the worktree of the task, want it", file)
		}
	}
}

func TestIntegrateReportsAConflictAndLeavesThePlaceAsItWas(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	stepCommit := f.conflicting(t)
	tip := headOf(t, f.taskWT.Path, "HEAD")

	_, err := f.svc.Integrate(t.Context(), f.taskWT, f.place, f.start)

	if !errors.Is(err, worktree.ErrConflict) {
		t.Fatalf("Integrate() = %v, want ErrConflict", err)
	}
	if got := headOf(t, f.place.Path, "HEAD"); got != stepCommit {
		t.Errorf("HEAD of the place = %s, want the commit of the step %s", got, stepCommit)
	}
	if !f.status(t, f.place).Clean() {
		t.Error("place is not clean, want the rebase aborted")
	}
	if got := headOf(t, f.repo.Path, "refs/heads/"+taskName); got != tip {
		t.Errorf("branch of the task = %s, want it untouched at %s", got, tip)
	}
}

func TestIntegrateAbortsARebaseLeftUnderWay(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	f.conflicting(t)
	tip := headOf(t, f.taskWT.Path, "HEAD")
	// An app that closed in the middle of a rebase left it under way.
	if _, err := os.Stat(f.place.Path); err != nil {
		t.Fatalf("Stat = %v, want the place there", err)
	}
	if out, err := runGit(t, f.place.Path, "rebase", "--onto", tip, f.start); err == nil {
		t.Fatalf("rebase = nil, want a conflict: %s", out)
	}

	_, err := f.svc.Integrate(t.Context(), f.taskWT, f.place, f.start)

	if !errors.Is(err, worktree.ErrConflict) {
		t.Fatalf("Integrate() = %v, want ErrConflict, not the error of a rebase already under way", err)
	}
}

func TestIntegrateAnswersWithTheCommitWhenTheFastForwardAlreadyHappened(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	gittest.Commit(t, f.place.Path, "step.txt", "step\n", "Step work")
	want := f.integrate(t)
	commands := f.git.count()

	got := f.integrate(t)

	if got != want {
		t.Errorf("Integrate() again = %s, want %s", got, want)
	}
	for _, line := range f.git.since(commands) {
		if strings.HasPrefix(line, "rebase ") || strings.HasPrefix(line, "merge ") {
			t.Errorf("git ran %q, want only reads for a commit already on the branch", line)
		}
	}
}

func TestIntegrateFailsWhenTheWorktreeOfTheTaskIsDirtyInTheWay(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	gittest.Commit(t, f.place.Path, "step.txt", "step\n", "Step work")
	write(t, f.taskWT.Path, "step.txt", "the user was here\n")

	_, err := f.svc.Integrate(t.Context(), f.taskWT, f.place, f.start)

	if err == nil || errors.Is(err, worktree.ErrConflict) {
		t.Fatalf("Integrate() = %v, want git's error and no ErrConflict", err)
	}
	if got := headOf(t, f.repo.Path, "refs/heads/"+taskName); got != f.start {
		t.Errorf("branch of the task = %s, want it left at %s", got, f.start)
	}
}

func TestApplyConflictLeavesTheWorkOfTheStepUncommittedWithMarkers(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	stepCommit := f.conflicting(t)
	tip := headOf(t, f.taskWT.Path, "HEAD")

	files, err := f.svc.ApplyConflict(t.Context(), f.place, tip, f.start, stepCommit)
	if err != nil {
		t.Fatalf("ApplyConflict() = %v, want nil", err)
	}
	if want := []string{"shared.txt"}; !slices.Equal(files, want) {
		t.Errorf("ApplyConflict() = %q, want %q", files, want)
	}
	if got := headOf(t, f.place.Path, "HEAD"); got != tip {
		t.Errorf("HEAD of the place = %s, want the tip of the task %s", got, tip)
	}
	if !strings.Contains(read(t, filepath.Join(f.place.Path, "shared.txt")), "<<<<<<<") {
		t.Error("shared.txt has no conflict marker, want the markers left for the implementer")
	}
	if got := f.status(t, f.place).Unmerged(); !slices.Equal(got, []string{"shared.txt"}) {
		t.Errorf("unmerged = %q, want shared.txt", got)
	}
}

func TestApplyConflictCarriesTheWorkOverWhenThereIsNoConflict(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	gittest.Commit(t, f.place.Path, "step.txt", "step\n", "Step work")
	stepCommit := headOf(t, f.place.Path, "HEAD")
	gittest.Commit(t, f.taskWT.Path, "task.txt", "task\n", "Another step")
	tip := headOf(t, f.taskWT.Path, "HEAD")

	files, err := f.svc.ApplyConflict(t.Context(), f.place, tip, f.start, stepCommit)

	if err != nil || len(files) != 0 {
		t.Fatalf("ApplyConflict() = %q, %v, want no path and nil", files, err)
	}
	if got := headOf(t, f.place.Path, "HEAD"); got != tip {
		t.Errorf("HEAD of the place = %s, want %s", got, tip)
	}
	if read(t, filepath.Join(f.place.Path, "step.txt")) != "step\n" {
		t.Error("step.txt is missing in the place, want the work of the step applied")
	}
	left, err := f.svc.ConflictsLeft(t.Context(), f.place, []string{"step.txt"})
	if err != nil || len(left) != 0 {
		t.Errorf("ConflictsLeft() = %q, %v, want none and nil", left, err)
	}
}

func TestApplyConflictFailsWhenThePatchCannotBeCut(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	gittest.Commit(t, f.place.Path, "step.txt", "step\n", "Step work")
	stepCommit := headOf(t, f.place.Path, "HEAD")
	tip := headOf(t, f.taskWT.Path, "HEAD")

	// The base the patch is cut from does not exist, so the diff itself fails.
	_, err := f.svc.ApplyConflict(t.Context(), f.place, tip, "0000000000000000000000000000000000000000", stepCommit)

	if err == nil {
		t.Fatal("ApplyConflict() = nil, want git's error")
	}
}

func TestApplyConflictRestoresTheCommitWhenTheApplyFailsWithoutAConflict(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	// The step edits a file the tip of the task does not have, so the patch
	// has nothing to merge with.
	gittest.Commit(t, f.taskWT.Path, "gone.txt", "one\n", "Add gone")
	base := headOf(t, f.taskWT.Path, "HEAD")
	gittest.Run(t, f.place.Path, "merge", "--ff-only", base)
	gittest.Commit(t, f.place.Path, "gone.txt", "two\n", "Edit gone")
	stepCommit := headOf(t, f.place.Path, "HEAD")
	gittest.Run(t, f.taskWT.Path, "rm", "-q", "gone.txt")
	gittest.Run(t, f.taskWT.Path, "commit", "-q", "-m", "Remove gone")
	gittest.Run(t, f.taskWT.Path, "commit", "-q", "--allow-empty", "-m", "Move on")
	tip := headOf(t, f.taskWT.Path, "HEAD")

	files, err := f.svc.ApplyConflict(t.Context(), f.place, tip, base, stepCommit)

	if err == nil || len(files) != 0 {
		t.Fatalf("ApplyConflict() = %q, %v, want no path and git's error", files, err)
	}
	if got := headOf(t, f.place.Path, "HEAD"); got != stepCommit {
		t.Errorf("HEAD of the place = %s, want it back at the commit of the step %s", got, stepCommit)
	}
	if !f.status(t, f.place).Clean() {
		t.Error("place is not clean, want the commit of the step as it was")
	}
}

func TestConflictsLeftReportsUnmergedEntriesAndLeftoverMarkers(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	stepCommit := f.conflicting(t)
	tip := headOf(t, f.taskWT.Path, "HEAD")
	files, err := f.svc.ApplyConflict(t.Context(), f.place, tip, f.start, stepCommit)
	if err != nil {
		t.Fatalf("ApplyConflict() = %v, want nil", err)
	}

	left, err := f.svc.ConflictsLeft(t.Context(), f.place, files)
	if err != nil || !slices.Equal(left, []string{"shared.txt"}) {
		t.Fatalf("ConflictsLeft() with an unmerged entry = %q, %v, want shared.txt", left, err)
	}

	// git add clears the unmerged entry, but a marker left in the file does not
	// pass.
	gittest.Run(t, f.place.Path, "add", "shared.txt")
	left, err = f.svc.ConflictsLeft(t.Context(), f.place, files)
	if err != nil || !slices.Equal(left, []string{"shared.txt"}) {
		t.Fatalf("ConflictsLeft() with a leftover marker = %q, %v, want shared.txt", left, err)
	}

	write(t, f.place.Path, "shared.txt", "resolved\n")
	gittest.Run(t, f.place.Path, "add", "shared.txt")
	left, err = f.svc.ConflictsLeft(t.Context(), f.place, files)
	if err != nil || len(left) != 0 {
		t.Errorf("ConflictsLeft() once resolved = %q, %v, want none and nil", left, err)
	}
}

func TestUnstageTakesTheResolutionOutOfTheIndexKeepingTheFiles(t *testing.T) {
	t.Parallel()
	f := newStepFixture(t)
	stepCommit := f.conflicting(t)
	tip := headOf(t, f.taskWT.Path, "HEAD")
	if _, err := f.svc.ApplyConflict(t.Context(), f.place, tip, f.start, stepCommit); err != nil {
		t.Fatalf("ApplyConflict() = %v, want nil", err)
	}
	write(t, f.place.Path, "shared.txt", "resolved\n")
	gittest.Run(t, f.place.Path, "add", "shared.txt")

	if err := f.svc.Unstage(t.Context(), f.place); err != nil {
		t.Fatalf("Unstage() = %v, want nil", err)
	}

	status := f.status(t, f.place)
	if want := []string{" M shared.txt"}; !slices.Equal(status.Lines(), want) {
		t.Errorf("status = %q, want %q", status.Lines(), want)
	}
	if read(t, filepath.Join(f.place.Path, "shared.txt")) != "resolved\n" {
		t.Error("shared.txt lost the resolution, want the file kept")
	}
}

func TestRemoveTakesDownThePlacesBeforeTheWorktreeOfTheItem(t *testing.T) {
	t.Parallel()
	f := newFixture(t, false)
	taskWT := f.ensure(t)
	one := f.ensureStep(t, 1)
	two := f.ensureStep(t, 2)

	if err := f.svc.Remove(t.Context(), f.task.ID); err != nil {
		t.Fatalf("Remove() = %v, want nil", err)
	}

	for _, wt := range []worktree.Worktree{one, two, taskWT} {
		if exists(t, wt.Path) || branchExists(t, f.repo.Path, wt.Branch) {
			t.Errorf("%s or its branch is still there, want both gone", wt.Path)
		}
	}
	if rows := f.store.all(); len(rows) != 0 {
		t.Errorf("store has %d rows, want none", len(rows))
	}
}

func TestCloseRemovesThePlacesThatAreLeft(t *testing.T) {
	t.Parallel()
	f := newFixture(t, false)
	taskWT := f.ensure(t)
	place := f.ensureStep(t, 3)

	result := f.svc.Close(t.Context(), taskWT, "main", worktree.DeleteBranch)

	if result.Worktree.Outcome != task.OutcomeDone || result.Branch.Outcome != task.OutcomeDone {
		t.Errorf("Close() = %+v, want the worktree and the branch of the task done", result)
	}
	if exists(t, place.Path) || branchExists(t, f.repo.Path, place.Branch) {
		t.Error("place or its branch is still there, want both gone")
	}
	if rows := f.store.all(); len(rows) != 0 {
		t.Errorf("store has %d rows, want none", len(rows))
	}
}
