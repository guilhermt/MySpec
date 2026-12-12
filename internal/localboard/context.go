package localboard

import (
	"strconv"
	"strings"

	"github.com/guilhermt/myspec/internal/board"
)

// The text that stands in for what a card or an epic does not say.
const (
	emptyCardBody    = "_The card has no description._"
	emptyEpicBody    = "_The epic has no description._"
	contextSeparator = " · "
	cardHeading      = "### "
	sectionHeading   = "## "
	notCloned        = "Not cloned"
)

// Context is the initial context of a task created from the card of number: the
// card, its epic, its siblings and its dependencies, then what the user added.
func Context(entries []Entry, number int, boardTitle, additional string) string {
	var sections []string
	if entry, ok := find(entries, number); ok {
		sections = cardSections(entries, entry, boardTitle, cardHeading)
	}
	if extra := strings.TrimSpace(additional); extra != "" {
		sections = append(sections, cardHeading+"Additional context\n\n"+extra)
	}
	return strings.Join(sections, "\n\n")
}

// DiscussionContextInput is what the initial context of a discussion is made
// of.
type DiscussionContextInput struct {
	Title        string
	BoardTitle   string
	Repositories []board.DiscussionRepository
	Text         string // what the user wrote; "" for none
	Entries      []Entry
	Cards        []int // the cards selected, by number
}

// DiscussionContext is the initial context of a discussion: the board with its
// repositories, what the user wrote, and every selected card with its epic, its
// siblings and its dependencies. A discussion without a title opens at the
// board.
func DiscussionContext(in DiscussionContextInput) string {
	var sections []string
	if in.Title != "" {
		sections = append(sections, "# "+in.Title)
	}
	sections = append(sections, boardSection(in))
	if text := strings.TrimSpace(in.Text); text != "" {
		sections = append(sections, sectionHeading+"What to discuss\n\n"+text)
	}
	for _, number := range in.Cards {
		if entry, ok := find(in.Entries, number); ok {
			sections = append(sections, cardSections(in.Entries, entry, in.BoardTitle, sectionHeading)...)
		}
	}
	return strings.Join(sections, "\n\n")
}

// boardSection is the board with its repositories.
func boardSection(in DiscussionContextInput) string {
	lines := []string{
		sectionHeading + "Board",
		"",
		"- Board: " + in.BoardTitle + ", a local board kept in MySpec",
	}
	if len(in.Repositories) > 0 {
		lines = append(lines, "- Repositories:")
		for _, r := range in.Repositories {
			path := r.Path
			if path == "" {
				path = notCloned
			}
			lines = append(lines, "  - "+r.FullName+": "+path)
		}
	}
	return strings.Join(lines, "\n")
}

// cardSections is a card with its epic, its siblings and its dependencies: the
// card under prefix, everything around it one level below.
func cardSections(entries []Entry, entry Entry, boardTitle, prefix string) []string {
	sections := []string{cardSection(entry, boardTitle, prefix)}
	if epic, ok := find(entries, entry.Epic); ok {
		sections = append(sections, epicSection(epic))
	}
	if len(entry.Siblings) > 0 {
		sections = append(sections, relatedSection(entries, entry.Siblings, "Sibling cards", false))
	}
	if len(entry.Dependencies) > 0 {
		sections = append(sections, relatedSection(entries, entry.Dependencies, "Dependencies", true))
	}
	return sections
}

// cardSection is the card with its repository, status and body.
func cardSection(entry Entry, boardTitle, prefix string) string {
	lines := []string{
		prefix + entry.Title,
		"",
		"- Card: #" + strconv.Itoa(entry.Number) + ", on the local board " + boardTitle,
		"- Repository: " + entry.FullName(),
		"- Status: " + entry.Status.Name(),
		"",
		bodyOr(entry.Body, emptyCardBody),
	}
	return strings.Join(lines, "\n")
}

// epicSection is the epic with its body.
func epicSection(epic Entry) string {
	return cardHeading + "Epic: " + epic.Title + "\n\n- Card: #" + strconv.Itoa(epic.Number) +
		"\n\n" + bodyOr(epic.Body, emptyEpicBody)
}

// relatedSection lists cards of the board with their status; a dependency that
// isn't Done says so.
func relatedSection(entries []Entry, numbers []int, heading string, dependencies bool) string {
	items := make([]string, 0, len(numbers))
	for _, n := range numbers {
		entry, ok := find(entries, n)
		if !ok {
			continue
		}
		parts := []string{"#" + strconv.Itoa(n) + " " + entry.Title, entry.Status.Name()}
		if dependencies && !Satisfied(entries, n) {
			parts = append(parts, "not satisfied")
		}
		items = append(items, "- "+strings.Join(parts, contextSeparator))
	}
	return cardHeading + heading + "\n\n" + strings.Join(items, "\n")
}

// find is the entry of number.
func find(entries []Entry, number int) (Entry, bool) {
	for _, e := range entries {
		if e.Number == number {
			return e, true
		}
	}
	return Entry{}, false
}

// bodyOr is body trimmed, or empty when there is none.
func bodyOr(body, empty string) string {
	if trimmed := strings.TrimSpace(body); trimmed != "" {
		return trimmed
	}
	return empty
}
