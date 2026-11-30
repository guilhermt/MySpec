package worktree

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"

	"github.com/guilhermt/myspec/internal/git"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/task"
)

// EnsureStep returns the place of step number of a task, creating it from the
// tip of the branch of the task when the step has none. It needs the worktree
// of the task, which is where the branch it starts from is. onPhase, which may
// be nil, hears the creation. It never fetches: the place starts from what the
// task already holds.
func (s *Service) EnsureStep(
	ctx context.Context, t task.Task, repo repository.Repository, number int, onPhase func(Phase),
) (Worktree, error) {
	if onPhase == nil {
		onPhase = func(Phase) {}
	}

	registered, found := s.GetStep(t.ID, number)
	if found {
		if _, err := os.Stat(registered.Path); err == nil {
			return registered, nil
		}
	}

	taskWT, ok := s.Get(t.ID)
	if !ok {
		return Worktree{}, fmt.Errorf("%w: %s", ErrNoTaskWorktree, t.Name)
	}
	if _, err := os.Stat(taskWT.Path); err != nil {
		return Worktree{}, fmt.Errorf("%w: %s", ErrNoTaskWorktree, t.Name)
	}

	unlock := s.lockRepo(repo.Path)
	defer unlock()

	if found {
		// The folder is gone: the user deleted it by hand. The place and its
		// branch are the app's own, so it takes them back before creating again.
		if err := s.discard(ctx, registered); err != nil {
			return Worktree{}, err
		}
		s.log.Info("step worktree recreated", "task", t.Name, "step", number, "path", registered.Path)
	}

	name := StepDirName(t.Name, number)
	path := Path(s.dataDir, repo.Owner, repo.Name, name)
	// Nothing found here is reused or deleted: the app only owns what it made.
	if _, err := os.Lstat(path); err == nil {
		return Worktree{}, fmt.Errorf("%w: %s", ErrPathExists, path)
	}
	exists, err := s.branchExists(ctx, repo.Path, name)
	if err != nil {
		return Worktree{}, err
	}
	if exists {
		return Worktree{}, fmt.Errorf("%w: %s", ErrBranchExists, name)
	}

	if err = os.MkdirAll(filepath.Dir(path), dirPerm); err != nil {
		return Worktree{}, fmt.Errorf("create worktree directory: %w", err)
	}

	place := Worktree{
		TaskID:    t.ID,
		Step:      number,
		RepoPath:  taskWT.RepoPath,
		Path:      path,
		Branch:    name,
		Base:      taskWT.Branch,
		CreatedAt: s.now().UTC(),
	}
	// Registered before the command, so that a creation that fails or is
	// cancelled halfway is still the app's to clean up.
	if err = s.store.Insert(ctx, place); err != nil {
		return Worktree{}, fmt.Errorf("insert worktree %s: %w", path, err)
	}

	onPhase(PhaseCreating)
	if err = do(ctx, CommandTimeout, func(ctx context.Context) error {
		return s.git.AddWorktree(ctx, place.RepoPath, path, name, "refs/heads/"+taskWT.Branch)
	}); err != nil {
		s.rollback(place)
		return Worktree{}, err
	}

	s.remember(place)
	s.log.Info("step worktree created",
		"task", t.Name, "step", number, "path", path, "branch", name, "from", taskWT.Branch)
	return place, nil
}

// RemoveStep removes the place of step number of an item with its branch. A
// step without a place has nothing to remove.
func (s *Service) RemoveStep(ctx context.Context, itemID string, number int) error {
	place, ok := s.GetStep(itemID, number)
	if !ok {
		return nil
	}

	unlock := s.lockRepo(place.RepoPath)
	defer unlock()

	if err := s.discard(ctx, place); err != nil {
		return err
	}
	s.log.Info("step worktree removed", "task", itemID, "step", number, "path", place.Path, "branch", place.Branch)
	return nil
}

// Integrate brings the work of a place onto the branch of the task and returns
// the commit that went in. The commit of the step is the one after startCommit,
// the tip of the branch of the task when the step began. A tip that did not
// move is a fast-forward; one that did moves the commit onto it with a rebase
// in the place first. A rebase that conflicts is aborted, leaving the place as
// it was, and is reported as ErrConflict: the app never resolves a conflict. A
// place whose commit is already on the branch, because the app closed after the
// fast-forward, answers with that commit.
func (s *Service) Integrate(ctx context.Context, taskWT, place Worktree, startCommit string) (string, error) {
	unlock := s.lockRepo(taskWT.RepoPath)
	defer unlock()

	// A rebase left under way by an app that closed in the middle of it is
	// thrown away: the integration starts over from the commit of the step.
	if err := s.abortRebase(ctx, place); err != nil {
		return "", err
	}

	branch := "refs/heads/" + taskWT.Branch
	tip, err := s.revParse(ctx, taskWT.Path, branch)
	if err != nil {
		return "", err
	}
	head, err := s.revParse(ctx, place.Path, "HEAD")
	if err != nil {
		return "", err
	}

	onBranch, err := s.isAncestor(ctx, place.Path, head, tip)
	if err != nil {
		return "", err
	}
	if onBranch {
		return head, nil
	}

	rebased := false
	moved, err := s.isAncestor(ctx, place.Path, tip, head)
	if err != nil {
		return "", err
	}
	if !moved {
		if err = s.rebase(ctx, place, tip, startCommit); err != nil {
			return "", err
		}
		rebased = true
		if head, err = s.revParse(ctx, place.Path, "HEAD"); err != nil {
			return "", err
		}
	}

	if err = do(ctx, CommandTimeout, func(ctx context.Context) error {
		return s.git.MergeFastForward(ctx, taskWT.Path, head)
	}); err != nil {
		return "", err
	}

	s.log.Info("step integrated", "task", place.TaskID, "step", place.Step, "sha", head, "rebased", rebased)
	return head, nil
}

// rebase moves the commits of the place after startCommit onto tip. A rebase
// that stops on a conflict is aborted and reported as ErrConflict, and any
// other failure is aborted too when it left a rebase under way.
func (s *Service) rebase(ctx context.Context, place Worktree, tip, startCommit string) error {
	rebaseErr := do(ctx, CommandTimeout, func(ctx context.Context) error {
		return s.git.Rebase(ctx, place.Path, tip, startCommit)
	})
	if rebaseErr == nil {
		return nil
	}

	status, statusErr := ask(ctx, CommandTimeout, func(ctx context.Context) (git.Status, error) {
		return s.git.Status(ctx, place.Path)
	})
	if err := s.abortRebase(ctx, place); err != nil {
		return err
	}
	if statusErr == nil && len(status.Unmerged()) > 0 {
		return fmt.Errorf("%w: %w", ErrConflict, rebaseErr)
	}
	return rebaseErr
}

// abortRebase aborts the rebase under way in a place, if there is one.
func (s *Service) abortRebase(ctx context.Context, place Worktree) error {
	underWay, err := ask(ctx, CommandTimeout, func(ctx context.Context) (bool, error) {
		return s.git.RebaseInProgress(ctx, place.Path)
	})
	if err != nil || !underWay {
		return err
	}
	return do(ctx, CommandTimeout, func(ctx context.Context) error {
		return s.git.RebaseAbort(ctx, place.Path)
	})
}

// ApplyConflict puts a place in the state of the conflict of a step: at tip,
// the branch of the task, with the work of commit (what changed since base)
// applied on top and left uncommitted, markers and unmerged entries included,
// for the implementer to resolve. It returns the paths in conflict, sorted. No
// path means the work went onto the tip with no conflict. A patch that fails
// for another reason puts the place back at commit and returns the error.
func (s *Service) ApplyConflict(ctx context.Context, place Worktree, tip, base, commit string) ([]string, error) {
	unlock := s.lockRepo(place.RepoPath)
	defer unlock()

	if err := do(ctx, CommandTimeout, func(ctx context.Context) error {
		return s.git.ResetHardTo(ctx, place.Path, tip)
	}); err != nil {
		return nil, err
	}
	if err := do(ctx, CommandTimeout, func(ctx context.Context) error {
		return s.git.Clean(ctx, place.Path)
	}); err != nil {
		return nil, err
	}

	patch, err := os.CreateTemp("", "myspec-step-*.patch")
	if err != nil {
		return nil, fmt.Errorf("create the patch of the step: %w", err)
	}
	patchPath := patch.Name()
	defer func() { _ = os.Remove(patchPath) }()
	if err = patch.Close(); err != nil {
		return nil, fmt.Errorf("create the patch of the step: %w", err)
	}

	if err = do(ctx, CommandTimeout, func(ctx context.Context) error {
		return s.git.DiffToFile(ctx, place.Path, base, commit, patchPath)
	}); err != nil {
		return nil, err
	}

	applyErr := do(ctx, CommandTimeout, func(ctx context.Context) error {
		return s.git.ApplyThreeWay(ctx, place.Path, patchPath)
	})
	if applyErr == nil {
		return nil, nil
	}

	status, err := ask(ctx, CommandTimeout, func(ctx context.Context) (git.Status, error) {
		return s.git.Status(ctx, place.Path)
	})
	if err == nil && len(status.Unmerged()) > 0 {
		files := status.Unmerged()
		slices.Sort(files)
		return files, nil
	}

	// The patch failed without leaving a conflict to resolve: the place goes
	// back to the commit of the step, which is where the work is safe.
	if err = do(ctx, CommandTimeout, func(ctx context.Context) error {
		return s.git.ResetHardTo(ctx, place.Path, commit)
	}); err != nil {
		s.log.Warn("step worktree not restored", "task", place.TaskID, "step", place.Step, "error", err)
	}
	return nil, applyErr
}

// ConflictsLeft are the paths of files that are still in conflict in a place,
// sorted and with no repeats: the ones git has unmerged, and the ones of files
// that still hold a conflict marker.
func (s *Service) ConflictsLeft(ctx context.Context, place Worktree, files []string) ([]string, error) {
	unlock := s.lockRepo(place.RepoPath)
	defer unlock()

	status, err := ask(ctx, CommandTimeout, func(ctx context.Context) (git.Status, error) {
		return s.git.Status(ctx, place.Path)
	})
	if err != nil {
		return nil, err
	}
	marked, err := ask(ctx, CommandTimeout, func(ctx context.Context) ([]string, error) {
		return s.git.ConflictMarkers(ctx, place.Path, files)
	})
	if err != nil {
		return nil, err
	}

	left := append(status.Unmerged(), marked...)
	slices.Sort(left)
	return slices.Compact(left), nil
}

// Unstage takes everything out of the index of a place and ends the state of a
// conflict, keeping the files as they are.
func (s *Service) Unstage(ctx context.Context, place Worktree) error {
	unlock := s.lockRepo(place.RepoPath)
	defer unlock()

	return do(ctx, CommandTimeout, func(ctx context.Context) error {
		return s.git.Unstage(ctx, place.Path)
	})
}

// revParse is the commit a revision names, in the repository of dir.
func (s *Service) revParse(ctx context.Context, dir, rev string) (string, error) {
	return ask(ctx, CommandTimeout, func(ctx context.Context) (string, error) {
		return s.git.RevParse(ctx, dir, rev)
	})
}

// isAncestor reports whether commit is part of ref, in the repository of dir.
func (s *Service) isAncestor(ctx context.Context, dir, commit, ref string) (bool, error) {
	return ask(ctx, CommandTimeout, func(ctx context.Context) (bool, error) {
		return s.git.IsAncestor(ctx, dir, commit, ref)
	})
}
