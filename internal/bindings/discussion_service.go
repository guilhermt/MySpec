package bindings

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/cardimages"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/discussionflow"
	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/models"
	"github.com/guilhermt/myspec/internal/newdiscussion"
	"github.com/guilhermt/myspec/internal/repository"
)

// ErrArtifactMissing is an artifact that was never written: what the frontend
// reads as the file not being there, as opposed to a read that failed. Its
// message starts the one the binding returns, which lib/errors.ts matches.
var ErrArtifactMissing = errors.New("artifact missing")

// DiscussionService is the discussion API the frontend calls. The conversation
// of a discussion goes through TaskService, like the one of a task: the id of
// the discussion is the id of the item behind it.
type DiscussionService struct {
	late         late[DiscussionService]
	flow         *discussionflow.Service
	discussions  *discussion.Service
	drafts       *newdiscussion.Service
	repositories *repository.Service
	cardImages   *cardimages.Service
	localBoards  *localboard.Service
	log          *slog.Logger
}

// NewDiscussionService builds the service over the discussions of a board.
func NewDiscussionService(
	flow *discussionflow.Service,
	discussions *discussion.Service,
	drafts *newdiscussion.Service,
	repositories *repository.Service,
	cardImages *cardimages.Service,
	localBoards *localboard.Service,
	log *slog.Logger,
) *DiscussionService {
	return &DiscussionService{
		flow:         flow,
		discussions:  discussions,
		drafts:       drafts,
		repositories: repositories,
		cardImages:   cardImages,
		localBoards:  localBoards,
		log:          log,
	}
}

// StartDiscussion opens a discussion of a demand of a board: it creates the
// discussion with its artifact folder and its conversation, and answers with
// the id of the discussion.
func (s *DiscussionService) StartDiscussion(req StartDiscussionRequest) (string, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return "", err
	}
	choice, err := models.ParseChoice(req.Model, req.Effort)
	if err != nil {
		return "", s.fail("StartDiscussion", err)
	}
	mode, err := discussion.ParseMode(req.Mode)
	if err != nil {
		return "", s.fail("StartDiscussion", err)
	}

	uploads, err := creationUploads(s.cardImages, s.localBoards, s.log, req.CardImages, req.Images)
	if err != nil {
		return "", s.fail("StartDiscussion", err)
	}

	// Starting a discussion reads the clones of the board, which is git work.
	ctx, cancel := context.WithTimeout(context.Background(), gitCallTimeout)
	defer cancel()

	id, err := s.flow.Start(ctx, discussionflow.StartParams{
		BoardID: req.BoardID,
		Title:   req.Title,
		Text:    req.Text,
		Mode:    mode,
		Cards:   req.Cards,
		Choice:  choice,
		Images:  uploads,
	})
	if err != nil {
		var undone *discussionflow.UndoneError
		if errors.As(err, &undone) {
			return "", undoneFailure(s.fail("StartDiscussion", undone.Err), nil, "The discussion was undone.")
		}
		return "", s.fail("StartDiscussion", err)
	}
	if req.DraftID != "" {
		s.deleteStartedDraft(req.DraftID)
	}
	return id, nil
}

// deleteStartedDraft removes the draft a discussion started from. The
// discussion is already started, so a failure is logged and goes no further.
func (s *DiscussionService) deleteStartedDraft(draftID string) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.drafts.Delete(ctx, draftID); err != nil {
		s.log.Warn("draft of a started discussion not deleted", "draft", draftID, "error", err)
	}
}

// SaveNewDiscussionDraft saves the title and the text of a New discussion to
// finish later, and answers the id of the draft: a new one for an empty id,
// else the draft updated.
func (s *DiscussionService) SaveNewDiscussionDraft(req SaveNewDiscussionDraftRequest) (string, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	d, err := s.drafts.Save(ctx, newdiscussion.SaveParams{
		ID: req.ID, BoardID: req.BoardID, Title: req.Title, Text: req.Text,
	})
	if err != nil {
		return "", s.fail("SaveNewDiscussionDraft", err)
	}
	return d.ID, nil
}

// DeleteNewDiscussionDraft deletes a draft of the New discussion dialog.
func (s *DiscussionService) DeleteNewDiscussionDraft(id string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.drafts.Delete(ctx, id); err != nil {
		return s.fail("DeleteNewDiscussionDraft", err)
	}
	return nil
}

// DiscussionContext is the context a discussion would start with, built from
// the stored reading of the board. It creates nothing: the dialog shows it
// while the user is still choosing what to discuss, with no title yet.
func (s *DiscussionService) DiscussionContext(req DiscussionContextRequest) (string, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return "", err
	}
	text, err := s.flow.Context(req.BoardID, "", req.Text, req.Cards)
	if err != nil {
		return "", s.fail("DiscussionContext", err)
	}
	return text, nil
}

// SetDraftText records the title and the body the user left on a draft, which
// is what a publication sends.
func (s *DiscussionService) SetDraftText(id, draftID, title, body string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.SetDraftText(ctx, id, draftID, title, body); err != nil {
		return s.fail("SetDraftText", err)
	}
	return nil
}

// AddDraftImage stores an image the user put in the body of a draft while
// editing it, in base64, and answers the reference the body takes it by.
func (s *DiscussionService) AddDraftImage(id, draftID, image string) (string, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return "", err
	}
	data, err := uploadsOf([]string{image})
	if err != nil {
		return "", s.fail("AddDraftImage", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	img, err := s.flow.AddDraftImage(ctx, id, draftID, data[0])
	if err != nil {
		return "", s.fail("AddDraftImage", err)
	}
	return images.Ref(img), nil
}

// SetDraftRepository records the registered repository a new card or an epic
// is created in.
func (s *DiscussionService) SetDraftRepository(id, draftID, repositoryID string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	repo, err := s.boardRepository(id, repositoryID, "draft "+draftID)
	if err != nil {
		return s.fail("SetDraftRepository", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.SetDraftRepository(ctx, id, draftID, repo.Owner, repo.Name); err != nil {
		return s.fail("SetDraftRepository", err)
	}
	return nil
}

// SetDraftModule records the module of a card; "" is a card with none.
func (s *DiscussionService) SetDraftModule(id, draftID, module string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.SetDraftModule(ctx, id, draftID, module); err != nil {
		return s.fail("SetDraftModule", err)
	}
	return nil
}

// SetDraftEpic records the epic of a card: an epic draft of the discussion, an
// issue as owner/name#number, or "" for none.
func (s *DiscussionService) SetDraftEpic(id, draftID, ref string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.SetDraftEpic(ctx, id, draftID, ref); err != nil {
		return s.fail("SetDraftEpic", err)
	}
	return nil
}

// AddDraftDependency records that a card can only start after another one.
func (s *DiscussionService) AddDraftDependency(id, draftID, ref string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.AddDraftDependency(ctx, id, draftID, ref); err != nil {
		return s.fail("AddDraftDependency", err)
	}
	return nil
}

// RemoveDraftDependency drops a dependency of a card.
func (s *DiscussionService) RemoveDraftDependency(id, draftID, ref string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.RemoveDraftDependency(ctx, id, draftID, ref); err != nil {
		return s.fail("RemoveDraftDependency", err)
	}
	return nil
}

// DecideDraft records what the user decided about one draft: "", approved or
// discarded.
func (s *DiscussionService) DecideDraft(id, draftID, decision string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	d, err := discussion.ParseDecision(decision)
	if err != nil {
		return s.fail("DecideDraft", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.Decide(ctx, id, draftID, d); err != nil {
		return s.fail("DecideDraft", err)
	}
	return nil
}

// GroupIntoEpic puts loose card drafts of the current round under a new epic
// with this title, in this repository of the board, and answers with its id.
func (s *DiscussionService) GroupIntoEpic(id string, draftIDs []string, title, repositoryID string) (string, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return "", err
	}
	repo, err := s.boardRepository(id, repositoryID, "the epic")
	if err != nil {
		return "", s.fail("GroupIntoEpic", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	epic, err := s.flow.GroupIntoEpic(ctx, id, draftIDs, title, repo.Owner, repo.Name)
	if err != nil {
		return "", s.fail("GroupIntoEpic", err)
	}
	return epic.ID, nil
}

// RetryPublish sends a draft whose publication failed to GitHub again, from
// the step it stopped at.
func (s *DiscussionService) RetryPublish(id, draftID string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.Retry(ctx, id, draftID); err != nil {
		return s.fail("RetryPublish", err)
	}
	return nil
}

// ArchiveDiscussion takes a discussion out of the list and into the history,
// with its conversation kept for the user to read.
func (s *DiscussionService) ArchiveDiscussion(id string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.Archive(ctx, id); err != nil {
		return s.fail("ArchiveDiscussion", err)
	}
	return nil
}

// DeleteDiscussion removes a discussion for good, active or in the history.
// What it already published on GitHub stays there.
func (s *DiscussionService) DeleteDiscussion(id string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.Delete(ctx, id); err != nil {
		return s.fail("DeleteDiscussion", err)
	}
	return nil
}

// ReadDiscussionArtifact returns the content of an artifact of a discussion by
// file name: context.md or drafts.md.
func (s *DiscussionService) ReadDiscussionArtifact(id, name string) (string, error) {
	s, err := s.late.resolve(s)
	if err != nil {
		return "", err
	}
	content, err := s.discussions.ReadArtifact(id, name)
	if errors.Is(err, fs.ErrNotExist) {
		return "", fmt.Errorf("%w: %s", ErrArtifactMissing, name)
	}
	if err != nil {
		return "", s.fail("ReadDiscussionArtifact", err)
	}
	return content, nil
}

// boardRepository is the registered repository a draft of a discussion, named
// by of, is created in. A card of a discussion is created in a repository of
// the board it is about, the same rule the cards it started from answer to.
func (s *DiscussionService) boardRepository(id, repositoryID, of string) (repository.Repository, error) {
	repo, ok := s.repositories.Get(repositoryID)
	if !ok {
		return repository.Repository{}, fmt.Errorf("repository %s of %s: %w", repositoryID, of, repository.ErrNotFound)
	}
	if stored, found := s.discussions.Get(id); found && stored.BoardID != repo.BoardID {
		return repository.Repository{}, &board.Refusal{Reason: board.RefusalNotManaged, Repository: repo.FullName()}
	}
	return repo, nil
}

func (s *DiscussionService) fail(method string, err error) error { return failure(s.log, method, err) }

// CheckAgain reads the drafts of a discussion again after the user fixed them by hand.
func (s *DiscussionService) CheckAgain(id string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.CheckAgain(ctx, id); err != nil {
		return s.fail("CheckAgain", err)
	}
	return nil
}

// AskAgain asks the agent to fix the drafts of a discussion once more.
func (s *DiscussionService) AskAgain(id string) error {
	s, err := s.late.resolve(s)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := s.flow.AskAgain(ctx, id); err != nil {
		return s.fail("AskAgain", err)
	}
	return nil
}
