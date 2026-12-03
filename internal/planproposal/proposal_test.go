package planproposal_test

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/planproposal"
)

// example is the body of the proposal the plan prompt shows.
const example = "1 | M | Data model | none\n2 | L | API | 1\n3 | M | Settings screen | 2\n4 | S | Docs | 1"

// exampleSteps are the steps of example.
func exampleSteps() []planproposal.Step {
	return []planproposal.Step{
		{Number: 1, Title: "Data model", Size: "M", DependsOn: []int{}},
		{Number: 2, Title: "API", Size: "L", DependsOn: []int{1}},
		{Number: 3, Title: "Settings screen", Size: "M", DependsOn: []int{2}},
		{Number: 4, Title: "Docs", Size: "S", DependsOn: []int{1}},
	}
}

func TestParseReadsTheSteps(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		source string
		want   []planproposal.Step
	}{
		{"the example of the prompt", example, exampleSteps()},
		{
			"repeated dependencies dropped and sorted",
			"1 | S | A | none\n2 | S | B | none\n3 | M | C | 2, 1,2",
			[]planproposal.Step{
				{Number: 1, Title: "A", Size: "S", DependsOn: []int{}},
				{Number: 2, Title: "B", Size: "S", DependsOn: []int{}},
				{Number: 3, Title: "C", Size: "M", DependsOn: []int{1, 2}},
			},
		},
		{
			"numbers not contiguous, sorted by number",
			"10 | L | Later | 3\n3 | S | First | NONE",
			[]planproposal.Step{
				{Number: 3, Title: "First", Size: "S", DependsOn: []int{}},
				{Number: 10, Title: "Later", Size: "L", DependsOn: []int{3}},
			},
		},
		{
			"none in any case, blank lines and spaces ignored",
			"\n  1|S|  A  |None  \n\n2 | M | B |1\n   \n",
			[]planproposal.Step{
				{Number: 1, Title: "A", Size: "S", DependsOn: []int{}},
				{Number: 2, Title: "B", Size: "M", DependsOn: []int{1}},
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			got, err := planproposal.Parse(tt.source)
			if err != nil {
				t.Fatalf("Parse() error = %v, want nil", err)
			}
			if diff := cmp.Diff(tt.want, got); diff != "" {
				t.Errorf("Parse() steps (-want +got):\n%s", diff)
			}
		})
	}
}

func TestParseReportsTheFirstProblem(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name   string
		source string
		want   string
	}{
		{"no steps", "\n  \n", "the proposal has no steps"},
		{"empty", "", "the proposal has no steps"},
		{
			"too few fields, counting blank lines",
			"1 | S | A | none\n\n2 | S | B",
			`line 3: expected "number | size | title | dependencies"`,
		},
		{
			"too many fields",
			"1 | S | A | B | none",
			`line 1: expected "number | size | title | dependencies"`,
		},
		{"number not digits", "1a | S | A | none", `line 1: "1a" is not a step number`},
		{"negative number", "-1 | S | A | none", `line 1: "-1" is not a step number`},
		{"empty number", " | S | A | none", `line 1: "" is not a step number`},
		{"number zero", "0 | S | A | none", "line 1: step numbers start at 1"},
		{"size in lowercase", "2 | m | A | none", "line 1: the size of step 2 must be S, M or L"},
		{"size unknown", "2 | XL | A | none", "line 1: the size of step 2 must be S, M or L"},
		{"no title", "2 | S |   | none", "line 1: step 2 has no title"},
		{
			"empty dependencies",
			"1 | S | A | ",
			`line 1: cannot read the dependencies ""; write none, or step numbers separated by commas`,
		},
		{
			"dependency not a number",
			"1 | S | A | none\n2 | S | B | 1, x",
			`line 2: cannot read the dependencies "1, x"; write none, or step numbers separated by commas`,
		},
		{
			"dependency list with an empty item",
			"1 | S | A | 1,",
			`line 1: cannot read the dependencies "1,"; write none, or step numbers separated by commas`,
		},
		{"the first line wins", "x | S | A | none\n0 | S | B | none", `line 1: "x" is not a step number`},
		{
			"repeated number, the lowest",
			"3 | S | A | none\n2 | S | B | none\n3 | S | C | none\n2 | S | D | none",
			"step 2 appears more than once",
		},
		{"depends on itself", "1 | S | A | none\n2 | S | B | 1, 2", "step 2 depends on itself"},
		{
			"depends on a missing step",
			"1 | S | A | 4\n2 | S | B | 2",
			"step 1 depends on step 4, which is not in the proposal",
		},
		{
			"cycle written from its lowest number",
			"1 | S | A | none\n2 | S | B | 3\n3 | S | C | 4\n4 | S | D | 2",
			"steps depend on each other in a cycle: 2 → 3 → 4 → 2",
		},
		{
			"the first cycle the search finds",
			"1 | S | A | 5\n5 | S | B | 1\n2 | S | C | 3\n3 | S | D | 2",
			"steps depend on each other in a cycle: 1 → 5 → 1",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			steps, err := planproposal.Parse(tt.source)
			if err == nil {
				t.Fatalf("Parse() = %v, want the error %q", steps, tt.want)
			}
			if err.Error() != tt.want {
				t.Errorf("Parse() error = %q, want %q", err, tt.want)
			}
			if steps != nil {
				t.Errorf("Parse() steps = %v, want nil", steps)
			}
		})
	}
}

func TestReadNumbersTheLegibleProposals(t *testing.T) {
	t.Parallel()

	text := "First:\n\n```myspec-plan\n" + example + "\n```\n\nA broken one:\n\n" +
		"```myspec-plan\n1 | S | A | 2\n```\n\nAnd again:\n\n```myspec-plan\n1 | S | A | none\n```\n"
	want := []planproposal.Proposal{
		{Source: example, Number: 3, Steps: exampleSteps()},
		{Source: "1 | S | A | 2", Problem: "step 1 depends on step 2, which is not in the proposal"},
		{
			Source: "1 | S | A | none", Number: 4,
			Steps: []planproposal.Step{{Number: 1, Title: "A", Size: "S", DependsOn: []int{}}},
		},
	}

	got := planproposal.Read(text, 2)
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("Read() (-want +got):\n%s", diff)
	}
	if !got[0].Legible() || got[1].Legible() {
		t.Errorf("Legible() = %v, %v, want true, false", got[0].Legible(), got[1].Legible())
	}
}

func TestReadFindsNothingWithoutProposals(t *testing.T) {
	t.Parallel()

	for _, text := range []string{
		"",
		"Only prose, mentioning myspec-plan.",
		"```go\nfmt.Println()\n```",
		"```mermaid\nflowchart LR\n```myspec-plan\n1 | S | A | none\n```",
	} {
		if got := planproposal.Read(text, 0); got != nil {
			t.Errorf("Read(%q) = %v, want nil", text, got)
		}
	}
}
