package localboard_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/task"
)

// fakeStore is an in-memory localboard.Store.
type fakeStore struct {
	boards  []localboard.Board
	cards   []localboard.Card
	err     error // returned by every write
	deleted []string
	writes  int // the writes that reached the store
}

func (f *fakeStore) ListLocalBoards(context.Context) ([]localboard.Board, error) {
	return slices.Clone(f.boards), nil
}

func (f *fakeStore) ListLocalCards(context.Context) ([]localboard.Card, error) {
	return slices.Clone(f.cards), nil
}

func (f *fakeStore) InsertLocalBoard(_ context.Context, b localboard.Board) error {
	f.writes++
	if f.err != nil {
		return f.err
	}
	f.boards = append(f.boards, b)
	return nil
}

func (f *fakeStore) UpdateLocalBoard(_ context.Context, b localboard.Board) error {
	f.writes++
	if f.err != nil {
		return f.err
	}
	for i := range f.boards {
		if f.boards[i].ID == b.ID {
			f.boards[i] = b
		}
	}
	return nil
}

func (f *fakeStore) DeleteLocalBoard(_ context.Context, id string) error {
	f.writes++
	if f.err != nil {
		return f.err
	}
	f.deleted = append(f.deleted, id)
	f.boards = slices.DeleteFunc(f.boards, func(b localboard.Board) bool { return b.ID == id })
	f.cards = slices.DeleteFunc(f.cards, func(c localboard.Card) bool { return c.BoardID == id })
	return nil
}

func (f *fakeStore) AddLocalBoardRepository(_ context.Context, _ string, link board.Link) (string, error) {
	f.writes++
	if f.err != nil {
		return "", f.err
	}
	if link.RepositoryID == "" {
		return link.NewID, nil
	}
	return link.RepositoryID, nil
}

func (f *fakeStore) SetLocalCardStatuses(_ context.Context, boardID string, statuses map[int]localboard.Status) error {
	f.writes++
	if f.err != nil {
		return f.err
	}
	for i, c := range f.cards {
		if status, ok := statuses[c.Number]; ok && c.BoardID == boardID {
			f.cards[i].Status = status
		}
	}
	return nil
}

func (f *fakeStore) DeleteLocalCard(_ context.Context, boardID string, number int) error {
	f.writes++
	if f.err != nil {
		return f.err
	}
	f.cards = slices.DeleteFunc(f.cards, func(c localboard.Card) bool { return c.BoardID == boardID && c.Number == number })
	return nil
}

// RecordLocalCards adds a card per write, numbered from 1.
func (f *fakeStore) RecordLocalCards(_ context.Context, boardID, _ string, writes []localboard.Write) error {
	f.writes++
	if f.err != nil {
		return f.err
	}
	for _, w := range writes {
		f.cards = append(f.cards, localboard.Card{
			BoardID: boardID, Number: len(f.cards) + 1, Title: w.Title,
			Status: localboard.StatusTodo,
		})
	}
	return nil
}

type fakeRepositories struct {
	repos []repository.Repository
	syncs int
}

func (f *fakeRepositories) List() []repository.Repository { return f.repos }

func (f *fakeRepositories) Sync(context.Context) error {
	f.syncs++
	return nil
}

// harness is a Service over fakes, with the calls it made out.
type harness struct {
	*localboard.Service
	store   *fakeStore
	repos   *fakeRepositories
	dataDir string
	changes int
	removed []string
	links   int   // how many times OnLinks ran
	linkErr error // what OnLinks fails with, when set
	cardsOf map[string][]localboard.Entry
	github  []string
	nextID  int
}

func newHarness(t *testing.T, boards ...localboard.Board) *harness {
	t.Helper()

	h := &harness{
		store:   &fakeStore{boards: boards},
		repos:   &fakeRepositories{repos: []repository.Repository{{ID: "web"}, {ID: "api"}, {ID: "docs"}}},
		dataDir: t.TempDir(),
		cardsOf: map[string][]localboard.Entry{},
	}
	h.Service = localboard.New(localboard.Deps{
		Store:        h.store,
		Repositories: h.repos,
		GitHubTitles: func() []string { return h.github },
		DataDir:      h.dataDir,
		Now:          func() time.Time { return time.Date(2026, time.December, 1, 9, 0, 0, 0, time.UTC) },
		NewID: func() string {
			h.nextID++
			return "board-" + string(rune('0'+h.nextID))
		},
		OnChange: func() { h.changes++ },
		OnCards:  func(boardID string, entries []localboard.Entry) { h.cardsOf[boardID] = entries },
		OnRemove: func(boardID string) { h.removed = append(h.removed, boardID) },
		OnLinks:  func(context.Context) error { h.links++; return h.linkErr },
	})
	if err := h.Load(t.Context()); err != nil {
		t.Fatalf("Load() = %v, want nil", err)
	}
	return h
}

func boardOf(id, title string, repositoryIDs ...string) localboard.Board {
	return localboard.Board{ID: id, Title: title, RepositoryIDs: repositoryIDs, NextNumber: 1}
}

func TestLoadListsTheBoardsByTitleIgnoringCaseAndAccents(t *testing.T) {
	t.Parallel()

	h := newHarness(t, boardOf("b", "Évora"), boardOf("c", "zeta"), boardOf("a", "alpha"))

	list := h.List()
	titles := make([]string, 0, len(list))
	for _, b := range list {
		titles = append(titles, b.Title)
	}
	if diff := cmp.Diff([]string{"alpha", "Évora", "zeta"}, titles); diff != "" {
		t.Errorf("List() titles mismatch (-want +got):\n%s", diff)
	}
	if b, ok := h.Get("b"); !ok || b.RepositoryIDs == nil {
		t.Errorf("Get(b) = %+v, %v, want the board with a non-nil repositories list", b, ok)
	}
	if h.Has("nope") {
		t.Error("Has(nope) = true, want false")
	}
}

func TestAddCreatesTheBoardFromTheFirstNumber(t *testing.T) {
	t.Parallel()
	h := newHarness(t)

	b, err := h.Add(t.Context(), localboard.SaveParams{Title: "  Roadmap ", RepositoryIDs: []string{"web", "api", "web"}})
	if err != nil {
		t.Fatalf("Add() = %v, want nil", err)
	}
	want := localboard.Board{
		ID: "board-1", Title: "Roadmap", RepositoryIDs: []string{"api", "web"}, NextNumber: 1,
		CreatedAt: time.Date(2026, time.December, 1, 9, 0, 0, 0, time.UTC),
	}
	if diff := cmp.Diff(want, b); diff != "" {
		t.Errorf("Add() mismatch (-want +got):\n%s", diff)
	}
	if got, ok := h.Get("board-1"); !ok || got.Title != "Roadmap" {
		t.Errorf("Get() = %+v, %v, want the board in the cache", got, ok)
	}
	if h.changes != 1 {
		t.Errorf("OnChange called %d times, want 1", h.changes)
	}
}

func TestAddRefusesWhatTheBoardCannotBe(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		params localboard.SaveParams
		want   localboard.RefusalReason
	}{
		{"a blank name", localboard.SaveParams{Title: "  ", RepositoryIDs: []string{"web"}}, localboard.RefusalNameEmpty},
		{"a name of 121 characters", localboard.SaveParams{Title: repeat("é", 121), RepositoryIDs: []string{"web"}}, localboard.RefusalNameTooLong},
		{"the name of a local board", localboard.SaveParams{Title: "ROADMAP", RepositoryIDs: []string{"web"}}, localboard.RefusalNameTaken},
		{"the name of a board of GitHub", localboard.SaveParams{Title: "Sprint", RepositoryIDs: []string{"web"}}, localboard.RefusalNameTaken},
		{"no repository", localboard.SaveParams{Title: "New"}, localboard.RefusalNoRepositories},
		{"an unknown repository", localboard.SaveParams{Title: "New", RepositoryIDs: []string{"web", "gone"}}, localboard.RefusalUnknownRepository},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			h := newHarness(t, boardOf("a", "Roadmap", "web"))
			h.github = []string{"sprint"}

			_, err := h.Add(t.Context(), tt.params)

			var refusal *localboard.Refusal
			if !errors.As(err, &refusal) || refusal.Reason != tt.want {
				t.Fatalf("Add() = %v, want the refusal %q", err, tt.want)
			}
			if h.store.writes != 0 {
				t.Errorf("the store was written %d times, want none", h.store.writes)
			}
		})
	}
}

func repeat(s string, n int) string {
	return strings.Repeat(s, n)
}

func TestAddAcceptsANameOf120Characters(t *testing.T) {
	t.Parallel()
	h := newHarness(t)

	if _, err := h.Add(t.Context(), localboard.SaveParams{Title: repeat("é", 120), RepositoryIDs: []string{"web"}}); err != nil {
		t.Errorf("Add() = %v, want nil", err)
	}
}

func TestUpdateReplacesTheTitleAndTheRepositoriesAndLetsTheBoardKeepItsName(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Roadmap", "web"), boardOf("b", "Plan", "api"))

	if err := h.Update(t.Context(), "a", localboard.SaveParams{Title: "roadmap", RepositoryIDs: []string{"docs", "web"}}); err != nil {
		t.Fatalf("Update() = %v, want nil", err)
	}
	got, _ := h.Get("a")
	if got.Title != "roadmap" || !cmp.Equal(got.RepositoryIDs, []string{"docs", "web"}) {
		t.Errorf("Get(a) = %+v, want the new title and repositories", got)
	}

	var refusal *localboard.Refusal
	err := h.Update(t.Context(), "a", localboard.SaveParams{Title: "PLAN", RepositoryIDs: []string{"web"}})
	if !errors.As(err, &refusal) || refusal.Reason != localboard.RefusalNameTaken {
		t.Errorf("Update() with the name of another = %v, want name_taken", err)
	}
	if err = h.Update(t.Context(), "nope", localboard.SaveParams{Title: "x", RepositoryIDs: []string{"web"}}); !errors.Is(err, localboard.ErrNotFound) {
		t.Errorf("Update(nope) = %v, want ErrNotFound", err)
	}
}

func TestAStoreFailureLeavesTheCacheAsItWas(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Roadmap", "web"))
	h.store.err = errors.New("disk full")

	if _, err := h.Add(t.Context(), localboard.SaveParams{Title: "New", RepositoryIDs: []string{"web"}}); err == nil {
		t.Error("Add() = nil, want the failure")
	}
	if err := h.Remove(t.Context(), "a"); err == nil {
		t.Error("Remove() = nil, want the failure")
	}

	if got := h.List(); len(got) != 1 {
		t.Errorf("List() = %+v, want the one board it had", got)
	}
	if h.changes != 0 {
		t.Errorf("OnChange called %d times, want none", h.changes)
	}
}

func TestTheRepositoriesAreAskedOfTheBoards(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("b", "Beta", "web", "api"), boardOf("a", "Alpha", "web"))

	if !h.Manages("a", "web") || h.Manages("a", "api") || h.Manages("nope", "web") {
		t.Error("Manages() answered wrong")
	}
	if !h.HasRepository("api") || h.HasRepository("docs") {
		t.Error("HasRepository() answered wrong")
	}
	if diff := cmp.Diff([]string{"a", "b"}, h.BoardsOf("web")); diff != "" {
		t.Errorf("BoardsOf(web) mismatch (-want +got):\n%s", diff)
	}
	if got := h.BoardsOf("docs"); got == nil || len(got) != 0 {
		t.Errorf("BoardsOf(docs) = %#v, want an empty list", got)
	}
}

func TestRemoveDeletesTheBoardItsCardsAndItsImages(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Roadmap", "web"), boardOf("b", "Other", "web"))
	h.store.cards = []localboard.Card{{BoardID: "a", Number: 1}}
	if err := h.Load(t.Context()); err != nil {
		t.Fatal(err)
	}
	if preview, err := h.RemovalPreview("a"); err != nil || preview.Cards != 1 {
		t.Fatalf("RemovalPreview() = %+v, %v, want 1 card", preview, err)
	}
	dir := h.ImagesDir("a")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}

	if err := h.Remove(t.Context(), "a"); err != nil {
		t.Fatalf("Remove() = %v, want nil", err)
	}

	if h.Has("a") || !h.Has("b") {
		t.Errorf("List() = %+v, want only b", h.List())
	}
	if len(h.Entries("a")) != 0 {
		t.Error("Entries(a) not empty after Remove")
	}
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("images dir stat = %v, want it gone", err)
	}
	if diff := cmp.Diff([]string{"a"}, h.removed); diff != "" {
		t.Errorf("OnRemove mismatch (-want +got):\n%s", diff)
	}
	if err := h.Remove(t.Context(), "a"); !errors.Is(err, localboard.ErrNotFound) {
		t.Errorf("Remove() again = %v, want ErrNotFound", err)
	}
	if _, err := h.RemovalPreview("a"); !errors.Is(err, localboard.ErrNotFound) {
		t.Errorf("RemovalPreview() of a removed board = %v, want ErrNotFound", err)
	}
}

func TestAddRepositoryManagesItAndSyncsOnlyTheOnesItRegistered(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Roadmap", "web"))

	if err := h.AddRepository(t.Context(), "a", board.Link{RepositoryID: "api"}); err != nil {
		t.Fatalf("AddRepository(registered) = %v, want nil", err)
	}
	if h.repos.syncs != 0 {
		t.Errorf("Sync called %d times for a registered repository, want 0", h.repos.syncs)
	}
	if err := h.AddRepository(t.Context(), "a", board.Link{NewID: "fresh", Owner: "acme", Name: "new"}); err != nil {
		t.Fatalf("AddRepository(new) = %v, want nil", err)
	}

	got, _ := h.Get("a")
	if diff := cmp.Diff([]string{"api", "fresh", "web"}, got.RepositoryIDs); diff != "" {
		t.Errorf("RepositoryIDs mismatch (-want +got):\n%s", diff)
	}
	if h.repos.syncs != 1 {
		t.Errorf("Sync called %d times, want 1 for the new repository", h.repos.syncs)
	}
	if err := h.AddRepository(t.Context(), "nope", board.Link{RepositoryID: "api"}); !errors.Is(err, localboard.ErrNotFound) {
		t.Errorf("AddRepository(nope) = %v, want ErrNotFound", err)
	}
}

func TestForgetRepositoryTakesItOffEveryBoardInMemory(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Alpha", "web", "api"), boardOf("b", "Beta", "web"))

	h.ForgetRepository("web")

	if h.HasRepository("web") {
		t.Error("HasRepository(web) = true, want false")
	}
	if got, _ := h.Get("a"); !cmp.Equal(got.RepositoryIDs, []string{"api"}) {
		t.Errorf("RepositoryIDs of a = %v, want only api", got.RepositoryIDs)
	}
	if h.changes != 1 {
		t.Errorf("OnChange called %d times, want 1", h.changes)
	}
}

// harnessWithCards is a harness with the board a and the cards 1 and 2 on it.
func harnessWithCards(t *testing.T) *harness {
	t.Helper()
	h := newHarness(t, boardOf("a", "Roadmap", "web"))
	h.store.cards = []localboard.Card{
		{BoardID: "a", Number: 1, Title: "One", Status: localboard.StatusTodo},
		{BoardID: "a", Number: 2, Title: "Two", Status: localboard.StatusTodo},
	}
	if err := h.Load(t.Context()); err != nil {
		t.Fatal(err)
	}
	return h
}

func TestReconcileStoresOnlyTheStatusesThatChanged(t *testing.T) {
	t.Parallel()
	h := harnessWithCards(t)
	work := map[string]task.CardWork{task.LocalCardKey("a", 2): {Active: true}}

	if err := h.Reconcile(t.Context(), work); err != nil {
		t.Fatalf("Reconcile() = %v, want nil", err)
	}

	if one, _ := h.Entry("a", 1); one.Status != localboard.StatusTodo {
		t.Errorf("card 1 = %q, want todo", one.Status)
	}
	if two, _ := h.Entry("a", 2); two.Status != localboard.StatusInProgress {
		t.Errorf("card 2 = %q, want in_progress", two.Status)
	}
	if h.store.cards[0].Status != localboard.StatusTodo || h.store.cards[1].Status != localboard.StatusInProgress {
		t.Errorf("stored cards = %+v, want only card 2 changed", h.store.cards)
	}
	if len(h.cardsOf["a"]) != 2 || h.changes != 1 {
		t.Errorf("OnCards got %d entries and OnChange %d calls, want 2 and 1", len(h.cardsOf["a"]), h.changes)
	}
}

func TestReconcileWithNothingToChangeWritesAndTellsNothing(t *testing.T) {
	t.Parallel()
	h := harnessWithCards(t)

	if err := h.Reconcile(t.Context(), nil); err != nil {
		t.Fatalf("Reconcile() = %v, want nil", err)
	}

	if h.store.writes != 0 || h.changes != 0 || len(h.cardsOf) != 0 {
		t.Errorf("writes %d, changes %d, OnCards %v, want none", h.store.writes, h.changes, h.cardsOf)
	}
}

func TestReconcileGivesBackACardWhoseTaskWasDeletedWithoutAMerge(t *testing.T) {
	t.Parallel()
	h := harnessWithCards(t)
	active := map[string]task.CardWork{task.LocalCardKey("a", 1): {Active: true}}
	if err := h.Reconcile(t.Context(), active); err != nil {
		t.Fatal(err)
	}

	if err := h.Reconcile(t.Context(), nil); err != nil {
		t.Fatalf("Reconcile() = %v, want nil", err)
	}

	if one, _ := h.Entry("a", 1); one.Status != localboard.StatusTodo {
		t.Errorf("card 1 = %q, want todo again", one.Status)
	}
}

func TestReconcileKeepsADoneCardDoneWhenItsTaskIsGone(t *testing.T) {
	t.Parallel()
	h := harnessWithCards(t)
	merged := map[string]task.CardWork{task.LocalCardKey("a", 1): {Active: true, Merged: true}}
	for _, work := range []map[string]task.CardWork{merged, nil} {
		if err := h.Reconcile(t.Context(), work); err != nil {
			t.Fatal(err)
		}
	}

	if one, _ := h.Entry("a", 1); one.Status != localboard.StatusDone {
		t.Errorf("card 1 = %q, want done", one.Status)
	}
}

func TestRecordReadsTheCardsBackAndTellsWhoFollowsThem(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Roadmap", "web"))

	err := h.Record(t.Context(), "a", "disc", []localboard.Write{{DraftID: "x", Title: "New card"}})
	if err != nil {
		t.Fatalf("Record() = %v, want nil", err)
	}
	if entry, ok := h.Entry("a", 1); !ok || entry.Title != "New card" {
		t.Errorf("Entry(1) = %+v, %v, want the recorded card", entry, ok)
	}
	if len(h.cardsOf["a"]) != 1 || h.changes != 1 {
		t.Errorf("OnCards got %d entries and OnChange %d calls, want 1 and 1", len(h.cardsOf["a"]), h.changes)
	}
}

func TestAFailedRecordLeavesTheCardsAndTellsNobody(t *testing.T) {
	t.Parallel()
	h := harnessWithCards(t)
	h.store.err = errors.New("disk full")

	if err := h.Record(t.Context(), "a", "disc", []localboard.Write{{DraftID: "x"}}); err == nil {
		t.Fatal("Record() = nil, want the failure")
	}

	if len(h.Entries("a")) != 2 || h.changes != 0 || len(h.cardsOf) != 0 {
		t.Errorf("entries %d, changes %d, OnCards %v, want the cards as they were and no news", len(h.Entries("a")), h.changes, h.cardsOf)
	}
}

func TestDeleteCardRemovesItAndHandsOverTheRest(t *testing.T) {
	t.Parallel()
	h := harnessWithCards(t)

	if err := h.DeleteCard(t.Context(), "a", 1); err != nil {
		t.Fatalf("DeleteCard() = %v, want nil", err)
	}

	if _, ok := h.Entry("a", 1); ok {
		t.Error("card 1 still on the board")
	}
	if len(h.cardsOf["a"]) != 1 || h.changes != 1 {
		t.Errorf("OnCards got %d entries and OnChange %d calls, want 1 and 1", len(h.cardsOf["a"]), h.changes)
	}
	if err := h.DeleteCard(t.Context(), "a", 1); !errors.Is(err, localboard.ErrCardNotFound) {
		t.Errorf("DeleteCard() again = %v, want ErrCardNotFound", err)
	}
}

const (
	imageA = "0b7f2f6e-1c43-4f9f-a3a8-2d1b6b8d1e11.png"
	imageB = "6a1c0b25-0d8a-4c0e-9f64-3c1b2b6a7d90.jpg"
)

func TestKeepImagesCopiesEachFileOnceAndPrivately(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Roadmap", "web"))
	source := t.TempDir()
	first, second := filepath.Join(source, imageA), filepath.Join(source, imageB)
	for file, data := range map[string]string{first: "one", second: "two"} {
		if err := os.WriteFile(file, []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.KeepImages("a", []string{first}); err != nil {
		t.Fatalf("KeepImages() = %v, want nil", err)
	}
	// The same name later with other bytes doesn't replace the kept file.
	if err := os.WriteFile(first, []byte("changed"), 0o600); err != nil {
		t.Fatal(err)
	}

	if err := h.KeepImages("a", []string{first, second}); err != nil {
		t.Fatalf("KeepImages() again = %v, want nil", err)
	}

	got, err := h.ImageData("a", imageA)
	if err != nil || string(got) != "one" {
		t.Errorf("ImageData(%s) = %q, %v, want one", imageA, got, err)
	}
	if got, err = h.ImageData("a", imageB); err != nil || string(got) != "two" {
		t.Errorf("ImageData(%s) = %q, %v, want two", imageB, got, err)
	}
	info, err := os.Stat(filepath.Join(h.ImagesDir("a"), imageA))
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Errorf("kept file = %v, %v, want mode 0600", info, err)
	}
	if dir, err := os.Stat(h.ImagesDir("a")); err != nil || dir.Mode().Perm() != 0o700 {
		t.Errorf("images dir = %v, %v, want mode 0700", dir, err)
	}
	entries, _ := os.ReadDir(h.ImagesDir("a"))
	if len(entries) != 2 {
		t.Errorf("images dir has %d files, want 2 and no temporary", len(entries))
	}
}

func TestKeepImagesFailsOnAFileThatIsNotThere(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Roadmap", "web"))

	if err := h.KeepImages("a", []string{filepath.Join(t.TempDir(), imageA)}); err == nil {
		t.Error("KeepImages() = nil, want the failure")
	}
}

func TestImageDataRefusesWhatIsNotAnImageName(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Roadmap", "web"))

	for _, file := range []string{"../secret.png", "notes.txt", "x.png", "images/" + imageA, ""} {
		if _, err := h.ImageData("a", file); err == nil {
			t.Errorf("ImageData(%q) = nil error, want a refusal", file)
		}
	}
}

func TestImagesDirIsUnderTheBoardInTheDataFolder(t *testing.T) {
	t.Parallel()
	h := newHarness(t)

	if got, want := h.ImagesDir("a"), filepath.Join(h.dataDir, "local-boards", "a", "images"); got != want {
		t.Errorf("ImagesDir() = %q, want %q", got, want)
	}
}

// blockingStore holds ListLocalCards, the last read of a reload, until released.
type blockingStore struct {
	*fakeStore
	armed   atomic.Bool
	entered chan struct{}
	release chan struct{}
}

func (b *blockingStore) ListLocalCards(ctx context.Context) ([]localboard.Card, error) {
	cards, err := b.fakeStore.ListLocalCards(ctx)
	if b.armed.Load() {
		b.entered <- struct{}{}
		<-b.release
	}
	return cards, err
}

func TestABoardAddedWhileACardsWriteReloadsIsNotLostToIt(t *testing.T) {
	t.Parallel()
	blocking := &blockingStore{
		fakeStore: &fakeStore{boards: []localboard.Board{boardOf("a", "Roadmap", "web")}},
		entered:   make(chan struct{}, 1), release: make(chan struct{}),
	}
	svc := localboard.New(localboard.Deps{
		Store:        blocking,
		Repositories: &fakeRepositories{repos: []repository.Repository{{ID: "web"}}},
	})
	if err := svc.Load(t.Context()); err != nil {
		t.Fatal(err)
	}

	blocking.armed.Store(true)
	recorded := make(chan error, 1)
	go func() {
		recorded <- svc.Record(t.Context(), "a", "disc", []localboard.Write{{DraftID: "x", Title: "Card"}})
	}()
	<-blocking.entered // the reload read the boards and waits to read the cards

	added := make(chan error, 1)
	go func() {
		_, err := svc.Add(t.Context(), localboard.SaveParams{Title: "New", RepositoryIDs: []string{"web"}})
		added <- err
	}()
	time.Sleep(50 * time.Millisecond)
	close(blocking.release)

	for _, done := range []chan error{recorded, added} {
		if err := <-done; err != nil {
			t.Fatalf("write = %v, want nil", err)
		}
	}
	if got := len(svc.List()); got != 2 {
		t.Errorf("List() has %d boards, want 2: the reload undid the Add", got)
	}
}

func TestTheDeploysFollowAnUpdateAndARemoval(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Roadmap", "web"), boardOf("b", "Plan", "api"))

	if err := h.Update(t.Context(), "a", localboard.SaveParams{Title: "Roadmap", RepositoryIDs: []string{"docs"}}); err != nil {
		t.Fatalf("Update() = %v, want nil", err)
	}
	if h.links != 1 {
		t.Errorf("OnLinks after Update = %d calls, want 1", h.links)
	}
	if err := h.Remove(t.Context(), "b"); err != nil {
		t.Fatalf("Remove() = %v, want nil", err)
	}
	if h.links != 2 {
		t.Errorf("OnLinks after Remove = %d calls, want 2", h.links)
	}
}

func TestAFailureOfTheDeploysComesBack(t *testing.T) {
	t.Parallel()
	h := newHarness(t, boardOf("a", "Roadmap", "web"), boardOf("b", "Plan", "api"))
	h.linkErr = errors.New("read failed")

	err := h.Update(t.Context(), "a", localboard.SaveParams{Title: "Roadmap", RepositoryIDs: []string{"docs"}})
	if !errors.Is(err, h.linkErr) {
		t.Errorf("Update() = %v, want the failure of OnLinks", err)
	}
	if err = h.Remove(t.Context(), "b"); !errors.Is(err, h.linkErr) {
		t.Errorf("Remove() = %v, want the failure of OnLinks", err)
	}
}
