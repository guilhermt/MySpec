package localboard

import "slices"

// Entry is a card with what the board derives of it.
type Entry struct {
	Card
	IsEpic   bool   // EpicDraft, or another card points at it as epic
	Status   Status // the effective status: the stored one, or the derived one of an epic
	Children []int  // the cards whose epic it is, by number
	Siblings []int  // the other children of its epic, by number
}

// View is one Entry per card of a board, in the order of the number.
func View(cards []Card) []Entry {
	sorted := slices.Clone(cards)
	slices.SortFunc(sorted, func(a, b Card) int { return a.Number - b.Number })

	children := map[int][]int{}
	for _, c := range sorted {
		if c.Epic != 0 {
			children[c.Epic] = append(children[c.Epic], c.Number)
		}
	}
	byNumber := make(map[int]Card, len(sorted))
	for _, c := range sorted {
		byNumber[c.Number] = c
	}

	statuses := newStatusing(byNumber, children)
	entries := make([]Entry, len(sorted))
	for i, c := range sorted {
		entry := Entry{
			Card:     c,
			IsEpic:   c.EpicDraft || len(children[c.Number]) > 0,
			Status:   statuses.of(c.Number),
			Children: children[c.Number],
		}
		if c.Epic != 0 {
			entry.Siblings = without(children[c.Epic], c.Number)
		}
		entries[i] = entry
	}
	return entries
}

// Satisfied reports whether the dependency on the card of number is met: the
// card is Done. A card that isn't there is not.
func Satisfied(entries []Entry, number int) bool {
	for _, e := range entries {
		if e.Number == number {
			return e.Status == StatusDone
		}
	}
	return false
}

// statusing derives the effective status of each card, once.
type statusing struct {
	cards    map[int]Card
	children map[int][]int
	done     map[int]Status
	visiting map[int]bool
}

func newStatusing(cards map[int]Card, children map[int][]int) *statusing {
	return &statusing{cards: cards, children: children, done: map[int]Status{}, visiting: map[int]bool{}}
}

// of is the effective status of the card of number. The status of an epic comes
// from its children: Done when every one is, In progress when one is In
// progress or Done, Todo otherwise, and Todo without children. A cycle of epics
// counts as Todo for whoever is in it.
func (s *statusing) of(number int) Status {
	if status, ok := s.done[number]; ok {
		return status
	}
	kids := s.children[number]
	if len(kids) == 0 {
		status := s.cards[number].Status
		if status == "" || s.cards[number].EpicDraft {
			status = StatusTodo // an epic without cards has nothing done yet
		}
		s.done[number] = status
		return status
	}
	if s.visiting[number] {
		return StatusTodo
	}
	s.visiting[number] = true
	defer delete(s.visiting, number)

	all, started := true, false
	for _, kid := range kids {
		switch s.of(kid) {
		case StatusDone:
			started = true
		case StatusInProgress:
			started, all = true, false
		default:
			all = false
		}
	}
	status := StatusTodo
	switch {
	case all:
		status = StatusDone
	case started:
		status = StatusInProgress
	}
	s.done[number] = status
	return status
}

// without is numbers minus number, as a new slice.
func without(numbers []int, number int) []int {
	kept := make([]int, 0, len(numbers))
	for _, n := range numbers {
		if n != number {
			kept = append(kept, n)
		}
	}
	return kept
}
