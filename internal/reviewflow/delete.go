package reviewflow

import (
	"context"
	"fmt"

	"github.com/guilhermt/myspec/internal/review"

	"github.com/guilhermt/myspec/internal/prreview"
)

// Leftover is what deleting a review left on disk: a worktree git would not
// remove, with what git said, whether git still lists it, and the clone it
// belongs to.
type Leftover struct {
	RepoPath     string // the clone of the repository of the review
	WorktreePath string // "" when everything went
	Error        string // what git said
	Registered   bool   // git still lists the folder as a worktree it can remove
	Locked       bool   // the worktree git lists is locked: only --force twice removes it
}

// Delete removes a review for good, active or in the history: its
// conversation, its worktree and its reports go. What was already published on
// GitHub stays there, and the pull request goes back to being one the user can
// review again.
func (s *Service) Delete(ctx context.Context, id string) (Leftover, error) {
	stored, ok := s.reviews.Lookup(id)
	if !ok {
		return Leftover{}, fmt.Errorf("delete review %s: %w", id, prreview.ErrNotFound)
	}

	l := s.lockOf(id)
	l.mu.Lock()
	defer l.mu.Unlock()

	// The conversation runs inside the worktree, so it stops first.
	if err := s.sessions.DiscardTask(ctx, id); err != nil {
		return Leftover{}, fmt.Errorf("delete review %s: %w", id, err)
	}
	s.watch.Forget(review.ItemKey(id))

	var left Leftover
	if wt, found := s.worktrees.Get(id); found {
		if err := s.worktrees.Remove(ctx, id); err != nil {
			// A folder git could not remove never keeps the review: the user
			// is told where it is instead.
			s.log.Warn("remove review worktree failed", "review", id, "path", wt.Path, "error", err)
			left.RepoPath, left.WorktreePath, left.Error = wt.RepoPath, wt.Path, err.Error()
			listed := s.worktrees.Registration(ctx, wt.RepoPath, wt.Path)
			left.Registered, left.Locked = listed.Registered, listed.Locked
		}
	}
	if err := s.reviews.Delete(ctx, id); err != nil {
		return Leftover{}, err
	}
	// The row went with the review by cascade.
	s.divergences.Forget(id)

	s.mu.Lock()
	delete(s.locks, id)
	s.mu.Unlock()

	s.log.Info("review deleted", "review", id, "number", stored.Number)
	s.notify(id)
	return left, nil
}
