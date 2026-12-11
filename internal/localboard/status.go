package localboard

import "github.com/guilhermt/myspec/internal/task"

// Next is the stored status of a card given what its tasks did. Done is
// definitive, and a merged or archived task finishes the card; an active task
// puts it In progress; otherwise it is Todo, so a task deleted without a merge
// gives the card back.
func Next(current Status, w task.CardWork) Status {
	switch {
	case current == StatusDone, w.Merged, w.Archived:
		return StatusDone
	case w.Active:
		return StatusInProgress
	default:
		return StatusTodo
	}
}
