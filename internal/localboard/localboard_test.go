package localboard_test

import (
	"testing"

	"github.com/guilhermt/myspec/internal/localboard"
)

func TestStatusNameIsHowTheInterfaceWritesIt(t *testing.T) {
	t.Parallel()

	want := map[localboard.Status]string{
		localboard.StatusTodo:       "Todo",
		localboard.StatusInProgress: "In progress",
		localboard.StatusDone:       "Done",
	}
	for _, status := range localboard.Statuses {
		if got := status.Name(); got != want[status] {
			t.Errorf("%q.Name() = %q, want %q", status, got, want[status])
		}
	}
	if len(localboard.Statuses) != 3 {
		t.Errorf("Statuses = %v, want the three of the board in order", localboard.Statuses)
	}
}

func TestACardIsKnownByTheNumberOnItsBoard(t *testing.T) {
	t.Parallel()
	const boardID = "0b7f2f6e-1c43-4f9f-a3a8-2d1b6b8d1e11"
	card := localboard.Card{BoardID: boardID, Number: 7, Owner: "dev", Name: "web"}

	if got, want := card.Key(), boardID+"#7"; got != want {
		t.Errorf("Key() = %q, want %q", got, want)
	}
	if got := card.FullName(); got != "dev/web" {
		t.Errorf("FullName() = %q, want dev/web", got)
	}
}
