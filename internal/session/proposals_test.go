package session_test

import (
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/guilhermt/myspec/internal/planproposal"
	"github.com/guilhermt/myspec/internal/prompts"
	"github.com/guilhermt/myspec/internal/session"
)

// twoProposals is a text with two legible proposals and an illegible one
// between them.
const twoProposals = "Two ways:\n\n" +
	"```myspec-plan\n1 | M | Model | none\n2 | S | Docs | 1\n```\n\n" +
	"```myspec-plan\n1 | X | Broken | none\n```\n\n" +
	"```myspec-plan\n1 | L | Everything | none\n```"

// oneProposal is a text with one legible proposal.
const oneProposal = "Revised:\n\n```myspec-plan\n1 | M | Model | none\n2 | M | API | 1\n```"

// plan is the key of the plan conversation of a task.
func plan(taskID string) session.Key { return session.Key{TaskID: taskID, Stage: session.PlanStage} }

// atPlan is the same task in its Plan stage.
func atPlan(info session.TaskInfo) session.TaskInfo {
	info = atStage(info, prompts.StagePlan)
	info.Stage = session.PlanStage
	return info
}

// say sends text to a conversation the fake echoes, and waits for the answer.
func say(t *testing.T, f *fixture, k session.Key, text string) {
	t.Helper()

	f.send(t, k, text)
	f.waitIdle(t, k)
}

// spoken is the speech of a conversation whose text is text.
func spoken(t *testing.T, f *fixture, k session.Key, text string) *session.AssistantEntry {
	t.Helper()

	for _, e := range f.entriesOf(t, k, session.KindAssistant) {
		if e.Assistant.Text == text {
			return e.Assistant
		}
	}
	t.Fatalf("no speech says %q", text)
	return nil
}

// numbers are the numbers of a list of proposals.
func numbers(proposals []planproposal.Proposal) []int {
	out := make([]int, 0, len(proposals))
	for _, p := range proposals {
		out = append(out, p.Number)
	}
	return out
}

func TestTheSpeechOfThePlanConversationRecordsItsProposalsNumbered(t *testing.T) {
	t.Parallel()

	f := newFixture(t, "echo")
	f.open(t, atPlan(taskInfo(t, "t1")))
	say(t, f, plan("t1"), twoProposals)
	say(t, f, plan("t1"), oneProposal)

	first := spoken(t, f, plan("t1"), twoProposals).Proposals
	if diff := cmp.Diff([]int{1, 0, 2}, numbers(first)); diff != "" {
		t.Errorf("numbers of the first speech mismatch (-want +got):\n%s", diff)
	}
	if first[1].Problem != "line 1: the size of step 1 must be S, M or L" {
		t.Errorf("problem = %q, want the size of step 1", first[1].Problem)
	}
	second := spoken(t, f, plan("t1"), oneProposal).Proposals
	if diff := cmp.Diff([]int{3}, numbers(second)); diff != "" {
		t.Errorf("numbers of the second speech mismatch (-want +got):\n%s", diff)
	}
	want := []planproposal.Step{
		{Number: 1, Title: "Model", Size: "M", DependsOn: []int{}},
		{Number: 2, Title: "API", Size: "M", DependsOn: []int{1}},
	}
	if diff := cmp.Diff(want, second[0].Steps); diff != "" {
		t.Errorf("steps mismatch (-want +got):\n%s", diff)
	}
}

func TestOnlyThePlanConversationRecordsProposals(t *testing.T) {
	t.Parallel()

	f := newFixture(t, "echo")
	info := atStage(taskInfo(t, "t1"), prompts.StageTechSpec)
	f.open(t, info)
	say(t, f, info.Key(), twoProposals)

	if got := spoken(t, f, info.Key(), twoProposals).Proposals; got != nil {
		t.Errorf("proposals = %+v, want none in the tech spec conversation", got)
	}
}

func TestPlanProposalsListsTheLegibleOnesInOrder(t *testing.T) {
	t.Parallel()

	f := newFixture(t, "echo")
	f.open(t, atPlan(taskInfo(t, "t1")))
	say(t, f, plan("t1"), twoProposals)
	say(t, f, plan("t1"), oneProposal)

	got := f.service.PlanProposals("t1")
	if diff := cmp.Diff([]int{1, 2, 3}, numbers(got)); diff != "" {
		t.Errorf("numbers mismatch (-want +got):\n%s", diff)
	}
	if got[0].Steps[1].Title != "Docs" || got[2].Steps[1].Title != "API" {
		t.Errorf("PlanProposals() = %+v, want the proposals in order", got)
	}
	// The list is a copy: changing it leaves the conversation as it was.
	got[0].Steps[1].DependsOn[0] = 9
	if again := f.service.PlanProposals("t1"); again[0].Steps[1].DependsOn[0] != 1 {
		t.Error("PlanProposals() shares memory with the conversation")
	}
	if got := f.service.PlanProposals("t2"); got != nil {
		t.Errorf("PlanProposals(t2) = %+v, want nil without a plan conversation", got)
	}
}

func TestTheClosedTranscriptCarriesTheProposals(t *testing.T) {
	t.Parallel()

	f := newFixture(t, "echo")
	f.open(t, atPlan(taskInfo(t, "t1")))
	say(t, f, plan("t1"), oneProposal)
	if err := f.service.Close(t.Context(), plan("t1")); err != nil {
		t.Fatalf("Close() = %v, want nil", err)
	}

	tr, err := f.service.Transcript(t.Context(), plan("t1"))
	if err != nil {
		t.Fatalf("Transcript() = %v, want nil", err)
	}
	var got []int
	for _, e := range tr.Entries {
		if e.Kind == session.KindAssistant {
			got = append(got, numbers(e.Assistant.Proposals)...)
		}
	}
	if diff := cmp.Diff([]int{1}, got); diff != "" {
		t.Errorf("numbers mismatch (-want +got):\n%s", diff)
	}
	if got := f.service.PlanProposals("t1"); got != nil {
		t.Errorf("PlanProposals() = %+v, want nil once the conversation closed", got)
	}
}

func TestASpeechACrashCutShortGetsItsProposalsOnOpen(t *testing.T) {
	t.Parallel()

	f := newFixture(t, "echo")
	rec := session.Record{ID: "sess-1", TaskID: "t1", Stage: session.PlanStage, Started: true, CreatedAt: base, UpdatedAt: base}
	if err := f.sessions.Insert(t.Context(), rec); err != nil {
		t.Fatalf("Insert() = %v, want nil", err)
	}
	f.entries.seed(
		t, "sess-1",
		session.Entry{
			ID: "u1", Seq: 1, TurnID: "u1", Kind: session.KindUser, CreatedAt: base,
			User: &session.UserEntry{Text: "plan it", Prompt: true},
		},
		session.Entry{
			ID: "a1", Seq: 2, TurnID: "u1", Kind: session.KindAssistant, CreatedAt: base,
			Assistant: &session.AssistantEntry{
				MessageID: "m1", Text: twoProposals, Complete: true,
				Proposals: planproposal.Read(twoProposals, 0),
			},
		},
		session.Entry{
			ID: "a2", Seq: 3, TurnID: "u1", Kind: session.KindAssistant, CreatedAt: base,
			Assistant: &session.AssistantEntry{MessageID: "m2", Text: oneProposal, ParentToolUseID: "toolu_1"},
		},
		session.Entry{
			ID: "a3", Seq: 4, TurnID: "u1", Kind: session.KindAssistant, CreatedAt: base,
			Assistant: &session.AssistantEntry{MessageID: "m3", Text: oneProposal},
		},
	)

	f.open(t, atPlan(taskInfo(t, "t1")))

	byID := map[string]*session.AssistantEntry{}
	for _, e := range f.entriesOf(t, plan("t1"), session.KindAssistant) {
		byID[e.ID] = e.Assistant
	}
	if got := byID["a2"].Proposals; got != nil {
		t.Errorf("proposals of the subagent = %+v, want none", got)
	}
	if diff := cmp.Diff([]int{3}, numbers(byID["a3"].Proposals)); diff != "" {
		t.Errorf("numbers mismatch (-want +got):\n%s", diff)
	}
	stored := f.entries.list(t, "sess-1")
	if diff := cmp.Diff([]int{3}, numbers(stored[len(stored)-1].Assistant.Proposals)); diff != "" {
		t.Errorf("stored numbers mismatch (-want +got):\n%s", diff)
	}
}
