package store_test

import (
	"errors"
	"testing"

	"github.com/google/go-cmp/cmp"
	"github.com/google/go-cmp/cmp/cmpopts"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/store"
)

const localBoard = "lb-1"

// newLocalBoard builds a local board with the fixture repositories, ready to
// insert.
func newLocalBoard(id, title string, repositoryIDs ...string) localboard.Board {
	if repositoryIDs == nil {
		repositoryIDs = []string{apiRepo, webRepo}
	}
	return localboard.Board{ID: id, Title: title, RepositoryIDs: repositoryIDs, NextNumber: 1, CreatedAt: fixedTime}
}

// insertLocalBoard stores a local board, failing the test on error.
func insertLocalBoard(t *testing.T, s *store.Store, b localboard.Board) {
	t.Helper()

	if err := s.LocalBoards.InsertLocalBoard(t.Context(), b); err != nil {
		t.Fatalf("InsertLocalBoard(%s) = %v, want nil", b.ID, err)
	}
}

func listLocalBoards(t *testing.T, s *store.Store) []localboard.Board {
	t.Helper()

	list, err := s.LocalBoards.ListLocalBoards(t.Context())
	if err != nil {
		t.Fatalf("ListLocalBoards() = %v, want nil", err)
	}
	return list
}

func listLocalCards(t *testing.T, s *store.Store) []localboard.Card {
	t.Helper()

	list, err := s.LocalBoards.ListLocalCards(t.Context())
	if err != nil {
		t.Fatalf("ListLocalCards() = %v, want nil", err)
	}
	return list
}

// seedLocalDiscussion stores a discussion of the board with the drafts, which
// are of new cards unless seedKinds says otherwise.
func seedLocalDiscussion(t *testing.T, s *store.Store, boardID string, ids ...string) {
	t.Helper()

	insertDiscussion(t, s, newDiscussion("disc-1", boardID, fixedTime))
	drafts := make([]discussion.Draft, len(ids))
	for i, id := range ids {
		drafts[i] = newDraft("disc-1", id, i)
	}
	seedDrafts(t, s, "disc-1", drafts...)
}

func record(t *testing.T, s *store.Store, writes ...localboard.Write) error {
	t.Helper()

	return s.LocalBoards.RecordLocalCards(t.Context(), localBoard, "disc-1", writes)
}

// seedChain records an epic with two cards, the second depending on the first.
func seedChain(t *testing.T, s *store.Store) {
	t.Helper()

	insertLocalBoard(t, s, newLocalBoard(localBoard, "Roadmap"))
	seedLocalDiscussion(t, s, localBoard, "epic", "first", "second")
	err := record(t, s,
		localboard.Write{DraftID: "epic", Epic: true, Owner: "dev", Name: "web", Title: "Epic", Body: "all of it"},
		localboard.Write{
			DraftID: "first", Owner: "dev", Name: "web", Title: "First", Body: "one",
			Parent: &localboard.Link{Draft: "epic"},
		},
		localboard.Write{
			DraftID: "second", Owner: "dev", Name: "api", Title: "Second", Body: "two",
			Parent:       &localboard.Link{Draft: "epic"},
			Dependencies: []localboard.Link{{Draft: "first", Position: 0}},
			Warnings:     []string{"careful"},
		},
	)
	if err != nil {
		t.Fatalf("RecordLocalCards() = %v, want nil", err)
	}
}

func TestLocalBoardsRoundTripByTitleWithTheirRepositories(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)

	insertLocalBoard(t, s, newLocalBoard("lb-b", "beta", webRepo, apiRepo))
	insertLocalBoard(t, s, newLocalBoard("lb-a", "Alpha", webRepo))

	want := []localboard.Board{
		{ID: "lb-a", Title: "Alpha", RepositoryIDs: []string{webRepo}, NextNumber: 1, CreatedAt: fixedTime},
		{ID: "lb-b", Title: "beta", RepositoryIDs: []string{apiRepo, webRepo}, NextNumber: 1, CreatedAt: fixedTime},
	}
	if diff := cmp.Diff(want, listLocalBoards(t, s)); diff != "" {
		t.Errorf("ListLocalBoards() mismatch (-want +got):\n%s", diff)
	}
}

func TestUpdateLocalBoardReplacesTheTitleAndTheRepositories(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	insertLocalBoard(t, s, newLocalBoard(localBoard, "Roadmap"))

	renamed := newLocalBoard(localBoard, "Plan", apiRepo)
	if err := s.LocalBoards.UpdateLocalBoard(t.Context(), renamed); err != nil {
		t.Fatalf("UpdateLocalBoard() = %v, want nil", err)
	}

	if diff := cmp.Diff([]localboard.Board{renamed}, listLocalBoards(t, s)); diff != "" {
		t.Errorf("ListLocalBoards() mismatch (-want +got):\n%s", diff)
	}
}

func TestAddLocalBoardRepositoryTakesARegisteredOneOnce(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	insertLocalBoard(t, s, newLocalBoard(localBoard, "Roadmap", webRepo))

	for range 2 {
		id, err := s.LocalBoards.AddLocalBoardRepository(t.Context(), localBoard, board.Link{RepositoryID: apiRepo})
		if err != nil || id != apiRepo {
			t.Fatalf("AddLocalBoardRepository() = %q, %v, want %q, nil", id, err, apiRepo)
		}
	}

	got := listLocalBoards(t, s)[0].RepositoryIDs
	if diff := cmp.Diff([]string{apiRepo, webRepo}, got); diff != "" {
		t.Errorf("RepositoryIDs mismatch (-want +got):\n%s", diff)
	}
}

func TestAddLocalBoardRepositoryRegistersANewOneWithoutABoard(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	insertLocalBoard(t, s, newLocalBoard(localBoard, "Roadmap", webRepo))

	link := board.Link{NewID: "repo-new", Owner: "acme", Name: "new", Path: "/home/dev/new", CreatedAt: fixedTime}
	id, err := s.LocalBoards.AddLocalBoardRepository(t.Context(), localBoard, link)
	if err != nil || id != "repo-new" {
		t.Fatalf("AddLocalBoardRepository() = %q, %v, want repo-new, nil", id, err)
	}

	var registered bool
	for _, r := range listRepositories(t, s) {
		if r.ID == "repo-new" {
			registered = true
			if r.BoardID != "" || r.Path != "/home/dev/new" {
				t.Errorf("repository = %+v, want a clone and no board", r)
			}
		}
	}
	if !registered {
		t.Error("repo-new isn't registered")
	}
	if got := listLocalBoards(t, s)[0].RepositoryIDs; !cmp.Equal(got, []string{"repo-new", webRepo}) {
		t.Errorf("RepositoryIDs = %v, want repo-new and %s", got, webRepo)
	}
}

func TestRecordLocalCardsWritesAChainOfEpicAndDependenciesAtOnce(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	seedChain(t, s)

	cards := listLocalCards(t, s)
	want := []localboard.Card{
		{
			BoardID: localBoard, Number: 1, Owner: "dev", Name: "web", Title: "Epic", Body: "all of it",
			Status: localboard.StatusTodo, EpicDraft: true,
		},
		{
			BoardID: localBoard, Number: 2, Owner: "dev", Name: "web", Title: "First", Body: "one",
			Status: localboard.StatusTodo, Epic: 1,
		},
		{
			BoardID: localBoard, Number: 3, Owner: "dev", Name: "api", Title: "Second", Body: "two",
			Status: localboard.StatusTodo, Epic: 1, Dependencies: []int{2},
		},
	}
	ignoreTimes := cmpopts.IgnoreFields(localboard.Card{}, "CreatedAt", "UpdatedAt")
	if diff := cmp.Diff(want, cards, ignoreTimes); diff != "" {
		t.Errorf("ListLocalCards() mismatch (-want +got):\n%s", diff)
	}
	if got := listLocalBoards(t, s)[0].NextNumber; got != 4 {
		t.Errorf("NextNumber = %d, want 4", got)
	}
}

func TestRecordLocalCardsStoresTheResultOfEachDraft(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	seedChain(t, s)

	drafts := draftsOf(t, s, "disc-1")
	byID := map[string]discussion.Draft{}
	for _, d := range drafts {
		byID[d.ID] = d
	}
	if got := byID["epic"].Published; got.Outcome != discussion.OutcomeCreated || got.Number != 1 || got.URL != "" ||
		got.At.IsZero() || got.ParentSet {
		t.Errorf("epic published = %+v, want created #1 with no parent", got)
	}
	second := byID["second"]
	if second.Published.Number != 3 || !second.Published.ParentSet {
		t.Errorf("second published = %+v, want #3 with its parent set", second.Published)
	}
	if diff := cmp.Diff([]string{"careful"}, second.Warnings); diff != "" {
		t.Errorf("second warnings mismatch (-want +got):\n%s", diff)
	}
}

func TestRecordLocalCardsMarksTheDependenciesLinkedAndDropped(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	insertLocalBoard(t, s, newLocalBoard(localBoard, "Roadmap"))
	insertDiscussion(t, s, newDiscussion("disc-1", localBoard, fixedTime))
	seedDrafts(t, s, "disc-1",
		newDraft("disc-1", "a", 0),
		newDraft("disc-1", "b", 1, newDependency("a"), newDependency("gone"), newDependency("late")),
	)

	err := record(t, s,
		localboard.Write{DraftID: "a", Owner: "dev", Name: "web", Title: "A"},
		localboard.Write{
			DraftID: "b", Owner: "dev", Name: "web", Title: "B",
			Dependencies: []localboard.Link{{Draft: "a", Position: 0}},
			Drops: []localboard.Drop{
				{Position: 1, Drop: discussion.DropDiscarded},
				{Position: 2, Drop: discussion.DropUnavailable, Detail: "not on the board yet"},
			},
		},
	)
	if err != nil {
		t.Fatalf("RecordLocalCards() = %v, want nil", err)
	}

	var b discussion.Draft
	for _, d := range draftsOf(t, s, "disc-1") {
		if d.ID == "b" {
			b = d
		}
	}
	got := make([]discussion.Dependency, len(b.Dependencies))
	for i, d := range b.Dependencies {
		got[i] = discussion.Dependency{Linked: d.Linked, Dropped: d.Dropped, Detail: d.Detail}
	}
	want := []discussion.Dependency{
		{Linked: true},
		{Dropped: discussion.DropDiscarded},
		{Dropped: discussion.DropUnavailable, Detail: "not on the board yet"},
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("dependencies mismatch (-want +got):\n%s", diff)
	}
}

func TestRecordLocalCardsUpdatesACardKeepingItsStatusAndAddingDependencies(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	seedChain(t, s)
	if err := s.LocalBoards.SetLocalCardStatuses(t.Context(), localBoard, map[int]localboard.Status{2: localboard.StatusDone}); err != nil {
		t.Fatalf("SetLocalCardStatuses() = %v, want nil", err)
	}
	seedDrafts(t, s, "disc-1", newDraft("disc-1", "rewrite", 0), newDraft("disc-1", "extra", 1))

	err := record(t, s,
		localboard.Write{DraftID: "extra", Owner: "dev", Name: "web", Title: "Extra"},
		localboard.Write{
			DraftID: "rewrite", Number: 2, Title: "First, rewritten", Body: "uno",
			Dependencies: []localboard.Link{{Draft: "extra"}},
		},
	)
	if err != nil {
		t.Fatalf("RecordLocalCards() = %v, want nil", err)
	}

	cards := listLocalCards(t, s)
	if len(cards) != 4 {
		t.Fatalf("got %d cards, want 4", len(cards))
	}
	first := cards[1]
	if first.Title != "First, rewritten" || first.Body != "uno" || first.Status != localboard.StatusDone ||
		first.Epic != 1 || !cmp.Equal(first.Dependencies, []int{4}) {
		t.Errorf("card #2 = %+v, want rewritten, Done, under epic 1, depending on #4", first)
	}
	for _, d := range draftsOf(t, s, "disc-1") {
		if d.ID == "rewrite" && d.Published.Outcome != discussion.OutcomeUpdated {
			t.Errorf("rewrite outcome = %q, want updated", d.Published.Outcome)
		}
	}
}

func TestAFailedRecordLocalCardsLeavesNothingBehind(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	insertLocalBoard(t, s, newLocalBoard(localBoard, "Roadmap"))
	seedLocalDiscussion(t, s, localBoard, "a", "b")

	err := record(t, s,
		localboard.Write{DraftID: "a", Owner: "dev", Name: "web", Title: "A"},
		localboard.Write{DraftID: "b", Owner: "dev", Name: "web", Title: "B", Parent: &localboard.Link{Number: 99}},
	)

	if !errors.Is(err, localboard.ErrCardNotFound) {
		t.Fatalf("RecordLocalCards() = %v, want ErrCardNotFound", err)
	}
	if cards := listLocalCards(t, s); len(cards) != 0 {
		t.Errorf("cards = %+v, want none", cards)
	}
	if got := listLocalBoards(t, s)[0].NextNumber; got != 1 {
		t.Errorf("NextNumber = %d, want 1", got)
	}
	for _, d := range draftsOf(t, s, "disc-1") {
		if d.Published.Outcome != discussion.OutcomeNone {
			t.Errorf("draft %s outcome = %q, want none", d.ID, d.Published.Outcome)
		}
	}
}

func TestRecordLocalCardsRefusesAnUpdateOfAMissingCardAndAMissingBoard(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	insertLocalBoard(t, s, newLocalBoard(localBoard, "Roadmap"))
	seedLocalDiscussion(t, s, localBoard, "a")

	if err := record(t, s, localboard.Write{DraftID: "a", Number: 7, Title: "A"}); !errors.Is(err, localboard.ErrCardNotFound) {
		t.Errorf("update of a missing card = %v, want ErrCardNotFound", err)
	}
	err := s.LocalBoards.RecordLocalCards(t.Context(), "lb-missing", "disc-1", nil)
	if !errors.Is(err, localboard.ErrNotFound) {
		t.Errorf("record on a missing board = %v, want ErrNotFound", err)
	}
}

func TestDeleteLocalCardClearsTheEpicOfItsChildrenAndTheDependencies(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	seedChain(t, s)

	if err := s.LocalBoards.DeleteLocalCard(t.Context(), localBoard, 1); err != nil {
		t.Fatalf("DeleteLocalCard(epic) = %v, want nil", err)
	}
	cards := listLocalCards(t, s)
	if len(cards) != 2 || cards[0].Epic != 0 || cards[1].Epic != 0 {
		t.Fatalf("cards = %+v, want #2 and #3 without an epic", cards)
	}

	if err := s.LocalBoards.DeleteLocalCard(t.Context(), localBoard, 2); err != nil {
		t.Fatalf("DeleteLocalCard(first) = %v, want nil", err)
	}
	cards = listLocalCards(t, s)
	if len(cards) != 1 || len(cards[0].Dependencies) != 0 {
		t.Errorf("cards = %+v, want #3 without dependencies", cards)
	}
}

func TestSetLocalCardStatusesStoresEachOne(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	seedChain(t, s)

	statuses := map[int]localboard.Status{2: localboard.StatusInProgress, 3: localboard.StatusDone}
	if err := s.LocalBoards.SetLocalCardStatuses(t.Context(), localBoard, statuses); err != nil {
		t.Fatalf("SetLocalCardStatuses() = %v, want nil", err)
	}

	cards := listLocalCards(t, s)
	got := make([]localboard.Status, 0, len(cards))
	for _, c := range cards {
		got = append(got, c.Status)
	}
	want := []localboard.Status{localboard.StatusTodo, localboard.StatusInProgress, localboard.StatusDone}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("statuses mismatch (-want +got):\n%s", diff)
	}
}

func TestDeleteLocalBoardTakesItsCardsDependenciesAndNewDiscussionDrafts(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	seedChain(t, s)
	other := newLocalBoard("lb-2", "Other", webRepo)
	insertLocalBoard(t, s, other)
	for _, boardID := range []string{localBoard, "lb-2"} {
		if err := s.PutNewDiscussionDraft(t.Context(), newNewDiscussionDraft("draft-"+boardID, boardID)); err != nil {
			t.Fatalf("PutNewDiscussionDraft() = %v, want nil", err)
		}
	}

	if err := s.LocalBoards.DeleteLocalBoard(t.Context(), localBoard); err != nil {
		t.Fatalf("DeleteLocalBoard() = %v, want nil", err)
	}

	if diff := cmp.Diff([]localboard.Board{other}, listLocalBoards(t, s)); diff != "" {
		t.Errorf("ListLocalBoards() mismatch (-want +got):\n%s", diff)
	}
	if cards := listLocalCards(t, s); len(cards) != 0 {
		t.Errorf("cards = %+v, want none", cards)
	}
	drafts := listNewDiscussionDrafts(t, s)
	if len(drafts) != 1 || drafts[0].BoardID != "lb-2" {
		t.Errorf("new discussion drafts = %+v, want only the one of lb-2", drafts)
	}
}

func TestDeletingARepositoryLeavesTheLocalBoardsAndKeepsTheirCards(t *testing.T) {
	t.Parallel()
	s := newStoreWithRepositories(t)
	seedChain(t, s)

	if err := s.Repositories.Delete(t.Context(), webRepo); err != nil {
		t.Fatalf("Delete() = %v, want nil", err)
	}

	if got := listLocalBoards(t, s)[0].RepositoryIDs; !cmp.Equal(got, []string{apiRepo}) {
		t.Errorf("RepositoryIDs = %v, want only %s", got, apiRepo)
	}
	if got := len(listLocalCards(t, s)); got != 3 {
		t.Errorf("cards = %d, want the 3 of the board kept", got)
	}
}
