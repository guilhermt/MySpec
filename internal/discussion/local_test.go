package discussion_test

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/task"
)

const localBoardID = "7b6c3c1e-2f8a-4c7e-9b1d-2a4f5e6d7c8b"

// localCatalog is a local board with two cards.
func localCatalog() discussion.Catalog {
	return discussion.Catalog{
		Local:        true,
		Repositories: []string{"acme/web"},
		Cards: map[string]discussion.InputCard{
			"#3": {Owner: "acme", Name: "web", Number: 3, Title: "Invoices", Board: localBoardID},
			"#4": {Owner: "acme", Name: "web", Number: 4, Title: "Reports", Board: localBoardID},
		},
	}
}

// createLocal makes a discussion of a local board with the cards given.
func (f *fixture) createLocal(title string, numbers ...int) discussion.Discussion {
	f.t.Helper()

	return f.createOnBoard(localBoardID, discussion.BoardLocal, title, numbers...)
}

// createOnBoard makes a discussion of the board and kind given.
func (f *fixture) createOnBoard(boardID string, kind discussion.BoardKind, title string, numbers ...int) discussion.Discussion {
	f.t.Helper()

	cards := make([]discussion.InputCard, 0, len(numbers))
	for _, n := range numbers {
		cards = append(cards, discussion.InputCard{Owner: "acme", Name: "web", Number: n, Title: "Card", Board: boardID})
	}
	d, err := f.service.Create(f.t.Context(), discussion.CreateParams{
		BoardID: boardID, BoardKind: kind, BoardTitle: "Local",
		Title: title, Text: "text", Cards: cards,
	})
	if err != nil {
		f.t.Fatalf("create local discussion: %v", err)
	}
	return d
}

func TestParseRefReadsACardOfTheLocalBoard(t *testing.T) {
	t.Parallel()

	for value, want := range map[string]discussion.Ref{
		"#12":   {Local: true, Number: 12},
		" #5 ":  {Local: true, Number: 5},
		"#0":    {},
		"#":     {},
		"#1a":   {},
		"# 1":   {},
		"#-1":   {},
		"a/b#1": {Owner: "a", Name: "b", Number: 1},
	} {
		got, ok := discussion.ParseRef(value)
		if (want != discussion.Ref{}) != ok {
			t.Errorf("ParseRef(%q) ok = %v", value, ok)
		}
		if got != want {
			t.Errorf("ParseRef(%q) = %+v, want %+v", value, got, want)
		}
	}

	ref := discussion.Ref{Local: true, Number: 9}
	if ref.String() != "#9" || ref.Key() != "#9" {
		t.Errorf("String, Key = %q, %q, want #9", ref.String(), ref.Key())
	}
}

func TestACardOfALocalBoardIsNamedByItsNumber(t *testing.T) {
	t.Parallel()

	card := discussion.InputCard{Owner: "acme", Name: "web", Number: 3, Board: localBoardID}
	if got, want := card.Key(), task.LocalCardKey(localBoardID, 3); got != want {
		t.Errorf("Key() = %q, want %q", got, want)
	}
	if got := card.Reference(); got != "#3" {
		t.Errorf("Reference() = %q, want #3", got)
	}
	draft := discussion.Draft{Owner: "acme", Name: "web", Local: true, Published: discussion.Publication{Number: 5}}
	if got := draft.Reference(); got != "#5" {
		t.Errorf("draft Reference() = %q, want #5", got)
	}
}

func TestValidateOnALocalBoardTakesCardsWrittenAsNumbers(t *testing.T) {
	t.Parallel()

	artifact := parse(t, artifactOf(
		draftOf("epic", "Kind: epic", "Repository: acme/web"),
		draftOf("one", "Kind: new", "Repository: acme/web", "Epic: epic", "Depends on: #3, two"),
		draftOf("two", "Kind: update", "Card: #4"),
	))

	if err := discussion.Validate(artifact, localCatalog()); err != nil {
		t.Fatalf("validate: %v", err)
	}
	if got := artifact.Drafts[2].CardTitle; got != "Reports" {
		t.Errorf("card title = %q, want the one of the board", got)
	}
}

func TestValidateRefusesTheWrongWayOfNamingACard(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		catalog discussion.Catalog
		content string
		reason  string
	}{
		{
			"an issue in the epic", localCatalog(),
			artifactOf(draftOf("one", "Kind: new", "Repository: acme/web", "Epic: acme/web#3")),
			"acme/web#3 isn't a card of this board: write it as #number",
		},
		{
			"an issue in a dependency", localCatalog(),
			artifactOf(draftOf("one", "Kind: new", "Repository: acme/web", "Depends on: acme/web#3")),
			"write it as #number",
		},
		{
			"an issue as the card", localCatalog(),
			artifactOf(draftOf("one", "Kind: update", "Card: acme/web#3")),
			"write it as #number",
		},
		{
			"a number the board doesn't have", localCatalog(),
			artifactOf(draftOf("one", "Kind: new", "Repository: acme/web", "Depends on: #99")),
			"#99 isn't a card of this board",
		},
		{
			"a number the board doesn't have as the card", localCatalog(),
			artifactOf(draftOf("one", "Kind: update", "Card: #99")),
			"#99 isn't a card of this board",
		},
		{
			"a number on a GitHub board", boardCatalog(),
			artifactOf(draftOf("one", "Kind: new", "Repository: acme/web", "Depends on: #3")),
			"write the issue as owner/name#number",
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			err := discussion.Validate(parse(t, c.content), c.catalog)
			if !errors.Is(err, discussion.ErrUnreadable) {
				t.Fatalf("error = %v, want ErrUnreadable", err)
			}
			if !strings.Contains(err.Error(), c.reason) {
				t.Errorf("error = %q, want it to say %q", err, c.reason)
			}
		})
	}
}

func TestCheckImagesLooksInEveryFolderInOrderAndOnlyLimitsWhenAsked(t *testing.T) {
	t.Parallel()

	first, second := t.TempDir(), t.TempDir()
	saved, err := images.Save(second, []images.Upload{{Image: images.Image{Origin: images.OriginUser}, Data: pngData}})
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	huge := images.Image{ID: "2b6c3c1e-2f8a-4c7e-9b1d-2a4f5e6d7c8b", MediaType: "image/png"}
	path := images.Path(first, huge)
	if err = os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err = os.Truncate(path, images.MaxPublishSize+1); err != nil {
		t.Fatal(err)
	}
	body := "![a](" + images.Ref(saved[0]) + ") ![b](" + images.Ref(huge) + ") ![c](images/" + imageID + ".png)"

	problems := func(limit int64) []discussion.ImageProblem {
		got := make([]discussion.ImageProblem, 0, 3)
		for _, img := range discussion.CheckImages([]string{first, second}, discussion.BodyImages(body), limit) {
			got = append(got, img.Problem)
		}
		return got
	}

	want := []discussion.ImageProblem{discussion.ImageOK, discussion.ImageOK, discussion.ImageMissing}
	if diff := cmp.Diff(want, problems(0)); diff != "" {
		t.Errorf("without a limit (-want +got):\n%s", diff)
	}
	want[1] = discussion.ImageTooLarge
	if diff := cmp.Diff(want, problems(images.MaxPublishSize)); diff != "" {
		t.Errorf("with a limit (-want +got):\n%s", diff)
	}
}

func TestADiscussionOfALocalBoardChecksTheImagesOfItsBoardToo(t *testing.T) {
	t.Parallel()

	boardDir := t.TempDir()
	saved, err := images.Save(boardDir, []images.Upload{{Image: images.Image{Origin: images.OriginUser}, Data: pngData}})
	if err != nil {
		t.Fatalf("save: %v", err)
	}
	body := "![a](" + images.Ref(saved[0]) + ")"
	resolve := func(id string) string {
		if id != localBoardID {
			t.Errorf("resolved board %q", id)
		}
		return boardDir
	}

	local := discussion.Discussion{BoardID: localBoardID, BoardKind: discussion.BoardLocal, ArtifactsDir: t.TempDir()}
	if got := local.DraftImagesIn(body, resolve)[0].Problem; got != discussion.ImageOK {
		t.Errorf("local problem = %q, want none", got)
	}
	if got := local.DraftImagesIn(body, nil)[0].Problem; got != discussion.ImageMissing {
		t.Errorf("local with no resolver = %q, want missing", got)
	}
	github := discussion.Discussion{BoardID: localBoardID, ArtifactsDir: t.TempDir()}
	if got := github.DraftImagesIn(body, resolve)[0].Problem; got != discussion.ImageMissing {
		t.Errorf("GitHub problem = %q, want missing", got)
	}
}

func TestSavingAnImageOverTenMegabytesIsRefusedOnlyOnAGitHubDiscussion(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	big := append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, images.MaxPublishSize)...)

	for _, local := range []bool{false, true} {
		var d discussion.Discussion
		if local {
			d = f.createLocal("Local", 3)
		} else {
			d = f.create()
		}
		f.record(d.ID, artifactOf(draftOf("one", "Kind: new", "Repository: acme/web")))

		_, err := f.service.SaveDraftImage(d.ID, "one", big)
		if local && err != nil {
			t.Errorf("local: %v, want it saved", err)
		}
		if !local && !errors.Is(err, images.ErrTooLargeToPublish) {
			t.Errorf("github: error = %v, want ErrTooLargeToPublish", err)
		}
	}
}

func TestADiscussionOfALocalBoardLivesInTheFolderOfItsBoard(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	d := f.createLocal("Local", 3)

	want := filepath.Join(f.dataDir, "discussions", "local", localBoardID, d.ID[:8])
	if d.ArtifactsDir != want || discussion.LocalArtifactsDir(f.dataDir, localBoardID, d.ID) != want {
		t.Errorf("ArtifactsDir = %q, want %q", d.ArtifactsDir, want)
	}
	if !d.Local() {
		t.Error("Local() = false")
	}
	if _, err := os.Stat(filepath.Join(want, discussion.ContextFile)); err != nil {
		t.Errorf("context file: %v", err)
	}
}

func TestTheDraftsOfALocalDiscussionAreLocalAndRefsAcceptACardNumber(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	d := f.createLocal("Local", 3)
	f.record(d.ID, artifactOf(
		draftOf("epic", "Kind: epic", "Repository: acme/web"),
		draftOf("one", "Kind: new", "Repository: acme/web"),
	))
	for _, draft := range f.service.Drafts(d.ID) {
		if !draft.Local {
			t.Errorf("draft %s Local = false", draft.ID)
		}
	}

	if err := f.service.SetDraftEpic(t.Context(), d.ID, "one", "#3"); err != nil {
		t.Fatalf("set epic: %v", err)
	}
	if err := f.service.AddDraftDependency(t.Context(), d.ID, "epic", "#4"); err == nil {
		t.Error("an epic took a dependency")
	}
	if err := f.service.AddDraftDependency(t.Context(), d.ID, "one", "#4"); err != nil {
		t.Fatalf("add dependency: %v", err)
	}
	draft := f.service.Drafts(d.ID)[1]
	if draft.Epic != "#3" || len(draft.Dependencies) != 1 || draft.Dependencies[0].String() != "#4" {
		t.Errorf("draft = %+v", draft)
	}
}

func TestCardWritersKeysTheCardsOfALocalBoardByTheirBoard(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	d := f.createLocal("Local", 3)
	f.record(d.ID, artifactOf(draftOf("one", "Kind: new", "Repository: acme/web")))
	if err := f.service.RecordPublication(t.Context(), d.ID, "one", func(draft *discussion.Draft) {
		draft.Published.Outcome, draft.Published.Number = discussion.OutcomeCreated, 8
		draft.Published.At = base.Add(time.Hour)
	}); err != nil {
		t.Fatalf("record publication: %v", err)
	}

	want := map[string]discussion.Writer{task.LocalCardKey(localBoardID, 8): {ID: d.ID, Title: d.Title}}
	if diff := cmp.Diff(want, f.service.CardWriters()); diff != "" {
		t.Errorf("CardWriters() mismatch (-want +got):\n%s", diff)
	}
}

func TestLocalCardUsesReportsTheFirstUseOfEachCard(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	older := f.createLocal("Older", 1)
	newer := f.createLocal("Newer", 2)
	f.record(older.ID, artifactOf(
		draftOf("epic", "Kind: epic", "Repository: acme/web"),
		draftOf("up", "Kind: update", "Card: #2"),
		draftOf("ref", "Kind: new", "Repository: acme/web", "Epic: #5", "Depends on: #6, #7"),
		draftOf("gone", "Kind: new", "Repository: acme/web", "Depends on: #8"),
		draftOf("done", "Kind: new", "Repository: acme/web", "Depends on: #9"),
	))
	f.record(newer.ID, artifactOf(draftOf("up", "Kind: update", "Card: #6"), draftOf("ref", "Kind: new", "Repository: acme/web", "Depends on: #7")))
	if err := f.service.Decide(t.Context(), older.ID, "gone", discussion.DecisionDiscarded); err != nil {
		t.Fatalf("discard: %v", err)
	}
	if err := f.service.RecordPublication(t.Context(), older.ID, "done", func(d *discussion.Draft) {
		d.Published.Outcome = discussion.OutcomeCreated
	}); err != nil {
		t.Fatalf("publish: %v", err)
	}
	f.createOnBoard("another-board", discussion.BoardLocal, "Other board", 11)
	f.createOnBoard(localBoardID, discussion.BoardGitHub, "GitHub with the same id", 12)

	want := map[int]discussion.CardUse{
		1: {Kind: discussion.CardUseInput, Discussion: "Older"},
		2: {Kind: discussion.CardUseInput, Discussion: "Newer"},
		6: {Kind: discussion.CardUseUpdate, Discussion: "Newer"},
		5: {Kind: discussion.CardUseReference, Discussion: "Older"},
		7: {Kind: discussion.CardUseReference, Discussion: "Older"},
	}
	if diff := cmp.Diff(want, f.service.LocalCardUses(localBoardID)); diff != "" {
		t.Errorf("LocalCardUses() mismatch (-want +got):\n%s", diff)
	}
	if diff := cmp.Diff(map[int]discussion.CardUse{11: {Kind: discussion.CardUseInput, Discussion: "Other board"}},
		f.service.LocalCardUses("another-board")); diff != "" {
		t.Errorf("another board mismatch (-want +got):\n%s", diff)
	}
}

func TestReloadDraftsReadsTheDraftsFromTheStore(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	d := f.createLocal("Local", 3)
	f.record(d.ID, artifactOf(draftOf("one", "Kind: new", "Repository: acme/web")))

	// A write that goes around the service, like a publication on a local board.
	drafts, err := f.store.Drafts(t.Context(), d.ID)
	if err != nil {
		t.Fatal(err)
	}
	drafts[0].Published.Outcome, drafts[0].Published.Number = discussion.OutcomeCreated, 4
	if err = f.store.WriteDrafts(t.Context(), d.ID, drafts, nil); err != nil {
		t.Fatal(err)
	}
	if f.service.Drafts(d.ID)[0].Published.Started() {
		t.Fatal("the cache saw a write around it")
	}

	if err = f.service.ReloadDrafts(t.Context(), d.ID); err != nil {
		t.Fatalf("reload: %v", err)
	}
	got := f.service.Drafts(d.ID)[0]
	if got.Published.Number != 4 || !got.Local {
		t.Errorf("draft = %+v, want number 4 and local", got)
	}
	if err = f.service.ReloadDrafts(t.Context(), "nope"); !errors.Is(err, discussion.ErrNotFound) {
		t.Errorf("unknown discussion error = %v, want ErrNotFound", err)
	}
}

func TestAnEditedUpdateOfALocalCardKeepsTheEditWhenTheArtifactIsReadAgain(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	d := f.createLocal("Local", 4)
	content := artifactOf(draftOf("two", "Kind: update", "Card: #4"))
	read := func() {
		t.Helper()
		artifact, err := discussion.ParseArtifact(content)
		if err != nil {
			t.Fatalf("parse artifact: %v", err)
		}
		if err = discussion.Validate(artifact, localCatalog()); err != nil {
			t.Fatalf("validate artifact: %v", err)
		}
		if _, err = f.service.RecordDrafts(t.Context(), d.ID, artifact); err != nil {
			t.Fatalf("record drafts: %v", err)
		}
	}
	read()
	if err := f.service.SetDraftText(t.Context(), d.ID, "two", "Edited", "Edited body."); err != nil {
		t.Fatalf("set text: %v", err)
	}
	if err := f.service.ReloadDrafts(t.Context(), d.ID); err != nil {
		t.Fatalf("reload drafts: %v", err)
	}
	read()

	draft := f.draft(d.ID, "two")
	if draft.Title != "Edited" || draft.Body != "Edited body." {
		t.Errorf("title, body = %q, %q, want the edit", draft.Title, draft.Body)
	}
	if draft.Owner != "acme" || draft.Name != "web" || draft.Card == nil || draft.Card.Number != 4 {
		t.Errorf("draft card = %+v, owner/name = %s/%s", draft.Card, draft.Owner, draft.Name)
	}
}
