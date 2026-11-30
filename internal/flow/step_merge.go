package flow

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/git"
	"github.com/guilhermt/myspec/internal/review"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
	"github.com/guilhermt/myspec/internal/worktree"
)

// integrateStep brings the commit a step produced onto the branch of the task,
// and then completes the step. A step that runs in the worktree of the task
// needs no bringing: its commit is already there. A commit that conflicts with
// the branch begins a conflict, which the implementer of the step resolves;
// any other failure is the divergence merge_failed. head is the commit the
// place is on. The caller holds the lock of the task.
func (s *Service) integrateStep(
	ctx context.Context, t task.Task, plan task.Plan, step task.Step, place worktree.Worktree,
	run task.StepRun, head string,
) {
	number := step.Number
	if s.slotHasKind(t.ID, stepSlot(number), divergence.KindMergeFailed) && !s.wantsRetryMerge(t.ID, number) {
		return
	}
	s.clearRetryMerge(t.ID, number)

	if !ownPlace(place) {
		s.completeStep(ctx, t, plan, step, place, head)
		return
	}
	stage := session.StepStage(number)
	taskWT, ok := s.worktrees.Get(t.ID)
	if !ok {
		s.diverge(ctx, t, stage, divergence.KindMergeFailed, divergence.Facts{
			Commit: task.ShortSHA(head), Reason: "the worktree of the task is missing",
		})
		return
	}
	sha, err := s.worktrees.Integrate(ctx, taskWT, place, run.StartCommit)
	if errors.Is(err, worktree.ErrConflict) {
		s.beginConflict(ctx, t, step, place, taskWT, run, head)
		return
	}
	if err != nil {
		s.log.Warn("step merge failed", "task", t.ID, "step", number, "error", err)
		s.diverge(ctx, t, stage, divergence.KindMergeFailed, divergence.Facts{
			Branch: taskWT.Branch, Commit: task.ShortSHA(head), Reason: err.Error(),
		})
		return
	}
	s.completeStep(ctx, t, plan, step, place, sha)
}

// slotHasKind says whether a slot has a divergence of one of the kinds open.
func (s *Service) slotHasKind(id, slot string, kinds ...divergence.Kind) bool {
	d, ok := s.divergenceOfSlot(id, slot)
	if !ok {
		return false
	}
	for _, kind := range kinds {
		if d.Kind == kind {
			return true
		}
	}
	return false
}

// wantsRetryMerge says whether the user asked for the entry of a step to be tried
// again. It does not spend the request: clearRetryMerge does, once the entry is
// tried.
func (s *Service) wantsRetryMerge(id string, number int) bool {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	return l.retryMerge[number]
}

// clearRetryMerge spends the request to try the entry of a step again.
func (s *Service) clearRetryMerge(id string, number int) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	delete(l.retryMerge, number)
}

// setRetryMerge lets the next evaluation try again the entry of a step whose
// commit git refused to bring onto the branch of the task.
func (s *Service) setRetryMerge(id string, number int) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	l.retryMerge[number] = true
}

// completeStep records the commit a step produced, which is on the branch of
// the task by now, closes its session, removes its place and starts the steps
// the commit released. A task whose steps are all committed moves on to the PR
// stage. Any commit past the one the step started on completes it, the one the
// user allowed in a deviation included, and ends the divergence the step had.
func (s *Service) completeStep(
	ctx context.Context, t task.Task, plan task.Plan, step task.Step, place worktree.Worktree, sha string,
) {
	number := step.Number
	if err := s.clearSlot(ctx, t.ID, stepSlot(number)); err != nil {
		s.log.Error("clear divergence failed", "task", t.ID, "step", number, "error", err)
		return
	}
	taskWT, hasTaskWT := s.worktrees.Get(t.ID)
	if !hasTaskWT {
		taskWT = place
	}
	commit, err := s.worktrees.Commit(ctx, taskWT, sha)
	if err != nil {
		// The commit is a fact of the branch; its subject is a nicety.
		s.log.Warn("read commit failed", "task", t.ID, "step", number, "error", err)
		commit = git.Commit{SHA: sha}
	}
	if _, err := s.tasks.SetStepCommitted(ctx, t.ID, number, commit.SHA, commit.Subject, commit.CommittedAt); err != nil {
		s.log.Error("record committed step failed", "task", t.ID, "step", number, "error", err)
		return
	}
	s.sessions.MarkCommitted(ctx, stepKey(t.ID, number), task.ShortSHA(commit.SHA), commit.Subject, false, 0)
	s.review.Forget(review.Key{Item: t.ID, Step: number})
	if err := s.sessions.Close(ctx, stepKey(t.ID, number)); err != nil {
		s.log.Error("close step session failed", "task", t.ID, "step", number, "error", err)
	}
	if err := s.sessions.Close(ctx, stepReviewKey(t.ID, number)); err != nil {
		s.log.Error("close step review session failed", "task", t.ID, "step", number, "error", err)
	}
	if ownPlace(place) {
		if err := s.worktrees.RemoveStep(ctx, t.ID, number); err != nil {
			// The commit is on the branch of the task: nothing is undone. Closing
			// the task and deleting it try again.
			s.log.Warn("step worktree not removed", "task", t.ID, "step", number, "path", place.Path, "error", err)
		}
	}

	runs := s.tasks.StepRuns(t.ID)
	if allStepsDone(plan, runs) {
		s.log.Info("implementation complete", "task", t.ID, "steps", len(plan.Steps))
		// The pause belongs to the implementation.
		if _, err := s.tasks.SetPaused(ctx, t.ID, time.Time{}); err != nil {
			s.log.Error("clear the pause failed", "task", t.ID, "error", err)
		}
		if err := s.beginPR(ctx, t); err != nil {
			s.log.Error("begin pr stage failed", "task", t.ID, "error", err)
		}
		return
	}
	if current, ok := s.tasks.Get(t.ID); ok {
		t = current
	}
	if err := s.startReleased(ctx, t); err != nil {
		s.log.Error("start released steps failed", "task", t.ID, "error", err)
	}
}

// beginConflict starts the conflict of a step whose commit does not go onto the
// branch of the task: the conflict is recorded first, so that an app that closes
// in the middle picks it up again, and then the place is put in the state of the
// conflict. head is the commit of the step, taskWT the worktree of the task.
func (s *Service) beginConflict(
	ctx context.Context, t task.Task, step task.Step, place, taskWT worktree.Worktree, run task.StepRun, head string,
) {
	number := step.Number
	tip, err := s.worktrees.Commit(ctx, taskWT, "refs/heads/"+taskWT.Branch)
	if err != nil {
		s.log.Warn("read the branch of the task failed", "task", t.ID, "step", number, "error", err)
		s.diverge(ctx, t, session.StepStage(number), divergence.KindMergeFailed, divergence.Facts{
			Branch: taskWT.Branch, Commit: task.ShortSHA(head), Reason: err.Error(),
		})
		return
	}
	conflict := task.StepConflict{Commit: head, Base: run.StartCommit, Start: tip.SHA}
	updated, err := s.tasks.SetStepConflict(ctx, t.ID, number, conflict)
	if err != nil {
		s.log.Error("record step conflict failed", "task", t.ID, "step", number, "error", err)
		return
	}
	if err := s.clearSlot(ctx, t.ID, stepSlot(number), divergence.KindMergeFailed); err != nil {
		s.log.Error("clear divergence failed", "task", t.ID, "step", number, "error", err)
	}
	s.log.Info("step conflicted", "task", t.ID, "step", number, "commit", task.ShortSHA(head), "onto", task.ShortSHA(tip.SHA))
	s.setUpConflict(ctx, t, step, place, updated)
}

// setUpConflict puts the place of a conflicted step on the current branch of the
// task with the work of the step applied again and uncommitted, and asks the
// implementer to resolve it. The evaluation also calls it for a conflict the app
// recorded and closed before it was set up. The caller holds the lock of the
// task.
func (s *Service) setUpConflict(
	ctx context.Context, t task.Task, step task.Step, place worktree.Worktree, run task.StepRun,
) {
	number := step.Number
	files, err := s.worktrees.ApplyConflict(ctx, place, run.StartCommit, run.ConflictBase, run.ConflictCommit)
	if err != nil {
		s.log.Warn("step conflict not applied", "task", t.ID, "step", number, "error", err)
		s.diverge(ctx, t, session.StepStage(number), divergence.KindMergeFailed, divergence.Facts{
			Branch: s.taskBranch(t.ID), Commit: task.ShortSHA(run.ConflictCommit), Reason: err.Error(),
		})
		return
	}
	if err = s.clearSlot(ctx, t.ID, stepSlot(number), divergence.KindMergeFailed); err != nil {
		s.log.Error("clear divergence failed", "task", t.ID, "step", number, "error", err)
		return
	}
	if len(files) == 0 {
		// The work went in cleanly: there is nothing to resolve.
		s.resolveConflict(ctx, t, step, place, run)
		return
	}
	updated, err := s.tasks.SetStepConflictFiles(ctx, t.ID, number, files)
	if err != nil {
		s.log.Error("record step conflict files failed", "task", t.ID, "step", number, "error", err)
		return
	}
	s.sessions.MarkConflict(ctx, stepKey(t.ID, number), files)
	if !t.Paused() {
		s.askConflict(ctx, t, step, updated.ConflictFiles)
	}
}

// taskBranch is the branch of the worktree of the task, "" when there is none.
func (s *Service) taskBranch(id string) string {
	if tw, ok := s.worktrees.Get(id); ok {
		return tw.Branch
	}
	return ""
}

// askConflict asks the implementer of a step to resolve its conflict. A paused
// session is resumed first, as the commit does. A message that does not go is
// left to the next evaluation, because the conflict is not recorded as asked.
// The caller holds the lock of the task.
func (s *Service) askConflict(ctx context.Context, t task.Task, step task.Step, files []string) {
	number := step.Number
	key := stepKey(t.ID, number)
	if sum, open := s.sessions.Summary(key); open && sum.Status == session.StatusPaused {
		if err := s.sessions.Resume(ctx, key); err != nil {
			s.log.Warn("resume step session failed", "task", t.ID, "step", number, "error", err)
			return
		}
	}
	message := session.AppMessage{
		Kind: session.AppConflict, Count: len(files), Text: conflictMessage(s.taskBranch(t.ID), files),
	}
	if err := s.sessions.SendFromApp(ctx, key, message); err != nil {
		s.log.Warn("ask step conflict failed", "task", t.ID, "step", number, "error", err)
		return
	}
	if _, err := s.tasks.SetStepConflictAsked(ctx, t.ID, number, true); err != nil {
		s.log.Error("record step conflict asked failed", "task", t.ID, "step", number, "error", err)
		return
	}
	s.log.Info("step conflict asked", "task", t.ID, "step", number, "files", len(files))
}

// evaluateConflict looks at a conflicted step whose implementer rests: it asks
// for the resolution when the app has not, and otherwise reads the place, which
// is resolved when no file is in conflict any more. The caller holds the lock of
// the task.
func (s *Service) evaluateConflict(
	ctx context.Context, t task.Task, step task.Step, place worktree.Worktree, run task.StepRun,
) {
	number := step.Number
	if !run.ConflictAsked {
		switch {
		case len(run.ConflictFiles) == 0:
			// The app closed before the work was applied. A failed application
			// waits for the user, as any other failure to bring the work in.
			if s.slotHasKind(t.ID, stepSlot(number), divergence.KindMergeFailed) && !s.wantsRetryMerge(t.ID, number) {
				return
			}
			s.clearRetryMerge(t.ID, number)
			s.setUpConflict(ctx, t, step, place, run)
		case !t.Paused():
			s.askConflict(ctx, t, step, run.ConflictFiles)
		}
		return
	}
	if d, open := s.divergenceOfSlot(t.ID, stepSlot(number)); open && d.Kind != divergence.KindConflictUnresolved {
		return
	}
	left, err := s.worktrees.ConflictsLeft(ctx, place, run.ConflictFiles)
	if err != nil {
		s.log.Warn("read step conflicts failed", "task", t.ID, "step", number, "error", err)
		return
	}
	if len(left) == 0 {
		s.resolveConflict(ctx, t, step, place, run)
		return
	}
	s.diverge(ctx, t, session.StepStage(number), divergence.KindConflictUnresolved, divergence.Facts{
		Branch: place.Branch, Files: len(left), Conflicts: left,
	})
}

// resolveConflict takes a step out of its conflict: what the implementer
// resolved is no longer staged, and the step goes back to started, so that it is
// reviewed again, by the agent with a pass over the resolution, or by the user.
// The caller holds the lock of the task.
func (s *Service) resolveConflict(
	ctx context.Context, t task.Task, step task.Step, place worktree.Worktree, run task.StepRun,
) {
	number := step.Number
	if err := s.worktrees.Unstage(ctx, place); err != nil {
		s.log.Warn("unstage step conflict failed", "task", t.ID, "step", number, "error", err)
		return
	}
	if err := s.clearSlot(ctx, t.ID, stepSlot(number), divergence.KindConflictUnresolved); err != nil {
		s.log.Error("clear divergence failed", "task", t.ID, "step", number, "error", err)
		return
	}
	if _, err := s.tasks.SetStepResolved(ctx, t.ID, number, agentReviewed(t, number, run)); err != nil {
		s.log.Error("record resolved step failed", "task", t.ID, "step", number, "error", err)
		return
	}
	s.sessions.MarkConflictResolved(ctx, stepKey(t.ID, number), len(run.ConflictFiles))
	s.log.Info("step conflict resolved", "task", t.ID, "step", number, "files", len(run.ConflictFiles))
}

// conflictMessage asks the implementer of a step to resolve the conflict its
// work has with the branch of the task.
func conflictMessage(branch string, files []string) string {
	var list strings.Builder
	for _, file := range files {
		list.WriteString("- `" + file + "`\n")
	}
	return fmt.Sprintf("The branch of the task, `%s`, moved on while this step ran, and the work of this step "+
		"conflicts with it. MySpec put this worktree on the current branch of the task and applied the work of "+
		"the step again, uncommitted. These files are in conflict:\n\n%s\n"+
		"Resolve every conflict so that the step does what it set out to do on top of what the branch has now: "+
		"edit each file until no conflict marker is left, then mark it resolved with `git add <file>`. Run the "+
		"checks of what you touched. Do not commit, do not run `git rebase`, `git cherry-pick`, `git merge` or "+
		"`git reset`: once the conflict is resolved, the step goes through its review again and then MySpec asks "+
		"for the commit. End your response with what you did in each file.", branch, list.String())
}

// askConflictAgain asks the implementer of a step for the resolution its last
// turn left unfinished, with the paths still in conflict. A paused session is
// resumed first, and a send that fails brings the divergence back. The caller
// holds the lock of the task.
func (s *Service) askConflictAgain(ctx context.Context, d divergence.Divergence) error {
	number, _ := session.ParseStepStage(d.Stage)
	_, step, run, err := s.activeStepOf(d.ItemID, number)
	if err != nil {
		return err
	}
	if run == nil || run.Status != task.StepConflicted || !run.ConflictAsked {
		return fmt.Errorf("ask again about step %d of task %s: %w", step.Number, d.ItemID, ErrStepNotStarted)
	}
	key := stepKey(d.ItemID, step.Number)
	sum, open := s.sessions.Summary(key)
	if !open {
		return fmt.Errorf("ask again about step %d of task %s: %w", step.Number, d.ItemID, session.ErrNotFound)
	}
	if sum.Status == session.StatusPaused {
		if err := s.sessions.Resume(ctx, key); err != nil {
			return err
		}
		if sum, open = s.sessions.Summary(key); !open {
			return fmt.Errorf("ask again about step %d of task %s: %w", step.Number, d.ItemID, session.ErrNotFound)
		}
	}
	if !sum.Idle {
		return fmt.Errorf("ask again about step %d of task %s: %w", step.Number, d.ItemID, ErrStepBusy)
	}
	if err := s.clearSlot(ctx, d.ItemID, stepSlot(step.Number), divergence.KindConflictUnresolved); err != nil {
		return err
	}
	message := session.AppMessage{
		Kind: session.AppConflict, Count: len(d.Facts.Conflicts),
		Text: conflictMessage(s.taskBranch(d.ItemID), d.Facts.Conflicts),
	}
	if err := s.sessions.SendFromApp(ctx, key, message); err != nil {
		s.reopen(ctx, d)
		return err
	}
	s.log.Info("step conflict asked again", "task", d.ItemID, "step", step.Number, "files", len(d.Facts.Conflicts))
	return nil
}
