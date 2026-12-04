package app

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/prreview"
	"github.com/guilhermt/myspec/internal/task"
)

func TestAReviewThatChangedEvaluatesTheTasksOfItsPullRequestOrEveryOneOnceDeleted(t *testing.T) {
	t.Parallel()

	tasks := []task.Task{
		{ID: "owner", RepositoryID: "repo-1", Stage: task.StagePR},
		{ID: "other-number", RepositoryID: "repo-1", Stage: task.StagePR},
		{ID: "other-repository", RepositoryID: "repo-2", Stage: task.StagePR},
		{ID: "not-opened", RepositoryID: "repo-1", Stage: task.StagePR},
		{ID: "implementing", RepositoryID: "repo-1", Stage: task.StageImplementation},
	}
	numbers := map[string]int{"owner": 7, "other-number": 8, "other-repository": 7, "not-opened": 0, "implementing": 7}
	prRun := func(id string) (task.PRRun, bool) {
		number, ok := numbers[id]
		return task.PRRun{PR: task.PRDetails{Number: number}}, ok
	}

	tests := []struct {
		name   string
		review *prreview.Review
		want   []string
	}{
		{"a known review, active or ended", &prreview.Review{RepositoryID: "repo-1", Number: 7}, []string{"owner"}},
		{"a deleted review", nil, []string{"owner", "other-number", "other-repository"}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			if diff := cmp.Diff(test.want, tasksOfReview(tasks, prRun, test.review)); diff != "" {
				t.Errorf("tasksOfReview() mismatch (-want +got):\n%s", diff)
			}
		})
	}
}
