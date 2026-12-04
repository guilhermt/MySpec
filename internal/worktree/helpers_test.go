package worktree_test

import (
	"context"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/guilhermt/myspec/internal/git"
	"github.com/guilhermt/myspec/internal/git/gittest"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/task"
	"github.com/guilhermt/myspec/internal/worktree"
)

// taskName is the name every fixture task carries, and so the name of the
// branch and of the worktree folder.
const taskName = "login-screen"

// memStore is the registry of worktrees in memory.
type memStore struct {
	mu    sync.Mutex
	items []worktree.Worktree
}

func (m *memStore) ListByTasks(_ context.Context, taskIDs []string) ([]worktree.Worktree, error) {
	m.mu.Lock()
	defer m.mu.Unlock()

	var list []worktree.Worktree
	for _, wt := range m.items {
		if slices.Contains(taskIDs, wt.TaskID) {
			list = append(list, wt)
		}
	}
	return list, nil
}

func (m *memStore) Insert(_ context.Context, wt worktree.Worktree) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	m.items = append(m.items, wt)
	return nil
}

func (m *memStore) Delete(_ context.Context, taskID string, step int) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	m.items = slices.DeleteFunc(m.items, func(wt worktree.Worktree) bool {
		return wt.TaskID == taskID && wt.Step == step
	})
	return nil
}

// all is every worktree the store holds.
func (m *memStore) all() []worktree.Worktree {
	m.mu.Lock()
	defer m.mu.Unlock()
	return slices.Clone(m.items)
}

// gitLog is a log handler that keeps the command line of every git command
// the service runs, from the record git.Runner logs for each one.
type gitLog struct {
	mu       sync.Mutex
	commands []string
}

func (g *gitLog) Enabled(context.Context, slog.Level) bool { return true }

func (g *gitLog) Handle(_ context.Context, rec slog.Record) error {
	rec.Attrs(func(attr slog.Attr) bool {
		if args, ok := attr.Value.Any().([]string); ok && attr.Key == "args" {
			g.mu.Lock()
			g.commands = append(g.commands, strings.Join(args, " "))
			g.mu.Unlock()
			return false
		}
		return true
	})
	return nil
}

func (g *gitLog) WithAttrs([]slog.Attr) slog.Handler { return g }

func (g *gitLog) WithGroup(string) slog.Handler { return g }

// count is how many commands ran so far.
func (g *gitLog) count() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return len(g.commands)
}

// since is every command line run after the first n.
func (g *gitLog) since(n int) []string {
	g.mu.Lock()
	defer g.mu.Unlock()
	return slices.Clone(g.commands[n:])
}

// fixture is a registered repository cloned from an origin, and the service
// that owns the worktrees of its tasks.
type fixture struct {
	svc     *worktree.Service
	store   *memStore
	git     *gitLog
	dataDir string
	repo    repository.Repository
	task    task.Task
}

// newFixture builds a "dev/web" repository, whose origin has a dev branch when
// dev is true.
func newFixture(t *testing.T, dev bool) fixture {
	t.Helper()

	clone := gittest.Clone(t, gittest.Origin(t, dev), filepath.Join(t.TempDir(), "web"))
	return newFixtureOf(t, repository.Repository{ID: "repo-1", Owner: "dev", Name: "web", Path: clone})
}

// newFixtureOf builds the service over a repository already cloned.
func newFixtureOf(t *testing.T, repo repository.Repository) fixture {
	t.Helper()

	store := &memStore{}
	commands := &gitLog{}
	dataDir := t.TempDir()
	svc := worktree.New(worktree.Deps{
		Git:     git.New(git.Deps{Log: slog.New(commands), Env: gittest.Env(t)}),
		Store:   store,
		DataDir: dataDir,
	})
	return fixture{
		svc: svc, store: store, git: commands, dataDir: dataDir, repo: repo, task: newTask("task-1", taskName),
	}
}

// newTask builds a task, the only thing Ensure reads of one.
func newTask(id, name string) task.Task {
	return task.Task{ID: id, RepositoryID: "repo-1", Name: name}
}

// ensure creates the worktree of the fixture task, failing the test on error.
func (f fixture) ensure(t *testing.T) worktree.Worktree {
	t.Helper()

	wt, err := f.svc.Ensure(t.Context(), f.task, f.repo, nil)
	if err != nil {
		t.Fatalf("Ensure() = %v, want nil", err)
	}
	return wt
}

// status reads the status of a worktree, failing the test on error.
func (f fixture) status(t *testing.T, wt worktree.Worktree) git.Status {
	t.Helper()

	got, err := f.svc.Status(t.Context(), wt)
	if err != nil {
		t.Fatalf("Status() = %v, want nil", err)
	}
	return got
}

// breakOrigin points the remote of the repository at a path that is not there,
// so that any fetch from now on fails.
func (f fixture) breakOrigin(t *testing.T) {
	t.Helper()
	gittest.Run(t, f.repo.Path, "remote", "set-url", "origin", filepath.Join(t.TempDir(), "gone.git"))
}

// branchExists reports whether the repository has a local branch of that name.
func branchExists(t *testing.T, repoPath, name string) bool {
	t.Helper()
	return gittest.Run(t, repoPath, "branch", "--list", name) != ""
}

// upstreamOf is the remote the branch tracks, empty when it tracks none.
func upstreamOf(t *testing.T, repoPath, branch string) string {
	t.Helper()
	return gittest.Run(t, repoPath, "config", "--default", "", "--get", "branch."+branch+".remote")
}

// headOf is the commit the given revision points at.
func headOf(t *testing.T, dir, rev string) string {
	t.Helper()
	return gittest.Run(t, dir, "rev-parse", rev)
}

// exists reports whether a path is on disk.
func exists(t *testing.T, path string) bool {
	t.Helper()

	_, err := os.Stat(path)
	return err == nil
}

// write puts content in a file of dir, creating the directories it needs.
func write(t *testing.T, dir, name, content string) {
	t.Helper()

	path := filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		t.Fatalf("MkdirAll(%s) = %v, want nil", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatalf("WriteFile(%s) = %v, want nil", path, err)
	}
}

// read is the content of a file, failing the test when it cannot be read.
func read(t *testing.T, path string) string {
	t.Helper()

	content, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("ReadFile(%s) = %v, want nil", path, err)
	}
	return string(content)
}

// repoWithoutBase clones a repository whose origin has neither a dev nor a
// main branch.
func repoWithoutBase(t *testing.T) repository.Repository {
	t.Helper()

	dir := t.TempDir()
	origin := filepath.Join(dir, "origin.git")
	gittest.Run(t, dir, "init", "--bare", "--initial-branch=trunk", origin)

	seed := filepath.Join(dir, "seed")
	gittest.Run(t, dir, "clone", origin, seed)
	gittest.Run(t, seed, "symbolic-ref", "HEAD", "refs/heads/trunk")
	gittest.Commit(t, seed, "README.md", "# seed\n", "Initial commit")
	gittest.Run(t, seed, "push", "origin", "trunk")

	path := filepath.Join(t.TempDir(), "web")
	gittest.Run(t, dir, "clone", "--branch", "trunk", origin, path)
	return repository.Repository{ID: "repo-1", Owner: "dev", Name: "web", Path: path}
}

// The pull request every detached fixture reviews: its number and the branch
// its head is on.
const (
	prNumber = 7
	headName = "feature"
)

// pushHead puts a branch named headName on the origin of the repository, with
// a commit of its own, and returns the commit it points at.
func (f fixture) pushHead(t *testing.T, file, content string) string {
	t.Helper()

	// A second call carries on from where origin already has the branch, as a
	// new commit of a pull request does.
	start := "HEAD"
	if gittest.Run(t, f.repo.Path, "branch", "-r", "--list", "origin/"+headName) != "" {
		start = "origin/" + headName
	}
	gittest.Run(t, f.repo.Path, "checkout", "-B", headName, start)
	gittest.Commit(t, f.repo.Path, file, content, "Work on "+headName)
	gittest.Run(t, f.repo.Path, "push", "origin", headName)
	head := headOf(t, f.repo.Path, "HEAD")
	// The clone goes back to main and forgets the branch, so that only origin
	// has it, as it is for a pull request of somebody else.
	gittest.Run(t, f.repo.Path, "checkout", "main")
	gittest.Run(t, f.repo.Path, "branch", "-D", headName)
	return head
}

// ensureDetached creates the worktree of the review of the pull request,
// failing the test on error.
func (f fixture) ensureDetached(t *testing.T) worktree.Worktree {
	t.Helper()

	wt, err := f.svc.EnsureDetached(
		t.Context(), "review-1", f.repo, worktree.ReviewDirName(prNumber), headName, "main")
	if err != nil {
		t.Fatalf("EnsureDetached() = %v, want nil", err)
	}
	return wt
}

// runGit runs git in dir and returns what it printed with the error, so that a
// test can expect a command to fail.
func runGit(t *testing.T, dir string, args ...string) (string, error) {
	t.Helper()

	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = gittest.Env(t)
	out, err := cmd.CombinedOutput()
	return string(out), err
}

// pushFromElsewhere commits a file in another worktree of the same clone, at
// the head of the branch of wt on origin, and pushes it there, as the review of
// the review center does: origin/branch moves ahead of wt. It returns the
// commit pushed.
func pushFromElsewhere(t *testing.T, wt worktree.Worktree, file, content string) string {
	t.Helper()

	other := filepath.Join(t.TempDir(), "elsewhere")
	gittest.Run(t, wt.RepoPath, "worktree", "add", "--detach", other, "origin/"+wt.Branch)
	gittest.Commit(t, other, file, content, "Change "+file+" elsewhere")
	gittest.Run(t, other, "push", "origin", "HEAD:refs/heads/"+wt.Branch)
	return headOf(t, other, "HEAD")
}
