package discussion

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/task"
)

// dirPerm keeps the artifact folders private to the user.
const dirPerm = 0o700

// filePerm keeps an artifact the app writes private to the user.
const filePerm = 0o600

// userEpicPrefix opens the id of an epic the user grouped cards into.
const userEpicPrefix = "user-epic-"

// minEpicCards is how many cards an epic needs to be worth one.
const minEpicCards = 2

// Store persists the discussions, the cards they started from and the drafts
// of each one.
type Store interface {
	ListActive(ctx context.Context) ([]Discussion, error)
	ListArchived(ctx context.Context) ([]Discussion, error)
	Insert(ctx context.Context, d Discussion) error
	Update(ctx context.Context, d Discussion) error
	UpdateArchived(ctx context.Context, id string, archivedAt, updatedAt time.Time) error
	Delete(ctx context.Context, id string) error
	Drafts(ctx context.Context, discussionID string) ([]Draft, error)
	// WriteDrafts stores the drafts of a discussion, and the discussion itself
	// when it is not nil, all or nothing.
	WriteDrafts(ctx context.Context, discussionID string, drafts []Draft, d *Discussion) error
	UpdateDraft(ctx context.Context, draft Draft) error
}

// Deps are what Service needs from the outside.
type Deps struct {
	Store    Store
	DataDir  string
	Log      *slog.Logger
	Now      func() time.Time // defaults to time.Now
	NewID    func() string    // defaults to uuid.NewString
	OnChange func()           // after any change to the list or a discussion; may be nil
	// LocalImagesDir is the folder that holds the images/ folder of a local
	// board, as the artifacts folder of a discussion holds its own: the images
	// are looked up with images.Path, which adds images/ to it. Nil treats
	// every discussion as one of a GitHub board.
	LocalImagesDir func(boardID string) string
}

// Service owns the discussions, active and archived, the drafts of each one
// and the artifact folder they are written in.
type Service struct {
	store    Store
	dataDir  string
	log      *slog.Logger
	now      func() time.Time
	newID    func() string
	onChange func()

	localImagesDir func(boardID string) string

	mu          sync.Mutex
	discussions []Discussion       // active, in creation order
	archived    []Discussion       // by archived_at, newest first
	drafts      map[string][]Draft // by discussion id, archived included, in position order
}

// New builds a Service from deps.
func New(deps Deps) *Service {
	s := &Service{
		store:          deps.Store,
		dataDir:        deps.DataDir,
		log:            deps.Log,
		now:            deps.Now,
		newID:          deps.NewID,
		onChange:       deps.OnChange,
		localImagesDir: deps.LocalImagesDir,
		drafts:         map[string][]Draft{},
	}
	if s.log == nil {
		s.log = slog.New(slog.DiscardHandler)
	}
	if s.now == nil {
		s.now = time.Now
	}
	if s.newID == nil {
		s.newID = uuid.NewString
	}
	return s
}

// Sync loads every discussion, archived ones included, with the drafts of each
// one. It does not call OnChange.
func (s *Service) Sync(ctx context.Context) error {
	active, err := s.store.ListActive(ctx)
	if err != nil {
		return fmt.Errorf("list discussions: %w", err)
	}
	archived, err := s.store.ListArchived(ctx)
	if err != nil {
		return fmt.Errorf("list archived discussions: %w", err)
	}

	// The history shows the drafts the active discussions show, so both lists
	// fill the map.
	loaded := slices.Concat(active, archived)
	drafts := make(map[string][]Draft, len(loaded))
	for _, d := range loaded {
		of, draftErr := s.store.Drafts(ctx, d.ID)
		if draftErr != nil {
			return fmt.Errorf("list drafts of discussion %s: %w", d.ID, draftErr)
		}
		drafts[d.ID] = of
	}

	s.mu.Lock()
	s.discussions, s.archived, s.drafts = active, archived, drafts
	for id, of := range s.drafts {
		s.setDrafts(id, of)
	}
	s.mu.Unlock()
	return nil
}

// setDrafts replaces the cached drafts of a discussion, marking each one as
// of a local board when the discussion is. The caller holds s.mu.
func (s *Service) setDrafts(id string, drafts []Draft) {
	local := false
	if index := indexOf(s.discussions, id); index >= 0 {
		local = s.discussions[index].Local()
	} else if index := indexOf(s.archived, id); index >= 0 {
		local = s.archived[index].Local()
	}
	for i := range drafts {
		drafts[i].Local = local
	}
	s.drafts[id] = drafts
}

// List returns copies of the active discussions in creation order.
func (s *Service) List() []Discussion {
	s.mu.Lock()
	defer s.mu.Unlock()

	return cloneAll(s.discussions)
}

// ListArchived returns copies of the archived discussions, the most recently
// archived first.
func (s *Service) ListArchived() []Discussion {
	s.mu.Lock()
	defer s.mu.Unlock()

	return cloneAll(s.archived)
}

// Get returns an active discussion by id. One in the history is not one of
// them; Lookup finds both.
func (s *Service) Get(id string) (Discussion, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if index := indexOf(s.discussions, id); index >= 0 {
		return cloneDiscussion(s.discussions[index]), true
	}
	return Discussion{}, false
}

// Lookup returns a loaded discussion by id, whether it is active or in the
// history.
func (s *Service) Lookup(id string) (Discussion, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if index := indexOf(s.discussions, id); index >= 0 {
		return cloneDiscussion(s.discussions[index]), true
	}
	if index := indexOf(s.archived, id); index >= 0 {
		return cloneDiscussion(s.archived[index]), true
	}
	return Discussion{}, false
}

// Drafts returns copies of the drafts of a discussion, in position order.
func (s *Service) Drafts(id string) []Draft {
	s.mu.Lock()
	defer s.mu.Unlock()

	return cloneDrafts(s.drafts[id])
}

// CreateParams is the board and the demand a discussion starts from.
type CreateParams struct {
	BoardID        string
	BoardTitle     string
	BoardOwner     string
	BoardNumber    int
	Title          string
	Text           string
	Mode           Mode // "" for ModeRefine
	InitialContext string
	// BoardKind is BoardGitHub when empty. A local board has no BoardOwner and
	// no BoardNumber.
	BoardKind BoardKind
	Cards     []InputCard
	Images    []images.Upload // the images of the initial context, in the order they reach the agent
}

// Create validates, creates the artifact folder with the initial context in it
// and persists the discussion.
func (s *Service) Create(ctx context.Context, p CreateParams) (Discussion, error) {
	title := strings.TrimSpace(p.Title)
	if title == "" {
		return Discussion{}, fmt.Errorf("create discussion: %w", ErrEmptyTitle)
	}
	if utf8.RuneCountInString(title) > TitleMaxLen {
		return Discussion{}, fmt.Errorf("create discussion: %w", ErrTitleTooLong)
	}
	text := strings.TrimSpace(p.Text)
	if text == "" && len(p.Cards) == 0 {
		return Discussion{}, fmt.Errorf("create discussion: %w", ErrNothingToDiscuss)
	}
	kind := p.BoardKind
	if kind == "" {
		kind = BoardGitHub
	}
	mode, modeErr := ParseMode(string(p.Mode))
	if modeErr != nil {
		return Discussion{}, fmt.Errorf("create discussion: %w", modeErr)
	}
	for i, u := range p.Images {
		if _, err := images.Check(u.Data); err != nil {
			return Discussion{}, fmt.Errorf("create discussion: image %d: %w", i+1, err)
		}
	}

	now := s.now().UTC()
	d := Discussion{
		ID:             s.newID(),
		BoardID:        p.BoardID,
		BoardKind:      kind,
		BoardTitle:     p.BoardTitle,
		Title:          title,
		Text:           text,
		Mode:           mode,
		InitialContext: p.InitialContext,
		Cards:          slices.Clone(p.Cards),
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if d.Local() {
		d.ArtifactsDir = LocalArtifactsDir(s.dataDir, p.BoardID, d.ID)
	} else {
		d.ArtifactsDir = ArtifactsDir(s.dataDir, p.BoardOwner, p.BoardNumber, d.ID)
	}

	// The folder is named after the discussion, so it is ours: a failed insert
	// takes it with it.
	if err := os.MkdirAll(d.ArtifactsDir, dirPerm); err != nil {
		return Discussion{}, fmt.Errorf("create artifacts directory %s: %w", d.ArtifactsDir, err)
	}
	if err := s.writeContext(d); err != nil {
		s.remove(d.ArtifactsDir)
		return Discussion{}, err
	}
	saved, err := images.Save(d.ArtifactsDir, p.Images)
	if err != nil {
		s.remove(d.ArtifactsDir)
		return Discussion{}, err
	}
	d.InitialImages = saved
	if err := s.store.Insert(ctx, d); err != nil {
		s.remove(d.ArtifactsDir)
		return Discussion{}, err
	}

	s.mu.Lock()
	s.discussions = append(s.discussions, d)
	s.drafts[d.ID] = nil
	s.mu.Unlock()

	s.log.Info("discussion created", "discussion", d.ID, "board", d.BoardID, "cards", len(d.Cards))
	s.changed()
	return d, nil
}

// writeContext writes the file that tells the agent what is to be discussed.
func (s *Service) writeContext(d Discussion) error {
	path := d.ContextPath()
	if err := os.WriteFile(path, []byte(d.InitialContext), filePerm); err != nil {
		return fmt.Errorf("write context %s: %w", path, err)
	}
	return nil
}

// DraftImages are the images of a body of a draft of the discussion, checked
// where the discussion keeps them: its own folder and, for a discussion of a
// local board, the images folder of the board.
func (s *Service) DraftImages(d Discussion, body string) []BodyImage {
	return d.DraftImagesIn(body, s.localImagesDir)
}

// RecordDrafts reconciles the drafts of the artifact with what is stored: what
// the agent did not change keeps the edits and the decisions it had, what it
// changed is replaced, and a published draft never moves. Recorded says what
// the reading did to the drafts.
func (s *Service) RecordDrafts(ctx context.Context, id string, a Artifact) (Recorded, error) {
	d, ok := s.Get(id)
	if !ok {
		return Recorded{}, fmt.Errorf("record drafts of discussion %s: %w", id, ErrNotFound)
	}

	stored := s.Drafts(id)
	drafts, rec := reconcile(id, stored, a, d.DraftsRevision+1,
		func(body string) bool { return ImagesError(s.DraftImages(d, body)) != nil })
	for i := range drafts {
		drafts[i].Local = d.Local()
	}
	rec.Changed = !equalDrafts(stored, drafts)
	if !rec.Changed && d.DraftsRead {
		return Recorded{Round: rec.Round}, nil
	}

	d.UpdatedAt = s.now().UTC()
	d.DraftsRead = true
	// A reading that only takes what the artifact now says onto drafts the
	// user sees unchanged writes them without a revision, so the drafts the
	// last revision changed keep saying so.
	if rec.Changed && (rec.First || rec.Before != nil) {
		d.DraftsRevision++
	}
	if err := s.store.WriteDrafts(ctx, id, drafts, &d); err != nil {
		return Recorded{}, err
	}

	s.mu.Lock()
	s.setDrafts(id, drafts)
	s.mu.Unlock()
	s.save(d)

	if rec.Changed {
		s.log.Info("discussion drafts recorded", "discussion", id,
			"drafts", len(drafts), "revision", d.DraftsRevision, "round", rec.Round)
	}
	s.changed()
	return rec, nil
}

// SetDraftText records the title and the body the user left on a draft, which
// is what a publication sends.
func (s *Service) SetDraftText(ctx context.Context, id, draftID, title, body string) error {
	title, body = strings.TrimSpace(title), strings.TrimSpace(body)
	if title == "" {
		return fmt.Errorf("set text of draft %s of discussion %s: %w", draftID, id, ErrEmptyText)
	}
	disc, _ := s.Lookup(id)
	return s.editDraft(ctx, id, draftID, func(d *Draft) error {
		if body == "" && (d.Kind != KindEpic || d.Source != SourceUser) {
			return fmt.Errorf("set text of draft %s of discussion %s: %w", draftID, id, ErrEmptyText)
		}
		d.Title, d.Body = title, body
		if ImagesError(s.DraftImages(disc, body)) != nil {
			unapprove(d)
		}
		return nil
	})
}

// SetDraftRepository records the repository a new card or an epic is created
// in. An update goes to the repository of its card, and takes none.
func (s *Service) SetDraftRepository(ctx context.Context, id, draftID, owner, name string) error {
	return s.editDraft(ctx, id, draftID, func(d *Draft) error {
		if d.Kind == KindUpdate {
			return fmt.Errorf("set repository of draft %s of discussion %s: %w", draftID, id, ErrInvalidRef)
		}
		if d.Owner != owner || d.Name != name {
			unapprove(d)
		}
		d.Owner, d.Name = owner, name
		return nil
	})
}

// SetDraftModule records the module of a card; "" is a card with none.
func (s *Service) SetDraftModule(ctx context.Context, id, draftID, module string) error {
	return s.editDraft(ctx, id, draftID, func(d *Draft) error {
		if !d.IsCard() {
			return fmt.Errorf("set module of draft %s of discussion %s: %w", draftID, id, ErrInvalidRef)
		}
		d.Module = strings.TrimSpace(module)
		return nil
	})
}

// SetDraftEpic records the epic of a card: an epic draft of the discussion, an
// issue that exists, or "" for none. Moving a card takes back the approval of
// the card, of the epic it leaves and of the epic it enters, all in one write:
// the epics are no longer what the user approved.
func (s *Service) SetDraftEpic(ctx context.Context, id, draftID, value string) error {
	if _, err := s.editable(id); err != nil {
		return err
	}
	drafts := s.Drafts(id)
	i := slices.IndexFunc(drafts, func(d Draft) bool { return d.ID == draftID })
	if i < 0 {
		return fmt.Errorf("set epic of draft %s of discussion %s: %w", draftID, id, ErrDraftNotFound)
	}
	card := &drafts[i]
	if card.Published.Started() {
		return fmt.Errorf("set epic of draft %s of discussion %s: %w", draftID, id, ErrPublished)
	}
	if !card.IsCard() {
		return fmt.Errorf("set epic of draft %s of discussion %s: %w", draftID, id, ErrInvalidRef)
	}
	epic, err := s.epicValue(id, draftID, value)
	if err != nil {
		return err
	}
	if epic == card.Epic {
		return nil
	}

	for _, value := range []string{card.Epic, epic} {
		if ref, ok := ParseRef(value); ok && ref.IsDraft() {
			if j := slices.IndexFunc(drafts, func(d Draft) bool { return d.ID == ref.Draft }); j >= 0 {
				unapprove(&drafts[j])
			}
		}
	}
	card.Epic = epic
	unapprove(card)

	if err = s.store.WriteDrafts(ctx, id, drafts, nil); err != nil {
		return err
	}
	s.mu.Lock()
	s.setDrafts(id, drafts)
	s.mu.Unlock()
	s.changed()
	return nil
}

// epicValue is the epic a card is moved to, as a draft stores it: "" for none,
// the id of an epic draft of the discussion, or owner/name#number.
func (s *Service) epicValue(id, draftID, value string) (string, error) {
	if strings.TrimSpace(value) == "" {
		return "", nil
	}
	ref, ok := ParseRef(value)
	if !ok {
		return "", fmt.Errorf("set epic %q of draft %s of discussion %s: %w", value, draftID, id, ErrInvalidRef)
	}
	if ref.IsDraft() {
		epic, found := s.draft(id, ref.Draft)
		if !found || epic.Kind != KindEpic {
			return "", fmt.Errorf("set epic %s of draft %s of discussion %s: %w", ref, draftID, id, ErrNotEpic)
		}
	}
	return ref.String(), nil
}

// AddDraftDependency records that a card can only start after another card:
// one of the discussion, or an issue that exists.
func (s *Service) AddDraftDependency(ctx context.Context, id, draftID, value string) error {
	return s.editDraft(ctx, id, draftID, func(d *Draft) error {
		if !d.IsCard() {
			return fmt.Errorf("add dependency to draft %s of discussion %s: %w", draftID, id, ErrInvalidRef)
		}
		ref, ok := ParseRef(value)
		if !ok || ref.Draft == draftID {
			return fmt.Errorf("add dependency %q to draft %s of discussion %s: %w", value, draftID, id, ErrInvalidRef)
		}
		if slices.ContainsFunc(d.Dependencies, func(dep Dependency) bool { return dep.Key() == ref.Key() }) {
			return fmt.Errorf("add dependency %s to draft %s of discussion %s: %w", ref, draftID, id, ErrInvalidRef)
		}
		if ref.IsDraft() {
			on, found := s.draft(id, ref.Draft)
			if !found || !on.IsCard() {
				return fmt.Errorf("add dependency %s to draft %s of discussion %s: %w", ref, draftID, id, ErrInvalidRef)
			}
		}

		d.Dependencies = append(d.Dependencies, Dependency{Ref: ref, Original: false})
		unapprove(d)
		return nil
	})
}

// RemoveDraftDependency drops a dependency of a card. One GitHub already has
// is refused: the relation is out there.
func (s *Service) RemoveDraftDependency(ctx context.Context, id, draftID, value string) error {
	return s.editDraft(ctx, id, draftID, func(d *Draft) error {
		ref, ok := ParseRef(value)
		if !ok {
			return fmt.Errorf("remove dependency %q of draft %s of discussion %s: %w", value, draftID, id, ErrInvalidRef)
		}
		index := slices.IndexFunc(d.Dependencies, func(dep Dependency) bool { return dep.Key() == ref.Key() })
		if index < 0 {
			return fmt.Errorf("remove dependency %s of draft %s of discussion %s: %w", ref, draftID, id, ErrInvalidRef)
		}
		if d.Dependencies[index].Linked {
			return fmt.Errorf("remove dependency %s of draft %s of discussion %s: %w",
				ref, draftID, id, ErrDependencyLinked)
		}

		d.Dependencies = slices.Delete(d.Dependencies, index, index+1)
		unapprove(d)
		return nil
	})
}

// Decide records what the user decided about one draft. A draft without a
// title is not approved, and a new decision clears the failure of a draft
// nothing was written for.
func (s *Service) Decide(ctx context.Context, id, draftID string, decision Decision) error {
	decided, err := ParseDecision(string(decision))
	if err != nil {
		return err
	}
	disc, _ := s.Lookup(id)
	return s.editDraft(ctx, id, draftID, func(d *Draft) error {
		if decided == DecisionApproved && d.Title == "" {
			return fmt.Errorf("approve draft %s of discussion %s: %w", draftID, id, ErrUntitled)
		}
		if decided == DecisionApproved {
			if err := ImagesError(s.DraftImages(disc, d.Body)); err != nil {
				return fmt.Errorf("approve draft %s of discussion %s: %w", draftID, id, err)
			}
		}
		d.Decision = decided
		d.PublishError = ""
		d.ApprovalCleared = false
		return nil
	})
}

// SaveDraftImage stores an image the user put in the body of a draft while
// editing it, in the images folder of the discussion, and answers its record.
// Nothing is written to the database: the body of the draft that references it
// is what keeps it, and the file goes with the folder of the discussion.
func (s *Service) SaveDraftImage(id, draftID string, data []byte) (images.Image, error) {
	d, err := s.editable(id)
	if err != nil {
		return images.Image{}, err
	}
	draft, ok := s.draft(id, draftID)
	if !ok {
		return images.Image{}, fmt.Errorf("save image of draft %s of discussion %s: %w", draftID, id, ErrDraftNotFound)
	}
	if draft.Published.Started() {
		return images.Image{}, fmt.Errorf("save image of draft %s of discussion %s: %w", draftID, id, ErrPublished)
	}
	if !d.Local() && len(data) > images.MaxPublishSize {
		return images.Image{}, fmt.Errorf("save image of draft %s of discussion %s: %w", draftID, id, images.ErrTooLargeToPublish)
	}
	saved, err := images.Save(d.ArtifactsDir, []images.Upload{{Image: images.Image{Origin: images.OriginUser}, Data: data}})
	if err != nil {
		return images.Image{}, fmt.Errorf("save image of draft %s of discussion %s: %w", draftID, id, err)
	}
	s.log.Info("discussion draft image saved", "discussion", id, "draft", draftID, "image", saved[0].ID)
	return saved[0], nil
}

// GroupIntoEpic creates an epic of the user over the given cards of the
// current round and points every one of them at it. The epic is written by the
// user: it has the title and the repository the user gave, and no body.
func (s *Service) GroupIntoEpic(ctx context.Context, id string, draftIDs []string, title, owner, name string) (Draft, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		return Draft{}, fmt.Errorf("group drafts of discussion %s: %w", id, ErrEpicUntitled)
	}
	if utf8.RuneCountInString(title) > EpicTitleMaxLen {
		return Draft{}, fmt.Errorf("group drafts of discussion %s: %w", id, ErrEpicTitleTooLong)
	}

	d, err := s.editable(id)
	if err != nil {
		return Draft{}, err
	}

	drafts := s.Drafts(id)
	members, err := epicMembers(id, drafts, draftIDs)
	if err != nil {
		return Draft{}, err
	}

	round := maxRound(drafts)
	epic := Draft{
		DiscussionID: d.ID,
		ID:           nextUserEpicID(drafts),
		Kind:         KindEpic,
		Source:       SourceUser,
		Owner:        owner,
		Name:         name,
		Title:        title,
		Round:        round,
		Revision:     1,
	}
	for i := range drafts {
		if members[drafts[i].ID] {
			drafts[i].Epic = epic.ID
			unapprove(&drafts[i])
		}
	}
	epic.Position = len(drafts)
	drafts = append(drafts, epic)

	if err = s.store.WriteDrafts(ctx, id, drafts, nil); err != nil {
		return Draft{}, err
	}

	s.mu.Lock()
	s.setDrafts(id, drafts)
	s.mu.Unlock()

	s.log.Info("discussion drafts grouped", "discussion", id, "draft", epic.ID, "cards", len(members))
	s.changed()
	return epic, nil
}

// epicMembers is the set of cards an epic groups, refusing what cannot be one:
// a card of another round, one that is already under an epic, discarded or
// started.
func epicMembers(id string, drafts []Draft, draftIDs []string) (map[string]bool, error) {
	round := maxRound(drafts)
	members := map[string]bool{}
	for _, draftID := range draftIDs {
		index := slices.IndexFunc(drafts, func(d Draft) bool { return d.ID == draftID })
		if index < 0 || !drafts[index].IsCard() {
			return nil, fmt.Errorf("group draft %s of discussion %s: %w", draftID, id, ErrDraftNotFound)
		}
		draft := drafts[index]
		if draft.Round != round || draft.InEpicDraft() || draft.Decision == DecisionDiscarded || draft.Published.Started() {
			return nil, fmt.Errorf("group draft %s of discussion %s: %w", draftID, id, ErrNotGroupable)
		}
		members[draftID] = true
	}
	if len(members) < minEpicCards {
		return nil, fmt.Errorf("group %d drafts of discussion %s: %w", len(members), id, ErrTooFewCards)
	}
	return members, nil
}

// nextUserEpicID is the id of the next epic of the user, which never collides
// with an id of the agent.
func nextUserEpicID(drafts []Draft) string {
	count := 0
	for _, draft := range drafts {
		if strings.HasPrefix(draft.ID, userEpicPrefix) {
			count++
		}
	}
	return userEpicPrefix + strconv.Itoa(count+1)
}

// RecordPublication records what one step of a publication did on GitHub. A
// published draft is read only to the user, never to the publication.
func (s *Service) RecordPublication(ctx context.Context, id, draftID string, mutate func(*Draft)) error {
	return s.writeDraft(ctx, id, draftID, false, func(d *Draft) error {
		mutate(d)
		return nil
	})
}

// SetPublishError records why the publication of a draft failed; "" clears it.
func (s *Service) SetPublishError(ctx context.Context, id, draftID, reason string) error {
	return s.writeDraft(ctx, id, draftID, false, func(d *Draft) error {
		d.PublishError = reason
		return nil
	})
}

// ClearPublishErrors forgets the failures of the given drafts, which is what a
// retry starts from.
func (s *Service) ClearPublishErrors(ctx context.Context, id string, draftIDs []string) error {
	if _, ok := s.Lookup(id); !ok {
		return fmt.Errorf("clear publish errors of discussion %s: %w", id, ErrNotFound)
	}

	drafts := s.Drafts(id)
	cleared := false
	for i := range drafts {
		if slices.Contains(draftIDs, drafts[i].ID) && drafts[i].PublishError != "" {
			drafts[i].PublishError = ""
			cleared = true
		}
	}
	if !cleared {
		return nil
	}

	if err := s.store.WriteDrafts(ctx, id, drafts, nil); err != nil {
		return err
	}

	s.mu.Lock()
	s.setDrafts(id, drafts)
	s.mu.Unlock()
	s.changed()
	return nil
}

// SetDraftsCorrected records whether the app already asked the agent to fix an
// unreadable drafts artifact, so that reopening the app does not ask again.
func (s *Service) SetDraftsCorrected(ctx context.Context, id string, corrected bool) error {
	d, err := s.editable(id)
	if err != nil {
		return err
	}
	if d.DraftsCorrected == corrected {
		return nil
	}

	d.DraftsCorrected = corrected
	d.UpdatedAt = s.now().UTC()
	if err = s.store.Update(ctx, d); err != nil {
		return err
	}
	s.save(d)
	s.changed()
	return nil
}

// Archive takes a discussion out of the active list and into the history.
// There is no way back.
func (s *Service) Archive(ctx context.Context, id string) (Discussion, error) {
	d, ok := s.Get(id)
	if !ok {
		return Discussion{}, fmt.Errorf("archive discussion %s: %w", id, ErrNotFound)
	}

	d.ArchivedAt = s.now().UTC()
	d.UpdatedAt = d.ArchivedAt
	if err := s.store.UpdateArchived(ctx, d.ID, d.ArchivedAt, d.UpdatedAt); err != nil {
		return Discussion{}, err
	}

	s.mu.Lock()
	if index := indexOf(s.discussions, id); index >= 0 {
		s.discussions = slices.Delete(s.discussions, index, index+1)
	}
	s.archived = slices.Insert(s.archived, 0, d)
	s.mu.Unlock()

	s.changed()
	return d, nil
}

// Delete removes the record of a discussion, active or in the history, and its
// artifact folder. The caller stops the session of the discussion first.
func (s *Service) Delete(ctx context.Context, id string) error {
	d, ok := s.Lookup(id)
	if !ok {
		return fmt.Errorf("delete discussion %s: %w", id, ErrNotFound)
	}

	if err := s.store.Delete(ctx, id); err != nil {
		return err
	}
	// The record is gone, so the folder must go too, but a folder the user has
	// open elsewhere is not worth failing the delete over.
	s.remove(d.ArtifactsDir)

	s.mu.Lock()
	if index := indexOf(s.discussions, id); index >= 0 {
		s.discussions = slices.Delete(s.discussions, index, index+1)
	}
	if index := indexOf(s.archived, id); index >= 0 {
		s.archived = slices.Delete(s.archived, index, index+1)
	}
	delete(s.drafts, id)
	s.mu.Unlock()

	s.changed()
	return nil
}

// ReadArtifact reads one file of the artifact folder of a discussion: what was
// to be discussed, or the drafts.
func (s *Service) ReadArtifact(id, name string) (string, error) {
	d, ok := s.Lookup(id)
	if !ok {
		return "", fmt.Errorf("read artifact %s of discussion %s: %w", name, id, ErrNotFound)
	}
	if name != ContextFile && name != DraftsFile {
		return "", fmt.Errorf("read artifact %s of discussion %s: %w", name, id, ErrUnknownArtifact)
	}

	path := filepath.Join(d.ArtifactsDir, name)
	content, err := os.ReadFile(path)
	if err != nil {
		return "", fmt.Errorf("read artifact %s: %w", path, err)
	}
	return string(content), nil
}

// Writer is the discussion that wrote a card: the one whose publication of
// the issue is the most recent.
type Writer struct {
	ID       string
	Title    string
	Archived bool
}

// written is a discussion that wrote a card and when its last publication of
// the issue finished.
type written struct {
	discussion Discussion
	archived   bool
	at         time.Time
}

// cardWriters is, for each card key (task.IssueKey for an issue,
// task.LocalCardKey for a card of a local board), the discussion that
// wrote it: the most recent publication of the issue wins, and a tie goes to
// the newer discussion. Active and archived discussions count; a publication
// still running counts with the zero time.
func cardWriters(active, archived []Discussion, drafts map[string][]Draft) map[string]written {
	writers := map[string]written{}
	consider := func(d Discussion, isArchived bool) {
		for _, draft := range drafts[d.ID] {
			if draft.Published.Outcome == OutcomeNone {
				continue
			}
			key := task.IssueKey(draft.Owner, draft.Name, draft.Published.Number)
			if d.Local() {
				key = task.LocalCardKey(d.BoardID, draft.Published.Number)
			}
			best, found := writers[key]
			when := draft.Published.At
			if !found || when.After(best.at) || (when.Equal(best.at) && d.CreatedAt.After(best.discussion.CreatedAt)) {
				writers[key] = written{discussion: d, archived: isArchived, at: when}
			}
		}
	}
	for _, d := range active {
		consider(d, false)
	}
	for _, d := range archived {
		consider(d, true)
	}
	return writers
}

// CardWriters is, for each card key, the discussion that wrote the card.
// It reads nothing from disk.
func (s *Service) CardWriters() map[string]Writer {
	s.mu.Lock()
	defer s.mu.Unlock()

	writers := cardWriters(s.discussions, s.archived, s.drafts)
	converted := make(map[string]Writer, len(writers))
	for key, w := range writers {
		converted[key] = Writer{ID: w.discussion.ID, Title: w.discussion.Title, Archived: w.archived}
	}
	return converted
}

// CardUseKind is how an active discussion holds a card of a local board.
type CardUseKind string

// The ways a discussion holds a card, in the order that decides which one a
// card reports.
const (
	CardUseInput     CardUseKind = "input"     // the card is an input of the discussion
	CardUseUpdate    CardUseKind = "update"    // an update draft of the card is not published yet
	CardUseReference CardUseKind = "reference" // an unpublished draft names the card as its epic or a dependency
)

var cardUseKinds = []CardUseKind{CardUseInput, CardUseUpdate, CardUseReference}

// CardUse is why a card of a local board can't be deleted: the first use of
// it by an active discussion, in this order of kinds.
type CardUse struct {
	Kind       CardUseKind
	Discussion string // the title of the discussion
}

// LocalCardUses is, for each card number of a local board, the first use of
// it by the active discussions of the board: by kind, then by discussion, the
// oldest first. A card nothing holds is not in the map.
func (s *Service) LocalCardUses(boardID string) map[int]CardUse {
	s.mu.Lock()
	defer s.mu.Unlock()

	uses := map[int]CardUse{}
	for _, kind := range cardUseKinds {
		for _, d := range s.discussions {
			if !d.Local() || d.BoardID != boardID {
				continue
			}
			for _, number := range cardNumbersHeld(d, s.drafts[d.ID], kind) {
				if _, taken := uses[number]; !taken {
					uses[number] = CardUse{Kind: kind, Discussion: d.Title}
				}
			}
		}
	}
	return uses
}

// cardNumbersHeld are the cards of a local board a discussion holds in one way.
func cardNumbersHeld(d Discussion, drafts []Draft, kind CardUseKind) []int {
	var numbers []int
	if kind == CardUseInput {
		for _, c := range d.Cards {
			numbers = append(numbers, c.Number)
		}
		return numbers
	}
	for _, draft := range drafts {
		if draft.Published.Started() || draft.Decision == DecisionDiscarded {
			continue
		}
		switch kind {
		case CardUseUpdate:
			if draft.Kind == KindUpdate && draft.Card != nil {
				numbers = append(numbers, draft.Card.Number)
			}
		case CardUseReference:
			if ref, ok := draft.EpicRef(); ok && ref.Local {
				numbers = append(numbers, ref.Number)
			}
			for _, dep := range draft.Dependencies {
				if dep.Local {
					numbers = append(numbers, dep.Number)
				}
			}
		case CardUseInput:
		}
	}
	return numbers
}

// ReloadDrafts reads the drafts of an active discussion again from the store
// and replaces the cached ones. A write that goes through the store on its own,
// like the publication on a local board, calls it afterwards.
func (s *Service) ReloadDrafts(ctx context.Context, id string) error {
	if _, ok := s.Get(id); !ok {
		return fmt.Errorf("reload drafts of discussion %s: %w", id, ErrNotFound)
	}
	drafts, err := s.store.Drafts(ctx, id)
	if err != nil {
		return fmt.Errorf("reload drafts of discussion %s: %w", id, err)
	}
	s.mu.Lock()
	s.setDrafts(id, drafts)
	s.mu.Unlock()
	s.changed()
	return nil
}

// editDraft rewrites one draft of an active discussion with what the user
// changed on it. A published draft and an archived discussion are refused.
func (s *Service) editDraft(ctx context.Context, id, draftID string, mutate func(*Draft) error) error {
	if _, err := s.editable(id); err != nil {
		return err
	}
	return s.writeDraft(ctx, id, draftID, true, mutate)
}

// writeDraft rewrites one draft of a discussion, whatever became of it: one
// reading of the draft decides the refusal and takes the change.
// refusePublished is an edit of the user, which a published draft refuses.
func (s *Service) writeDraft(ctx context.Context, id, draftID string, refusePublished bool,
	mutate func(*Draft) error,
) error {
	if _, ok := s.Lookup(id); !ok {
		return fmt.Errorf("write draft %s of discussion %s: %w", draftID, id, ErrNotFound)
	}
	draft, ok := s.draft(id, draftID)
	if !ok {
		return fmt.Errorf("write draft %s of discussion %s: %w", draftID, id, ErrDraftNotFound)
	}
	if refusePublished && draft.Published.Started() {
		return fmt.Errorf("write draft %s of discussion %s: %w", draftID, id, ErrPublished)
	}

	if err := mutate(&draft); err != nil {
		return err
	}
	if err := s.store.UpdateDraft(ctx, draft); err != nil {
		return err
	}
	s.saveDraft(draft)
	s.changed()
	return nil
}

// unapprove takes back the approval of a draft nothing was written for: a
// change of what it is published with, or of when, asks for the decision
// again. The failure goes with it, so that no draft is left undecided with a
// failure standing.
func unapprove(d *Draft) {
	if d.Decision != DecisionApproved || d.Published.Started() {
		return
	}
	d.Decision = DecisionNone
	d.PublishError = ""
}

// editable is the discussion an edit of the user may reach: one that is
// loaded and not archived.
func (s *Service) editable(id string) (Discussion, error) {
	d, ok := s.Lookup(id)
	if !ok {
		return Discussion{}, fmt.Errorf("edit discussion %s: %w", id, ErrNotFound)
	}
	if d.Archived() {
		return Discussion{}, fmt.Errorf("edit discussion %s: %w", id, ErrArchived)
	}
	return d, nil
}

// draft is a stored draft of a discussion by id.
func (s *Service) draft(id, draftID string) (Draft, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for _, draft := range s.drafts[id] {
		if draft.ID == draftID {
			return cloneDraft(draft), true
		}
	}
	return Draft{}, false
}

// save replaces a discussion in the list it is in.
func (s *Service) save(d Discussion) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if index := indexOf(s.discussions, d.ID); index >= 0 {
		s.discussions[index] = d
	}
	if index := indexOf(s.archived, d.ID); index >= 0 {
		s.archived[index] = d
	}
}

// saveDraft replaces a draft in the cache, in the place it already has.
func (s *Service) saveDraft(draft Draft) {
	s.mu.Lock()
	defer s.mu.Unlock()

	drafts := s.drafts[draft.DiscussionID]
	if index := slices.IndexFunc(drafts, func(d Draft) bool { return d.ID == draft.ID }); index >= 0 {
		drafts[index] = draft
	}
}

// remove drops an artifact folder, which is never worth failing an operation
// over.
func (s *Service) remove(path string) {
	if err := os.RemoveAll(path); err != nil {
		s.log.Warn("remove artifacts directory failed", "path", path, "error", err)
	}
}

// changed runs the OnChange callback outside the mutex.
func (s *Service) changed() {
	if s.onChange != nil {
		s.onChange()
	}
}

// indexOf is the position of a discussion in a list, -1 when it is not there.
func indexOf(discussions []Discussion, id string) int {
	return slices.IndexFunc(discussions, func(d Discussion) bool { return d.ID == id })
}

// equalDrafts reports whether two lists of drafts say the same thing.
func equalDrafts(a, b []Draft) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if !reflect.DeepEqual(a[i], b[i]) {
			return false
		}
	}
	return true
}

// cloneAll copies a list of discussions with the cards of each one.
func cloneAll(discussions []Discussion) []Discussion {
	cloned := make([]Discussion, 0, len(discussions))
	for _, d := range discussions {
		cloned = append(cloned, cloneDiscussion(d))
	}
	return cloned
}

// cloneDiscussion copies a discussion with its cards, so that a change never
// reaches what a caller holds.
func cloneDiscussion(d Discussion) Discussion {
	d.Cards = slices.Clone(d.Cards)
	d.InitialImages = slices.Clone(d.InitialImages)
	return d
}

// cloneDrafts copies the drafts and what each one carries.
func cloneDrafts(drafts []Draft) []Draft {
	cloned := make([]Draft, 0, len(drafts))
	for _, draft := range drafts {
		cloned = append(cloned, cloneDraft(draft))
	}
	return cloned
}

// cloneDraft copies a draft with its card, its dependencies and its warnings.
func cloneDraft(draft Draft) Draft {
	draft.Dependencies = slices.Clone(draft.Dependencies)
	draft.Warnings = slices.Clone(draft.Warnings)
	if draft.Card != nil {
		card := *draft.Card
		draft.Card = &card
	}
	return draft
}
