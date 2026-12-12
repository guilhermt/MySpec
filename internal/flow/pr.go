package flow

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/gh"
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

// PRStatus is what the interface shows about the pull request of a task.
type PRStatus string

// The states the PR stage of a task is shown in.
const (
	PRPreparing        PRStatus = "preparing"
	PRBlocked          PRStatus = "blocked"
	PRDrafting         PRStatus = "drafting"       // the agent is writing the draft
	PRDraftReady       PRStatus = "draft_ready"    // the draft awaits the OK
	PRAwaitingReply    PRStatus = "awaiting_reply" // the agent stopped short of what the app waits for: a draft or the report of a review pass
	PROpening          PRStatus = "opening"
	PRReviewing        PRStatus = "reviewing"         // the agent is reviewing
	PRAddressingReview PRStatus = "addressing_review" // the implementer works on findings: the approved ones, or a report of the agent review
	PRWaitingChecks    PRStatus = "waiting_checks"    // the pass waits for the checks of the head to finish
	PRWaitingReview    PRStatus = "waiting_review"    // agent mode: the loop waits for the review of the review center that works on the code of the pull request
	PRAwaitingDecision PRStatus = "awaiting_decision" // a report with changes, nothing changed yet
	PRInReview         PRStatus = "in_review"         // the applied changes are being reviewed
	PRReadyToApprove   PRStatus = "ready_to_approve"
	PRCommitting       PRStatus = "committing"
	PRPushing          PRStatus = "pushing"   // the app pushes the commit of the task to the pull request
	PRDone             PRStatus = "done"      // the review closed clean, or with every finding of its pass discarded, and the pull request is still open
	PRTrouble          PRStatus = "trouble"   // as done, and a check failed or a conflict with the base came up since
	PRMerged           PRStatus = "merged"    // the pull request was merged; the task awaits closing
	PRClosedUnmerged   PRStatus = "pr_closed" // the pull request was closed without a merge
	PRClosing          PRStatus = "closing"
	PRClosed           PRStatus = "closed"
	PRDiverged         PRStatus = "diverged" // the app found the pull request otherwise than it expected, and the divergence says how
)

// PullRequest is the PR stage of a task, with everything the app knows about it.
type PullRequest struct {
	Status       PRStatus
	Block        *task.PRBlock
	WorktreePath string
	Branch       string
	BaseBranch   string

	Draft   *task.Draft
	Reports []task.ReviewReport
	// Passes are the passes asked for with the structured format, in order.
	Passes []task.PRPass
	// Pass is the current structured pass, the last of Passes; nil when the
	// review runs a pass in text, asked before the format, or none yet.
	Pass *task.PRPass
	// Unreadable is why the report of the current structured pass, or its
	// rewrite, can't be read, in the words of the product; "" otherwise.
	Unreadable string
	PR         task.PRDetails
	Review     *review.Snapshot
	// Trouble is what went wrong with the pull request since its last review
	// pass; meaningful in PRTrouble.
	Trouble gh.Trouble

	// CheckError is what the last automatic reading of the pull request said
	// when it failed.
	CheckError string
	Close      *task.CloseResult // closed only
	CanClose   bool              // the user may close the task now
	// CloneMissing says the clone of the repository is missing, and the closing
	// waits for it.
	CloneMissing bool

	// Divergence is what the app expected of the pull request and did not
	// find; nil for none.
	Divergence *divergence.Divergence

	SessionStage string // session.PRStage or session.PRReviewStage; "" when none is open
	Session      session.Summary

	// Mode is who reviews the pull request now: the mode of the task, or Manual
	// once the agent review fell back; Fallback says why.
	Mode     reviewmode.Mode
	Fallback task.ReviewFallback
	// Round is how many reports with findings the agent review handed to the
	// implementer; agent mode only.
	Round int
	// FixerStage is session.PRFixStage while the implementer of the review has
	// its conversation open, "" otherwise, and Fixer is its summary.
	FixerStage string
	Fixer      session.Summary
	// FixerStarted says the implementer has a conversation, open or closed.
	FixerStarted bool

	// IndependentReview is the active review of the pull request in the review
	// center; nil when it has none.
	IndependentReview *IndependentReview
}

// IndependentReview is the review of the pull request of a task that runs in
// the review center, on its own.
type IndependentReview struct {
	ID      string
	Number  int  // the pull request
	Working bool // between Apply approved and the push of its commit
}

// noWorktreeDetail is what blocks a task whose worktree the app no longer
// knows about.
const noWorktreeDetail = "the worktree of this task is gone; discard the plan to start over"

// passAskedWithoutHead is what marks a review pass as asked for when git cannot
// say which commit it is about.
const passAskedWithoutHead = "asked"

// Worktree is the worktree of a task, false before it exists.
func (s *Service) Worktree(id string) (worktree.Worktree, bool) {
	return s.worktrees.Get(id)
}

// PullRequest is the PR stage of a task, false before it.
func (s *Service) PullRequest(id string) (PullRequest, bool) {
	t, ok := s.tasks.Get(id)
	if !ok {
		return PullRequest{}, false
	}
	run, ok := s.tasks.PRRun(id)
	if !ok {
		return PullRequest{}, false
	}
	a, _ := s.tasks.Artifacts(id)
	return s.prState(t, run, a.PR), true
}

// prState is everything the app knows about the PR stage of a task: what it
// recorded, what the folder of the task holds, what the session of the stage is
// doing and how far its review got.
func (s *Service) prState(t task.Task, run task.PRRun, art task.PRArtifacts) PullRequest {
	pr := PullRequest{
		Fallback:     run.Fallback,
		Block:        run.Block,
		Reports:      art.Reports,
		PR:           run.PR,
		Trouble:      run.Trouble,
		CheckError:   s.checkError(t.ID),
		Close:        run.Close,
		CloneMissing: s.repositories.Missing(t.RepositoryID),
	}
	if art.Draft.Present {
		draft := art.Draft
		pr.Draft = &draft
	}
	if wt, ok := s.worktrees.Get(t.ID); ok {
		pr.WorktreePath, pr.Branch, pr.BaseBranch = wt.Path, wt.Branch, wt.Base
	}

	if stage := prSessionStage(run.Status); stage != "" {
		if sum, open := s.sessions.Summary(session.Key{TaskID: t.ID, Stage: stage}); open {
			pr.SessionStage, pr.Session = stage, sum
		}
	}
	passes := s.tasks.PRPasses(t.ID)
	pr.Passes = passes
	if pr.Pass = currentPassPtr(passes); pr.Pass != nil {
		pr.Unreadable = s.unreadable(t.ID)
	}
	snap, read := s.review.Snapshot(review.ItemKey(t.ID))
	pr.Review = reading(snap, read)
	if d, ok := s.divergenceOfSlot(t.ID, prSlot); ok {
		pr.Divergence = &d
	}
	pr.Mode = PRReviewModeOf(t, &pr)
	if t.ReviewModes.PRMode() == reviewmode.Agent {
		pr.Round = prRounds(passes)
	}
	fixer, fixerOpen := s.sessions.Summary(prFixKey(t.ID))
	if fixerOpen {
		pr.FixerStage, pr.Fixer = session.PRFixStage, fixer
	}
	pr.FixerStarted = slices.ContainsFunc(s.sessions.Conversations(t.ID), func(c session.Conversation) bool {
		return c.Stage == session.PRFixStage
	})
	ir, found := s.independentReview(t, run)
	if found {
		pr.IndependentReview = &ir
	}
	facts := prFacts{
		idle:      pr.Session.Idle && pr.SessionStage != "",
		paused:    pausedAtRest(pr.Session) && pr.SessionStage != "",
		passAsked: s.passAsked(t.ID) != "",
		pass:      pr.Pass,
		agent:     prAgentReviewed(t, run),
		fixerBusy: fixerWorking(fixer, fixerOpen),
		headMoved: read && snap.Head != "" && snap.Head != run.ReviewedCommit,
	}
	facts.heldByReview = found && ir.Working && facts.agent
	// A divergence shows once the session of the stage rests: one that works
	// still has the floor.
	facts.diverged = pr.Divergence != nil && (facts.idle || facts.paused || pr.SessionStage == "")
	pr.Status = prStatus(run, art, facts, snap, read)
	pr.CanClose = canClose(pr.Status, pr.CheckError) && !pr.CloneMissing
	return pr
}

// isPRStage says whether a conversation belongs to the PR stage.
func isPRStage(stage string) bool {
	return stage == session.PRStage || stage == session.PRReviewStage || stage == session.PRFixStage
}

// canClose says when the closing of a task is the user's to ask for: the merge
// was confirmed, or the merge could not be checked.
func canClose(status PRStatus, checkError string) bool {
	switch status {
	case PRMerged:
		return true
	case PRDone, PRTrouble:
		return checkError != ""
	default:
		return false
	}
}

// prSessionStage is the session the PR stage has open at a status, "" for the
// statuses that have none.
func prSessionStage(status task.PRStatus) string {
	switch status {
	case task.PRDrafting, task.PROpening:
		return session.PRStage
	case task.PRReviewing, task.PRWaitingChecks, task.PRCommitting, task.PRPushing:
		// The conversation of the review, when there is one, stays in sight
		// while the next pass waits for the checks.
		return session.PRReviewStage
	case task.PRPreparing, task.PRBlocked, task.PRDone, task.PRClosing, task.PRClosed:
		return ""
	default:
		return ""
	}
}

// prFacts is what the app knows about the PR stage of a task beyond its record
// and its artifacts.
type prFacts struct {
	idle      bool         // the session of the stage is open and at rest
	paused    bool         // the session of the stage is open, paused, with nothing queued
	diverged  bool         // the pull request has a divergence and the session of the stage does not work
	passAsked bool         // a review pass was asked for and its report is not in yet
	pass      *task.PRPass // the current structured pass; nil for a pass in text or none
	agent     bool         // the agent reviews the pull request
	fixerBusy bool         // the implementer is open and not at rest
	headMoved bool         // the branch is on a commit no report covered
	// heldByReview: agent mode, the independent review works on the code, and
	// the loop waits for it.
	heldByReview bool
}

// prStatus turns what the app recorded, the artifacts on disk, what else it
// knows about the stage and the last reading of the worktree into the state the
// pull request is shown in.
func prStatus(run task.PRRun, art task.PRArtifacts, facts prFacts, snap review.Snapshot, read bool) PRStatus {
	if facts.diverged {
		return PRDiverged
	}
	switch run.Status {
	case task.PRPreparing:
		return PRPreparing
	case task.PRBlocked:
		return PRBlocked
	case task.PRDrafting:
		switch {
		case !facts.idle:
			return PRDrafting
		case !art.Draft.Present:
			return PRAwaitingReply
		default:
			return PRDraftReady
		}
	case task.PROpening:
		return PROpening
	case task.PRReviewing:
		return reviewingStatus(run, art, facts, snap, read)
	case task.PRWaitingChecks:
		return PRWaitingChecks
	case task.PRCommitting:
		return PRCommitting
	case task.PRPushing:
		return PRPushing
	case task.PRDone:
		return awaitingStatus(run)
	case task.PRClosing:
		return PRClosing
	case task.PRClosed:
		return PRClosed
	default:
		return PRPreparing
	}
}

// awaitingStatus is a pull request out of the app's hands, whose review is
// over: what GitHub says about it is what the stage is shown as.
func awaitingStatus(run task.PRRun) PRStatus {
	switch run.PR.State {
	case task.PRStateMerged:
		return PRMerged
	case task.PRStateClosed:
		return PRClosedUnmerged
	default:
		if run.Trouble.Any() {
			return PRTrouble
		}
		return PRDone
	}
}

// reviewingStatus is what a pull request under review is shown as: the pass
// that runs, the report the agent still owes, the report that closed it, the
// implementer at work, or how far the user got with the changes it made. A
// structured pass is read from its row, in the order of the table below: the
// first line that fits decides. A pass in text, which has no row, is read from
// the last report and the reviewer at rest.
func reviewingStatus(
	run task.PRRun, art task.PRArtifacts, facts prFacts, snap review.Snapshot, read bool,
) PRStatus {
	if facts.pass == nil {
		return textStatus(art, facts, snap, read)
	}
	pass := *facts.pass
	changed := read && snap.Err == "" && snap.Total > 0
	// The changes of a pass the implementer works on are not ready to review: the
	// pass is shown as addressed while it does.
	switch {
	case pass.Sent() && (facts.fixerBusy || facts.agent):
		// With the agent review, the second is transient: the evaluation asks the
		// reviewer for the local pass.
		return PRAddressingReview
	case pass.Sent() && !changed && pass.Changed:
		// The instant between the pass resolved and the end of the review.
		return awaitingStatus(run)
	case pass.Sent():
		if !changed {
			return PRInReview // the divergence of the pass that changed nothing is open
		}
		return changesStatus(snap)
	case !pass.Recorded && facts.idle:
		return PRAwaitingReply
	case !pass.Recorded, !facts.idle && !facts.paused:
		// The reviewer works: on the report of the pass, or on its rewrite.
		return PRReviewing
	case facts.agent && pass.Clean && changed && !facts.headMoved:
		if facts.heldByReview {
			return PRWaitingReview
		}
		return PRCommitting // transient: the evaluation that follows has the changes committed
	case facts.agent:
		if facts.heldByReview {
			return PRWaitingReview
		}
		// Transient: the evaluation that follows hands the report over, falls back,
		// asks the pass after a commit, or ends the review.
		return PRReviewing
	case pass.Clean && changed:
		return changesOrAddressing(snap, facts)
	case pass.Clean:
		return PRDone // transient: the evaluation that follows finishes the review, or asks the pass after a commit
	case !pass.Decided() || len(pass.Approved()) > 0:
		return PRAwaitingDecision
	case changed:
		return changesOrAddressing(snap, facts)
	default:
		return awaitingStatus(run)
	}
}

// changesOrAddressing is the state of the changes the user reviews: the
// implementer working on them keeps the review from starting.
func changesOrAddressing(snap review.Snapshot, facts prFacts) PRStatus {
	if facts.fixerBusy {
		return PRAddressingReview
	}
	return changesStatus(snap)
}

// textStatus is what a pull request under review shows when its pass was asked
// in text, before the structured format, or none was asked yet.
func textStatus(art task.PRArtifacts, facts prFacts, snap review.Snapshot, read bool) PRStatus {
	if !facts.idle {
		return PRReviewing
	}
	last, ok := lastReport(art)
	if !ok || facts.passAsked {
		// The agent rested without the report of the pass it was asked for.
		return PRAwaitingReply
	}
	if last.Clean {
		// Transient: the evaluation that records it follows.
		return PRDone
	}
	if !read || snap.Err != "" || snap.Total == 0 {
		return PRAwaitingDecision
	}
	return changesStatus(snap)
}

// changesStatus is how far the user got with the changes of a pass.
func changesStatus(snap review.Snapshot) PRStatus {
	if snap.Staged < snap.Total {
		return PRInReview
	}
	return PRReadyToApprove
}

// lastReport is the report of the pass that ran last, if any was written.
func lastReport(art task.PRArtifacts) (task.ReviewReport, bool) {
	if len(art.Reports) == 0 {
		return task.ReviewReport{}, false
	}
	return art.Reports[len(art.Reports)-1], true
}

// beginPR moves a task whose steps are all committed to the PR stage and puts it
// under preparation. The caller holds the lock of the task.
func (s *Service) beginPR(ctx context.Context, t task.Task) error {
	if _, err := s.tasks.SetStage(ctx, t.ID, task.StagePR, false); err != nil {
		return err
	}
	// The steps are over: what is watched from here on is the review of the pull
	// request, and it is tracked again when a pass asks for changes.
	s.review.Forget(review.ItemKey(t.ID))
	if _, err := s.tasks.SetPRRun(ctx, t.ID, task.PRPreparing, nil); err != nil {
		return err
	}
	s.log.Info("pr stage started", "task", t.ID)
	s.spawnPRWork(t.ID, s.preparePR)
	return nil
}

// spawnPRWork runs work on the PR stage of a task, unless the flow is closed or
// the task already has work under way. The context is born here so that a
// cancellation between the spawn and the first call reaches it.
func (s *Service) spawnPRWork(id string, work func(context.Context, string)) {
	s.trySpawnPRWork(id, work)
}

// trySpawnPRWork is spawnPRWork that says whether the work started: false when
// the flow is closed or the stage is busy.
func (s *Service) trySpawnPRWork(id string, work func(context.Context, string)) bool {
	l := s.lockOf(id)

	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return false
	}
	if l.pr != nil && l.pr.running {
		// The stage is busy: the work is asked for again by the evaluation that
		// follows the one under way, which decides on the state it leaves.
		l.pr.pending = true
		s.mu.Unlock()
		return false
	}
	ctx, cancel := context.WithCancel(context.Background())
	l.pr = &prWork{running: true, cancel: cancel}
	// Counted before the lock is released, so that Close never misses it.
	s.spawned.Go(func() {
		defer s.finishPRWork(id)
		work(ctx, id)
	})
	s.mu.Unlock()
	return true
}

// finishPRWork forgets the work of the PR stage and releases its context. A
// work refused while this one ran is not lost: the evaluation that follows
// starts it, now that the stage is free.
func (s *Service) finishPRWork(id string) {
	l := s.lockOf(id)

	s.mu.Lock()
	w := l.pr
	l.pr = nil
	s.mu.Unlock()

	if w == nil {
		return
	}
	if w.cancel != nil {
		w.cancel()
	}
	if w.pending {
		s.Check(id)
	}
}

// abortPRWork cancels the work of the PR stage of a task, if there is any. It
// does not wait: what a cancelled goroutine finds is a state it may not write.
func (s *Service) abortPRWork(id string) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	if l.pr != nil && l.pr.cancel != nil {
		l.pr.cancel()
	}
}

// preparePR says whether the task can have a pull request at all and, when it
// can, opens the session that drafts it or picks up the pull request that is
// already there. It runs on the goroutine of the stage, so it never holds the
// lock of the task while it talks to git or to GitHub.
func (s *Service) preparePR(ctx context.Context, id string) {
	t, ok := s.prTask(ctx, id)
	if !ok {
		return
	}
	wt, ok := s.worktrees.Get(id)
	if !ok {
		s.blockPR(id, task.PRBlockNoWorktree, noWorktreeDetail)
		return
	}

	base, err := s.worktrees.Base(ctx, wt)
	if err != nil {
		s.blockPRUnlessCancelled(ctx, id, task.PRBlockGitFailed, err)
		return
	}

	if err = s.ghAuth(ctx); err != nil {
		s.blockPRUnlessCancelled(ctx, id, ghReason(err), err)
		return
	}
	run, _ := s.tasks.PRRun(id)
	pr, d, err := s.lookupPR(ctx, t, wt, base, run)
	switch {
	case err == nil && d != nil:
		// The conversation that drafts is there for the user to talk to about it.
		s.startDraft(ctx, t, wt, base)
		s.diverge(ctx, t, session.PRStage, d.Kind, d.Facts)
	case err == nil && pr.Number > 0:
		s.recordPR(id, pr, false)
	case err == nil, errors.Is(err, gh.ErrNoPR):
		s.startDraft(ctx, t, wt, base)
	default:
		s.blockPRUnlessCancelled(ctx, id, ghReason(err), err)
	}
}

// checkPR reads the pull request of a task again, which is what says that
// someone opened it while the draft waited and, later, that the user merged it.
// It runs on the goroutine of the stage.
func (s *Service) checkPR(ctx context.Context, id string) {
	t, ok := s.prTask(ctx, id)
	if !ok {
		return
	}
	wt, ok := s.worktrees.Get(id)
	if !ok {
		return
	}
	run, hasRun := s.tasks.PRRun(id)
	if !hasRun {
		return
	}
	if run.PR.Number == 0 {
		s.checkDraftedPR(ctx, t, wt, run)
		return
	}
	// A task whose review is over, closed clean or with every finding of its
	// pass discarded, is waiting for the merge: the reading tells what became
	// of the pull request, not what the app does next.
	awaiting := awaitingMerge(run, currentPassPtr(s.tasks.PRPasses(id)))

	pr, err := s.viewPR(ctx, wt, run)
	if err == nil {
		s.setCheckError(id, "")
		s.recordPR(id, pr, awaiting)
		return
	}
	if ctx.Err() != nil {
		return
	}
	if awaiting {
		// A reading that fails says nothing about the merge, and the user knows
		// better than the app: the closing is offered with the warning.
		s.setCheckError(id, err.Error())
		s.log.Warn("read pull request failed", "task", id, "error", err)
		s.notify(id)
		return
	}
	// A reading that fails says nothing about the pull request: the state stays
	// where it is and the next evaluation asks again.
	s.log.Warn("read pull request failed", "task", id, "error", err)
}

// notify says that something the app only keeps in memory about a task
// changed, which is how a failed reading of a pull request reaches the screen.
func (s *Service) notify(id string) {
	if s.onChange != nil {
		s.onChange(id)
	}
}

// prTask is the task a PR work belongs to, ok only while the task is still in
// the PR stage and the work was not cancelled.
func (s *Service) prTask(ctx context.Context, id string) (task.Task, bool) {
	if ctx.Err() != nil || s.isClosed() {
		return task.Task{}, false
	}
	t, ok := s.tasks.Get(id)
	if !ok || t.Stage != task.StagePR {
		return task.Task{}, false
	}
	return t, true
}

// ghAuth asks gh whether it is there and logged in.
func (s *Service) ghAuth(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, prCheckTimeout)
	defer cancel()

	return s.gh.Auth(ctx)
}

// viewPR asks gh for the pull request a task recorded, by its number: the
// branch of the task is not always the one it comes from. A run with no number
// reads the branch of the worktree.
func (s *Service) viewPR(ctx context.Context, wt worktree.Worktree, run task.PRRun) (gh.PR, error) {
	ctx, cancel := context.WithTimeout(ctx, prCheckTimeout)
	defer cancel()

	if run.PR.Number > 0 {
		return s.gh.ViewPR(ctx, wt.Path, strconv.Itoa(run.PR.Number))
	}
	return s.gh.ViewPR(ctx, wt.Path, wt.Branch)
}

// recordPR stores the pull request a reading found and hands the task to its
// review. With detailsOnly, the review of the task is over and the task waits
// for the merge: only what GitHub says about the pull request changes. A task whose
// review is under way keeps its status: the pull request was found, and marked
// in the conversation, when the review began.
func (s *Service) recordPR(id string, pr gh.PR, detailsOnly bool) {
	ctx, cancel := context.WithTimeout(context.Background(), evaluateTimeout)
	defer cancel()

	details := prDetails(pr)
	run, err := s.tasks.SetPRDetails(ctx, id, details)
	if err != nil {
		s.log.Error("record pull request failed", "task", id, "error", err)
		return
	}
	s.clearDivergence(ctx, id, recordedKinds...)
	if detailsOnly {
		if details.State == task.PRStateOpen {
			s.recordTrouble(ctx, id, run, pr.Checks)
		}
		s.log.Info("pull request read", "task", id, "state", string(details.State))
		s.Check(id)
		return
	}
	if inReview(run.Status) {
		s.log.Info("pull request read", "task", id, "state", string(details.State))
		s.Check(id)
		return
	}
	if _, err := s.tasks.SetPRRun(ctx, id, task.PRReviewing, nil); err != nil {
		s.log.Error("record reviewing pull request failed", "task", id, "error", err)
		return
	}
	s.sessions.MarkPROpened(ctx, session.Key{TaskID: id, Stage: session.PRStage}, pr.Number, pr.Base)
	s.log.Info("pull request found", "task", id, "number", pr.Number)
	s.Check(id)
}

// recordedKinds are the divergences a recorded pull request ends: the ones that
// are about finding it, opening it or drafting it.
var recordedKinds = slices.Concat(
	prFoundKinds, prDraftKinds, []divergence.Kind{divergence.KindPRNotOpened},
)

// clearDivergence ends the divergences of a kind a task has.
func (s *Service) clearDivergence(ctx context.Context, id string, kinds ...divergence.Kind) {
	if err := s.clearSlot(ctx, id, prSlot, kinds...); err != nil {
		s.log.Error("clear divergence failed", "task", id, "error", err)
	}
}

// inReview reports whether the review of a pull request already began and is
// not over.
func inReview(status task.PRStatus) bool {
	return status == task.PRReviewing || status == task.PRWaitingChecks || status == task.PRCommitting ||
		status == task.PRPushing
}

// prDetails is what the app records of a reading of a pull request.
func prDetails(pr gh.PR) task.PRDetails {
	return task.PRDetails{
		Number:    pr.Number,
		URL:       pr.URL,
		State:     task.PRState(pr.State),
		Base:      pr.Base,
		Head:      pr.Head,
		CheckedAt: time.Now().UTC(),
		Checks:    pr.Checks.Checks,
		Mergeable: pr.Checks.Mergeable,
		MergedBy:  pr.MergedBy,
		MergedAt:  pr.MergedAt,
	}
}

// startDraft opens the session that writes the draft of a task that has no pull
// request yet.
func (s *Service) startDraft(ctx context.Context, t task.Task, wt worktree.Worktree, base string) {
	dbCtx, cancel := context.WithTimeout(context.Background(), evaluateTimeout)
	defer cancel()

	repo, err := s.repositoryOf(t)
	if err != nil {
		s.blockPR(t.ID, task.PRBlockGitFailed, err.Error())
		return
	}
	if _, err := s.tasks.SetPRRun(dbCtx, t.ID, task.PRDrafting, nil); err != nil {
		s.log.Error("record drafting pull request failed", "task", t.ID, "error", err)
		return
	}
	if ctx.Err() != nil {
		return
	}
	if err := s.sessions.Start(dbCtx, prInfo(t, wt, base, repo), false); err != nil {
		// The session records a process that fails in the conversation itself.
		s.log.Error("start pr session failed", "task", t.ID, "error", err)
	}
	s.log.Info("draft started", "task", t.ID, "worktree", wt.Path)
}

// blockPR records why the PR stage of a task cannot go on, in the words of the
// tool that refused.
func (s *Service) blockPR(id string, reason task.PRBlockReason, detail string) {
	ctx, cancel := context.WithTimeout(context.Background(), evaluateTimeout)
	defer cancel()

	s.setOpenBlocked(id, false)
	block := &task.PRBlock{Reason: reason, Detail: detail}
	if _, err := s.tasks.SetPRRun(ctx, id, task.PRBlocked, block); err != nil {
		s.log.Error("record blocked pull request failed", "task", id, "error", err)
		return
	}
	s.log.Warn("pull request blocked", "task", id, "reason", string(reason))
}

// blockPRUnlessCancelled blocks the PR stage over a failure, unless the work
// was cancelled: then whoever cancelled it decides what the stage becomes.
func (s *Service) blockPRUnlessCancelled(
	ctx context.Context, id string, reason task.PRBlockReason, err error,
) {
	if ctx.Err() != nil {
		return
	}
	s.blockPR(id, reason, err.Error())
}

// ghReason is what a gh failure blocks the PR stage as.
func ghReason(err error) task.PRBlockReason {
	switch {
	case errors.Is(err, gh.ErrNotFound):
		return task.PRBlockGHMissing
	case errors.Is(err, gh.ErrNotAuthenticated):
		return task.PRBlockGHAuth
	default:
		return task.PRBlockGHFailed
	}
}

// evaluatePR keeps a task in the PR stage in step with its session, its
// artifacts and GitHub. It never talks to the network itself: every reading
// goes out on the goroutine of the stage.
func (s *Service) evaluatePR(ctx context.Context, t task.Task) {
	a, err := s.tasks.Inspect(t.ID)
	if err != nil {
		s.log.Error("inspect artifacts failed", "task", t.ID, "stage", string(t.Stage), "error", err)
		return
	}
	run, ok := s.tasks.PRRun(t.ID)
	if !ok {
		return
	}
	switch run.Status {
	case task.PRDrafting:
		sum, open := s.sessions.Summary(session.Key{TaskID: t.ID, Stage: session.PRStage})
		// A pull request opened by hand while the draft waits is found by asking
		// GitHub, and the draft the agent left, or did not, is read from disk.
		if open && sum.Idle {
			s.spawnPRWork(t.ID, s.checkPR)
		}
	case task.PROpening:
		// openWork, started by the approval of the draft and by the resume of the
		// stage, is what acts; asked again here, it runs once the work that kept
		// the stage busy when the draft was approved is over.
		s.spawnPRWork(t.ID, s.openWork)
	case task.PRPushing:
		s.spawnPRWork(t.ID, s.pushWork)
	case task.PRCommitting:
		if back, done := s.evaluatePRCommit(ctx, t, run); done {
			// The commit landed the task back in its review, and the pass it asks
			// for starts in this very evaluation.
			s.evaluateReview(ctx, t, back, a.PR)
		}
	case task.PRReviewing:
		s.evaluateReview(ctx, t, run, a.PR)
	case task.PRWaitingChecks:
		// The readings of GitHub, on the goroutine of the stage and on the poll,
		// are what move this state. The first one is asked for again when the
		// stage was busy as the wait began, so that it does not wait for the poll.
		if s.checksUnread(t.ID) {
			s.spawnPRWork(t.ID, s.readChecks)
		}
	case task.PRClosing:
		// The closing the user asked for, and the one a reading in flight kept
		// from starting when they asked.
		s.spawnPRWork(t.ID, s.closeWork)
	case task.PRDone:
		if prAgentReviewed(t, run) && run.PR.State == task.PRStateOpen && run.Trouble.Any() {
			// A check that failed or a conflict since the last pass is a new round
			// of the agent review, which no one has to ask for.
			if err := s.askAgain(ctx, t.ID, run); err != nil {
				s.log.Error("ask pr review again failed", "task", t.ID, "error", err)
			}
		}
		s.review.Forget(review.ItemKey(t.ID))
	case task.PRPreparing, task.PRBlocked, task.PRClosed:
		// Nothing of these is the user's to review.
		s.review.Forget(review.ItemKey(t.ID))
	}
	if run.Status == task.PRClosed {
		s.archive(ctx, t)
	}
}

// evaluateReview drives the review of a pull request: it starts the
// conversation of the reviewer, records the report a pass leaves behind, hands
// the changes to the user and asks for a new pass once they are committed.
func (s *Service) evaluateReview(ctx context.Context, t task.Task, run task.PRRun, art task.PRArtifacts) {
	wt, ok := s.worktrees.Get(t.ID)
	if !ok {
		return
	}
	if run.PR.Number > 0 && !s.pushed(ctx, wt, cmp.Or(run.PR.Head, wt.Branch)) && !s.reviewWorking(t, run) &&
		s.pushAllowed(ctx, t.ID, wt) {
		// The commit of the task is not on the pull request yet: the app pushes it.
		if _, err := s.tasks.SetPRRun(ctx, t.ID, task.PRPushing, nil); err != nil {
			s.log.Error("record pushing pull request failed", "task", t.ID, "error", err)
			return
		}
		s.spawnPRWork(t.ID, s.pushWork)
		return
	}

	key := prReviewKey(t.ID)
	sum, open := s.sessions.Summary(key)
	exists := open
	if !open {
		var err error
		if exists, err = s.sessions.Exists(ctx, key); err != nil {
			s.log.Error("open pr session failed", "task", t.ID, "error", err)
			return
		}
		if exists {
			// The conversation of the review is one for the whole review: a pass
			// that follows the end of an earlier one, or a restart, finds it closed.
			s.reopenReviewer(ctx, t, wt, run)
			if sum, open = s.sessions.Summary(key); !open {
				return
			}
		}
	}

	passes := s.tasks.PRPasses(t.ID)
	if !exists || (len(passes) == 0 && len(art.Reports) == 0) {
		// The first pass of the task, or one that Review again or Review myself
		// undid: it waits for the checks first.
		s.firstPass(ctx, t, wt, run, exists)
		return
	}

	pass, structured := currentPass(passes)
	if structured {
		updated, recorded, ok := s.evaluateReport(ctx, t, wt, run, key, sum.Idle, pass)
		if !ok {
			return
		}
		run, pass = updated, recorded
		switch {
		case prAgentReviewed(t, run):
			s.evaluateAgentPR(ctx, t, wt, run, pass, sum)
			return
		case pass.Clean:
			s.evaluateCleanPR(ctx, t, wt, run, sum)
			return
		case pass.AllDiscarded() && prOver(run):
			s.finishReview(ctx, t, run, key)
			return
		}
	} else {
		if report, isNew := newReport(art, run.ReportedPass); isNew {
			updated, recorded := s.recordReport(ctx, t, wt, key, report)
			if !recorded {
				return
			}
			run = updated
		}
		last, hasReport := lastReport(art)
		if !hasReport {
			return
		}
		if last.Clean {
			if s.passAsked(t.ID) != "" {
				// A pass was asked for after this report: the task waits for the
				// report of that one.
				return
			}
			s.finishReview(ctx, t, run, key)
			return
		}
	}

	// A pass that asks for changes is reviewed like a step: the user reads what
	// the implementer did, file by file, in the worktree of the task. A structured
	// pass paused before it was sent keeps showing the changes, so they are still
	// watched; the next pass waits for the session to be resumed. While the
	// implementer works on the findings, nothing is ready to review, so nothing is
	// watched.
	restReviewer := sum.Idle || (structured && !pass.Sent() && pausedAtRest(sum))
	fixer, fixerOpen := s.sessions.Summary(prFixKey(t.ID))
	working := fixerWorking(fixer, fixerOpen)
	s.review.Track(review.ItemKey(t.ID), wt, restReviewer && !working)
	if !sum.Idle || working {
		return
	}
	if structured {
		s.evaluatePassWork(ctx, t, run, pass)
		if s.resolvedWithoutCommit(ctx, t, wt, run, pass) {
			return
		}
	}
	s.passDue(ctx, t, wt, run)
}

// reopenReviewer opens again the conversation of the reviewer of a pull
// request, which was closed. Reopening renders no prompt: what the app reads
// from GitHub belongs to the pass that is asked.
func (s *Service) reopenReviewer(ctx context.Context, t task.Task, wt worktree.Worktree, run task.PRRun) {
	repo, err := s.repositoryOf(t)
	if err != nil {
		s.log.Error("open pr session failed", "task", t.ID, "error", err)
		return
	}
	base := s.reviewBase(ctx, wt, run)
	info := prReviewInfo(t, wt, base, repo, run.PR, run.ReportedPass+1, nil, s.tasks.PRPasses(t.ID))
	if err := s.sessions.Open(ctx, info); err != nil {
		s.log.Error("open pr session failed", "task", t.ID, "error", err)
	}
}

// firstPass asks for the first pass of the review of a pull request, or the
// one that follows a review undone: it waits for the checks, and then starts
// the conversation of the reviewer, or asks the one that exists.
func (s *Service) firstPass(ctx context.Context, t task.Task, wt worktree.Worktree, run task.PRRun, exists bool) {
	if _, ok := s.receive(ctx, t, wt, run); !ok {
		return
	}
	checks := s.takeChecks(t.ID)
	if checks == nil {
		// A wait that could not be recorded is begun again by the evaluation
		// that follows, which finds the review still without its pass.
		_ = s.beginChecksWait(ctx, t.ID, true)
		return
	}
	if exists {
		s.askPass(ctx, t, wt, run, prReviewKey(t.ID), cmp.Or(s.headOf(ctx, wt), passAskedWithoutHead), checks)
		return
	}
	s.startReview(ctx, t, wt, run, checks)
}

// passDue asks for the pass a new commit, or a pass asked again, is owed: the
// branch is on a commit no report covered. It waits for the checks first.
func (s *Service) passDue(ctx context.Context, t task.Task, wt worktree.Worktree, run task.PRRun) {
	head := s.headOf(ctx, wt)
	if head == "" || head == run.ReviewedCommit || s.passAsked(t.ID) == head {
		return
	}
	// A commit that moved the branch is the one a divergence asked for.
	s.clearDivergence(ctx, t.ID, divergence.KindCommitMissing)
	// A pass that changed nothing is answered by the commit as well.
	s.clearDivergence(ctx, t.ID, divergence.KindNoChanges)
	if s.slotDiverged(t.ID, prSlot) {
		// Any other divergence, such as a rejected push, leaves the head off the
		// remote: neither the checks nor a pass are read of it.
		return
	}
	// The pass covers the commits the review of the review center pushed too.
	moved, ok := s.receive(ctx, t, wt, run)
	if !ok {
		return
	}
	if moved {
		head = s.headOf(ctx, wt)
	}
	checks := s.takeChecks(t.ID)
	if checks == nil {
		// A wait that could not be recorded is begun again by the evaluation
		// that follows, which finds the new head still without its pass. A
		// reviewed commit that is empty is a pass asked again, with nothing
		// pushed: a reading without checks is believed at once.
		_ = s.beginChecksWait(ctx, t.ID, run.ReviewedCommit != "")
		return
	}
	if s.resolvedByCommit(ctx, t, wt, run, head, checks) {
		return
	}
	s.askPass(ctx, t, wt, run, prReviewKey(t.ID), head, checks)
}

// evaluateCleanPR is what follows a clean report of a pull request the user
// reviews: the pass a commit is owed, the review of changes that no one
// committed, or the end of the review.
func (s *Service) evaluateCleanPR(
	ctx context.Context, t task.Task, wt worktree.Worktree, run task.PRRun, reviewer session.Summary,
) {
	status, err := s.worktrees.Status(ctx, wt)
	if err != nil {
		s.log.Warn("read worktree failed", "task", t.ID, "path", wt.Path, "error", err)
		return
	}
	if status.Head != run.ReviewedCommit {
		// The commit that came after a clean report is covered by a pass of its
		// own.
		if reviewer.Idle {
			s.passDue(ctx, t, wt, run)
		}
		return
	}
	if !status.Clean() {
		// Changes the report did not cover go to the review by stage: the
		// fallback of the agent review with changes in the loop, or a change by
		// hand.
		fixer, fixerOpen := s.sessions.Summary(prFixKey(t.ID))
		s.review.Track(review.ItemKey(t.ID), wt, reviewer.Idle && !fixerWorking(fixer, fixerOpen))
		return
	}
	s.finishReview(ctx, t, run, prReviewKey(t.ID))
}

// evaluatePRCommit decides what became of the commit the app asked for. It
// answers with the run the task goes back to reviewing with, and false while
// the commit turn is not over.
func (s *Service) evaluatePRCommit(ctx context.Context, t task.Task, run task.PRRun) (task.PRRun, bool) {
	key := s.prCommitKey(t.ID)
	sum, open := s.sessions.Summary(key)
	if !open || !sum.Idle {
		return task.PRRun{}, false
	}
	// The commit turn is over: decide on a reading newer than it, not on one
	// the debounce still owes.
	snap, read := s.review.Refresh(review.ItemKey(t.ID))
	if !read || snap.Err != "" {
		return task.PRRun{}, false
	}

	back, err := s.tasks.SetPRRun(ctx, t.ID, task.PRReviewing, nil)
	if err != nil {
		s.log.Error("record reviewing pull request failed", "task", t.ID, "error", err)
		return task.PRRun{}, false
	}
	if snap.Head == "" || snap.Head == run.ReviewedCommit {
		// The agent finished its turn and the branch is where it was: whatever
		// it did, it did not commit, and the task goes back to the user.
		wt, _ := s.worktrees.Get(t.ID)
		s.diverge(ctx, t, key.Stage, divergence.KindCommitMissing, divergence.Facts{
			Branch: wt.Branch, Commit: task.ShortSHA(run.ReviewedCommit), Files: snap.Total,
			All: prAgentReviewed(t, run),
		})
		s.log.Warn("commit did not happen", "task", t.ID)
		return back, true
	}
	s.markPRCommit(ctx, t.ID, key, snap.Head, run.PR.Number)
	return back, true
}

// prCommitKey is the conversation the commit of a pull request review was
// asked of: the implementer's, or the reviewer's for a commit asked before the
// review had an implementer, which a task that was committing then still waits
// on.
func (s *Service) prCommitKey(id string) session.Key {
	hasFixer := slices.ContainsFunc(s.sessions.Conversations(id), func(c session.Conversation) bool {
		return c.Stage == session.PRFixStage
	})
	if _, open := s.sessions.Summary(prFixKey(id)); open || hasFixer {
		return prFixKey(id)
	}
	return prReviewKey(id)
}

// markPRCommit records in the conversation of the review the commit that went
// to pull request number.
func (s *Service) markPRCommit(ctx context.Context, id string, key session.Key, head string, number int) {
	commit := git.Commit{SHA: head}
	if wt, ok := s.worktrees.Get(id); ok {
		read, err := s.worktrees.Commit(ctx, wt, head)
		if err != nil {
			// The commit is a fact of the branch; its subject is a nicety.
			s.log.Warn("read commit failed", "task", id, "error", err)
		} else {
			commit = read
		}
	}
	s.sessions.MarkCommitted(ctx, key, task.ShortSHA(commit.SHA), commit.Subject, false, number)
}

// startReview opens the conversation that reviews the pull request of a task
// and hands it the prompt of the pass it is about to write, with what the app
// read from GitHub before it. The pass it asks is a structured one: its row is
// created here and dropped when the start fails.
func (s *Service) startReview(
	ctx context.Context, t task.Task, wt worktree.Worktree, run task.PRRun, checks *gh.PRChecks,
) {
	repo, err := s.repositoryOf(t)
	if err != nil {
		s.log.Error("start pr review session failed", "task", t.ID, "error", err)
		return
	}
	base := s.reviewBase(ctx, wt, run)
	pass := run.ReportedPass + 1
	// The pass that opens the conversation is a pass asked for: a report the
	// task already has decides nothing until this one writes its own.
	s.setPassAsked(t.ID, cmp.Or(s.headOf(ctx, wt), passAskedWithoutHead))
	if _, err := s.tasks.AskPRPass(ctx, t.ID, pass); err != nil {
		s.setPassAsked(t.ID, "")
		s.log.Error("record pr review pass failed", "task", t.ID, "pass", pass, "error", err)
		return
	}
	s.setUnreadable(t.ID, "")
	s.clearDivergence(ctx, t.ID, reportKinds...)
	if err := s.sessions.Start(ctx, prReviewInfo(t, wt, base, repo, run.PR, pass, checks, s.tasks.PRPasses(t.ID)), false); err != nil {
		s.setPassAsked(t.ID, "")
		s.unaskPass(ctx, t.ID, pass)
		// The session records a process that fails in the conversation itself.
		s.log.Error("start pr review session failed", "task", t.ID, "error", err)
		return
	}
	s.markChecks(ctx, prReviewKey(t.ID), pass, checks)
	s.recordBaseline(ctx, t.ID, checks)
	s.log.Info("pr review started", "task", t.ID, "pass", pass)
}

// recordReport stores the pass a report closed with the commit it covered and
// marks it in the conversation of the review.
func (s *Service) recordReport(
	ctx context.Context, t task.Task, wt worktree.Worktree, key session.Key, report task.ReviewReport,
) (task.PRRun, bool) {
	updated, err := s.tasks.SetPRReviewed(ctx, t.ID, s.headOf(ctx, wt), report.Pass)
	if err != nil {
		s.log.Error("record reviewed pull request failed", "task", t.ID, "error", err)
		return task.PRRun{}, false
	}
	s.setPassAsked(t.ID, "")
	s.sessions.MarkPRReview(ctx, key, report.Pass, report.Clean, -1)
	s.log.Info("pr review written", "task", t.ID, "pass", report.Pass)
	return updated, true
}

// finishReview ends the review of the pull request of a task whose last pass
// found nothing to change, or had every finding discarded once the pull
// request was merged or closed. The task then waits for the merge, and for the
// closing the user asks for after it.
func (s *Service) finishReview(ctx context.Context, t task.Task, run task.PRRun, key session.Key) {
	if _, err := s.tasks.SetPRRun(ctx, t.ID, task.PRDone, nil); err != nil {
		s.log.Error("record done pull request failed", "task", t.ID, "error", err)
		return
	}
	s.review.Forget(review.ItemKey(t.ID))
	if err := s.sessions.Close(ctx, key); err != nil {
		s.log.Error("close pr review session failed", "task", t.ID, "error", err)
	}
	if _, open := s.sessions.Summary(prFixKey(t.ID)); open {
		if err := s.sessions.Close(ctx, prFixKey(t.ID)); err != nil {
			s.log.Error("close pr fix session failed", "task", t.ID, "error", err)
		}
	}
	s.log.Info("pull request reviewed clean", "task", t.ID, "pass", run.ReportedPass)
}

// askPass asks the review session for a new pass over the commit the approval
// produced. The pass it asks is a structured one: its row is created before
// the send and dropped when the send fails.
func (s *Service) askPass(
	ctx context.Context, t task.Task, wt worktree.Worktree, run task.PRRun, key session.Key, head string,
	checks *gh.PRChecks,
) {
	repo, err := s.repositoryOf(t)
	if err != nil {
		s.log.Error("render pr review prompt failed", "task", t.ID, "error", err)
		return
	}
	pass := run.ReportedPass + 1
	base := s.reviewBase(ctx, wt, run)
	info := prReviewInfo(t, wt, base, repo, run.PR, pass, checks, s.tasks.PRPasses(t.ID))
	message, err := s.renderPrompt(prompts.StagePRReview, prReviewVars(info))
	if err != nil {
		s.log.Error("render pr review prompt failed", "task", t.ID, "error", err)
		return
	}
	// One commit asks for one pass, however many evaluations it takes for the
	// report of that pass to land.
	s.setPassAsked(t.ID, head)
	if _, err := s.tasks.AskPRPass(ctx, t.ID, pass); err != nil {
		s.setPassAsked(t.ID, "")
		s.log.Error("record pr review pass failed", "task", t.ID, "pass", pass, "error", err)
		return
	}
	s.setUnreadable(t.ID, "")
	s.clearDivergence(ctx, t.ID, reportKinds...)
	s.markChecks(ctx, key, pass, checks)
	app := session.AppMessage{Text: message, Kind: session.AppPRPass, Pass: pass}
	if err := s.sessions.SendFromApp(ctx, key, app); err != nil {
		s.setPassAsked(t.ID, "")
		s.unaskPass(ctx, t.ID, pass)
		s.log.Error("send pr review prompt failed", "task", t.ID, "error", err)
		return
	}
	s.recordBaseline(ctx, t.ID, checks)
	s.log.Info("pr review pass asked", "task", t.ID, "pass", pass)
}

// unaskPass drops the row of a pass that was never asked.
func (s *Service) unaskPass(ctx context.Context, id string, pass int) {
	if err := s.tasks.UnaskPRPass(ctx, id, pass); err != nil {
		s.log.Error("drop pr review pass failed", "task", id, "pass", pass, "error", err)
	}
}

// markChecks records in the conversation of the review the checks a pass is
// asked with; a pass asked without a reading records nothing.
func (s *Service) markChecks(ctx context.Context, key session.Key, pass int, checks *gh.PRChecks) {
	if checks == nil {
		return
	}
	trouble := checks.Trouble()
	s.sessions.MarkChecksRead(ctx, key, pass, checks.Passed(), len(checks.Checks), trouble.FailedChecks, trouble.Conflict)
}

// newReport is the report of a pass the app has not recorded yet.
func newReport(art task.PRArtifacts, reported int) (task.ReviewReport, bool) {
	last, ok := lastReport(art)
	if !ok || last.Pass <= reported {
		return task.ReviewReport{}, false
	}
	return last, true
}

// headOf is the commit the branch of a worktree is on, "" when git cannot say.
func (s *Service) headOf(ctx context.Context, wt worktree.Worktree) string {
	status, err := s.worktrees.Status(ctx, wt)
	if err != nil {
		s.log.Warn("read worktree failed", "task", wt.TaskID, "path", wt.Path, "error", err)
		return ""
	}
	return status.Head
}

// prReviewVars are the placeholders the prompt of a review pass uses, taken
// from the session it is sent to.
func prReviewVars(info session.TaskInfo) prompts.Vars {
	return prompts.Vars{
		TaskName:     info.Name,
		ArtifactsDir: info.ArtifactsDir,
		PRDPath:      info.PRDPath,
		TechSpecPath: info.TechSpecPath,
		StepsDir:     info.StepsDir,
		OneShotPath:  info.OneShotPath,
		Repository:   info.Repository,
		Branch:       info.Branch,
		BaseBranch:   info.BaseBranch,
		ReviewPath:   info.ReviewPath,
		PRNumber:     info.PRNumber,
		PRURL:        info.PRURL,
		Instructions: info.Instructions,
		Checks:       info.Checks,
		MergeBase:    info.MergeBase,

		ReviewOnly:        info.ReviewOnly,
		DiscardedFindings: info.DiscardedFindings,
	}
}

// passAsked is the commit the app last asked a review pass about.
func (s *Service) passAsked(id string) string {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	return l.passAsked
}

// setPassAsked records the commit a review pass was asked about, "" once the
// report of that pass is in.
func (s *Service) setPassAsked(id, commit string) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	l.passAsked = commit
}

// checkError is what the last automatic reading of the pull request said when
// it failed, "" when the last one worked.
func (s *Service) checkError(id string) string {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	return l.checkError
}

// setCheckError records why a reading of the pull request failed, "" once one
// succeeds.
func (s *Service) setCheckError(id, message string) {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	l.checkError = message
}

// resumePR picks up a task in the PR stage where the app left it. A preparation
// under way holds the lock, and then there is nothing to resume.
func (s *Service) resumePR(ctx context.Context, t task.Task) {
	l := s.lockOf(t.ID)
	if !l.mu.TryLock() {
		return
	}
	defer l.mu.Unlock()

	run, ok := s.tasks.PRRun(t.ID)
	if !ok {
		return
	}
	switch run.Status {
	case task.PRPreparing:
		s.spawnPRWork(t.ID, s.preparePR)
	case task.PRDrafting:
		s.reopenPRSession(ctx, t, run, false)
	case task.PROpening:
		// The app was closed with the opening halfway: it is read again from
		// what GitHub has.
		s.reopenPRSession(ctx, t, run, false)
		s.spawnPRWork(t.ID, s.openResumed)
	case task.PRPushing:
		s.reopenPRSession(ctx, t, run, true)
		s.reopenFixer(ctx, t, run)
		s.spawnPRWork(t.ID, s.pushWork)
	case task.PRReviewing, task.PRCommitting:
		s.reopenPRSession(ctx, t, run, true)
		s.reopenFixer(ctx, t, run)
		// A review whose pass was all discarded waits for the merge, which may
		// have happened while the app was closed.
		if run.Status == task.PRReviewing && awaitingMerge(run, currentPassPtr(s.tasks.PRPasses(t.ID))) &&
			run.PR.Number > 0 && run.PR.State == task.PRStateOpen {
			s.spawnPRWork(t.ID, s.checkPR)
		}
	case task.PRWaitingChecks:
		s.resumeChecksWait(ctx, t, run)
	case task.PRDone:
		// The merge may have happened while the app was closed.
		if run.PR.Number > 0 && run.PR.State != task.PRStateMerged && run.PR.State != task.PRStateClosed {
			s.spawnPRWork(t.ID, s.checkPR)
		}
	case task.PRClosing:
		// The app was closed with git halfway through the closing.
		s.spawnPRWork(t.ID, s.closeWork)
	case task.PRClosed:
		// Nothing runs for a closed task.
	case task.PRBlocked:
		// Nothing runs for a blocked one; the user decides what happens next.
	}
}

// reopenPRSession opens the conversation the task was left in, the one of its
// pull request or the one of its review.
func (s *Service) reopenPRSession(ctx context.Context, t task.Task, run task.PRRun, isReview bool) {
	wt, ok := s.worktrees.Get(t.ID)
	if !ok {
		s.blockPR(t.ID, task.PRBlockNoWorktree, noWorktreeDetail)
		return
	}
	repo, err := s.repositoryOf(t)
	if err != nil {
		s.log.Error("open pr session failed", "task", t.ID, "error", err)
		return
	}
	base := s.baseOf(ctx, wt)

	info := prInfo(t, wt, base, repo)
	if isReview {
		// Reopening renders no prompt: what the app read from GitHub belongs to
		// the pass that starts.
		base = s.reviewBase(ctx, wt, run)
		info = prReviewInfo(t, wt, base, repo, run.PR, run.ReportedPass+1, nil, s.tasks.PRPasses(t.ID))
	}
	if err := s.sessions.Open(ctx, info); err != nil {
		s.log.Error("open pr session failed", "task", t.ID, "error", err)
	}
}

// reviewBase is the ref the review of a pull request compares against: the base
// the pull request goes into, which is not the one the branch came from when the
// user adopted a pull request of another base, and the one the branch came from
// until the pull request is read.
func (s *Service) reviewBase(ctx context.Context, wt worktree.Worktree, run task.PRRun) string {
	if run.PR.Base != "" {
		return "origin/" + run.PR.Base
	}
	return s.baseOf(ctx, wt)
}

// baseOf is the ref the branch of a worktree was created from, "" when git
// cannot say: an empty base is a prompt with one placeholder less, not a
// session that fails to open.
func (s *Service) baseOf(ctx context.Context, wt worktree.Worktree) string {
	base, err := s.worktrees.Base(ctx, wt)
	if err != nil {
		s.log.Warn("read base branch failed", "task", wt.TaskID, "path", wt.Path, "error", err)
		return ""
	}
	return base
}

// tearDownPR ends the pull request stage of a task: its conversations, what the
// app recorded about it and the artifacts it wrote.
func (s *Service) tearDownPR(ctx context.Context, t task.Task) error {
	if _, ok := s.tasks.PRRun(t.ID); !ok {
		return nil
	}
	s.abortPRWork(t.ID)
	s.review.Forget(review.ItemKey(t.ID))

	// A PR stage started again later begins from nothing this one left.
	s.setPassAsked(t.ID, "")
	s.setUnreadable(t.ID, "")
	s.forgetChecks(t.ID)

	if err := s.sessions.Discard(ctx, t.ID, session.PRStage, session.PRReviewStage, session.PRFixStage); err != nil {
		return err
	}
	if err := s.tasks.ClearPRRun(ctx, t.ID); err != nil {
		return err
	}
	if err := s.divergences.ClearItem(ctx, t.ID); err != nil {
		return err
	}
	if err := s.tasks.RemoveArtifacts(ctx, t.ID, task.StagePR); err != nil {
		return err
	}
	s.log.Info("pull request torn down", "task", t.ID)
	return nil
}

// prInfo is what the session of the PR stage needs to know: the worktree it
// runs in, the branch it describes and where the draft goes.
func prInfo(t task.Task, wt worktree.Worktree, base string, repo repository.Repository) session.TaskInfo {
	info := prSessionInfo(t, wt, base, repo)
	info.Stage, info.Prompt = session.PRStage, prompts.StagePR
	info.DraftPath = t.DraftPath()
	info.Choice = t.Models.Stage(models.PR)
	if t.Card != nil {
		info.Card = t.Card.Markdown()
		if t.Card.Local {
			// GitHub knows nothing of the card: the draft never references it.
			info.CardLocal = true
		} else {
			info.CardReference = t.Card.Reference()
		}
	}
	return info
}

// prReviewInfo is what the session that reviews the pull request needs to know,
// with the report of the pass it is about to write, what the app read from
// GitHub before it, nil when it read nothing, and what the user discarded in
// the passes before it.
func prReviewInfo(
	t task.Task, wt worktree.Worktree, base string, repo repository.Repository, pr task.PRDetails, pass int,
	checks *gh.PRChecks, passes []task.PRPass,
) session.TaskInfo {
	info := prSessionInfo(t, wt, base, repo)
	info.Stage, info.Prompt = session.PRReviewStage, prompts.StagePRReview
	info.ReviewPath = t.ReviewPath(pass)
	info.PRNumber, info.PRURL = strconv.Itoa(pr.Number), pr.URL
	info.Choice = t.Models.Stage(models.PRReview)
	// The fixed instructions of the repository are read when the pass begins,
	// so an edit of them reaches the next pass.
	info.Instructions = repo.ReviewInstructions
	info.Checks = checks
	info.MergeBase = "origin/" + base
	info.ReviewOnly = true
	info.DiscardedFindings = discardedFindings(passes, pass)
	return info
}

// prSessionInfo is what both sessions of the PR stage share.
func prSessionInfo(
	t task.Task, wt worktree.Worktree, base string, repo repository.Repository,
) session.TaskInfo {
	return session.TaskInfo{
		ID:           t.ID,
		Name:         t.Name,
		Dir:          wt.Path,
		ArtifactsDir: t.ArtifactsDir,
		PRDPath:      t.PRDPath(),
		TechSpecPath: t.TechSpecPath(),
		StepsDir:     t.StepsDir(),
		OneShotPath:  oneShotPath(t),
		Repository:   repo.FullName(),
		Branch:       wt.Branch,
		BaseBranch:   base,
	}
}

// The ways the flow refuses to act on the pull request of a task.
var (
	ErrNotInPR       = errors.New("flow: task is not in the pull request stage")
	ErrDraftMissing  = errors.New("flow: the draft is not ready")
	ErrEmptyDraft    = errors.New("flow: the draft needs a title and a description")
	ErrPRExists      = errors.New("flow: the pull request is already open")
	ErrNoPullRequest = errors.New("flow: the task has no pull request")
	ErrPRNotBlocked  = errors.New("flow: the pull request stage is not blocked")
	ErrNotClosable   = errors.New("flow: task is not waiting to be closed")
	ErrPRNotMerged   = errors.New("flow: the pull request has not been merged")
	// ErrReviewWorking: the review of the review center works on the code of
	// the same branch, from Apply approved to the push of its commit.
	ErrReviewWorking = errors.New("flow: the review of the pull request in the review center is working on its code")
	// ErrReceiveFailed: the worktree of the task couldn't fast-forward to the
	// commits pushed to its pull request from outside the task.
	ErrReceiveFailed = errors.New("flow: the worktree couldn't receive the commits pushed to the pull request")
)

// prOf is the task a user operation acts on with the run of its PR stage. The
// caller holds the lock of the task.
func (s *Service) prOf(id string) (task.Task, task.PRRun, error) {
	t, ok := s.tasks.Get(id)
	if !ok {
		return task.Task{}, task.PRRun{}, fmt.Errorf("pull request of task %s: %w", id, task.ErrNotFound)
	}
	if t.Stage != task.StagePR {
		return task.Task{}, task.PRRun{}, fmt.Errorf("pull request of a task in %s: %w", t.Stage, ErrNotInPR)
	}
	run, ok := s.tasks.PRRun(id)
	if !ok {
		return task.Task{}, task.PRRun{}, fmt.Errorf("pull request of task %s: %w", id, ErrNotInPR)
	}
	return t, run, nil
}

// OpenPR writes the draft the user approved and has the app push the branch and
// open the pull request from it. The agent is not asked for anything: it only
// must not change the draft while the app reads it.
func (s *Service) OpenPR(ctx context.Context, id, title, body string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, run, err := s.prOf(id)
	if err != nil {
		return err
	}
	if run.Status != task.PRDrafting {
		return fmt.Errorf("open the pull request of task %s: %w", id, ErrDraftMissing)
	}
	title, body = strings.TrimSpace(title), strings.TrimSpace(body)
	if title == "" || body == "" {
		return fmt.Errorf("open the pull request of task %s: %w", id, ErrEmptyDraft)
	}
	if t.Card != nil && !t.Card.Local {
		body = task.EnsureClosingReference(body, *t.Card)
	}
	wt, ok := s.worktrees.Get(id)
	if !ok {
		return fmt.Errorf("open the pull request of task %s: %w", id, ErrNoWorktree)
	}
	repo, err := s.repositoryOf(t)
	if err != nil {
		return err
	}

	key := session.Key{TaskID: id, Stage: session.PRStage}
	if sum, open := s.sessions.Summary(key); open && sum.TurnRunning {
		return fmt.Errorf("open the pull request of task %s: %w", id, ErrStepBusy)
	}

	base := s.baseOf(ctx, wt)
	if err := task.WriteDraft(t.DraftPath(), repo.FullName(), base, title, body); err != nil {
		return err
	}
	if _, err := s.tasks.SetPRRun(ctx, id, task.PROpening, nil); err != nil {
		return err
	}
	s.sessions.MarkDraftApproved(ctx, key, title)
	if err := s.clearSlot(ctx, id, prSlot, openedKinds...); err != nil {
		s.log.Error("clear divergence failed", "task", id, "error", err)
	}
	s.log.Info("pull request opening", "task", id)
	s.spawnPRWork(id, s.openWork)
	return nil
}

// ApprovePR approves the review of the changes a pass of the pull request
// review produced and asks the implementer to commit them. The app pushes the
// commit.
func (s *Service) ApprovePR(ctx context.Context, id string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, run, err := s.prOf(id)
	if err != nil {
		return err
	}
	if prAgentReviewed(t, run) {
		return fmt.Errorf("approve the review of task %s: %w", id, ErrAgentReviewsPR)
	}
	a, err := s.tasks.Inspect(id)
	if err != nil {
		return err
	}
	last, hasReport := lastReport(a.PR)
	if pass, structured := currentPass(s.tasks.PRPasses(id)); structured {
		// A clean pass, one sent to the implementer and one whose findings were all
		// discarded each leave changes that only the user's approval commits.
		allDiscarded := pass.Decided() && len(pass.Approved()) == 0
		if run.Status != task.PRReviewing || !pass.Recorded || (!pass.Clean && !pass.Sent() && !allDiscarded) {
			return fmt.Errorf("approve the review of task %s: %w", id, ErrStepNotReady)
		}
	} else if run.Status != task.PRReviewing || !hasReport || last.Clean {
		return fmt.Errorf("approve the review of task %s: %w", id, ErrStepNotReady)
	}
	snap, read := s.review.Snapshot(review.ItemKey(id))
	if !read || snap.Err != "" || !snap.Ready() {
		return fmt.Errorf("approve the review of task %s: %w", id, ErrStepNotReady)
	}

	if reviewer, open := s.sessions.Summary(prReviewKey(id)); open && !reviewer.Idle && !pausedAtRest(reviewer) {
		return fmt.Errorf("approve the review of task %s: %w", id, ErrStepBusy)
	}
	if err = s.fixerAtRest(ctx, id); err != nil {
		return fmt.Errorf("approve the review of task %s: %w", id, err)
	}
	if s.reviewWorking(t, run) {
		return fmt.Errorf("approve the review of task %s: %w", id, ErrReviewWorking)
	}

	message, err := s.renderPrompt(prompts.StageCommit, commitVars(t))
	if err != nil {
		return err
	}
	if run, err = s.receiveForCode(ctx, t, run); err != nil {
		return fmt.Errorf("approve the review of task %s: %w", id, err)
	}
	if _, err := s.tasks.SetPRRun(ctx, id, task.PRCommitting, nil); err != nil {
		return err
	}
	previous, hadPrevious := s.divergenceOfSlot(id, prSlot)
	s.clearDivergence(ctx, id, divergence.KindCommitMissing)
	app := session.AppMessage{Text: message, Kind: session.AppCommit}
	approved := func() { s.sessions.MarkChangesApproved(ctx, prFixKey(id), snap.Total) }
	if err := s.sendToFixer(ctx, t, run, app, approved); err != nil {
		if _, setErr := s.tasks.SetPRRun(ctx, id, task.PRReviewing, nil); setErr != nil {
			s.log.Error("record reviewing pull request failed", "task", id, "error", setErr)
		}
		if hadPrevious && previous.Kind == divergence.KindCommitMissing {
			s.reopen(ctx, previous)
		}
		return err
	}
	s.log.Info("pr review approved", "task", id, "files", snap.Total)
	return nil
}

// fixerAtRest checks that the implementer of a pull request review, when it
// has a conversation open, is at rest, resuming it when it was paused: what the
// user approves should reach an agent that can answer. A conversation that is
// closed, or that does not exist, is opened by the message itself.
func (s *Service) fixerAtRest(ctx context.Context, id string) error {
	if _, open := s.sessions.Summary(prFixKey(id)); !open {
		return nil
	}
	fixer, err := s.readySession(ctx, prFixKey(id))
	if err != nil {
		return err
	}
	if !fixer.Idle {
		return ErrStepBusy
	}
	return nil
}

// pausedAtRest says a session is paused with no message queued for it: what it
// stopped at is what it shows until it is resumed.
func pausedAtRest(sum session.Summary) bool {
	return sum.Status == session.StatusPaused && sum.PendingCount == 0
}

// readySession is the session of the PR stage, resumed when it was paused, so
// that what the user approves reaches an agent that can answer.
func (s *Service) readySession(ctx context.Context, key session.Key) (session.Summary, error) {
	sum, open := s.sessions.Summary(key)
	if !open {
		return session.Summary{}, session.ErrNotFound
	}
	if sum.Status != session.StatusPaused {
		return sum, nil
	}
	if err := s.sessions.Resume(ctx, key); err != nil {
		return session.Summary{}, err
	}
	sum, open = s.sessions.Summary(key)
	if !open {
		return session.Summary{}, session.ErrNotFound
	}
	return sum, nil
}

// ReviewAgain asks for a new pass of the review of the pull request as it is
// now, in the conversation the reviewer already has. The reports already
// written stay; a pass under way is cut.
func (s *Service) ReviewAgain(ctx context.Context, id string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, run, err := s.prOf(id)
	if err != nil {
		return err
	}
	// A pull request that was closed without a merge, or a task already closing,
	// has no review to ask for.
	reviewable := (run.Status == task.PRReviewing || run.Status == task.PRDone) &&
		run.PR.State != task.PRStateClosed
	if !reviewable || run.PR.Number == 0 {
		return fmt.Errorf("review task %s again: %w", id, ErrNoPullRequest)
	}
	if prAgentReviewed(t, run) && run.Status != task.PRDone {
		return fmt.Errorf("review task %s again: %w", id, ErrAgentReviewsPR)
	}
	if fixer, open := s.sessions.Summary(prFixKey(id)); open && fixer.Status == session.StatusWorking {
		return fmt.Errorf("review task %s again: %w", id, ErrStepBusy)
	}

	if reviewer, open := s.sessions.Summary(prReviewKey(id)); open && reviewer.TurnRunning {
		if err := s.sessions.Interrupt(ctx, prReviewKey(id)); err != nil {
			s.log.Warn("interrupt pr review failed", "task", id, "error", err)
		}
	}
	if pass, structured := currentPass(s.tasks.PRPasses(id)); structured && !pass.Recorded {
		s.undoPass(ctx, t, pass.Pass)
	}
	if err := s.askAgain(ctx, id, run); err != nil {
		return fmt.Errorf("review task %s again: %w", id, err)
	}
	return nil
}

// askAgain has the pass the pull request owes asked for: no report covers the
// head now, which is what has the pass asked for, after a restart or a block
// too, and the checks are read first. The caller holds the lock of the task.
func (s *Service) askAgain(ctx context.Context, id string, run task.PRRun) error {
	if _, err := s.tasks.SetPRReviewed(ctx, id, "", run.ReportedPass); err != nil {
		return err
	}
	s.log.Info("pr review restarted", "task", id, "pass", run.ReportedPass+1)
	// Nothing was pushed: a reading without checks is believed at once.
	return s.beginChecksWait(ctx, id, false)
}

// undoPass drops a pass that was asked and has no report: its row, its file
// and what the app kept in memory about it.
func (s *Service) undoPass(ctx context.Context, t task.Task, pass int) {
	s.unaskPass(ctx, t.ID, pass)
	if err := os.Remove(t.ReviewPath(pass)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		s.log.Warn("remove pr review report failed", "task", t.ID, "pass", pass, "error", err)
	}
	s.setPassAsked(t.ID, "")
	s.setUnreadable(t.ID, "")
}

// DiscardDraft throws away the draft of a task and prepares the stage again. It
// is refused once the pull request exists.
func (s *Service) DiscardDraft(ctx context.Context, id string) error {
	s.abortPRWork(id)

	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, run, err := s.prOf(id)
	if err != nil {
		return err
	}
	if run.PR.Number != 0 {
		return fmt.Errorf("discard the draft of task %s: %w", id, ErrPRExists)
	}
	if run.Status != task.PRDrafting && run.Status != task.PRBlocked {
		return fmt.Errorf("discard the draft of task %s: %w", id, ErrDraftMissing)
	}

	if err := s.sessions.Discard(ctx, id, session.PRStage); err != nil {
		return err
	}
	if err := os.Remove(t.DraftPath()); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("remove draft %s: %w", t.DraftPath(), err)
	}
	if _, err := s.tasks.SetPRRun(ctx, id, task.PRPreparing, nil); err != nil {
		return err
	}
	if err := s.clearSlot(ctx, id, prSlot); err != nil {
		return err
	}
	s.log.Info("draft discarded", "task", id)
	s.spawnPRWork(id, s.preparePR)
	return nil
}

// RetryPR prepares a blocked PR stage again, which is what the user asks for
// after fixing whatever git or gh complained about.
func (s *Service) RetryPR(ctx context.Context, id string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	_, run, err := s.prOf(id)
	if err != nil {
		return err
	}
	if run.Status != task.PRBlocked {
		return fmt.Errorf("retry the pull request of task %s: %w", id, ErrPRNotBlocked)
	}
	// What failed is what is repeated: the opening, with the draft the user
	// approved, or the whole preparation of the stage.
	if run.Block != nil && run.Block.Reason == task.PRBlockReceiveFailed && run.PR.Number > 0 {
		// The worktree did not take the commits of the pull request: only the
		// receiving is repeated, and the review goes on from where it was.
		if _, err := s.tasks.SetPRRun(ctx, id, task.PRReviewing, nil); err != nil {
			return err
		}
		s.log.Info("pull request retried", "task", id)
		s.spawnPRWork(id, s.receiveWork)
		return nil
	}
	if run.Block != nil && run.Block.Reason == task.PRBlockPushFailed && run.PR.Number > 0 {
		// The commit of the review did not go up: only the push is repeated.
		if _, err := s.tasks.SetPRRun(ctx, id, task.PRPushing, nil); err != nil {
			return err
		}
		s.log.Info("pull request retried", "task", id)
		s.spawnPRWork(id, s.pushWork)
		return nil
	}
	fromOpen := s.takeOpenBlocked(id)
	if reopens := run.Block != nil && run.PR.Number == 0 && (fromOpen ||
		run.Block.Reason == task.PRBlockOpenFailed || run.Block.Reason == task.PRBlockPushFailed); reopens {
		if _, err := s.tasks.SetPRRun(ctx, id, task.PROpening, nil); err != nil {
			return err
		}
		s.log.Info("pull request retried", "task", id)
		s.spawnPRWork(id, s.openWork)
		return nil
	}
	if _, err := s.tasks.SetPRRun(ctx, id, task.PRPreparing, nil); err != nil {
		return err
	}
	s.log.Info("pull request retried", "task", id)
	s.spawnPRWork(id, s.preparePR)
	return nil
}

// RefreshPR reads the pull request of a task again. It returns as soon as the
// reading is scheduled; what it finds reaches the user as state.
func (s *Service) RefreshPR(_ context.Context, id string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	_, run, err := s.prOf(id)
	if err != nil {
		return err
	}
	if run.Status == task.PRWaitingChecks {
		s.spawnPRWork(id, s.readChecks)
		return nil
	}
	s.spawnPRWork(id, s.checkPR)
	return nil
}

// PollChecks asks GitHub again about every pull request whose checks a pass is
// waiting for. internal/app calls it on a timer shorter than the one of
// PollPRs; each reading goes out on the goroutine of its task and never blocks
// the caller.
func (s *Service) PollChecks() {
	if s.isClosed() {
		return
	}
	for _, t := range s.tasks.List() {
		if t.Stage != task.StagePR {
			continue
		}
		run, ok := s.tasks.PRRun(t.ID)
		if !ok || run.Status != task.PRWaitingChecks {
			continue
		}
		s.spawnPRWork(t.ID, s.readChecks)
	}
}

// PollPRs asks GitHub again about every pull request whose checks a pass is
// waiting for, and every one whose merge the app is waiting for. internal/app
// calls it on a timer; each reading goes out on the goroutine of its task and
// never blocks the caller.
func (s *Service) PollPRs() {
	if s.isClosed() {
		return
	}
	for _, t := range s.tasks.List() {
		if t.Stage != task.StagePR {
			continue
		}
		run, ok := s.tasks.PRRun(t.ID)
		if !ok {
			continue
		}
		switch run.Status {
		case task.PRWaitingChecks:
			s.spawnPRWork(t.ID, s.readChecks)
		default:
			if !awaitingMerge(run, currentPassPtr(s.tasks.PRPasses(t.ID))) || run.PR.Number == 0 ||
				run.PR.State == task.PRStateMerged || run.PR.State == task.PRStateClosed {
				// A merged pull request has nothing more to say; a closed one is
				// asked again only when the user says so. Nothing else is read on
				// a timer.
				continue
			}
			s.spawnPRWork(t.ID, s.checkPR)
		}
	}
}
