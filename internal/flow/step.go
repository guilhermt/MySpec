package flow

import (
	"context"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/git"
	"github.com/guilhermt/myspec/internal/models"
	"github.com/guilhermt/myspec/internal/prompts"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/review"
	"github.com/guilhermt/myspec/internal/reviewmode"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
	"github.com/guilhermt/myspec/internal/worktree"
)

// StepStatus is what the interface shows about a step.
type StepStatus string

// The states a step of a plan is shown in.
const (
	StepNotStarted       StepStatus = "not_started"
	StepPreparing        StepStatus = "preparing"
	StepBlocked          StepStatus = "blocked"
	StepImplementing     StepStatus = "implementing"
	StepAgentReview      StepStatus = "agent_review"      // a pass of the agent review is under way
	StepAddressingReview StepStatus = "addressing_review" // the implementer addresses a report of the agent review
	StepAwaitingReview   StepStatus = "awaiting_review"   // idle, nothing staged yet
	StepInReview         StepStatus = "in_review"         // something staged, something left
	StepReadyToApprove   StepStatus = "ready_to_approve"  // nothing left outside the index
	StepNothingToCommit  StepStatus = "nothing_to_commit" // the worktree has no change at all
	StepReviewFailed     StepStatus = "review_failed"     // the worktree could not be read
	StepCommitting       StepStatus = "committing"
	StepDiverged         StepStatus = "diverged" // the agent left the step otherwise than the app expected
	StepDone             StepStatus = "done"
)

// Phase is what the preparation of a step is doing.
type Phase string

// The phases of a preparation, in order.
const (
	PhaseFetching Phase = "fetching"
	PhaseCreating Phase = "creating"
	PhaseChecking Phase = "checking"
)

// StepState is a step of the plan with everything the app knows about it.
type StepState struct {
	Step         task.Step
	Status       StepStatus
	Phase        Phase            // preparing only
	Block        *task.StepBlock  // blocked only
	WorktreePath string           // "" until the worktree of the task exists
	Review       *review.Snapshot // the review states and committing only

	Choice   models.Choice // the model and effort the step runs with, or will run with
	Adjusted bool          // not started, with a choice of its own instead of the one of implementation

	// ReviewMode is who reviews the step: the mode it will start with, or the
	// one it is reviewed with, which is Manual once the review went back to
	// the user.
	ReviewMode   reviewmode.Mode
	ModeAdjusted bool                // not started, with a mode of its own instead of the one of the task
	Fallback     task.ReviewFallback // why a step that started under the agent review is reviewed by the user
	ReviewPass   int                 // agent_review only: the pass under way
	ReviewRound  int                 // addressing_review only: the report the implementer addresses
	Reports      []task.ReviewReport // the reports of the agent review, by pass
	// ReviewerStage is the key of the conversation of the reviewer, "" while
	// the step has none open, and Reviewer is its summary.
	ReviewerStage string
	Reviewer      session.Summary

	CommitSHA     string // done only
	CommitSubject string
	CommittedAt   time.Time // done only; zero when unknown

	// Divergence is what the app expected of the step and did not find; nil for
	// none. It belongs to the current step only.
	Divergence *divergence.Divergence
}

// ModelEditable reports whether the model and effort of the step can still
// change: its session has not started.
func (st StepState) ModelEditable() bool { return st.Status == StepNotStarted }

// ModeEditable reports whether the review mode of the step can still change:
// its session has not started.
func (st StepState) ModeEditable() bool { return st.Status == StepNotStarted }

// The ways the flow refuses to act on a step.
var (
	ErrNotImplementing = errors.New("flow: task is not implementing")
	ErrNoStep          = errors.New("flow: task has no step to run")
	ErrStepNotBlocked  = errors.New("flow: step is not blocked")
	ErrStepNotDirty    = errors.New("flow: step is not blocked by a dirty worktree")
	ErrStepNotStarted  = errors.New("flow: step has not started")
	ErrNoWorktree      = errors.New("flow: the worktree of the step does not exist yet")
	ErrStepNotReady    = errors.New("flow: the review is not finished")
	ErrStepBusy        = errors.New("flow: the agent is still working")
)

// prepareOptions say how a step is (re)started.
type prepareOptions struct {
	clean     bool // discard every change of the worktree before checking it
	restarted bool // the step is started over, not reached for the first time
}

// Steps is every step of the plan of a task with its state, in order.
func (s *Service) Steps(id string) []StepState {
	t, _ := s.tasks.Get(id)
	a, _ := s.tasks.Artifacts(id)
	runs := s.tasks.StepRuns(id)
	phase := s.phaseOf(id)

	states := make([]StepState, 0, len(a.Plan.Steps))
	for _, step := range a.Plan.Steps {
		state := StepState{Step: step, Status: StepNotStarted, Reports: a.StepReports[step.Number]}
		if wt, ok := s.worktrees.Get(id); ok {
			state.WorktreePath = wt.Path
		}
		if reviewer, open := s.sessions.Summary(stepReviewKey(id, step.Number)); open {
			state.ReviewerStage, state.Reviewer = session.StepReviewStage(step.Number), reviewer
		}
		snap, read := s.review.Snapshot(review.ItemKey(id))
		if index := indexOfRun(runs, step.Number); index >= 0 {
			run := runs[index]
			state.Fallback = run.Fallback
			agent := agentReviewed(t, step.Number, run)
			switch run.Status {
			case task.StepPreparing:
				state.Status, state.Phase = StepPreparing, phase
			case task.StepBlocked:
				state.Status, state.Block = StepBlocked, run.Block
			case task.StepStarted:
				state.Status = StepImplementing
				// The progress only means something with the work stopped, so
				// it is read while the agent is not writing.
				sum, open := s.sessions.Summary(stepKey(id, step.Number))
				idle := open && sum.Idle
				switch {
				case agent:
					agentState(&state, run, idle, snap, read)
				case idle:
					state.Status = reviewStatus(snap, read)
					state.Review = reading(snap, read)
				}
			case task.StepCommitting:
				state.Status = StepCommitting
				// Nobody stages under the agent review: there is no progress to show.
				if !agent {
					state.Review = reading(snap, read)
				}
			case task.StepDone:
				state.Status = StepDone
				state.CommitSHA, state.CommitSubject, state.CommittedAt = run.CommitSHA, run.CommitSubject, run.CommittedAt
			case task.StepConflicted:
				// Nothing records a conflict yet: the commit of a step goes onto
				// the branch of the task without one.
			}
		}
		if d, diverged := s.divergenceOfSlot(id, stepSlot(step.Number)); diverged {
			state.Divergence = &d
			// The divergence shows once the implementer rests: a session that
			// works still has the floor.
			if sum, open := s.sessions.Summary(stepKey(id, step.Number)); open && sum.Idle {
				state.Status = StepDiverged
			}
		}
		state.Choice = t.Models.Step(step.Number)
		state.Adjusted = state.Status == StepNotStarted && t.Models.Adjusted(step.Number)
		state.ReviewMode = t.ReviewModes.Step(step.Number)
		if state.Fallback != "" {
			state.ReviewMode = reviewmode.Manual
		}
		state.ModeAdjusted = state.Status == StepNotStarted && t.ReviewModes.Adjusted(step.Number)
		states = append(states, state)
	}
	return states
}

// stepKey is the session of one step of a task.
func stepKey(taskID string, number int) session.Key {
	return session.Key{TaskID: taskID, Stage: session.StepStage(number)}
}

// reviewStatus turns the last reading of the worktree into the state the step
// is shown in. Without a reading the step is simply awaiting review: the
// numbers are on their way.
func reviewStatus(snap review.Snapshot, ok bool) StepStatus {
	switch {
	case !ok:
		return StepAwaitingReview
	case snap.Err != "":
		return StepReviewFailed
	case snap.Total == 0:
		return StepNothingToCommit
	case snap.Staged == 0:
		return StepAwaitingReview
	case snap.Staged < snap.Total:
		return StepInReview
	default:
		return StepReadyToApprove
	}
}

// reading is the snapshot a step state carries, nil while the worktree has not
// been read: an absent number is not a zero one.
func reading(snap review.Snapshot, ok bool) *review.Snapshot {
	if !ok {
		return nil
	}
	return &snap
}

// WorktreePath is the folder of the worktree of a task, "" while it has none.
func (s *Service) WorktreePath(id string) string {
	wt, ok := s.worktrees.Get(id)
	if !ok {
		return ""
	}
	return wt.Path
}

// firstReady is the index of the first step not done whose dependencies are
// all done. Steps that are left and all wait on one another, which only an
// invalid plan has, give the lowest-numbered one not done, so that a plan
// never passes for finished while a step is left. It is -1 when every step is
// done.
func firstReady(steps []task.Step, done func(number int) bool) int {
	if ready := task.ReadySteps(steps, done); len(ready) > 0 {
		return ready[0]
	}
	for i, step := range steps {
		if !done(step.Number) {
			return i
		}
	}
	return -1
}

// currentStep is the step of a plan that runs or runs next: the first of the
// steps task.ReadySteps finds from the steps committed so far.
func currentStep(plan task.Plan, runs []task.StepRun) (task.Step, bool) {
	index := firstReady(plan.Steps, func(number int) bool {
		i := indexOfRun(runs, number)
		return i >= 0 && runs[i].CommitSHA != ""
	})
	if index < 0 {
		return task.Step{}, false
	}
	return plan.Steps[index], true
}

// CurrentIndex is the index of the step that runs or runs next among the
// states of a plan, by the rule of firstReady over the steps that are
// done; -1 when every step is done or there are none.
func CurrentIndex(states []StepState) int {
	steps := make([]task.Step, len(states))
	for i, state := range states {
		steps[i] = state.Step
	}
	return firstReady(steps, func(number int) bool {
		return slices.ContainsFunc(states, func(state StepState) bool {
			return state.Step.Number == number && state.Status == StepDone
		})
	})
}

// beginStep records the first step of a task that has just reached
// implementation and hands it to a preparation. The caller holds the lock of
// the task, which the goroutine waits for.
func (s *Service) beginStep(ctx context.Context, t task.Task) error {
	a, err := s.tasks.Inspect(t.ID)
	if err != nil {
		return err
	}
	step, ok := currentStep(a.Plan, s.tasks.StepRuns(t.ID))
	if !ok {
		s.log.Warn("no step to run", "task", t.ID)
		return nil
	}
	if _, err := s.tasks.SetStepRun(ctx, t.ID, step.Number, task.StepPreparing, nil); err != nil {
		return err
	}
	s.spawnPrepare(t.ID, prepareOptions{})
	return nil
}

// spawnPrepare starts the preparation of the current step of a task, unless
// the flow is closed or one is already under way. The context is born here,
// before the goroutine has the lock of the task, so that a cancellation
// between the spawn and the lock reaches it too.
func (s *Service) spawnPrepare(id string, opts prepareOptions) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	if s.closed || l.preparing {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	l.preparing, l.cancel = true, cancel
	s.spawned.Go(func() { s.prepare(ctx, id, opts) })
}

// setPhase records what the preparation of a task is doing and tells the app.
func (s *Service) setPhase(id string, phase Phase) {
	l := s.lockOf(id)

	s.mu.Lock()
	l.phase = phase
	s.mu.Unlock()

	// The snapshot reads Steps, which takes the mutex this call just released.
	if s.onChange != nil {
		s.onChange(id)
	}
}

// phaseOf is what the preparation of a task is doing, "" when there is none.
func (s *Service) phaseOf(id string) Phase {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	return l.phase
}

// prepare fetches, creates and checks the worktree of the current step of a
// task and starts its session, or records what blocked it. It runs on a
// goroutine of its own, holding the lock of the task from end to end.
func (s *Service) prepare(ctx context.Context, id string, opts prepareOptions) {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	defer func() {
		s.mu.Lock()
		cancel := l.cancel
		l.preparing, l.cancel, l.phase = false, nil, ""
		s.mu.Unlock()

		if cancel != nil {
			cancel()
		}
	}()

	if ctx.Err() != nil || s.isClosed() {
		return
	}
	t, ok := s.tasks.Get(id)
	if !ok || t.Stage != task.StageImplementation {
		return
	}
	a, err := s.tasks.Inspect(id)
	if err != nil {
		s.log.Error("inspect artifacts failed", "task", id, "stage", string(t.Stage), "error", err)
		return
	}
	// Someone may have changed the state of the step while the goroutine
	// waited for the lock, and then this preparation is not the current one.
	runs := s.tasks.StepRuns(id)
	step, ok := currentStep(a.Plan, runs)
	if !ok {
		return
	}
	index := indexOfRun(runs, step.Number)
	if index < 0 || runs[index].Status != task.StepPreparing {
		return
	}

	block := func(reason task.BlockReason, detail string, files int) {
		s.setPhase(id, "")
		dbCtx, cancel := context.WithTimeout(context.Background(), evaluateTimeout)
		defer cancel()

		blocked := &task.StepBlock{Reason: reason, Detail: detail, Files: files}
		if _, setErr := s.tasks.SetStepRun(dbCtx, id, step.Number, task.StepBlocked, blocked); setErr != nil {
			s.log.Error("record blocked step failed", "task", id, "step", step.Number, "error", setErr)
			return
		}
		s.log.Warn("step blocked", "task", id, "step", step.Number, "reason", string(reason))
	}

	repo, repoErr := s.repositoryOf(t)
	if repoErr != nil {
		block(task.BlockGitFailed, repoErr.Error(), 0)
		return
	}
	// Only a worktree the app still has to create needs the clone: a folder that
	// is there goes on being used wherever the clone is. A record whose folder
	// the user deleted is discarded by Ensure, which creates it from the clone
	// again.
	if existing, exists := s.worktrees.Get(id); !exists || !folderExists(existing.Path) {
		checked, checkErr := s.repositories.Check(t.RepositoryID)
		var refusal *repository.Refusal
		if errors.As(checkErr, &refusal) {
			block(task.BlockCloneMissing, refusal.Message(), 0)
			return
		}
		if checkErr != nil {
			block(task.BlockGitFailed, checkErr.Error(), 0)
			return
		}
		repo = checked
	}

	s.setPhase(id, PhaseFetching)
	wt, err := s.worktrees.Ensure(ctx, t, repo, func(p worktree.Phase) { s.setPhase(id, Phase(p)) })
	if err != nil {
		// A cancelled preparation belongs to whoever cancelled it, and that is
		// who decides what the step becomes.
		if ctx.Err() == nil {
			block(reasonOf(err), err.Error(), 0)
		}
		return
	}
	if opts.clean {
		if cleanErr := s.worktrees.Clean(ctx, wt); cleanErr != nil {
			if ctx.Err() == nil {
				block(task.BlockGitFailed, cleanErr.Error(), 0)
			}
			return
		}
	}

	s.setPhase(id, PhaseChecking)
	status, err := s.worktrees.Status(ctx, wt)
	if err != nil {
		if ctx.Err() == nil {
			block(task.BlockGitFailed, err.Error(), 0)
		}
		return
	}
	if !status.Clean() {
		block(task.BlockDirty, strings.Join(status.Lines(), "\n"), len(status.Changes))
		return
	}

	s.setPhase(id, "")
	dbCtx, cancel := context.WithTimeout(context.Background(), evaluateTimeout)
	defer cancel()

	// The commit the worktree is on is what says later whether the step
	// produced one; the status reading above already gives it.
	if _, err := s.tasks.SetStepStarted(dbCtx, id, step.Number, status.Head); err != nil {
		s.log.Error("record started step failed", "task", id, "step", step.Number, "error", err)
		return
	}
	// The step starts with the choice it has now, which from here on is its own:
	// a later change of implementation is for the steps still to start.
	if !t.Models.Adjusted(step.Number) {
		updated, err := s.tasks.SetStepModel(dbCtx, id, step.Number, t.Models.Step(step.Number))
		if err != nil {
			s.log.Error("record the model of the step failed", "task", id, "step", step.Number, "error", err)
			return
		}
		t = updated
	}
	// The step starts with the mode it has now, which from here on is its own:
	// a later change of the mode of the task is for the steps still to start.
	if !t.ReviewModes.Adjusted(step.Number) {
		updated, err := s.tasks.SetStepReviewMode(dbCtx, id, step.Number, t.ReviewModes.Step(step.Number))
		if err != nil {
			s.log.Error("record the review mode of the step failed", "task", id, "step", step.Number, "error", err)
			return
		}
		t = updated
	}
	info := stepInfo(t, step, wt, repo)
	if err := s.sessions.Start(dbCtx, info, opts.restarted); err != nil {
		// The session records a process that fails in the conversation itself.
		s.log.Error("start step session failed", "task", id, "step", step.Number, "error", err)
	}
	s.log.Info("step started", "task", id, "step", step.Number, "worktree", wt.Path, "restarted", opts.restarted)
}

// resumeSteps picks up the steps of a task that is implementing where the app
// left them. A preparation under way holds the lock, and then there is nothing
// to resume.
func (s *Service) resumeSteps(ctx context.Context, t task.Task) {
	l := s.lockOf(t.ID)
	if !l.mu.TryLock() {
		return
	}
	defer l.mu.Unlock()

	a, err := s.tasks.Inspect(t.ID)
	if err != nil {
		s.log.Error("inspect artifacts failed", "task", t.ID, "stage", string(t.Stage), "error", err)
		return
	}
	runs := s.tasks.StepRuns(t.ID)
	step, ok := currentStep(a.Plan, runs)
	if !ok {
		return
	}
	index := indexOfRun(runs, step.Number)
	if index < 0 {
		// The app closed between the stage change and the first preparation.
		if _, err := s.tasks.SetStepRun(ctx, t.ID, step.Number, task.StepPreparing, nil); err != nil {
			s.log.Error("record preparing step failed", "task", t.ID, "step", step.Number, "error", err)
			return
		}
		s.spawnPrepare(t.ID, prepareOptions{})
		return
	}

	switch runs[index].Status {
	case task.StepPreparing:
		// A half-created worktree comes back as "path already exists".
		s.spawnPrepare(t.ID, prepareOptions{})
	case task.StepBlocked, task.StepConflicted:
	case task.StepStarted, task.StepCommitting:
		// A step left committing reopens like a started one; what to do about
		// the commit is for the evaluation that follows.
		wt, ok := s.worktrees.Get(t.ID)
		if !ok {
			s.log.Error("the worktree of a started step is missing", "task", t.ID, "step", step.Number)
			blocked := &task.StepBlock{
				Reason: task.BlockGitFailed,
				Detail: "the worktree of this step is not registered; discard the plan to start over",
			}
			if _, err := s.tasks.SetStepRun(ctx, t.ID, step.Number, task.StepBlocked, blocked); err != nil {
				s.log.Error("record blocked step failed", "task", t.ID, "step", step.Number, "error", err)
			}
			return
		}
		repo, repoErr := s.repositoryOf(t)
		if repoErr != nil {
			s.log.Error("open step session failed", "task", t.ID, "step", step.Number, "error", repoErr)
			return
		}
		if err := s.sessions.Open(ctx, stepInfo(t, step, wt, repo)); err != nil {
			s.log.Error("open step session failed", "task", t.ID, "step", step.Number, "error", err)
		}
		s.openStepReviewer(ctx, t, step, wt, runs[index], repo)
	case task.StepDone:
		// currentStep never returns a step that is already committed.
	}
}

// evaluateStep keeps the review of the current step in step with the session
// and the worktree: it watches while the numbers matter, concludes the step
// when a commit appears, and starts the next one.
func (s *Service) evaluateStep(ctx context.Context, t task.Task) {
	a, err := s.tasks.Inspect(t.ID)
	if err != nil {
		s.log.Error("inspect artifacts failed", "task", t.ID, "stage", string(t.Stage), "error", err)
		return
	}
	runs := s.tasks.StepRuns(t.ID)
	step, ok := currentStep(a.Plan, runs)
	if !ok {
		// Every step is committed: nothing left to watch.
		s.review.Forget(review.ItemKey(t.ID))
		return
	}
	index := indexOfRun(runs, step.Number)
	if index < 0 {
		// beginStep records the first one; there is nothing to watch yet.
		return
	}
	run := runs[index]
	if run.Status != task.StepStarted && run.Status != task.StepCommitting {
		// Preparing or blocked: the worktree is not the user's to review.
		s.review.Forget(review.ItemKey(t.ID))
		return
	}
	wt, ok := s.worktrees.Get(t.ID)
	if !ok {
		return
	}

	sum, open := s.sessions.Summary(stepKey(t.ID, step.Number))
	idle := open && sum.Idle
	committing := run.Status == task.StepCommitting
	s.review.Track(review.ItemKey(t.ID), wt, idle || committing)
	if !idle && !committing {
		return
	}

	snap, read := s.review.Snapshot(review.ItemKey(t.ID))
	if committing && idle {
		// The commit turn is over: decide on a reading newer than it, not on
		// one the debounce still owes.
		snap, read = s.review.Refresh(review.ItemKey(t.ID))
	}
	if !read || snap.Err != "" {
		return
	}

	if snap.Head != "" && snap.Head != run.StartCommit {
		s.completeStep(ctx, t, a.Plan, step, wt, snap.Head)
		return
	}
	if committing {
		if idle {
			s.commitMissed(ctx, t, step, wt, run, snap)
		}
		// A commit turn under way is not the loop's to act on: the report it
		// followed was already acted on.
		return
	}
	if agentReviewed(t, step.Number, run) {
		s.evaluateAgentReview(ctx, t, step, wt, run, sum, snap)
	}
}

// commitMissed gives back a step whose commit turn ended with the branch where
// it was: whatever the agent did, it did not commit. The step is the user's
// again, and the divergence says what the app asked for and what it found.
func (s *Service) commitMissed(
	ctx context.Context, t task.Task, step task.Step, wt worktree.Worktree, run task.StepRun, snap review.Snapshot,
) {
	if _, err := s.tasks.SetStepRun(ctx, t.ID, step.Number, task.StepStarted, nil); err != nil {
		s.log.Error("record started step failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	s.diverge(ctx, t, session.StepStage(step.Number), divergence.KindCommitMissing, divergence.Facts{
		Branch: wt.Branch,
		Commit: task.ShortSHA(run.StartCommit),
		Files:  snap.Total,
		All:    agentReviewed(t, step.Number, run),
	})
}

// completeStep records the commit a step produced, closes its session and
// starts the next one. A task whose steps are all committed moves on to the PR
// stage. Any commit past the one the step started on completes it, the one the
// user allowed in a deviation included, and ends the divergence the step had.
func (s *Service) completeStep(
	ctx context.Context, t task.Task, plan task.Plan, step task.Step, wt worktree.Worktree, head string,
) {
	if err := s.clearSlot(ctx, t.ID, stepSlot(step.Number)); err != nil {
		s.log.Error("clear divergence failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	commit, err := s.worktrees.Commit(ctx, wt, head)
	if err != nil {
		// The commit is a fact of the branch; its subject is a nicety.
		s.log.Warn("read commit failed", "task", t.ID, "step", step.Number, "error", err)
		commit = git.Commit{SHA: head}
	}
	if _, err := s.tasks.SetStepCommitted(ctx, t.ID, step.Number, commit.SHA, commit.Subject, commit.CommittedAt); err != nil {
		s.log.Error("record committed step failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	s.sessions.MarkCommitted(ctx, stepKey(t.ID, step.Number), task.ShortSHA(commit.SHA), commit.Subject, false, 0)
	s.review.Forget(review.ItemKey(t.ID))
	if err := s.sessions.Close(ctx, stepKey(t.ID, step.Number)); err != nil {
		s.log.Error("close step session failed", "task", t.ID, "step", step.Number, "error", err)
	}
	if err := s.sessions.Close(ctx, stepReviewKey(t.ID, step.Number)); err != nil {
		s.log.Error("close step review session failed", "task", t.ID, "step", step.Number, "error", err)
	}

	next, ok := currentStep(plan, s.tasks.StepRuns(t.ID))
	if !ok {
		s.log.Info("implementation complete", "task", t.ID, "steps", len(plan.Steps))
		if err := s.beginPR(ctx, t); err != nil {
			s.log.Error("begin pr stage failed", "task", t.ID, "error", err)
		}
		return
	}
	if _, err := s.tasks.SetStepRun(ctx, t.ID, next.Number, task.StepPreparing, nil); err != nil {
		s.log.Error("record preparing step failed", "task", t.ID, "step", next.Number, "error", err)
		return
	}
	s.spawnPrepare(t.ID, prepareOptions{})
}

// stepInfo is what the session of a step needs to know: the worktree it runs
// in, the key it is stored under and the file it is opened with.
func stepInfo(
	t task.Task, step task.Step, wt worktree.Worktree, repo repository.Repository,
) session.TaskInfo {
	return session.TaskInfo{
		ID:           t.ID,
		Name:         t.Name,
		Dir:          wt.Path,
		Branch:       wt.Branch,
		ArtifactsDir: t.ArtifactsDir,
		Stage:        session.StepStage(step.Number),
		Prompt:       prompts.StageStep,
		Step:         step.Number,
		StepPath:     t.StepPath(step),
		PRDPath:      t.PRDPath(),
		TechSpecPath: t.TechSpecPath(),
		StepsDir:     t.StepsDir(),
		OneShotPath:  oneShotPath(t),
		Repository:   repo.FullName(),
		Choice:       t.Models.Step(step.Number),
	}
}

// reasonOf is why a worktree could not be made ready.
func reasonOf(err error) task.BlockReason {
	switch {
	case errors.Is(err, worktree.ErrFetchFailed):
		return task.BlockFetchFailed
	case errors.Is(err, worktree.ErrNoBaseBranch):
		return task.BlockNoBase
	case errors.Is(err, worktree.ErrPathExists):
		return task.BlockPathExists
	case errors.Is(err, worktree.ErrBranchExists):
		return task.BlockBranchExists
	default:
		return task.BlockGitFailed
	}
}

// folderExists says whether a path is there, as Ensure asks before it uses a
// worktree it has a record of.
func folderExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// indexOfRun finds the run of a step by number.
func indexOfRun(runs []task.StepRun, number int) int {
	return slices.IndexFunc(runs, func(r task.StepRun) bool { return r.Number == number })
}

// currentStepOf is the task a user operation acts on with the step it is on,
// and the run the app recorded for it. The caller holds the lock of the task.
func (s *Service) currentStepOf(id string) (task.Task, task.Step, *task.StepRun, error) {
	t, ok := s.tasks.Get(id)
	if !ok {
		return task.Task{}, task.Step{}, nil, fmt.Errorf("step of task %s: %w", id, task.ErrNotFound)
	}
	if t.Stage != task.StageImplementation {
		return task.Task{}, task.Step{}, nil, fmt.Errorf("step of task %s in %s: %w", id, t.Stage, ErrNotImplementing)
	}
	a, err := s.tasks.Inspect(id)
	if err != nil {
		return task.Task{}, task.Step{}, nil, err
	}
	runs := s.tasks.StepRuns(id)
	step, ok := currentStep(a.Plan, runs)
	if !ok {
		return task.Task{}, task.Step{}, nil, fmt.Errorf("step of task %s: %w", id, ErrNoStep)
	}
	var run *task.StepRun
	if index := indexOfRun(runs, step.Number); index >= 0 {
		run = &runs[index]
	}
	return t, step, run, nil
}

// ApproveStep approves the review of the current step and asks the agent that
// implemented it to commit what is staged. A paused task is resumed first: the
// user should not have to think about processes to approve what they read.
func (s *Service) ApproveStep(ctx context.Context, id string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, step, run, err := s.currentStepOf(id)
	if err != nil {
		return err
	}
	if run == nil || run.Status != task.StepStarted {
		return fmt.Errorf("approve step %d of task %s: %w", step.Number, id, ErrStepNotStarted)
	}
	if agentReviewed(t, step.Number, *run) {
		return fmt.Errorf("approve step %d of task %s: %w", step.Number, id, ErrAgentReviewing)
	}
	snap, read := s.review.Snapshot(review.ItemKey(id))
	if !read || snap.Err != "" || !snap.Ready() {
		return fmt.Errorf("approve step %d of task %s: %w", step.Number, id, ErrStepNotReady)
	}

	if err := s.commitStep(ctx, t, step, false, snap.Total, true); err != nil {
		return err
	}
	s.log.Info("step approved", "task", id, "step", step.Number, "files", snap.Total)
	return nil
}

// commitStep asks the agent that implemented a step to commit, what is staged
// or every change of the worktree. A paused session is resumed first, and the
// agent has to be at rest. The step is recorded as committing before the
// prompt goes, and a send that fails gives it back, with the divergence the
// commit had. approval marks the user's approval in the conversation. The
// caller holds the lock of the task.
func (s *Service) commitStep(
	ctx context.Context, t task.Task, step task.Step, all bool, files int, approval bool,
) error {
	id := t.ID
	key := stepKey(id, step.Number)
	sum, open := s.sessions.Summary(key)
	if !open {
		return fmt.Errorf("commit step %d of task %s: %w", step.Number, id, session.ErrNotFound)
	}
	if sum.Status == session.StatusPaused {
		if resumeErr := s.sessions.Resume(ctx, key); resumeErr != nil {
			return resumeErr
		}
		sum, open = s.sessions.Summary(key)
		if !open {
			return fmt.Errorf("commit step %d of task %s: %w", step.Number, id, session.ErrNotFound)
		}
	}
	if !sum.Idle {
		return fmt.Errorf("commit step %d of task %s: %w", step.Number, id, ErrStepBusy)
	}

	vars := commitVars(t)
	vars.CommitAll = all
	message, err := s.renderPrompt(prompts.StageCommit, vars)
	if err != nil {
		return err
	}
	if _, err := s.tasks.SetStepRun(ctx, id, step.Number, task.StepCommitting, nil); err != nil {
		return err
	}
	previous, hadPrevious := s.divergenceOfSlot(id, stepSlot(step.Number))
	if err := s.clearSlot(ctx, id, stepSlot(step.Number), divergence.KindCommitMissing); err != nil {
		s.giveBackStep(ctx, id, step.Number)
		return err
	}
	if approval {
		s.sessions.MarkChangesApproved(ctx, key, files)
	}
	kind := session.AppCommit
	if all {
		kind = session.AppCommitAll
	}
	if err := s.sessions.SendFromApp(ctx, key, session.AppMessage{Text: message, Kind: kind}); err != nil {
		// The button stays where the user left it: the step is theirs again.
		s.giveBackStep(ctx, id, step.Number)
		if hadPrevious && previous.Kind == divergence.KindCommitMissing {
			s.reopen(ctx, previous)
		}
		return err
	}
	return nil
}

// giveBackStep records a step that was about to commit as started again.
func (s *Service) giveBackStep(ctx context.Context, id string, number int) {
	if _, err := s.tasks.SetStepRun(ctx, id, number, task.StepStarted, nil); err != nil {
		s.log.Error("record started step failed", "task", id, "step", number, "error", err)
	}
}

// askStepCommitAgain asks the implementer of a step for the commit its last
// commit turn did not make, as the approval of the step does. A step the user
// reviews, and whose divergence asked for the staged changes only, has to be
// ready to approve first. The caller holds the lock of the task.
func (s *Service) askStepCommitAgain(ctx context.Context, d divergence.Divergence) error {
	t, step, run, err := s.currentStepOf(d.ItemID)
	if err != nil {
		return err
	}
	if run == nil || run.Status != task.StepStarted || d.Stage != session.StepStage(step.Number) {
		return fmt.Errorf("ask again about step %d of task %s: %w", step.Number, d.ItemID, ErrStepNotStarted)
	}
	files := d.Facts.Files
	if !d.Facts.All {
		snap, read := s.review.Snapshot(review.ItemKey(d.ItemID))
		if !read || snap.Err != "" || !snap.Ready() {
			return fmt.Errorf("ask again about step %d of task %s: %w", step.Number, d.ItemID, ErrStepNotReady)
		}
		files = snap.Total
	}
	if err := s.commitStep(ctx, t, step, d.Facts.All, files, false); err != nil {
		return err
	}
	s.log.Info("step asked to commit again", "task", d.ItemID, "step", step.Number, "all", d.Facts.All)
	return nil
}

// commitVars are the placeholders the commit prompt may use.
func commitVars(t task.Task) prompts.Vars {
	return prompts.Vars{
		TaskName:     t.Name,
		ArtifactsDir: t.ArtifactsDir,
		PRDPath:      t.PRDPath(),
		TechSpecPath: t.TechSpecPath(),
		StepsDir:     t.StepsDir(),
	}
}

// RetryStep prepares a blocked step again, from the fetch on, which is what
// the user asks for after fixing whatever git complained about.
func (s *Service) RetryStep(ctx context.Context, id string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	_, step, run, err := s.currentStepOf(id)
	if err != nil {
		return err
	}
	if run == nil || run.Status != task.StepBlocked {
		return fmt.Errorf("retry step %d of task %s: %w", step.Number, id, ErrStepNotBlocked)
	}
	if _, err := s.tasks.SetStepRun(ctx, id, step.Number, task.StepPreparing, nil); err != nil {
		return err
	}
	s.log.Info("step retried", "task", id, "step", step.Number)
	s.spawnPrepare(id, prepareOptions{})
	return nil
}

// CleanAndStartStep throws away every change of the worktree of a step blocked
// by a dirty one and prepares it again. The cleaning runs on the preparation,
// so the call returns at once.
func (s *Service) CleanAndStartStep(ctx context.Context, id string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	_, step, run, err := s.currentStepOf(id)
	if err != nil {
		return err
	}
	if run == nil || run.Status != task.StepBlocked || run.Block == nil || run.Block.Reason != task.BlockDirty {
		return fmt.Errorf("clean and start step %d of task %s: %w", step.Number, id, ErrStepNotDirty)
	}
	if _, err := s.tasks.SetStepRun(ctx, id, step.Number, task.StepPreparing, nil); err != nil {
		return err
	}
	s.log.Info("step cleaned and started", "task", id, "step", step.Number)
	s.spawnPrepare(id, prepareOptions{clean: true})
	return nil
}

// DiscardStep ends the sessions of a started step, deletes the conversations of
// its implementer and of its reviewer, forgets its agent review and starts the
// step over, optionally cleaning the worktree first.
func (s *Service) DiscardStep(ctx context.Context, id string, cleanWorktree bool) error {
	s.abortPrepare(id)

	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	_, step, run, err := s.currentStepOf(id)
	if err != nil {
		return err
	}
	if run == nil || run.Status != task.StepStarted {
		return fmt.Errorf("discard step %d of task %s: %w", step.Number, id, ErrStepNotStarted)
	}
	if err := s.sessions.Discard(ctx, id, session.StepStage(step.Number), session.StepReviewStage(step.Number)); err != nil {
		return err
	}
	if err := s.tasks.ClearStepReview(ctx, id, step.Number); err != nil {
		return err
	}
	if err := s.clearSlot(ctx, id, stepSlot(step.Number)); err != nil {
		return err
	}
	if _, err := s.tasks.SetStepRun(ctx, id, step.Number, task.StepPreparing, nil); err != nil {
		return err
	}
	s.log.Info("step discarded", "task", id, "step", step.Number, "clean_worktree", cleanWorktree)
	s.spawnPrepare(id, prepareOptions{clean: cleanWorktree, restarted: true})
	return nil
}

// abortPrepare cancels the preparation of a task and the work of its PR stage,
// if there is any. It does not wait: whoever calls it takes the lock of the task
// next, and that lock is what the preparation holds until it gives up.
func (s *Service) abortPrepare(id string) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	if l.cancel != nil {
		l.cancel()
	}
	if l.pr != nil && l.pr.cancel != nil {
		l.pr.cancel()
	}
}

// tearDownSteps stops the step session, removes the worktree and the branch of
// a task and forgets its steps. It is what discarding the plan, going back and
// deleting the task have in common, and it fails whole: a worktree git cannot
// remove leaves everything as it was, with the session open again.
func (s *Service) tearDownSteps(ctx context.Context, t task.Task) error {
	// The PR sessions run inside the worktree of the task, so they go first.
	if err := s.tearDownPR(ctx, t); err != nil {
		return err
	}
	runs := s.tasks.StepRuns(t.ID)
	if len(runs) == 0 {
		return nil
	}
	s.review.Forget(review.ItemKey(t.ID))

	// The sessions of a step are stopped before the worktree they run in goes
	// away.
	stepOpen := false
	for _, run := range runs {
		_, implementer := s.sessions.Summary(stepKey(t.ID, run.Number))
		_, reviewer := s.sessions.Summary(stepReviewKey(t.ID, run.Number))
		if implementer || reviewer {
			stepOpen = true
			break
		}
	}
	if stepOpen {
		if err := s.sessions.CloseTask(ctx, t.ID); err != nil {
			return err
		}
	}

	if err := s.worktrees.Remove(ctx, t.ID); err != nil {
		// Nothing was removed, so the user is left where they were.
		if stepOpen {
			s.reopenStep(ctx, t)
		}
		return err
	}

	if err := s.sessions.Discard(ctx, t.ID, stepStages(runs)...); err != nil {
		return err
	}
	if err := s.tasks.ClearStepRuns(ctx, t.ID); err != nil {
		return err
	}
	if err := s.divergences.ClearItem(ctx, t.ID); err != nil {
		return err
	}
	s.log.Info("steps torn down", "task", t.ID, "steps", len(runs))
	return nil
}

// stepStages names the sessions of every step the app recorded, the one that
// implements it and the one that reviews it, which is what discarding them
// takes.
func stepStages(runs []task.StepRun) []string {
	stages := make([]string, 0, 2*len(runs))
	for _, run := range runs {
		stages = append(stages, session.StepStage(run.Number), session.StepReviewStage(run.Number))
	}
	return stages
}

// reopenStep brings back the session of the current step after a teardown that
// could not go through. It is best effort: a failure only reaches the log.
func (s *Service) reopenStep(ctx context.Context, t task.Task) {
	a, err := s.tasks.Inspect(t.ID)
	if err != nil {
		s.log.Error("inspect artifacts failed", "task", t.ID, "stage", string(t.Stage), "error", err)
		return
	}
	runs := s.tasks.StepRuns(t.ID)
	step, ok := currentStep(a.Plan, runs)
	if !ok {
		return
	}
	wt, ok := s.worktrees.Get(t.ID)
	if !ok {
		return
	}
	repo, err := s.repositoryOf(t)
	if err != nil {
		s.log.Error("reopen step session failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	if err := s.sessions.Open(ctx, stepInfo(t, step, wt, repo)); err != nil {
		s.log.Error("reopen step session failed", "task", t.ID, "step", step.Number, "error", err)
	}
	if index := indexOfRun(runs, step.Number); index >= 0 {
		s.openStepReviewer(ctx, t, step, wt, runs[index], repo)
	}
}

// Delete removes a task for good: its sessions are stopped, its worktree and
// branch are removed as far as git allows, and its records and artifacts go.
// What git could not remove is returned for the user to clean up; it never
// keeps the task.
func (s *Service) Delete(ctx context.Context, id string) (DeleteResult, error) {
	s.abortPrepare(id)
	s.abortPRWork(id)

	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, ok := s.tasks.Lookup(id)
	if !ok {
		return DeleteResult{}, fmt.Errorf("delete task %s: %w", id, task.ErrNotFound)
	}
	var result DeleteResult
	if !t.Archived() {
		// The sessions run inside the worktree, so they stop first.
		if err := s.sessions.CloseTask(ctx, id); err != nil {
			return DeleteResult{}, err
		}
		s.review.Forget(review.ItemKey(id))
		if left, kept := s.worktrees.Purge(ctx, id); kept {
			result.Leftover = &left
		}
	}
	if err := s.tasks.Delete(ctx, id); err != nil {
		return DeleteResult{}, err
	}
	s.sessions.ForgetTask(id)
	s.divergences.Forget(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	delete(s.locks, id)
	return result, nil
}
