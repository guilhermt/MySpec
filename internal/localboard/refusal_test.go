package localboard_test

import (
	"errors"
	"testing"

	"github.com/guilhermt/myspec/internal/localboard"
)

func TestARefusalSaysWhyInTheWordsOfTheInterface(t *testing.T) {
	t.Parallel()

	tests := []struct {
		refusal localboard.Refusal
		want    string
	}{
		{localboard.Refusal{Reason: localboard.RefusalNameEmpty}, "Name the board."},
		{localboard.Refusal{Reason: localboard.RefusalNameTooLong}, "The name is too long: 120 characters at most."},
		{localboard.Refusal{Reason: localboard.RefusalNameTaken, Title: "Roadmap"}, "A board named Roadmap already exists."},
		{localboard.Refusal{Reason: localboard.RefusalNoRepositories}, "Check at least one repository."},
		{localboard.Refusal{Reason: localboard.RefusalUnknownRepository}, "A repository you checked isn't in MySpec anymore."},
		{localboard.Refusal{Reason: "other"}, "The board is refused: other."},
	}
	for _, tt := range tests {
		t.Run(string(tt.refusal.Reason), func(t *testing.T) {
			t.Parallel()

			if got := tt.refusal.Message(); got != tt.want {
				t.Errorf("Message() = %q, want %q", got, tt.want)
			}
			if got := tt.refusal.Error(); got != "localboard: "+tt.want {
				t.Errorf("Error() = %q, want the message with the package", got)
			}
		})
	}
}

func TestTheErrorsOfTheDomainAreDistinct(t *testing.T) {
	t.Parallel()

	if errors.Is(localboard.ErrNotFound, localboard.ErrCardNotFound) {
		t.Error("ErrNotFound is ErrCardNotFound, want two errors")
	}
}
