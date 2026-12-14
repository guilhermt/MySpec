package store_test

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/board"
	"github.com/guilhermt/myspec/internal/deploys"
	"github.com/guilhermt/myspec/internal/store"
)

// deployEnvironments is a two-environment configuration.
func deployEnvironments(first, second string) []deploys.Environment {
	return []deploys.Environment{
		{Name: "Development", Branch: first, WorkflowID: 11, WorkflowName: "Deploy dev", WorkflowPath: ".github/workflows/dev.yml"},
		{Name: "Production", Branch: second, WorkflowID: 12, WorkflowName: "Deploy prod", WorkflowPath: ".github/workflows/prod.yml"},
	}
}

// listDeployConfigs reads the stored configurations, failing the test on error.
func listDeployConfigs(t *testing.T, s *store.Store) []deploys.BoardConfig {
	t.Helper()

	configs, err := s.Deploys.ListDeployConfigs(t.Context())
	if err != nil {
		t.Fatalf("ListDeployConfigs() = %v, want nil", err)
	}
	return configs
}

// saveDeployConfig stores a configuration, failing the test on error.
func saveDeployConfig(t *testing.T, s *store.Store, c deploys.BoardConfig) {
	t.Helper()

	if err := s.Deploys.SaveDeployConfig(t.Context(), c); err != nil {
		t.Fatalf("SaveDeployConfig(%s) = %v, want nil", c.BoardID, err)
	}
}

// newDeployStore opens a store with a board that manages the web and api
// repositories.
func newDeployStore(t *testing.T) *store.Store {
	t.Helper()

	s := newStoreWithRepositories(t)
	insertBoard(t, s, newBoard("board-1", "Roadmap", 1),
		board.Link{RepositoryID: webRepo},
		board.Link{RepositoryID: apiRepo},
	)
	return s
}

func TestDeploysSaveAndList(t *testing.T) {
	t.Parallel()
	s := newDeployStore(t)

	want := deploys.BoardConfig{
		BoardID: "board-1",
		Enabled: true,
		Repositories: []deploys.RepositoryConfig{
			{RepositoryID: apiRepo, Environments: deployEnvironments("dev", "main")},
			{RepositoryID: webRepo, Environments: deployEnvironments("develop", "release")},
		},
	}
	saveDeployConfig(t, s, want)

	if diff := cmp.Diff([]deploys.BoardConfig{want}, listDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
}

func TestDeploysListIsEmptyWithoutConfigs(t *testing.T) {
	t.Parallel()
	s := newDeployStore(t)

	if got := listDeployConfigs(t, s); len(got) != 0 {
		t.Errorf("ListDeployConfigs() = %v, want empty", got)
	}
}

func TestDeploysSaveAgainReplacesTheWholeList(t *testing.T) {
	t.Parallel()
	s := newDeployStore(t)

	saveDeployConfig(t, s, deploys.BoardConfig{
		BoardID: "board-1",
		Enabled: true,
		Repositories: []deploys.RepositoryConfig{
			{RepositoryID: apiRepo, Environments: deployEnvironments("dev", "main")},
			{RepositoryID: webRepo, Environments: deployEnvironments("dev", "main")},
		},
	})
	want := deploys.BoardConfig{
		BoardID: "board-1",
		Repositories: []deploys.RepositoryConfig{
			{RepositoryID: webRepo, Environments: deployEnvironments("staging", "prod")},
		},
	}
	saveDeployConfig(t, s, want)

	if diff := cmp.Diff([]deploys.BoardConfig{want}, listDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
}

func TestDeploysDeleteBoardRemovesTheConfiguration(t *testing.T) {
	t.Parallel()
	s := newDeployStore(t)

	saveDeployConfig(t, s, deploys.BoardConfig{
		BoardID:      "board-1",
		Enabled:      true,
		Repositories: []deploys.RepositoryConfig{{RepositoryID: webRepo, Environments: deployEnvironments("dev", "main")}},
	})
	if err := s.Boards.DeleteBoard(t.Context(), "board-1", []board.Release{{RepositoryID: webRepo}, {RepositoryID: apiRepo}}); err != nil {
		t.Fatalf("DeleteBoard() = %v, want nil", err)
	}

	if got := listDeployConfigs(t, s); len(got) != 0 {
		t.Errorf("ListDeployConfigs() = %v, want empty", got)
	}
}

func TestDeploysRemovingTheRepositoryRemovesItsRow(t *testing.T) {
	t.Parallel()
	s := newDeployStore(t)

	saveDeployConfig(t, s, deploys.BoardConfig{
		BoardID: "board-1",
		Enabled: true,
		Repositories: []deploys.RepositoryConfig{
			{RepositoryID: apiRepo, Environments: deployEnvironments("dev", "main")},
			{RepositoryID: webRepo, Environments: deployEnvironments("dev", "main")},
		},
	})
	if err := s.Repositories.Delete(t.Context(), webRepo); err != nil {
		t.Fatalf("Delete() = %v, want nil", err)
	}

	got := listDeployConfigs(t, s)
	if len(got) != 1 || len(got[0].Repositories) != 1 || got[0].Repositories[0].RepositoryID != apiRepo {
		t.Errorf("ListDeployConfigs() = %+v, want only the api repository", got)
	}
}

// listLocalDeployConfigs reads the stored local configurations, failing the
// test on error.
func listLocalDeployConfigs(t *testing.T, s *store.Store) []deploys.BoardConfig {
	t.Helper()

	configs, err := s.Deploys.ListLocalDeployConfigs(t.Context())
	if err != nil {
		t.Fatalf("ListLocalDeployConfigs() = %v, want nil", err)
	}
	return configs
}

// saveLocalDeployConfig stores a local configuration, failing the test on
// error.
func saveLocalDeployConfig(t *testing.T, s *store.Store, c deploys.BoardConfig) {
	t.Helper()

	if err := s.Deploys.SaveLocalDeployConfig(t.Context(), c); err != nil {
		t.Fatalf("SaveLocalDeployConfig(%s) = %v, want nil", c.BoardID, err)
	}
}

// localConfig is the configuration of a local board that marks the repositories.
func localConfig(boardID string, enabled bool, first string, repositoryIDs ...string) deploys.BoardConfig {
	c := deploys.BoardConfig{BoardID: boardID, Enabled: enabled, Repositories: []deploys.RepositoryConfig{}}
	for _, id := range repositoryIDs {
		c.Repositories = append(c.Repositories, deploys.RepositoryConfig{RepositoryID: id, Environments: deployEnvironments(first, "main")})
	}
	return c
}

// newLocalDeployStore opens a store with two local boards over the web and api
// repositories.
func newLocalDeployStore(t *testing.T) *store.Store {
	t.Helper()

	s := newStoreWithRepositories(t)
	insertLocalBoard(t, s, newLocalBoard("lb-1", "Roadmap"))
	insertLocalBoard(t, s, newLocalBoard("lb-2", "Infra"))
	return s
}

func TestLocalDeploysSaveAndList(t *testing.T) {
	t.Parallel()
	s := newLocalDeployStore(t)

	want := localConfig("lb-1", true, "dev", apiRepo, webRepo)
	saveLocalDeployConfig(t, s, want)

	if diff := cmp.Diff([]deploys.BoardConfig{want}, listLocalDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListLocalDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
	if got := listDeployConfigs(t, s); len(got) != 0 {
		t.Errorf("ListDeployConfigs() = %v, want empty", got)
	}
}

func TestLocalDeploysListIsEmptyWithoutConfigs(t *testing.T) {
	t.Parallel()
	s := newLocalDeployStore(t)

	if got := listLocalDeployConfigs(t, s); got != nil {
		t.Errorf("ListLocalDeployConfigs() = %v, want nil", got)
	}
}

func TestLocalDeploysShareTheEnvironmentsOfARepositoryBetweenBoards(t *testing.T) {
	t.Parallel()
	s := newLocalDeployStore(t)

	saveLocalDeployConfig(t, s, localConfig("lb-1", true, "dev", apiRepo))
	saveLocalDeployConfig(t, s, localConfig("lb-2", false, "staging", apiRepo, webRepo))

	want := []deploys.BoardConfig{
		localConfig("lb-1", true, "staging", apiRepo),
		localConfig("lb-2", false, "staging", apiRepo, webRepo),
	}
	if diff := cmp.Diff(want, listLocalDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListLocalDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
}

func TestLocalDeploysUncheckingKeepsTheEnvironmentsAnotherBoardMarks(t *testing.T) {
	t.Parallel()
	s := newLocalDeployStore(t)
	saveLocalDeployConfig(t, s, localConfig("lb-1", true, "dev", apiRepo, webRepo))
	saveLocalDeployConfig(t, s, localConfig("lb-2", true, "dev", apiRepo))

	saveLocalDeployConfig(t, s, localConfig("lb-1", true, "dev", webRepo))

	want := []deploys.BoardConfig{
		localConfig("lb-1", true, "dev", webRepo),
		localConfig("lb-2", true, "dev", apiRepo),
	}
	if diff := cmp.Diff(want, listLocalDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListLocalDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
}

func TestLocalDeploysUncheckingTheLastMarkDeletesTheEnvironments(t *testing.T) {
	t.Parallel()
	s := newLocalDeployStore(t)
	saveLocalDeployConfig(t, s, localConfig("lb-1", true, "dev", apiRepo))

	saveLocalDeployConfig(t, s, localConfig("lb-1", true, "dev"))
	// Marking it again starts from the environments saved now.
	saveLocalDeployConfig(t, s, localConfig("lb-2", true, "fresh", apiRepo))

	want := []deploys.BoardConfig{localConfig("lb-1", true, "dev"), localConfig("lb-2", true, "fresh", apiRepo)}
	if diff := cmp.Diff(want, listLocalDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListLocalDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
}

func TestLocalDeploysUpdateLocalBoardWithoutTheRepositoryDropsTheMark(t *testing.T) {
	t.Parallel()
	s := newLocalDeployStore(t)
	saveLocalDeployConfig(t, s, localConfig("lb-1", true, "dev", apiRepo, webRepo))
	saveLocalDeployConfig(t, s, localConfig("lb-2", true, "dev", webRepo))

	if err := s.LocalBoards.UpdateLocalBoard(t.Context(), newLocalBoard("lb-1", "Roadmap", apiRepo)); err != nil {
		t.Fatalf("UpdateLocalBoard() = %v, want nil", err)
	}
	if err := s.LocalBoards.UpdateLocalBoard(t.Context(), newLocalBoard("lb-2", "Infra", apiRepo)); err != nil {
		t.Fatalf("UpdateLocalBoard() = %v, want nil", err)
	}

	// web lost its last mark and its environments; api was never marked by lb-2.
	want := []deploys.BoardConfig{localConfig("lb-1", true, "dev", apiRepo), localConfig("lb-2", true, "dev")}
	if diff := cmp.Diff(want, listLocalDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListLocalDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
}

func TestLocalDeploysUpdateLocalBoardKeepsTheMarksOfTheRepositoriesItKeeps(t *testing.T) {
	t.Parallel()
	s := newLocalDeployStore(t)
	want := localConfig("lb-1", true, "dev", apiRepo, webRepo)
	saveLocalDeployConfig(t, s, want)

	if err := s.LocalBoards.UpdateLocalBoard(t.Context(), newLocalBoard("lb-1", "Renamed")); err != nil {
		t.Fatalf("UpdateLocalBoard() = %v, want nil", err)
	}

	if diff := cmp.Diff([]deploys.BoardConfig{want}, listLocalDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListLocalDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
}

func TestLocalDeploysDeleteLocalBoardTakesItsMarksAndOnlyTheEnvironmentsNoOneElseMarks(t *testing.T) {
	t.Parallel()
	s := newLocalDeployStore(t)
	saveLocalDeployConfig(t, s, localConfig("lb-1", true, "dev", apiRepo, webRepo))
	saveLocalDeployConfig(t, s, localConfig("lb-2", true, "dev", apiRepo))

	if err := s.LocalBoards.DeleteLocalBoard(t.Context(), "lb-1"); err != nil {
		t.Fatalf("DeleteLocalBoard() = %v, want nil", err)
	}

	if diff := cmp.Diff([]deploys.BoardConfig{localConfig("lb-2", true, "dev", apiRepo)}, listLocalDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListLocalDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
	if err := s.LocalBoards.DeleteLocalBoard(t.Context(), "lb-2"); err != nil {
		t.Fatalf("DeleteLocalBoard() = %v, want nil", err)
	}
	if got := listLocalDeployConfigs(t, s); got != nil {
		t.Errorf("ListLocalDeployConfigs() = %v, want nil", got)
	}
	// The environments went too: a new mark starts from its own.
	insertLocalBoard(t, s, newLocalBoard("lb-3", "New"))
	saveLocalDeployConfig(t, s, localConfig("lb-3", true, "fresh", apiRepo))
	if diff := cmp.Diff([]deploys.BoardConfig{localConfig("lb-3", true, "fresh", apiRepo)}, listLocalDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListLocalDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
}

func TestLocalDeploysAGitHubBoardLinkingTheRepositoryDropsMarksAndEnvironments(t *testing.T) {
	t.Parallel()
	for _, update := range []bool{false, true} {
		name := "insert"
		if update {
			name = "update"
		}
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s := newLocalDeployStore(t)
			saveLocalDeployConfig(t, s, localConfig("lb-1", true, "dev", apiRepo, webRepo))
			saveLocalDeployConfig(t, s, localConfig("lb-2", true, "dev", apiRepo))

			b := newBoard("board-1", "GitHub", 1)
			if update {
				insertBoard(t, s, b)
				b.Title = "GitHub board"
				if err := s.Boards.UpdateBoard(t.Context(), b, []board.Link{{RepositoryID: apiRepo}}, nil); err != nil {
					t.Fatalf("UpdateBoard() = %v, want nil", err)
				}
			} else {
				insertBoard(t, s, b, board.Link{RepositoryID: apiRepo})
			}

			want := []deploys.BoardConfig{localConfig("lb-1", true, "dev", webRepo), localConfig("lb-2", true, "dev")}
			if diff := cmp.Diff(want, listLocalDeployConfigs(t, s)); diff != "" {
				t.Errorf("ListLocalDeployConfigs() mismatch (-want +got):\n%s", diff)
			}
		})
	}
}

func TestLocalDeploysRemovingTheRepositoryRemovesItsMarksAndEnvironments(t *testing.T) {
	t.Parallel()
	s := newLocalDeployStore(t)
	saveLocalDeployConfig(t, s, localConfig("lb-1", true, "dev", apiRepo, webRepo))

	if err := s.Repositories.Delete(t.Context(), webRepo); err != nil {
		t.Fatalf("Delete() = %v, want nil", err)
	}

	if diff := cmp.Diff([]deploys.BoardConfig{localConfig("lb-1", true, "dev", apiRepo)}, listLocalDeployConfigs(t, s)); diff != "" {
		t.Errorf("ListLocalDeployConfigs() mismatch (-want +got):\n%s", diff)
	}
}
