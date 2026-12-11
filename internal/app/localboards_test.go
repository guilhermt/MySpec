package app_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/app"
	"github.com/guilhermt/myspec/internal/bindings"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/store"
	"github.com/guilhermt/myspec/internal/task"
)

const (
	localBoard      = "55555555-5555-4555-8555-555555555555"
	localDiscussion = "66666666-6666-4666-8666-666666666666"
)

// seedLocalBoard stores the repository acme/web, a local board over it with two
// cards (#1 and #2, the second depending on the first), an active discussion
// of the board and a task created from the card #1.
func seedLocalBoard(t *testing.T, dataDir string) {
	t.Helper()
	at := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	seed(t, dataDir, func(st *store.Store) {
		ctx := t.Context()
		repo := repository.Repository{ID: "repo-1", Owner: "acme", Name: "web", Path: "/nowhere/web", CreatedAt: at}
		if err := st.Repositories.Insert(ctx, repo); err != nil {
			t.Fatalf("insert the repository: %v", err)
		}
		b := localboard.Board{ID: localBoard, Title: "Mine", RepositoryIDs: []string{repo.ID}, NextNumber: 1, CreatedAt: at}
		if err := st.LocalBoards.InsertLocalBoard(ctx, b); err != nil {
			t.Fatalf("insert the local board: %v", err)
		}
		d := discussion.Discussion{
			ID: localDiscussion, BoardID: localBoard, BoardKind: discussion.BoardLocal, BoardTitle: "Mine", Title: "Plan",
			Mode: discussion.ModeRefine, ArtifactsDir: filepath.Join(dataDir, "discussions", "local", localBoard, "66666666"),
			CreatedAt: at, UpdatedAt: at,
		}
		if err := st.Discussions.Insert(ctx, d); err != nil {
			t.Fatalf("insert the discussion: %v", err)
		}
		drafts := []discussion.Draft{
			{DiscussionID: d.ID, ID: "one", Position: 0, Kind: discussion.KindNew, Source: discussion.SourceAgent, Owner: "acme", Name: "web", Title: "One", Revision: 1},
			{DiscussionID: d.ID, ID: "two", Position: 1, Kind: discussion.KindNew, Source: discussion.SourceAgent, Owner: "acme", Name: "web", Title: "Two", Revision: 1},
		}
		if err := st.Discussions.WriteDrafts(ctx, d.ID, drafts, nil); err != nil {
			t.Fatalf("write the drafts: %v", err)
		}
		writes := []localboard.Write{
			{DraftID: "one", Owner: "acme", Name: "web", Title: "One", Body: "first"},
			{DraftID: "two", Owner: "acme", Name: "web", Title: "Two", Body: "second", Dependencies: []localboard.Link{{Draft: "one"}}},
		}
		if err := st.LocalBoards.RecordLocalCards(ctx, localBoard, d.ID, writes); err != nil {
			t.Fatalf("record the cards: %v", err)
		}
		fromCard := task.Task{
			ID: "task-1", RepositoryID: repo.ID, Name: "one", Stage: task.StagePRD, Mode: task.ModeStructured,
			Card: &task.Card{
				BoardID: localBoard, Local: true, Owner: "acme", Name: "web", Number: 1, Title: "One", Status: "Todo", State: task.IssueOpen,
			},
			CreatedAt: at, UpdatedAt: at,
		}
		if err := st.Tasks.Insert(ctx, fromCard); err != nil {
			t.Fatalf("insert the task: %v", err)
		}
	})
}

func TestTheStateCarriesTheLocalBoardsWithTheirCardsAndTheRepositoriesTheyManage(t *testing.T) {
	t.Parallel()
	dataDir := t.TempDir()
	seedLocalBoard(t, dataDir)
	a, published := newApp(t, app.AppOptions{DataDir: dataDir})

	a.Start()
	waitFor(t, published, phaseIs("ready"))
	state := a.State()

	if len(state.Boards) != 1 || state.Boards[0].Kind != "local" || len(state.Boards[0].Cards) != 2 {
		t.Fatalf("Boards = %+v, want the local board with its 2 cards", state.Boards)
	}
	cards := state.Boards[0].Cards
	if cards[0].ActiveTaskID != "task-1" || cards[0].Action != "has_task" {
		t.Errorf("card #1 = %+v, want the task created from it", cards[0])
	}
	if cards[1].Action != "clone_missing" && cards[1].Action != "start" || len(cards[1].Dependencies) != 1 {
		t.Errorf("card #2 = %+v, want a card that starts and depends on #1", cards[1])
	}
	if diff := cmp.Diff([]string{localBoard}, state.Repositories[0].LocalBoardIDs); diff != "" {
		t.Errorf("LocalBoardIDs mismatch (-want +got):\n%s", diff)
	}
	if len(state.Discussions) != 1 || state.Discussions[0].BoardKind != "local" || state.Discussions[0].Board != "Mine" {
		t.Errorf("Discussions = %+v, want the discussion of the local board", state.Discussions)
	}
}

func TestTheCardsOfALocalBoardFollowTheTasksOnceTheReconciliationRuns(t *testing.T) {
	t.Parallel()
	dataDir := t.TempDir()
	seedLocalBoard(t, dataDir)
	a, published := newApp(t, app.AppOptions{DataDir: dataDir})
	a.Start()
	waitFor(t, published, phaseIs("ready"))
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()

	go a.RunLocalCards(ctx)

	deadline := time.After(5 * time.Second)
	for {
		state := a.State()
		if len(state.Boards) == 1 && state.Boards[0].Cards[0].Status == "In progress" &&
			len(state.Tasks) == 1 && state.Tasks[0].Card != nil && state.Tasks[0].Card.Status == "In progress" {
			return
		}
		select {
		case <-deadline:
			t.Fatalf("state = %+v, want the card with a task In progress, and the task with it", a.State().Boards)
		case <-time.After(20 * time.Millisecond):
			a.KickLocalCards()
		}
	}
}

func TestLocalCardUpdatesTakeTheCardAsTheBoardHasItWithItsEpic(t *testing.T) {
	t.Parallel()
	entries := localboard.View([]localboard.Card{
		{BoardID: localBoard, Number: 1, Owner: "acme", Name: "web", Title: "Epic", EpicDraft: true},
		{BoardID: localBoard, Number: 2, Owner: "acme", Name: "web", Title: "Child", Body: "text", Status: localboard.StatusInProgress, Epic: 1},
	})

	got := app.LocalCardUpdates(entries)

	want := map[string]task.CardUpdate{
		task.LocalCardKey(localBoard, 1): {Title: "Epic", Status: "In progress", State: task.IssueOpen},
		task.LocalCardKey(localBoard, 2): {
			Title: "Child", Body: "text", Status: "In progress", State: task.IssueOpen,
			Epic: &task.CardEpic{BoardID: localBoard, Owner: "acme", Name: "web", Number: 1, Title: "Epic"},
		},
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("updates mismatch (-want +got):\n%s", diff)
	}
}

func TestTheImageRoutesServeTheImagesOfTheBodiesOfLocalCards(t *testing.T) {
	t.Parallel()
	dataDir := t.TempDir()
	seedLocalBoard(t, dataDir)
	dir := filepath.Join(dataDir, "local-boards", localBoard, "images")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatalf("create the images folder: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, imageFile), pngBytes, 0o600); err != nil {
		t.Fatalf("write the image: %v", err)
	}
	a, published := newApp(t, app.AppOptions{DataDir: dataDir})
	a.Start()
	waitFor(t, published, phaseIs("ready"))
	handler := a.ImagesMiddleware(http.NotFoundHandler())
	get := func(target string) int {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, target, nil))
		return rec.Code
	}

	tests := []struct {
		name   string
		target string
		want   int
	}{
		{"the image of a card of the board", bindings.LocalCardImagesRoute + localBoard + "/" + imageFile, http.StatusOK},
		{"a board that doesn't exist", bindings.LocalCardImagesRoute + taskItem + "/" + imageFile, http.StatusNotFound},
		{"a file the pattern refuses", bindings.LocalCardImagesRoute + localBoard + "/../secret.png", http.StatusNotFound},
		{"a file the board lacks", bindings.LocalCardImagesRoute + localBoard + "/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png", http.StatusNotFound},
		{"the image of the board through its discussion", bindings.ImagesRoute + localDiscussion + "/" + imageFile, http.StatusOK},
		{"an image neither has", bindings.ImagesRoute + localDiscussion + "/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png", http.StatusNotFound},
	}
	for _, tt := range tests {
		if got := get(tt.target); got != tt.want {
			t.Errorf("%s: GET %s = %d, want %d", tt.name, tt.target, got, tt.want)
		}
	}
}
