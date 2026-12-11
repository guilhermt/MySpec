// Package localboard is the domain of the boards kept only in MySpec: the
// boards, their cards and the numbers they get, the status of a card, the epics
// and siblings derived from the cards, and the context an agent receives of a
// card. It stands beside package board, which is the board of GitHub.
package localboard

import (
	"time"

	"github.com/guilhermt/myspec/internal/task"
)

// Status is where a card of a local board is.
type Status string

// The statuses of a card.
const (
	StatusTodo       Status = "todo"
	StatusInProgress Status = "in_progress"
	StatusDone       Status = "done"
)

// Name is the status as the interface writes it: Todo, In progress, Done.
func (s Status) Name() string {
	switch s {
	case StatusInProgress:
		return "In progress"
	case StatusDone:
		return "Done"
	default:
		return "Todo"
	}
}

// Statuses are the statuses in board order.
var Statuses = []Status{StatusTodo, StatusInProgress, StatusDone}

// Board is a board kept only in MySpec.
type Board struct {
	ID            string
	Title         string
	RepositoryIDs []string // the repositories it manages, by id; never nil
	NextNumber    int
	CreatedAt     time.Time
}

// Card is a card of a local board as stored.
type Card struct {
	BoardID      string
	Number       int
	Owner, Name  string // its repository
	Title, Body  string
	Status       Status // stored; an epic's is derived by View
	Epic         int    // the number of its epic; 0 without one
	EpicDraft    bool   // recorded from an epic draft
	Dependencies []int  // in order
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

// Key is the key the tasks and the discussions know the card by.
func (c Card) Key() string { return task.LocalCardKey(c.BoardID, c.Number) }

// FullName is the repository of the card as owner/name.
func (c Card) FullName() string { return c.Owner + "/" + c.Name }
