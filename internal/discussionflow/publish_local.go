package discussionflow

import (
	"context"
	"errors"
	"os"
	"slices"
	"strconv"
	"strings"

	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/session"
)

// The sentences a draft of a local board says about a publication that could
// not go on, and the warnings a recording leaves on a draft.
const (
	msgBoardRemoved      = "The board of this discussion was removed."
	msgCardGone          = "The card this update rewrites is no longer on the board."
	msgNoLongerOnBoard   = " is no longer on the board, so the "
	msgEpicLeftOut       = "epic was left out."
	msgDependencyLeftOut = "dependency was left out."
	detailNotOnBoardYet  = "not on the board yet"
	detailCardDeleted    = "the card was deleted"
)

// localRun is one run that records on a local board: the board it writes to
// and the drafts as the run found them.
type localRun struct {
	service *Service
	stored  discussion.Discussion
	managed []string           // owner/name of the repositories of the board
	drafts  []discussion.Draft // every draft of the discussion
	inRun   map[string]bool    // the ids of the drafts of this run
}

// publishLocal records on a local board what the discussion is due to record,
// in one write: either the whole chain is on the board and in the drafts, or
// nothing is. A target that can't be resolved fails the run before anything is
// written.
func (s *Service) publishLocal(ctx context.Context, stored discussion.Discussion, targets []discussion.Draft) {
	if len(targets) == 0 {
		return
	}
	if _, ok := s.localBoard(stored.BoardID); !ok {
		s.failLocal(ctx, stored, targets[0], msgBoardRemoved)
		return
	}

	run := &localRun{
		service: s,
		stored:  stored,
		drafts:  s.effectiveDrafts(stored.ID, s.discussions.Drafts(stored.ID)),
		inRun:   runningSet(targets),
	}
	for _, repo := range s.boardRepositories(stored.BoardID) {
		run.managed = append(run.managed, repo.FullName())
	}

	ordered, _ := orderTargets(targets)
	writes := make([]localboard.Write, 0, len(ordered))
	for _, target := range ordered {
		write, message := run.resolve(target)
		if message != "" {
			s.failLocal(ctx, stored, target, message)
			return
		}
		writes = append(writes, write)
	}

	if err := s.keepImages(stored, ordered); err != nil {
		s.failLocal(ctx, stored, ordered[0], msgNotRecorded+err.Error())
		return
	}
	if err := s.localBoards.Record(ctx, stored.BoardID, stored.ID, writes); err != nil {
		s.failLocal(ctx, stored, ordered[0], msgNotRecorded+err.Error())
		return
	}
	if err := s.discussions.ReloadDrafts(ctx, stored.ID); err != nil {
		s.log.Error("reload discussion drafts failed", "discussion", stored.ID, "error", err)
	}
	var rounds []int
	for _, target := range ordered {
		if !slices.Contains(rounds, target.Round) {
			rounds = append(rounds, target.Round)
			s.markRound(ctx, stored.ID, target.Round)
		}
	}
	s.log.Info("discussion drafts recorded on local board", "discussion", stored.ID,
		"board", stored.BoardID, "drafts", len(ordered))
}

// resolve is what the recording writes for a target, or the sentence that
// says why the target can't be recorded.
func (r *localRun) resolve(target discussion.Draft) (localboard.Write, string) {
	write := localboard.Write{
		DraftID: target.ID,
		Epic:    target.Kind == discussion.KindEpic,
		Owner:   target.Owner,
		Name:    target.Name,
		Title:   target.Title,
		Body:    target.Body,
	}

	fullName := target.FullName()
	if target.Kind == discussion.KindUpdate {
		if target.Card == nil {
			return write, msgCardGone
		}
		entry, ok := r.service.localBoards.Entry(r.stored.BoardID, target.Card.Number)
		if !ok {
			return write, msgCardGone
		}
		write.Number = entry.Number
		fullName = entry.FullName()
	}
	if !r.manages(fullName) {
		return write, fullName + msgNotManagedSuffix
	}

	if message := r.epic(target, &write); message != "" {
		return write, message
	}
	r.dependencies(target, &write)
	return write, ""
}

// epic sets the epic of a card on the write. An epic of the board that was
// deleted is left out with a warning: the card is recorded either way.
func (r *localRun) epic(target discussion.Draft, write *localboard.Write) string {
	if !target.IsCard() {
		return ""
	}
	ref, ok := target.EpicRef()
	if !ok {
		return ""
	}
	if ref.IsDraft() {
		epic, found := draftOf(r.drafts, ref.Draft)
		switch {
		case found && epic.Published.Done():
			link, there := r.card(epic.Published.Number)
			if !there {
				write.Warnings = append(write.Warnings, "#"+strconv.Itoa(epic.Published.Number)+
					msgNoLongerOnBoard+msgEpicLeftOut)
				return ""
			}
			write.Parent = &link
		case found && r.inRun[epic.ID]:
			write.Parent = &localboard.Link{Draft: epic.ID}
		default:
			return msgEpicNotPublished
		}
		return ""
	}
	link, ok := r.card(ref.Number)
	if !ok {
		write.Warnings = append(write.Warnings, "#"+strconv.Itoa(ref.Number)+msgNoLongerOnBoard+msgEpicLeftOut)
		return ""
	}
	write.Parent = &link
	return ""
}

// dependencies sets what a card can only start after: the ones not recorded
// yet, each linked or dropped with its reason.
func (r *localRun) dependencies(target discussion.Draft, write *localboard.Write) {
	for i, dependency := range target.Dependencies {
		if dependency.Linked || dependency.Dropped != discussion.DropNone {
			continue
		}
		if dependency.IsDraft() {
			r.draftDependency(target, i, write)
			continue
		}
		link, ok := r.card(dependency.Number)
		if !ok {
			write.Drops = append(write.Drops, localboard.Drop{
				Position: i, Drop: discussion.DropUnavailable, Detail: detailCardDeleted,
			})
			write.Warnings = append(write.Warnings, "#"+strconv.Itoa(dependency.Number)+
				msgNoLongerOnBoard+msgDependencyLeftOut)
			continue
		}
		link.Position = i
		write.Dependencies = append(write.Dependencies, link)
	}
}

// draftDependency is the dependency of a card on another draft of the
// discussion.
func (r *localRun) draftDependency(target discussion.Draft, i int, write *localboard.Write) {
	dependency := target.Dependencies[i]
	on, found := draftOf(r.drafts, dependency.Draft)
	if !found || on.Decision == discussion.DecisionDiscarded {
		write.Drops = append(write.Drops, localboard.Drop{Position: i, Drop: discussion.DropDiscarded})
		return
	}
	switch {
	case on.Published.Done():
		link, ok := r.card(on.Published.Number)
		if !ok {
			write.Drops = append(write.Drops, localboard.Drop{
				Position: i, Drop: discussion.DropUnavailable, Detail: detailCardDeleted,
			})
			write.Warnings = append(write.Warnings, "#"+strconv.Itoa(on.Published.Number)+
				msgNoLongerOnBoard+msgDependencyLeftOut)
			return
		}
		link.Position = i
		write.Dependencies = append(write.Dependencies, link)
	case r.inRun[on.ID]:
		write.Dependencies = append(write.Dependencies, localboard.Link{Draft: on.ID, Position: i})
	default:
		write.Drops = append(write.Drops, localboard.Drop{
			Position: i, Drop: discussion.DropUnavailable, Detail: detailNotOnBoardYet,
		})
		write.Warnings = append(write.Warnings, "The draft "+titleOf(on)+
			" wasn't on the board yet, so the dependency was left out.")
	}
}

// card is a link to the card of number when the board has it.
func (r *localRun) card(number int) (localboard.Link, bool) {
	if _, ok := r.service.localBoards.Entry(r.stored.BoardID, number); !ok {
		return localboard.Link{}, false
	}
	return localboard.Link{Number: number}, true
}

// manages reports whether the board still answers for the repository.
func (r *localRun) manages(fullName string) bool {
	return slices.ContainsFunc(r.managed, func(managed string) bool {
		return strings.EqualFold(managed, fullName)
	})
}

// keepImages copies into the images of the board the files the bodies of the
// targets reference that only the discussion has. What the board has already
// is there.
func (s *Service) keepImages(stored discussion.Discussion, targets []discussion.Draft) error {
	var files []string
	for _, target := range targets {
		for _, img := range discussion.BodyImages(target.Body) {
			if !img.Local || img.Image.ID == "" {
				continue
			}
			path := images.Path(stored.ArtifactsDir, img.Image)
			if _, err := os.Stat(path); err != nil {
				if errors.Is(err, os.ErrNotExist) {
					continue
				}
				return err
			}
			files = appendOnce(files, path)
		}
	}
	if len(files) == 0 {
		return nil
	}
	return s.localBoards.KeepImages(stored.BoardID, files)
}

// failLocal records why a recording on a local board did not happen, which is
// what the user retries from. A write that does not hold leaves the sentence in
// memory, as the failure of a publication on GitHub does.
func (s *Service) failLocal(ctx context.Context, stored discussion.Discussion, target discussion.Draft, message string) {
	s.markRound(ctx, stored.ID, target.Round)
	s.log.Error("record discussion drafts on local board failed",
		"discussion", stored.ID, "draft", target.ID, "error", message)
	if err := s.discussions.SetPublishError(ctx, stored.ID, target.ID, message); err != nil {
		s.log.Error("record discussion publish error failed", "discussion", stored.ID,
			"draft", target.ID, "error", err)
		s.keepUnrecorded(stored.ID, target.ID, unrecorded{Error: message})
	}
}

// markRound records that the round of a draft has a publication: the first
// draft of the round that reached the board or failed writes the marker, and
// the session keeps it once.
func (s *Service) markRound(ctx context.Context, id string, round int) {
	s.sessions.MarkDiscussion(ctx, sessionKey(id), &session.MarkerEntry{
		Type: session.MarkerDraftsPublished, Round: round,
	})
}
