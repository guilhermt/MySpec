package divergence_test

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/divergence"
)

var epoch = time.Date(2026, time.October, 1, 10, 0, 0, 0, time.UTC)

// fakeStore keeps the rows in memory.
type fakeStore struct {
	rows    map[string]divergence.Row // by item and stage, as rowKey writes it
	failPut error
	failDel error
}

// rowKey is where the fake keeps the row of a conversation of an item.
func rowKey(itemID, stage string) string { return itemID + "|" + stage }

func newFakeStore() *fakeStore { return &fakeStore{rows: map[string]divergence.Row{}} }

func (f *fakeStore) Divergences(context.Context) ([]divergence.Row, error) {
	list := make([]divergence.Row, 0, len(f.rows))
	for _, row := range f.rows {
		list = append(list, row)
	}
	return list, nil
}

func (f *fakeStore) PutDivergence(_ context.Context, row divergence.Row) error {
	if f.failPut != nil {
		return f.failPut
	}
	f.rows[rowKey(row.ItemID, row.Stage)] = row
	return nil
}

func (f *fakeStore) DeleteDivergence(_ context.Context, itemID, stage string) error {
	if f.failDel != nil {
		return f.failDel
	}
	delete(f.rows, rowKey(itemID, stage))
	return nil
}

func (f *fakeStore) DeleteDivergences(_ context.Context, itemID string) error {
	if f.failDel != nil {
		return f.failDel
	}
	for key, row := range f.rows {
		if row.ItemID == itemID {
			delete(f.rows, key)
		}
	}
	return nil
}

// fixture is a service over a fake store, with the clock and the changes it
// told.
type fixture struct {
	svc     *divergence.Service
	store   *fakeStore
	now     time.Time
	changed []string
}

func newFixture(t *testing.T) *fixture {
	t.Helper()

	f := &fixture{store: newFakeStore(), now: epoch}
	f.svc = divergence.New(divergence.Deps{
		Store:    f.store,
		Log:      slog.New(slog.DiscardHandler),
		Now:      func() time.Time { return f.now },
		OnChange: func(id string) { f.changed = append(f.changed, id) },
	})
	return f
}

func commitMissing(files int) divergence.Divergence {
	return divergence.Divergence{
		ItemID: "task-1", Stage: "step:3", Kind: divergence.KindCommitMissing,
		Facts: divergence.Facts{Branch: "153-x", Files: files},
	}
}

func mustOpen(t *testing.T, f *fixture, d divergence.Divergence) bool {
	t.Helper()

	opened, err := f.svc.Open(t.Context(), d)
	if err != nil {
		t.Fatalf("Open() = %v, want nil", err)
	}
	return opened
}

func TestOpenRecordsTheDivergence(t *testing.T) {
	t.Parallel()
	f := newFixture(t)

	if !mustOpen(t, f, commitMissing(2)) {
		t.Fatal("Open() = false, want true for a new divergence")
	}

	want := commitMissing(2)
	want.StartedAt = epoch
	got, ok := f.svc.Get("task-1", "step:3")
	if !ok {
		t.Fatal("Get() found nothing, want the divergence")
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("Get() mismatch (-want +got):\n%s", diff)
	}
	if len(f.store.rows) != 1 {
		t.Errorf("rows = %d, want 1", len(f.store.rows))
	}
	if diff := cmp.Diff([]string{"task-1"}, f.changed); diff != "" {
		t.Errorf("OnChange mismatch (-want +got):\n%s", diff)
	}
}

func TestOpenTheSameDivergenceAgainChangesNothing(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	mustOpen(t, f, commitMissing(2))
	f.now = epoch.Add(time.Hour)

	if mustOpen(t, f, commitMissing(2)) {
		t.Error("Open(same) = true, want false")
	}
	if len(f.changed) != 1 {
		t.Errorf("OnChange called %d times, want 1", len(f.changed))
	}
}

func TestOpenNewFactsOfTheSameKindKeepWhenItStarted(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	mustOpen(t, f, commitMissing(2))
	f.now = epoch.Add(time.Hour)

	if !mustOpen(t, f, commitMissing(5)) {
		t.Fatal("Open(new facts) = false, want true")
	}

	got, _ := f.svc.Get("task-1", "step:3")
	if !got.StartedAt.Equal(epoch) || got.Facts.Files != 5 {
		t.Errorf("Get() = started %v, files %d, want started %v, files 5", got.StartedAt, got.Facts.Files, epoch)
	}
}

func TestOpenAnotherKindStartsAgain(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	mustOpen(t, f, commitMissing(2))
	f.now = epoch.Add(time.Hour)

	next := commitMissing(2)
	next.Kind = divergence.KindReportMissing
	if !mustOpen(t, f, next) {
		t.Fatal("Open() = false, want true")
	}

	got, _ := f.svc.Get("task-1", "step:3")
	if !got.StartedAt.Equal(f.now) || got.Kind != divergence.KindReportMissing {
		t.Errorf("Get() = %v of %s, want %s started at %v", got.Kind, got.StartedAt, divergence.KindReportMissing, f.now)
	}
	if len(f.store.rows) != 1 {
		t.Errorf("rows = %d, want 1: a conversation has one divergence", len(f.store.rows))
	}
}

func TestEachConversationOfAnItemHasItsOwnDivergence(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	mustOpen(t, f, commitMissing(2))
	f.now = epoch.Add(time.Hour)
	other := commitMissing(1)
	other.Stage = "step:4"
	mustOpen(t, f, other)

	if len(f.store.rows) != 2 {
		t.Errorf("rows = %d, want 2: one per conversation", len(f.store.rows))
	}
	stages := make([]string, 0, 2)
	for _, d := range f.svc.List("task-1") {
		stages = append(stages, d.Stage)
	}
	if diff := cmp.Diff([]string{"step:3", "step:4"}, stages); diff != "" {
		t.Errorf("List() stages mismatch (-want +got):\n%s", diff)
	}

	if err := f.svc.Clear(t.Context(), "task-1", "step:3"); err != nil {
		t.Fatalf("Clear() = %v, want nil", err)
	}
	if _, ok := f.svc.Get("task-1", "step:4"); !ok {
		t.Error("Get(step:4) found nothing, want it to outlast the clear of step:3")
	}

	if err := f.svc.ClearItem(t.Context(), "task-1"); err != nil {
		t.Fatalf("ClearItem() = %v, want nil", err)
	}
	if got := f.svc.List("task-1"); len(got) != 0 || len(f.store.rows) != 0 {
		t.Errorf("List() = %v with %d rows, want none after ClearItem", got, len(f.store.rows))
	}
}

func TestOpenWhenTheStoreFailsKeepsTheCache(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.store.failPut = errors.New("disk")

	if _, err := f.svc.Open(t.Context(), commitMissing(2)); err == nil {
		t.Fatal("Open() = nil, want the error")
	}
	if _, ok := f.svc.Get("task-1", "step:3"); ok {
		t.Error("Get() found a divergence the store never kept")
	}
	if len(f.changed) != 0 {
		t.Errorf("OnChange called %d times, want none", len(f.changed))
	}
}

func TestClear(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		kinds     []divergence.Kind
		wantAfter bool
		wantTold  int
	}{
		"without kinds":    {wantAfter: false, wantTold: 2},
		"a kind it is":     {kinds: []divergence.Kind{divergence.KindReportMissing, divergence.KindCommitMissing}, wantAfter: false, wantTold: 2},
		"only other kinds": {kinds: []divergence.Kind{divergence.KindReportMissing}, wantAfter: true, wantTold: 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			f := newFixture(t)
			mustOpen(t, f, commitMissing(2))

			if err := f.svc.Clear(t.Context(), "task-1", "step:3", tc.kinds...); err != nil {
				t.Fatalf("Clear() = %v, want nil", err)
			}

			if _, ok := f.svc.Get("task-1", "step:3"); ok != tc.wantAfter {
				t.Errorf("Get() found = %v, want %v", ok, tc.wantAfter)
			}
			if len(f.store.rows) == 1 != tc.wantAfter {
				t.Errorf("rows = %d, want the row kept = %v", len(f.store.rows), tc.wantAfter)
			}
			if len(f.changed) != tc.wantTold {
				t.Errorf("OnChange called %d times, want %d", len(f.changed), tc.wantTold)
			}
		})
	}
}

func TestClearWithNothingToClearIsQuiet(t *testing.T) {
	t.Parallel()
	f := newFixture(t)

	if err := f.svc.Clear(t.Context(), "task-1", "step:3"); err != nil {
		t.Fatalf("Clear() = %v, want nil", err)
	}
	if len(f.changed) != 0 {
		t.Errorf("OnChange called %d times, want none", len(f.changed))
	}
}

func TestClearWhenTheStoreFailsKeepsTheDivergence(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	mustOpen(t, f, commitMissing(2))
	f.store.failDel = errors.New("disk")

	if err := f.svc.Clear(t.Context(), "task-1", "step:3"); err == nil {
		t.Fatal("Clear() = nil, want the error")
	}
	if _, ok := f.svc.Get("task-1", "step:3"); !ok {
		t.Error("Get() found nothing, want the divergence the store still has")
	}
}

func TestGetReturnsACopy(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	d := divergence.Divergence{
		ItemID: "task-1", Stage: "pr", Kind: divergence.KindPRsAmbiguous,
		Facts: divergence.Facts{PRs: []divergence.PR{{Number: 1}}, Candidates: []string{"a"}, Conflicts: []string{"x.go"}},
	}
	mustOpen(t, f, d)

	got, _ := f.svc.Get("task-1", "pr")
	got.Facts.PRs[0].Number = 99
	got.Facts.Candidates[0] = "z"
	got.Facts.Conflicts[0] = "y.go"

	again, _ := f.svc.Get("task-1", "pr")
	if again.Facts.PRs[0].Number != 1 || !slices.Equal(again.Facts.Candidates, []string{"a"}) || !slices.Equal(again.Facts.Conflicts, []string{"x.go"}) {
		t.Errorf("Get() = %+v, want the cache untouched", again.Facts)
	}
}

func TestForgetDropsOnlyTheCache(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	mustOpen(t, f, commitMissing(2))

	f.svc.Forget("task-1")

	if _, ok := f.svc.Get("task-1", "step:3"); ok {
		t.Error("Get() found the divergence of a forgotten item")
	}
}

func TestLoadReadsTheRowsAndDropsWhatItCannotRead(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.store.rows["ok"] = divergence.Row{
		ItemID: "ok", Stage: "pr", Kind: "push_rejected", Facts: `{"branch":"b","files":0}`, StartedAt: epoch,
	}
	f.store.rows["unknown"] = divergence.Row{ItemID: "unknown", Stage: "pr", Kind: "from_the_future", Facts: `{}`, StartedAt: epoch}
	f.store.rows["broken"] = divergence.Row{ItemID: "broken", Stage: "pr", Kind: "push_rejected", Facts: `{`, StartedAt: epoch}

	if err := f.svc.Load(t.Context()); err != nil {
		t.Fatalf("Load() = %v, want nil", err)
	}

	got, ok := f.svc.Get("ok", "pr")
	if !ok || got.Kind != divergence.KindPushRejected || got.Facts.Branch != "b" || got.Stage != "pr" {
		t.Errorf("Get(ok) = %+v, %v, want the push_rejected of branch b", got, ok)
	}
	for _, id := range []string{"unknown", "broken"} {
		if _, found := f.svc.Get(id, "pr"); found {
			t.Errorf("Get(%s) found a divergence, want it dropped", id)
		}
	}
}
