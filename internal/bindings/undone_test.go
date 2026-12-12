package bindings

import (
	"errors"
	"fmt"
	"log/slog"
	"testing"

	"github.com/guilhermt/myspec/internal/discussionflow"
	"github.com/guilhermt/myspec/internal/flow"
	"github.com/guilhermt/myspec/internal/session"
)

func TestARunningPublicationGetsItsSentence(t *testing.T) {
	t.Parallel()

	err := failure(slog.New(slog.DiscardHandler), "DecideDraft", discussionflow.ErrPublishing)

	if want := "A publication is running."; err == nil || err.Error() != want {
		t.Errorf("failure(ErrPublishing) = %v, want %q", err, want)
	}
}

func TestUndoneFailureSaysTheTaskWasUndoneOnlyWhenItWas(t *testing.T) {
	t.Parallel()

	// The messages of the product are sentences, which the error-strings rule refuses in a literal.
	const message = "Claude Code didn't start."
	failed := errors.New(message)
	tests := []struct {
		name      string
		raw       string
		deleteErr error
		want      string
	}{
		{name: "the deletion worked", want: message + " The task was undone."},
		{name: "a raw error gets its own sentence", raw: "exec: claude not found", want: "exec: claude not found. The task was undone."},
		{name: "the deletion failed", deleteErr: errors.New("disk full"), want: message},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			failed := failed
			if tt.raw != "" {
				failed = errors.New(tt.raw)
			}
			if got := undoneFailure(failed, tt.deleteErr, "The task was undone.").Error(); got != tt.want {
				t.Errorf("undoneFailure() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestThePullRequestReviewRefusalsGetTheirSentences(t *testing.T) {
	t.Parallel()

	tests := []struct {
		err  error
		want string
	}{
		{flow.ErrPRReviewModeLocked, "The review of this pull request has already started."},
		{flow.ErrAgentReviewsPR, "The agent is reviewing this pull request. Take it over with Review myself first."},
		{flow.ErrNoAgentPRReview, "The agent isn't reviewing this pull request."},
	}
	for _, tt := range tests {
		wrapped := fmt.Errorf("do it: %w", tt.err)
		if got := failure(slog.New(slog.DiscardHandler), "ReviewPRMyself", wrapped); got == nil || got.Error() != tt.want {
			t.Errorf("failure(%v) = %v, want %q", tt.err, got, tt.want)
		}
	}
}

func TestARefusedStopGetsTheReasonsOfTheCLI(t *testing.T) {
	t.Parallel()

	tests := []struct {
		reasons []string
		want    string
	}{
		{[]string{"Task cannot be stopped", "No task found with ID: x"}, "Task cannot be stopped; No task found with ID: x."},
		{[]string{"Claude Code did not answer."}, "Claude Code did not answer."},
		{[]string{"Claude Code is not running.", "Claude Code is not running."}, "Claude Code is not running."},
	}
	for _, tt := range tests {
		wrapped := fmt.Errorf("stop: %w", &session.StopRefusal{Reasons: tt.reasons})

		err := failure(slog.New(slog.DiscardHandler), "StopTasks", wrapped)

		if err == nil || err.Error() != tt.want {
			t.Errorf("failure(StopRefusal%q) = %v, want %q", tt.reasons, err, tt.want)
		}
	}
}

func TestAnUnansweredRequestGetsItsSentence(t *testing.T) {
	t.Parallel()

	err := failure(slog.New(slog.DiscardHandler), "GetTaskOutput", fmt.Errorf("output of task a1: %w", session.ErrNoAnswer))

	if want := "Claude Code did not answer."; err == nil || err.Error() != want {
		t.Errorf("failure(ErrNoAnswer) = %v, want %q", err, want)
	}
}

func TestTheEditsOfTheCardsOfABoardGetTheirSentences(t *testing.T) {
	t.Parallel()

	tests := map[string]struct {
		err  error
		want string
	}{
		"an issue on a local board": {discussionflow.ErrLocalCardRef, "Type a card of this board as #N."},
		"a number on GitHub":        {discussionflow.ErrIssueRef, "Type the issue as owner/name#N."},
		"a card that isn't there": {
			fmt.Errorf("edit: %w", &discussionflow.UnknownLocalCardError{Number: 7}), "#7 isn't a card of this board.",
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			got := failure(slog.New(slog.DiscardHandler), "SetDraftEpic", tt.err)
			if got == nil || got.Error() != tt.want {
				t.Errorf("failure(%v) = %v, want %q", tt.err, got, tt.want)
			}
		})
	}
}
