package discussionflow_test

import (
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/discussionflow"
	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/session"
)

// localChainArtifact holds an epic of two cards, and a card of its own that
// depends on the second one.
const localChainArtifact = `---
status: drafts
---

## Draft: invoices-epic
- Kind: epic
- Repository: acme/web

### Title
Invoices

### Body
Everything about invoices.

## Draft: invoice-schema
- Kind: new
- Repository: acme/api
- Epic: invoices-epic

### Title
Invoice schema

### Body
The schema.

## Draft: invoice-export
- Kind: new
- Repository: acme/web
- Epic: invoices-epic
- Depends on: invoice-schema

### Title
Invoice export

### Body
The export.

## Draft: invoice-report
- Kind: new
- Repository: acme/api
- Depends on: invoice-export

### Title
Invoice report

### Body
The report.
`

func TestAChainOfALocalBoardIsRecordedInOneWrite(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.startLocal()
	f.record(id, localChainArtifact)
	f.approveQuietly(id, "invoices-epic", "invoice-schema", "invoice-export", "invoice-report")
	f.flow.Check(id)

	f.waitFor(id, func(s discussionflow.State) bool {
		return !s.Publishing && f.draftIn(s, "invoice-report").Published.Done()
	})

	records := f.local.recorded()
	if len(records) != 1 || len(records[0]) != 4 {
		t.Fatalf("recorded %d writes, want one of 4 drafts: %+v", len(records), records)
	}
	byID := map[string]localboard.Write{}
	for _, w := range records[0] {
		byID[w.DraftID] = w
	}
	if !byID["invoices-epic"].Epic {
		t.Error("the epic was not recorded as an epic")
	}
	if diff := cmp.Diff(&localboard.Link{Draft: "invoices-epic"}, byID["invoice-schema"].Parent); diff != "" {
		t.Errorf("parent of invoice-schema mismatch (-want +got):\n%s", diff)
	}
	wantDeps := []localboard.Link{{Draft: "invoice-schema", Position: 0}}
	if diff := cmp.Diff(wantDeps, byID["invoice-export"].Dependencies); diff != "" {
		t.Errorf("dependencies of invoice-export mismatch (-want +got):\n%s", diff)
	}

	state := f.state(id)
	for i, draftID := range []string{"invoices-epic", "invoice-schema", "invoice-export", "invoice-report"} {
		d := f.draftIn(state, draftID)
		if !d.Published.Done() || d.Published.Number != i+1 || d.Published.URL != "" {
			t.Errorf("draft %s published = %+v, want card #%d", draftID, d.Published, i+1)
		}
		if d.Reference() != numberOf(i+1) {
			t.Errorf("draft %s reference = %q, want %q", draftID, d.Reference(), numberOf(i+1))
		}
	}
	if got := f.local.card(2).Epic; got != 1 {
		t.Errorf("epic of card #2 = %d, want 1", got)
	}
	if got := f.local.card(4).Dependencies; len(got) != 1 || got[0] != 3 {
		t.Errorf("dependencies of card #4 = %v, want [3]", got)
	}
	if f.boards.refreshed() != 0 {
		t.Error("a local publication refreshed the board of GitHub")
	}
	if len(f.sessions.markersOf(session.MarkerDraftsPublished)) == 0 {
		t.Error("no drafts published marker in the conversation")
	}
	if len(f.gh.made()) != 0 {
		t.Errorf("GitHub was written: %v", f.gh.made())
	}
}

func TestAnUpdateOfALocalCardRecordsTheCardAndOnlyAddsDependencies(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	base := f.local.addCard("acme", "api", "Base", 0)
	card := f.local.addCard("acme", "web", "Card", 0, base)
	other := f.local.addCard("acme", "web", "Other", 0)
	id := f.startLocal(card)
	f.record(id, `---
status: drafts
---

## Draft: card-update
- Kind: update
- Card: `+numberOf(card)+`
- Depends on: `+numberOf(base)+`, `+numberOf(other)+`

### Title
Card rewritten

### Body
New body.
`)
	f.approve(id, "card-update")
	f.waitPublished(id, "card-update")

	records := f.local.recorded()
	if len(records) != 1 {
		t.Fatalf("recorded %d times, want 1", len(records))
	}
	w := records[0][0]
	if w.Number != card || w.Title != "Card rewritten" {
		t.Errorf("write = %+v, want an update of card %d", w, card)
	}
	wantDeps := []localboard.Link{{Number: base, Position: 0}, {Number: other, Position: 1}}
	if diff := cmp.Diff(wantDeps, w.Dependencies); diff != "" {
		t.Errorf("dependencies of the write mismatch (-want +got):\n%s", diff)
	}
	got := f.local.card(card)
	if diff := cmp.Diff([]int{base, other}, got.Dependencies); diff != "" {
		t.Errorf("dependencies of the card mismatch (-want +got):\n%s", diff)
	}
	if got.Status != localboard.StatusTodo {
		t.Errorf("status of the card = %q, want it as it was", got.Status)
	}
	d := f.draftState(id, "card-update").Draft
	if d.Published.Outcome != discussion.OutcomeUpdated || d.Reference() != numberOf(card) {
		t.Errorf("published = %+v, reference %q", d.Published, d.Reference())
	}
}

func TestAnUpdateWhoseCardWasDeletedFailsWithoutWritingAnything(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	card := f.local.addCard("acme", "web", "Card", 0)
	id := f.startLocal(card)
	f.record(id, `---
status: drafts
---

## Draft: card-update
- Kind: update
- Card: `+numberOf(card)+`

### Title
Card rewritten

### Body
New body.
`)
	f.local.deleteCard(card)
	f.approve(id, "card-update")

	d := f.waitFailed(id, "card-update")
	if want := "The card this update rewrites is no longer on the board."; d.PublishError != want {
		t.Errorf("publish error = %q, want %q", d.PublishError, want)
	}
	if len(f.local.recorded()) != 0 {
		t.Error("something was recorded")
	}
}

func TestADeletedEpicAndDependencyBecomeWarnings(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	epic := f.local.addCard("acme", "web", "Epic", 0)
	f.local.addCard("acme", "web", "Child", epic)
	dependency := f.local.addCard("acme", "api", "Dependency", 0)
	id := f.startLocal()
	f.record(id, `---
status: drafts
---

## Draft: invoice-report
- Kind: new
- Repository: acme/api
- Epic: `+numberOf(epic)+`
- Depends on: `+numberOf(dependency)+`

### Title
Invoice report

### Body
The report.
`)
	f.local.deleteCard(epic)
	f.local.deleteCard(dependency)
	f.approve(id, "invoice-report")

	d := f.waitPublished(id, "invoice-report")
	records := f.local.recorded()
	if len(records) != 1 || records[0][0].Parent != nil || len(records[0][0].Dependencies) != 0 {
		t.Fatalf("write = %+v, want no parent and no dependency", records)
	}
	want := []string{
		"#" + "1 is no longer on the board, so the epic was left out.",
		"#" + "3 is no longer on the board, so the dependency was left out.",
	}
	if diff := cmp.Diff(want, d.Warnings); diff != "" {
		t.Errorf("warnings mismatch (-want +got):\n%s", diff)
	}
	if got := d.Dependencies[0]; got.Dropped != discussion.DropUnavailable || got.Detail != "the card was deleted" {
		t.Errorf("dependency = %+v, want dropped as unavailable", got)
	}
}

func TestADependencyOnADiscardedDraftIsDroppedFromALocalCard(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.startLocal()
	f.record(id, `---
status: drafts
---

## Draft: schema
- Kind: new
- Repository: acme/api

### Title
Schema

### Body
The schema.

## Draft: export
- Kind: new
- Repository: acme/api
- Depends on: schema

### Title
Export

### Body
The export.
`)
	f.decide(id, "schema", discussion.DecisionDiscarded)
	f.approve(id, "export")

	d := f.waitPublished(id, "export")
	if got := d.Dependencies[0]; got.Dropped != discussion.DropDiscarded {
		t.Errorf("dependency = %+v, want dropped as discarded", got)
	}
}

func TestADraftOfARepositoryTheBoardNoLongerManagesFails(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.startLocal()
	f.record(id, looseArtifact)
	f.local.manage(webID)
	f.approve(id, "invoice-report")

	d := f.waitFailed(id, "invoice-report")
	if want := "acme/api is no longer managed by the board."; d.PublishError != want {
		t.Errorf("publish error = %q, want %q", d.PublishError, want)
	}
}

func TestADiscussionWhoseBoardWasRemovedSaysSo(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.startLocal()
	f.record(id, looseArtifact)
	f.local.remove()
	f.approve(id, "invoice-report")

	d := f.waitFailed(id, "invoice-report")
	if want := "The board of this discussion was removed."; d.PublishError != want {
		t.Errorf("publish error = %q, want %q", d.PublishError, want)
	}
}

func TestAFailedRecordingIsTakenUpByRetry(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.startLocal()
	f.record(id, looseArtifact)
	f.local.failRecord(errors.New("disk full"))
	f.approve(id, "invoice-report")

	d := f.waitFailed(id, "invoice-report")
	if !strings.HasPrefix(d.PublishError, "Couldn't record the publication: ") ||
		!strings.Contains(d.PublishError, "disk full") {
		t.Errorf("publish error = %q", d.PublishError)
	}

	f.local.failRecord(nil)
	if err := f.flow.Retry(t.Context(), id, "invoice-report"); err != nil {
		t.Fatalf("retry: %v", err)
	}
	d = f.waitPublished(id, "invoice-report")
	if d.PublishError != "" || d.Published.Number != 1 {
		t.Errorf("draft after retry = %+v", d)
	}
	if got := len(f.local.recorded()); got != 1 {
		t.Errorf("recorded %d times, want 1", got)
	}
}

func TestTheImagesOfTheDraftsOfADiscussionAreKeptWithTheBoard(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.startLocal()
	stored, _ := f.discussions.Get(id)
	img := images.Image{ID: "6f1d2c1e-0000-4000-8000-0000000000aa", MediaType: images.PNG}
	path := images.Path(stored.ArtifactsDir, img)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("png"), 0o600); err != nil {
		t.Fatal(err)
	}
	f.record(id, strings.Replace(looseArtifact, "The report of the invoices.",
		"![Shows it]("+images.Ref(img)+")", 1))
	f.approve(id, "invoice-report")
	f.waitPublished(id, "invoice-report")

	if diff := cmp.Diff([]string{path}, f.local.keptFiles()); diff != "" {
		t.Errorf("kept images mismatch (-want +got):\n%s", diff)
	}
}

func TestAFailedCopyOfTheImagesFailsWithoutWritingAnything(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.startLocal()
	stored, _ := f.discussions.Get(id)
	img := images.Image{ID: "6f1d2c1e-0000-4000-8000-0000000000ab", MediaType: images.PNG}
	path := images.Path(stored.ArtifactsDir, img)
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("png"), 0o600); err != nil {
		t.Fatal(err)
	}
	f.record(id, strings.Replace(looseArtifact, "The report of the invoices.",
		"![Shows it]("+images.Ref(img)+")", 1))
	f.local.mu.Lock()
	f.local.keepErr = errors.New("disk full")
	f.local.mu.Unlock()
	f.approve(id, "invoice-report")

	d := f.waitFailed(id, "invoice-report")
	if !strings.HasPrefix(d.PublishError, "Couldn't record the publication: ") ||
		!strings.Contains(d.PublishError, "disk full") {
		t.Errorf("publish error = %q", d.PublishError)
	}
	if got := len(f.local.recorded()); got != 0 {
		t.Errorf("recorded %d times, want none", got)
	}
}

func TestARecordingWhoseReadingBackFailsIsNeverRecordedAgain(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.startLocal()
	f.record(id, looseArtifact)
	f.local.mu.Lock()
	f.local.afterRecord = func() { f.store.failReads(2) }
	f.local.mu.Unlock()
	f.approve(id, "invoice-report")

	f.waitFor(id, func(s discussionflow.State) bool { return len(f.local.recorded()) == 1 && !s.Publishing })
	f.flow.Check(id)
	f.flow.Check(id)
	d := f.waitPublished(id, "invoice-report")
	if d.Published.Number != 1 {
		t.Errorf("published = %+v, want card #1", d.Published)
	}
	if got := len(f.local.recorded()); got != 1 {
		t.Errorf("recorded %d times, want 1", got)
	}
}

func TestARecordingNotReadBackHoldsTheArtifactAndTheEdits(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.startLocal()
	f.record(id, looseArtifact)
	f.local.mu.Lock()
	// the reading back of the run, the edit and the next evaluation all fail
	f.local.afterRecord = func() { f.store.failReads(3) }
	f.local.mu.Unlock()
	f.approve(id, "invoice-report")
	f.waitFor(id, func(s discussionflow.State) bool { return len(f.local.recorded()) == 1 && !s.Publishing })

	if err := f.flow.SetDraftText(t.Context(), id, "invoice-report", "Edited", "Edited."); err == nil {
		t.Error("an edit went through before the drafts were read back")
	}
	f.write(id, discussion.DraftsFile, strings.Replace(looseArtifact, "Invoice report", "Invoice report v2", 1)+
		"\n## Draft: another\n- Kind: new\n- Repository: acme/api\n\n### Title\nAnother\n\n### Body\nMore.\n")
	f.sessions.idle(id)
	f.flow.Check(id)
	f.flow.Check(id)

	d := f.waitPublished(id, "invoice-report")
	if d.Published.Number != 1 || d.Title != "Invoice report" {
		t.Errorf("draft = %+v, want card #1 as recorded", d)
	}
	f.waitFor(id, func(s discussionflow.State) bool {
		return slices.ContainsFunc(s.Drafts, func(ds discussionflow.DraftState) bool { return ds.Draft.ID == "another" })
	})
	if got := len(f.local.recorded()); got != 1 {
		t.Errorf("recorded %d times, want 1", got)
	}
}
