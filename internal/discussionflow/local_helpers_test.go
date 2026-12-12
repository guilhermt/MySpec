package discussionflow_test

import (
	"context"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/discussionflow"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/task"
)

// localID is the local board the tests of a local discussion use.
const localID = "6f1d2c1e-0000-4000-8000-000000000001"

// memLocalBoards is an in-memory discussionflow.LocalBoards: its Record does
// what the store does, on the cards it keeps and on the drafts of the store of
// the discussions.
type memLocalBoards struct {
	mu      sync.Mutex
	board   localboard.Board
	found   bool
	cards   map[int]localboard.Card
	next    int
	dir     string
	store   *memStore
	records [][]localboard.Write
	kept    []string

	recordErr   error
	keepErr     error
	afterRecord func()
}

func newLocalBoards(store *memStore, dataDir string) *memLocalBoards {
	return &memLocalBoards{
		board: localboard.Board{
			ID: localID, Title: "Planning", RepositoryIDs: []string{apiID, webID}, NextNumber: 1, CreatedAt: base,
		},
		found: true,
		cards: map[int]localboard.Card{},
		next:  1,
		dir:   filepath.Join(dataDir, "local-boards"),
		store: store,
	}
}

// addCard puts a card on the board and answers with its number.
func (m *memLocalBoards) addCard(owner, name, title string, epic int, dependencies ...int) int {
	m.mu.Lock()
	defer m.mu.Unlock()

	number := m.next
	m.next++
	m.cards[number] = localboard.Card{
		BoardID: localID, Number: number, Owner: owner, Name: name, Title: title,
		Body: "Body of " + title, Status: localboard.StatusTodo, Epic: epic, Dependencies: dependencies,
	}
	return number
}

// deleteCard takes a card off the board.
func (m *memLocalBoards) deleteCard(number int) {
	m.mu.Lock()
	defer m.mu.Unlock()

	delete(m.cards, number)
}

// remove takes the board away.
func (m *memLocalBoards) remove() {
	m.mu.Lock()
	defer m.mu.Unlock()

	m.found = false
}

// manage sets the repositories the board manages.
func (m *memLocalBoards) manage(ids ...string) {
	m.mu.Lock()
	defer m.mu.Unlock()

	m.board.RepositoryIDs = ids
}

func (m *memLocalBoards) failRecord(err error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	m.recordErr = err
}

func (m *memLocalBoards) recorded() [][]localboard.Write {
	m.mu.Lock()
	defer m.mu.Unlock()

	return slices.Clone(m.records)
}

func (m *memLocalBoards) keptFiles() []string {
	m.mu.Lock()
	defer m.mu.Unlock()

	return slices.Clone(m.kept)
}

func (m *memLocalBoards) card(number int) localboard.Card {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.cards[number]
}

func (m *memLocalBoards) Get(id string) (localboard.Board, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()

	if !m.found || id != m.board.ID {
		return localboard.Board{}, false
	}
	return m.board, true
}

func (m *memLocalBoards) Entries(boardID string) []localboard.Entry {
	m.mu.Lock()
	defer m.mu.Unlock()

	return m.entries(boardID)
}

func (m *memLocalBoards) entries(boardID string) []localboard.Entry {
	if boardID != m.board.ID {
		return nil
	}
	cards := make([]localboard.Card, 0, len(m.cards))
	for _, c := range m.cards {
		cards = append(cards, c)
	}
	return localboard.View(cards)
}

func (m *memLocalBoards) Entry(boardID string, number int) (localboard.Entry, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()

	for _, e := range m.entries(boardID) {
		if e.Number == number {
			return e, true
		}
	}
	return localboard.Entry{}, false
}

func (m *memLocalBoards) ImagesDir(boardID string) string {
	return filepath.Join(m.dir, boardID, "images")
}

func (m *memLocalBoards) KeepImages(_ string, files []string) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.keepErr != nil {
		return m.keepErr
	}
	m.kept = append(m.kept, files...)
	return nil
}

// Record stores the writes as the store does: new numbers, the epic and the
// dependencies, and the result of each draft.
func (m *memLocalBoards) Record(_ context.Context, _, discussionID string, writes []localboard.Write) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if m.recordErr != nil {
		return m.recordErr
	}
	m.records = append(m.records, slices.Clone(writes))
	// what the store records after this write, read once the write is over
	defer func() {
		if m.afterRecord != nil {
			m.afterRecord()
		}
	}()

	numbers := map[string]int{}
	for _, w := range writes {
		number := w.Number
		if number == 0 {
			number = m.next
			m.next++
			m.cards[number] = localboard.Card{
				BoardID: localID, Number: number, Owner: w.Owner, Name: w.Name, Title: w.Title, Body: w.Body,
				Status: localboard.StatusTodo, EpicDraft: w.Epic,
			}
		} else {
			card := m.cards[number]
			card.Title, card.Body = w.Title, w.Body
			m.cards[number] = card
		}
		numbers[w.DraftID] = number
	}
	resolve := func(l localboard.Link) int {
		if l.Draft != "" {
			return numbers[l.Draft]
		}
		return l.Number
	}
	for _, w := range writes {
		card := m.cards[numbers[w.DraftID]]
		if w.Parent != nil {
			card.Epic = resolve(*w.Parent)
		}
		for _, d := range w.Dependencies {
			// INSERT OR IGNORE: a dependency the card has stays once
			if n := resolve(d); !slices.Contains(card.Dependencies, n) {
				card.Dependencies = append(card.Dependencies, n)
			}
		}
		m.cards[card.Number] = card
	}

	drafts, _ := m.store.Drafts(context.Background(), discussionID)
	for _, w := range writes {
		i := slices.IndexFunc(drafts, func(d discussion.Draft) bool { return d.ID == w.DraftID })
		d := &drafts[i]
		d.Published.Outcome = discussion.OutcomeCreated
		if w.Number != 0 {
			d.Published.Outcome = discussion.OutcomeUpdated
		}
		d.Published.Number = numbers[w.DraftID]
		d.Published.ParentSet = w.Parent != nil
		d.Published.At = base.Add(time.Hour)
		d.PublishError = ""
		d.Warnings = append(slices.Clone(d.Warnings), w.Warnings...)
		d.Dependencies = slices.Clone(d.Dependencies)
		for _, l := range w.Dependencies {
			d.Dependencies[l.Position].Linked = true
		}
		for _, drop := range w.Drops {
			d.Dependencies[drop.Position].Dropped = drop.Drop
			d.Dependencies[drop.Position].Detail = drop.Detail
		}
	}
	return m.store.WriteDrafts(context.Background(), discussionID, drafts, nil)
}

// startLocal opens a discussion of the local board over cards by number.
func (f *fixture) startLocal(numbers ...int) string {
	f.t.Helper()

	keys := make([]string, len(numbers))
	for i, n := range numbers {
		keys[i] = task.LocalCardKey(localID, n)
	}
	id, err := f.flow.Start(f.t.Context(), startParams(localID, keys))
	if err != nil {
		f.t.Fatalf("start local discussion: %v", err)
	}
	return id
}

// numberOf is a card number as a draft names it.
func numberOf(n int) string { return "#" + strconv.Itoa(n) }

func startParams(boardID string, keys []string) discussionflow.StartParams {
	return discussionflow.StartParams{BoardID: boardID, Title: "Invoices", Text: "Export invoices", Cards: keys}
}
