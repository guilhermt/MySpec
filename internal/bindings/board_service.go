package bindings

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strconv"
	"time"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/cardimages"
	"github.com/guilhermt/myspec/internal/deploys"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/task"
)

// boardCallTimeout bounds a call that reads GitHub and scans the home folder.
const boardCallTimeout = 3 * time.Minute

// BoardService is the board API the frontend calls.
type BoardService struct {
	late        late[BoardService]
	boards      *board.Service
	localBoards *localboard.Service
	cardImages  *cardimages.Service
	deploys     *deploys.Service
	discussions *discussion.Service
	tasks       *task.Service
	log         *slog.Logger
}

// NewBoardService builds the service over the board domain and the local boards.
// deploys tells what the preview of an edit or a removal takes along;
// discussions and tasks tell what holds a card of a local board and how many
// active discussions a local board has.
func NewBoardService(
	boards *board.Service,
	localBoards *localboard.Service,
	cardImages *cardimages.Service,
	deploys *deploys.Service,
	discussions *discussion.Service,
	tasks *task.Service,
	log *slog.Logger,
) *BoardService {
	return &BoardService{
		boards: boards, localBoards: localBoards, cardImages: cardImages, deploys: deploys,
		discussions: discussions, tasks: tasks, log: log,
	}
}

// PreviewBoard reads the board at url for registering it: its statuses, with
// the final ones pre-marked, and the repositories its issues are in.
func (s *BoardService) PreviewBoard(url string) (BoardPreview, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return BoardPreview{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), boardCallTimeout)
	defer cancel()

	preview, err := s.boards.Preview(ctx, url)
	if err != nil {
		return BoardPreview{}, s.fail("PreviewBoard", err)
	}
	converted := FromBoardPreview(preview)
	s.markLocalDeploys(converted.Repositories)
	return converted, nil
}

// PreviewEditBoard reads a registered board again for editing it.
func (s *BoardService) PreviewEditBoard(id string) (BoardPreview, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return BoardPreview{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), boardCallTimeout)
	defer cancel()

	preview, err := s.boards.PreviewEdit(ctx, id)
	if err != nil {
		return BoardPreview{}, s.fail("PreviewEditBoard", err)
	}
	converted := FromBoardPreview(preview)
	s.markLocalDeploys(converted.Repositories)
	if config, ok := s.deploys.Config(id); ok {
		for i, option := range converted.Repositories {
			converted.Repositories[i].Deploys = slices.ContainsFunc(config.Repositories, func(rc deploys.RepositoryConfig) bool {
				return option.RepositoryID != "" && rc.RepositoryID == option.RepositoryID
			})
		}
	}
	return converted, nil
}

// CheckBoardRepository checks a repository the user typed as owner/name for the
// board of boardID, "" for a board not registered yet.
func (s *BoardService) CheckBoardRepository(boardID, fullName string) (BoardRepositoryOption, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return BoardRepositoryOption{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), boardCallTimeout)
	defer cancel()

	if s.localBoards.Has(boardID) {
		option, checkErr := s.boards.CheckLocalRepository(ctx, fullName)
		if checkErr != nil {
			return BoardRepositoryOption{}, s.fail("CheckBoardRepository", checkErr)
		}
		return FromBoardRepositoryOption(option), nil
	}
	option, err := s.boards.CheckRepository(ctx, boardID, fullName)
	if err != nil {
		return BoardRepositoryOption{}, s.fail("CheckBoardRepository", err)
	}
	converted := []BoardRepositoryOption{FromBoardRepositoryOption(option)}
	s.markLocalDeploys(converted)
	return converted[0], nil
}

// markLocalDeploys sets LocalDeploys on the options whose repository has a
// deploy configuration of local boards, which checking it on a board of GitHub
// removes. A repository on another board of GitHub is not taken by this one.
func (s *BoardService) markLocalDeploys(options []BoardRepositoryOption) {
	for i, option := range options {
		if option.RepositoryID == "" || option.Link == string(board.LinkOtherBoard) {
			continue
		}
		options[i].LocalDeploys = len(s.deploys.LocalMarks(option.RepositoryID)) > 0
	}
}

// AddBoard registers the board at url with what the user chose, then reads it.
func (s *BoardService) AddBoard(url string, req SaveBoardRequest) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), boardCallTimeout)
	defer cancel()

	if _, err := s.boards.Add(ctx, url, saveParamsOf(req)); err != nil {
		return s.fail("AddBoard", err)
	}
	return nil
}

// UpdateBoard saves what the user chose for a registered board.
func (s *BoardService) UpdateBoard(id string, req SaveBoardRequest) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), boardCallTimeout)
	defer cancel()

	if err := s.boards.Update(ctx, id, saveParamsOf(req)); err != nil {
		return s.fail("UpdateBoard", err)
	}
	return nil
}

// PreviewRemoveBoard is what removing a board does to its repositories.
func (s *BoardService) PreviewRemoveBoard(id string) (BoardRemoval, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return BoardRemoval{}, err
	}
	removal, err := s.boards.RemovalPreview(id)
	if err != nil {
		return BoardRemoval{}, s.fail("PreviewRemoveBoard", err)
	}
	converted := FromRemoval(removal)
	if config, ok := s.deploys.Config(id); ok {
		converted.Deploys = len(config.Repositories)
	}
	return converted, nil
}

// RemoveBoard removes a board and releases every repository of it.
func (s *BoardService) RemoveBoard(id string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.boards.Remove(ctx, id); err != nil {
		return s.fail("RemoveBoard", err)
	}
	return nil
}

// RefreshBoard starts a reading of a board. It returns at once; the reading
// arrives as state.
func (s *BoardService) RefreshBoard(id string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	// A local board has nothing to read: it is always as it is.
	if s.localBoards.Has(id) {
		return nil
	}
	if _, ok := s.boards.Get(id); !ok {
		return s.fail("RefreshBoard", fmt.Errorf("refresh board %s: %w", id, board.ErrNotFound))
	}
	s.boards.Refresh(id)
	return nil
}

// RefreshCard reads one card of a board again.
func (s *BoardService) RefreshCard(boardID, key string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	if s.localBoards.Has(boardID) {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), boardCallTimeout)
	defer cancel()

	if err := s.boards.RefreshCard(ctx, boardID, key); err != nil {
		return s.fail("RefreshCard", err)
	}
	return nil
}

// CardContext is the context a task created from a card starts with, without
// the text the user adds.
func (s *BoardService) CardContext(boardID, key string) (string, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return "", err
	}
	if s.localBoards.Has(boardID) {
		text, contextErr := s.localCardContext(boardID, key)
		if contextErr != nil {
			return "", s.fail("CardContext", contextErr)
		}
		return text, nil
	}
	if _, ok := s.boards.Card(boardID, key); !ok {
		return "", s.fail("CardContext", fmt.Errorf("context of card %s: %w", key, board.ErrCardNotFound))
	}
	text, err := s.boards.Context(boardID, key, "")
	if err != nil {
		return "", s.fail("CardContext", err)
	}
	return text, nil
}

// CardImages reads the images of the bodies of the cards with the given keys
// and of their epics, which is what a creation shows and starts with. The
// failures are part of the answer: an image that can't be read doesn't fail
// the call.
func (s *BoardService) CardImages(boardID string, keys []string) (CardImages, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return CardImages{}, err
	}
	if s.localBoards.Has(boardID) {
		read, err := s.localCardImages(boardID, keys)
		if err != nil {
			return CardImages{}, s.fail("CardImages", err)
		}
		return read, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), boardCallTimeout)
	defer cancel()

	var issues []cardimages.Issue
	for _, key := range keys {
		card, ok := s.boards.Card(boardID, key)
		if !ok {
			return CardImages{}, s.fail("CardImages", fmt.Errorf("images of card %s: %w", key, board.ErrCardNotFound))
		}
		issues = append(issues, cardimages.Issue{Owner: card.Owner, Name: card.Name, Number: card.Number, Origin: images.OriginCard})
		if card.Epic != nil {
			e := card.Epic.Issue
			issues = append(issues, cardimages.Issue{Owner: e.Owner, Name: e.Name, Number: e.Number, Origin: images.OriginEpic})
		}
	}
	return fromCardImages(s.cardImages.Read(ctx, issues)), nil
}

// AddRepositoryToBoard ties one more repository to a board.
func (s *BoardService) AddRepositoryToBoard(boardID string, choice BoardRepositoryChoice) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), gitCallTimeout)
	defer cancel()

	if s.localBoards.Has(boardID) {
		link, err := s.boards.LocalLink(ctx, repositoryChoiceOf(choice))
		if err != nil {
			return s.fail("AddRepositoryToBoard", err)
		}
		if err := s.localBoards.AddRepository(ctx, boardID, link); err != nil {
			return s.fail("AddRepositoryToBoard", err)
		}
		return nil
	}
	if err := s.boards.AddRepository(ctx, boardID, repositoryChoiceOf(choice)); err != nil {
		return s.fail("AddRepositoryToBoard", err)
	}
	return nil
}

// AddLocalBoard creates a local board. A name the board refuses comes back in
// NameError, for the field of the name; any other refusal is an error.
func (s *BoardService) AddLocalBoard(req SaveLocalBoardRequest) (SaveLocalBoardResult, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return SaveLocalBoardResult{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	created, err := s.localBoards.Add(ctx, localSaveParamsOf(req))
	if result, refused := nameRefusal(err); refused {
		return result, nil
	}
	if err != nil {
		return SaveLocalBoardResult{}, s.fail("AddLocalBoard", err)
	}
	return SaveLocalBoardResult{ID: created.ID}, nil
}

// UpdateLocalBoard saves what the user chose for a local board, as
// AddLocalBoard does.
func (s *BoardService) UpdateLocalBoard(id string, req SaveLocalBoardRequest) (SaveLocalBoardResult, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return SaveLocalBoardResult{}, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	err = s.localBoards.Update(ctx, id, localSaveParamsOf(req))
	if result, refused := nameRefusal(err); refused {
		return result, nil
	}
	if err != nil {
		return SaveLocalBoardResult{}, s.fail("UpdateLocalBoard", err)
	}
	return SaveLocalBoardResult{ID: id}, nil
}

// nameRefusal is the result of a save that refused the name of the board.
func nameRefusal(err error) (SaveLocalBoardResult, bool) {
	var refusal *localboard.Refusal
	if !errors.As(err, &refusal) {
		return SaveLocalBoardResult{}, false
	}
	switch refusal.Reason {
	case localboard.RefusalNameEmpty, localboard.RefusalNameTooLong, localboard.RefusalNameTaken:
		return SaveLocalBoardResult{NameError: refusal.Message()}, true
	default:
		return SaveLocalBoardResult{}, false
	}
}

// localSaveParamsOf converts what the user chose in the dialog of a local board.
func localSaveParamsOf(req SaveLocalBoardRequest) localboard.SaveParams {
	return localboard.SaveParams{Title: req.Title, RepositoryIDs: slices.Clone(req.RepositoryIDs)}
}

// PreviewRemoveLocalBoard is what removing a local board takes with it: its
// cards, and the active discussions that move to No board.
func (s *BoardService) PreviewRemoveLocalBoard(id string) (LocalBoardRemoval, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return LocalBoardRemoval{}, err
	}
	removal, err := s.localBoards.RemovalPreview(id)
	if err != nil {
		return LocalBoardRemoval{}, s.fail("PreviewRemoveLocalBoard", err)
	}
	discussions := 0
	for _, d := range s.discussions.List() {
		if d.BoardID == id {
			discussions++
		}
	}
	return LocalBoardRemoval{
		Cards: removal.Cards, Discussions: discussions, Deploys: len(s.deploys.SoleMarks(id)),
	}, nil
}

// RemoveLocalBoard removes a local board with its cards.
func (s *BoardService) RemoveLocalBoard(id string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.localBoards.Remove(ctx, id); err != nil {
		return s.fail("RemoveLocalBoard", err)
	}
	return nil
}

// PreviewDeleteCard is what deleting a card of a local board does: why it can't
// be deleted, the cards that lose the dependency and the ones left without the
// epic.
func (s *BoardService) PreviewDeleteCard(boardID string, number int) (CardDeletion, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return CardDeletion{}, err
	}
	entry, ok := s.localBoards.Entry(boardID, number)
	if !ok {
		return CardDeletion{}, s.fail("PreviewDeleteCard", fmt.Errorf("delete card #%d: %w", number, localboard.ErrCardNotFound))
	}
	deletion := CardDeletion{
		Blocked:    s.deleteBlocked(boardID, number),
		Dependents: []string{},
		Children:   []string{},
	}
	for _, other := range s.localBoards.Entries(boardID) {
		if slices.Contains(other.Dependencies, number) {
			deletion.Dependents = append(deletion.Dependents, "#"+strconv.Itoa(other.Number))
		}
	}
	for _, child := range entry.Children {
		deletion.Children = append(deletion.Children, "#"+strconv.Itoa(child))
	}
	return deletion, nil
}

// DeleteCard deletes a card of a local board, unless something holds it.
func (s *BoardService) DeleteCard(boardID string, number int) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if _, ok := s.localBoards.Entry(boardID, number); !ok {
		return s.fail("DeleteCard", fmt.Errorf("delete card #%d: %w", number, localboard.ErrCardNotFound))
	}
	if blocked := s.deleteBlocked(boardID, number); blocked != "" {
		return errors.New(blocked)
	}
	if err := s.localBoards.DeleteCard(ctx, boardID, number); err != nil {
		return s.fail("DeleteCard", err)
	}
	return nil
}

// deleteBlocked is why a card of a local board can't be deleted; "" when it can.
func (s *BoardService) deleteBlocked(boardID string, number int) string {
	active := s.tasks.CardTasks()[task.LocalCardKey(boardID, number)].Active
	return deleteBlocked(active, s.discussions.LocalCardUses(boardID)[number])
}

// localCardContext is the context a task created from a card of a local board
// starts with, without the text the user adds.
func (s *BoardService) localCardContext(boardID, key string) (string, error) {
	_, number, ok := task.ParseLocalCardKey(key)
	b, found := s.localBoards.Get(boardID)
	if !ok || !found {
		return "", fmt.Errorf("context of card %s: %w", key, localboard.ErrCardNotFound)
	}
	entries := s.localBoards.Entries(boardID)
	if _, ok := s.localBoards.Entry(boardID, number); !ok {
		return "", fmt.Errorf("context of card %s: %w", key, localboard.ErrCardNotFound)
	}
	return localboard.Context(entries, number, b.Title, ""), nil
}

// localCardImages reads the images of the bodies of cards of a local board and
// of their epics, the ones that are files of the board. An image the board
// doesn't have is a failure, not an error.
func (s *BoardService) localCardImages(boardID string, keys []string) (CardImages, error) {
	read := CardImages{Images: []CardImage{}, Failures: []CardImageFailure{}}
	for _, key := range keys {
		_, number, ok := task.ParseLocalCardKey(key)
		entry, found := s.localBoards.Entry(boardID, number)
		if !ok || !found {
			return CardImages{}, fmt.Errorf("images of card %s: %w", key, localboard.ErrCardNotFound)
		}
		s.readLocalImages(boardID, entry, images.OriginCard, &read)
		if entry.Epic != 0 {
			if epic, ok := s.localBoards.Entry(boardID, entry.Epic); ok {
				s.readLocalImages(boardID, epic, images.OriginEpic, &read)
			}
		}
	}
	return read, nil
}

// readLocalImages adds to read the images of the body of one card.
func (s *BoardService) readLocalImages(boardID string, entry localboard.Entry, origin images.Origin, read *CardImages) {
	var local []discussion.BodyImage
	for _, img := range discussion.BodyImages(entry.Body) {
		if img.Local && img.Image.ID != "" {
			local = append(local, img)
		}
	}
	for i, img := range local {
		file := img.Image.ID + images.Ext(img.Image.MediaType)
		if _, err := s.localBoards.ImageData(boardID, file); err != nil {
			read.Failures = append(read.Failures, CardImageFailure{
				Origin: string(origin), Issue: entry.Key(), Number: entry.Number,
				URL: img.Src, Alt: img.Alt, Reason: "the file is missing",
			})
			continue
		}
		read.Images = append(read.Images, CardImage{
			ID:       localImagePrefix + boardID + "/" + file,
			URL:      LocalCardImagesRoute + boardID + "/" + file,
			Origin:   string(origin),
			Issue:    entry.Key(),
			Number:   entry.Number,
			Alt:      img.Alt,
			Position: i + 1,
			Count:    len(local),
		})
	}
}

func (s *BoardService) fail(method string, err error) error { return failure(s.log, method, err) }
