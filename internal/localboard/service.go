package localboard

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/task"
)

// imagesFolder is the folder of a local board under the data folder.
const imagesFolder = "local-boards"

// Store persists the local boards, their cards and the dependencies between
// them.
type Store interface {
	// ListLocalBoards returns the boards with their repositories, by title
	// ignoring case, then id.
	ListLocalBoards(ctx context.Context) ([]Board, error)
	// ListLocalCards returns the cards of every board, with their dependencies.
	ListLocalCards(ctx context.Context) ([]Card, error)
	// InsertLocalBoard stores a board with its repositories.
	InsertLocalBoard(ctx context.Context, b Board) error
	// UpdateLocalBoard stores the title and replaces the repositories. The
	// deploy marks of the repositories that leave the board go with them
	// (pruneLocalDeploys).
	UpdateLocalBoard(ctx context.Context, b Board) error
	// DeleteLocalBoard removes the board, its cards, its New discussion drafts
	// and its deploy marks, and the environments no other board marks
	// (pruneLocalDeploys).
	DeleteLocalBoard(ctx context.Context, id string) error
	// AddLocalBoardRepository registers the repository of link when it has no
	// id, then adds it to the board. It returns the id of the repository.
	AddLocalBoardRepository(ctx context.Context, boardID string, link board.Link) (string, error)
	// SetLocalCardStatuses stores the status of each card, by number.
	SetLocalCardStatuses(ctx context.Context, boardID string, statuses map[int]Status) error
	// DeleteLocalCard removes the card and takes it out of its children and of
	// the dependencies.
	DeleteLocalCard(ctx context.Context, boardID string, number int) error
	// RecordLocalCards writes what a discussion records, all or nothing.
	RecordLocalCards(ctx context.Context, boardID, discussionID string, writes []Write) error
}

// Repositories is what the service needs of the registered repositories.
type Repositories interface {
	List() []repository.Repository
	Sync(ctx context.Context) error
}

// Deps are what Service needs from the outside.
type Deps struct {
	Store        Store
	Repositories Repositories
	GitHubTitles func() []string // the titles of the boards of GitHub, for a unique name; may be nil
	DataDir      string
	Log          *slog.Logger
	Now          func() time.Time // defaults to time.Now
	NewID        func() string    // defaults to uuid.NewString
	OnChange     func()           // after any change; may be nil
	// OnCards hands the cards of a board, as the active tasks keep them, after
	// any change to them: a recording, a reconciliation, a deletion; may be nil.
	OnCards  func(boardID string, entries []Entry)
	OnRemove func(boardID string) // after a board is removed; may be nil
	// OnLinks runs after a write that changes the repositories of a board, for
	// the deploys to follow; may be nil.
	OnLinks func(ctx context.Context) error
}

// SaveParams is what the user chose for a local board.
type SaveParams struct {
	Title         string
	RepositoryIDs []string
}

// Removal is what removing a board takes with it.
type Removal struct {
	Cards int
}

// Write is one draft a discussion records on a local board.
type Write struct {
	DraftID      string
	Number       int    // update: the card it rewrites; 0 records a new card
	Epic         bool   // an epic draft
	Owner, Name  string // the repository; ignored in an update
	Title, Body  string
	Parent       *Link    // the epic; nil leaves it as it is
	Dependencies []Link   // the ones added, in order; the card keeps the ones it has
	Drops        []Drop   // the dependencies of the draft left out, by position
	Warnings     []string // appended to the warnings of the draft
}

// Link is a card of the board, by number, or a draft recorded in the same
// call, by id. Exactly one of Number and Draft is set.
type Link struct {
	Number int
	Draft  string
	// Position is where the dependency stands among the dependencies of its
	// draft; unused in a Parent.
	Position int
}

// Drop is a dependency of a draft left out of the recording.
type Drop struct {
	Position int
	Drop     discussion.Drop
	Detail   string
}

// Service owns the local boards and their cards.
type Service struct {
	store        Store
	repositories Repositories
	githubTitles func() []string
	dataDir      string
	log          *slog.Logger
	now          func() time.Time
	newID        func() string
	onChange     func()
	onCards      func(boardID string, entries []Entry)
	onRemove     func(boardID string)
	onLinks      func(ctx context.Context) error

	// writeMu serialises every write, so a reload never replaces the cache
	// with a reading that predates a change another write made. It is taken
	// before mu.
	writeMu sync.Mutex

	mu     sync.Mutex
	boards []Board           // by title ignoring case, then id
	cards  map[string][]Card // by board id, by number
}

// New builds a Service from deps.
func New(deps Deps) *Service {
	log := deps.Log
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	now := deps.Now
	if now == nil {
		now = time.Now
	}
	newID := deps.NewID
	if newID == nil {
		newID = uuid.NewString
	}
	return &Service{
		store:        deps.Store,
		repositories: deps.Repositories,
		githubTitles: deps.GitHubTitles,
		dataDir:      deps.DataDir,
		log:          log,
		now:          now,
		newID:        newID,
		onChange:     deps.OnChange,
		onCards:      deps.OnCards,
		onRemove:     deps.OnRemove,
		onLinks:      deps.OnLinks,
		cards:        map[string][]Card{},
	}
}

// Load reads the boards and their cards. It does not call OnChange.
func (s *Service) Load(ctx context.Context) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	return s.reload(ctx)
}

// reload replaces the cache with what the store has.
func (s *Service) reload(ctx context.Context) error {
	boards, err := s.store.ListLocalBoards(ctx)
	if err != nil {
		return fmt.Errorf("list local boards: %w", err)
	}
	cards, err := s.store.ListLocalCards(ctx)
	if err != nil {
		return fmt.Errorf("list local cards: %w", err)
	}
	for i := range boards {
		if boards[i].RepositoryIDs == nil {
			boards[i].RepositoryIDs = []string{}
		}
	}
	slices.SortStableFunc(boards, compare)
	byBoard := map[string][]Card{}
	for _, c := range cards {
		byBoard[c.BoardID] = append(byBoard[c.BoardID], c)
	}

	s.mu.Lock()
	s.boards, s.cards = boards, byBoard
	s.mu.Unlock()
	return nil
}

// compare orders boards by title ignoring case and accents, then id.
func compare(a, b Board) int {
	if c := cmp.Compare(board.Fold(a.Title), board.Fold(b.Title)); c != 0 {
		return c
	}
	return cmp.Compare(a.ID, b.ID)
}

// List is a copy of the boards, by title.
func (s *Service) List() []Board {
	s.mu.Lock()
	defer s.mu.Unlock()

	return slices.Clone(s.boards)
}

// Get is the board of id.
func (s *Service) Get(id string) (Board, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	i := s.index(id)
	if i < 0 {
		return Board{}, false
	}
	return s.boards[i], true
}

// Has reports whether the board of id exists.
func (s *Service) Has(id string) bool {
	_, ok := s.Get(id)
	return ok
}

// Entries is the view of the cards of the board of boardID, by number.
func (s *Service) Entries(boardID string) []Entry {
	s.mu.Lock()
	cards := s.cards[boardID]
	s.mu.Unlock()

	return View(cards)
}

// Entry is the card of number on the board of boardID.
func (s *Service) Entry(boardID string, number int) (Entry, bool) {
	return find(s.Entries(boardID), number)
}

// Manages reports whether the board of boardID manages the repository.
func (s *Service) Manages(boardID, repositoryID string) bool {
	b, ok := s.Get(boardID)
	return ok && slices.Contains(b.RepositoryIDs, repositoryID)
}

// HasRepository reports whether any local board manages the repository.
func (s *Service) HasRepository(repositoryID string) bool {
	return len(s.BoardsOf(repositoryID)) > 0
}

// BoardsOf is the ids of the local boards that manage the repository, by title.
func (s *Service) BoardsOf(repositoryID string) []string {
	s.mu.Lock()
	defer s.mu.Unlock()

	ids := []string{}
	for _, b := range s.boards {
		if slices.Contains(b.RepositoryIDs, repositoryID) {
			ids = append(ids, b.ID)
		}
	}
	return ids
}

// Add creates a board with the cards it will get numbered from 1.
func (s *Service) Add(ctx context.Context, p SaveParams) (Board, error) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	title, ids, err := s.check(p, "")
	if err != nil {
		return Board{}, err
	}
	b := Board{
		ID:            s.newID(),
		Title:         title,
		RepositoryIDs: ids,
		NextNumber:    1,
		CreatedAt:     s.now(),
	}
	if err := s.store.InsertLocalBoard(ctx, b); err != nil {
		return Board{}, fmt.Errorf("insert local board %s: %w", b.Title, err)
	}

	s.mu.Lock()
	s.boards = append(s.boards, b)
	slices.SortStableFunc(s.boards, compare)
	s.mu.Unlock()

	s.log.Info("local board added", "board", b.ID, "title", b.Title)
	s.changed()
	return b, nil
}

// Update replaces the title and the repositories of a board. Its cards stay.
func (s *Service) Update(ctx context.Context, id string, p SaveParams) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	current, ok := s.Get(id)
	if !ok {
		return fmt.Errorf("update local board %s: %w", id, ErrNotFound)
	}
	title, ids, err := s.check(p, id)
	if err != nil {
		return err
	}
	current.Title, current.RepositoryIDs = title, ids
	if err := s.store.UpdateLocalBoard(ctx, current); err != nil {
		return fmt.Errorf("update local board %s: %w", current.Title, err)
	}

	s.mu.Lock()
	if i := s.index(id); i >= 0 {
		s.boards[i] = current
		slices.SortStableFunc(s.boards, compare)
	}
	s.mu.Unlock()

	if err := s.syncDeploys(ctx); err != nil {
		return err
	}
	s.changed()
	return nil
}

// syncDeploys tells whoever keeps data per repository that the links changed.
func (s *Service) syncDeploys(ctx context.Context) error {
	if s.onLinks == nil {
		return nil
	}
	if err := s.onLinks(ctx); err != nil {
		return fmt.Errorf("sync deploys: %w", err)
	}
	return nil
}

// check is the title and the repositories of p, trimmed, or the refusal.
// except is the board being edited, which may keep its own title.
func (s *Service) check(p SaveParams, except string) (string, []string, error) {
	title := strings.TrimSpace(p.Title)
	switch {
	case title == "":
		return "", nil, &Refusal{Reason: RefusalNameEmpty}
	case utf8.RuneCountInString(title) > NameMaxLen:
		return "", nil, &Refusal{Reason: RefusalNameTooLong}
	case s.titleTaken(title, except):
		return "", nil, &Refusal{Reason: RefusalNameTaken, Title: title}
	case len(p.RepositoryIDs) == 0:
		return "", nil, &Refusal{Reason: RefusalNoRepositories}
	}
	known := map[string]bool{}
	for _, r := range s.repositories.List() {
		known[r.ID] = true
	}
	for _, id := range p.RepositoryIDs {
		if !known[id] {
			return "", nil, &Refusal{Reason: RefusalUnknownRepository}
		}
	}
	ids := slices.Clone(p.RepositoryIDs)
	slices.Sort(ids)
	return title, slices.Compact(ids), nil
}

// titleTaken reports whether another board, local or of GitHub, has the title.
func (s *Service) titleTaken(title, except string) bool {
	folded := board.Fold(title)
	s.mu.Lock()
	for _, b := range s.boards {
		if b.ID != except && board.Fold(b.Title) == folded {
			s.mu.Unlock()
			return true
		}
	}
	s.mu.Unlock()

	if s.githubTitles == nil {
		return false
	}
	for _, t := range s.githubTitles() {
		if board.Fold(t) == folded {
			return true
		}
	}
	return false
}

// RemovalPreview is what removing the board of id takes with it.
func (s *Service) RemovalPreview(id string) (Removal, error) {
	if !s.Has(id) {
		return Removal{}, fmt.Errorf("preview removal of local board %s: %w", id, ErrNotFound)
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	return Removal{Cards: len(s.cards[id])}, nil
}

// Remove deletes the board, its cards and its images.
func (s *Service) Remove(ctx context.Context, id string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	b, ok := s.Get(id)
	if !ok {
		return fmt.Errorf("remove local board %s: %w", id, ErrNotFound)
	}
	if err := s.store.DeleteLocalBoard(ctx, id); err != nil {
		return fmt.Errorf("delete local board %s: %w", b.Title, err)
	}
	if err := os.RemoveAll(s.ImagesDir(id)); err != nil {
		s.log.Warn("local board images not removed", "board", id, "err", err)
	}

	s.mu.Lock()
	if i := s.index(id); i >= 0 {
		s.boards = slices.Delete(s.boards, i, i+1)
	}
	delete(s.cards, id)
	s.mu.Unlock()

	if err := s.syncDeploys(ctx); err != nil {
		return err
	}
	s.log.Info("local board removed", "board", id, "title", b.Title)
	if s.onRemove != nil {
		s.onRemove(id)
	}
	s.changed()
	return nil
}

// AddRepository makes the board manage the repository of link, registering it
// first when it is new.
func (s *Service) AddRepository(ctx context.Context, boardID string, link board.Link) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	if !s.Has(boardID) {
		return fmt.Errorf("add repository to local board %s: %w", boardID, ErrNotFound)
	}
	id, err := s.store.AddLocalBoardRepository(ctx, boardID, link)
	if err != nil {
		return fmt.Errorf("add repository to local board %s: %w", boardID, err)
	}
	if link.RepositoryID == "" {
		if err := s.repositories.Sync(ctx); err != nil {
			return fmt.Errorf("sync repositories: %w", err)
		}
	}

	s.mu.Lock()
	if i := s.index(boardID); i >= 0 && !slices.Contains(s.boards[i].RepositoryIDs, id) {
		ids := append(slices.Clone(s.boards[i].RepositoryIDs), id)
		slices.Sort(ids)
		s.boards[i].RepositoryIDs = ids
	}
	s.mu.Unlock()

	s.changed()
	return nil
}

// ForgetRepository takes a repository that left MySpec off the boards in
// memory. The database already did it by cascade.
func (s *Service) ForgetRepository(repositoryID string) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	s.mu.Lock()
	for i := range s.boards {
		s.boards[i].RepositoryIDs = slices.DeleteFunc(slices.Clone(s.boards[i].RepositoryIDs),
			func(id string) bool { return id == repositoryID })
	}
	s.mu.Unlock()

	s.changed()
}

// DeleteCard removes the card. Whether it may be removed is the caller's to
// decide: it knows the tasks and the discussions that use the card.
func (s *Service) DeleteCard(ctx context.Context, boardID string, number int) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	if _, ok := s.Entry(boardID, number); !ok {
		return fmt.Errorf("delete card #%d of local board %s: %w", number, boardID, ErrCardNotFound)
	}
	if err := s.store.DeleteLocalCard(ctx, boardID, number); err != nil {
		return fmt.Errorf("delete card #%d of local board %s: %w", number, boardID, err)
	}
	return s.afterCards(ctx, boardID)
}

// Reconcile stores, for every card, the status its tasks lead to. work is
// what the tasks did, by card key.
func (s *Service) Reconcile(ctx context.Context, work map[string]task.CardWork) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	s.mu.Lock()
	cards := make(map[string][]Card, len(s.cards))
	for id, list := range s.cards {
		cards[id] = list
	}
	s.mu.Unlock()

	var changed []string
	for boardID, list := range cards {
		statuses := map[int]Status{}
		for _, c := range list {
			if next := Next(c.Status, work[c.Key()]); next != c.Status {
				statuses[c.Number] = next
			}
		}
		if len(statuses) == 0 {
			continue
		}
		if err := s.store.SetLocalCardStatuses(ctx, boardID, statuses); err != nil {
			return fmt.Errorf("set statuses of local board %s: %w", boardID, err)
		}
		changed = append(changed, boardID)
	}
	if len(changed) == 0 {
		return nil
	}
	if err := s.reload(ctx); err != nil {
		return err
	}
	for _, boardID := range changed {
		s.cardsChanged(boardID)
	}
	s.changed()
	return nil
}

// Record writes what a discussion recorded on the board, all or nothing.
func (s *Service) Record(ctx context.Context, boardID, discussionID string, writes []Write) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()

	if err := s.store.RecordLocalCards(ctx, boardID, discussionID, writes); err != nil {
		return fmt.Errorf("record cards on local board %s: %w", boardID, err)
	}
	return s.afterCards(ctx, boardID)
}

// afterCards reads the store back after the cards of a board changed, and tells
// whoever follows them.
func (s *Service) afterCards(ctx context.Context, boardID string) error {
	if err := s.reload(ctx); err != nil {
		return err
	}
	s.cardsChanged(boardID)
	s.changed()
	return nil
}

// cardsChanged hands the cards of the board to OnCards.
func (s *Service) cardsChanged(boardID string) {
	if s.onCards != nil {
		s.onCards(boardID, s.Entries(boardID))
	}
}

// ImagesDir is the folder with the images of the cards of a board.
func (s *Service) ImagesDir(boardID string) string {
	return filepath.Join(s.dataDir, imagesFolder, boardID, images.DirName)
}

// KeepImages copies each file (an absolute path) into the images of the board,
// unless one of the same name is already there.
func (s *Service) KeepImages(boardID string, files []string) error {
	dir := s.ImagesDir(boardID)
	for _, file := range files {
		if err := keepImage(dir, file); err != nil {
			return fmt.Errorf("keep image %s on local board %s: %w", filepath.Base(file), boardID, err)
		}
	}
	return nil
}

// keepImage copies file into dir under its own name, through a temporary file
// so that a reader never sees half of it.
func keepImage(dir, file string) error {
	dest := filepath.Join(dir, filepath.Base(file))
	if _, err := os.Stat(dest); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	data, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".keep-*")
	if err != nil {
		return err
	}
	_, err = tmp.Write(data)
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		err = os.Chmod(tmp.Name(), 0o600)
	}
	if err == nil {
		err = os.Rename(tmp.Name(), dest)
	}
	if err != nil {
		_ = os.Remove(tmp.Name())
	}
	return err
}

// ImageData is the bytes of an image of the board. A file that isn't named
// <uuid>.<png|jpg|gif|webp> is refused.
func (s *Service) ImageData(boardID, file string) ([]byte, error) {
	if _, ok := images.ParseRef(images.DirName + "/" + file); !ok {
		return nil, fmt.Errorf("image %q of local board %s: not an image file name", file, boardID)
	}
	return os.ReadFile(filepath.Join(s.ImagesDir(boardID), file))
}

// index is the position of the board of id in s.boards, or -1. The caller
// holds mu.
func (s *Service) index(id string) int {
	return slices.IndexFunc(s.boards, func(b Board) bool { return b.ID == id })
}

// changed tells whoever follows the service that something changed.
func (s *Service) changed() {
	if s.onChange != nil {
		s.onChange()
	}
}
