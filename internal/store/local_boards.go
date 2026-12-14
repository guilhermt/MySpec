package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/discussion"
	"github.com/guilhermt/myspec/internal/localboard"
)

// LocalBoardsRepo implements the store of localboard.
var _ localboard.Store = (*LocalBoardsRepo)(nil)

// LocalBoardsRepo stores the boards kept only in MySpec, their cards and the
// dependencies between them. It implements localboard.Store.
type LocalBoardsRepo struct{ db *sql.DB }

// ListLocalBoards returns the boards, by title ignoring case, then id, each one
// with its repositories by id.
func (r *LocalBoardsRepo) ListLocalBoards(ctx context.Context) ([]localboard.Board, error) {
	const boards = `SELECT id, title, next_number, created_at FROM local_boards
		ORDER BY title COLLATE NOCASE, id`
	const repositories = `SELECT board_id, repository_id FROM local_board_repositories
		ORDER BY board_id, repository_id`

	rows, err := r.db.QueryContext(ctx, boards)
	if err != nil {
		return nil, fmt.Errorf("list local boards: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var list []localboard.Board
	for rows.Next() {
		var (
			b         localboard.Board
			createdAt string
		)
		if err = rows.Scan(&b.ID, &b.Title, &b.NextNumber, &createdAt); err != nil {
			return nil, fmt.Errorf("scan local board: %w", err)
		}
		if b.CreatedAt, err = parseTime(createdAt, "local board "+b.ID); err != nil {
			return nil, err
		}
		b.RepositoryIDs = []string{}
		list = append(list, b)
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("list local boards: %w", err)
	}

	index := map[string]int{}
	for i, b := range list {
		index[b.ID] = i
	}
	links, err := r.db.QueryContext(ctx, repositories)
	if err != nil {
		return nil, fmt.Errorf("list local board repositories: %w", err)
	}
	defer func() { _ = links.Close() }()

	for links.Next() {
		var boardID, repositoryID string
		if err = links.Scan(&boardID, &repositoryID); err != nil {
			return nil, fmt.Errorf("scan local board repository: %w", err)
		}
		if i, ok := index[boardID]; ok {
			list[i].RepositoryIDs = append(list[i].RepositoryIDs, repositoryID)
		}
	}
	if err = links.Err(); err != nil {
		return nil, fmt.Errorf("list local board repositories: %w", err)
	}
	return list, nil
}

// ListLocalCards returns the cards of every board by board and number, each
// one with its dependencies in order.
func (r *LocalBoardsRepo) ListLocalCards(ctx context.Context) ([]localboard.Card, error) {
	const cards = `SELECT board_id, number, owner, name, title, body, status, epic, epic_draft,
		created_at, updated_at FROM local_cards ORDER BY board_id, number`
	const dependencies = `SELECT board_id, number, depends_on FROM local_card_dependencies
		ORDER BY board_id, number, position`

	rows, err := r.db.QueryContext(ctx, cards)
	if err != nil {
		return nil, fmt.Errorf("list local cards: %w", err)
	}
	defer func() { _ = rows.Close() }()

	var list []localboard.Card
	for rows.Next() {
		c, scanErr := scanLocalCard(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		list = append(list, c)
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("list local cards: %w", err)
	}

	type key struct {
		board  string
		number int
	}
	index := map[key]int{}
	for i, c := range list {
		index[key{c.BoardID, c.Number}] = i
	}
	deps, err := r.db.QueryContext(ctx, dependencies)
	if err != nil {
		return nil, fmt.Errorf("list local card dependencies: %w", err)
	}
	defer func() { _ = deps.Close() }()

	for deps.Next() {
		var (
			boardID           string
			number, dependsOn int
		)
		if err = deps.Scan(&boardID, &number, &dependsOn); err != nil {
			return nil, fmt.Errorf("scan local card dependency: %w", err)
		}
		if i, ok := index[key{boardID, number}]; ok {
			list[i].Dependencies = append(list[i].Dependencies, dependsOn)
		}
	}
	if err = deps.Err(); err != nil {
		return nil, fmt.Errorf("list local card dependencies: %w", err)
	}
	return list, nil
}

func scanLocalCard(row scanner) (localboard.Card, error) {
	var (
		c         localboard.Card
		status    string
		epic      sql.NullInt64
		createdAt string
		updatedAt string
	)
	if err := row.Scan(&c.BoardID, &c.Number, &c.Owner, &c.Name, &c.Title, &c.Body, &status,
		&epic, &c.EpicDraft, &createdAt, &updatedAt); err != nil {
		return localboard.Card{}, fmt.Errorf("scan local card: %w", err)
	}
	c.Status = localboard.Status(status)
	c.Epic = int(epic.Int64)

	subject := fmt.Sprintf("local card %s#%d", c.BoardID, c.Number)
	var err error
	if c.CreatedAt, err = parseTime(createdAt, subject); err != nil {
		return localboard.Card{}, err
	}
	if c.UpdatedAt, err = parseTime(updatedAt, subject); err != nil {
		return localboard.Card{}, err
	}
	return c, nil
}

// InsertLocalBoard stores a board with its repositories, in one transaction.
func (r *LocalBoardsRepo) InsertLocalBoard(ctx context.Context, b localboard.Board) error {
	const stmt = `INSERT INTO local_boards (id, title, next_number, created_at) VALUES (?, ?, ?, ?)`

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin insert local board %s: %w", b.ID, err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err = tx.ExecContext(ctx, stmt, b.ID, b.Title, b.NextNumber, formatTime(b.CreatedAt)); err != nil {
		return fmt.Errorf("insert local board %s: %w", b.ID, err)
	}
	if err = insertLocalBoardRepositories(ctx, tx, b); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit insert local board %s: %w", b.ID, err)
	}
	return nil
}

// UpdateLocalBoard stores the title and replaces the repositories, in one
// transaction. The deploys of a repository that leaves the board go with it.
func (r *LocalBoardsRepo) UpdateLocalBoard(ctx context.Context, b localboard.Board) error {
	const stmt = `UPDATE local_boards SET title = ? WHERE id = ?`
	const clearRepositories = `DELETE FROM local_board_repositories WHERE board_id = ?`

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin update local board %s: %w", b.ID, err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err = tx.ExecContext(ctx, stmt, b.Title, b.ID); err != nil {
		return fmt.Errorf("update local board %s: %w", b.ID, err)
	}
	if _, err = tx.ExecContext(ctx, clearRepositories, b.ID); err != nil {
		return fmt.Errorf("clear repositories of local board %s: %w", b.ID, err)
	}
	if err = insertLocalBoardRepositories(ctx, tx, b); err != nil {
		return err
	}
	if err = pruneLocalDeploys(ctx, tx); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit update local board %s: %w", b.ID, err)
	}
	return nil
}

func insertLocalBoardRepositories(ctx context.Context, tx *sql.Tx, b localboard.Board) error {
	const stmt = `INSERT INTO local_board_repositories (board_id, repository_id) VALUES (?, ?)`

	for _, id := range b.RepositoryIDs {
		if _, err := tx.ExecContext(ctx, stmt, b.ID, id); err != nil {
			return fmt.Errorf("add repository %s to local board %s: %w", id, b.ID, err)
		}
	}
	return nil
}

// DeleteLocalBoard removes the board and its New discussion drafts, in one
// transaction. The repositories, the cards, the dependencies and the deploys
// of the board go by cascade; the environments no other local board marks go
// with them.
func (r *LocalBoardsRepo) DeleteLocalBoard(ctx context.Context, id string) error {
	const dropDrafts = `DELETE FROM new_discussion_drafts WHERE board_id = ?`
	const stmt = `DELETE FROM local_boards WHERE id = ?`

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin delete local board %s: %w", id, err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err = tx.ExecContext(ctx, dropDrafts, id); err != nil {
		return fmt.Errorf("delete drafts of local board %s: %w", id, err)
	}
	if _, err = tx.ExecContext(ctx, stmt, id); err != nil {
		return fmt.Errorf("delete local board %s: %w", id, err)
	}
	if err = pruneLocalDeploys(ctx, tx); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit delete local board %s: %w", id, err)
	}
	return nil
}

// AddLocalBoardRepository registers the repository of link when it has no id,
// then adds it to the board, in one transaction. It returns the id of the
// repository.
func (r *LocalBoardsRepo) AddLocalBoardRepository(ctx context.Context, boardID string, link board.Link) (string, error) {
	const stmt = `INSERT OR IGNORE INTO local_board_repositories (board_id, repository_id) VALUES (?, ?)`

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return "", fmt.Errorf("begin add repository to local board %s: %w", boardID, err)
	}
	defer func() { _ = tx.Rollback() }()

	id := link.RepositoryID
	if id == "" {
		if err = insertRepository(ctx, tx, link, ""); err != nil {
			return "", err
		}
		id = link.NewID
	}
	if _, err = tx.ExecContext(ctx, stmt, boardID, id); err != nil {
		return "", fmt.Errorf("add repository %s to local board %s: %w", id, boardID, err)
	}
	if err = tx.Commit(); err != nil {
		return "", fmt.Errorf("commit add repository to local board %s: %w", boardID, err)
	}
	return id, nil
}

// SetLocalCardStatuses stores the status of each card, by number, in one
// transaction.
func (r *LocalBoardsRepo) SetLocalCardStatuses(ctx context.Context, boardID string, statuses map[int]localboard.Status) error {
	const stmt = `UPDATE local_cards SET status = ?, updated_at = ? WHERE board_id = ? AND number = ?`

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin set statuses of local board %s: %w", boardID, err)
	}
	defer func() { _ = tx.Rollback() }()

	now := formatTime(time.Now())
	for number, status := range statuses {
		if _, err = tx.ExecContext(ctx, stmt, string(status), now, boardID, number); err != nil {
			return fmt.Errorf("set status of card #%d of local board %s: %w", number, boardID, err)
		}
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit set statuses of local board %s: %w", boardID, err)
	}
	return nil
}

// DeleteLocalCard removes the card and takes it off its children, in one
// transaction. The dependencies of both sides go by cascade.
func (r *LocalBoardsRepo) DeleteLocalCard(ctx context.Context, boardID string, number int) error {
	const orphan = `UPDATE local_cards SET epic = NULL WHERE board_id = ? AND epic = ?`
	const stmt = `DELETE FROM local_cards WHERE board_id = ? AND number = ?`

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin delete card #%d of local board %s: %w", number, boardID, err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err = tx.ExecContext(ctx, orphan, boardID, number); err != nil {
		return fmt.Errorf("clear epic %d of local board %s: %w", number, boardID, err)
	}
	if _, err = tx.ExecContext(ctx, stmt, boardID, number); err != nil {
		return fmt.Errorf("delete card #%d of local board %s: %w", number, boardID, err)
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit delete card #%d of local board %s: %w", number, boardID, err)
	}
	return nil
}

// RecordLocalCards writes what a discussion recorded on the board and the
// result of each draft, in one transaction: either all of it is stored or none.
func (r *LocalBoardsRepo) RecordLocalCards(ctx context.Context, boardID, discussionID string, writes []localboard.Write) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin record cards on local board %s: %w", boardID, err)
	}
	defer func() { _ = tx.Rollback() }()

	rec := recording{tx: tx, boardID: boardID, now: formatTime(time.Now()), numbers: map[string]int{}}
	if err = rec.run(ctx, discussionID, writes); err != nil {
		return fmt.Errorf("record cards on local board %s: %w", boardID, err)
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit record cards on local board %s: %w", boardID, err)
	}
	return nil
}

// recording is one RecordLocalCards inside its transaction.
type recording struct {
	tx      *sql.Tx
	boardID string
	now     string
	numbers map[string]int // the number of each draft recorded, by draft id
}

func (rec *recording) run(ctx context.Context, discussionID string, writes []localboard.Write) error {
	const next = `SELECT next_number FROM local_boards WHERE id = ?`
	const store = `UPDATE local_boards SET next_number = ? WHERE id = ?`

	var number int
	err := rec.tx.QueryRowContext(ctx, next, rec.boardID).Scan(&number)
	if errors.Is(err, sql.ErrNoRows) {
		return localboard.ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("read next number: %w", err)
	}

	cards := make([]int, len(writes)) // the number each write ended up with
	for i, w := range writes {
		if w.Number == 0 {
			cards[i] = number
			number++
			err = rec.insertCard(ctx, cards[i], w)
		} else {
			cards[i] = w.Number
			err = rec.updateCard(ctx, w)
		}
		if err != nil {
			return err
		}
		rec.numbers[w.DraftID] = cards[i]
	}
	for i, w := range writes {
		if err = rec.relate(ctx, cards[i], w); err != nil {
			return err
		}
	}
	if _, err = rec.tx.ExecContext(ctx, store, number, rec.boardID); err != nil {
		return fmt.Errorf("store next number: %w", err)
	}
	for i, w := range writes {
		if err = rec.storeResult(ctx, discussionID, cards[i], w); err != nil {
			return err
		}
	}
	return nil
}

func (rec *recording) insertCard(ctx context.Context, number int, w localboard.Write) error {
	const stmt = `INSERT INTO local_cards
		(board_id, number, owner, name, title, body, status, epic, epic_draft, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, 'todo', NULL, ?, ?, ?)`

	if _, err := rec.tx.ExecContext(ctx, stmt, rec.boardID, number, w.Owner, w.Name, w.Title, w.Body,
		w.Epic, rec.now, rec.now); err != nil {
		return fmt.Errorf("insert card #%d: %w", number, err)
	}
	return nil
}

func (rec *recording) updateCard(ctx context.Context, w localboard.Write) error {
	const stmt = `UPDATE local_cards SET title = ?, body = ?, updated_at = ? WHERE board_id = ? AND number = ?`

	res, err := rec.tx.ExecContext(ctx, stmt, w.Title, w.Body, rec.now, rec.boardID, w.Number)
	if err != nil {
		return fmt.Errorf("update card #%d: %w", w.Number, err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return fmt.Errorf("update card #%d: %w", w.Number, localboard.ErrCardNotFound)
	}
	return nil
}

// relate sets the epic and adds the dependencies of the card number.
func (rec *recording) relate(ctx context.Context, number int, w localboard.Write) error {
	const setEpic = `UPDATE local_cards SET epic = ? WHERE board_id = ? AND number = ?`
	const addDependency = `INSERT OR IGNORE INTO local_card_dependencies (board_id, number, depends_on, position)
		VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM local_card_dependencies
			WHERE board_id = ? AND number = ?))`

	if w.Parent != nil {
		epic, err := rec.resolve(ctx, *w.Parent)
		if err != nil {
			return fmt.Errorf("epic of card #%d: %w", number, err)
		}
		if _, err = rec.tx.ExecContext(ctx, setEpic, epic, rec.boardID, number); err != nil {
			return fmt.Errorf("set epic of card #%d: %w", number, err)
		}
	}
	for _, d := range w.Dependencies {
		dependsOn, err := rec.resolve(ctx, d)
		if err != nil {
			return fmt.Errorf("dependency of card #%d: %w", number, err)
		}
		if _, err = rec.tx.ExecContext(ctx, addDependency, rec.boardID, number, dependsOn,
			rec.boardID, number); err != nil {
			return fmt.Errorf("add dependency of card #%d: %w", number, err)
		}
	}
	return nil
}

// resolve is the number of the card a link points at: a draft recorded in the
// same call, or a card of the board.
func (rec *recording) resolve(ctx context.Context, l localboard.Link) (int, error) {
	const exists = `SELECT 1 FROM local_cards WHERE board_id = ? AND number = ?`

	if l.Draft != "" {
		number, ok := rec.numbers[l.Draft]
		if !ok {
			return 0, fmt.Errorf("draft %s is not recorded in this call", l.Draft)
		}
		return number, nil
	}
	var found int
	err := rec.tx.QueryRowContext(ctx, exists, rec.boardID, l.Number).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, fmt.Errorf("card #%d: %w", l.Number, localboard.ErrCardNotFound)
	}
	if err != nil {
		return 0, fmt.Errorf("read card #%d: %w", l.Number, err)
	}
	return l.Number, nil
}

// storeResult writes what became of one draft in the discussion: the outcome,
// the card, the warnings and the state of each dependency.
func (rec *recording) storeResult(ctx context.Context, discussionID string, number int, w localboard.Write) error {
	const read = `SELECT warnings FROM discussion_drafts WHERE discussion_id = ? AND draft_id = ?`
	const write = `UPDATE discussion_drafts SET outcome = ?, issue_number = ?, issue_url = '',
		parent_set = ?, publish_error = '', published_at = ?, warnings = ?
		WHERE discussion_id = ? AND draft_id = ?`
	const linked = `UPDATE discussion_dependencies SET linked = 1
		WHERE discussion_id = ? AND draft_id = ? AND position = ?`
	const dropped = `UPDATE discussion_dependencies SET dropped = ?, detail = ?
		WHERE discussion_id = ? AND draft_id = ? AND position = ?`

	var stored string
	err := rec.tx.QueryRowContext(ctx, read, discussionID, w.DraftID).Scan(&stored)
	if err != nil {
		return fmt.Errorf("read draft %s of discussion %s: %w", w.DraftID, discussionID, err)
	}
	warnings, err := decodeWarnings(stored, "draft "+w.DraftID)
	if err != nil {
		return err
	}
	encoded, err := encodeWarnings(append(warnings, w.Warnings...))
	if err != nil {
		return err
	}
	outcome := discussion.OutcomeUpdated
	if w.Number == 0 {
		outcome = discussion.OutcomeCreated
	}
	if _, err = rec.tx.ExecContext(ctx, write, string(outcome), number, w.Parent != nil, rec.now, encoded,
		discussionID, w.DraftID); err != nil {
		return fmt.Errorf("store result of draft %s: %w", w.DraftID, err)
	}
	for _, d := range w.Dependencies {
		if _, err = rec.tx.ExecContext(ctx, linked, discussionID, w.DraftID, d.Position); err != nil {
			return fmt.Errorf("mark dependency of draft %s: %w", w.DraftID, err)
		}
	}
	for _, d := range w.Drops {
		if _, err = rec.tx.ExecContext(ctx, dropped, string(d.Drop), d.Detail, discussionID, w.DraftID,
			d.Position); err != nil {
			return fmt.Errorf("drop dependency of draft %s: %w", w.DraftID, err)
		}
	}
	return nil
}
