package flow

import (
	"context"
	"fmt"
	"time"

	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
)

// PauseSteps pauses a task in implementation: every session of its active
// steps stops, and no step starts until ResumeSteps.
func (s *Service) PauseSteps(ctx context.Context, id string) error {
	// A preparation holds the lock of the task from start to end, so it is
	// cancelled before the lock is taken. A cancelled preparation leaves its
	// step preparing, and ResumeSteps prepares it again.
	s.abortPreparations(id)

	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, err := s.implementingTask(id)
	if err != nil {
		return err
	}
	if t.Paused() {
		return fmt.Errorf("pause task %s: %w", id, ErrPaused)
	}
	if _, err := s.tasks.SetPaused(ctx, id, time.Now().UTC()); err != nil {
		return err
	}
	for _, key := range s.activeSessions(id) {
		sum, open := s.sessions.Summary(key)
		if !open || sum.Status == session.StatusPaused || sum.Status == session.StatusError {
			continue
		}
		if err := s.sessions.Pause(ctx, key); err != nil {
			s.log.Warn("pause step session failed", "task", id, "stage", key.Stage, "error", err)
		}
	}
	s.log.Info("steps paused", "task", id)
	return nil
}

// ResumeSteps resumes a paused task in implementation: the sessions of its
// active steps resume, and the steps its dependencies released start.
func (s *Service) ResumeSteps(ctx context.Context, id string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, err := s.implementingTask(id)
	if err != nil {
		return err
	}
	if !t.Paused() {
		return fmt.Errorf("resume task %s: %w", id, ErrNotPaused)
	}
	resumed, err := s.tasks.SetPaused(ctx, id, time.Time{})
	if err != nil {
		return err
	}
	for _, key := range s.activeSessions(id) {
		if sum, open := s.sessions.Summary(key); !open || sum.Status != session.StatusPaused {
			continue
		}
		if err := s.sessions.Resume(ctx, key); err != nil {
			s.log.Warn("resume step session failed", "task", id, "stage", key.Stage, "error", err)
		}
	}
	for _, run := range s.tasks.StepRuns(id) {
		if run.Status == task.StepPreparing {
			s.spawnPrepare(id, run.Number, prepareOptions{})
		}
	}
	if err := s.startReleased(ctx, resumed); err != nil {
		s.log.Error("start released steps failed", "task", id, "error", err)
	}
	s.log.Info("steps resumed", "task", id)
	s.Check(id)
	return nil
}

// implementingTask is a task in implementation, or the reason it is not one.
func (s *Service) implementingTask(id string) (task.Task, error) {
	t, ok := s.tasks.Get(id)
	if !ok {
		return task.Task{}, fmt.Errorf("task %s: %w", id, task.ErrNotFound)
	}
	if t.Stage != task.StageImplementation {
		return task.Task{}, fmt.Errorf("task %s in %s: %w", id, t.Stage, ErrNotImplementing)
	}
	return t, nil
}

// activeSessions are the keys of the conversations of the active steps of a
// task, each step's implementer and its reviewer.
func (s *Service) activeSessions(id string) []session.Key {
	var keys []session.Key
	for _, run := range s.tasks.StepRuns(id) {
		if !run.Active() {
			continue
		}
		keys = append(keys, stepKey(id, run.Number), stepReviewKey(id, run.Number))
	}
	return keys
}
