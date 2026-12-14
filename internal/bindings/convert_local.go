package bindings

import (
	"slices"
	"strconv"
	"strings"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/deploys"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/task"
)

// The kinds of board, as Board.Kind and the BoardKind of a discussion name them.
const (
	boardKindGitHub = "github"
	boardKindLocal  = "local"
)

// LocalCardImagesRoute is where the webview loads an image of the body of a
// card of a local board: LocalCardImagesRoute + <board id>/<file>.
const LocalCardImagesRoute = "/myspec/local-card-images/"

// LocalDiscussions are the local boards a conversion of discussions reads: a
// discussion of a local board takes its title, its repositories and the titles
// of the cards its drafts point at from them. The zero value knows no local
// board.
type LocalDiscussions struct {
	Board func(id string) (localboard.Board, bool)
	Entry func(boardID string, number int) (localboard.Entry, bool)
}

// board is the local board of id.
func (l LocalDiscussions) board(id string) (localboard.Board, bool) {
	if l.Board == nil {
		return localboard.Board{}, false
	}
	return l.Board(id)
}

// entry is the card of a local board.
func (l LocalDiscussions) entry(boardID string, number int) (localboard.Entry, bool) {
	if l.Entry == nil {
		return localboard.Entry{}, false
	}
	return l.Entry(boardID, number)
}

// localStatuses are the statuses of every local board, in board order.
func localStatuses() []BoardStatus {
	statuses := make([]BoardStatus, len(localboard.Statuses))
	for i, s := range localboard.Statuses {
		statuses[i] = BoardStatus{ID: string(s), Name: s.Name(), Final: s == localboard.StatusDone}
	}
	return statuses
}

// FromLocalBoards converts the local boards with their cards, the repositories
// each one manages and, for every card, the tasks created from it, the
// discussion that wrote it, what Start task does for it and why it can't be
// deleted, and the deploys of the boards that have them. The slices are always allocated so the frontend never sees null.
func FromLocalBoards(
	boards []localboard.Board,
	entries func(id string) []localboard.Entry,
	repositories []repository.Repository,
	missing func(id string) bool,
	cardTasks map[string]task.CardTaskIDs,
	cardWork map[string]task.CardWork,
	writers map[string]discussion.Writer,
	uses func(boardID string) map[int]discussion.CardUse,
	configs []deploys.BoardConfig,
) []Board {
	configsByBoard := make(map[string]deploys.BoardConfig, len(configs))
	for _, c := range configs {
		configsByBoard[c.BoardID] = c
	}
	repositoriesByKey := make(map[string]repository.Repository, len(repositories))
	for _, repo := range repositories {
		repositoriesByKey[strings.ToLower(repo.FullName())] = repo
	}

	converted := make([]Board, len(boards))
	for i, b := range boards {
		list := entries(b.ID)
		blocked := uses(b.ID)
		byNumber := make(map[int]localboard.Entry, len(list))
		for _, e := range list {
			byNumber[e.Number] = e
		}
		cards := make([]BoardCard, len(list))
		for j, entry := range list {
			cards[j] = fromLocalCard(b, entry, byNumber, repositoriesByKey, missing, cardTasks, cardWork, writers, blocked)
		}
		converted[i] = Board{
			ID:            b.ID,
			Kind:          boardKindLocal,
			Title:         b.Title,
			HasStatus:     true,
			Statuses:      localStatuses(),
			RepositoryIDs: append([]string{}, b.RepositoryIDs...),
			Cards:         cards,
			NewCardStatus: string(localboard.StatusTodo),
		}
		if c, ok := configsByBoard[b.ID]; ok {
			converted[i].Deploys = BoardDeploys{Configured: true, Enabled: c.Enabled, Repositories: len(c.Repositories)}
		}
	}
	return converted
}

// fromLocalCard converts one card of the local board b.
func fromLocalCard(
	b localboard.Board,
	entry localboard.Entry,
	byNumber map[int]localboard.Entry, // the cards of the board by number
	repositoriesByKey map[string]repository.Repository,
	missing func(id string) bool,
	cardTasks map[string]task.CardTaskIDs,
	cardWork map[string]task.CardWork,
	writers map[string]discussion.Writer,
	uses map[int]discussion.CardUse,
) BoardCard {
	key := entry.Key()
	ids := cardTasks[key]
	repo, registered := repositoriesByKey[strings.ToLower(entry.FullName())]
	converted := BoardCard{
		CardIssue:        localCardIssue(entry),
		Body:             entry.Body,
		StatusID:         string(entry.Status),
		Status:           entry.Status.Name(),
		Final:            entry.Status == localboard.StatusDone,
		Assignees:        []CardAssignee{},
		Fields:           []CardField{},
		PullRequests:     fromCardWorkPullRequests(cardWork[key].PullRequests),
		Siblings:         []CardRelated{},
		Dependencies:     []CardDependency{},
		SuggestedName:    board.SuggestName(entry.Number, entry.Title),
		ActiveTaskID:     ids.Active,
		ArchivedTaskID:   ids.Archived,
		ArchivedTaskName: ids.ArchivedName,
	}
	if entry.Epic != 0 {
		if epic, ok := byNumber[entry.Epic]; ok {
			issue := localCardIssue(epic)
			converted.Epic, converted.EpicBody = &issue, epic.Body
		}
	}
	for _, number := range entry.Siblings {
		if sibling, ok := byNumber[number]; ok {
			converted.Siblings = append(converted.Siblings, localRelated(sibling))
		}
	}
	for _, number := range entry.Dependencies {
		dependency, ok := byNumber[number]
		if !ok {
			continue
		}
		converted.Dependencies = append(converted.Dependencies, CardDependency{
			CardRelated:  localRelated(dependency),
			PullRequests: []CardPullRequest{},
			Satisfied:    dependency.Status == localboard.StatusDone,
		})
	}
	if writer, ok := writers[key]; ok {
		converted.WrittenBy = &WritingDiscussion{ID: writer.ID, Title: writer.Title, Archived: writer.Archived}
	}
	if registered {
		converted.RepositoryID = repo.ID
	}
	converted.Action = localCardAction(
		b, entry, ids.Active, repo, registered, registered && missing(repo.ID),
	)
	converted.DeleteBlocked = deleteBlocked(ids.Active, uses[entry.Number])
	return converted
}

// localCardIssue is the card of a local board as an issue a board shows: it has
// no URL and is always open.
func localCardIssue(e localboard.Entry) CardIssue {
	return CardIssue{
		Key:        e.Key(),
		Repository: e.FullName(),
		Number:     e.Number,
		Title:      e.Title,
		State:      string(task.IssueOpen),
	}
}

// localRelated is a card next to another, a sibling or a dependency.
func localRelated(e localboard.Entry) CardRelated {
	return CardRelated{CardIssue: localCardIssue(e), Status: e.Status.Name(), OnBoard: true}
}

// fromCardWorkPullRequests converts the pull requests of the tasks of a card,
// always returning a slice so the frontend never sees null.
func fromCardWorkPullRequests(prs []task.CardPR) []CardPullRequest {
	converted := make([]CardPullRequest, len(prs))
	for i, pr := range prs {
		converted[i] = CardPullRequest{
			Repository: pr.Owner + "/" + pr.Name,
			Number:     pr.Number,
			URL:        pr.URL,
			State:      string(pr.State),
		}
	}
	return converted
}

// localCardAction is what Start task does for a card of the local board b. The
// first that applies wins: a task of the card, an epic, the card done, the
// repository out of the board, no clone, the clone missing.
func localCardAction(
	b localboard.Board,
	entry localboard.Entry,
	activeTaskID string,
	repo repository.Repository,
	registered, missing bool,
) string {
	switch {
	case activeTaskID != "":
		return actionHasTask
	case entry.IsEpic:
		return actionEpic
	case entry.Status == localboard.StatusDone:
		return actionDone
	case !registered || !slices.Contains(b.RepositoryIDs, repo.ID):
		return actionAddToBoard
	case !repo.Cloned():
		return actionClone
	case missing:
		return actionCloneMissing
	default:
		return actionStart
	}
}

// deleteBlocked is why a card of a local board can't be deleted: an active
// task, then the first use an active discussion makes of it. "" when it can.
func deleteBlocked(activeTaskID string, use discussion.CardUse) string {
	switch {
	case activeTaskID != "":
		return "The card has an active task."
	case use.Kind == discussion.CardUseInput:
		return "The card is in the discussion " + use.Discussion + "."
	case use.Kind == discussion.CardUseUpdate:
		return "An update of the card waits in the discussion " + use.Discussion + "."
	case use.Kind == discussion.CardUseReference:
		return "A draft of the discussion " + use.Discussion + " points at this card."
	default:
		return ""
	}
}

// SortBoards orders the boards of both kinds by title ignoring case, then by id.
func SortBoards(boards []Board) []Board {
	slices.SortStableFunc(boards, func(a, b Board) int {
		if c := strings.Compare(board.Fold(a.Title), board.Fold(b.Title)); c != 0 {
			return c
		}
		return strings.Compare(a.ID, b.ID)
	})
	return boards
}

// localBoardIDsOf are the ids of the local boards of a repository, never nil.
func localBoardIDsOf(boardsOf func(repositoryID string) []string, repositoryID string) []string {
	if boardsOf == nil {
		return []string{}
	}
	return append([]string{}, boardsOf(repositoryID)...)
}

// localRef converts the reference of a draft of a local discussion to a card of
// its board, with the title the board has of it.
func localRef(boardID string, ref discussion.Ref, local LocalDiscussions) DraftRef {
	converted := DraftRef{Key: task.LocalCardKey(boardID, ref.Number), Reference: "#" + strconv.Itoa(ref.Number)}
	if entry, ok := local.entry(boardID, ref.Number); ok {
		converted.Title = entry.Title
	}
	return converted
}

// localDraftCurrent converts the card an update draft of a local discussion
// changes, as the board has it now; nil for every other draft and for a card
// the board no longer has.
func localDraftCurrent(boardID string, d discussion.Draft, local LocalDiscussions) *DraftCurrent {
	if d.Kind != discussion.KindUpdate || d.Card == nil {
		return nil
	}
	entry, ok := local.entry(boardID, d.Card.Number)
	if !ok {
		return nil
	}
	current := DraftCurrent{
		Title:        entry.Title,
		Body:         entry.Body,
		Status:       entry.Status.Name(),
		Dependencies: []DraftRef{},
	}
	ref := func(number int) DraftRef {
		return localRef(boardID, discussion.Ref{Local: true, Number: number}, local)
	}
	if entry.Epic != 0 {
		epic := ref(entry.Epic)
		current.Epic = &epic
	}
	for _, number := range entry.Dependencies {
		current.Dependencies = append(current.Dependencies, ref(number))
	}
	return &current
}
