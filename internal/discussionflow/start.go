package discussionflow

import (
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/models"
	"github.com/guilhermt/myspec/internal/prompts"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/session"
	"github.com/guilhermt/myspec/internal/task"
)

// noOption is what the board section says about a field the board does not
// have.
const noOption = "none."

// StartParams is the discussion the user asked for in the dialog of a board.
type StartParams struct {
	BoardID string
	Title   string
	Text    string          // what the user wrote; "" for none
	Mode    discussion.Mode // "" for Refine
	Cards   []string        // the keys of the cards of the stored reading
	Choice  models.Choice
	Images  []images.Upload // the images of the initial context, in the order they reach the agent
}

// Start opens a discussion of a demand of a board: it builds the initial
// context from the board and the selected cards, creates the discussion with
// its artifact folder, and starts the conversation. It answers with the id of
// the discussion.
func (s *Service) Start(ctx context.Context, p StartParams) (string, error) {
	start, err := s.contextOf(p.BoardID, p.Title, p.Text, p.Cards)
	if err != nil {
		return "", err
	}

	created, err := s.discussions.Create(ctx, discussion.CreateParams{
		BoardID:        start.boardID,
		BoardKind:      start.kind,
		BoardTitle:     start.title,
		BoardOwner:     start.owner,
		BoardNumber:    start.number,
		Title:          p.Title,
		Text:           p.Text,
		Mode:           p.Mode,
		InitialContext: start.initial,
		Cards:          start.cards,
		Images:         p.Images,
	})
	if err != nil {
		return "", err
	}

	l := s.lockOf(created.ID)
	l.mu.Lock()
	defer l.mu.Unlock()

	t := s.info(created, p.Choice)
	t.Epics = start.epics
	if err = s.sessions.Start(ctx, t, false); err != nil {
		// The discussion is the app's own and nothing of it was used yet: it
		// goes with the conversation it could not have.
		if delErr := s.discussions.Delete(ctx, created.ID); delErr != nil {
			s.log.Error("delete discussion failed", "discussion", created.ID, "error", delErr)
			return "", err
		}
		return "", &UndoneError{Err: err}
	}

	s.log.Info("discussion started", "discussion", created.ID, "board", start.boardID, "cards", len(start.cards))
	s.notify(created.ID)
	return created.ID, nil
}

// Context is the initial context a discussion of these cards would start
// with, built from the stored reading of the board. It creates nothing.
// title "" leaves the H1 out.
func (s *Service) Context(boardID, title, text string, cards []string) (string, error) {
	start, err := s.contextOf(boardID, title, text, cards)
	return start.initial, err
}

// startContext is what a discussion starts from: the board, the cards the user
// picked as the discussion keeps them, and the initial context built from both.
type startContext struct {
	boardID string
	kind    discussion.BoardKind
	title   string
	owner   string // GitHub: the owner of the project
	number  int    // GitHub: the number of the project
	cards   []discussion.InputCard
	epics   []string // the epics of the cards, each once
	initial string
}

// contextOf builds the initial context of a discussion of these cards, with
// the board and the cards it was built from. A board that is not there, a
// board never read, a card that is not one of it and a card of a repository
// the board does not manage are all refused here: the app answers for what it
// writes.
func (s *Service) contextOf(boardID, title, text string, keys []string) (startContext, error) {
	if b, ok := s.localBoard(boardID); ok {
		return s.localContextOf(b, title, text, keys)
	}
	b, ok := s.boards.Get(boardID)
	if !ok {
		return startContext{}, fmt.Errorf("start discussion on board %s: %w", boardID, board.ErrNotFound)
	}
	if s.boards.Stored(boardID).Reading == nil && len(keys) > 0 {
		return startContext{}, fmt.Errorf("start discussion on board %s: %w", boardID, ErrNoReading)
	}
	repos := s.boardRepositories(boardID)
	cards, err := s.cardsOf(boardID, keys, repos)
	if err != nil {
		return startContext{}, err
	}
	return startContext{
		boardID: b.ID,
		kind:    discussion.BoardGitHub,
		title:   b.Title,
		owner:   b.Owner,
		number:  b.Number,
		cards:   inputCards(cards),
		epics:   epicsOf(cards),
		initial: board.DiscussionContext(board.DiscussionContextInput{
			Title:        strings.TrimSpace(title),
			BoardTitle:   b.Title,
			BoardURL:     b.URL,
			Repositories: contextRepositories(repos),
			Text:         text,
			Cards:        cards,
		}),
	}, nil
}

// localBoard is a board kept only in MySpec, false for anything else.
func (s *Service) localBoard(id string) (localboard.Board, bool) {
	if s.localBoards == nil {
		return localboard.Board{}, false
	}
	return s.localBoards.Get(id)
}

// localContextOf is contextOf for a local board. Its cards are always there to
// read, so it never refuses for want of a reading.
func (s *Service) localContextOf(b localboard.Board, title, text string, keys []string) (startContext, error) {
	repos := s.boardRepositories(b.ID)
	entries := s.localBoards.Entries(b.ID)
	numbers := make([]int, 0, len(keys))
	cards := make([]discussion.InputCard, 0, len(keys))
	var epics []string
	for _, key := range keys {
		boardID, number, ok := task.ParseLocalCardKey(key)
		if !ok || boardID != b.ID {
			return startContext{}, fmt.Errorf("start discussion on card %s: %w", key, localboard.ErrCardNotFound)
		}
		entry, found := s.localBoards.Entry(b.ID, number)
		if !found {
			return startContext{}, fmt.Errorf("start discussion on card %s: %w", key, localboard.ErrCardNotFound)
		}
		if !slices.ContainsFunc(repos, func(r repository.Repository) bool {
			return strings.EqualFold(r.FullName(), entry.FullName())
		}) {
			return startContext{}, &board.Refusal{Reason: board.RefusalNotManaged, Repository: entry.FullName()}
		}
		numbers = append(numbers, number)
		cards = append(cards, discussion.InputCard{
			Owner: entry.Owner, Name: entry.Name, Number: number, Title: entry.Title, Board: b.ID,
		})
		if entry.Epic != 0 {
			epics = appendOnce(epics, "#"+strconv.Itoa(entry.Epic))
		}
	}
	return startContext{
		boardID: b.ID,
		kind:    discussion.BoardLocal,
		title:   b.Title,
		cards:   cards,
		epics:   epics,
		initial: localboard.DiscussionContext(localboard.DiscussionContextInput{
			Title:        strings.TrimSpace(title),
			BoardTitle:   b.Title,
			Repositories: contextRepositories(repos),
			Text:         text,
			Entries:      entries,
			Cards:        numbers,
		}),
	}, nil
}

// cardsOf are the cards of the stored reading the discussion starts from, in
// the order the user picked them. A card of a repository the board does not
// manage is refused: the app answers for what it writes.
func (s *Service) cardsOf(boardID string, keys []string, repos []repository.Repository) ([]board.Card, error) {
	cards := make([]board.Card, 0, len(keys))
	for _, key := range keys {
		card, ok := s.boards.Card(boardID, key)
		if !ok {
			return nil, fmt.Errorf("start discussion on card %s: %w", key, board.ErrCardNotFound)
		}
		if !slices.ContainsFunc(repos, func(r repository.Repository) bool {
			return strings.EqualFold(r.FullName(), card.FullName())
		}) {
			return nil, &board.Refusal{Reason: board.RefusalNotManaged, Repository: card.FullName()}
		}
		cards = append(cards, card)
	}
	return cards, nil
}

// boardRepositories are the repositories a board manages, in alphabetical
// order of owner/name: the ones a local board lists, or the ones that follow a
// board of GitHub.
func (s *Service) boardRepositories(boardID string) []repository.Repository {
	var repos []repository.Repository
	if b, ok := s.localBoard(boardID); ok {
		for _, repo := range s.repositories.List() {
			if slices.Contains(b.RepositoryIDs, repo.ID) {
				repos = append(repos, repo)
			}
		}
	} else {
		for _, repo := range s.repositories.List() {
			if repo.BoardID == boardID {
				repos = append(repos, repo)
			}
		}
	}
	slices.SortFunc(repos, func(a, b repository.Repository) int {
		return strings.Compare(a.FullName(), b.FullName())
	})
	return repos
}

// contextRepositories are the repositories of the board as the initial context
// lists them, with the clone of each one.
func contextRepositories(repos []repository.Repository) []board.DiscussionRepository {
	listed := make([]board.DiscussionRepository, 0, len(repos))
	for _, repo := range repos {
		listed = append(listed, board.DiscussionRepository{FullName: repo.FullName(), Path: repo.Path})
	}
	return listed
}

// inputCards are the cards the discussion keeps of the ones it started from.
func inputCards(cards []board.Card) []discussion.InputCard {
	kept := make([]discussion.InputCard, 0, len(cards))
	for _, card := range cards {
		kept = append(kept, inputCard(card))
	}
	return kept
}

// inputCard is a card of the board as a discussion names it.
func inputCard(card board.Card) discussion.InputCard {
	return discussion.InputCard{
		Owner:  card.Owner,
		Name:   card.Name,
		Number: card.Number,
		Title:  card.Title,
		URL:    card.URL,
	}
}

// info is what the conversation of a discussion needs to know about it: the
// artifact folder it runs in, the documents it writes and the board it writes
// cards for. The clones of the board come along as directories the agent may
// read, read again every time the conversation is opened.
func (s *Service) info(d discussion.Discussion, choice models.Choice) session.TaskInfo {
	var (
		section string
		clones  []string
	)
	if d.Local() {
		if b, ok := s.localBoard(d.BoardID); ok {
			repos := s.boardRepositories(d.BoardID)
			section = localBoardSection(b, repos)
			clones = s.clonesOf(repos)
		}
	} else if b, ok := s.boards.Get(d.BoardID); ok {
		repos := s.boardRepositories(d.BoardID)
		section = boardSection(b, s.boards.Stored(d.BoardID), repos)
		clones = s.clonesOf(repos)
	}
	return session.TaskInfo{
		ID:             d.ID,
		Name:           d.Title,
		Dir:            d.ArtifactsDir,
		ArtifactsDir:   d.ArtifactsDir,
		Stage:          session.DiscussionStage,
		Prompt:         promptOf(d.Mode),
		InitialContext: d.InitialContext,
		InitialImages:  d.InitialImages,
		DraftsPath:     d.DraftsPath(),
		Board:          section,
		LocalBoard:     d.Local(),
		BoardTitle:     d.BoardTitle,
		ExtraDirs:      clones,
		Choice:         choice,
	}
}

// promptOf is the prompt that opens the conversation of a discussion in a mode.
func promptOf(mode discussion.Mode) prompts.Stage {
	if mode == discussion.ModeRegister {
		return prompts.StageDiscussionRegister
	}
	return prompts.StageDiscussion
}

// epicsOf are the epics of the cards, each once, as owner/name#number, in the
// order of the cards.
func epicsOf(cards []board.Card) []string {
	var epics []string
	for _, card := range cards {
		if card.Epic == nil {
			continue
		}
		epics = appendOnce(epics, fmt.Sprintf("%s#%d", card.Epic.FullName(), card.Epic.Number))
	}
	return epics
}

// clonesOf are the paths of the repositories of the board that are cloned and
// there, which is what the agent reads the code in.
func (s *Service) clonesOf(repos []repository.Repository) []string {
	var clones []string
	for _, repo := range repos {
		if repo.Cloned() && !s.repositories.Missing(repo.ID) {
			clones = append(clones, repo.Path)
		}
	}
	return clones
}

// boardSection tells the agent what the board it writes cards for is: the
// repositories it manages, the module field a card takes and the status a new
// card gets.
func boardSection(b board.Board, stored board.Stored, repos []repository.Repository) string {
	fullNames := make([]string, 0, len(repos))
	for _, repo := range repos {
		fullNames = append(fullNames, repo.FullName())
	}
	managed := noOption
	if len(fullNames) > 0 {
		managed = strings.Join(fullNames, ", ")
	}
	return strings.Join([]string{
		"- Board: " + b.Title,
		"- Repositories managed by the board: " + managed,
		moduleLine(stored),
		statusLine(b, stored),
	}, "\n")
}

// localBoardSection tells the agent what the local board it writes cards for
// is: its repositories and the status a new card gets.
func localBoardSection(b localboard.Board, repos []repository.Repository) string {
	fullNames := make([]string, 0, len(repos))
	for _, repo := range repos {
		fullNames = append(fullNames, repo.FullName())
	}
	managed := noOption
	if len(fullNames) > 0 {
		managed = strings.Join(fullNames, ", ")
	}
	return strings.Join([]string{
		"- Board: " + b.Title + ", a local board: its cards are kept in MySpec and never go to GitHub.",
		"- Cards are referenced as `#number`, the number of the card on this board.",
		"- Repositories managed by the board: " + managed,
		"- Module field: none. Drafts have no module.",
		"- Status for new cards: " + localboard.StatusTodo.Name(),
	}, "\n")
}

// moduleLine is the module field of the board with its options, or the word
// that says a draft takes no module.
func moduleLine(stored board.Stored) string {
	if stored.Reading == nil || stored.Reading.Module == nil {
		return "- Module field: none. Drafts have no module."
	}
	options := make([]string, 0, len(stored.Reading.Module.Options))
	for _, option := range stored.Reading.Module.Options {
		options = append(options, option.Name)
	}
	return "- Module field: `" + stored.Reading.Module.Name + "`, with the options: " + strings.Join(options, ", ")
}

// statusLine is the status a card created by the discussion gets.
func statusLine(b board.Board, stored board.Stored) string {
	name := noOption
	if stored.Reading != nil && b.NewCardStatus != "" {
		if option, ok := stored.Reading.StatusOption(b.NewCardStatus); ok {
			name = option.Name
		}
	}
	return "- Status for new cards: " + name
}
