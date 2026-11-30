package task

import (
	"errors"
	"fmt"
	"slices"
	"time"
)

// StepStatus is how far the app got with a step, as it records it. What the
// interface shows on top of it comes from the session of the step.
type StepStatus string

// How far the app got with a step it started.
const (
	StepPreparing  StepStatus = "preparing"  // fetch, worktree and check under way
	StepBlocked    StepStatus = "blocked"    // the start failed; Block says why
	StepStarted    StepStatus = "started"    // the session of the step exists
	StepCommitting StepStatus = "committing" // the commit prompt was sent, waiting for the commit
	StepDone       StepStatus = "done"       // the branch has a commit past StartCommit
	// StepConflicted: its commit did not go onto the branch of the task
	// cleanly; the implementer resolves the conflict in its place.
	StepConflicted StepStatus = "conflicted"
)

// stepStatuses lists every status a step run may carry.
var stepStatuses = []StepStatus{
	StepPreparing, StepBlocked, StepStarted, StepCommitting, StepDone, StepConflicted,
}

// BlockReason says why a step could not start.
type BlockReason string

// The reasons a step could not start.
const (
	BlockDirty        BlockReason = "dirty_worktree"
	BlockFetchFailed  BlockReason = "fetch_failed"
	BlockNoBase       BlockReason = "no_base_branch"
	BlockPathExists   BlockReason = "path_exists"
	BlockBranchExists BlockReason = "branch_exists"
	BlockGitFailed    BlockReason = "git_failed"
	// BlockCloneMissing says the clone of the repository is missing; Detail
	// says where it was looked for.
	BlockCloneMissing BlockReason = "clone_missing"
)

// blockReasons lists every reason a step may be blocked for.
var blockReasons = []BlockReason{
	BlockDirty, BlockFetchFailed, BlockNoBase, BlockPathExists,
	BlockBranchExists, BlockGitFailed, BlockCloneMissing,
}

// The ways a stored step value fails to be read back.
var (
	ErrUnknownStepStatus  = errors.New("task: unknown step status")
	ErrUnknownBlockReason = errors.New("task: unknown block reason")
)

// StepBlock is why a step is blocked, in git's own words when git said them.
type StepBlock struct {
	Reason BlockReason
	Detail string // what git said; the status lines of a dirty worktree; the path or branch that exists
	Files  int    // dirty worktree only: how many entries git status listed
}

// StepRun is what the app recorded about a step it started.
type StepRun struct {
	TaskID    string
	Number    int
	Status    StepStatus
	Block     *StepBlock // blocked only
	CreatedAt time.Time
	UpdatedAt time.Time

	StartCommit   string // the commit the worktree was on when the step started
	CommitSHA     string // the commit the step produced; set with StepDone
	CommitSubject string
	CommittedAt   time.Time // the committer date of CommitSHA; zero when unknown

	// ReviewPass is the last pass of the agent review the app asked for, and
	// ReportedPass the last pass whose report it acted on: a pass is under way
	// while the first is ahead of the second.
	ReviewPass   int
	ReportedPass int
	// Fallback is why a step that started under the agent review is reviewed
	// by the user; "" while its mode holds.
	Fallback ReviewFallback

	// The conflict of the step, while it is conflicted, and what the review of
	// its resolution needs after it.
	ConflictCommit   string   // the commit of the step that conflicted
	ConflictBase     string   // the commit the step had started on, from which its work is taken again
	ConflictFiles    []string // the paths in conflict, sorted; kept until the step is done or discarded
	ConflictAsked    bool     // the app asked the implementer to resolve it
	ResolutionReview bool     // agent review: the next pass reviews the resolution
	ConflictPasses   int      // passes that reviewed a resolution, which count as no round

	// InTaskWorktree marks a step that was already running in the worktree of
	// the task when steps got worktrees of their own: it finishes there. It is
	// set only by the migration that introduced the places, and cleared when
	// the step starts over or is done.
	InTaskWorktree bool
}

// Active reports whether the step has started and is not done: it is being
// prepared, blocked, running, waiting for its commit or resolving a conflict.
func (r StepRun) Active() bool {
	switch r.Status {
	case StepPreparing, StepBlocked, StepStarted, StepCommitting, StepConflicted:
		return true
	case StepDone:
		return false
	}
	return false
}

// clearConflict forgets the conflict of the step, but not the passes that
// reviewed a resolution, which keep the rounds of its review counted right.
func (r *StepRun) clearConflict() {
	r.ConflictCommit, r.ConflictBase = "", ""
	r.ConflictFiles = nil
	r.ConflictAsked = false
	r.ResolutionReview = false
}

// shortSHALen is how many characters of a commit sha the app shows.
const shortSHALen = 7

// ShortSHA abbreviates a commit sha, the way git and the interface print it.
func ShortSHA(sha string) string {
	if len(sha) <= shortSHALen {
		return sha
	}
	return sha[:shortSHALen]
}

// ParseStepStatus narrows a stored or received string to a step status.
func ParseStepStatus(value string) (StepStatus, error) {
	status := StepStatus(value)
	if !slices.Contains(stepStatuses, status) {
		return "", fmt.Errorf("parse step status %q: %w", value, ErrUnknownStepStatus)
	}
	return status, nil
}

// ParseBlockReason narrows a stored or received string to a block reason.
func ParseBlockReason(value string) (BlockReason, error) {
	reason := BlockReason(value)
	if !slices.Contains(blockReasons, reason) {
		return "", fmt.Errorf("parse block reason %q: %w", value, ErrUnknownBlockReason)
	}
	return reason, nil
}
