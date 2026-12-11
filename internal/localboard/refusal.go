package localboard

import (
	"errors"
	"strconv"
)

// RefusalReason is why the app refuses to save a local board.
type RefusalReason string

// The reasons a local board is refused.
const (
	RefusalNameEmpty         RefusalReason = "name_empty"         // the title is blank
	RefusalNameTooLong       RefusalReason = "name_too_long"      // the title is over NameMaxLen characters
	RefusalNameTaken         RefusalReason = "name_taken"         // another board has the title
	RefusalNoRepositories    RefusalReason = "no_repositories"    // no repository was checked
	RefusalUnknownRepository RefusalReason = "unknown_repository" // a repository checked isn't in MySpec
)

// NameMaxLen is the most characters a title has.
const NameMaxLen = 120

// Refusal is a local board the app refuses to save, with everything the
// sentence the user reads needs.
type Refusal struct {
	Reason RefusalReason
	Title  string // name_taken: the title typed
}

func (r *Refusal) Error() string { return "localboard: " + r.Message() }

// Message is the refusal as the interface shows it.
func (r *Refusal) Message() string {
	switch r.Reason {
	case RefusalNameEmpty:
		return "Name the board."
	case RefusalNameTooLong:
		return "The name is too long: " + strconv.Itoa(NameMaxLen) + " characters at most."
	case RefusalNameTaken:
		return "A board named " + r.Title + " already exists."
	case RefusalNoRepositories:
		return "Check at least one repository."
	case RefusalUnknownRepository:
		return "A repository you checked isn't in MySpec anymore."
	default:
		return "The board is refused: " + string(r.Reason) + "."
	}
}

// The errors of the service.
var (
	ErrNotFound     = errors.New("localboard: board not found")
	ErrCardNotFound = errors.New("localboard: card not found")
)
