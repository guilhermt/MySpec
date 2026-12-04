// Package flow drives a task through its stages: it notices when a stage is
// done, starts the next one, and carries out the user's back, discard and
// continue.
package flow

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/gh"
	"github.com/guilhermt/myspec/internal/git"
	"github.com/guilhermt/myspec/internal/models"
	"github.com/guilhermt/myspec/internal/prompts"
	"github.com/guilhermt/myspec/internal/prreport"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/review"
	"github.com/guilhermt/myspec/internal/reviewmode"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
	"github.com/guilhermt/myspec/internal/worktree"
)

// Tasks is what the flow needs from internal/task.
type Tasks interface {
	Get(id string) (task.Task, bool)
	Lookup(id string) (task.Task, bool) // active tasks and the history
	List() []task.Task
	ListArchived() []task.Task
	Archive(ctx context.Context, id string) (task.Task, error)
	Artifacts(id string) (task.Artifacts, bool) // the last inspection, for snapshots
	Inspect(id string) (task.Artifacts, error)
	ReadArtifact(id, name string) (string, error)
	SetStage(ctx context.Context, id string, stage task.Stage, revisiting bool) (task.Task, error)
	SetStageModel(ctx context.Context, id string, stage models.Stage, c models.Choice) (task.Task, error)
	SetStepModel(ctx context.Context, id string, number int, c models.Choice) (task.Task, error)
	SetReviewMode(ctx context.Context, id string, mode reviewmode.Mode) (task.Task, error)
	SetPRReviewMode(ctx context.Context, id string, mode reviewmode.Mode) (task.Task, error)
	SetStepReviewMode(ctx context.Context, id string, number int, mode reviewmode.Mode) (task.Task, error)
	SetPaused(ctx context.Context, id string, at time.Time) (task.Task, error)
	ClearStepReviewMode(ctx context.Context, id string, number int) (task.Task, error)
	RemoveArtifacts(ctx context.Context, id string, from task.Stage) error
	PRRun(id string) (task.PRRun, bool)
	SetPRRun(ctx context.Context, id string, status task.PRStatus, block *task.PRBlock) (task.PRRun, error)
	SetPRDetails(ctx context.Context, id string, pr task.PRDetails) (task.PRRun, error)
	SetPRClosed(ctx context.Context, id string, result task.CloseResult) (task.PRRun, error)
	SetPRReviewed(ctx context.Context, id, commit string, pass int) (task.PRRun, error)
	SetPRFallback(ctx context.Context, id string, fallback task.ReviewFallback) (task.PRRun, error)
	SetPRBaseline(ctx context.Context, id string, baseline gh.Trouble) (task.PRRun, error)
	SetPRTrouble(ctx context.Context, id string, trouble gh.Trouble) (task.PRRun, error)
	ClearPRRun(ctx context.Context, id string) error
	PRPasses(id string) []task.PRPass
	AskPRPass(ctx context.Context, id string, pass int) (task.PRPass, error)
	UnaskPRPass(ctx context.Context, id string, pass int) error
	RecordPRReport(ctx context.Context, id string, report prreport.Report) (task.PRPass, bool, error)
	DecidePRFinding(ctx context.Context, id string, pass, number int, d prreport.Decision) error
	SetPRFindingText(ctx context.Context, id string, pass, number int, text string) error
	ApproveRestOfPRFindings(ctx context.Context, id string, pass int) error
	MarkPRPassSent(ctx context.Context, id string, pass int) error
	SetPRPassChanged(ctx context.Context, id string, pass int) error
	UnmarkPRPassSent(ctx context.Context, id string, pass int) error
	StepRuns(id string) []task.StepRun
	SetStepRun(ctx context.Context, id string, number int, status task.StepStatus, block *task.StepBlock) (task.StepRun, error)
	SetStepStarted(ctx context.Context, id string, number int, startCommit string) (task.StepRun, error)
	SetStepCommitted(
		ctx context.Context, id string, number int, sha, subject string, committedAt time.Time,
	) (task.StepRun, error)
	SetStepPass(ctx context.Context, id string, number, pass int) (task.StepRun, error)
	SetStepReported(ctx context.Context, id string, number, pass int) (task.StepRun, error)
	SetStepFallback(ctx context.Context, id string, number int, fallback task.ReviewFallback) (task.StepRun, error)
	SetStepConflict(ctx context.Context, id string, number int, c task.StepConflict) (task.StepRun, error)
	SetStepConflictFiles(ctx context.Context, id string, number int, files []string) (task.StepRun, error)
	SetStepConflictAsked(ctx context.Context, id string, number int, asked bool) (task.StepRun, error)
	SetStepResolved(ctx context.Context, id string, number int, agent bool) (task.StepRun, error)
	SetStepResolutionAsked(ctx context.Context, id string, number int) (task.StepRun, error)
	SetStepResolutionUnasked(ctx context.Context, id string, number int) (task.StepRun, error)
	ClearStepReview(ctx context.Context, id string, number int) error
	ClearStepRuns(ctx context.Context, id string) error
	Delete(ctx context.Context, id string) error
}

// Sessions is what the flow needs from internal/session.
type Sessions interface {
	Open(ctx context.Context, t session.TaskInfo) error
	Start(ctx context.Context, t session.TaskInfo, restarted bool) error
	Discard(ctx context.Context, taskID string, stages ...string) error
	Close(ctx context.Context, k session.Key) error
	Exists(ctx context.Context, k session.Key) (bool, error)
	CloseTask(ctx context.Context, taskID string) error
	DiscardTask(ctx context.Context, taskID string) error
	ForgetTask(taskID string)
	Pause(ctx context.Context, k session.Key) error
	Resume(ctx context.Context, k session.Key) error
	Interrupt(ctx context.Context, k session.Key) error
	SetChoice(ctx context.Context, k session.Key, c models.Choice) error
	Summary(k session.Key) (session.Summary, bool)
	Summaries() map[session.Key]session.Summary
	Conversations(taskID string) []session.Conversation
	LastReply(k session.Key) string
	SendFromApp(ctx context.Context, k session.Key, m session.AppMessage) error
	SendCorrection(ctx context.Context, k session.Key, m session.AppMessage) error
	MarkPRReview(ctx context.Context, k session.Key, pass int, clean bool, findings int)
	MarkPRReviewRevised(ctx context.Context, k session.Key, pass int, clean bool, findings int)
	MarkFindingsDecided(ctx context.Context, k session.Key, pass, approved, discarded int)
	MarkStepReview(ctx context.Context, k session.Key, pass int, clean bool, findings int)
	MarkCommitted(ctx context.Context, k session.Key, sha, subject string, pushed bool, number int)
	MarkPROpened(ctx context.Context, k session.Key, number int, base string)
	MarkChecksRead(ctx context.Context, k session.Key, pass, passed, total int, failed []string, conflict bool)
	MarkDraftApproved(ctx context.Context, k session.Key, title string)
	MarkChangesApproved(ctx context.Context, k session.Key, files int)
	MarkConflict(ctx context.Context, k session.Key, files []string)
	MarkConflictResolved(ctx context.Context, k session.Key, count int)
	MarkPlanInvalid(ctx context.Context, k session.Key, problems []session.PlanProblem)
	MarkDivergence(ctx context.Context, k session.Key, d divergence.Divergence)
}

// Repositories is what the flow needs from internal/repository.
type Repositories interface {
	Get(id string) (repository.Repository, bool)
	Missing(id string) bool                         // the last check, for snapshots
	Check(id string) (repository.Repository, error) // a check now, for what needs the clone
}

// Reviews is what the flow needs from internal/review.
type Reviews interface {
	Track(key review.Key, wt worktree.Worktree, active bool)
	Refresh(key review.Key) (review.Snapshot, bool)
	Snapshot(key review.Key) (review.Snapshot, bool)
	Forget(key review.Key)
	ForgetItem(itemID string)
}

// GH is what the flow needs from internal/gh: the readings that say whether a
// pull request can be opened and whether it already exists, and the opening.
type GH interface {
	Auth(ctx context.Context) error
	ViewPR(ctx context.Context, dir, ref string) (gh.PR, error)
	OpenPRs(ctx context.Context, dir string) ([]gh.PRHead, error)
	CreatePR(ctx context.Context, dir, base, head, title, body string) (int, string, error)
}

// Worktrees is what the flow needs from internal/worktree.
type Worktrees interface {
	Get(taskID string) (worktree.Worktree, bool)
	GetStep(taskID string, number int) (worktree.Worktree, bool)
	Steps(taskID string) []worktree.Worktree
	Base(ctx context.Context, wt worktree.Worktree) (string, error)
	Merged(ctx context.Context, wt worktree.Worktree, base string) (bool, error)
	Ahead(ctx context.Context, wt worktree.Worktree, base string) (int, error)
	Ensure(
		ctx context.Context, t task.Task, repo repository.Repository, onPhase func(worktree.Phase),
	) (worktree.Worktree, error)
	EnsureStep(
		ctx context.Context, t task.Task, repo repository.Repository, number int, onPhase func(worktree.Phase),
	) (worktree.Worktree, error)
	RemoveStep(ctx context.Context, taskID string, number int) error
	Integrate(ctx context.Context, taskWT, place worktree.Worktree, startCommit string) (string, error)
	ApplyConflict(ctx context.Context, place worktree.Worktree, tip, base, commit string) ([]string, error)
	ConflictsLeft(ctx context.Context, place worktree.Worktree, files []string) ([]string, error)
	Unstage(ctx context.Context, place worktree.Worktree) error
	Status(ctx context.Context, wt worktree.Worktree) (git.Status, error)
	Commit(ctx context.Context, wt worktree.Worktree, rev string) (git.Commit, error)
	Clean(ctx context.Context, wt worktree.Worktree) error
	Rewind(ctx context.Context, wt worktree.Worktree, rev string) error
	Push(ctx context.Context, wt worktree.Worktree, branch string) error
	Pushed(ctx context.Context, wt worktree.Worktree, branch string) (bool, error)
	Receive(ctx context.Context, wt worktree.Worktree, branch string) (bool, error)
	Merging(ctx context.Context, wt worktree.Worktree) (bool, error)
	Close(ctx context.Context, wt worktree.Worktree, base string, policy worktree.BranchPolicy) task.CloseResult
	Purge(ctx context.Context, taskID string) ([]worktree.Leftover, bool)
	Remove(ctx context.Context, taskID string) error
}

// Deps are what Service needs from the outside.
type Deps struct {
	Tasks        Tasks
	Sessions     Sessions
	Worktrees    Worktrees
	Repositories Repositories
	Review       Reviews
	GH           GH
	Divergences  Divergences
	Log          *slog.Logger
	// RenderPrompt turns a prompt of the data directory into the message the
	// app sends; the flow uses it for the commit prompt.
	RenderPrompt func(stage prompts.Stage, vars prompts.Vars) (string, error)
	// OnChange says that the in-memory state of a step changed, which is what
	// the phases of a preparation are; it may be nil.
	OnChange func(taskID string)
	// IndependentReview is the active review of the review center over the
	// pull request number of a repository, which the PR stage of its task keeps
	// off the code while it works on it; it may be nil.
	IndependentReview func(repositoryID string, number int) (IndependentReview, bool)
}

// MaxCorrections is how many times the app corrects an invalid plan on its
// own before leaving it to the user.
const MaxCorrections = 3

// evaluateTimeout bounds the database work of an evaluation, which runs on the
// flow's own goroutine.
const evaluateTimeout = 10 * time.Second

// prCheckTimeout bounds one gh command of the PR stage, which talks to GitHub.
const prCheckTimeout = 30 * time.Second

// The ways the flow refuses to move a task.
var (
	ErrNotReady      = errors.New("flow: stage is not finished")
	ErrInvalidTarget = errors.New("flow: stage cannot be reached from here")
	ErrNotRevisiting = errors.New("flow: task is not revisiting a stage")
	ErrPaused        = errors.New("flow: task is already paused")
	ErrNotPaused     = errors.New("flow: task is not paused")
)

// Service is the state machine of every active task.
type Service struct {
	tasks        Tasks
	sessions     Sessions
	worktrees    Worktrees
	repositories Repositories
	review       Reviews
	gh           GH
	divergences  Divergences
	log          *slog.Logger
	onChange     func(taskID string)

	independent  func(repositoryID string, number int) (IndependentReview, bool)
	renderPrompt func(stage prompts.Stage, vars prompts.Vars) (string, error)

	mu     sync.Mutex
	locks  map[string]*taskLock // by task id
	closed bool
	// spawned counts the preparations and the PR work in flight, which Close
	// cancels and waits for.
	spawned sync.WaitGroup
}

// taskLock serializes the work on one task and coalesces its pending checks.
type taskLock struct {
	mu     sync.Mutex
	queued bool
	// prepares are the preparations under way, by step number.
	prepares map[int]*prepareWork
	// retryMerge lets the next evaluation try again the entry of a step whose
	// commit git refused to bring onto the branch of the task: the user asked
	// for it to be checked again.
	retryMerge map[int]bool

	// pr is the asynchronous work of the PR stage, while one is under way; the
	// lock of the task is not held while it runs.
	pr *prWork
	// passAsked is the commit the app asked a review pass about: one commit asks
	// for one pass.
	passAsked string
	// unreadable is why the report of the current structured pass, or its
	// rewrite, can't be read; "" once one is read.
	unreadable string
	// retryPush lets the next evaluation push a commit the remote refused: the
	// user asked for it to be checked again.
	retryPush bool
	// openBlocked says that the block of the PR stage came from the opening of
	// the pull request, which trying again repeats.
	openBlocked bool
	// checkError is what the last reading of a pull request awaiting its merge
	// said when it failed; "" when it succeeded.
	checkError string
	// checks is the reading of GitHub that settled the last wait for checks,
	// held until the pass it belongs to is asked for; nil otherwise.
	checks *gh.PRChecks
	// checksWait is the wait for checks under way: whether it follows a push
	// of the app, which tolerates one reading without checks, and how many
	// readings without checks it saw.
	checksWait checksWait
}

// prepareWork is the preparation of one step: the goroutine that makes its
// place, and what it is doing.
type prepareWork struct {
	cancel context.CancelFunc
	phase  Phase
}

// prWork is the goroutine that talks to git and to gh about the PR stage of a
// task.
type prWork struct {
	running bool
	cancel  context.CancelFunc
	// pending says that work was asked for while this one was running and was
	// refused: the task is evaluated again once this one ends, so that nothing
	// the app asked for is forgotten.
	pending bool
}

// TaskInfo is what the session of a task needs to know about it at the stage
// the task is in. The stages that have a session of their own, prd, tech_spec,
// plan and one_shot, go by the same name in internal/task and in
// internal/models, so the choice of the stage is read with the name the task
// carries.
func TaskInfo(t task.Task, a task.Artifacts, repo repository.Repository) session.TaskInfo {
	return session.TaskInfo{
		ID:             t.ID,
		Name:           t.Name,
		Dir:            repo.Path,
		ArtifactsDir:   t.ArtifactsDir,
		Stage:          string(t.Stage),
		Prompt:         prompts.Stage(t.Stage),
		PRDPath:        t.PRDPath(),
		TechSpecPath:   t.TechSpecPath(),
		StepsDir:       t.StepsDir(),
		OneShotPath:    oneShotPath(t),
		Repository:     repo.FullName(),
		InitialContext: t.InitialContext,
		InitialImages:  t.InitialImages,
		ArtifactExists: a.Done(t.Stage),
		Choice:         t.Models.Stage(models.Stage(t.Stage)),
	}
}

// repositoryOf is the registered repository of a task.
func (s *Service) repositoryOf(t task.Task) (repository.Repository, error) {
	repo, ok := s.repositories.Get(t.RepositoryID)
	if !ok {
		return repository.Repository{}, fmt.Errorf("repository of task %s: %w", t.ID, repository.ErrNotFound)
	}
	return repo, nil
}

// oneShotPath is the document of a One-Shot task, which the prompts read in
// place of the PRD, the tech spec and the step file; "" for a Structured task.
func oneShotPath(t task.Task) string {
	if t.Mode != task.ModeOneShot {
		return ""
	}
	return t.OneShotPath()
}
