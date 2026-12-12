package localboard_test

import (
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/localboard"
)

// contextEntries is a board with an epic of two cards, one depending on the
// other, and a card of another epic.
func contextEntries() []localboard.Entry {
	epic := card(1, "todo")
	epic.Title, epic.Body = "Billing", "Everything about invoices."
	first := inEpic(card(2, "done"), 1)
	first.Title, first.Body = "Invoice schema", "Tables."
	second := dependingOn(inEpic(card(3, "in_progress"), 1), 2, 4)
	second.Title, second.Body, second.Name = "Invoice screen", "A screen.\n\n![x](images/a.png)", "api"
	pending := card(4, "todo")
	pending.Title = "Tax rules"
	return localboard.View([]localboard.Card{epic, first, second, pending})
}

func TestContextIsTheCardItsEpicItsSiblingsAndItsDependencies(t *testing.T) {
	t.Parallel()

	got := localboard.Context(contextEntries(), 3, "Roadmap", "")

	want := strings.Join([]string{
		"### Invoice screen",
		"",
		"- Card: #3, on the local board Roadmap",
		"- Repository: dev/api",
		"- Status: In progress",
		"",
		"A screen.",
		"",
		"![x](images/a.png)",
		"",
		"### Epic: Billing",
		"",
		"- Card: #1",
		"",
		"Everything about invoices.",
		"",
		"### Sibling cards",
		"",
		"- #2 Invoice schema · Done",
		"",
		"### Dependencies",
		"",
		"- #2 Invoice schema · Done",
		"- #4 Tax rules · Todo · not satisfied",
	}, "\n")
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("Context() mismatch (-want +got):\n%s", diff)
	}
}

func TestContextSaysWhenTheCardHasNoDescriptionAndAddsWhatTheUserWrote(t *testing.T) {
	t.Parallel()
	entries := localboard.View([]localboard.Card{card(1, "todo")})

	got := localboard.Context(entries, 1, "Roadmap", "  Mind the rollout.  ")

	for _, want := range []string{"_The card has no description._", "### Additional context\n\nMind the rollout."} {
		if !strings.Contains(got, want) {
			t.Errorf("Context() = %q, want it to contain %q", got, want)
		}
	}
	for _, unwanted := range []string{"Link", "Assignees", "State"} {
		if strings.Contains(got, unwanted) {
			t.Errorf("Context() = %q, want no %q line", got, unwanted)
		}
	}
}

func TestContextOfAnEpicWithoutABodyUsesTheEpicPlaceholder(t *testing.T) {
	t.Parallel()
	entries := localboard.View([]localboard.Card{card(1, "todo"), inEpic(card(2, "todo"), 1)})

	if got := localboard.Context(entries, 2, "Roadmap", ""); !strings.Contains(got, "_The epic has no description._") {
		t.Errorf("Context() = %q, want the epic placeholder", got)
	}
}

func TestDiscussionContextIsTheBoardWhatToDiscussAndEachSelectedCard(t *testing.T) {
	t.Parallel()

	got := localboard.DiscussionContext(localboard.DiscussionContextInput{
		Title:      "Billing week",
		BoardTitle: "Roadmap",
		Repositories: []board.DiscussionRepository{
			{FullName: "dev/api", Path: "/home/dev/api"},
			{FullName: "dev/web"},
		},
		Text:    "Plan the invoices.",
		Entries: contextEntries(),
		Cards:   []int{3},
	})

	want := strings.Join([]string{
		"# Billing week",
		"",
		"## Board",
		"",
		"- Board: Roadmap, a local board kept in MySpec",
		"- Repositories:",
		"  - dev/api: /home/dev/api",
		"  - dev/web: Not cloned",
		"",
		"## What to discuss",
		"",
		"Plan the invoices.",
		"",
		"## Invoice screen",
		"",
		"- Card: #3, on the local board Roadmap",
		"- Repository: dev/api",
		"- Status: In progress",
		"",
		"A screen.",
		"",
		"![x](images/a.png)",
		"",
		"### Epic: Billing",
		"",
		"- Card: #1",
		"",
		"Everything about invoices.",
		"",
		"### Sibling cards",
		"",
		"- #2 Invoice schema · Done",
		"",
		"### Dependencies",
		"",
		"- #2 Invoice schema · Done",
		"- #4 Tax rules · Todo · not satisfied",
	}, "\n")
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("DiscussionContext() mismatch (-want +got):\n%s", diff)
	}
}

func TestDiscussionContextWithoutATitleOrCardsOpensAtTheBoard(t *testing.T) {
	t.Parallel()

	got := localboard.DiscussionContext(localboard.DiscussionContextInput{BoardTitle: "Roadmap"})

	if want := "## Board\n\n- Board: Roadmap, a local board kept in MySpec"; got != want {
		t.Errorf("DiscussionContext() = %q, want %q", got, want)
	}
}
