// Package session owns the conversation of each task: the Claude Code process
// behind it, the transcript it produces and the state derived from both.
package session

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/guilhermt/myspec/internal/divergence"
	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/planproposal"
)

// Kind says which payload an entry carries.
type Kind string

// The kinds of entry a conversation is made of.
const (
	KindUser       Kind = "user"
	KindAssistant  Kind = "assistant"
	KindAction     Kind = "action"
	KindPermission Kind = "permission"
	KindQuestion   Kind = "question"
	KindMarker     Kind = "marker"
	KindError      Kind = "error"
)

// Entry is one item of a conversation. Exactly one payload pointer is set,
// the one matching Kind; it is what gets serialized into the payload column.
type Entry struct {
	ID        string
	Seq       int
	TurnID    string // the turn this entry belongs to: the id of the user entry that started it, or a fresh one for a turn the agent opened
	Kind      Kind
	CreatedAt time.Time

	User       *UserEntry
	Assistant  *AssistantEntry
	Action     *ActionEntry
	Permission *PermissionEntry
	Question   *QuestionEntry
	Marker     *MarkerEntry
	Error      *ErrorEntry
}

// UserEntry is a message sent to the agent: one the user wrote, or one the app
// sent on their behalf.
type UserEntry struct {
	Text string `json:"text"`
	// Images are what went with the message: the ones the user attached, or,
	// in the prompt entry of the PRD, of the One-Shot planning and of a
	// discussion, the images of the initial context. nil for none.
	Images  []images.Image `json:"images,omitempty"`
	Pending bool           `json:"pending"` // queued, not yet delivered to the CLI
	Prompt  bool           `json:"prompt"`  // the first message of a stage: Text is the initial context, the CLI got the rendered prompt
	App     bool           `json:"app"`     // the app wrote it, not the user
	// Sent is the rendered prompt the CLI got, for a prompt entry of the tech
	// spec, the plan, the pull request and the pull request review; "" for
	// every other entry.
	Sent string `json:"sent"`
	// AppKind is which message of the workflow the app sent, and AppPass,
	// AppRound, AppRounds and AppCount its numbers, as in AppMessage; "" and
	// zero for every other entry.
	AppKind   AppKind `json:"appKind"`
	AppPass   int     `json:"appPass"`
	AppRound  int     `json:"appRound"`
	AppRounds int     `json:"appRounds"`
	AppCount  int     `json:"appCount"`
}

// AppKind says which message of the workflow the app sent.
type AppKind string

// The messages of the workflow.
const (
	AppReport           AppKind = "report"            // a step review report to the implementer
	AppPass             AppKind = "pass"              // the next pass to the step reviewer
	AppCommit           AppKind = "commit"            // commit the staged files
	AppCommitAll        AppKind = "commit_all"        // commit every change of the step, after a clean report
	AppCommitPush       AppKind = "commit_push"       // commit the staged files and push
	AppCommitAllPush    AppKind = "commit_all_push"   // commit every change of the worktree and push, after a clean report of the agent review of a pull request
	AppCorrection       AppKind = "correction"        // the plan isn't valid yet
	AppDraftsCorrection AppKind = "drafts_correction" // the drafts artifact of a discussion can't be read
	AppAgain            AppKind = "again"             // the report or the draft that wasn't there, asked once more
	AppOpen             AppKind = "open"              // open the pull request
	AppPRPass           AppKind = "pr_pass"           // the next pass of the pull request review
	AppApply            AppKind = "apply"             // apply the approved findings
	AppConflict         AppKind = "conflict"          // resolve the conflict of the step with the branch of the task
	AppResolutionPass   AppKind = "resolution_pass"   // the pass of the step reviewer over the resolution of a conflict
)

// AppMessage is a message the app sends the agent on the user's behalf.
type AppMessage struct {
	Text   string
	Kind   AppKind
	Pass   int // report, pass, pr_pass, again
	Round  int // report: the round; correction: the attempt
	Rounds int // report: MaxReviewRounds; correction: MaxCorrections
	Count  int // report: findings (-1 unknown); correction: problems; apply: approved findings; conflict and resolution_pass: files in conflict
}

// AssistantEntry is one content block of an assistant message.
type AssistantEntry struct {
	MessageID   string `json:"messageId"`
	BlockIndex  int    `json:"blockIndex"`
	Text        string `json:"text"`
	Complete    bool   `json:"complete"`
	Interrupted bool   `json:"interrupted"`
	// ParentToolUseID is the Agent/Task action of the subagent that wrote it;
	// "" in the main thread.
	ParentToolUseID string `json:"parentToolUseId"`
	// InterruptedBy is who cut the text short: "user" or "crash"; "" when it
	// was not.
	InterruptedBy string `json:"interruptedBy"`
	// Proposals are the myspec-plan blocks of a complete text of the main
	// thread of the plan conversation, read and numbered when it completes;
	// nil elsewhere.
	Proposals []planproposal.Proposal `json:"proposals,omitempty"`
}

// ActionStatus is how far a tool call has gone.
type ActionStatus string

// The states of a tool call.
const (
	ActionRunning     ActionStatus = "running"
	ActionDone        ActionStatus = "done"
	ActionError       ActionStatus = "error"
	ActionInterrupted ActionStatus = "interrupted"
)

// ActionEntry is a tool call the agent made.
type ActionEntry struct {
	ToolUseID string       `json:"toolUseId"`
	Tool      string       `json:"tool"`
	Label     string       `json:"label"`  // "Reading", "Running", ... (labels.go)
	Target    string       `json:"target"` // path, command, pattern; "" when none
	Status    ActionStatus `json:"status"`
	// Description is the description the agent wrote (Bash, Agent/Task); ""
	// when none.
	Description string `json:"description"`
	// CommandLines counts the lines of the whole command, Bash only; 0 when
	// unknown.
	CommandLines int `json:"commandLines"`
	// StartedAt is when the input became complete; nil in old transcripts.
	StartedAt *time.Time `json:"startedAt"`
	// FinishedAt is when the result arrived; nil while running, when
	// interrupted and in old transcripts.
	FinishedAt *time.Time `json:"finishedAt"`
	// ExitCode is read from a failed Bash result; nil when unknown.
	ExitCode *int `json:"exitCode"`
	// ParentToolUseID is the Agent/Task action of the subagent that made it;
	// "" in the main thread.
	ParentToolUseID string `json:"parentToolUseId"`
	// OutputLines counts the lines of the whole output; 0 when it has none.
	// The whole output is kept apart (Output), the payload carries its tail.
	OutputLines int `json:"outputLines"`
	// OutputTail is the end of the output the conversation shows.
	OutputTail string `json:"outputTail"`
	// OutputTruncated says the output kept is only the end of a longer one.
	OutputTruncated bool `json:"outputTruncated"`
	// InterruptedBy is who stopped the action, interrupted only: "user",
	// "crash" or "agent", this when the agent itself stopped a task in the
	// background.
	InterruptedBy string `json:"interruptedBy"`
	// Background says the call runs in the background: a Bash or Agent/Task
	// call with run_in_background, a Monitor call, or a call the CLI moved to the
	// background. Such an action stays running until its task ends, not until
	// its tool result, which only says it was launched.
	Background bool `json:"background,omitempty"`
	// TaskID is the id the CLI gave the task of the call (task_started); "" for
	// a call with no task and in old transcripts.
	TaskID string `json:"taskId,omitempty"`
	// Prompt is the task an Agent/Task call gave its subagent; "" for any other
	// call and in old transcripts.
	Prompt string `json:"prompt,omitempty"`
}

// PermissionStatus is how a permission request or a question was answered.
type PermissionStatus string

// The states of a permission request.
const (
	PermissionPending        PermissionStatus = "pending"
	PermissionAllowed        PermissionStatus = "allowed"
	PermissionAllowedSession PermissionStatus = "allowed_session"
	PermissionDenied         PermissionStatus = "denied"
	PermissionCancelled      PermissionStatus = "cancelled" // the session stopped before an answer
)

// PermissionEntry is a tool the agent asked to use.
type PermissionEntry struct {
	RequestID           string           `json:"requestId"`
	ToolUseID           string           `json:"toolUseId"`
	Tool                string           `json:"tool"`
	DisplayName         string           `json:"displayName"`
	Description         string           `json:"description"`
	Input               json.RawMessage  `json:"input"`
	Suggestions         json.RawMessage  `json:"suggestions"` // permission_suggestions as received; null when absent
	BlockedPath         string           `json:"blockedPath"`
	DecisionReason      string           `json:"decisionReason"` // ANSI escapes stripped
	SuppressAlwaysAllow bool             `json:"suppressAlwaysAllow"`
	DefaultToNo         bool             `json:"defaultToNo"`
	Status              PermissionStatus `json:"status"`
	DenyMessage         string           `json:"denyMessage"`
	AnsweredAt          *time.Time       `json:"answeredAt"`
	// ParentToolUseID is the Agent/Task action of the subagent that asks; "" for
	// the main thread and in old transcripts.
	ParentToolUseID string `json:"parentToolUseId,omitempty"`
	// Deviation says a hook of the contract asked: the action is outside what
	// the stage of the session does, and DecisionReason says what is expected.
	Deviation bool `json:"deviation,omitempty"`
}

// QuestionOption is one answer offered for a question.
type QuestionOption struct {
	Label       string `json:"label"`
	Description string `json:"description"`
}

// Question is one of the questions of an AskUserQuestion call.
type Question struct {
	Question    string           `json:"question"`
	Header      string           `json:"header"`
	Options     []QuestionOption `json:"options"`
	MultiSelect bool             `json:"multiSelect"`
}

// QuestionEntry is a structured question the agent asked.
type QuestionEntry struct {
	RequestID string            `json:"requestId"`
	ToolUseID string            `json:"toolUseId"`
	Questions []Question        `json:"questions"`
	Answers   map[string]string `json:"answers"` // question text -> label(s); nil while pending
	Status    PermissionStatus  `json:"status"`  // pending | allowed (answered) | cancelled
	// AnsweredAt is when the answer went to the CLI; nil while pending, when
	// cancelled and in old transcripts.
	AnsweredAt *time.Time `json:"answeredAt"`
}

// MarkerType is the event a marker records.
type MarkerType string

// The markers the conversation shows between messages.
const (
	MarkerPRDWritten        MarkerType = "prd_written"
	MarkerPRDUpdated        MarkerType = "prd_updated"
	MarkerTechSpecWritten   MarkerType = "tech_spec_written"
	MarkerTechSpecUpdated   MarkerType = "tech_spec_updated"
	MarkerPlanWritten       MarkerType = "plan_written"
	MarkerPlanUpdated       MarkerType = "plan_updated"
	MarkerOneShotWritten    MarkerType = "one_shot_written"
	MarkerOneShotUpdated    MarkerType = "one_shot_updated"
	MarkerPRReviewWritten   MarkerType = "pr_review_written"
	MarkerPRReviewRevised   MarkerType = "pr_review_revised"
	MarkerFindingsDecided   MarkerType = "findings_decided"
	MarkerReviewPublished   MarkerType = "review_published"
	MarkerNewCommits        MarkerType = "new_commits"
	MarkerReviewStarted     MarkerType = "review_started"
	MarkerDiscussionStarted MarkerType = "discussion_started"
	MarkerDraftsWritten     MarkerType = "drafts_written"
	MarkerDraftsRevised     MarkerType = "drafts_revised"
	MarkerDraftsUnreadable  MarkerType = "drafts_unreadable"
	MarkerDraftsPublished   MarkerType = "drafts_published"
	MarkerStepReviewStarted MarkerType = "step_review_started"
	MarkerStepReviewWritten MarkerType = "step_review_written"
	MarkerStageStarted      MarkerType = "stage_started"
	MarkerStepStarted       MarkerType = "step_started"
	MarkerCompacted         MarkerType = "compacted"
	MarkerInterrupted       MarkerType = "interrupted"
	MarkerRetried           MarkerType = "retried"
	MarkerWoke              MarkerType = "woke"
	MarkerCommitted         MarkerType = "committed"
	MarkerPROpened          MarkerType = "pr_opened"
	MarkerChecksRead        MarkerType = "checks_read"
	MarkerDraftApproved     MarkerType = "draft_approved"
	MarkerChangesApproved   MarkerType = "changes_approved"
	MarkerConflict          MarkerType = "conflict"
	MarkerConflictResolved  MarkerType = "conflict_resolved"
	MarkerPaused            MarkerType = "paused"
	MarkerPlanInvalid       MarkerType = "plan_invalid"
	MarkerDivergence        MarkerType = "divergence"

	MarkerBackgroundStopped MarkerType = "background_stopped" // the user stopped work in the background
	MarkerBackgroundLost    MarkerType = "background_lost"    // work in the background died with the process
)

// ArtifactKind is the artifact a marker refers to. The values are the ones of
// task.ArtifactKind; internal/app converts between the two.
type ArtifactKind string

// The artifacts a conversation produces.
const (
	ArtifactPRD      ArtifactKind = "prd"
	ArtifactTechSpec ArtifactKind = "tech_spec"
	ArtifactPlan     ArtifactKind = "plan"
	ArtifactOneShot  ArtifactKind = "one_shot"
)

// writtenMarker is the marker of an artifact written for the first time.
func writtenMarker(kind ArtifactKind) MarkerType {
	switch kind {
	case ArtifactTechSpec:
		return MarkerTechSpecWritten
	case ArtifactPlan:
		return MarkerPlanWritten
	case ArtifactOneShot:
		return MarkerOneShotWritten
	default:
		return MarkerPRDWritten
	}
}

// updatedMarker is the marker of an artifact rewritten after the first time.
func updatedMarker(kind ArtifactKind) MarkerType {
	switch kind {
	case ArtifactTechSpec:
		return MarkerTechSpecUpdated
	case ArtifactPlan:
		return MarkerPlanUpdated
	case ArtifactOneShot:
		return MarkerOneShotUpdated
	default:
		return MarkerPRDUpdated
	}
}

// MarkerEntry is a milestone of the conversation.
type MarkerEntry struct {
	Type      MarkerType `json:"type"`
	PreTokens int        `json:"preTokens"` // compacted only
	Stage     string     `json:"stage"`     // stage_started only
	Step      int        `json:"step"`      // step_started and step_review_started only
	Pass      int        `json:"pass"`      // the review markers and step_review_written: the pass it closed, starts or is about
	Clean     bool       `json:"clean"`     // pr_review_written, pr_review_revised and step_review_written only: the pass found nothing to change
	// Findings is how many findings the pass of a review reported,
	// pr_review_written, pr_review_revised and step_review_written only; nil
	// when unknown.
	Findings  *int `json:"findings"`
	Restarted bool `json:"restarted"` // stage_started and step_started only: it was started again
	// Percent is how full the context was, compacted only; 0 when the window
	// is unknown.
	Percent int `json:"percent"`
	// Attempts and Reason are the retries of the API call, retried only.
	// Reason is one of the codes of retryReasonOf.
	Attempts int    `json:"attempts"`
	Reason   string `json:"reason"`
	// InterruptedBy is who interrupted the turn, interrupted only: "user".
	InterruptedBy string `json:"interruptedBy"`
	// Wakes are the returns in the background a woke marker names, in the
	// order they arrived; none when the agent resumed on its own.
	Wakes []Wake `json:"wakes,omitempty"`
	// Background is the work a background_stopped or background_lost marker
	// names, in the order it started.
	Background []BackgroundItem `json:"background,omitempty"`

	SHA      string        `json:"sha"`      // committed
	Subject  string        `json:"subject"`  // committed
	Pushed   bool          `json:"pushed"`   // committed: the commit went to the pull request
	Number   int           `json:"number"`   // pr_opened, committed with push
	Base     string        `json:"base"`     // pr_opened: the base branch
	Passed   int           `json:"passed"`   // checks_read
	Total    int           `json:"total"`    // checks_read
	Failed   []string      `json:"failed"`   // checks_read: names of the failed checks; empty when none
	Conflict bool          `json:"conflict"` // checks_read
	Title    string        `json:"title"`    // draft_approved
	Files    int           `json:"files"`    // changes_approved
	Paths    []string      `json:"paths"`    // conflict: the paths in conflict; conflict_resolved carries their number in Count
	Problems []PlanProblem `json:"problems"` // plan_invalid

	Divergence *divergence.Mark `json:"divergence,omitempty"` // divergence: what the app expected and found otherwise

	Model     string         `json:"model"`     // review_started: the model of the session
	Effort    string         `json:"effort"`    // review_started: its effort
	Mode      string         `json:"mode"`      // review_started: publish or apply; discussion_started: register, or empty for a Refine discussion
	Approved  int            `json:"approved"`  // findings_decided
	Discarded int            `json:"discarded"` // findings_decided
	Verdict   string         `json:"verdict"`   // review_published: approve, request_changes or comment
	Inline    int            `json:"inline"`    // review_published: findings as inline comments
	Body      int            `json:"body"`      // review_published: findings in the body
	Summary   bool           `json:"summary"`   // review_published: the summary went in the body
	Minimal   bool           `json:"minimal"`   // review_published: the body was "Review with N inline comments."
	URL       string         `json:"url"`       // review_published: the review on GitHub
	Commits   []MarkerCommit `json:"commits"`   // new_commits: the commits between the two heads, oldest first
	Count     int            `json:"count"`     // new_commits: how many came, -1 when the head before is not among the ones read

	// Discussion. Model and Effort above also go on discussion_started; Count
	// is the drafts of drafts_written; Reason the rule drafts_unreadable broke.
	Board   string        `json:"board,omitempty"`   // discussion_started: the title of the board
	Epics   []string      `json:"epics,omitempty"`   // discussion_started: owner/name#number of the epics of the cards
	Round   int           `json:"round,omitempty"`   // drafts_*: the round
	Changed int           `json:"changed,omitempty"` // drafts_revised
	Added   int           `json:"added,omitempty"`   // drafts_revised
	Dropped int           `json:"dropped,omitempty"` // drafts_revised
	Before  []DraftBefore `json:"before,omitempty"`  // drafts_revised: the round as it was
}

// MarkerCommit is a commit of a new_commits marker; the SHA is the short one.
type MarkerCommit struct {
	SHA     string `json:"sha"`
	Subject string `json:"subject"`
	Author  string `json:"author"`
}

// WakeKind is what a return in the background comes from.
type WakeKind string

// The tasks whose return the conversation names.
const (
	WakeAgent   WakeKind = "agent"   // a subagent
	WakeCommand WakeKind = "command" // a background command
	WakeMonitor WakeKind = "monitor" // a monitor
)

// WakeStatus is how a task in the background ended.
type WakeStatus string

// The ends of a task in the background.
const (
	WakeCompleted WakeStatus = "completed"
	WakeFailed    WakeStatus = "failed"
	WakeStopped   WakeStatus = "stopped"
)

// Wake is the return of a task in the background, as a woke marker names it.
type Wake struct {
	Kind   WakeKind   `json:"kind"`
	Name   string     `json:"name"` // the description the CLI gives the task
	Status WakeStatus `json:"status"`
	// ExitCode is the code a failed command exited with, nil when the CLI does
	// not say or the task is not a failed command.
	ExitCode *int `json:"exitCode"`
}

// BackgroundItem is a task in the background a marker names: what it is and
// the name the agent gave it.
type BackgroundItem struct {
	Kind WakeKind `json:"kind"`
	Name string   `json:"name"`
}

// DraftBefore is a draft of a round as it was before a revision, or one the
// revision added.
type DraftBefore struct {
	Title           string   `json:"title"`
	Kind            string   `json:"kind"`
	Decision        string   `json:"decision"`
	Outcome         string   `json:"outcome"`
	Reference       string   `json:"reference"`
	Changes         []string `json:"changes"`
	Dropped         bool     `json:"dropped"`
	Added           bool     `json:"added"`
	ApprovalCleared bool     `json:"approvalCleared"`
}

// PublishedReview is what a review published on GitHub says of itself, for the
// review_published marker.
type PublishedReview struct {
	Pass    int
	Verdict string
	Inline  int // findings as inline comments
	Body    int // findings in the body
	Summary bool
	Minimal bool
	URL     string
}

// PlanProblem is a problem of a plan that is not valid, plan_invalid only.
type PlanProblem struct {
	File    string `json:"file"`
	Message string `json:"message"`
}

// ErrorKind says what went wrong.
type ErrorKind string

// The failures the conversation reports.
const (
	ErrorProcessExit ErrorKind = "process_exit"
	ErrorStartFailed ErrorKind = "start_failed"
	ErrorNotFound    ErrorKind = "not_found"
	ErrorNotLoggedIn ErrorKind = "not_logged_in"
	ErrorTurn        ErrorKind = "turn_error" // the CLI reported a failed turn but is still alive
)

// ErrorEntry is a failure shown in the conversation.
type ErrorEntry struct {
	Kind      ErrorKind `json:"kind"`
	Message   string    `json:"message"`
	Retryable bool      `json:"retryable"`
}

// MarshalPayload encodes the payload matching the entry's kind.
func (e Entry) MarshalPayload() ([]byte, error) {
	payload, err := e.payload()
	if err != nil {
		return nil, err
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("marshal %s payload: %w", e.Kind, err)
	}
	return data, nil
}

// payload returns the pointer matching the entry's kind, or an error when the
// entry carries no payload for it. A nil pointer would marshal as null and
// lose the payload silently, so it is rejected here.
func (e Entry) payload() (any, error) {
	var payload any
	switch e.Kind {
	case KindUser:
		if e.User != nil {
			payload = e.User
		}
	case KindAssistant:
		if e.Assistant != nil {
			payload = e.Assistant
		}
	case KindAction:
		if e.Action != nil {
			payload = e.Action
		}
	case KindPermission:
		if e.Permission != nil {
			payload = e.Permission
		}
	case KindQuestion:
		if e.Question != nil {
			payload = e.Question
		}
	case KindMarker:
		if e.Marker != nil {
			payload = e.Marker
		}
	case KindError:
		if e.Error != nil {
			payload = e.Error
		}
	default:
		return nil, fmt.Errorf("marshal payload: unknown kind %q", e.Kind)
	}

	if payload == nil {
		return nil, fmt.Errorf("marshal payload: kind %q has no payload", e.Kind)
	}
	return payload, nil
}

// UnmarshalPayload decodes a stored payload into an entry carrying only its
// kind and payload; the envelope fields stay zero.
func UnmarshalPayload(kind Kind, data []byte) (Entry, error) {
	entry := Entry{Kind: kind}

	var target any
	switch kind {
	case KindUser:
		entry.User = &UserEntry{}
		target = entry.User
	case KindAssistant:
		entry.Assistant = &AssistantEntry{}
		target = entry.Assistant
	case KindAction:
		entry.Action = &ActionEntry{}
		target = entry.Action
	case KindPermission:
		entry.Permission = &PermissionEntry{}
		target = entry.Permission
	case KindQuestion:
		entry.Question = &QuestionEntry{}
		target = entry.Question
	case KindMarker:
		entry.Marker = &MarkerEntry{}
		target = entry.Marker
	case KindError:
		entry.Error = &ErrorEntry{}
		target = entry.Error
	default:
		return Entry{}, fmt.Errorf("unmarshal payload: unknown kind %q", kind)
	}

	if err := json.Unmarshal(data, target); err != nil {
		return Entry{}, fmt.Errorf("unmarshal %s payload: %w", kind, err)
	}
	return entry, nil
}
