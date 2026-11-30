package selfcontext

import (
	"cmp"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/flow"
	"github.com/guilhermt/myspec/internal/reviewmode"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
	"github.com/guilhermt/myspec/internal/worktree"
)

// TaskInput is what the state of a task is rendered from, as the flow and the
// sessions have it now.
type TaskInput struct {
	Task       task.Task
	Repository string // owner/name; "" when the repository is no longer registered
	Stage      string // the session the state goes to, as session.Key.Stage
	Artifacts  task.Artifacts
	Steps      []flow.StepState
	Worktree   *worktree.Worktree // nil before the worktree exists
	PR         *flow.PullRequest  // nil before the PR stage
	Sessions   map[session.Key]session.Summary
	// Divergences are the ones the task has open, one per conversation at most.
	Divergences []divergence.Divergence
	Now         time.Time
}

// Task is the state of a task for one of its sessions.
func Task(in TaskInput) string {
	lines := []string{
		header("task", in.Now),
		fmt.Sprintf("Task: %s · %s", in.Task.Name, labelOf(modeLabels, in.Task.Mode)),
	}
	if in.Repository != "" {
		lines = append(lines, "Repository: "+in.Repository)
	}
	lines = append(lines,
		fmt.Sprintf("This conversation: %s (%s) · %s", conversationName(in.Stage), in.Stage, relation(in)),
		stageLine(in),
		documentsLine(in),
	)
	lines = append(lines, stepLines(in.Steps)...)
	lines = append(lines, worktreeLine(in))
	if in.PR != nil {
		lines = append(lines, prLine(*in.PR))
	}
	lines = append(lines, conversationsLine(in.Task.ID, in.Stage, in.Sessions))
	return block(append(lines, divergenceLines(shownDivergence(in.Divergences, in.Stage))...))
}

// shownDivergence is the one divergence the block of a conversation tells: the
// one of the part of the task the conversation belongs to, else the oldest of
// the task. The list comes by when each started.
func shownDivergence(list []divergence.Divergence, stage string) *divergence.Divergence {
	for i := range list {
		if sameSlot(list[i].Stage, stage) {
			return &list[i]
		}
	}
	if len(list) == 0 {
		return nil
	}
	return &list[0]
}

// sameSlot says whether two conversations share a divergence: the implementer
// and the reviewer of a step, or the three conversations of the PR stage.
func sameSlot(a, b string) bool {
	return slotOf(a) == slotOf(b)
}

// slotOf names the part of the task a conversation belongs to.
func slotOf(stage string) string {
	if n, ok := session.ParseStepReviewStage(stage); ok {
		return session.StepStage(n)
	}
	switch stage {
	case session.PRStage, session.PRReviewStage, session.PRFixStage:
		return session.PRStage
	}
	return stage
}

// relation says how the stage of the conversation stands to the task.
func relation(in TaskInput) string {
	t := in.Task
	if n, ok := stepNumber(in.Stage); ok {
		return stepRelation(t, n, in.Steps)
	}
	switch in.Stage {
	case session.PRStage, session.PRReviewStage, session.PRFixStage:
		if t.Stage == task.StagePR {
			return "the task is in the PR stage"
		}
		return "the PR stage has not come yet"
	}
	at, mine := t.Mode.Index(t.Stage), t.Mode.Index(task.Stage(in.Stage))
	switch {
	case mine < at:
		return "its stage is done"
	case mine == at:
		return "the task is in this stage"
	}
	return "its stage has not come yet"
}

// stepRelation says how the step n of a conversation stands to the task.
func stepRelation(t task.Task, n int, steps []flow.StepState) string {
	switch {
	case t.Stage == task.StagePR:
		return "its step is done"
	case t.Stage != task.StageImplementation:
		return "its step has not started"
	}
	for _, st := range steps {
		if st.Step.Number != n {
			continue
		}
		switch st.Status {
		case flow.StepDone:
			return "its step is done"
		case flow.StepNotStarted:
			return "its step has not started"
		default:
			return "its step is active"
		}
	}
	return "its step has not started"
}

// stageLine is the stage of the task, with the steps committed and the ones
// active, or the pull request it is on.
func stageLine(in TaskInput) string {
	line := "Stage: " + labelOf(stageLabels, in.Task.Stage)
	switch {
	case in.Task.Stage == task.StageImplementation && len(in.Steps) > 0:
		done := 0
		for _, st := range in.Steps {
			if st.Status == flow.StepDone {
				done++
			}
		}
		line += fmt.Sprintf(" · %d of %d steps committed", done, len(in.Steps))
		if active := flow.ActiveNumbers(in.Steps); len(active) > 0 {
			numbers := make([]string, len(active))
			for i, n := range active {
				numbers[i] = strconv.Itoa(n)
			}
			line += fmt.Sprintf(" · %d active (%s %s)", len(active), plural(len(active), "step", "steps"), strings.Join(numbers, ", "))
		}
	case in.Task.Stage == task.StagePR && in.PR != nil:
		line += " · " + prStatusLabel(*in.PR)
	}
	return line
}

// documentsLine lists the documents of the task that exist, with their paths.
func documentsLine(in TaskInput) string {
	t, a := in.Task, in.Artifacts
	var parts []string
	if a.PRD {
		parts = append(parts, "PRD "+t.PRDPath())
	}
	if a.TechSpec {
		parts = append(parts, "Tech spec "+t.TechSpecPath())
	}
	if a.OneShot {
		parts = append(parts, "One-Shot document "+t.OneShotPath())
	}
	if a.Plan.Present && t.Mode == task.ModeStructured {
		counts := fmt.Sprintf("%d steps", len(a.Plan.Steps))
		if len(a.Plan.Problems) > 0 {
			counts += fmt.Sprintf(", %d problems", len(a.Plan.Problems))
		}
		parts = append(parts, fmt.Sprintf("Plan %s (%s)", t.StepsDir(), counts))
	}
	if a.PR.Draft.Present {
		parts = append(parts, "Draft of the pull request "+t.DraftPath())
	}
	if len(parts) == 0 {
		return "Documents: none yet"
	}
	return "Documents: " + strings.Join(parts, "; ")
}

// stepLines list the steps, one per line, under a title; none without steps.
func stepLines(steps []flow.StepState) []string {
	if len(steps) == 0 {
		return nil
	}
	lines := []string{"Steps:"}
	for i := range steps {
		lines = append(lines, stepLine(steps[i]))
	}
	return lines
}

// stepLine is one step: where it stands and what is worth knowing of it.
func stepLine(st flow.StepState) string {
	line := fmt.Sprintf("- %d · %s · %s", st.Step.Number, st.Step.Title, labelOf(stepStatusLabels, st.Status))
	if st.Status != flow.StepNotStarted && st.Status != flow.StepDone {
		line += " · active · review " + labelOf(reviewModeLabels, st.ReviewMode)
	}
	switch st.Status {
	case flow.StepAgentReview:
		line += fmt.Sprintf(" · pass %d", st.ReviewPass)
	case flow.StepAddressingReview:
		line += fmt.Sprintf(" · round %d", st.ReviewRound)
	case flow.StepResolvingConflict:
		line += fmt.Sprintf(" · resolving a conflict in %d %s", len(st.Conflicts), plural(len(st.Conflicts), "file", "files"))
	case flow.StepBlocked:
		if st.Block != nil {
			line += " · " + strings.ReplaceAll(string(st.Block.Reason), "_", " ")
		}
	case flow.StepDone:
		line += " · " + shortSHA(st.CommitSHA) + " " + st.CommitSubject
	default: // the other statuses say all in their label
	}
	return line
}

// shortSHA is the first seven characters of a commit.
func shortSHA(sha string) string {
	if len(sha) > 7 {
		return sha[:7]
	}
	return sha
}

// worktreeLine is where the conversation works: the place of its own in a
// conversation of a step that has one, else the worktree of the task; "" before
// the worktree exists.
func worktreeLine(in TaskInput) string {
	wt := in.Worktree
	if wt == nil {
		return ""
	}
	if n, ok := stepNumber(in.Stage); ok {
		for _, st := range in.Steps {
			if st.Step.Number == n && st.WorktreePath != "" && st.WorktreePath != wt.Path {
				return fmt.Sprintf("Worktree: %s · branch %s, made from the branch of the task %s",
					st.WorktreePath, cmp.Or(st.Branch, "of its own"), cmp.Or(wt.Branch, "(detached HEAD)"))
			}
		}
	}
	branch := "detached HEAD"
	if wt.Branch != "" {
		branch = "branch " + wt.Branch
	}
	return fmt.Sprintf("Worktree: %s · %s · base %s", wt.Path, branch, wt.Base)
}

// prLine is the pull request of the task, opened or not.
func prLine(pr flow.PullRequest) string {
	status := prStatusLabel(pr)
	if pr.PR.Number == 0 {
		line := "Pull request: not opened yet · " + status
		if pr.Draft != nil {
			line += fmt.Sprintf(" · draft %q", pr.Draft.Title)
		}
		return line
	}
	head, base := pr.PR.Head, prBase(pr)
	if head == "" {
		head = pr.Branch
	}
	line := fmt.Sprintf("Pull request: #%d %s · %s · %s into %s · checks %s",
		pr.PR.Number, pr.PR.URL, status, head, base, checksText(pr.PR.Checks, pr.PR.Checks != nil))
	if merge := mergeText(pr.PR.Mergeable, base); merge != "" {
		line += " · " + merge
	}
	line += " · review " + labelOf(reviewModeLabels, pr.Mode)
	if pr.Mode == reviewmode.Agent {
		line += fmt.Sprintf(" · round %d of %d", pr.Round, flow.MaxPRReviewRounds)
	}
	if pr.Pass != nil {
		line += fmt.Sprintf(" · pass %d", pr.Pass.Pass)
	}
	switch pr.PR.State {
	case task.PRStateMerged:
		line += fmt.Sprintf(" · merged by %s at %s", pr.PR.MergedBy, clock(pr.PR.MergedAt))
	case task.PRStateClosed:
		line += " · closed without merge"
	default: // still open
	}
	return line
}
