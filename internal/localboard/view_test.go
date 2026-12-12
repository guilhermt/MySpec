package localboard_test

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/localboard"
)

const testBoard = "0b7f2f6e-1c43-4f9f-a3a8-2d1b6b8d1e11"

// card builds a card of the test board.
func card(number int, status localboard.Status) localboard.Card {
	return localboard.Card{BoardID: testBoard, Number: number, Owner: "dev", Name: "web", Status: status}
}

func inEpic(c localboard.Card, epic int) localboard.Card {
	c.Epic = epic
	return c
}

func dependingOn(c localboard.Card, numbers ...int) localboard.Card {
	c.Dependencies = numbers
	return c
}

// statuses is the effective status of each entry, by number.
func statuses(entries []localboard.Entry) map[int]localboard.Status {
	got := map[int]localboard.Status{}
	for _, e := range entries {
		got[e.Number] = e.Status
	}
	return got
}

func TestViewIsOneEntryPerCardInTheOrderOfTheNumber(t *testing.T) {
	t.Parallel()

	entries := localboard.View([]localboard.Card{card(3, "todo"), card(1, "todo"), card(2, "todo")})

	got := make([]int, 0, len(entries))
	for _, e := range entries {
		got = append(got, e.Number)
	}
	if diff := cmp.Diff([]int{1, 2, 3}, got); diff != "" {
		t.Errorf("View() order mismatch (-want +got):\n%s", diff)
	}
	if entries := localboard.View(nil); len(entries) != 0 {
		t.Errorf("View(nil) = %v, want none", entries)
	}
}

func TestViewDerivesEpicsChildrenAndSiblings(t *testing.T) {
	t.Parallel()
	draft := card(5, "todo")
	draft.EpicDraft = true

	entries := localboard.View([]localboard.Card{
		card(1, "todo"),
		inEpic(card(2, "todo"), 1),
		inEpic(card(3, "todo"), 1),
		inEpic(card(4, "todo"), 1),
		draft,
		card(6, "todo"),
	})

	byNumber := map[int]localboard.Entry{}
	for _, e := range entries {
		byNumber[e.Number] = e
	}
	if e := byNumber[1]; !e.IsEpic || !cmp.Equal(e.Children, []int{2, 3, 4}) || e.Siblings != nil {
		t.Errorf("card 1 = %+v, want an epic of 2, 3 and 4", e)
	}
	if e := byNumber[3]; e.IsEpic || !cmp.Equal(e.Siblings, []int{2, 4}) {
		t.Errorf("card 3 = %+v, want siblings 2 and 4", e)
	}
	if e := byNumber[5]; !e.IsEpic || len(e.Children) != 0 {
		t.Errorf("card 5 = %+v, want an epic without cards", e)
	}
	if e := byNumber[6]; e.IsEpic || len(e.Siblings) != 0 {
		t.Errorf("card 6 = %+v, want a plain card", e)
	}
}

func TestViewTakesTheStatusOfACardThatIsNoEpicFromWhatIsStored(t *testing.T) {
	t.Parallel()

	entries := localboard.View([]localboard.Card{card(1, "in_progress"), card(2, "done"), card(3, "")})

	want := map[int]localboard.Status{1: localboard.StatusInProgress, 2: localboard.StatusDone, 3: localboard.StatusTodo}
	if diff := cmp.Diff(want, statuses(entries)); diff != "" {
		t.Errorf("statuses mismatch (-want +got):\n%s", diff)
	}
}

func TestViewDerivesTheStatusOfAnEpicFromItsChildren(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name     string
		children []localboard.Status
		want     localboard.Status
	}{
		{"every child done", []localboard.Status{"done", "done"}, localboard.StatusDone},
		{"one child in progress", []localboard.Status{"todo", "in_progress"}, localboard.StatusInProgress},
		{"one child done", []localboard.Status{"todo", "done"}, localboard.StatusInProgress},
		{"every child todo", []localboard.Status{"todo", "todo"}, localboard.StatusTodo},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			// The stored status of the epic is never read.
			cards := []localboard.Card{card(1, "done")}
			for i, status := range tt.children {
				cards = append(cards, inEpic(card(i+2, status), 1))
			}

			if got := statuses(localboard.View(cards))[1]; got != tt.want {
				t.Errorf("epic status = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestViewGivesAnEpicWithoutCardsTheStatusTodo(t *testing.T) {
	t.Parallel()
	epic := card(1, "done")
	epic.EpicDraft = true

	if got := statuses(localboard.View([]localboard.Card{epic}))[1]; got != localboard.StatusTodo {
		t.Errorf("status = %q, want todo", got)
	}
}

func TestViewDerivesTheStatusOfAnEpicInsideAnEpic(t *testing.T) {
	t.Parallel()

	entries := localboard.View([]localboard.Card{
		card(1, "todo"),
		inEpic(card(2, "todo"), 1),
		inEpic(card(3, "done"), 2),
		inEpic(card(4, "done"), 2),
	})

	got := statuses(entries)
	if got[2] != localboard.StatusDone || got[1] != localboard.StatusDone {
		t.Errorf("statuses = %v, want epics 1 and 2 done", got)
	}
}

func TestViewCountsACycleOfEpicsAsTodo(t *testing.T) {
	t.Parallel()

	entries := localboard.View([]localboard.Card{inEpic(card(1, "done"), 2), inEpic(card(2, "done"), 1)})

	want := map[int]localboard.Status{1: localboard.StatusTodo, 2: localboard.StatusTodo}
	if diff := cmp.Diff(want, statuses(entries)); diff != "" {
		t.Errorf("statuses mismatch (-want +got):\n%s", diff)
	}
}

func TestSatisfiedIsADependencyOnACardThatIsDone(t *testing.T) {
	t.Parallel()
	entries := localboard.View([]localboard.Card{
		card(1, "done"),
		card(2, "in_progress"),
		dependingOn(card(3, "todo"), 1, 2),
	})

	if !localboard.Satisfied(entries, 1) {
		t.Error("Satisfied(1) = false, want true for a Done card")
	}
	if localboard.Satisfied(entries, 2) {
		t.Error("Satisfied(2) = true, want false for a card in progress")
	}
	if localboard.Satisfied(entries, 9) {
		t.Error("Satisfied(9) = true, want false for a card that isn't there")
	}
}

func TestSatisfiedCountsAnEpicDoneByItsChildren(t *testing.T) {
	t.Parallel()
	entries := localboard.View([]localboard.Card{card(1, "todo"), inEpic(card(2, "done"), 1)})

	if !localboard.Satisfied(entries, 1) {
		t.Error("Satisfied(epic) = false, want true once every child is Done")
	}
}
