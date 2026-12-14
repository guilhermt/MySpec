package bindings_test

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/bindings"
	"github.com/guilhermt/myspec/internal/deploys"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/flow"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/task"
)

const localBoardID = "11111111-1111-4111-8111-111111111111"

// localCards are an epic with two cards and a card that depends on the first.
func localCards() []localboard.Entry {
	return localboard.View([]localboard.Card{
		{BoardID: localBoardID, Number: 1, Owner: "dev", Name: "web", Title: "Epic", Body: "all of it", Status: localboard.StatusTodo, EpicDraft: true},
		{BoardID: localBoardID, Number: 2, Owner: "dev", Name: "web", Title: "First", Body: "one", Status: localboard.StatusDone, Epic: 1},
		{BoardID: localBoardID, Number: 3, Owner: "dev", Name: "api", Title: "Second", Body: "two", Status: localboard.StatusTodo, Epic: 1, Dependencies: []int{2}},
	})
}

func convertLocal(
	entries []localboard.Entry,
	repos []repository.Repository,
	cardTasks map[string]task.CardTaskIDs,
	cardWork map[string]task.CardWork,
	uses map[int]discussion.CardUse,
) bindings.Board {
	b := localboard.Board{ID: localBoardID, Title: "Mine", RepositoryIDs: []string{"r-web"}}
	return bindings.FromLocalBoards(
		[]localboard.Board{b},
		func(string) []localboard.Entry { return entries },
		repos,
		func(id string) bool { return id == "r-missing" },
		cardTasks, cardWork, map[string]discussion.Writer{},
		func(string) map[int]discussion.CardUse { return uses },
		nil,
	)[0]
}

func TestFromLocalBoardsCarriesTheBoardWithItsThreeStatuses(t *testing.T) {
	t.Parallel()

	got := convertLocal(nil, nil, nil, nil, nil)

	want := bindings.Board{
		ID: localBoardID, Kind: "local", Title: "Mine", HasStatus: true,
		Statuses: []bindings.BoardStatus{
			{ID: "todo", Name: "Todo"}, {ID: "in_progress", Name: "In progress"}, {ID: "done", Name: "Done", Final: true},
		},
		RepositoryIDs: []string{"r-web"},
		Cards:         []bindings.BoardCard{},
		NewCardStatus: "todo",
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("FromLocalBoards() mismatch (-want +got):\n%s", diff)
	}
}

func TestFromLocalBoardsSumsUpTheDeploysOfTheBoard(t *testing.T) {
	t.Parallel()

	b := localboard.Board{ID: localBoardID, Title: "Mine", RepositoryIDs: []string{"r-web"}}
	configs := []deploys.BoardConfig{
		{BoardID: "other", Enabled: true, Repositories: []deploys.RepositoryConfig{{RepositoryID: "r-1"}, {RepositoryID: "r-2"}}},
		{BoardID: localBoardID, Enabled: true, Repositories: []deploys.RepositoryConfig{{RepositoryID: "r-web"}}},
	}
	convert := func(configs []deploys.BoardConfig) bindings.BoardDeploys {
		return bindings.FromLocalBoards(
			[]localboard.Board{b}, func(string) []localboard.Entry { return nil }, nil,
			func(string) bool { return false }, nil, nil, nil,
			func(string) map[int]discussion.CardUse { return nil }, configs,
		)[0].Deploys
	}

	if got, want := convert(configs), (bindings.BoardDeploys{Configured: true, Enabled: true, Repositories: 1}); got != want {
		t.Errorf("Deploys = %+v, want %+v", got, want)
	}
	if got := convert(nil); got != (bindings.BoardDeploys{}) {
		t.Errorf("Deploys without a configuration = %+v, want the zero value", got)
	}
}

func TestFromLocalBoardsCarriesTheCardWithItsEpicSiblingsAndDependencies(t *testing.T) {
	t.Parallel()

	repos := []repository.Repository{{ID: "r-web", Owner: "dev", Name: "web", Path: "/src/web"}}
	cards := convertLocal(localCards(), repos, nil, nil, nil).Cards

	if len(cards) != 3 {
		t.Fatalf("cards = %d, want 3", len(cards))
	}
	third := cards[2]
	wantIssue := bindings.CardIssue{Key: localBoardID + "#3", Repository: "dev/api", Number: 3, Title: "Second", State: "open"}
	if diff := cmp.Diff(wantIssue, third.CardIssue); diff != "" {
		t.Errorf("card issue mismatch (-want +got):\n%s", diff)
	}
	if third.Status != "Todo" || third.StatusID != "todo" || third.Final {
		t.Errorf("status = %q/%q final %v, want Todo/todo not final", third.Status, third.StatusID, third.Final)
	}
	if third.Epic == nil || third.Epic.Key != localBoardID+"#1" || third.EpicBody != "all of it" {
		t.Errorf("epic = %+v %q, want the epic #1 with its body", third.Epic, third.EpicBody)
	}
	if len(third.Siblings) != 1 || third.Siblings[0].Number != 2 || third.Siblings[0].Status != "Done" || !third.Siblings[0].OnBoard {
		t.Errorf("siblings = %+v, want #2 Done on the board", third.Siblings)
	}
	if len(third.Dependencies) != 1 || third.Dependencies[0].Number != 2 || !third.Dependencies[0].Satisfied {
		t.Errorf("dependencies = %+v, want #2 satisfied", third.Dependencies)
	}
	if third.Assignees == nil || third.Fields == nil || third.PullRequests == nil || third.Dependencies[0].PullRequests == nil {
		t.Errorf("card = %+v, want every list allocated", third)
	}
	if third.SuggestedName != "3-second" {
		t.Errorf("suggested name = %q, want 3-second", third.SuggestedName)
	}
	if first := cards[0]; first.Epic != nil || len(first.Siblings) != 0 {
		t.Errorf("epic card = %+v, want no epic and no siblings", first)
	}
	if !cards[1].Final {
		t.Error("card #2 final = false, want true for a Done card")
	}
}

func TestFromLocalBoardsChoosesWhatStartTaskDoes(t *testing.T) {
	t.Parallel()

	registered := []repository.Repository{
		{ID: "r-web", Owner: "dev", Name: "web", Path: "/src/web"},
		{ID: "r-api", Owner: "dev", Name: "api", Path: "/src/api"}, // registered, not on the board
	}
	tests := []struct {
		name      string
		repos     []repository.Repository
		cardTasks map[string]task.CardTaskIDs
		number    int
		want      string
	}{
		{"a card with an active task", registered, map[string]task.CardTaskIDs{localBoardID + "#3": {Active: "t-1"}}, 3, "has_task"},
		{"an epic", registered, nil, 1, "epic"},
		{"a done card", registered, nil, 2, "done"},
		{"a repository the board does not manage", registered, nil, 3, "add_to_board"},
		{"a repository that is not registered", nil, nil, 3, "add_to_board"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			got := convertLocal(localCards(), tt.repos, tt.cardTasks, nil, nil).Cards[tt.number-1]
			if got.Action != tt.want {
				t.Errorf("action = %q, want %q", got.Action, tt.want)
			}
		})
	}

	web := []localboard.Entry{
		{Card: localboard.Card{BoardID: localBoardID, Number: 1, Owner: "dev", Name: "web", Title: "A"}, Status: localboard.StatusTodo},
	}
	startable := []struct {
		name  string
		repos []repository.Repository
		want  string
	}{
		{"no clone", []repository.Repository{{ID: "r-web", Owner: "dev", Name: "web"}}, "clone"},
		{"a clone the app finds", []repository.Repository{{ID: "r-web", Owner: "dev", Name: "web", Path: "/clone"}}, "start"},
	}
	for _, tt := range startable {
		if got := convertLocal(web, tt.repos, nil, nil, nil).Cards[0].Action; got != tt.want {
			t.Errorf("%s: action = %q, want %q", tt.name, got, tt.want)
		}
	}
	missing := []repository.Repository{{ID: "r-missing", Owner: "dev", Name: "web", Path: "/gone"}}
	board := localboard.Board{ID: localBoardID, Title: "Mine", RepositoryIDs: []string{"r-missing"}}
	got := bindings.FromLocalBoards(
		[]localboard.Board{board}, func(string) []localboard.Entry { return web }, missing,
		func(id string) bool { return id == "r-missing" }, nil, nil, nil, func(string) map[int]discussion.CardUse { return nil }, nil,
	)[0].Cards[0].Action
	if got != "clone_missing" {
		t.Errorf("action with the clone missing = %q, want clone_missing", got)
	}
}

func TestFromLocalBoardsSaysWhyACardCannotBeDeleted(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		cardTasks map[string]task.CardTaskIDs
		uses      map[int]discussion.CardUse
		want      string
	}{
		{"free", nil, nil, ""},
		{"an active task", map[string]task.CardTaskIDs{localBoardID + "#3": {Active: "t-1"}}, nil, "The card has an active task."},
		{"an input", nil, map[int]discussion.CardUse{3: {Kind: discussion.CardUseInput, Discussion: "Plan"}}, "The card is in the discussion Plan."},
		{"an update", nil, map[int]discussion.CardUse{3: {Kind: discussion.CardUseUpdate, Discussion: "Plan"}}, "An update of the card waits in the discussion Plan."},
		{"a reference", nil, map[int]discussion.CardUse{3: {Kind: discussion.CardUseReference, Discussion: "Plan"}}, "A draft of the discussion Plan points at this card."},
		{
			"the task before the discussion",
			map[string]task.CardTaskIDs{localBoardID + "#3": {Active: "t-1"}},
			map[int]discussion.CardUse{3: {Kind: discussion.CardUseInput, Discussion: "Plan"}},
			"The card has an active task.",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			got := convertLocal(localCards(), nil, tt.cardTasks, nil, tt.uses).Cards[2].DeleteBlocked
			if got != tt.want {
				t.Errorf("deleteBlocked = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestFromLocalBoardsCarriesThePullRequestsOfTheTasksOfTheCard(t *testing.T) {
	t.Parallel()

	work := map[string]task.CardWork{localBoardID + "#3": {
		PullRequests: []task.CardPR{{Owner: "dev", Name: "api", Number: 9, URL: "https://github.com/dev/api/pull/9", State: task.PRStateOpen}},
	}}
	got := convertLocal(localCards(), nil, nil, work, nil).Cards[2].PullRequests

	want := []bindings.CardPullRequest{{Repository: "dev/api", Number: 9, URL: "https://github.com/dev/api/pull/9", State: "open"}}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("pull requests mismatch (-want +got):\n%s", diff)
	}
}

func TestSortBoardsMixesBothKindsByTitleIgnoringCase(t *testing.T) {
	t.Parallel()

	got := bindings.SortBoards([]bindings.Board{
		{ID: "b", Title: "roadmap", Kind: "github"},
		{ID: "c", Title: "Alpha", Kind: "local"},
		{ID: "a", Title: "Roadmap", Kind: "local"},
	})

	ids := []string{got[0].ID, got[1].ID, got[2].ID}
	if diff := cmp.Diff([]string{"c", "a", "b"}, ids); diff != "" {
		t.Errorf("order mismatch (-want +got):\n%s", diff)
	}
}

func TestFromRepositoriesCarriesTheLocalBoardsOfARepository(t *testing.T) {
	t.Parallel()

	got := bindings.FromRepositories(
		[]repository.Repository{{ID: "r-1", Owner: "dev", Name: "web"}},
		func(string) bool { return false },
		func(string) (int, int) { return 0, 0 },
		func(string) (int, int) { return 0, 0 },
		func(string) (bool, string) { return false, "" },
		func(string) []string { return []string{"lb-1", "lb-2"} },
		func(string) []string { return []string{"lb-2"} },
	)

	if diff := cmp.Diff([]string{"lb-1", "lb-2"}, got[0].LocalBoardIDs); diff != "" {
		t.Errorf("LocalBoardIDs mismatch (-want +got):\n%s", diff)
	}
	if diff := cmp.Diff([]string{"lb-2"}, got[0].LocalDeployBoardIDs); diff != "" {
		t.Errorf("LocalDeployBoardIDs mismatch (-want +got):\n%s", diff)
	}
}

func TestFromTasksMarksTheCardOfALocalBoardAndKeepsItsEpicKey(t *testing.T) {
	t.Parallel()

	card := &task.Card{
		BoardID: localBoardID, Local: true, Owner: "dev", Name: "web", Number: 3, Title: "Second", Status: "Todo", State: task.IssueOpen,
		Epic: &task.CardEpic{BoardID: localBoardID, Owner: "dev", Name: "web", Number: 1, Title: "Epic"},
	}
	got := bindings.FromTasks(
		[]task.Task{{ID: "task-1", Name: "t", Stage: task.StagePRD, Card: card}},
		func(string) task.Artifacts { return task.Artifacts{} },
		func(string) []flow.StepState { return nil },
		func(string) (flow.PullRequest, bool) { return flow.PullRequest{}, false },
		noWorktree, noConversations, noProposals,
		func(string) (repository.Repository, bool) { return repository.Repository{}, false },
		nil, nil,
	)[0].Card

	if got == nil || !got.Local || got.Key != localBoardID+"#3" || got.URL != "" {
		t.Fatalf("card = %+v, want a local card keyed by board and number", got)
	}
	if got.Epic == nil || got.Epic.Key != localBoardID+"#1" || got.Epic.URL != "" {
		t.Errorf("epic = %+v, want the local key of the epic", got.Epic)
	}
}
