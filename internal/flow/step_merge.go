package flow

import (
	"context"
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
// needs no bringing: its commit is already there. Until the conflict has its own
// handling, a rebase that conflicts is a failure like any other: the step
// diverges with merge_failed. head is the commit the place is on. The caller
// holds the lock of the task.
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
