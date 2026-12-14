package app

import (
	"context"
	"time"

	"github.com/guilhermt/myspec/internal/attention"
	"github.com/guilhermt/myspec/internal/bindings"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/discussionflow"
	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/flow"
	"github.com/guilhermt/myspec/internal/models"
	"github.com/guilhermt/myspec/internal/prreview"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/reviewflow"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
)

// snapshot builds the state the frontend renders. The situations are derived
// from the same readings the tasks are converted from, so that every surface
// agrees with every other. The caller holds publishMu.
func (a *App) snapshot() bindings.State {
	tasks := a.tasks.List()
	summaries := a.sessions.Summaries()
	artifacts := make(map[string]task.Artifacts, len(tasks))
	steps := make(map[string][]flow.StepState, len(tasks))
	prs := make(map[string]flow.PullRequest, len(tasks))
	found := make([]attention.Found, 0, len(tasks)) // one place waits at a time outside implementation
	for _, t := range tasks {
		artifacts[t.ID], steps[t.ID] = a.taskArtifacts(t.ID), a.flow.Steps(t.ID)
		var pr *flow.PullRequest
		if stage, ok := a.flow.PullRequest(t.ID); ok {
			prs[t.ID] = stage
			pr = &stage
		}
		found = append(found, attention.Derive(attention.Input{
			Task: t, Artifacts: artifacts[t.ID], Steps: steps[t.ID], PR: pr, Sessions: summaries,
			Divergences: a.divergences.List(t.ID),
		})...)
	}
	reviews, reviewFound := a.reviewStates()
	found = append(found, reviewFound...)
	discussions, discussionFound := a.discussionStates()
	found = append(found, discussionFound...)
	situations := a.attention.Update(found)

	repositories := a.repositoryStates()
	archivedTasks, archivedReviews, archivedDiscussions := a.tasks.ListArchived(), a.prReviews.ListArchived(), a.discussions.ListArchived()
	start := bindings.WindowStart(time.Now())
	cardTasks := a.tasks.CardTasks()
	state := bindings.State{
		Repositories:     repositories,
		RepositoryFilter: a.repositories.Filter(),
		Theme:            string(a.theme.Preference()),
		SystemDark:       a.theme.SystemDark(),
		// ModelDefaults and ReviewModeDefault are the app's own: every
		// repository sees the same ones.
		ModelDefaults: bindings.FromModelSet(a.models.Defaults()),
		ModelFactory:  bindings.FromModelSet(models.Factory()),
		// ModelCatalog is what the installed CLI offers; like the defaults, it
		// is the app's own.
		ModelCatalog: bindings.FromCatalog(a.models.Catalog(), a.models.CatalogFailure()),
		// Machine is what the last check of the machine found; like the
		// catalog, it is the app's own.
		Machine: a.machineState(),
		// Update is what the last check for a newer version found; like the
		// machine, it is the app's own.
		Update:              a.updateState(),
		ReviewModeDefault:   string(a.reviewModes.Default()),
		PRReviewModeDefault: string(a.reviewModes.PRDefault()),
		Tasks: bindings.FromTasks(
			tasks,
			func(id string) task.Artifacts { return artifacts[id] },
			func(id string) []flow.StepState { return steps[id] },
			func(id string) (flow.PullRequest, bool) { pr, ok := prs[id]; return pr, ok },
			a.flow.Worktree,
			a.sessions.Conversations,
			a.sessions.PlanProposals,
			a.repositories.Get,
			summaries, situations,
		),
		History: bindings.FromArchived(
			since(archivedTasks, start, func(t task.Task) time.Time { return t.ArchivedAt }), a.archivedSources(),
		),
		Boards:  a.boardStates(cardTasks),
		Deploys: bindings.FromDeploys(a.deploys.Overview()),
		ReviewCenter: bindings.FromReviewCenter(
			a.pulls.Readings(), a.pulls.Reading(), a.pulls.ReadAt(), a.pulls.Viewer(), a.pulls.Filters(),
			repositories, a.taskPullRequests(), a.prReviews.ActiveOf, a.boards.CardOfPullRequest,
		),
		Reviews: bindings.FromReviews(reviews, situations, repositories),
		ReviewHistory: bindings.FromArchivedReviews(
			since(archivedReviews, start, func(r prreview.Review) time.Time { return r.ArchivedAt }),
			a.prReviews.Passes, repositories,
		),
		Discussions: bindings.FromDiscussions(
			discussions, situations, a.boards.Get, a.boards.Stored, repositories, a.repositories.Missing, a.localDiscussions(),
		),
		DiscussionHistory: bindings.FromArchivedDiscussions(
			since(archivedDiscussions, start, func(d discussion.Discussion) time.Time { return d.ArchivedAt }),
			a.discussions.Drafts, repositories, a.localDiscussions(),
		),
		NewDiscussionDrafts: bindings.FromNewDiscussionDrafts(a.newDiscussionDrafts.List()),
		HistorySummary:      bindings.FromHistorySummary(archivedTasks, archivedReviews, archivedDiscussions, start),
		CloneFolder:         a.repositories.CloneFolder(),
	}
	for i := range state.Tasks {
		state.Tasks[i].Running = bindings.RunningOf(state.Tasks[i].ID, summaries)
		state.Tasks[i].Divergence = bindings.FromDivergence(prDivergence(a.divergences.List(state.Tasks[i].ID)))
	}
	for i := range state.Reviews {
		state.Reviews[i].Running = bindings.RunningOf(state.Reviews[i].ID, summaries)
		state.Reviews[i].Divergence = bindings.FromDivergence(a.divergences.Get(state.Reviews[i].ID, session.ReviewStage))
	}
	for i := range state.Discussions {
		state.Discussions[i].Running = bindings.RunningOf(state.Discussions[i].ID, summaries)
		state.Discussions[i].Divergence = bindings.FromDivergence(a.divergences.Get(state.Discussions[i].ID, session.DiscussionStage))
	}
	if a.quitAskedNow() {
		state.Quit = bindings.FromQuit(a.sessions.RunningTasks())
	}
	return state
}

// boardStates are the boards of both kinds as the interface sees them, by
// title: the ones of GitHub with their last reading and the local ones with
// their cards.
func (a *App) boardStates(cardTasks map[string]task.CardTaskIDs) []bindings.Board {
	repositories := a.repositories.List()
	writers := a.discussions.CardWriters()
	github := bindings.FromBoards(
		a.boards.List(), a.boards.Stored, a.boards.Reading,
		repositories, a.repositories.Missing, cardTasks,
		writers, a.deploys.Configs(),
	)
	local := bindings.FromLocalBoards(
		a.localBoards.List(), a.localBoards.Entries,
		repositories, a.repositories.Missing, cardTasks, a.tasks.CardWork(),
		writers, a.discussions.LocalCardUses, a.deploys.Configs(),
	)
	return bindings.SortBoards(append(github, local...))
}

// localDiscussions are the local boards the conversion of the discussions reads.
func (a *App) localDiscussions() bindings.LocalDiscussions {
	return bindings.LocalDiscussions{Board: a.localBoards.Get, Entry: a.localBoards.Entry}
}

// repositoryStates are the registered repositories as the interface sees them,
// with the archived discussions each one touched.
func (a *App) repositoryStates() []bindings.Repository {
	repositories := bindings.FromRepositories(
		a.repositories.List(), a.repositories.Missing, a.tasks.Counts, a.prReviews.Counts, a.repositories.Cloning,
		a.localBoards.BoardsOf, a.deploys.LocalMarks,
	)
	counts := bindings.ArchivedDiscussionRepositories(a.discussions.ListArchived(), a.discussions.Drafts, repositories)
	for i := range repositories {
		repositories[i].ArchivedDiscussions = counts[repositories[i].ID]
	}
	return repositories
}

// archivedSources are what the conversion of an archived task reads.
func (a *App) archivedSources() bindings.ArchivedSources {
	return bindings.ArchivedSources{
		Artifacts:    a.taskArtifacts,
		PRRun:        a.tasks.PRRun,
		PRPasses:     a.tasks.PRPasses,
		StepRuns:     a.tasks.StepRuns,
		Repositories: a.repositories.Get,
	}
}

// historySources read the whole History, converted, for the pages of the
// HistoryService.
func (a *App) historySources() bindings.HistorySources {
	return bindings.HistorySources{
		Tasks: func() []bindings.ArchivedTask {
			return bindings.FromArchived(a.tasks.ListArchived(), a.archivedSources())
		},
		Reviews: func() []bindings.ArchivedReview {
			return bindings.FromArchivedReviews(a.prReviews.ListArchived(), a.prReviews.Passes, a.repositoryStates())
		},
		Discussions: func() []bindings.ArchivedDiscussion {
			return bindings.FromArchivedDiscussions(
				a.discussions.ListArchived(), a.discussions.Drafts, a.repositoryStates(), a.localDiscussions(),
			)
		},
	}
}

// since keeps the archived items of a list, newest first, archived at start or after.
func since[T any](list []T, start time.Time, archivedAt func(T) time.Time) []T {
	for i, item := range list {
		if archivedAt(item).Before(start) {
			return list[:i]
		}
	}
	return list
}

// reviewTitle is the title of the notification of a review: the pull request
// as GitHub names it, and its title when the review has one.
func reviewTitle(fullName string, stored prreview.Review) string {
	title := stored.Reference(fullName)
	if stored.Title != "" {
		title += " · " + stored.Title
	}
	return title
}

// reviewStates is what the app knows about every active review, with the
// situations each one waits on the user for.
func (a *App) reviewStates() ([]reviewflow.State, []attention.Found) {
	return reviewStatesOf(a.prReviews.List(), a.reviewFlow.State, a.repositories.Get, a.reviewDivergence)
}

// reviewStatesOf are the states of the reviews of list the flow knows, with
// their situations, each one titled by its pull request.
func reviewStatesOf(
	list []prreview.Review,
	stateOf func(id string) (reviewflow.State, bool),
	repositoryOf func(id string) (repository.Repository, bool),
	divergenceOf func(id string) *divergence.Divergence,
) ([]reviewflow.State, []attention.Found) {
	states := make([]reviewflow.State, 0, len(list))
	found := make([]attention.Found, 0, len(list)) // a review waits on one thing at a time
	for _, stored := range list {
		state, ok := stateOf(stored.ID)
		if !ok {
			continue
		}
		states = append(states, state)
		fullName := ""
		if repo, registered := repositoryOf(stored.RepositoryID); registered {
			fullName = repo.FullName()
		}
		found = append(found, attention.DeriveReview(attention.ReviewInput{
			State: state, Title: reviewTitle(fullName, stored), Divergence: divergenceOf(stored.ID),
		})...)
	}
	return states, found
}

// discussionStates is what the app knows about every active discussion, with
// the situations each one waits on the user for.
func (a *App) discussionStates() ([]discussionflow.State, []attention.Found) {
	list := a.discussions.List()
	states := make([]discussionflow.State, 0, len(list))
	found := make([]attention.Found, 0, len(list)) // a discussion waits on one thing at a time
	for _, stored := range list {
		state, ok := a.discussionFlow.State(stored.ID)
		if !ok {
			continue
		}
		states = append(states, state)
		found = append(found, attention.DeriveDiscussion(attention.DiscussionInput{
			State: state, Title: stored.Title, Divergence: a.divergenceAt(stored.ID, session.DiscussionStage),
		})...)
	}
	return states, found
}

// divergenceAt is the divergence the conversation of an item has open; nil for
// none.
func (a *App) divergenceAt(id, stage string) *divergence.Divergence {
	d, ok := a.divergences.Get(id, stage)
	if !ok {
		return nil
	}
	return &d
}

// reviewDivergence is the divergence the review of a pull request has open.
func (a *App) reviewDivergence(id string) *divergence.Divergence {
	return a.divergenceAt(id, session.ReviewStage)
}

// prDivergence is the divergence of the PR stage of a task, the first one open
// in one of its three conversations; the steps carry their own.
func prDivergence(list []divergence.Divergence) (divergence.Divergence, bool) {
	for _, d := range list {
		if d.Stage == session.PRStage || d.Stage == session.PRReviewStage || d.Stage == session.PRFixStage {
			return d, true
		}
	}
	return divergence.Divergence{}, false
}

// state is the snapshot the frontend asks for. It takes the lock a publish
// takes, so that two readings never update the situations at once.
func (a *App) state() bindings.State {
	a.publishMu.Lock()
	defer a.publishMu.Unlock()

	return a.snapshot()
}

// taskArtifacts is what the last inspection of a task's folder found, which is
// nothing at all for a task the service does not hold.
func (a *App) taskArtifacts(id string) task.Artifacts {
	artifacts, _ := a.tasks.Artifacts(id)
	return artifacts
}

// onArtifact records what changed in the conversation and lets the flow decide.
func (a *App) onArtifact(t task.Task, changes []task.Change) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	key := session.Key{TaskID: t.ID, Stage: string(t.Stage)}
	for _, c := range changes {
		a.sessions.MarkArtifact(ctx, key, session.ArtifactKind(c.Kind), c.First)
	}
	a.flow.Check(t.ID)
}

// emitTranscript sends one change of a conversation to the frontend. The
// conversation has its own event because it changes far more often than the
// rest of the state, and each event is idempotent on its own.
func (a *App) emitTranscript(ev session.TranscriptEvent) {
	wails, _ := a.handles()
	if wails != nil {
		wails.Event.Emit(bindings.EventTranscriptChanged, bindings.FromTranscriptEvent(ev))
	}
}

// emitSituationStarted tells the frontend a situation started, which is what
// the brief highlight of a row or a tab needs. The event leaves before the
// state that brings the situation, and the frontend keeps the highlight by id,
// so the order does not matter.
func (a *App) emitSituationStarted(started attention.Started) {
	if wails, _ := a.handles(); wails != nil {
		wails.Event.Emit(bindings.EventSituationStarted, bindings.FromStarted(started))
	}
}

// publishWindow is the shortest time between two publishes of the state, which
// keeps the bursts of a busy session from flooding the frontend.
const publishWindow = 100 * time.Millisecond

// publish asks for the state to be sent to the frontend; a burst of changes is
// sent at most once per publishWindow, the last change included. It tolerates
// being called before the window exists.
func (a *App) publish() {
	a.publisher.request()
}

// publishNow sends the whole state to the frontend.
func (a *App) publishNow() {
	// Before the startup ends there is no state to send.
	if !a.isReady() {
		return
	}
	a.publishMu.Lock()
	defer a.publishMu.Unlock()

	state := a.snapshot()

	if wails, _ := a.handles(); wails != nil {
		wails.Event.Emit(bindings.EventStateChanged, state)
		a.log.Debug("state published")
	}
}
