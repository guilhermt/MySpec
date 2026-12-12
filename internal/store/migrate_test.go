package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/models"
	"github.com/guilhermt/myspec/internal/repository"
	"github.com/guilhermt/myspec/internal/reviewmode"
	"github.com/guilhermt/myspec/internal/task"
)

// stagesVersion is the migration that brought the stages after the PRD,
// commitsVersion the one that gave a step its commits, prVersion the one that
// brought the PR stage, modelsVersion the one that brought the models,
// reviewModeVersion the one that brought the review mode, modeVersion the one
// that brought the mode of a task, boardsVersion the one that brought the
// boards, itemsVersion the one that brought the items and the reviews,
// taskScreenVersion the one that brought the pause time, the commit time and
// the checks, reviewScreenVersion the one that brought the title of a finding
// and the summary of a pass that was published, chainVersion the one that took
// back the approval of the epics of the active discussions, roundsVersion the
// one that brought the round of a draft, savedStatusesVersion the one that
// brought the statuses saved with a board, prReviewFixesVersion the one that
// brought the implementer of the review of a pull request,
// documentMarkersVersion the one that dropped the markers of the document of a
// discussion, parallelStepsVersion the one that brought the steps in parallel,
// localBoardsVersion the one that brought the local boards, and latestVersion the version the embedded migrations end at.
const (
	stagesVersion          = 3
	commitsVersion         = 5
	prVersion              = 6
	modelsVersion          = 9
	reviewModeVersion      = 10
	modeVersion            = 11
	boardsVersion          = 14
	itemsVersion           = 15
	taskScreenVersion      = 19
	reviewScreenVersion    = 21
	chainVersion           = 23
	roundsVersion          = 24
	savedStatusesVersion   = 25
	prReviewFixesVersion   = 26
	documentMarkersVersion = 32
	parallelStepsVersion   = 34
	localBoardsVersion     = 35
	latestVersion          = 35
)

// upgradeTime is the instant the repositories of the fake upgrades are stamped
// with.
var upgradeTime = time.Date(2026, time.September, 6, 10, 0, 0, 0, time.UTC)

// upgradeRepo is the repository the fake upgrades register.
var upgradeRepo = repository.Repository{
	ID:        "repo-1",
	Owner:     "acme",
	Name:      "api",
	Path:      "/code/api",
	CreatedAt: upgradeTime,
}

// carryOver is an Upgrade that ties every task to upgradeRepo and leaves the
// artifacts where they are. It is what the tests of the older migrations need
// to reach the latest version.
func carryOver(t *testing.T) Upgrade {
	t.Helper()

	return func(_ context.Context, legacy []LegacyTask) (UpgradePlan, error) {
		plan := UpgradePlan{
			Repositories: []repository.Repository{upgradeRepo},
			Undo:         func() { t.Error("Undo() called, want the plan to apply") },
			Done:         func() {},
		}
		for _, legacyTask := range legacy {
			plan.Tasks = append(plan.Tasks, UpgradedTask{
				ID:           legacyTask.ID,
				RepositoryID: upgradeRepo.ID,
				ArtifactsDir: legacyTask.ArtifactsDir,
			})
		}
		return plan, nil
	}
}

// mapFS builds a migrations tree with the given file names.
func mapFS(names ...string) fstest.MapFS {
	fsys := fstest.MapFS{}
	for _, name := range names {
		fsys["migrations/"+name] = &fstest.MapFile{Data: []byte("SELECT 1;")}
	}
	return fsys
}

func TestLoadMigrationsReadsTheEmbeddedFiles(t *testing.T) {
	t.Parallel()

	migrations, err := loadMigrations(migrationsFS)
	if err != nil {
		t.Fatalf("loadMigrations() = %v, want nil", err)
	}
	if len(migrations) == 0 {
		t.Fatal("loadMigrations() returned nothing, want at least the initial migration")
	}
	if migrations[0].version != 1 || migrations[0].file != "0001_initial.sql" {
		t.Errorf("first migration = %d %q, want 1 %q", migrations[0].version, migrations[0].file, "0001_initial.sql")
	}
	if migrations[0].sql == "" {
		t.Error("first migration has no SQL")
	}
}

func TestLoadMigrationsSortsByVersion(t *testing.T) {
	t.Parallel()

	migrations, err := loadMigrations(mapFS("0002_second.sql", "0001_first.sql", "0003_third.sql"))
	if err != nil {
		t.Fatalf("loadMigrations() = %v, want nil", err)
	}

	for i, m := range migrations {
		if m.version != i+1 {
			t.Errorf("migration %d has version %d, want %d", i, m.version, i+1)
		}
	}
}

func TestLoadMigrationsRejectsBadSequences(t *testing.T) {
	t.Parallel()

	tests := map[string][]string{
		"hole":                  {"0001_first.sql", "0003_third.sql"},
		"does not start at one": {"0002_second.sql"},
		"repeated version":      {"0001_first.sql", "0001_again.sql"},
	}

	for name, names := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if _, err := loadMigrations(mapFS(names...)); err == nil {
				t.Fatalf("loadMigrations(%v) = nil, want error", names)
			}
		})
	}
}

func TestLoadMigrationsRejectsBadNames(t *testing.T) {
	t.Parallel()

	tests := map[string]string{
		"no separator": "0001.sql",
		"short prefix": "001_first.sql",
		"long prefix":  "00001_first.sql",
		"non numeric":  "abcd_first.sql",
		"zero version": "0000_first.sql",
	}

	for name, file := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			if _, err := loadMigrations(mapFS(file)); err == nil {
				t.Fatalf("loadMigrations(%q) = nil, want error", file)
			}
		})
	}
}

func TestLoadMigrationsFailsWithoutTheDirectory(t *testing.T) {
	t.Parallel()

	if _, err := loadMigrations(fstest.MapFS{}); err == nil {
		t.Fatal("loadMigrations() = nil, want error")
	}
}

func TestParseVersion(t *testing.T) {
	t.Parallel()

	got, err := parseVersion("0042_something.sql")
	if err != nil {
		t.Fatalf("parseVersion() = %v, want nil", err)
	}
	if got != 42 {
		t.Errorf("parseVersion() = %d, want 42", got)
	}
}

func TestMigrateEndsAtTheLatestVersion(t *testing.T) {
	t.Parallel()

	migrations, err := loadMigrations(migrationsFS)
	if err != nil {
		t.Fatalf("loadMigrations() = %v, want nil", err)
	}
	if got := migrations[len(migrations)-1].version; got != latestVersion {
		t.Errorf("last migration version = %d, want %d", got, latestVersion)
	}

	db := openAt(t, latestVersion)
	got, err := schemaVersion(t.Context(), db)
	if err != nil {
		t.Fatalf("schemaVersion() = %v, want nil", err)
	}
	if got != latestVersion {
		t.Errorf("schemaVersion() = %d, want %d", got, latestVersion)
	}
}

func TestMigrateTurnsAFinishedPRDIntoThePRDStage(t *testing.T) {
	t.Parallel()

	db := openAt(t, stagesVersion-1)
	const insert = `INSERT INTO tasks
		(id, workspace_path, name, initial_context, stage, artifacts_dir, created_at, updated_at)
		VALUES (?, '/ws', ?, 'context', ?, '/data/x', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	for _, row := range [][2]string{{"done", "prd_done"}, {"open", "prd"}} {
		if _, err := db.ExecContext(t.Context(), insert, row[0], row[0], row[1]); err != nil {
			t.Fatalf("insert task %s: %v", row[0], err)
		}
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	rows, err := db.QueryContext(t.Context(), `SELECT id, stage, revisiting FROM tasks ORDER BY id`)
	if err != nil {
		t.Fatalf("query tasks: %v", err)
	}
	defer func() { _ = rows.Close() }()

	got := map[string]string{}
	for rows.Next() {
		var id, stage string
		var revisiting bool
		if err := rows.Scan(&id, &stage, &revisiting); err != nil {
			t.Fatalf("scan task: %v", err)
		}
		if revisiting {
			t.Errorf("task %s revisiting = true, want the column to default to false", id)
		}
		got[id] = stage
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("query tasks: %v", err)
	}

	want := map[string]string{"done": "prd", "open": "prd"}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("stages mismatch (-want +got):\n%s", diff)
	}
}

func TestMigrateGivesTheStepsOfAnOlderDatabaseEmptyCommits(t *testing.T) {
	t.Parallel()

	db := openAt(t, commitsVersion-1)
	const insertTask = `INSERT INTO tasks
		(id, workspace_path, name, initial_context, stage, artifacts_dir, created_at, updated_at, revisiting)
		VALUES ('task-1', '/ws', 'one', 'context', 'implementation', '/data/x',
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z', 0)`
	if _, err := db.ExecContext(t.Context(), insertTask); err != nil {
		t.Fatalf("insert task: %v", err)
	}
	const insertStep = `INSERT INTO steps (task_id, number, status, block_files, created_at, updated_at)
		VALUES ('task-1', 1, 'started', 0, '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	if _, err := db.ExecContext(t.Context(), insertStep); err != nil {
		t.Fatalf("insert step: %v", err)
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	const query = `SELECT start_commit, commit_sha, commit_subject FROM steps WHERE task_id = 'task-1'`
	var start, sha, subject string
	if err := db.QueryRowContext(t.Context(), query).Scan(&start, &sha, &subject); err != nil {
		t.Fatalf("query step: %v", err)
	}
	if start != "" || sha != "" || subject != "" {
		t.Errorf("commits = %q %q %q, want them empty on a step recorded before the column", start, sha, subject)
	}
}

func TestMigrateGivesTheWorktreesOfAnOlderDatabaseNoBaseAndAddsThePRRuns(t *testing.T) {
	t.Parallel()

	db := openAt(t, prVersion-1)
	const insertTask = `INSERT INTO tasks
		(id, workspace_path, name, initial_context, stage, artifacts_dir, created_at, updated_at, revisiting)
		VALUES ('task-1', '/ws', 'one', 'context', 'implementation', '/data/x',
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z', 0)`
	if _, err := db.ExecContext(t.Context(), insertTask); err != nil {
		t.Fatalf("insert task: %v", err)
	}
	const insertWorktree = `INSERT INTO worktrees (task_id, repo_path, path, branch, created_at)
		VALUES ('task-1', '/ws/api', '/ws/.myspec/worktrees/api/one', 'one', '2026-09-06T10:00:00Z')`
	if _, err := db.ExecContext(t.Context(), insertWorktree); err != nil {
		t.Fatalf("insert worktree: %v", err)
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	// The rule is applied again for a worktree created before the column, so
	// an empty base is what it has to read back as.
	const query = `SELECT base FROM worktrees WHERE item_id = 'task-1'`
	var base string
	if err := db.QueryRowContext(t.Context(), query).Scan(&base); err != nil {
		t.Fatalf("query worktree: %v", err)
	}
	if base != "" {
		t.Errorf("base = %q, want it empty on a worktree registered before the column", base)
	}

	const insertRun = `INSERT INTO pr_runs (task_id, status, created_at, updated_at)
		VALUES ('task-1', 'preparing', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	if _, err := db.ExecContext(t.Context(), insertRun); err != nil {
		t.Fatalf("insert pr run: %v", err)
	}
	const runQuery = `SELECT pr_number, pr_url, pr_state, reviewed_commit, reported_pass
		FROM pr_runs WHERE task_id = 'task-1'`
	var (
		number, pass         int
		url, state, reviewed string
	)
	if err := db.QueryRowContext(t.Context(), runQuery).Scan(&number, &url, &state, &reviewed, &pass); err != nil {
		t.Fatalf("query pr run: %v", err)
	}
	if number != 0 || url != "" || state != "" || reviewed != "" || pass != 0 {
		t.Errorf("pr run = %d %q %q %q %d, want a row that knows nothing about a pull request yet",
			number, url, state, reviewed, pass)
	}
}

func TestTheModelsMigrationGivesTheDefaultsOfItsRelease(t *testing.T) {
	t.Parallel()

	migrations, err := loadMigrations(migrationsFS)
	if err != nil {
		t.Fatalf("loadMigrations() = %v, want nil", err)
	}
	index := slices.IndexFunc(migrations, func(candidate migration) bool { return candidate.version == modelsVersion })
	if index < 0 {
		t.Fatalf("no migration with version %d", modelsVersion)
	}

	_, after, found := strings.Cut(migrations[index].sql, "SET models = '")
	if !found {
		t.Fatal("the models migration does not set the models of the tasks that exist")
	}
	encoded, _, found := strings.Cut(after, "';")
	if !found {
		t.Fatal("the models migration does not close the value it sets")
	}

	var m task.Models
	if err := json.Unmarshal([]byte(encoded), &m); err != nil {
		t.Fatalf("json.Unmarshal(%q) = %v, want nil", encoded, err)
	}
	// The migration writes the choices of the release that shipped it, frozen:
	// a task that existed before it starts where a new one did then, and the
	// user changes what it holds from there. The step review came later, and
	// the migration of the review mode gives it to those tasks; the One-Shot
	// planning came later still, and only a One-Shot task, created with it,
	// runs one. The discussion is no stage of a task: it is an item of its own.
	want := models.Set{
		models.PRD:            {Model: models.Fable51, Effort: models.High},
		models.TechSpec:       {Model: models.Fable51, Effort: models.High},
		models.Plan:           {Model: models.Fable51, Effort: models.High},
		models.Implementation: {Model: "claude-opus-5", Effort: models.High},
		models.PR:             {Model: "claude-opus-5", Effort: models.Medium},
		models.PRReview:       {Model: "claude-opus-5", Effort: models.High},
	}
	if diff := cmp.Diff(want, m.Stages); diff != "" {
		t.Errorf("stages mismatch (-want +got):\n%s", diff)
	}
	if m.Steps != nil {
		t.Errorf("Steps = %v, want no step with a choice of its own", m.Steps)
	}
}

func TestMigrateLeavesTheTasksThatExistToTheUser(t *testing.T) {
	t.Parallel()

	db := openAt(t, reviewModeVersion-1)
	before := models.Factory()
	delete(before, models.StepReview)
	delete(before, models.OneShot)
	encoded, err := json.Marshal(task.Models{Stages: before})
	if err != nil {
		t.Fatalf("json.Marshal() = %v, want nil", err)
	}
	const insertTask = `INSERT INTO tasks
		(id, workspace_path, name, initial_context, stage, artifacts_dir, created_at, updated_at, revisiting, models)
		VALUES ('task-1', '/ws', 'one', 'context', 'implementation', '/data/x',
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z', 0, ?)`
	if _, err := db.ExecContext(t.Context(), insertTask, string(encoded)); err != nil {
		t.Fatalf("insert task: %v", err)
	}
	const insertStep = `INSERT INTO steps (task_id, number, status, block_files, created_at, updated_at)
		VALUES ('task-1', 1, 'started', 0, '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	if _, err := db.ExecContext(t.Context(), insertStep); err != nil {
		t.Fatalf("insert step: %v", err)
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	var reviewModes, stored string
	const taskQuery = `SELECT review_modes, models FROM tasks WHERE id = 'task-1'`
	if err := db.QueryRowContext(t.Context(), taskQuery).Scan(&reviewModes, &stored); err != nil {
		t.Fatalf("query task: %v", err)
	}

	var gotModes task.ReviewModes
	if err := json.Unmarshal([]byte(reviewModes), &gotModes); err != nil {
		t.Fatalf("json.Unmarshal(%q) = %v, want nil", reviewModes, err)
	}
	if diff := cmp.Diff(task.ReviewModes{Task: reviewmode.Manual}, gotModes); diff != "" {
		t.Errorf("review modes mismatch (-want +got):\n%s", diff)
	}

	var gotModels task.Models
	if err := json.Unmarshal([]byte(stored), &gotModels); err != nil {
		t.Fatalf("json.Unmarshal(%q) = %v, want nil", stored, err)
	}
	// The step review takes the choice the migration froze, and every other
	// stage keeps the one it had.
	want := maps.Clone(before)
	want[models.StepReview] = models.Choice{Model: "claude-opus-5", Effort: models.High}
	// The implementer of the review of the pull request starts with the choice
	// of its reviewer.
	want[models.Stage("pr_fix")] = before[models.PRReview]
	if diff := cmp.Diff(want, gotModels.Stages); diff != "" {
		t.Errorf("stages mismatch (-want +got):\n%s", diff)
	}

	const stepQuery = `SELECT review_pass, reported_pass, review_fallback FROM steps WHERE task_id = 'task-1'`
	var (
		pass, reported int
		fallback       string
	)
	if err := db.QueryRowContext(t.Context(), stepQuery).Scan(&pass, &reported, &fallback); err != nil {
		t.Fatalf("query step: %v", err)
	}
	if pass != 0 || reported != 0 || fallback != "" {
		t.Errorf("agent review = %d %d %q, want a step that never went through one", pass, reported, fallback)
	}
}

func TestMigrateMakesTheTasksThatExistStructured(t *testing.T) {
	t.Parallel()

	db := openAt(t, modeVersion-1)
	const insertTask = `INSERT INTO tasks
		(id, workspace_path, name, initial_context, stage, artifacts_dir, created_at, updated_at, revisiting)
		VALUES ('task-1', '/ws', 'one', 'context', 'plan', '/data/x',
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z', 0)`
	if _, err := db.ExecContext(t.Context(), insertTask); err != nil {
		t.Fatalf("insert task: %v", err)
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	var mode string
	if err := db.QueryRowContext(t.Context(), `SELECT mode FROM tasks WHERE id = 'task-1'`).Scan(&mode); err != nil {
		t.Fatalf("query task: %v", err)
	}
	if mode != string(task.ModeStructured) {
		t.Errorf("mode = %q, want %q for a task created before the column", mode, task.ModeStructured)
	}
}

func TestTheBoardsMigrationKeepsTheRepositoriesWithoutABoardAndTheTasks(t *testing.T) {
	t.Parallel()

	db := openAt(t, boardsVersion-1)
	const insertRepository = `INSERT INTO repositories (id, owner, name, path, created_at)
		VALUES ('repo-1', 'acme', 'api', '/code/api', '2026-09-06T10:00:00Z')`
	const insertTask = `INSERT INTO tasks
		(id, repository_id, name, initial_context, stage, artifacts_dir, created_at, updated_at, revisiting)
		VALUES ('task-1', 'repo-1', 'one', 'context', 'plan', '/data/x',
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z', 0)`
	for _, stmt := range []string{insertRepository, insertTask} {
		if _, err := db.ExecContext(t.Context(), stmt); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	if diff := cmp.Diff([]repository.Repository{upgradeRepo}, readRepositories(t, db)); diff != "" {
		t.Errorf("repositories mismatch (-want +got):\n%s", diff)
	}
	if got := readOne(t, db, `SELECT count(*) FROM repositories WHERE board_id IS NULL`); got != "1" {
		t.Errorf("repositories without a board = %s, want 1", got)
	}
	wantTasks := map[string][2]string{"task-1": {upgradeRepo.ID, "/data/x"}}
	if diff := cmp.Diff(wantTasks, readTaskRepositories(t, db)); diff != "" {
		t.Errorf("tasks mismatch (-want +got):\n%s", diff)
	}
}

func TestTheItemsMigrationCarriesTheTaskAndWhatBelongsToIt(t *testing.T) {
	t.Parallel()

	db := openAt(t, itemsVersion-1)
	seedRepositoryAndTask(t, db)
	seedItemRecords(t, db, "task-1", "task_id")

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	if got := readOne(t, db, `SELECT count(*) FROM items WHERE id = 'task-1' AND kind = 'task'`); got != "1" {
		t.Errorf("items of the task = %s, want 1", got)
	}
	if got := readOne(t, db, `SELECT count(*) FROM items`); got != "1" {
		t.Errorf("items = %s, want one row per task", got)
	}
	for _, count := range itemCounts(t, db, "task-1") {
		if count.got != count.want {
			t.Errorf("%s = %d, want %d carried over to the item", count.subject, count.got, count.want)
		}
	}
	if got := readOne(t, db, `SELECT stage FROM sessions WHERE id = 'sess-2'`); got != "implementation" {
		t.Errorf("the stage of the second session = %q, want %q", got, "implementation")
	}
}

func TestTheTaskScreenMigrationAddsThePauseTheCommitTimeAndTheChecks(t *testing.T) {
	t.Parallel()

	db := openAt(t, taskScreenVersion-1)
	seedRepositoryAndTask(t, db)
	seedItemRecords(t, db, "task-1", "item_id")
	const insertStep = `INSERT INTO steps (task_id, number, status, block_files, created_at, updated_at)
		VALUES ('task-1', 1, 'done', 0, '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	const insertRun = `INSERT INTO pr_runs (task_id, status, created_at, updated_at)
		VALUES ('task-1', 'done', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	for _, stmt := range []string{insertStep, insertRun} {
		if _, err := db.ExecContext(t.Context(), stmt); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	const pausedQuery = `SELECT count(*) FROM sessions WHERE item_id = 'task-1' AND paused_at IS NULL`
	if got := readOne(t, db, pausedQuery); got != "2" {
		t.Errorf("sessions without a pause time = %s, want both", got)
	}
	defaults := []struct{ subject, query string }{
		{"committed_at", `SELECT committed_at FROM steps WHERE task_id = 'task-1'`},
		{"checks", `SELECT checks FROM pr_runs WHERE task_id = 'task-1'`},
		{"mergeable", `SELECT mergeable FROM pr_runs WHERE task_id = 'task-1'`},
	}
	for _, d := range defaults {
		if got := readOne(t, db, d.query); got != "" {
			t.Errorf("%s = %q, want it empty on a row recorded before the column", d.subject, got)
		}
	}
}

func TestTheSavedStatusesMigrationTakesTheStatusesOfTheLastGoodReading(t *testing.T) {
	t.Parallel()

	const statuses = `[{"id":"opt-1","name":"Todo"},{"id":"opt-2","name":"Done"}]`
	tests := []struct {
		name    string
		reading string
		want    string
	}{
		{name: "a good reading", reading: `{"projectId":"p","statuses":` + statuses + `}`, want: statuses},
		{name: "no reading yet", reading: ``, want: ``},
		{name: "a broken reading", reading: `not json`, want: ``},
		{name: "a reading without statuses", reading: `{"projectId":"p"}`, want: ``},
	}

	db := openAt(t, savedStatusesVersion-1)
	for i, tt := range tests {
		id := fmt.Sprintf("board-%d", i)
		boardStmt := `INSERT INTO boards (id, owner, owner_type, number, title, url, created_at)
			VALUES (?, 'acme', 'organization', ?, 'Roadmap', 'https://github.com/orgs/acme/projects/1', '2026-09-06T10:00:00Z')`
		if _, err := db.ExecContext(t.Context(), boardStmt, id, i+1); err != nil {
			t.Fatalf("seed board %s: %v", tt.name, err)
		}
		if _, err := db.ExecContext(t.Context(), `INSERT INTO board_readings (board_id, reading) VALUES (?, ?)`, id, tt.reading); err != nil {
			t.Fatalf("seed reading %s: %v", tt.name, err)
		}
	}
	// A board without a row of readings gets none either.
	const lonely = `INSERT INTO boards (id, owner, owner_type, number, title, url, created_at)
		VALUES ('board-lonely', 'acme', 'organization', 99, 'Lonely', 'https://github.com/orgs/acme/projects/99', '2026-09-06T10:00:00Z')`
	if _, err := db.ExecContext(t.Context(), lonely); err != nil {
		t.Fatalf("seed board without readings: %v", err)
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	for i, tt := range tests {
		query := fmt.Sprintf(`SELECT saved_statuses FROM boards WHERE id = 'board-%d'`, i)
		if got := readOne(t, db, query); got != tt.want {
			t.Errorf("%s: saved_statuses = %q, want %q", tt.name, got, tt.want)
		}
	}
	if got := readOne(t, db, `SELECT saved_statuses FROM boards WHERE id = 'board-lonely'`); got != "" {
		t.Errorf("a board without readings: saved_statuses = %q, want it empty", got)
	}
}

func TestThePRReviewFixesMigrationGivesTheImplementerTheChoiceOfTheReview(t *testing.T) {
	t.Parallel()

	const choice = `{"model":"claude-sonnet-5","effort":"low"}`
	db := openAt(t, prReviewFixesVersion-1)
	const insertRepository = `INSERT INTO repositories (id, owner, name, path, created_at)
		VALUES ('repo-1', 'acme', 'api', '/code/api', '2026-09-06T10:00:00Z')`
	if _, err := db.ExecContext(t.Context(), insertRepository); err != nil {
		t.Fatalf("seed repository: %v", err)
	}
	seed := func(id, models string) {
		t.Helper()
		const stmt = `INSERT INTO tasks
			(id, repository_id, name, initial_context, stage, artifacts_dir, created_at, updated_at, models, review_modes)
			VALUES (?, 'repo-1', ?, 'context', 'pr', '/data/x', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z', ?, '{"task":"agent"}')`
		if _, err := db.ExecContext(t.Context(), stmt, id, id, models); err != nil {
			t.Fatalf("seed task %s: %v", id, err)
		}
	}
	seed("chosen", `{"stages":{"pr_review":`+choice+`,"prd":{"model":"claude-opus-5","effort":"high"}}}`)
	seed("plain", `{"stages":{"prd":{"model":"claude-opus-5","effort":"high"}}}`)
	if _, err := db.ExecContext(t.Context(), `INSERT INTO pr_runs (task_id, status, created_at, updated_at)
		VALUES ('chosen', 'reviewing', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`); err != nil {
		t.Fatalf("seed pr run: %v", err)
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	if got := readOne(t, db, `SELECT json_extract(models, '$.stages.pr_fix') FROM tasks WHERE id = 'chosen'`); got != choice {
		t.Errorf("pr_fix = %q, want %q", got, choice)
	}
	if got := readOne(t, db, `SELECT json_extract(models, '$.stages.pr_review') FROM tasks WHERE id = 'chosen'`); got != choice {
		t.Errorf("pr_review = %q, want %q kept", got, choice)
	}
	if got := readOne(t, db, `SELECT COALESCE(json_extract(models, '$.stages.pr_fix'), '') FROM tasks WHERE id = 'plain'`); got != "" {
		t.Errorf("pr_fix of a task without a choice = %q, want none", got)
	}
	if got := readOne(t, db, `SELECT review_fallback FROM pr_runs WHERE task_id = 'chosen'`); got != "" {
		t.Errorf("review_fallback = %q, want it empty", got)
	}
	if got := readOne(t, db, `SELECT review_modes FROM tasks WHERE id = 'chosen'`); got != `{"task":"agent"}` {
		t.Errorf("review_modes = %q, want it unchanged", got)
	}
}

func TestTheConversationMigrationLeavesAPullRequestWithoutWhoMergedIt(t *testing.T) {
	t.Parallel()

	db := openAt(t, latestVersion-1)
	seedRepositoryAndTask(t, db)
	const insertRun = `INSERT INTO pr_runs (task_id, status, created_at, updated_at)
		VALUES ('task-1', 'done', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	if _, err := db.ExecContext(t.Context(), insertRun); err != nil {
		t.Fatalf("seed: %v", err)
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	const query = `SELECT merged_by || merged_at FROM pr_runs WHERE task_id = 'task-1'`
	if got := readOne(t, db, query); got != "" {
		t.Errorf("merged_by, merged_at = %q, want them empty on a row recorded before the columns", got)
	}
}

func TestTheDocumentMarkersMigrationDropsTheMarkersOfTheDiscussionDocument(t *testing.T) {
	t.Parallel()

	db := openAt(t, documentMarkersVersion-1)
	seedRepositoryAndTask(t, db)
	seedItemRecords(t, db, "task-1", "item_id")
	const insertMarkers = `INSERT INTO transcript_entries (id, session_id, seq, turn_id, kind, payload, created_at)
		VALUES ('marker-1', 'sess-1', 2, 'turn-1', 'marker', '{"type":"discussion_document"}', '2026-09-06T10:00:00Z'),
			('marker-2', 'sess-1', 3, 'turn-1', 'marker', '{"type":"drafts_written"}', '2026-09-06T10:00:00Z')`
	if _, err := db.ExecContext(t.Context(), insertMarkers); err != nil {
		t.Fatalf("seed markers: %v", err)
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	const count = `SELECT count(*) FROM transcript_entries WHERE id = '%s'`
	for id, want := range map[string]string{"marker-1": "0", "marker-2": "1", "entry-1": "1"} {
		if got := readOne(t, db, fmt.Sprintf(count, id)); got != want {
			t.Errorf("entries named %s = %s, want %s", id, got, want)
		}
	}
}

func TestTheConversationMigrationKeepsTheOutputOfAnEntryWhileTheEntryLives(t *testing.T) {
	t.Parallel()

	db := openAt(t, latestVersion)
	seedRepositoryAndTask(t, db)
	seedItemRecords(t, db, "task-1", "item_id")
	const insertOutputs = `INSERT INTO action_outputs (entry_id, text, lines, truncated)
		VALUES ('entry-1', 'ok', 1, 0), ('entry-2', 'ok', 1, 0)`
	if _, err := db.ExecContext(t.Context(), insertOutputs); err != nil {
		t.Fatalf("seed outputs: %v", err)
	}

	for _, stmt := range []string{
		`DELETE FROM transcript_entries WHERE id = 'entry-1'`,
		`DELETE FROM sessions WHERE id = 'sess-2'`,
	} {
		if _, err := db.ExecContext(t.Context(), stmt); err != nil {
			t.Fatalf("%s: %v", stmt, err)
		}
	}

	if got := readOne(t, db, `SELECT count(*) FROM action_outputs`); got != "0" {
		t.Errorf("outputs left = %s, want them gone with their entry and their session", got)
	}
}

func TestATaskTakesItsItemAndWhatBelongsToItWhenItGoes(t *testing.T) {
	t.Parallel()

	db := openAt(t, latestVersion)
	seedRepositoryAndTask(t, db)
	seedItemRecords(t, db, "task-1", "item_id")

	if got := readOne(t, db, `SELECT kind FROM items WHERE id = 'task-1'`); got != "task" {
		t.Errorf("the item of the task is a %q, want a task", got)
	}

	if _, err := db.ExecContext(t.Context(), `DELETE FROM tasks WHERE id = 'task-1'`); err != nil {
		t.Fatalf("delete task: %v", err)
	}

	if got := readOne(t, db, `SELECT count(*) FROM items`); got != "0" {
		t.Errorf("items left = %s, want the item of the task gone with it", got)
	}
	for _, count := range itemCounts(t, db, "task-1") {
		if count.got != 0 {
			t.Errorf("%s = %d, want it gone by cascade", count.subject, count.got)
		}
	}
}

func TestAReviewTakesItsItemAndWhatBelongsToItWhenItGoes(t *testing.T) {
	t.Parallel()

	db := openAt(t, latestVersion)
	seedRepositoryAndTask(t, db)
	const insertReview = `INSERT INTO reviews
		(id, repository_id, number, title, author, url, head_branch, base_branch, mode, artifacts_dir,
			created_at, updated_at)
		VALUES ('review-1', 'repo-1', 7, 'Read the boards', 'colleague', 'https://github.com/acme/api/pull/7',
			'boards', 'main', 'publish', '/data/reviews/acme/api/pr-7-abcdef12',
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	if _, err := db.ExecContext(t.Context(), insertReview); err != nil {
		t.Fatalf("insert review: %v", err)
	}
	seedItemRecords(t, db, "review-1", "item_id")

	if got := readOne(t, db, `SELECT kind FROM items WHERE id = 'review-1'`); got != "review" {
		t.Errorf("the item of the review is a %q, want a review", got)
	}

	if _, err := db.ExecContext(t.Context(), `DELETE FROM reviews WHERE id = 'review-1'`); err != nil {
		t.Fatalf("delete review: %v", err)
	}

	if got := readOne(t, db, `SELECT count(*) FROM items WHERE id = 'review-1'`); got != "0" {
		t.Errorf("items of the review = %s, want the item gone with it", got)
	}
	for _, count := range itemCounts(t, db, "review-1") {
		if count.got != 0 {
			t.Errorf("%s = %d, want it gone by cascade", count.subject, count.got)
		}
	}
}

// seedRepositoryAndTask inserts the repository and the task the tests of the
// items migration hang everything else on.
func seedRepositoryAndTask(t *testing.T, db *sql.DB) {
	t.Helper()

	const insertRepository = `INSERT INTO repositories (id, owner, name, path, created_at)
		VALUES ('repo-1', 'acme', 'api', '/code/api', '2026-09-06T10:00:00Z')`
	const insertTask = `INSERT INTO tasks
		(id, repository_id, name, initial_context, stage, artifacts_dir, created_at, updated_at, revisiting)
		VALUES ('task-1', 'repo-1', 'one', 'context', 'implementation', '/data/x',
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z', 0)`
	for _, stmt := range []string{insertRepository, insertTask} {
		if _, err := db.ExecContext(t.Context(), stmt); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}
}

// seedItemRecords fills what belongs to an item: two sessions with an entry
// each, a worktree and a situation. column is what the owner is called in this
// version of the schema.
func seedItemRecords(t *testing.T, db *sql.DB, itemID, column string) {
	t.Helper()

	statements := []struct {
		subject string
		sql     string
	}{
		{"first session", `INSERT INTO sessions (id, ` + column + `, stage, created_at, updated_at)
			VALUES ('sess-1', ?, 'prd', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`},
		{"second session", `INSERT INTO sessions (id, ` + column + `, stage, created_at, updated_at)
			VALUES ('sess-2', ?, 'implementation', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`},
		{"first entry", `INSERT INTO transcript_entries (id, session_id, seq, turn_id, kind, payload, created_at)
			VALUES ('entry-1', 'sess-1', 1, 'turn-1', 'user', '{}', '2026-09-06T10:00:00Z')`},
		{"second entry", `INSERT INTO transcript_entries (id, session_id, seq, turn_id, kind, payload, created_at)
			VALUES ('entry-2', 'sess-2', 1, 'turn-2', 'user', '{}', '2026-09-06T10:00:00Z')`},
		{"worktree", `INSERT INTO worktrees (` + column + `, repo_path, path, branch, base, created_at)
			VALUES (?, '/code/api', '/data/worktrees/acme/api/one', 'one', 'origin/main', '2026-09-06T10:00:00Z')`},
		{"situation", `INSERT INTO situations (` + column + `, place, id, kind, started_at)
			VALUES (?, 'stage:implementation', 'sit-1', 'reply', '2026-09-06T10:00:00Z')`},
	}
	for _, statement := range statements {
		args := []any{}
		if strings.Contains(statement.sql, "?") {
			args = append(args, itemID)
		}
		if _, err := db.ExecContext(t.Context(), statement.sql, args...); err != nil {
			t.Fatalf("insert %s: %v", statement.subject, err)
		}
	}
}

// itemCount is how many rows of one table belong to an item, and how many the
// test wants there.
type itemCount struct {
	subject   string
	got, want int
}

// itemCounts counts what belongs to an item in the schema the items migration
// left: its sessions, their entries, its worktree and its situations.
func itemCounts(t *testing.T, db *sql.DB, itemID string) []itemCount {
	t.Helper()

	queries := []struct {
		subject string
		query   string
		want    int
	}{
		{"sessions", `SELECT count(*) FROM sessions WHERE item_id = ?`, 2},
		{"entries", `SELECT count(*) FROM transcript_entries
			WHERE session_id IN (SELECT id FROM sessions WHERE item_id = ?)`, 2},
		{"worktrees", `SELECT count(*) FROM worktrees WHERE item_id = ?`, 1},
		{"situations", `SELECT count(*) FROM situations WHERE item_id = ?`, 1},
	}
	counts := make([]itemCount, 0, len(queries))
	for _, q := range queries {
		var got int
		if err := db.QueryRowContext(t.Context(), q.query, itemID).Scan(&got); err != nil {
			t.Fatalf("count %s: %v", q.subject, err)
		}
		counts = append(counts, itemCount{subject: q.subject, got: got, want: q.want})
	}
	return counts
}

// seedLegacyTask inserts a task the way a version with workspaces stored it.
// An empty repoPath is a task at the root of its workspace, an empty archivedAt
// a task that is still active.
func seedLegacyTask(t *testing.T, db *sql.DB, id, name, repoPath, archivedAt string) {
	t.Helper()

	const insert = `INSERT INTO tasks
		(id, workspace_path, name, repo_path, initial_context, stage, artifacts_dir, archived_at,
			created_at, updated_at, revisiting)
		VALUES (?, '/ws', ?, ?, 'context', 'implementation', ?, ?,
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z', 0)`

	_, err := db.ExecContext(t.Context(), insert, id, name, nullString(repoPath),
		"/data/workspaces/ws/"+name, nullString(archivedAt))
	if err != nil {
		t.Fatalf("insert task %s: %v", id, err)
	}
}

// readRepositories returns the registered repositories, in insertion order.
func readRepositories(t *testing.T, db *sql.DB) []repository.Repository {
	t.Helper()

	rows, err := db.QueryContext(t.Context(), `SELECT `+repositoryColumns+` FROM repositories ORDER BY id`)
	if err != nil {
		t.Fatalf("query repositories: %v", err)
	}
	defer func() { _ = rows.Close() }()

	var list []repository.Repository
	for rows.Next() {
		repo, scanErr := scanRepository(rows)
		if scanErr != nil {
			t.Fatalf("scan repository: %v", scanErr)
		}
		list = append(list, repo)
	}
	if err = rows.Err(); err != nil {
		t.Fatalf("query repositories: %v", err)
	}
	return list
}

// readTaskRepositories returns the repository and the artifact folder of every
// task left in the database, by task id.
func readTaskRepositories(t *testing.T, db *sql.DB) map[string][2]string {
	t.Helper()

	const query = `SELECT id, repository_id, artifacts_dir FROM tasks ORDER BY id`
	rows, err := db.QueryContext(t.Context(), query)
	if err != nil {
		t.Fatalf("query tasks: %v", err)
	}
	defer func() { _ = rows.Close() }()

	got := map[string][2]string{}
	for rows.Next() {
		var (
			id, artifactsDir string
			repositoryID     sql.NullString
		)
		if scanErr := rows.Scan(&id, &repositoryID, &artifactsDir); scanErr != nil {
			t.Fatalf("scan task: %v", scanErr)
		}
		got[id] = [2]string{repositoryID.String, artifactsDir}
	}
	if err = rows.Err(); err != nil {
		t.Fatalf("query tasks: %v", err)
	}
	return got
}

// seedLegacyRecords fills the rows of a task that 0013 rewrites: its step, its
// sessions, its PR run, its worktree and its situation.
func seedLegacyRecords(t *testing.T, db *sql.DB, id string) {
	t.Helper()

	statements := []struct {
		subject string
		sql     string
	}{
		{"step", `INSERT INTO steps (task_id, number, status, block_reason, block_files, created_at, updated_at)
			VALUES (?, 1, 'blocked', 'no_repository', 0, '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`},
		{"pr session", `INSERT INTO sessions (id, task_id, stage, created_at, updated_at)
			VALUES ('sess-pr', ?, 'pr:web', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`},
		{"pr review session", `INSERT INTO sessions (id, task_id, stage, created_at, updated_at)
			VALUES ('sess-review', ?, 'pr_review:web', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`},
		{"pr run", `INSERT INTO pr_runs (task_id, repo_path, status, created_at, updated_at)
			VALUES (?, '/ws/api', 'skipped', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`},
		{"worktree", `INSERT INTO worktrees (task_id, repo_path, path, branch, base, created_at)
			VALUES (?, '/ws/api', '/ws/.myspec/worktrees/api/one', 'one', 'origin/dev', '2026-09-06T10:00:00Z')`},
		{"situation", `INSERT INTO situations (task_id, place, id, kind, started_at)
			VALUES (?, 'repo:/ws/api', 'sit-1', 'merge', '2026-09-06T10:00:00Z')`},
		{"recent workspace", `INSERT INTO recent_workspaces (path, name, last_opened_at)
			VALUES ('/ws', 'ws', '2026-09-06T10:00:00Z')`},
	}
	for _, statement := range statements {
		if _, err := db.ExecContext(t.Context(), statement.sql, id); err != nil {
			t.Fatalf("insert %s: %v", statement.subject, err)
		}
	}
}

// readOne is the single text value a query of the migrated database answers.
func readOne(t *testing.T, db *sql.DB, query string) string {
	t.Helper()

	var got string
	if err := db.QueryRowContext(t.Context(), query).Scan(&got); err != nil {
		t.Fatalf("query %q: %v", query, err)
	}
	return got
}

func TestTheRepositoriesMigrationTiesEveryTaskToItsRepository(t *testing.T) {
	t.Parallel()

	db := openAt(t, repositoriesVersion-1)
	seedLegacyTask(t, db, "task-1", "one", "/ws/api", "")
	seedLegacyTask(t, db, "task-2", "root", "", "2026-09-07T10:00:00Z")
	seedLegacyRecords(t, db, "task-1")

	const carried = "/data/tasks/acme/api/one"
	var seen []LegacyTask
	finished := 0
	upgrade := func(_ context.Context, legacy []LegacyTask) (UpgradePlan, error) {
		seen = legacy
		return UpgradePlan{
			Repositories: []repository.Repository{upgradeRepo},
			Tasks:        []UpgradedTask{{ID: "task-1", RepositoryID: upgradeRepo.ID, ArtifactsDir: carried}},
			Discarded:    []string{"task-2"},
			Undo:         func() { t.Error("Undo() called, want the plan to apply") },
			Done:         func() { finished++ },
		}, nil
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), upgrade); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	wantLegacy := []LegacyTask{
		{
			ID: "task-1", Name: "one", WorkspacePath: "/ws", RepoPath: "/ws/api",
			ArtifactsDir: "/data/workspaces/ws/one", CreatedAt: upgradeTime,
		},
		{
			ID: "task-2", Name: "root", WorkspacePath: "/ws",
			ArtifactsDir: "/data/workspaces/ws/root", CreatedAt: upgradeTime,
			ArchivedAt: time.Date(2026, time.September, 7, 10, 0, 0, 0, time.UTC),
		},
	}
	if diff := cmp.Diff(wantLegacy, seen); diff != "" {
		t.Errorf("legacy tasks mismatch (-want +got):\n%s", diff)
	}

	if diff := cmp.Diff([]repository.Repository{upgradeRepo}, readRepositories(t, db)); diff != "" {
		t.Errorf("repositories mismatch (-want +got):\n%s", diff)
	}
	wantTasks := map[string][2]string{"task-1": {upgradeRepo.ID, carried}}
	if diff := cmp.Diff(wantTasks, readTaskRepositories(t, db)); diff != "" {
		t.Errorf("tasks mismatch (-want +got):\n%s", diff)
	}
	if finished != 1 {
		t.Errorf("Done() called %d times, want 1", finished)
	}

	// What 0013 does to the rows of the task that was carried over.
	if got := readOne(t, db, `SELECT stage FROM sessions WHERE id = 'sess-pr'`); got != "pr" {
		t.Errorf("the pr session is at stage %q, want %q", got, "pr")
	}
	if got := readOne(t, db, `SELECT stage FROM sessions WHERE id = 'sess-review'`); got != "pr_review" {
		t.Errorf("the pr review session is at stage %q, want %q", got, "pr_review")
	}
	if got := readOne(t, db, `SELECT place FROM situations WHERE id = 'sit-1'`); got != "pr" {
		t.Errorf("the situation is at place %q, want %q", got, "pr")
	}
	if got := readOne(t, db, `SELECT block_reason FROM steps WHERE task_id = 'task-1'`); got != "git_failed" {
		t.Errorf("the step is blocked for %q, want %q", got, "git_failed")
	}
	// The skipped status has no place left: it reads back as a closed one.
	if got := readOne(t, db, `SELECT status FROM pr_runs WHERE task_id = 'task-1'`); got != "closed" {
		t.Errorf("the pr run is %q, want %q", got, "closed")
	}
	if got := readOne(t, db, `SELECT path FROM worktrees WHERE item_id = 'task-1'`); got == "" {
		t.Error("the worktree of the task is gone, want it carried over")
	}
	const tableQuery = `SELECT count(*) FROM sqlite_master WHERE name IN ('recent_workspaces')`
	var tables int
	if err := db.QueryRowContext(t.Context(), tableQuery).Scan(&tables); err != nil {
		t.Fatalf("query sqlite_master: %v", err)
	}
	if tables != 0 {
		t.Error("recent_workspaces still exists, want the table dropped")
	}
	// A task belongs to one repository, so the columns of the workspace are gone.
	if _, err := db.ExecContext(t.Context(), `SELECT workspace_path FROM tasks`); err == nil {
		t.Error("tasks still has workspace_path, want the column dropped")
	}
}

func TestARefusedUpgradeLeavesTheDatabaseAtTheVersionBefore(t *testing.T) {
	t.Parallel()

	db := openAt(t, repositoriesVersion-1)
	seedLegacyTask(t, db, "task-1", "one", "/ws/api", "")

	refused := errors.New("upgrade: refused, 1 case to resolve")
	upgrade := func(context.Context, []LegacyTask) (UpgradePlan, error) {
		return UpgradePlan{}, refused
	}

	err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), upgrade)
	if !errors.Is(err, refused) {
		t.Fatalf("migrate() = %v, want %v", err, refused)
	}

	version, err := schemaVersion(t.Context(), db)
	if err != nil {
		t.Fatalf("schemaVersion() = %v, want nil", err)
	}
	if version != repositoriesVersion-1 {
		t.Errorf("schemaVersion() = %d, want %d", version, repositoriesVersion-1)
	}

	// The table the migration creates is not there, so nothing it did survived.
	const tableQuery = `SELECT count(*) FROM sqlite_master WHERE name = 'repositories'`
	var tables int
	if err := db.QueryRowContext(t.Context(), tableQuery).Scan(&tables); err != nil {
		t.Fatalf("query sqlite_master: %v", err)
	}
	if tables != 0 {
		t.Errorf("the repositories table exists, want a refused migration to write nothing")
	}
}

func TestAPlanThatFailsToApplyIsUndone(t *testing.T) {
	t.Parallel()

	db := openAt(t, repositoriesVersion-1)
	seedLegacyTask(t, db, "task-1", "one", "/ws/api", "")

	twin := upgradeRepo
	twin.ID = "repo-2"
	undone := 0
	upgrade := func(context.Context, []LegacyTask) (UpgradePlan, error) {
		return UpgradePlan{
			Repositories: []repository.Repository{upgradeRepo, twin},
			Undo:         func() { undone++ },
			Done:         func() { t.Error("Done() called, want the migration to fail") },
		}, nil
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), upgrade); err == nil {
		t.Fatal("migrate() = nil, want the second repository to be refused")
	}
	if undone != 1 {
		t.Errorf("Undo() called %d times, want 1", undone)
	}

	version, err := schemaVersion(t.Context(), db)
	if err != nil {
		t.Fatalf("schemaVersion() = %v, want nil", err)
	}
	if version != repositoriesVersion-1 {
		t.Errorf("schemaVersion() = %d, want %d", version, repositoriesVersion-1)
	}
}

func TestTasksOfAWorkspaceWithoutAnUpgradeFailTheMigration(t *testing.T) {
	t.Parallel()

	db := openAt(t, repositoriesVersion-1)
	seedLegacyTask(t, db, "task-1", "one", "/ws/api", "")

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), nil); !errors.Is(err, errUpgradeMissing) {
		t.Fatalf("migrate() = %v, want errUpgradeMissing", err)
	}
}

// openAt opens an in-memory database migrated up to version, closed at the end
// of the test.
func openAt(t *testing.T, version int) *sql.DB {
	t.Helper()

	db, err := sql.Open("sqlite", memoryDSN)
	if err != nil {
		t.Fatalf("sql.Open() = %v, want nil", err)
	}
	db.SetMaxOpenConns(1)
	t.Cleanup(func() {
		if closeErr := db.Close(); closeErr != nil {
			t.Errorf("Close() = %v, want nil", closeErr)
		}
	})

	migrations, err := loadMigrations(migrationsFS)
	if err != nil {
		t.Fatalf("loadMigrations() = %v, want nil", err)
	}
	for _, m := range migrations {
		if m.version > version {
			break
		}
		if err := apply(t.Context(), db, m, nil); err != nil {
			t.Fatalf("apply(%s) = %v, want nil", m.file, err)
		}
	}
	return db
}

func TestMigrateMarksTheSummaryOfThePassesPublishedBeforeIt(t *testing.T) {
	t.Parallel()

	db := openAt(t, reviewScreenVersion-1)
	seedRepositoryAndTask(t, db)
	const insertReview = `INSERT INTO reviews
		(id, repository_id, number, title, author, url, head_branch, base_branch, mode, artifacts_dir,
			created_at, updated_at)
		VALUES ('review-1', 'repo-1', 7, 'Read the boards', 'colleague', 'https://github.com/acme/api/pull/7',
			'boards', 'main', 'publish', '/data/reviews/acme/api/pr-7-abcdef12',
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	const insertPass = `INSERT INTO review_passes (review_id, pass, summary, published_at, created_at)
		VALUES ('review-1', ?, ?, ?, '2026-09-06T10:00:00Z')`
	const insertFinding = `INSERT INTO review_findings (review_id, pass, number, original, text)
		VALUES ('review-1', 1, 1, 'the line is wrong', 'the line is wrong')`
	if _, err := db.ExecContext(t.Context(), insertReview); err != nil {
		t.Fatalf("insert review: %v", err)
	}
	passes := []struct {
		number      int
		summary     string
		publishedAt any
	}{
		{1, "Two things to fix.", "2026-09-06T11:00:00Z"},
		{2, "  \n ", "2026-09-06T12:00:00Z"},
		{3, "Not sent yet.", nil},
		// Only the characters strings.TrimSpace takes, with no space: SQLite's
		// trim with no characters given would keep them.
		{4, "\n\t\r\n", "2026-09-06T13:00:00Z"},
	}
	for _, pass := range passes {
		if _, err := db.ExecContext(t.Context(), insertPass, pass.number, pass.summary, pass.publishedAt); err != nil {
			t.Fatalf("insert pass %d: %v", pass.number, err)
		}
	}
	if _, err := db.ExecContext(t.Context(), insertFinding); err != nil {
		t.Fatalf("insert finding: %v", err)
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	for _, want := range []struct {
		pass      int
		published string
	}{{1, "1"}, {2, "0"}, {3, "0"}, {4, "0"}} {
		query := fmt.Sprintf(`SELECT summary_published FROM review_passes WHERE pass = %d`, want.pass)
		if got := readOne(t, db, query); got != want.published {
			t.Errorf("summary_published of pass %d = %s, want %s", want.pass, got, want.published)
		}
	}
	if got := readOne(t, db, `SELECT title FROM review_findings WHERE number = 1`); got != "" {
		t.Errorf("title of a finding recorded before the column = %q, want it empty", got)
	}
}

func TestTheChainMigrationTakesBackTheApprovalOfAnEpicNeverStarted(t *testing.T) {
	t.Parallel()

	db := openAt(t, chainVersion-1)
	const insertDiscussion = `INSERT INTO discussions
		(id, board_id, board_title, title, initial_context, artifacts_dir, archived_at, created_at, updated_at)
		VALUES (?, 'board-1', 'Board', 'Discussion', 'context', '/data/discussions/x', ?,
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	const insertDraft = `INSERT INTO discussion_drafts
		(discussion_id, draft_id, position, kind, source, owner, name, repository_original, decision, publish_error, outcome)
		VALUES (?, ?, 0, ?, 'agent', 'acme', 'web', 'acme/web', ?, ?, ?)`
	for _, d := range []struct {
		id       string
		archived any
	}{{"active", nil}, {"archived", "2026-09-07T10:00:00Z"}} {
		if _, err := db.ExecContext(t.Context(), insertDiscussion, d.id, d.archived); err != nil {
			t.Fatalf("insert discussion %s: %v", d.id, err)
		}
	}
	drafts := []struct {
		discussion, id, kind, decision, failure, outcome string
	}{
		{"active", "failed", "epic", "approved", "Couldn't write to GitHub: boom", ""},
		{"active", "waiting", "epic", "approved", "", ""},
		{"active", "started", "epic", "approved", "", "created"},
		{"active", "card", "new", "approved", "", ""},
		{"active", "discarded", "epic", "discarded", "", ""},
		{"archived", "old", "epic", "approved", "", ""},
	}
	for _, d := range drafts {
		if _, err := db.ExecContext(t.Context(), insertDraft, d.discussion, d.id, d.kind, d.decision, d.failure, d.outcome); err != nil {
			t.Fatalf("insert draft %s: %v", d.id, err)
		}
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	for id, want := range map[string]string{
		"failed":    "|",
		"waiting":   "|",
		"started":   "approved|",
		"card":      "approved|",
		"discarded": "discarded|",
		"old":       "approved|",
	} {
		query := fmt.Sprintf(`SELECT decision || '|' || publish_error FROM discussion_drafts WHERE draft_id = '%s'`, id)
		if got := readOne(t, db, query); got != want {
			t.Errorf("decision|publish_error of %s = %q, want %q", id, got, want)
		}
	}
}

func TestTheInitialImagesMigrationGivesEveryTaskAndDiscussionAnEmptyList(t *testing.T) {
	t.Parallel()

	db := openAt(t, prReviewFixesVersion)
	if _, err := db.ExecContext(t.Context(), `INSERT INTO repositories (id, owner, name, path, created_at)
		VALUES ('repo-1', 'acme', 'api', '/code/api', '2026-09-06T10:00:00Z')`); err != nil {
		t.Fatalf("insert repository: %v", err)
	}
	if _, err := db.ExecContext(t.Context(), `INSERT INTO tasks
		(id, repository_id, name, initial_context, stage, artifacts_dir, created_at, updated_at)
		VALUES ('t-1', 'repo-1', 'task', 'context', 'prd', '/data/x',
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`); err != nil {
		t.Fatalf("insert task: %v", err)
	}
	if _, err := db.ExecContext(t.Context(), `INSERT INTO discussions
		(id, board_id, board_title, title, initial_context, artifacts_dir, created_at, updated_at)
		VALUES ('d-1', 'board-1', 'Board', 'Discussion', 'context', '/data/discussions/x',
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`); err != nil {
		t.Fatalf("insert discussion: %v", err)
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	if got := readOne(t, db, `SELECT initial_images FROM tasks WHERE id = 't-1'`); got != "[]" {
		t.Errorf("initial_images of the task = %q, want %q", got, "[]")
	}
	if got := readOne(t, db, `SELECT initial_images FROM discussions WHERE id = 'd-1'`); got != "[]" {
		t.Errorf("initial_images of the discussion = %q, want %q", got, "[]")
	}
}

func TestTheRoundsMigrationPutsEveryDraftInTheFirstRound(t *testing.T) {
	t.Parallel()

	db := openAt(t, roundsVersion-1)
	const insertDiscussion = `INSERT INTO discussions
		(id, board_id, board_title, title, initial_context, artifacts_dir, archived_at, created_at, updated_at)
		VALUES (?, 'board-1', 'Board', 'Discussion', 'context', '/data/discussions/x', ?,
			'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`
	const insertDraft = `INSERT INTO discussion_drafts
		(discussion_id, draft_id, position, kind, source, owner, name, repository_original, decision, outcome)
		VALUES (?, ?, 0, 'new', 'agent', 'acme', 'web', 'acme/web', ?, ?)`
	for _, d := range []struct {
		id       string
		archived any
	}{{"active", nil}, {"archived", "2026-09-07T10:00:00Z"}} {
		if _, err := db.ExecContext(t.Context(), insertDiscussion, d.id, d.archived); err != nil {
			t.Fatalf("insert discussion %s: %v", d.id, err)
		}
	}
	drafts := []struct{ discussion, id, decision, outcome string }{
		{"active", "active-published", "approved", "created"},
		{"active", "active-open", "", ""},
		{"archived", "archived-published", "approved", "updated"},
		{"archived", "archived-open", "", ""},
	}
	for _, d := range drafts {
		if _, err := db.ExecContext(t.Context(), insertDraft, d.discussion, d.id, d.decision, d.outcome); err != nil {
			t.Fatalf("insert draft %s: %v", d.id, err)
		}
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	for _, d := range drafts {
		query := fmt.Sprintf(`SELECT round || '|' || revised_reading || '|' || approval_cleared
			FROM discussion_drafts WHERE draft_id = '%s'`, d.id)
		if got := readOne(t, db, query); got != "1|0|0" {
			t.Errorf("round|revised_reading|approval_cleared of %s = %q, want %q", d.id, got, "1|0|0")
		}
	}
}

func TestTheParallelStepsMigrationKeepsTheWorktreeAndTheDivergenceOfAnItem(t *testing.T) {
	t.Parallel()

	db := openAt(t, parallelStepsVersion-1)
	for _, stmt := range []string{
		`INSERT INTO repositories (id, owner, name, path, created_at)
			VALUES ('repo-1', 'acme', 'api', '/code/api', '2026-09-06T10:00:00Z')`,
		`INSERT INTO tasks
			(id, repository_id, name, initial_context, stage, artifacts_dir, created_at, updated_at)
			VALUES ('t-1', 'repo-1', 'task', 'context', 'prd', '/data/x',
				'2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`,
		`INSERT INTO worktrees (item_id, repo_path, path, branch, base, created_at)
			VALUES ('t-1', '/code/api', '/data/wt/task', 'task', 'origin/main', '2026-09-06T11:00:00Z')`,
		`INSERT INTO divergences (item_id, stage, kind, facts, started_at)
			VALUES ('t-1', 'step:2', 'commit_missing', '{"branch":"task"}', '2026-09-06T12:00:00Z')`,
		`INSERT INTO steps (task_id, number, status, created_at, updated_at) VALUES
			('t-1', 1, 'done', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z'),
			('t-1', 2, 'committing', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z'),
			('t-1', 3, 'preparing', '2026-09-06T10:00:00Z', '2026-09-06T10:00:00Z')`,
	} {
		if _, err := db.ExecContext(t.Context(), stmt); err != nil {
			t.Fatalf("seed %q: %v", stmt, err)
		}
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	const worktreeQuery = `SELECT step || '|' || repo_path || '|' || path || '|' || branch || '|' || base || '|' || created_at
		FROM worktrees WHERE item_id = 't-1'`
	if got, want := readOne(t, db, worktreeQuery),
		"0|/code/api|/data/wt/task|task|origin/main|2026-09-06T11:00:00Z"; got != want {
		t.Errorf("worktree = %q, want %q", got, want)
	}
	const divergenceQuery = `SELECT stage || '|' || kind || '|' || facts || '|' || started_at
		FROM divergences WHERE item_id = 't-1'`
	if got, want := readOne(t, db, divergenceQuery),
		`step:2|commit_missing|{"branch":"task"}|2026-09-06T12:00:00Z`; got != want {
		t.Errorf("divergence = %q, want %q", got, want)
	}
	if got := readOne(t, db, `SELECT paused_at FROM tasks WHERE id = 't-1'`); got != "" {
		t.Errorf("paused_at = %q, want empty", got)
	}
	// Only the step already running finishes in the worktree of the task.
	const legacyQuery = `SELECT group_concat(number || ':' || in_task_worktree, ',') FROM
		(SELECT number, in_task_worktree FROM steps WHERE task_id = 't-1' ORDER BY number)`
	if got, want := readOne(t, db, legacyQuery), "1:0,2:1,3:0"; got != want {
		t.Errorf("in_task_worktree = %q, want %q", got, want)
	}
}

func TestTheLocalBoardsMigrationKeepsTheDraftsOfTheNewDiscussionDialog(t *testing.T) {
	t.Parallel()

	db := openAt(t, localBoardsVersion-1)
	for _, stmt := range []string{
		`INSERT INTO boards (id, owner, owner_type, number, title, url, created_at)
			VALUES ('b-1', 'acme', 'organization', 1, 'Board', 'https://example.test', '2026-09-06T10:00:00Z')`,
		`INSERT INTO new_discussion_drafts (id, board_id, title, text, created_at, saved_at)
			VALUES ('d-1', 'b-1', 'Title', 'Text', '2026-09-06T10:00:00Z', '2026-09-06T11:00:00Z')`,
	} {
		if _, err := db.ExecContext(t.Context(), stmt); err != nil {
			t.Fatalf("seed %q: %v", stmt, err)
		}
	}

	if err := migrate(t.Context(), db, slog.New(slog.DiscardHandler), carryOver(t)); err != nil {
		t.Fatalf("migrate() = %v, want nil", err)
	}

	const query = `SELECT id || '|' || board_id || '|' || title || '|' || text || '|' || created_at || '|' || saved_at
		FROM new_discussion_drafts`
	if got, want := readOne(t, db, query), "d-1|b-1|Title|Text|2026-09-06T10:00:00Z|2026-09-06T11:00:00Z"; got != want {
		t.Errorf("draft = %q, want %q", got, want)
	}
	// A draft of a board that is in no table of boards is allowed: it may be
	// of a local board.
	if _, err := db.ExecContext(t.Context(), `INSERT INTO new_discussion_drafts
		(id, board_id, title, text, created_at, saved_at) VALUES ('d-2', 'local-1', '', '', 'now', 'now')`); err != nil {
		t.Errorf("insert draft of another board = %v, want nil", err)
	}
	if got := readOne(t, db, `SELECT count(*) FROM local_boards`); got != "0" {
		t.Errorf("local boards = %q, want 0", got)
	}
}
