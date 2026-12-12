// Package discussionflow drives a discussion of a demand of a board, as
// reviewflow drives the review of a pull request: it starts the discussion and
// its conversation, reads the drafts the agent wrote at the end of every turn,
// notices the document, publishes on GitHub what the user approved, and
// archives or deletes the discussion at the end. What a discussion holds
// belongs to internal/discussion.
package discussionflow

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"sync"
	"time"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/gh"
	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/session"
)

// Sessions is what the discussions need from internal/session: the single
// conversation of a discussion.
type Sessions interface {
	Open(ctx context.Context, t session.TaskInfo) error
	Start(ctx context.Context, t session.TaskInfo, restarted bool) error
	Close(ctx context.Context, k session.Key) error
	MarkDiscussion(ctx context.Context, k session.Key, marker *session.MarkerEntry)
	DiscardTask(ctx context.Context, taskID string) error
	Summary(k session.Key) (session.Summary, bool)
	Exists(ctx context.Context, k session.Key) (bool, error)
	Transcript(ctx context.Context, k session.Key) (session.Transcript, error)
	SendFromApp(ctx context.Context, k session.Key, m session.AppMessage) error
	MarkDivergence(ctx context.Context, k session.Key, d divergence.Divergence)
}

// Divergences is what the discussions need from internal/divergence.
type Divergences interface {
	Get(itemID, stage string) (divergence.Divergence, bool)
	Open(ctx context.Context, d divergence.Divergence) (bool, error)
	Clear(ctx context.Context, itemID, stage string, kinds ...divergence.Kind) error
	ClearItem(ctx context.Context, itemID string) error
	Forget(itemID string)
}

// Boards is what the discussions need from internal/board: the board a
// discussion is about and the cards of its last reading.
type Boards interface {
	Get(id string) (board.Board, bool)
	Stored(id string) board.Stored
	Card(boardID, key string) (board.Card, bool)
	Refresh(id string)
}

// LocalBoards is what the discussions need from internal/localboard.
type LocalBoards interface {
	Get(id string) (localboard.Board, bool)
	Entries(boardID string) []localboard.Entry
	Entry(boardID string, number int) (localboard.Entry, bool)
	ImagesDir(boardID string) string
	KeepImages(boardID string, files []string) error
	Record(ctx context.Context, boardID, discussionID string, writes []localboard.Write) error
}

// GH is what the discussions need from internal/gh: the node ids a write needs
// and the writes themselves, the issues and the board items a publication
// creates.
type GH interface {
	LookupIssues(ctx context.Context, refs []gh.IssueRef) (map[gh.IssueRef]gh.IssueNode, error)
	LookupRepositories(ctx context.Context, repos []string) (map[string]string, error)
	CreateIssue(ctx context.Context, repositoryID, title, body string) (gh.IssueNode, error)
	UpdateIssue(ctx context.Context, issueID, title, body string) error
	AddProjectItem(ctx context.Context, projectID, contentID string) (string, error)
	SetProjectSingleSelect(ctx context.Context, projectID, itemID, fieldID, optionID string) error
	AddSubIssue(ctx context.Context, parentID, subIssueID string) error
	AddBlockedBy(ctx context.Context, issueID, blockingIssueID string) error
	Version(ctx context.Context) (gh.Version, error)
	CreateIssueAttached(ctx context.Context, dir, repo, title, body string, files []string) (string, error)
	EditIssueAttached(ctx context.Context, dir, repo string, number int, title, body string, files []string) error
	IssueBody(ctx context.Context, issueID string) (string, error)
}

// Deps are what Service needs from the outside.
type Deps struct {
	Discussions  *discussion.Service
	Divergences  Divergences
	Sessions     Sessions
	Boards       Boards
	LocalBoards  LocalBoards
	Repositories *repository.Service
	GH           GH
	Log          *slog.Logger
	Now          func() time.Time // defaults to time.Now
	// OnChange says that what the app only keeps in memory about a discussion
	// changed; it may be nil.
	OnChange func(id string)
}

// evaluateTimeout bounds the database and disk work of an evaluation, which
// runs on a goroutine of the discussion.
const evaluateTimeout = 10 * time.Second

// The ways the flow of a discussion refuses what it was asked for.
var (
	ErrPublishing    = errors.New("discussionflow: wait for the publication to finish")
	ErrCannotArchive = errors.New("discussionflow: the discussion can't be archived")
	ErrNoReading     = errors.New("discussionflow: the board hasn't been read yet")

	// ErrLocalCardRef is an issue typed where a card of a local board goes.
	ErrLocalCardRef = errors.New("Type a card of this board as #N.") //nolint:staticcheck,revive // the interface shows the sentence as it is
	// ErrIssueRef is a #N typed where an issue of a GitHub board goes.
	ErrIssueRef = errors.New("Type the issue as owner/name#N.") //nolint:staticcheck,revive // see ErrLocalCardRef
	// ErrUnknownLocalCard is a #N that is no card of the local board; the
	// error that carries the number is an *UnknownLocalCardError.
	ErrUnknownLocalCard = errors.New("that card isn't on this board")
)

// UnknownLocalCardError is a #N typed for a card the local board doesn't have.
// It is ErrUnknownLocalCard and says which card.
type UnknownLocalCardError struct{ Number int }

func (e *UnknownLocalCardError) Error() string { return e.Message() }

// Is makes the error an ErrUnknownLocalCard.
func (e *UnknownLocalCardError) Is(target error) bool { return target == ErrUnknownLocalCard }

// Message is the sentence the user reads.
func (e *UnknownLocalCardError) Message() string {
	return "#" + strconv.Itoa(e.Number) + " isn't a card of this board."
}

// UndoneError is a start whose session did not begin, with the discussion
// deleted again: nothing of it is left.
type UndoneError struct{ Err error }

func (e *UndoneError) Error() string { return e.Err.Error() }
func (e *UndoneError) Unwrap() error { return e.Err }

// Service is the state machine of every discussion of the product.
type Service struct {
	discussions  *discussion.Service
	divergences  Divergences
	sessions     Sessions
	boards       Boards
	localBoards  LocalBoards
	repositories *repository.Service
	gh           GH
	log          *slog.Logger
	now          func() time.Time
	onChange     func(id string)

	mu     sync.Mutex
	locks  map[string]*discussionLock // by discussion id
	closed bool
}

// discussionLock serializes the work on one discussion and coalesces its
// pending checks. What it keeps beyond that lives only in memory: the next
// evaluation settles it.
type discussionLock struct {
	mu     sync.Mutex
	queued bool
	// unreadable is why the drafts artifact could not be read; "" when the
	// last reading of it worked.
	unreadable string
	// publishing says a run that writes on GitHub is under way, and running
	// are the drafts of it.
	publishing bool
	running    map[string]bool
	// unrecorded are the publications no write of the app could hold, by draft
	// id: what the state answers with until a retry writes them down.
	unrecorded map[string]unrecorded
	// stale says a local board holds drafts the cache of the discussion does
	// not show as recorded, because reading them back failed: no run starts
	// until a reading works, or it would record them again.
	stale bool
}

// unrecorded is what GitHub did for one draft and the store could not keep:
// the publication as the run left it and the sentence the user reads about it.
// It lives only in memory, so a restart before the retry loses it.
type unrecorded struct {
	Published discussion.Publication
	Error     string
}

// New builds a Service from deps.
func New(deps Deps) *Service {
	s := &Service{
		discussions:  deps.Discussions,
		divergences:  deps.Divergences,
		sessions:     deps.Sessions,
		boards:       deps.Boards,
		localBoards:  deps.LocalBoards,
		repositories: deps.Repositories,
		gh:           deps.GH,
		log:          deps.Log,
		now:          deps.Now,
		onChange:     deps.OnChange,
		locks:        map[string]*discussionLock{},
	}
	if s.log == nil {
		s.log = slog.New(slog.DiscardHandler)
	}
	if s.now == nil {
		s.now = time.Now
	}
	return s
}

// Check asks for an evaluation of a discussion and returns at once. The app
// calls it with the id of whatever item a session spoke about, so an id that is
// no discussion of its own does nothing.
func (s *Service) Check(id string) {
	if _, ok := s.discussions.Get(id); !ok {
		return
	}
	l := s.lockOf(id)

	s.mu.Lock()
	defer s.mu.Unlock()

	if s.closed || l.queued {
		return
	}
	l.queued = true
	go s.run(id, l)
}

// run evaluates a discussion, one evaluation at a time per discussion.
func (s *Service) run(id string, l *discussionLock) {
	l.mu.Lock()
	defer l.mu.Unlock()

	s.mu.Lock()
	l.queued = false
	s.mu.Unlock()

	ctx, cancel := context.WithTimeout(context.Background(), evaluateTimeout)
	defer cancel()

	s.evaluate(ctx, id)
}

// Close stops the flow from evaluating anything else. The evaluations under
// way end on their own.
func (s *Service) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.closed = true
}

// isClosed reports whether the flow was closed.
func (s *Service) isClosed() bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.closed
}

// lockOf is the lock of a discussion, created on the first call for it.
func (s *Service) lockOf(id string) *discussionLock {
	s.mu.Lock()
	defer s.mu.Unlock()

	l, ok := s.locks[id]
	if !ok {
		l = &discussionLock{unrecorded: map[string]unrecorded{}}
		s.locks[id] = l
	}
	return l
}

// forget drops the lock of a discussion that left the list.
func (s *Service) forget(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	delete(s.locks, id)
}

// notify says that something the app keeps about a discussion changed.
func (s *Service) notify(id string) {
	if s.onChange != nil {
		s.onChange(id)
	}
}

// sessionKey is the conversation of a discussion, the only one it has.
func sessionKey(id string) session.Key {
	return session.Key{TaskID: id, Stage: session.DiscussionStage}
}
