package bindings_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/guilhermt/myspec/internal/discussion"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/bindings"
	"github.com/guilhermt/myspec/internal/localboard"
)

const localImageFile = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png"

// localFixture is a registered repository dev/web and a local board over it with
// an epic, a card of it and a card that depends on that one.
func localFixture(t *testing.T) (*fixture, string) {
	t.Helper()

	f := newFixture(t)
	f.register(t, t.TempDir())
	id := f.addLocalBoard(t, "Mine", testRepoID)
	f.seedLocalCards(t, id,
		localboard.Write{DraftID: "epic", Epic: true, Owner: "dev", Name: "web", Title: "Epic", Body: "all of it"},
		localboard.Write{
			DraftID: "first", Owner: "dev", Name: "web", Title: "First", Body: "![shot](images/" + localImageFile + ")",
			Parent: &localboard.Link{Draft: "epic"},
		},
		localboard.Write{
			DraftID: "second", Owner: "dev", Name: "web", Title: "Second", Body: "two",
			Parent:       &localboard.Link{Draft: "epic"},
			Dependencies: []localboard.Link{{Draft: "first"}},
		},
	)
	return f, id
}

func TestAddLocalBoardAnswersWithTheIdAndShowsUpInTheState(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.register(t, t.TempDir())

	result, err := f.boardService.AddLocalBoard(bindings.SaveLocalBoardRequest{Title: "Mine", RepositoryIDs: []string{testRepoID}})
	if err != nil || result.ID == "" || result.NameError != "" {
		t.Fatalf("AddLocalBoard() = %+v, %v, want an id", result, err)
	}

	state := f.state.GetState()
	if len(state.Boards) != 1 || state.Boards[0].Kind != "local" || state.Boards[0].ID != result.ID {
		t.Fatalf("boards = %+v, want the local board", state.Boards)
	}
	if diff := cmp.Diff([]string{result.ID}, state.Repositories[0].LocalBoardIDs); diff != "" {
		t.Errorf("LocalBoardIDs mismatch (-want +got):\n%s", diff)
	}
}

func TestAddLocalBoardAnswersANameTheBoardRefusesInNameErrorAndTheRestAsErrors(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.register(t, t.TempDir())
	f.addLocalBoard(t, "Mine", testRepoID)

	taken, err := f.boardService.AddLocalBoard(bindings.SaveLocalBoardRequest{Title: " mine ", RepositoryIDs: []string{testRepoID}})
	if err != nil || taken.ID != "" || taken.NameError != "A board named mine already exists." {
		t.Errorf("AddLocalBoard(taken) = %+v, %v, want the name error", taken, err)
	}
	empty, err := f.boardService.AddLocalBoard(bindings.SaveLocalBoardRequest{Title: "  ", RepositoryIDs: []string{testRepoID}})
	if err != nil || empty.NameError != "Name the board." {
		t.Errorf("AddLocalBoard(empty) = %+v, %v, want the name error", empty, err)
	}
	_, err = f.boardService.AddLocalBoard(bindings.SaveLocalBoardRequest{Title: "Other"})
	if err == nil || err.Error() != "Check at least one repository." {
		t.Errorf("AddLocalBoard(no repositories) = %v, want the sentence", err)
	}
	_, err = f.boardService.AddLocalBoard(bindings.SaveLocalBoardRequest{Title: "Other", RepositoryIDs: []string{"nope"}})
	if err == nil || err.Error() != "A repository you checked isn't in MySpec anymore." {
		t.Errorf("AddLocalBoard(unknown) = %v, want the sentence", err)
	}
	if f.logged(t, "binding failed") {
		t.Error("a refusal the user can correct was logged as a failure")
	}
}

func TestUpdateLocalBoardRenamesItAndKeepsItsId(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.register(t, t.TempDir())
	id := f.addLocalBoard(t, "Mine", testRepoID)

	result, err := f.boardService.UpdateLocalBoard(id, bindings.SaveLocalBoardRequest{Title: "Ours", RepositoryIDs: []string{testRepoID}})
	if err != nil || result.ID != id {
		t.Fatalf("UpdateLocalBoard() = %+v, %v, want the same id", result, err)
	}
	if got := f.state.GetState().Boards[0].Title; got != "Ours" {
		t.Errorf("title = %q, want Ours", got)
	}
	taken, err := f.boardService.UpdateLocalBoard(id, bindings.SaveLocalBoardRequest{Title: "", RepositoryIDs: []string{testRepoID}})
	if err != nil || taken.NameError != "Name the board." {
		t.Errorf("UpdateLocalBoard(empty) = %+v, %v, want the name error", taken, err)
	}
}

func TestPreviewRemoveLocalBoardCountsItsCardsAndRemoveLocalBoardRemovesIt(t *testing.T) {
	t.Parallel()

	f, id := localFixture(t)
	if _, err := f.discussions.Create(t.Context(), discussion.CreateParams{
		BoardID: id, BoardKind: discussion.BoardLocal, BoardTitle: "Mine", Title: "Plan", Text: "text",
	}); err != nil {
		t.Fatalf("discussion.Create() = %v, want nil", err)
	}

	got, err := f.boardService.PreviewRemoveLocalBoard(id)
	if err != nil {
		t.Fatalf("PreviewRemoveLocalBoard() = %v, want nil", err)
	}
	if want := (bindings.LocalBoardRemoval{Cards: 3, Discussions: 1}); got != want {
		t.Errorf("removal = %+v, want %+v", got, want)
	}
	if err := f.boardService.RemoveLocalBoard(id); err != nil {
		t.Fatalf("RemoveLocalBoard() = %v, want nil", err)
	}
	if boards := f.state.GetState().Boards; len(boards) != 0 {
		t.Errorf("boards = %+v, want none", boards)
	}
	if _, err := f.boardService.PreviewRemoveLocalBoard(id); err == nil || err.Error() != "This board isn't registered." {
		t.Errorf("PreviewRemoveLocalBoard(removed) = %v, want the sentence", err)
	}
}

func TestPreviewDeleteCardListsWhatLosesTheCard(t *testing.T) {
	t.Parallel()

	f, id := localFixture(t)

	first, err := f.boardService.PreviewDeleteCard(id, 2)
	if err != nil {
		t.Fatalf("PreviewDeleteCard(#2) = %v, want nil", err)
	}
	if want := (bindings.CardDeletion{Dependents: []string{"#3"}, Children: []string{}}); !cmp.Equal(want, first) {
		t.Errorf("deletion of #2 = %+v, want %+v", first, want)
	}
	epic, err := f.boardService.PreviewDeleteCard(id, 1)
	if err != nil {
		t.Fatalf("PreviewDeleteCard(#1) = %v, want nil", err)
	}
	if want := (bindings.CardDeletion{Dependents: []string{}, Children: []string{"#2", "#3"}}); !cmp.Equal(want, epic) {
		t.Errorf("deletion of #1 = %+v, want %+v", epic, want)
	}
	if _, err := f.boardService.PreviewDeleteCard(id, 99); err == nil || err.Error() != "This card isn't on the board anymore." {
		t.Errorf("PreviewDeleteCard(#99) = %v, want the sentence", err)
	}
}

func TestDeleteCardRemovesTheCardUnlessATaskHoldsIt(t *testing.T) {
	t.Parallel()

	f, id := localFixture(t)
	taskID, err := f.tasks.CreateTask(bindings.CreateTaskRequest{
		Name: "3-second", Card: &bindings.CreateTaskCard{BoardID: id, Key: id + "#3"},
	})
	if err != nil {
		t.Fatalf("CreateTask() = %v, want nil", err)
	}
	f.waitForStatus(t, taskID, "waiting")

	blocked, err := f.boardService.PreviewDeleteCard(id, 3)
	if err != nil || blocked.Blocked != "The card has an active task." {
		t.Errorf("PreviewDeleteCard(#3) = %+v, %v, want blocked by the task", blocked, err)
	}
	if err := f.boardService.DeleteCard(id, 3); err == nil || err.Error() != "The card has an active task." {
		t.Errorf("DeleteCard(#3) = %v, want the sentence of the task", err)
	}
	if err := f.boardService.DeleteCard(id, 2); err != nil {
		t.Fatalf("DeleteCard(#2) = %v, want nil", err)
	}
	cards := f.state.GetState().Boards[0].Cards
	if len(cards) != 2 || cards[0].Number != 1 || cards[1].Number != 3 {
		t.Errorf("cards = %+v, want #1 and #3", cards)
	}
	if got := cards[1].DeleteBlocked; got != "The card has an active task." {
		t.Errorf("deleteBlocked = %q, want the task", got)
	}
}

func TestACardOfALocalBoardHasNothingToRefreshAndItsContextIsTheBoards(t *testing.T) {
	t.Parallel()

	f, id := localFixture(t)

	if err := f.boardService.RefreshBoard(id); err != nil {
		t.Errorf("RefreshBoard() = %v, want nil", err)
	}
	if err := f.boardService.RefreshCard(id, id+"#2"); err != nil {
		t.Errorf("RefreshCard() = %v, want nil", err)
	}
	got, err := f.boardService.CardContext(id, id+"#3")
	if err != nil {
		t.Fatalf("CardContext() = %v, want nil", err)
	}
	entries := f.localBoards.Entries(id)
	if want := localboard.Context(entries, 3, "Mine", ""); got != want {
		t.Errorf("context = %q, want %q", got, want)
	}
	if _, err := f.boardService.CardContext(id, id+"#99"); err == nil {
		t.Error("CardContext(#99) = nil, want the card not found")
	}
}

func TestCardImagesOfALocalBoardReadsTheFilesOfTheBoard(t *testing.T) {
	t.Parallel()

	f, id := localFixture(t)

	missing, err := f.boardService.CardImages(id, []string{id + "#2"})
	if err != nil {
		t.Fatalf("CardImages() = %v, want nil", err)
	}
	wantMissing := bindings.CardImageFailure{
		Origin: "card", Issue: id + "#2", Number: 2, URL: "images/" + localImageFile, Alt: "shot", Reason: "the file is missing",
	}
	if len(missing.Images) != 0 || len(missing.Failures) != 1 || missing.Failures[0] != wantMissing {
		t.Fatalf("CardImages() = %+v, want only the failure %+v", missing, wantMissing)
	}

	dir := f.localBoards.ImagesDir(id)
	if err = os.MkdirAll(dir, 0o750); err != nil {
		t.Fatalf("MkdirAll() = %v, want nil", err)
	}
	if err = os.WriteFile(filepath.Join(dir, localImageFile), pngBytes(7), 0o600); err != nil {
		t.Fatalf("WriteFile() = %v, want nil", err)
	}
	read, err := f.boardService.CardImages(id, []string{id + "#2", id + "#3"})
	if err != nil {
		t.Fatalf("CardImages() = %v, want nil", err)
	}
	want := []bindings.CardImage{{
		ID: "local:" + id + "/" + localImageFile, URL: bindings.LocalCardImagesRoute + id + "/" + localImageFile,
		Origin: "card", Issue: id + "#2", Number: 2, Alt: "shot", Position: 1, Count: 1,
	}}
	if diff := cmp.Diff(want, read.Images); diff != "" {
		t.Errorf("images mismatch (-want +got):\n%s", diff)
	}
	if len(read.Failures) != 0 {
		t.Errorf("failures = %+v, want none", read.Failures)
	}
}

func TestCheckBoardRepositoryOfALocalBoardDoesNotRefuseARepositoryOfAnotherBoard(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.register(t, t.TempDir())
	f.registerBoard(t, true, webCard(12))
	id := f.addLocalBoard(t, "Mine", testRepoID)
	f.github.reply(`{"repository":{"nameWithOwner":"dev/web"}}`)

	option, err := f.boardService.CheckBoardRepository(id, "dev/web")
	if err != nil {
		t.Fatalf("CheckBoardRepository() = %v, want nil", err)
	}
	if option.Link != "registered" || option.OtherBoard != "" {
		t.Errorf("option = %+v, want the registered repository with no other board", option)
	}
	if option.LocalBoards != 1 {
		t.Errorf("local boards = %d, want 1", option.LocalBoards)
	}
}

func TestPreviewRemoveLocalBoardCountsTheDeploysOnlyItManages(t *testing.T) {
	t.Parallel()

	f, mine := localDeploysFixture(t)
	err := f.deploySvc.SaveDeploySettings(bindings.SaveDeploySettingsRequest{
		BoardID: mine, Enabled: true,
		Repositories: []bindings.DeployRepositoryChoice{{
			RepositoryID: "repo-3",
			Environments: []bindings.DeployEnvironmentSettings{
				{Name: "Dev", Branch: "dev", WorkflowID: 1, WorkflowName: "Deploy", WorkflowPath: ".github/workflows/deploy.yml"},
				{Name: "Prod", Branch: "main", WorkflowID: 1, WorkflowName: "Deploy", WorkflowPath: ".github/workflows/deploy.yml"},
			},
		}, {
			RepositoryID: "repo-2",
			Environments: []bindings.DeployEnvironmentSettings{
				{Name: "Dev", Branch: "dev", WorkflowID: 1, WorkflowName: "Deploy", WorkflowPath: ".github/workflows/deploy.yml"},
				{Name: "Prod", Branch: "main", WorkflowID: 1, WorkflowName: "Deploy", WorkflowPath: ".github/workflows/deploy.yml"},
			},
		}},
	})
	if err != nil {
		t.Fatalf("SaveDeploySettings() = %v, want nil", err)
	}

	got, err := f.boardService.PreviewRemoveLocalBoard(mine)
	if err != nil {
		t.Fatalf("PreviewRemoveLocalBoard() = %v, want nil", err)
	}
	if got.Deploys != 1 {
		t.Errorf("Deploys = %d, want 1: dev/api is also managed by two other boards", got.Deploys)
	}
}

func TestCheckBoardRepositoryMarksTheRepositoryWhoseDeploysOfLocalBoardsItRemoves(t *testing.T) {
	t.Parallel()

	f, _ := localDeploysFixture(t)
	f.github.reply(`{"repository":{"nameWithOwner":"dev/api"}}`)

	option, err := f.boardService.CheckBoardRepository(testBoardID, "dev/api")
	if err != nil {
		t.Fatalf("CheckBoardRepository(dev/api) = %v, want nil", err)
	}
	if !option.LocalDeploys {
		t.Errorf("LocalDeploys = false, want true for a repository the local boards manage")
	}

	f.github.reply(`{"repository":{"nameWithOwner":"dev/lib"}}`)
	option, err = f.boardService.CheckBoardRepository(testBoardID, "dev/lib")
	if err != nil {
		t.Fatalf("CheckBoardRepository(dev/lib) = %v, want nil", err)
	}
	if option.LocalDeploys {
		t.Errorf("LocalDeploys = true, want false for a repository no local board manages")
	}
}
