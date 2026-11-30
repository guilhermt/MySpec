package flow

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/guilhermt/myspec/internal/divergence"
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

// MaxReviewRounds is how many reports with changes the agent review hands to
// the implementer of a step before the step goes to the user. The pass that
// checks the last round is the last one.
const MaxReviewRounds = 3

// The ways the flow refuses to act on the review of a step.
var (
	ErrAgentReviewing   = errors.New("flow: the agent reviews the step")
	ErrNoAgentReview    = errors.New("flow: the agent does not review the step")
	ErrReviewModeLocked = errors.New("flow: every step of the task has started")
)

// noReply stands for an implementer that ended its turn without a word.
const noReply = "(The implementer ended its turn without a message.)"

// reportInstructions close the message that hands a report to the
// implementer: what to do about it.
const reportInstructions = "Address every finding of the report. Fix what you agree with; when you disagree " +
	"with a finding, leave the code as it is and say why. End your response with one line per finding, by its " +
	"number: fixed, or contested and why. Do not commit, stage or push: the commit comes once the review is clean."

// stepReviewKey is the session that reviews one step of a task.
func stepReviewKey(taskID string, number int) session.Key {
	return session.Key{TaskID: taskID, Stage: session.StepReviewStage(number)}
}

// agentReviewed reports whether the agent reviews a step now: the step runs in
// agent mode and nothing took its review back to the user.
func agentReviewed(t task.Task, number int, run task.StepRun) bool {
	return t.ReviewModes.Step(number) == reviewmode.Agent && run.Fallback == ""
}

// implementerReply is what the implementer said last, as the reviewer reads it.
func implementerReply(text string) string {
	if strings.TrimSpace(text) == "" {
		return noReply
	}
	return text
}

// reportMessage is what the app tells the implementer of a step when a pass of
// the agent review found changes: the report, and what to do about it.
func reportMessage(path, content string) string {
	return "The agent review of this step found changes. The report is at `" + path + "`:\n\n" +
		strings.TrimSpace(content) + "\n\n" + reportInstructions
}

// passMessage is what the app tells the reviewer of a step once the implementer
// is done with its last report: what the implementer said, and where the
// report of the new pass goes.
func passMessage(reply, path string) string {
	return "The implementer is done with your last report. Its response:\n\n" + reply + "\n\n" +
		"Review the step again, as the instructions of this session say, and write the report of this pass to `" +
		path + "`."
}

// resolutionPassMessage is what the app tells the reviewer of a step once the
// implementer resolved the conflict of the step with the branch of the task: what
// it said, and where the report of the pass over the resolution goes.
func resolutionPassMessage(reply string, files []string, path string) string {
	quoted := make([]string, len(files))
	for i, file := range files {
		quoted[i] = "`" + file + "`"
	}
	return "The commit of this step conflicted with the branch of the task, which moved on while the step ran. " +
		"MySpec applied the work of the step again on the current branch of the task, and the implementer " +
		"resolved the conflict in these files: " + strings.Join(quoted, ", ") + ". Its response:\n\n" + reply +
		"\n\nReview the step again, as the instructions of this session say, with an eye on the resolution: the " +
		"step must still do what it set out to do, and nothing the branch brought may be lost. Write the report " +
		"of this pass to `" + path + "`."
}

// stepReviewInfo is what the session that reviews a step needs to know: the
// worktree and the file of the step, the report of the pass it is about to
// write and what the implementer said last.
func stepReviewInfo(
	t task.Task, step task.Step, wt worktree.Worktree, pass int, reply string, repo repository.Repository,
) session.TaskInfo {
	info := stepInfo(t, step, wt, repo)
	info.Stage, info.Prompt = session.StepReviewStage(step.Number), prompts.StageStepReview
	info.Branch = wt.Branch
	info.ReviewPath = t.StepReportPath(step.Number, pass)
	info.ImplementerReply = reply
	info.Choice = t.Models.Stage(models.StepReview)
	return info
}

// agentState fills in what a started step under the agent review is shown as:
// the pass under way, the report the implementer addresses, or what the
// worktree says once the implementer rests with no pass to ask for.
func agentState(state *StepState, run task.StepRun, implementerIdle bool, snap review.Snapshot, read bool) {
	switch {
	case run.ReviewPass > run.ReportedPass:
		state.Status, state.ReviewPass = StepAgentReview, run.ReviewPass
	case implementerIdle && read && snap.Err != "":
		state.Status = StepReviewFailed
	case implementerIdle && read && snap.Total == 0:
		state.Status = StepNothingToCommit
	case run.ReportedPass > 0:
		// Also the moment between the implementer coming to rest and the pass
		// the evaluation that follows asks for.
		state.Status, state.ReviewRound = StepAddressingReview, run.ReportedPass-run.ConflictPasses
	default:
		state.Status = StepImplementing
	}
}

// openStepReviewer opens the reviewer of a step that had a pass, on the report
// of the last pass asked for, next to the implementer the app opens again.
func (s *Service) openStepReviewer(
	ctx context.Context, t task.Task, step task.Step, wt worktree.Worktree,
	run task.StepRun, repo repository.Repository,
) {
	if run.ReviewPass == 0 {
		return
	}
	info := stepReviewInfo(t, step, wt, run.ReviewPass, "", repo)
	if err := s.sessions.Open(ctx, info); err != nil {
		s.log.Error("open step review session failed", "task", t.ID, "step", step.Number, "error", err)
	}
}

// evaluateAgentReview drives the agent review of a step of a task
// once its implementer rests: it asks for a pass, or acts on the report a pass
// left behind. A reviewer that works, asks, is paused or failed is where the
// step waits, and so is a turn of the implementer that failed, and a divergence
// of the step: the loop does not act on a step the app found otherwise than it
// expected.
func (s *Service) evaluateAgentReview(
	ctx context.Context, t task.Task, step task.Step, wt worktree.Worktree,
	run task.StepRun, implementer session.Summary, snap review.Snapshot,
) {
	if implementer.TurnFailed {
		return
	}
	if reviewer, open := s.sessions.Summary(stepReviewKey(t.ID, step.Number)); open &&
		(!reviewer.Idle || reviewer.TurnFailed) {
		return
	}
	if run.ReviewPass > run.ReportedPass {
		s.evaluateStepReport(ctx, t, step, run, run.ReviewPass)
		return
	}
	if s.slotDiverged(t.ID, stepSlot(step.Number)) {
		return
	}
	if snap.Total == 0 {
		// Nothing to review: the step waits for the user, as it would without
		// the agent review.
		return
	}
	repo, err := s.repositoryOf(t)
	if err != nil {
		s.log.Error("ask step review pass failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	s.askStepPass(ctx, t, step, wt, run, repo, run.ResolutionReview)
}

// evaluateStepReport looks for the report of the pass under way, which the
// reviewer should have written by now. A report that is there ends the
// divergences about it and is acted on, unless the step has another divergence;
// one that isn't, can't be read or could be one of several files is the
// divergence of the step, and the user decides.
func (s *Service) evaluateStepReport(
	ctx context.Context, t task.Task, step task.Step, run task.StepRun, pass int,
) {
	res, err := task.ResolveStepReport(t, step.Number, pass)
	if err != nil {
		s.log.Error("resolve step review report failed", "task", t.ID, "step", step.Number, "pass", pass, "error", err)
		return
	}
	stage := session.StepReviewStage(step.Number)
	facts := divergence.Facts{Pass: pass, Path: stepReportName(step.Number, pass)}
	switch res.Resolution {
	case prreport.ResolutionFound:
		if err := s.clearSlot(ctx, t.ID, stepSlot(step.Number), reportKinds...); err != nil {
			s.log.Error("clear divergence failed", "task", t.ID, "step", step.Number, "error", err)
			return
		}
		if s.slotDiverged(t.ID, stepSlot(step.Number)) {
			return
		}
		s.actOnStepReport(ctx, t, step, run, res.Report)
	case prreport.ResolutionMissing:
		s.diverge(ctx, t, stage, divergence.KindReportMissing, facts)
	case prreport.ResolutionUnreadable:
		facts.Reason = res.Reason
		s.diverge(ctx, t, stage, divergence.KindReportUnreadable, facts)
	case prreport.ResolutionAmbiguous:
		facts.Candidates = res.Candidates
		s.diverge(ctx, t, stage, divergence.KindReportsAmbiguous, facts)
	}
}

// stepReportName is the report of one pass of a step relative to the artifacts
// folder of its task, as a divergence names it.
func stepReportName(number, pass int) string {
	return task.StepReviewsDirName + "/" + task.StepReportFile(number, pass)
}

// askStepReportAgain asks the reviewer of a step for the report of the pass
// under way once more. The pass is recorded as asked for before the message, as
// it is when the app asks for it the first time, and a send that fails brings
// the divergence back. The caller holds the lock of the task.
func (s *Service) askStepReportAgain(ctx context.Context, d divergence.Divergence) error {
	number, _ := session.ParseStepReviewStage(d.Stage)
	t, step, run, err := s.activeStepOf(d.ItemID, number)
	if err != nil {
		return err
	}
	if run == nil || run.Status != task.StepStarted || run.ReviewPass <= run.ReportedPass {
		return fmt.Errorf("ask again about step %d of task %s: %w", step.Number, d.ItemID, ErrStepNotStarted)
	}
	pass := run.ReviewPass
	key := stepReviewKey(d.ItemID, step.Number)
	sum, open := s.sessions.Summary(key)
	if !open {
		return fmt.Errorf("ask again about step %d of task %s: %w", step.Number, d.ItemID, session.ErrNotFound)
	}
	if sum.Status == session.StatusPaused {
		if err := s.sessions.Resume(ctx, key); err != nil {
			return err
		}
	}

	if _, err := s.tasks.SetStepPass(ctx, d.ItemID, step.Number, pass); err != nil {
		return err
	}
	if err := s.clearSlot(ctx, d.ItemID, stepSlot(step.Number), reportKinds...); err != nil {
		return err
	}
	message := session.AppMessage{
		Kind: session.AppAgain, Pass: pass,
		Text: reportAgainMessage(pass, t.StepReportPath(step.Number, pass), d.Facts.Reason),
	}
	if err := s.sessions.SendFromApp(ctx, key, message); err != nil {
		s.reopen(ctx, d)
		return err
	}
	s.log.Info("step review report asked again", "task", d.ItemID, "step", step.Number, "pass", pass)
	return nil
}

// adoptStepReport takes one of the files that could be the report of the pass
// as the report: it is copied to the agreed path, and the evaluation that
// follows reads it. The caller holds the lock of the task.
func (s *Service) adoptStepReport(d divergence.Divergence, choice string) error {
	if !hasCandidate(d, choice) {
		return fmt.Errorf("adopt %q in task %s: %w", choice, d.ItemID, ErrNoCandidate)
	}
	t, ok := s.tasks.Get(d.ItemID)
	if !ok {
		return fmt.Errorf("adopt in task %s: %w", d.ItemID, task.ErrNotFound)
	}
	if err := prreport.AdoptReport(t.ArtifactsDir, choice, d.Facts.Path); err != nil {
		return fmt.Errorf("adopt %q in task %s: %w", choice, d.ItemID, err)
	}
	s.log.Info("step review report adopted", "task", d.ItemID, "path", choice)
	s.Check(d.ItemID)
	return nil
}

// askStepPass asks the reviewer of a step for the pass after the last report:
// the first one opens its conversation with the prompt, and every later one is
// a message of the app in it. A pass over the resolution of a conflict says so
// in its message, and counts as no round of the review.
func (s *Service) askStepPass(
	ctx context.Context, t task.Task, step task.Step, wt worktree.Worktree,
	run task.StepRun, repo repository.Repository, resolution bool,
) {
	pass := run.ReportedPass + 1
	reply := implementerReply(s.sessions.LastReply(stepKey(t.ID, step.Number)))
	// The pass is recorded before it is asked for, so that no evaluation asks
	// for it again while the reviewer starts.
	if _, err := s.tasks.SetStepPass(ctx, t.ID, step.Number, pass); err != nil {
		s.log.Error("record step review pass failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	if resolution {
		if _, err := s.tasks.SetStepResolutionAsked(ctx, t.ID, step.Number); err != nil {
			s.log.Error("record step resolution pass failed", "task", t.ID, "step", step.Number, "error", err)
			s.undoStepPass(ctx, t.ID, step.Number, run, false)
			return
		}
	}
	var err error
	switch {
	case run.ReviewPass == 0:
		// The first pass reviews the whole step, resolution or not.
		err = s.sessions.Start(ctx, stepReviewInfo(t, step, wt, pass, reply, repo), false)
	case resolution:
		message := resolutionPassMessage(reply, run.ConflictFiles, t.StepReportPath(step.Number, pass))
		err = s.sessions.SendFromApp(ctx, stepReviewKey(t.ID, step.Number), session.AppMessage{
			Text: message, Kind: session.AppResolutionPass, Pass: pass, Count: len(run.ConflictFiles),
		})
	default:
		message := passMessage(reply, t.StepReportPath(step.Number, pass))
		err = s.sessions.SendFromApp(ctx, stepReviewKey(t.ID, step.Number), session.AppMessage{
			Text: message, Kind: session.AppPass, Pass: pass,
		})
	}
	if err != nil {
		s.undoStepPass(ctx, t.ID, step.Number, run, resolution)
		s.log.Error("ask step review pass failed", "task", t.ID, "step", step.Number, "pass", pass, "error", err)
		return
	}
	s.log.Info("step review pass asked", "task", t.ID, "step", step.Number, "pass", pass, "resolution", resolution)
}

// undoStepPass takes back the records of a pass whose request did not reach the
// reviewer, so that the next evaluation asks for it again.
func (s *Service) undoStepPass(ctx context.Context, id string, number int, run task.StepRun, resolution bool) {
	if _, err := s.tasks.SetStepPass(ctx, id, number, run.ReviewPass); err != nil {
		s.log.Error("record step review pass failed", "task", id, "step", number, "error", err)
	}
	if resolution {
		if _, err := s.tasks.SetStepResolutionUnasked(ctx, id, number); err != nil {
			s.log.Error("record step resolution pass failed", "task", id, "step", number, "error", err)
		}
	}
}

// actOnStepReport does what the report of the pass under way says: a clean
// one gets the step committed, one with changes goes to the implementer, and
// one with changes after the last round hands the step to the user.
func (s *Service) actOnStepReport(
	ctx context.Context, t task.Task, step task.Step, run task.StepRun, report task.ReviewReport,
) {
	switch {
	case report.Clean:
		s.commitReviewedStep(ctx, t, step, report)
	case report.Pass-run.ConflictPasses > MaxReviewRounds:
		if err := s.fallBack(ctx, t.ID, step.Number, task.FallbackRoundsExhausted); err != nil {
			s.log.Error("record step review fallback failed", "task", t.ID, "step", step.Number, "error", err)
			return
		}
		s.recordStepReport(ctx, t.ID, step.Number, report)
	default:
		s.deliverStepReport(ctx, t, step, run, report)
	}
}

// commitReviewedStep asks the implementer of a step whose report came clean to
// commit every change of the worktree: nobody staged anything.
func (s *Service) commitReviewedStep(ctx context.Context, t task.Task, step task.Step, report task.ReviewReport) {
	vars := commitVars(t)
	vars.CommitAll = true
	message, err := s.renderPrompt(prompts.StageCommit, vars)
	if err != nil {
		s.log.Error("render commit prompt failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	if _, err := s.tasks.SetStepRun(ctx, t.ID, step.Number, task.StepCommitting, nil); err != nil {
		s.log.Error("record committing step failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	app := session.AppMessage{Text: message, Kind: session.AppCommitAll}
	if err := s.sessions.SendFromApp(ctx, stepKey(t.ID, step.Number), app); err != nil {
		if _, setErr := s.tasks.SetStepRun(ctx, t.ID, step.Number, task.StepStarted, nil); setErr != nil {
			s.log.Error("record started step failed", "task", t.ID, "step", step.Number, "error", setErr)
		}
		s.log.Error("send commit prompt failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	s.recordStepReport(ctx, t.ID, step.Number, report)
}

// deliverStepReport hands a report with changes to the implementer of a step,
// which starts the round of that report.
func (s *Service) deliverStepReport(
	ctx context.Context, t task.Task, step task.Step, run task.StepRun, report task.ReviewReport,
) {
	content, err := s.tasks.ReadArtifact(t.ID, task.StepReviewsDirName+"/"+report.File)
	if err != nil {
		s.log.Error("read step review report failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	message := session.AppMessage{
		Text: reportMessage(t.StepReportPath(step.Number, report.Pass), content),
		Kind: session.AppReport, Pass: report.Pass,
		Round: report.Pass - run.ConflictPasses, Rounds: MaxReviewRounds, Count: report.Findings,
	}
	if err := s.sessions.SendFromApp(ctx, stepKey(t.ID, step.Number), message); err != nil {
		s.log.Error("send step review report failed", "task", t.ID, "step", step.Number, "error", err)
		return
	}
	s.recordStepReport(ctx, t.ID, step.Number, report)
}

// recordStepReport records that the app acted on the report of a pass and
// marks it in the conversation of the reviewer.
func (s *Service) recordStepReport(ctx context.Context, id string, number int, report task.ReviewReport) {
	if _, err := s.tasks.SetStepReported(ctx, id, number, report.Pass); err != nil {
		s.log.Error("record step review report failed", "task", id, "step", number, "error", err)
		return
	}
	s.sessions.MarkStepReview(ctx, stepReviewKey(id, number), report.Pass, report.Clean, report.Findings)
	s.log.Info("step review written", "task", id, "step", number, "pass", report.Pass, "clean", report.Clean)
}

// fallBack hands the review of a step to the user for good: from here on the
// step is reviewed as in the manual mode, and the reviewer is left alone.
func (s *Service) fallBack(ctx context.Context, id string, number int, reason task.ReviewFallback) error {
	if _, err := s.tasks.SetStepFallback(ctx, id, number, reason); err != nil {
		return err
	}
	s.log.Info("step review fell back", "task", id, "step", number, "reason", string(reason))
	return nil
}

// ReviewStepMyself takes the review of a step of a task back from the agent:
// the user reviews it from here on, and a pass under way is cut short without a
// report.
func (s *Service) ReviewStepMyself(ctx context.Context, id string, number int) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, step, run, err := s.activeStepOf(id, number)
	if err != nil {
		return err
	}
	if run == nil || run.Status != task.StepStarted || !agentReviewed(t, step.Number, *run) {
		return fmt.Errorf("review step %d of task %s yourself: %w", step.Number, id, ErrNoAgentReview)
	}
	if err := s.fallBack(ctx, id, step.Number, task.FallbackTakenOver); err != nil {
		return err
	}
	// The pass under way is cut short: no report is owed any more.
	if err := s.clearSlot(ctx, id, stepSlot(step.Number), reportKinds...); err != nil {
		return err
	}
	key := stepReviewKey(id, step.Number)
	if sum, open := s.sessions.Summary(key); open && run.ReviewPass > run.ReportedPass && sum.TurnRunning {
		if err := s.sessions.Interrupt(ctx, key); err != nil {
			// The mode already changed: whatever the pass writes, nobody reads.
			s.log.Warn("interrupt step review failed", "task", id, "step", step.Number, "error", err)
		}
	}
	return nil
}

// ReviewModeEditable reports whether a change of the review mode of a task
// still reaches a step: the plan is still to come, or a step of it has not
// started.
func ReviewModeEditable(t task.Task, steps []StepState) bool {
	if t.Mode.Index(t.Stage) < t.Mode.Index(task.StageImplementation) {
		return true
	}
	return t.Stage == task.StageImplementation && slices.ContainsFunc(steps, StepState.ModeEditable)
}

// SetReviewMode changes the review mode of a task, for the steps still to
// start that have no mode of their own.
func (s *Service) SetReviewMode(ctx context.Context, id string, mode reviewmode.Mode) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	t, ok := s.tasks.Get(id)
	if !ok {
		return fmt.Errorf("set the review mode of task %s: %w", id, task.ErrNotFound)
	}
	if !ReviewModeEditable(t, s.Steps(id)) {
		return fmt.Errorf("set the review mode of task %s: %w", id, ErrReviewModeLocked)
	}
	if _, err := s.tasks.SetReviewMode(ctx, id, mode); err != nil {
		return err
	}
	return nil
}

// SetStepReviewMode changes the review mode of a step that has not started.
func (s *Service) SetStepReviewMode(ctx context.Context, id string, number int, mode reviewmode.Mode) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	if err := s.stepModeEditable(id, number); err != nil {
		return err
	}
	if _, err := s.tasks.SetStepReviewMode(ctx, id, number, mode); err != nil {
		return err
	}
	return nil
}

// ClearStepReviewMode makes a step that has not started follow the review mode
// of the task again.
func (s *Service) ClearStepReviewMode(ctx context.Context, id string, number int) error {
	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	if err := s.stepModeEditable(id, number); err != nil {
		return err
	}
	if _, err := s.tasks.ClearStepReviewMode(ctx, id, number); err != nil {
		return err
	}
	return nil
}

// stepModeEditable says whether the review mode of a step can still change:
// the task and the step exist and the step has not started. The caller holds
// the lock of the task.
func (s *Service) stepModeEditable(id string, number int) error {
	if _, ok := s.tasks.Get(id); !ok {
		return fmt.Errorf("change the review mode of step %d: %w", number, task.ErrNotFound)
	}
	steps := s.Steps(id)
	index := slices.IndexFunc(steps, func(st StepState) bool { return st.Step.Number == number })
	if index < 0 {
		return fmt.Errorf("change the review mode of step %d of task %s: %w", number, id, ErrNoStep)
	}
	if !steps[index].ModeEditable() {
		return fmt.Errorf("change the review mode of step %d of task %s: %w", number, id, ErrStepStarted)
	}
	return nil
}
