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
	StepNotStarted        StepStatus = "not_started"
	StepPreparing         StepStatus = "preparing"
	StepBlocked           StepStatus = "blocked"
	StepImplementing      StepStatus = "implementing"
	StepAgentReview       StepStatus = "agent_review"      // a pass of the agent review is under way
	StepAddressingReview  StepStatus = "addressing_review" // the implementer addresses a report of the agent review
	StepAwaitingReview    StepStatus = "awaiting_review"   // idle, nothing staged yet
	StepInReview          StepStatus = "in_review"         // something staged, something left
	StepReadyToApprove    StepStatus = "ready_to_approve"  // nothing left outside the index
	StepNothingToCommit   StepStatus = "nothing_to_commit" // the worktree has no change at all
	StepReviewFailed      StepStatus = "review_failed"     // the worktree could not be read
	StepCommitting        StepStatus = "committing"
	StepResolvingConflict StepStatus = "resolving_conflict" // its commit conflicted with the branch of the task; the implementer resolves it
	StepDiverged          StepStatus = "diverged"           // the agent left the step otherwise than the app expected
	StepDone              StepStatus = "done"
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
	WorktreePath string           // the place of the step, or the worktree of the task for a step started before places existed; "" until it exists
	Branch       string           // the branch of its place; "" until the place exists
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
	// ImplementerStage is the key of the conversation of the implementer, ""
	// while none is open, and Implementer is its summary.
	ImplementerStage string
	Implementer      session.Summary
	// Conflicts are the paths of its last conflict, while it is conflicted or
	// its resolution waits for review.
	Conflicts []string

	CommitSHA     string // done only
	CommitSubject string
	CommittedAt   time.Time // done only; zero when unknown

	// Divergence is what the app expected of the step and did not find; nil for
	// none.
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

	states := make([]StepState, 0, len(a.Plan.Steps))
	for _, step := range a.Plan.Steps {
		number := step.Number
		state := StepState{Step: step, Status: StepNotStarted, Reports: a.StepReports[number]}
		if reviewer, open := s.sessions.Summary(stepReviewKey(id, number)); open {
			state.ReviewerStage, state.Reviewer = session.StepReviewStage(number), reviewer
		}
		implementer, implementerOpen := s.sessions.Summary(stepKey(id, number))
		if implementerOpen {
			state.ImplementerStage, state.Implementer = session.StepStage(number), implementer
		}
		if index := indexOfRun(runs, number); index >= 0 {
			run := runs[index]
			state.Fallback = run.Fallback
			agent := agentReviewed(t, number, run)
			if place, ok := s.placeOf(t, run); ok && run.Active() {
				state.WorktreePath, state.Branch = place.Path, place.Branch
			}
			snap, read := s.review.Snapshot(review.Key{Item: id, Step: number})
			switch run.Status {
			case task.StepPreparing:
				state.Status, state.Phase = StepPreparing, s.phaseOf(id, number)
			case task.StepBlocked:
				state.Status, state.Block = StepBlocked, run.Block
			case task.StepStarted:
				state.Status = StepImplementing
				if run.ResolutionReview || len(run.ConflictFiles) > 0 {
					state.Conflicts = run.ConflictFiles
				}
				// The progress only means something with the work stopped, so
				// it is read while the agent is not writing.
				idle := implementerOpen && implementer.Idle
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
				state.Status, state.Conflicts = StepResolvingConflict, run.ConflictFiles
			}
		}
		if d, diverged := s.divergenceOfSlot(id, stepSlot(number)); diverged {
			state.Divergence = &d
			// The divergence shows once the implementer rests: a session that
			// works still has the floor.
			if implementerOpen && implementer.Idle {
				state.Status = StepDiverged
			}
		}
		state.Choice = t.Models.Step(number)
		state.Adjusted = state.Status == StepNotStarted && t.Models.Adjusted(number)
		state.ReviewMode = t.ReviewModes.Step(number)
		if state.Fallback != "" {
			state.ReviewMode = reviewmode.Manual
		}
		state.ModeAdjusted = state.Status == StepNotStarted && t.ReviewModes.Adjusted(number)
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

// ActiveNumbers are the numbers of the steps that have started and are not
// done, in ascending order: the ones being prepared, blocked, running, waiting
// for their commit or resolving a conflict.
func ActiveNumbers(states []StepState) []int {
	numbers := make([]int, 0, len(states))
	for _, state := range states {
		if state.Status != StepNotStarted && state.Status != StepDone {
			numbers = append(numbers, state.Step.Number)
		}
	}
	slices.Sort(numbers)
	return numbers
}

// StepWorktreePath is the folder step number of a task runs in: its place, or
// the worktree of the task for a step started before places existed, and the
// worktree of the task itself with number 0. It is "" when there is none.
func (s *Service) StepWorktreePath(id string, number int) string {
	if number == 0 {
		if wt, ok := s.worktrees.Get(id); ok {
			return wt.Path
		}
		return ""
	}
	t, ok := s.tasks.Get(id)
	if !ok {
		return ""
	}
	runs := s.tasks.StepRuns(id)
	index := indexOfRun(runs, number)
	if index < 0 || !runs[index].Active() {
		return ""
	}
	if place, ok := s.placeOf(t, runs[index]); ok {
		return place.Path
	}
	return ""
}

// placeOf is the worktree a step of a task runs in: its own place, or the
// worktree of the task for a step that was already running there when places
// were introduced (run.InTaskWorktree): it finishes there, and its commit is
// already on the branch of the task. Any other step without a place has none:
// it is not prepared yet, or its place is gone.
func (s *Service) placeOf(t task.Task, run task.StepRun) (worktree.Worktree, bool) {
	if place, ok := s.worktrees.GetStep(t.ID, run.Number); ok {
		return place, true
	}
	switch run.Status {
	case task.StepStarted, task.StepCommitting, task.StepConflicted:
		if run.InTaskWorktree {
			return s.worktrees.Get(t.ID)
		}
	case task.StepPreparing, task.StepBlocked, task.StepDone:
	}
	return worktree.Worktree{}, false
}

// ownPlace says whether a worktree is the place of one step, not the worktree
// of the task.
func ownPlace(place worktree.Worktree) bool { return place.Step > 0 }

// stepOf finds a step of a plan by number.
func stepOf(plan task.Plan, number int) (task.Step, bool) {
	index := slices.IndexFunc(plan.Steps, func(st task.Step) bool { return st.Number == number })
	if index < 0 {
		return task.Step{}, false
	}
	return plan.Steps[index], true
}

// stepDone reports whether a step of a plan is committed, as the runs record.
func stepDone(runs []task.StepRun) func(number int) bool {
	return func(number int) bool {
		i := indexOfRun(runs, number)
		return i >= 0 && runs[i].Status == task.StepDone
	}
}

// allStepsDone reports whether every step of a plan is committed.
func allStepsDone(plan task.Plan, runs []task.StepRun) bool {
	done := stepDone(runs)
	return !slices.ContainsFunc(plan.Steps, func(st task.Step) bool { return !done(st.Number) })
}

// startReleased starts every step whose dependencies are all committed and that
// has not started, unless the task is paused; the caller holds the lock of the
// task.
func (s *Service) startReleased(ctx context.Context, t task.Task) error {
	if t.Paused() {
		return nil
	}
	a, err := s.tasks.Inspect(t.ID)
	if err != nil {
		return err
	}
	runs := s.tasks.StepRuns(t.ID)
	ready := task.ReadySteps(a.Plan.Steps, stepDone(runs))
	if len(ready) == 0 && len(runs) == 0 {
		s.log.Warn("no step to run", "task", t.ID)
		return nil
	}
	for _, index := range ready {
		step := a.Plan.Steps[index]
		if indexOfRun(runs, step.Number) >= 0 {
			continue
		}
		if _, err := s.tasks.SetStepRun(ctx, t.ID, step.Number, task.StepPreparing, nil); err != nil {
			return err
		}
		s.log.Info("step released", "task", t.ID, "step", step.Number)
		s.spawnPrepare(t.ID, step.Number, prepareOptions{})
	}
	return nil
}

// spawnPrepare starts the preparation of a step of a task, unless the flow is
// closed or one is already under way for that step. The context is born here,
// before the goroutine has the lock of the task, so that a cancellation
// between the spawn and the lock reaches it too.
func (s *Service) spawnPrepare(id string, number int, opts prepareOptions) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	if _, running := l.prepares[number]; s.closed || running {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	l.prepares[number] = &prepareWork{cancel: cancel}
	s.spawned.Go(func() { s.prepare(ctx, id, number, opts) })
}

// setPhase records what the preparation of a step is doing and tells the app.
func (s *Service) setPhase(id string, number int, phase Phase) {
	l := s.lockOf(id)

	s.mu.Lock()
	if p, ok := l.prepares[number]; ok {
		p.phase = phase
	}
	s.mu.Unlock()

	// The snapshot reads Steps, which takes the mutex this call just released.
	if s.onChange != nil {
		s.onChange(id)
	}
}

// phaseOf is what the preparation of a step is doing, "" when there is none.
func (s *Service) phaseOf(id string, number int) Phase {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	if p, ok := l.prepares[number]; ok {
		return p.phase
	}
	return ""
}

// prepare makes the place of a step of a task, checks it and starts the session
// of the step, or records what blocked it. It runs on a goroutine of its own,
// holding the lock of the task from end to end.
func (s *Service) prepare(ctx context.Context, id string, number int, opts prepareOptions) {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	defer func() {
		s.mu.Lock()
		work := l.prepares[number]
		delete(l.prepares, number)
		s.mu.Unlock()

		if work != nil {
			work.cancel()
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
	step, ok := stepOf(a.Plan, number)
	if !ok {
		return
	}
	runs := s.tasks.StepRuns(id)
	index := indexOfRun(runs, number)
	if index < 0 || runs[index].Status != task.StepPreparing {
		return
	}

	block := func(reason task.BlockReason, detail string, files int) {
		s.setPhase(id, number, "")
		dbCtx, cancel := context.WithTimeout(context.Background(), evaluateTimeout)
		defer cancel()

		blocked := &task.StepBlock{Reason: reason, Detail: detail, Files: files}
		if _, setErr := s.tasks.SetStepRun(dbCtx, id, number, task.StepBlocked, blocked); setErr != nil {
			s.log.Error("record blocked step failed", "task", id, "step", number, "error", setErr)
			return
		}
		s.log.Warn("step blocked", "task", id, "step", number, "reason", string(reason))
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

		s.setPhase(id, number, PhaseFetching)
		if _, err = s.worktrees.Ensure(ctx, t, repo, func(p worktree.Phase) { s.setPhase(id, number, Phase(p)) }); err != nil {
			// A cancelled preparation belongs to whoever cancelled it, and that is
			// who decides what the step becomes.
			if ctx.Err() == nil {
				block(reasonOf(err), err.Error(), 0)
			}
			return
		}
	}

	s.setPhase(id, number, PhaseCreating)
	place, err := s.worktrees.EnsureStep(ctx, t, repo, number, func(p worktree.Phase) { s.setPhase(id, number, Phase(p)) })
	if err != nil {
		if ctx.Err() == nil {
			block(reasonOf(err), err.Error(), 0)
		}
		return
	}
	if opts.clean {
		if cleanErr := s.worktrees.Clean(ctx, place); cleanErr != nil {
			if ctx.Err() == nil {
				block(task.BlockGitFailed, cleanErr.Error(), 0)
			}
			return
		}
	}

	s.setPhase(id, number, PhaseChecking)
	status, err := s.worktrees.Status(ctx, place)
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

	// The user may have paused the task while the place was being made: the step
	// waits, still preparing, for ResumeSteps.
	s.setPhase(id, number, "")
	dbCtx, cancel := context.WithTimeout(context.Background(), evaluateTimeout)
	defer cancel()

	if current, found := s.tasks.Get(id); !found || current.Stage != task.StageImplementation || current.Paused() {
		return
	}

	// The commit the place is on is what says later whether the step produced
	// one; the status reading above already gives it.
	if _, err := s.tasks.SetStepStarted(dbCtx, id, number, status.Head); err != nil {
		s.log.Error("record started step failed", "task", id, "step", number, "error", err)
		return
	}
	// The step starts with the choice it has now, which from here on is its own:
	// a later change of implementation is for the steps still to start.
	if !t.Models.Adjusted(number) {
		updated, err := s.tasks.SetStepModel(dbCtx, id, number, t.Models.Step(number))
		if err != nil {
			s.log.Error("record the model of the step failed", "task", id, "step", number, "error", err)
			return
		}
		t = updated
	}
	// The step starts with the mode it has now, which from here on is its own:
	// a later change of the mode of the task is for the steps still to start.
	if !t.ReviewModes.Adjusted(number) {
		updated, err := s.tasks.SetStepReviewMode(dbCtx, id, number, t.ReviewModes.Step(number))
		if err != nil {
			s.log.Error("record the review mode of the step failed", "task", id, "step", number, "error", err)
			return
		}
		t = updated
	}
	info := stepInfo(t, step, place, repo)
	if err := s.sessions.Start(dbCtx, info, opts.restarted); err != nil {
		// The session records a process that fails in the conversation itself.
		s.log.Error("start step session failed", "task", id, "step", number, "error", err)
	}
	s.log.Info("step started", "task", id, "step", number, "worktree", place.Path, "restarted", opts.restarted)
}

// resumeSteps picks up the steps of a task that is implementing where the app
// left them. A preparation under way holds the lock, and then there is nothing
// to resume: the evaluation that follows starts what the dependencies released.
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
	for _, step := range a.Plan.Steps {
		index := indexOfRun(runs, step.Number)
		if index < 0 {
			continue
		}
		run := runs[index]
		switch run.Status {
		case task.StepPreparing:
			// A half-created worktree comes back as "path already exists".
			if !t.Paused() {
				s.spawnPrepare(t.ID, step.Number, prepareOptions{})
			}
		case task.StepBlocked, task.StepDone:
		case task.StepStarted, task.StepCommitting, task.StepConflicted:
			// A step left committing reopens like a started one; what to do about
			// the commit is for the evaluation that follows.
			s.reopenStepSession(ctx, t, step, run)
		}
	}
	// The steps the dependencies released while the app was closed.
	if err := s.startReleased(ctx, t); err != nil {
		s.log.Error("start released steps failed", "task", t.ID, "error", err)
	}
}

// reopenStepSession opens again the session of a step the app left running and
// the one of its reviewer. A step with no place to run in is blocked.
func (s *Service) reopenStepSession(ctx context.Context, t task.Task, step task.Step, run task.StepRun) {
	place, ok := s.placeOf(t, run)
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
	if err := s.sessions.Open(ctx, stepInfo(t, step, place, repo)); err != nil {
		s.log.Error("open step session failed", "task", t.ID, "step", step.Number, "error", err)
	}
	s.openStepReviewer(ctx, t, step, place, run, repo)
}

// evaluateStep keeps the review of every active step of a task in step with its
// session and its worktree: it watches while the numbers matter, brings a
// commit onto the branch of the task, and starts the steps that commit
// released.
func (s *Service) evaluateStep(ctx context.Context, t task.Task) {
	a, err := s.tasks.Inspect(t.ID)
	if err != nil {
		s.log.Error("inspect artifacts failed", "task", t.ID, "stage", string(t.Stage), "error", err)
		return
	}
	for _, step := range a.Plan.Steps {
		runs := s.tasks.StepRuns(t.ID)
		index := indexOfRun(runs, step.Number)
		if index < 0 {
			continue
		}
		run := runs[index]
		switch run.Status {
		case task.StepStarted, task.StepCommitting, task.StepConflicted:
			s.evaluateActiveStep(ctx, t, a.Plan, step, run)
		case task.StepPreparing, task.StepBlocked:
			// The place is not the user's to review yet.
			s.review.Forget(review.Key{Item: t.ID, Step: step.Number})
		case task.StepDone:
		}
		// A step that completed the plan took the task to the PR stage.
		current, ok := s.tasks.Get(t.ID)
		if !ok || current.Stage != task.StageImplementation {
			return
		}
		t = current
	}
	if err := s.startReleased(ctx, t); err != nil {
		s.log.Error("start released steps failed", "task", t.ID, "error", err)
	}
}

// evaluateActiveStep is the evaluation of one step that has started: it watches
// its place while the numbers matter, brings its commit onto the branch of the
// task when one appears, and drives its agent review.
func (s *Service) evaluateActiveStep(
	ctx context.Context, t task.Task, plan task.Plan, step task.Step, run task.StepRun,
) {
	place, ok := s.placeOf(t, run)
	if !ok {
		return
	}
	key := review.Key{Item: t.ID, Step: step.Number}
	sum, open := s.sessions.Summary(stepKey(t.ID, step.Number))
	idle := open && sum.Idle
	committing := run.Status == task.StepCommitting
	if run.Status == task.StepConflicted {
		s.review.Track(key, place, idle)
		if idle && !sum.TurnFailed {
			s.evaluateConflict(ctx, t, step, place, run)
		}
		return
	}
	s.review.Track(key, place, idle || committing)
	if !idle && !committing {
		return
	}

	snap, read := s.review.Snapshot(key)
	if committing && idle {
		// The commit turn is over: decide on a reading newer than it, not on
		// one the debounce still owes.
		snap, read = s.review.Refresh(key)
	}
	if !read || snap.Err != "" {
		return
	}

	if snap.Head != "" && snap.Head != run.StartCommit {
		s.integrateStep(ctx, t, plan, step, place, run, snap.Head)
		return
	}
	if committing {
		if idle {
			s.commitMissed(ctx, t, step, place, run, snap)
		}
		// A commit turn under way is not the loop's to act on: the report it
		// followed was already acted on.
		return
	}
	if agentReviewed(t, step.Number, run) && !t.Paused() {
		s.evaluateAgentReview(ctx, t, step, place, run, sum, snap)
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

// activeStepOf is the task a user operation acts on with the step it names, and
// the run the app recorded for it, nil when it has none. The caller holds the
// lock of the task.
func (s *Service) activeStepOf(id string, number int) (task.Task, task.Step, *task.StepRun, error) {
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
	step, ok := stepOf(a.Plan, number)
	if !ok {
		return task.Task{}, task.Step{}, nil, fmt.Errorf("step %d of task %s: %w", number, id, ErrNoStep)
	}
	var run *task.StepRun
	runs := s.tasks.StepRuns(id)
	if index := indexOfRun(runs, number); index >= 0 {
		run = &runs[index]
	}
	return t, step, run, nil
}

// ApproveStep approves the review of a step and asks the agent that
// implemented it to commit what is staged. A paused session is resumed first:
// the user should not have to think about processes to approve what they read.
func (s *Service) ApproveStep(ctx context.Context, id string, number int) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, step, run, err := s.activeStepOf(id, number)
	if err != nil {
		return err
	}
	if run == nil || run.Status != task.StepStarted {
		return fmt.Errorf("approve step %d of task %s: %w", step.Number, id, ErrStepNotStarted)
	}
	if agentReviewed(t, step.Number, *run) {
		return fmt.Errorf("approve step %d of task %s: %w", step.Number, id, ErrAgentReviewing)
	}
	snap, read := s.review.Snapshot(review.Key{Item: id, Step: number})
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
	number, _ := session.ParseStepStage(d.Stage)
	t, step, run, err := s.activeStepOf(d.ItemID, number)
	if err != nil {
		return err
	}
	if run == nil || run.Status != task.StepStarted {
		return fmt.Errorf("ask again about step %d of task %s: %w", step.Number, d.ItemID, ErrStepNotStarted)
	}
	files := d.Facts.Files
	if !d.Facts.All {
		snap, read := s.review.Snapshot(review.Key{Item: d.ItemID, Step: number})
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
func (s *Service) RetryStep(ctx context.Context, id string, number int) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	_, step, run, err := s.activeStepOf(id, number)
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
	s.spawnPrepare(id, step.Number, prepareOptions{})
	return nil
}

// CleanAndStartStep throws away every change of the worktree of a step blocked
// by a dirty one and prepares it again. The cleaning runs on the preparation,
// so the call returns at once.
func (s *Service) CleanAndStartStep(ctx context.Context, id string, number int) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	_, step, run, err := s.activeStepOf(id, number)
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
	s.spawnPrepare(id, step.Number, prepareOptions{clean: true})
	return nil
}

// DiscardStep ends the sessions of a started step, deletes the conversations of
// its implementer and of its reviewer, forgets its agent review and its
// conflict, and starts the step over from the commit it had started on,
// optionally cleaning its place first. The place stays and is used again.
func (s *Service) DiscardStep(ctx context.Context, id string, number int, cleanWorktree bool) error {
	s.abortStepPrepare(id, number)

	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	_, step, run, err := s.activeStepOf(id, number)
	if err != nil {
		return err
	}
	if run == nil || (run.Status != task.StepStarted && run.Status != task.StepConflicted) {
		return fmt.Errorf("discard step %d of task %s: %w", step.Number, id, ErrStepNotStarted)
	}
	// The place goes back to the commit the step started on, so that the step
	// starts over from it and not from a commit of the discarded work, which
	// never went onto the branch of the task. Its changes stay as changes of the
	// place, which cleaning throws away.
	if place, own := s.worktrees.GetStep(id, step.Number); own && run.StartCommit != "" {
		if err := s.worktrees.Rewind(ctx, place, run.StartCommit); err != nil {
			return fmt.Errorf("discard step %d of task %s: %w", step.Number, id, err)
		}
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
	s.review.Forget(review.Key{Item: id, Step: step.Number})
	if _, err := s.tasks.SetStepRun(ctx, id, step.Number, task.StepPreparing, nil); err != nil {
		return err
	}
	s.log.Info("step discarded", "task", id, "step", step.Number, "clean_worktree", cleanWorktree)
	s.spawnPrepare(id, step.Number, prepareOptions{clean: cleanWorktree, restarted: true})
	return nil
}

// abortPrepare cancels the preparations of a task and the work of its PR stage,
// if there is any. It does not wait: whoever calls it takes the lock of the task
// next, and that lock is what a preparation holds until it gives up.
func (s *Service) abortPrepare(id string) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	for _, work := range l.prepares {
		work.cancel()
	}
	if l.pr != nil && l.pr.cancel != nil {
		l.pr.cancel()
	}
}

// abortPreparations cancels the preparations of a task, which leave their steps
// as they were, and nothing else.
func (s *Service) abortPreparations(id string) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	for _, work := range l.prepares {
		work.cancel()
	}
}

// abortStepPrepare cancels the preparation of one step of a task, if there is
// one.
func (s *Service) abortStepPrepare(id string, number int) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	if work, ok := l.prepares[number]; ok {
		work.cancel()
	}
}

// tearDownSteps stops the step sessions, removes the places of the steps and
// the worktree and branch of a task, and forgets its steps. It is what
// discarding the plan, going back and deleting the task have in common. A
// worktree git cannot remove keeps the steps and opens their sessions again;
// the places removed before it stay gone, and their steps are blocked when
// they reopen, never run in the worktree of the task.
func (s *Service) tearDownSteps(ctx context.Context, t task.Task) error {
	// The PR sessions run inside the worktree of the task, so they go first.
	if err := s.tearDownPR(ctx, t); err != nil {
		return err
	}
	runs := s.tasks.StepRuns(t.ID)
	if len(runs) == 0 {
		return nil
	}
	s.review.ForgetItem(t.ID)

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
		// The steps stay; one whose place was removed is blocked as it reopens.
		if stepOpen {
			s.reopenSteps(ctx, t)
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
	if _, err := s.tasks.SetPaused(ctx, t.ID, time.Time{}); err != nil {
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

// reopenSteps brings back the sessions of the active steps after a teardown
// that could not go through. It is best effort: a failure only reaches the log.
func (s *Service) reopenSteps(ctx context.Context, t task.Task) {
	a, err := s.tasks.Inspect(t.ID)
	if err != nil {
		s.log.Error("inspect artifacts failed", "task", t.ID, "stage", string(t.Stage), "error", err)
		return
	}
	for _, run := range s.tasks.StepRuns(t.ID) {
		step, ok := stepOf(a.Plan, run.Number)
		if !ok || !run.Active() || run.Status == task.StepPreparing || run.Status == task.StepBlocked {
			continue
		}
		s.reopenStepSession(ctx, t, step, run)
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
	result := DeleteResult{Leftovers: []worktree.Leftover{}}
	if !t.Archived() {
		// The sessions run inside the worktree, so they stop first.
		if err := s.sessions.CloseTask(ctx, id); err != nil {
			return DeleteResult{}, err
		}
		s.review.ForgetItem(id)
		result.Leftovers, _ = s.worktrees.Purge(ctx, id)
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
