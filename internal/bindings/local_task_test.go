package bindings_test

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/bindings"
	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/task"
)

// localCardTask is the request for a task created from the card number of the
// local board.
func localCardTask(boardID string, number int) bindings.CreateTaskRequest {
	return bindings.CreateTaskRequest{
		Name:           "task-of-the-card",
		InitialContext: "Keep the form short.",
		Card:           &bindings.CreateTaskCard{BoardID: boardID, Key: task.LocalCardKey(boardID, number)},
	}
}

func TestCreateTaskFromACardOfALocalBoardKeepsTheCardAndTheAssembledContext(t *testing.T) {
	t.Parallel()

	f, id := localFixture(t)

	taskID, err := f.tasks.CreateTask(localCardTask(id, 3))
	if err != nil {
		t.Fatalf("CreateTask() = %v, want nil", err)
	}
	f.waitForStatus(t, taskID, "waiting")

	created, ok := f.taskSvc.Get(taskID)
	if !ok {
		t.Fatalf("task %s was not created", taskID)
	}
	want := localboard.Context(f.localBoards.Entries(id), 3, "Mine", "Keep the form short.")
	if created.InitialContext != want {
		t.Errorf("initial context = %q, want %q", created.InitialContext, want)
	}
	wantCard := &bindings.TaskCard{
		BoardID: id, Key: id + "#3", Repository: "dev/web", Number: 3, Title: "Second", Status: "Todo", State: "open", Local: true,
		Epic: &bindings.CardIssue{Key: id + "#1", Repository: "dev/web", Number: 1, Title: "Epic"},
	}
	got := f.taskOf(t, taskID)
	if diff := cmp.Diff(wantCard, got.Card); diff != "" {
		t.Errorf("card mismatch (-want +got):\n%s", diff)
	}
	if got.RepositoryID != testRepoID {
		t.Errorf("repositoryId = %q, want %q", got.RepositoryID, testRepoID)
	}
	cards := f.state.GetState().Boards[0].Cards
	if cards[2].Action != "has_task" || cards[2].ActiveTaskID != taskID {
		t.Errorf("card #3 = %+v, want the card with its active task", cards[2])
	}
}

func TestCreateTaskRefusesAnEpicADoneCardAndARepositoryTheBoardDoesNotManage(t *testing.T) {
	t.Parallel()

	f, id := localFixture(t)
	f.seedLocalCards(t, id,
		localboard.Write{DraftID: "elsewhere", Owner: "dev", Name: "api", Title: "Elsewhere"},
		localboard.Write{DraftID: "unregistered", Owner: "dev", Name: "docs", Title: "Unregistered"},
	)
	// dev/api is registered in the app, and the board doesn't manage it.
	api := repository.Repository{ID: "repo-api", Owner: "dev", Name: "api", Path: t.TempDir(), CreatedAt: time.Now()}
	if err := f.store.Repositories.Insert(t.Context(), api); err != nil {
		t.Fatalf("Insert(dev/api) = %v, want nil", err)
	}
	f.load(t)
	work := map[string]task.CardWork{task.LocalCardKey(id, 2): {Merged: true}}
	if err := f.localBoards.Reconcile(t.Context(), work); err != nil {
		t.Fatalf("Reconcile() = %v, want nil", err)
	}
	tests := []struct {
		name   string
		number int
		want   string
	}{
		{"an epic", 1, "An epic isn't implemented itself: start tasks from its cards."},
		{"a done card", 2, "Card #2 is done."},
		{"a registered repository the board does not manage", 4, "dev/api isn't managed by this board."},
		{"a repository that is not registered", 5, "dev/docs isn't managed by this board."},
		{"a card the board lost", 99, "This card isn't on the board anymore."},
	}
	for _, tt := range tests {
		_, err := f.tasks.CreateTask(localCardTask(id, tt.number))
		if err == nil || err.Error() != tt.want {
			t.Errorf("%s: CreateTask() = %v, want %q", tt.name, err, tt.want)
		}
	}
	if tasks := f.taskSvc.List(); len(tasks) != 0 {
		t.Errorf("tasks = %+v, want none", tasks)
	}
}

func TestCreateTaskKeepsTheNameOfTheImagesOfALocalCardInTheFolderOfTheTask(t *testing.T) {
	t.Parallel()

	f, id := localFixture(t)
	dir := f.localBoards.ImagesDir(id)
	if err := os.MkdirAll(dir, 0o750); err != nil {
		t.Fatalf("MkdirAll() = %v, want nil", err)
	}
	if err := os.WriteFile(filepath.Join(dir, localImageFile), pngBytes(5), 0o600); err != nil {
		t.Fatalf("WriteFile() = %v, want nil", err)
	}
	read, err := f.boardService.CardImages(id, []string{id + "#2"})
	if err != nil || len(read.Images) != 1 {
		t.Fatalf("CardImages() = %+v, %v, want one image", read, err)
	}
	req := localCardTask(id, 2)
	// The same image again, as two cards of one epic would give it, and the
	// image the user attached.
	req.CardImages = append(slices.Clone(read.Images), read.Images[0])
	req.Images = []string{encoded(pngBytes(9))}

	taskID, err := f.tasks.CreateTask(req)
	if err != nil {
		t.Fatalf("CreateTask() = %v, want nil", err)
	}

	created, _ := f.taskSvc.Get(taskID)
	if len(created.InitialImages) != 2 {
		t.Fatalf("images = %+v, want the card's, once, and the user's", created.InitialImages)
	}
	first := created.InitialImages[0]
	if first.ID+".png" != localImageFile || first.Origin != images.OriginCard || first.Issue != "#2" || first.Alt != "shot" || first.Count != 1 {
		t.Errorf("first image = %+v, want the one of the board under its own name, of the card #2", first)
	}
	if _, err := os.Stat(filepath.Join(created.ArtifactsDir, images.DirName, localImageFile)); err != nil {
		t.Errorf("image of the task = %v, want a file with the name the body of the card uses", err)
	}
	if created.InitialImages[1].Origin != images.OriginUser {
		t.Errorf("second image = %+v, want the user's", created.InitialImages[1])
	}
}

func TestAddRepositoryToALocalBoardTiesItWithoutTheRulesOfGitHub(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.register(t, t.TempDir())
	f.registerBoard(t, true, webCard(12)) // dev/web is on a board of GitHub
	other := t.TempDir()
	f.setIdentity(other, repository.Identity{Owner: "dev", Name: "api"})
	if err := os.MkdirAll(filepath.Join(other, ".git"), 0o750); err != nil {
		t.Fatalf("MkdirAll() = %v, want nil", err)
	}
	id := f.addLocalBoard(t, "Mine", testRepoID)

	err := f.boardService.AddRepositoryToBoard(id, bindings.BoardRepositoryChoice{Owner: "dev", Name: "api", Path: other})
	if err != nil {
		t.Fatalf("AddRepositoryToBoard() = %v, want nil", err)
	}
	got := f.state.GetState()
	var local bindings.Board
	for _, b := range got.Boards {
		if b.ID == id {
			local = b
		}
	}
	if len(local.RepositoryIDs) != 2 {
		t.Errorf("repositories of the local board = %v, want the two", local.RepositoryIDs)
	}
}
