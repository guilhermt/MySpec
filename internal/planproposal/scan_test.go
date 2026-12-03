package planproposal_test

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/planproposal"
)

// one is the only step of the proposals below.
var one = []planproposal.Step{{Number: 1, Title: "A", Size: "S", DependsOn: []int{}}}

func TestReadFindsTheFencedBlocks(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		text string
		want []planproposal.Proposal
	}{
		{
			"a block not closed at the end",
			"Here:\n\n```myspec-plan\n1 | S | A | none\n2 | M",
			[]planproposal.Proposal{
				{Source: "1 | S | A | none\n2 | M", Problem: "the proposal block is not closed"},
			},
		},
		{
			"a tilde fence",
			"~~~myspec-plan\n1 | S | A | none\n~~~",
			[]planproposal.Proposal{{Source: "1 | S | A | none", Number: 1, Steps: one}},
		},
		{
			"four backticks closed by five, a shorter fence inside",
			"````myspec-plan\n1 | S | A | none\n```\n`````",
			[]planproposal.Proposal{{
				Source:  "1 | S | A | none\n```",
				Problem: `line 2: expected "number | size | title | dependencies"`,
			}},
		},
		{
			"a backtick fence does not close a tilde block",
			"~~~myspec-plan\n1 | S | A | none\n```\n~~~~",
			[]planproposal.Proposal{{
				Source:  "1 | S | A | none\n```",
				Problem: `line 2: expected "number | size | title | dependencies"`,
			}},
		},
		{
			"the indent of the opening fence taken off the body",
			"  ```myspec-plan\n  1 | S | A | none\n    \n 2 | S | B | 1\n  ```",
			[]planproposal.Proposal{{
				Source: "1 | S | A | none\n  \n2 | S | B | 1", Number: 1,
				Steps: []planproposal.Step{
					{Number: 1, Title: "A", Size: "S", DependsOn: []int{}},
					{Number: 2, Title: "B", Size: "S", DependsOn: []int{1}},
				},
			}},
		},
		{
			"the first word of the info, in any case",
			"```MySpec-Plan extra words\n1 | S | A | none\n```",
			[]planproposal.Proposal{{Source: "1 | S | A | none", Number: 1, Steps: one}},
		},
		{
			"spaces before the info",
			"```  myspec-plan\n1 | S | A | none\n```",
			[]planproposal.Proposal{{Source: "1 | S | A | none", Number: 1, Steps: one}},
		},
		{
			"spaces after the closing fence",
			"```myspec-plan\n1 | S | A | none\n```   \n",
			[]planproposal.Proposal{{Source: "1 | S | A | none", Number: 1, Steps: one}},
		},
		{
			"a fence with text after it does not close",
			"```myspec-plan\n1 | S | A | none\n``` no\n```",
			[]planproposal.Proposal{{
				Source:  "1 | S | A | none\n``` no",
				Problem: `line 2: expected "number | size | title | dependencies"`,
			}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			if diff := cmp.Diff(tt.want, planproposal.Read(tt.text, 0)); diff != "" {
				t.Errorf("Read() (-want +got):\n%s", diff)
			}
		})
	}
}

func TestReadSkipsWhatIsNotAProposalBlock(t *testing.T) {
	t.Parallel()

	for _, text := range []string{
		"```myspec-planned\n1 | S | A | none\n```",
		"```myspec-plan `x`\n1 | S | A | none\n```",
		"    ```myspec-plan\n1 | S | A | none\n    ```",
		"```\nmyspec-plan\n```",
		"x ```myspec-plan\n1 | S | A | none\n```",
	} {
		if got := planproposal.Read(text, 0); got != nil {
			t.Errorf("Read(%q) = %v, want nil", text, got)
		}
	}
}
