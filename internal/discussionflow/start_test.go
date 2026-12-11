package discussionflow_test

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/discussionflow"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/prompts"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
)

func TestStartingADiscussionWritesTheInitialContextAndOpensTheConversation(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.start(cardKey)

	stored, ok := f.discussions.Get(id)
	if !ok {
		t.Fatalf("the discussion %s is not there", id)
	}
	content, err := os.ReadFile(stored.ContextPath())
	if err != nil {
		t.Fatalf("read context: %v", err)
	}
	for _, want := range []string{
		"# Invoices", "## Board", "- Board: Roadmap",
		"  - acme/api: " + filepath.Join(f.dataDir, "api"),
		"## What to discuss", "Export invoices", "## Card: Invoices", "- Issue: acme/web#12",
	} {
		if !strings.Contains(string(content), want) {
			t.Errorf("the initial context says nothing about %q:\n%s", want, content)
		}
	}

	info := f.sessions.info(id)
	if diff := cmp.Diff(session.TaskInfo{
		ID:             id,
		Name:           "Invoices",
		Dir:            stored.ArtifactsDir,
		ArtifactsDir:   stored.ArtifactsDir,
		Stage:          session.DiscussionStage,
		Prompt:         prompts.StageDiscussion,
		InitialContext: stored.InitialContext,
		DraftsPath:     stored.DraftsPath(),
		BoardTitle:     "Roadmap",
		Board: strings.Join([]string{
			"- Board: Roadmap",
			"- Repositories managed by the board: acme/api, acme/web",
			"- Module field: `Módulo`, with the options: Billing, Auth",
			"- Status for new cards: A Fazer",
		}, "\n"),
		ExtraDirs: []string{filepath.Join(f.dataDir, "api"), filepath.Join(f.dataDir, "web")},
	}, info); diff != "" {
		t.Errorf("the conversation of the discussion opened with the wrong task (-want +got):\n%s", diff)
	}
}

func TestStartingARegisterDiscussionOpensItsConversationWithTheRegisterPrompt(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id, err := f.flow.Start(t.Context(), discussionflow.StartParams{
		BoardID: boardID, Title: "Invoices", Text: "Export invoices", Mode: discussion.ModeRegister,
	})
	if err != nil {
		t.Fatalf("start discussion: %v", err)
	}

	stored, ok := f.discussions.Get(id)
	if !ok || stored.Mode != discussion.ModeRegister {
		t.Errorf("stored discussion = %+v, %v; want one in Register mode", stored, ok)
	}
	if got := f.sessions.info(id); got.Prompt != prompts.StageDiscussionRegister || got.Stage != session.DiscussionStage {
		t.Errorf("conversation opened with prompt %q on stage %q, want %q on %q",
			got.Prompt, got.Stage, prompts.StageDiscussionRegister, session.DiscussionStage)
	}
}

func TestStartingADiscussionWithoutAModeKeepsTheDiscussionPrompt(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	id := f.start()

	stored, _ := f.discussions.Get(id)
	if stored.Mode != discussion.ModeRefine {
		t.Errorf("mode = %q, want %q", stored.Mode, discussion.ModeRefine)
	}
	if got := f.sessions.info(id).Prompt; got != prompts.StageDiscussion {
		t.Errorf("prompt = %q, want %q", got, prompts.StageDiscussion)
	}
}

func TestTheContextOfADiscussionIsBuiltFromTheBoardWithoutCreatingAnything(t *testing.T) {
	t.Parallel()

	f := newFixture(t)

	text, err := f.flow.Context(boardID, "Invoices", "Export invoices", []string{cardKey})
	if err != nil {
		t.Fatalf("build the context of a discussion: %v", err)
	}

	for _, want := range []string{
		"# Invoices", "## Board", "- Board: Roadmap",
		"  - acme/api: " + filepath.Join(f.dataDir, "api"),
		"## What to discuss", "Export invoices", "## Card: Invoices", "- Issue: acme/web#12",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("the context says nothing about %q:\n%s", want, text)
		}
	}
	if list := f.discussions.List(); len(list) != 0 {
		t.Errorf("the context created %d discussions", len(list))
	}
}

func TestTheContextOfADiscussionIsRefusedForACardThatIsNotOnTheBoard(t *testing.T) {
	t.Parallel()

	f := newFixture(t)

	_, err := f.flow.Context(boardID, "Invoices", "", []string{"acme/web#99"})
	if !errors.Is(err, board.ErrCardNotFound) {
		t.Fatalf("build the context of a discussion: got %v, want %v", err, board.ErrCardNotFound)
	}
}

func TestABoardWithoutAModuleFieldTellsTheAgentThatDraftsTakeNone(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.boards.stored.Reading.Module = nil
	f.boards.board.NewCardStatus = ""

	id := f.start()

	want := strings.Join([]string{
		"- Board: Roadmap",
		"- Repositories managed by the board: acme/api, acme/web",
		"- Module field: none. Drafts have no module.",
		"- Status for new cards: none.",
	}, "\n")
	if got := f.sessions.info(id).Board; got != want {
		t.Errorf("the board section is wrong:\n%s", got)
	}
}

func TestADiscussionIsUndoneWhenItsConversationCannotStart(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.sessions.startErr = errSession

	_, err := f.flow.Start(t.Context(), discussionflow.StartParams{BoardID: boardID, Title: "Invoices", Text: "Export"})
	var undone *discussionflow.UndoneError
	if !errors.Is(err, errSession) || !errors.As(err, &undone) {
		t.Fatalf("start discussion: got %v, want an UndoneError of %v", err, errSession)
	}
	if list := f.discussions.List(); len(list) != 0 {
		t.Errorf("the discussion stayed: %d in the list", len(list))
	}
	if _, err = os.Stat(filepath.Join(f.dataDir, "discussions")); err == nil {
		entries, readErr := os.ReadDir(filepath.Join(f.dataDir, "discussions", "acme", "7"))
		if readErr == nil && len(entries) > 0 {
			t.Errorf("the artifacts of the discussion stayed: %d folders", len(entries))
		}
	}
}

func TestADiscussionThatCannotBeDeletedIsNotSaidToBeUndone(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.sessions.startErr = errSession
	f.store.deleteErr = errors.New("disk full")

	_, err := f.flow.Start(t.Context(), discussionflow.StartParams{BoardID: boardID, Title: "Invoices", Text: "Export"})

	var undone *discussionflow.UndoneError
	if !errors.Is(err, errSession) || errors.As(err, &undone) {
		t.Fatalf("start discussion: got %v, want the error of the session alone", err)
	}
}

func TestStartingADiscussionIsRefusedForACardOfARepositoryTheBoardDoesNotManage(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.boards.stored.Reading.Cards = append(f.boards.stored.Reading.Cards, board.Card{
		Issue: board.Issue{Owner: "acme", Name: "mobile", Number: 3, Title: "Outside"},
	})

	_, err := f.flow.Start(t.Context(), discussionflow.StartParams{
		BoardID: boardID, Title: "Invoices", Cards: []string{"acme/mobile#3"},
	})

	var refusal *board.Refusal
	if !errors.As(err, &refusal) || refusal.Reason != board.RefusalNotManaged {
		t.Fatalf("start discussion: got %v, want a not_managed refusal", err)
	}
	if refusal.Repository != "acme/mobile" {
		t.Errorf("the refusal names %q, want acme/mobile", refusal.Repository)
	}
}

func TestStartingADiscussionOverCardsIsRefusedBeforeTheBoardIsRead(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.boards.stored = board.Stored{}

	_, err := f.flow.Start(t.Context(), discussionflow.StartParams{
		BoardID: boardID, Title: "Invoices", Cards: []string{cardKey},
	})
	if !errors.Is(err, discussionflow.ErrNoReading) {
		t.Fatalf("start discussion: got %v, want %v", err, discussionflow.ErrNoReading)
	}
}

func TestStartingADiscussionOnABoardThatIsGoneIsRefused(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.boards.found = false

	_, err := f.flow.Start(t.Context(), discussionflow.StartParams{BoardID: boardID, Title: "Invoices", Text: "Go"})
	if !errors.Is(err, board.ErrNotFound) {
		t.Fatalf("start discussion: got %v, want %v", err, board.ErrNotFound)
	}
}

func TestStartingADiscussionOnACardThatIsNotOnTheBoardIsRefused(t *testing.T) {
	t.Parallel()

	f := newFixture(t)

	_, err := f.flow.Start(t.Context(), discussionflow.StartParams{
		BoardID: boardID, Title: "Invoices", Cards: []string{"acme/web#99"},
	})
	if !errors.Is(err, board.ErrCardNotFound) {
		t.Fatalf("start discussion: got %v, want %v", err, board.ErrCardNotFound)
	}
}

func TestAnEmptyDiscussionIsRefused(t *testing.T) {
	t.Parallel()

	f := newFixture(t)

	_, err := f.flow.Start(t.Context(), discussionflow.StartParams{BoardID: boardID, Title: "Invoices"})
	if !errors.Is(err, discussion.ErrNothingToDiscuss) {
		t.Fatalf("start discussion: got %v, want %v", err, discussion.ErrNothingToDiscuss)
	}
}

func TestStartingADiscussionOnALocalBoardKeepsItsCardsByNumber(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	epic := f.local.addCard("acme", "web", "Epic", 0)
	card := f.local.addCard("acme", "api", "Card", epic)
	id := f.startLocal(card)

	stored, ok := f.discussions.Get(id)
	if !ok {
		t.Fatalf("the discussion %s is not there", id)
	}
	if !stored.Local() || stored.BoardID != localID {
		t.Errorf("discussion = %+v, want a local one of board %s", stored, localID)
	}
	wantCard := discussion.InputCard{Owner: "acme", Name: "api", Number: card, Title: "Card", Board: localID}
	if diff := cmp.Diff([]discussion.InputCard{wantCard}, stored.Cards); diff != "" {
		t.Errorf("cards mismatch (-want +got):\n%s", diff)
	}
	for _, want := range []string{"## Board", "a local board kept in MySpec", "## Card\n\n- Card: #2, on the local board Planning"} {
		if !strings.Contains(stored.InitialContext, want) {
			t.Errorf("the initial context says nothing about %q:\n%s", want, stored.InitialContext)
		}
	}

	info := f.sessions.info(id)
	wantBoard := strings.Join([]string{
		"- Board: Planning, a local board: its cards are kept in MySpec and never go to GitHub.",
		"- Cards are referenced as `#number`, the number of the card on this board.",
		"- Repositories managed by the board: acme/api, acme/web",
		"- Module field: none. Drafts have no module.",
		"- Status for new cards: Todo",
	}, "\n")
	if info.Board != wantBoard || !info.LocalBoard {
		t.Errorf("board section = %q (local %v), want %q", info.Board, info.LocalBoard, wantBoard)
	}
	if diff := cmp.Diff([]string{"#" + "1"}, info.Epics); diff != "" {
		t.Errorf("epics mismatch (-want +got):\n%s", diff)
	}
}

func TestADiscussionOnALocalBoardRefusesWhatTheBoardDoesNotHave(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	managed := f.local.addCard("acme", "web", "Managed", 0)
	f.local.manage(webID)
	outside := f.local.addCard("acme", "api", "Outside", 0)

	tests := map[string]struct {
		key  string
		want func(error) bool
	}{
		"a card that is not there": {
			task.LocalCardKey(localID, 99),
			func(err error) bool { return errors.Is(err, localboard.ErrCardNotFound) },
		},
		"a key of another board": {
			task.LocalCardKey("6f1d2c1e-0000-4000-8000-000000000002", managed),
			func(err error) bool { return errors.Is(err, localboard.ErrCardNotFound) },
		},
		"a key of an issue": {
			cardKey,
			func(err error) bool { return errors.Is(err, localboard.ErrCardNotFound) },
		},
		"a card of a repository the board does not manage": {
			task.LocalCardKey(localID, outside),
			func(err error) bool {
				var refusal *board.Refusal
				return errors.As(err, &refusal) && refusal.Reason == board.RefusalNotManaged &&
					refusal.Repository == "acme/api"
			},
		},
	}
	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			_, err := f.flow.Start(t.Context(), startParams(localID, []string{test.key}))
			if !test.want(err) {
				t.Errorf("Start() error = %v", err)
			}
		})
	}
}

func TestTheContextOfALocalBoardNeedsNoReading(t *testing.T) {
	t.Parallel()

	f := newFixture(t)
	f.boards.stored = board.Stored{}
	card := f.local.addCard("acme", "web", "Card", 0)

	got, err := f.flow.Context(localID, "Invoices", "Export", []string{task.LocalCardKey(localID, card)})
	if err != nil || !strings.Contains(got, "- Card: #1, on the local board Planning") {
		t.Errorf("Context() = %q, %v", got, err)
	}
}
