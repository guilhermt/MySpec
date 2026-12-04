package flow

import (
	"context"
	"errors"
	"fmt"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/prreport"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
	"github.com/guilhermt/myspec/internal/worktree"
)

// The ways the flow refuses to act on the findings of the pull request of a task.
var (
	ErrNotDeciding     = errors.New("flow: the findings are not being decided")
	ErrNotDecided      = errors.New("flow: a finding is still to decide")
	ErrNothingApproved = errors.New("flow: no finding is approved")
	ErrFindingNotFound = errors.New("flow: the finding no longer exists")
)

// currentPass is the structured pass the review is on: the one of the highest
// number. A task without a row is in a pass in text, or in none.
func currentPass(passes []task.PRPass) (task.PRPass, bool) {
	if len(passes) == 0 {
		return task.PRPass{}, false
	}
	return passes[len(passes)-1], true
}

// currentPassPtr is currentPass for what takes the pass as a pointer, nil when
// there is none.
func currentPassPtr(passes []task.PRPass) *task.PRPass {
	pass, ok := currentPass(passes)
	if !ok {
		return nil
	}
	return &pass
}

// prOver says the reading of GitHub found the pull request merged or closed.
func prOver(run task.PRRun) bool {
	return run.PR.State == task.PRStateMerged || run.PR.State == task.PRStateClosed
}

// awaitingMerge says whether the review of the pull request of a task is
// over and the task waits for the merge: the review closed clean, or the
// current pass had every finding discarded. What GitHub says about the pull
// request is then what the stage is shown as.
func awaitingMerge(run task.PRRun, pass *task.PRPass) bool {
	return run.Status == task.PRDone ||
		(run.Status == task.PRReviewing && pass != nil && pass.AllDiscarded())
}

// evaluateReport keeps the current structured pass in step with its report:
// it records the first readable one, and reads the report of a pass being
// decided again, which is how a rewrite the user asked for in the
// conversation reaches the findings. ok is false while the report is not
// recorded.
func (s *Service) evaluateReport(
	ctx context.Context, t task.Task, wt worktree.Worktree, run task.PRRun, key session.Key, idle bool,
	pass task.PRPass,
) (task.PRRun, task.PRPass, bool) {
	switch {
	case !pass.Recorded:
		if !idle {
			return run, pass, false
		}
		res, err := task.ResolvePRReport(t, pass.Pass)
		if err != nil {
			s.log.Error("resolve pr review report failed", "task", t.ID, "pass", pass.Pass, "error", err)
			return run, pass, false
		}
		facts := divergence.Facts{Pass: pass.Pass, Path: prReportName(pass.Pass)}
		switch res.Resolution {
		case prreport.ResolutionMissing:
			s.diverge(ctx, t, key.Stage, divergence.KindReportMissing, facts)
			return run, pass, false
		case prreport.ResolutionUnreadable:
			facts.Reason = res.Reason
			s.diverge(ctx, t, key.Stage, divergence.KindReportUnreadable, facts)
			return run, pass, false
		case prreport.ResolutionAmbiguous:
			facts.Candidates = res.Candidates
			s.diverge(ctx, t, key.Stage, divergence.KindReportsAmbiguous, facts)
			return run, pass, false
		case prreport.ResolutionFound:
		}
		s.clearDivergence(ctx, t.ID, reportKinds...)
		return s.recordReportOf(ctx, t, wt, run, key, res.Report)

	case idle && !pass.Clean && !pass.Sent():
		report, found, err := prreport.ReadReport(t.ReviewPath(pass.Pass), pass.Pass)
		if err != nil {
			// What was recorded stays: the user decides on it.
			s.reportUnreadable(t.ID, pass.Pass, err)
			return run, pass, true
		}
		if !found {
			return run, pass, true
		}
		settled := s.setUnreadable(t.ID, "")
		updated, changed, err := s.tasks.RecordPRReport(ctx, t.ID, report)
		if err != nil {
			s.log.Error("record pr review report failed", "task", t.ID, "pass", pass.Pass, "error", err)
			return run, pass, true
		}
		if changed {
			s.sessions.MarkPRReviewRevised(ctx, key, pass.Pass, report.Clean, len(report.Findings))
			s.log.Info("pr review report rewritten",
				"task", t.ID, "pass", pass.Pass, "revision", updated.Revision, "findings", len(updated.Findings))
		}
		if settled && !changed {
			s.notify(t.ID)
		}
		return run, updated, true

	default:
		return run, pass, true
	}
}

// recordReportOf records the first readable report of the current structured
// pass. The pass is first recorded as reported, with the commit the branch is
// on as the one the report covered, and only then is the report recorded: the
// next pass is numbered from the pass reported, so a report recorded on a pass
// not reported would have the review ask for that same pass again, which the
// tasks refuse. A report that can't be recorded leaves the pass reported and
// waiting for its report, which the evaluation that follows records, keeping
// the commit recorded first; a pass asked before that becomes the current
// one and leaves it behind.
func (s *Service) recordReportOf(
	ctx context.Context, t task.Task, wt worktree.Worktree, run task.PRRun, key session.Key, report prreport.Report,
) (task.PRRun, task.PRPass, bool) {
	if run.ReportedPass < report.Pass {
		updated, err := s.tasks.SetPRReviewed(ctx, t.ID, s.headOf(ctx, wt), report.Pass)
		if err != nil {
			s.log.Error("record reviewed pull request failed", "task", t.ID, "error", err)
			return run, task.PRPass{}, false
		}
		run = updated
	}
	recorded, _, err := s.tasks.RecordPRReport(ctx, t.ID, report)
	if err != nil {
		s.log.Error("record pr review report failed", "task", t.ID, "pass", report.Pass, "error", err)
		return run, task.PRPass{}, false
	}
	s.setPassAsked(t.ID, "")
	s.setUnreadable(t.ID, "")
	s.sessions.MarkPRReview(ctx, key, report.Pass, report.Clean, len(report.Findings))
	s.log.Info("pr review report recorded",
		"task", t.ID, "pass", report.Pass, "clean", report.Clean, "findings", len(report.Findings))
	return run, recorded, true
}

// reportUnreadable keeps why the report of the current structured pass could
// not be read, so that the review says it instead of waiting for a report that
// will never come.
func (s *Service) reportUnreadable(id string, pass int, err error) {
	if !errors.Is(err, prreport.ErrUnreadable) {
		s.log.Error("read pr review report failed", "task", id, "pass", pass, "error", err)
		return
	}
	s.log.Warn("pr review report is unreadable", "task", id, "pass", pass, "error", err)
	if s.setUnreadable(id, prreport.Reason(err)) {
		s.notify(id)
	}
}

// unreadable is why the report of the current structured pass, or its rewrite,
// can't be read, "" when it can.
func (s *Service) unreadable(id string) string {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	return l.unreadable
}

// setUnreadable records why the report of the current structured pass can't be
// read, "" once one is, and says whether that changed.
func (s *Service) setUnreadable(id, reason string) bool {
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	changed := l.unreadable != reason
	l.unreadable = reason
	return changed
}

// deciding says whether the user may act on pass number, refusing when it is
// not the current one or the current one can't be decided. The caller holds
// the lock of the task.
func (s *Service) deciding(id string, number int) error {
	pass, _ := currentPass(s.tasks.PRPasses(id))
	if err := s.decidable(id, pass); err != nil {
		return err
	}
	if pass.Pass != number {
		return fmt.Errorf("findings of pass %d of task %s: %w", number, id, ErrNotDeciding)
	}
	return nil
}

// decidable says whether the user may act on the current pass, refusing when
// there is none, it was not recorded, is clean or already went to the agent,
// or when the pull request is not under review or is over. The caller holds
// the lock of the task.
func (s *Service) decidable(id string, pass task.PRPass) error {
	t, run, err := s.prOf(id)
	if err != nil {
		return err
	}
	if prAgentReviewed(t, run) || !pass.Recorded || pass.Clean || pass.Sent() || run.Status != task.PRReviewing || prOver(run) {
		return fmt.Errorf("findings of pass %d of task %s: %w", pass.Pass, id, ErrNotDeciding)
	}
	return nil
}

// DecidePRFinding records what the user decided about one finding of the
// current pass of the review of the pull request of a task.
func (s *Service) DecidePRFinding(ctx context.Context, id string, pass, number int, d prreport.Decision) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	if err := s.deciding(id, pass); err != nil {
		return err
	}
	return findingGone(s.tasks.DecidePRFinding(ctx, id, pass, number, d))
}

// SetPRFindingText records the text of one finding as the user left it, which
// is what Apply approved sends.
func (s *Service) SetPRFindingText(ctx context.Context, id string, pass, number int, text string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	if err := s.deciding(id, pass); err != nil {
		return err
	}
	return findingGone(s.tasks.SetPRFindingText(ctx, id, pass, number, text))
}

// findingGone tells a finding a rewrite of the report removed: the task and its
// pass were found under the lock, so what the tasks no longer find is the
// finding.
func findingGone(err error) error {
	if errors.Is(err, task.ErrNotFound) {
		return fmt.Errorf("%w: %w", ErrFindingNotFound, err)
	}
	return err
}

// ApproveRestOfPRFindings approves every finding of the current pass that has
// no decision yet.
func (s *Service) ApproveRestOfPRFindings(ctx context.Context, id string, pass int) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	if err := s.deciding(id, pass); err != nil {
		return err
	}
	return s.tasks.ApproveRestOfPRFindings(ctx, id, pass)
}

// ApplyPRFindings sends the implementer the findings of the current pass the
// user approved, with the ones they discarded, and the review goes on as after
// any pass: the changes, the commit and the next pass.
func (s *Service) ApplyPRFindings(ctx context.Context, id string) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	current, _ := currentPass(s.tasks.PRPasses(id))
	if err := s.decidable(id, current); err != nil {
		return fmt.Errorf("apply the findings of task %s: %w", id, err)
	}
	if !current.Decided() {
		return fmt.Errorf("apply the findings of task %s: %w", id, ErrNotDecided)
	}
	if len(current.Approved()) == 0 {
		return fmt.Errorf("apply the findings of task %s: %w", id, ErrNothingApproved)
	}

	t, run, err := s.prOf(id)
	if err != nil {
		return err
	}
	if s.reviewWorking(t, run) {
		return fmt.Errorf("apply the findings of task %s: %w", id, ErrReviewWorking)
	}
	// The reviewer rests too: a rewrite of the report under way would change the
	// findings.
	sum, err := s.readySession(ctx, prReviewKey(id))
	if err != nil {
		return fmt.Errorf("apply the findings of task %s: %w", id, err)
	}
	if !sum.Idle {
		return fmt.Errorf("apply the findings of task %s: %w", id, ErrStepBusy)
	}
	if err = s.fixerAtRest(ctx, id); err != nil {
		return fmt.Errorf("apply the findings of task %s: %w", id, err)
	}
	// Nothing was written until here: a refusal leaves the findings as they were.
	if run, err = s.receiveForCode(ctx, t, run); err != nil {
		return fmt.Errorf("apply the findings of task %s: %w", id, err)
	}

	if err := s.tasks.MarkPRPassSent(ctx, id, current.Pass); err != nil {
		return fmt.Errorf("apply the findings of task %s: %w", id, err)
	}
	approved, discarded := prreport.Counts(current.Findings)
	s.sessions.MarkFindingsDecided(ctx, prReviewKey(id), current.Pass, approved, discarded)
	app := session.AppMessage{
		Text: prreport.FixMessage(current.Pass, current.Findings), Kind: session.AppApply, Count: approved,
	}
	if err := s.sendToFixer(ctx, t, run, app, nil); err != nil {
		if unmarkErr := s.tasks.UnmarkPRPassSent(ctx, id, current.Pass); unmarkErr != nil {
			s.log.Error("unmark sent pr review pass failed", "task", id, "pass", current.Pass, "error", unmarkErr)
		}
		return fmt.Errorf("apply the findings of task %s: %w", id, err)
	}
	s.log.Info("pr review findings applying",
		"task", id, "pass", current.Pass, "approved", approved, "discarded", discarded)
	return nil
}

// prReportName is the report of one pass of the review of the pull request
// relative to the artifacts folder of its task, as a divergence names it.
func prReportName(pass int) string { return task.PRDirName + "/" + task.ReviewFile(pass) }
