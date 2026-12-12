package localboard_test

import (
	"testing"

	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/task"
)

func TestNextReconcilesTheStatusWithWhatTheTasksDid(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		current localboard.Status
		work    task.CardWork
		want    localboard.Status
	}{
		{"no task", localboard.StatusTodo, task.CardWork{}, localboard.StatusTodo},
		{"a task created", localboard.StatusTodo, task.CardWork{Active: true}, localboard.StatusInProgress},
		{"the merge seen", localboard.StatusInProgress, task.CardWork{Active: true, Merged: true}, localboard.StatusDone},
		{"the task closed", localboard.StatusInProgress, task.CardWork{Archived: true}, localboard.StatusDone},
		{"a task deleted without a merge", localboard.StatusInProgress, task.CardWork{}, localboard.StatusTodo},
		{"a task deleted after the merge", localboard.StatusDone, task.CardWork{}, localboard.StatusDone},
		{"done stays with an active task", localboard.StatusDone, task.CardWork{Active: true}, localboard.StatusDone},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			if got := localboard.Next(tt.current, tt.work); got != tt.want {
				t.Errorf("Next(%q, %+v) = %q, want %q", tt.current, tt.work, got, tt.want)
			}
		})
	}
}
