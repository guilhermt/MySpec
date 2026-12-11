package task

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
)

// IssueState is whether an issue is open.
type IssueState string

// The states of an issue.
const (
	IssueOpen   IssueState = "open"
	IssueClosed IssueState = "closed"
)

// Card is the card of the board a task was created from, as the last reading of
// the board saw it.
type Card struct {
	BoardID string // the board it was read from; kept when the board is removed
	Owner   string
	Name    string
	Number  int
	Title   string
	Body    string
	URL     string
	Status  string // the option of the Status field; "" without one
	State   IssueState
	Epic    *CardEpic // nil without an epic
	ReadAt  time.Time
	// Local is set for the card of a local board. Number is then the number on
	// that board, URL is "", State is always IssueOpen and Status is the name of
	// the effective status: Todo, In progress or Done.
	Local bool
}

// CardEpic is the epic of a card.
type CardEpic struct {
	Owner  string `json:"owner"`
	Name   string `json:"name"`
	Number int    `json:"number"`
	Title  string `json:"title"`
	URL    string `json:"url"`
	// BoardID is the local board of the epic; "" for the epic of a GitHub card.
	BoardID string `json:"boardId,omitempty"`
}

// Key identifies the issue of a card: owner/name#number, in lower case. The
// card of a local board is identified by LocalCardKey.
func (c Card) Key() string {
	if c.Local {
		return LocalCardKey(c.BoardID, c.Number)
	}
	return IssueKey(c.Owner, c.Name, c.Number)
}

// Key identifies the issue of the epic, as Card.Key does.
func (e CardEpic) Key() string {
	if e.BoardID != "" {
		return LocalCardKey(e.BoardID, e.Number)
	}
	return IssueKey(e.Owner, e.Name, e.Number)
}

// LocalCardKey identifies a card of a local board: <board id>#<number>. Board
// ids are lower case UUIDs, and the key never collides with owner/name#number.
func LocalCardKey(boardID string, number int) string {
	return boardID + "#" + strconv.Itoa(number)
}

// ParseLocalCardKey is the inverse of LocalCardKey. It is ok only with a UUID
// before the "#" and a positive number after it.
func ParseLocalCardKey(key string) (boardID string, number int, ok bool) {
	id, rest, found := strings.Cut(key, "#")
	if !found || len(id) != 36 || uuid.Validate(id) != nil || id != strings.ToLower(id) {
		return "", 0, false
	}
	n, err := strconv.Atoi(rest)
	if err != nil || n <= 0 || strconv.Itoa(n) != rest {
		return "", 0, false
	}
	return id, n, true
}

// Reference is the card as a closing reference names it: owner/name#number, as
// GitHub writes it. A card of a local board is #number.
func (c Card) Reference() string {
	if c.Local {
		return "#" + strconv.Itoa(c.Number)
	}
	return c.Owner + "/" + c.Name + "#" + strconv.Itoa(c.Number)
}

// IssueKey is the key of an issue: owner/name#number in lower case.
func IssueKey(owner, name string, number int) string {
	return strings.ToLower(owner + "/" + name + "#" + strconv.Itoa(number))
}

// emptyCardBody stands in for the description of a card that has none.
const emptyCardBody = "_The card has no description._"

// Markdown is the card as the prompt of a pull request reads it.
func (c Card) Markdown() string {
	body := strings.TrimSpace(c.Body)
	if body == "" {
		body = emptyCardBody
	}
	if c.Local {
		return fmt.Sprintf("### %s\n\n- Card: %s\n\n%s", c.Title, c.Reference(), body)
	}
	return fmt.Sprintf("### %s\n\n- Issue: %s\n- Link: %s\n\n%s", c.Title, c.Reference(), c.URL, body)
}

// closingPattern finds a closing reference to the card: a keyword GitHub
// accepts, then #N or owner/name#N.
func closingPattern(c Card) *regexp.Regexp {
	return regexp.MustCompile(`(?i)\b(close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)\s*:?\s+(?:` +
		regexp.QuoteMeta(c.Owner+"/"+c.Name) + `)?#` + strconv.Itoa(c.Number) + `\b`)
}

// EnsureClosingReference returns body with "Closes <Reference>" appended, after
// a blank line, unless body already closes the card.
func EnsureClosingReference(body string, c Card) string {
	if closingPattern(c).MatchString(body) {
		return body
	}
	closes := "Closes " + c.Reference()
	trimmed := strings.TrimRight(body, " \t\n")
	if trimmed == "" {
		return closes
	}
	return trimmed + "\n\n" + closes
}

// CardWork is what the tasks created from one card did, for the status of a
// card of a local board.
type CardWork struct {
	Active       bool     // a task of the card is active
	Merged       bool     // the active task's pull request was read merged
	Archived     bool     // a task of the card was archived, which only closing does
	PullRequests []CardPR // the pull requests of the tasks of the card, newest task first
}

// CardPR is the pull request of a task created from a card.
type CardPR struct {
	Owner, Name string
	Number      int
	URL         string
	State       PRState // "" before a reading
}

// CardTakenError is a card that already has an active task.
type CardTakenError struct {
	Number   int
	TaskName string
}

func (e *CardTakenError) Error() string { return "task: card already has an active task" }

// CardUpdate is what a reading of a board saw of one card.
type CardUpdate struct {
	Title  string
	Body   string
	URL    string
	Status string
	State  IssueState
	Epic   *CardEpic
	ReadAt time.Time
	// KeepEpic is set when the reading has not confirmed the epic: the task
	// keeps its own.
	KeepEpic bool
}
