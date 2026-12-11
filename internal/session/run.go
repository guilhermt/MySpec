package session

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/guilhermt/myspec/internal/claude"
	"github.com/guilhermt/myspec/internal/contract"
	"github.com/guilhermt/myspec/internal/images"
	"github.com/guilhermt/myspec/internal/models"
	"github.com/guilhermt/myspec/internal/prompts"
)

// run is the in-memory state of one session. Every field is protected by
// Service.mu.
type run struct {
	task    TaskInfo
	rec     Record
	entries []*Entry // ordered, excluding pending
	pending []*Entry
	byID    map[string]*Entry // every entry, both lists
	nextSeq int

	proc       Process
	procGen    int           // bumped on every start; stale consumers compare and drop out
	stopping   bool          // we asked the process to stop; its exit is expected
	eventSeen  bool          // the current process has said something
	startTimer *time.Timer   // fires when a message got no event back in time
	readings   int           // exact readings of the tokens (message_start of the main thread) so far, so that an estimate asked before them does not overwrite them
	procChoice models.Choice // the model and effort the current process was started with

	turn         *turn
	permission   *Entry // pending permission or question
	interruptReq string // request id of the interrupt in flight, "" otherwise
	interruptTmr *time.Timer
	retryAttempt int       // the last api_retry of the turn; 0 when none is pending
	retryMax     int       // the most attempts the CLI makes
	retryAt      time.Time // when the next attempt goes out
	retryReason  string    // retryReasonOf the error
	turnFailed   bool      // the last turn ended in an error; the next turn clears it

	// preparing says the state of the item is being read for the first queued
	// message, off the mutex; prepared is that reading, for that message only.
	preparing bool
	prepared  *preparedState

	tasks       map[string]*cliTask        // task_id -> the tasks the current process runs, in the foreground or the background
	wakes       []Wake                     // the returns that arrived with no turn, for the marker that opens the next one
	monitors    map[string]monitorCall     // tool_use_id -> the Monitor calls of the current process, until their task starts
	subagents   map[string]*subagent       // tool_use_id of the Agent/Task call -> its subagent, for the current process
	actions     map[string]*Entry          // tool_use_id -> every action of the current process, main thread and subagents
	requests    map[string]*controlRequest // request_id -> the control requests of the app awaiting their answer
	returnDue   bool                       // a task came back with no turn open, and the CLI has not answered it yet
	returnTimer *time.Timer                // gives up on a return the CLI does not answer
	lastTurnAt  time.Time                  // when the last turn of the current process started

	idleTimer  *time.Timer
	flushTimer *time.Timer
	dirty      map[string]struct{} // ids of streaming entries with unsent text

	turnDone chan struct{} // created when a turn starts, closed when its result arrives
	stopped  chan struct{} // created by stopProcess, closed by processExited
}

// turn is the state of the turn in progress.
type turn struct {
	id        string            // the user entry that started it
	opener    *Entry            // the woke marker that opened a turn the agent opened; nil for one a message opened
	startedAt time.Time         // when the message that opened the turn went to the CLI
	messageID string            // current API message id
	blocks    map[int]*Entry    // content block index -> assistant or action entry of the current message
	toolNames map[int]string    // block index -> tool name, for tool_use blocks
	actions   map[string]*Entry // tool_use_id -> action entry
	partial   map[int][]byte    // accumulated input_json_delta per block (kept for future use; not rendered)
	finalized map[int]bool      // block index -> its assistant event has arrived
	thinking  map[int]string    // block index -> text a thinking block streamed so far, thinking blocks only
}

// cliTask is a task the current process runs for a tool call: what the
// conversation calls it, whether it runs in the background, what it counts as
// and its return once it came.
type cliTask struct {
	kind         WakeKind
	name         string
	runID        string
	backgrounded bool        // the turn does not wait for it
	persistent   bool        // a monitor with no deadline, which never counts
	pastLimit    bool        // a command past CommandLimit, or a monitor past its deadline and the grace
	gone         bool        // the CLI's list of background tasks no longer has it
	limit        *time.Timer // ends what a command or a timed monitor counts; nil for the others
	wake         *Wake       // nil until its task_notification arrives
	toolUseID    string      // the call that started it
	startedAt    time.Time   // when task_started arrived
	entry        *Entry      // the action of the call; nil when the conversation has none
	stopReq      string      // the stop_task request in flight; "" when none
	stopError    string      // why the last stop failed, in the CLI's words; "" when it did not
}

// subagent is an Agent/Task call of the current process and what its subagent
// did: every entry it writes joins the turn the call was made in, whatever
// turn is open when it arrives.
type subagent struct {
	entry   *Entry            // the Agent/Task action
	turnID  string            // the turn the call was made in
	actions map[string]*Entry // tool_use_id -> the actions of the subagent
}

// controlRequest is a control request of the app whose answer someone awaits:
// a stop_task of a batch, a get_task_output, or a get_context_usage.
type controlRequest struct {
	taskID   string
	batch    *stopBatch                       // stop_task only
	answer   chan claude.ControlResponseEvent // get_task_output only, buffered 1
	context  bool                             // get_context_usage
	readings int                              // get_context_usage only: r.readings when it was sent
}

// stopBatch is the stops one gesture asked for: their marker is written once,
// when every one is answered.
type stopBatch struct {
	pending int
	stopped []BackgroundItem
	failed  []string // the reasons, in the CLI's words
	done    chan struct{}
}

// finish wakes whoever waits for the batch, once.
func (b *stopBatch) finish() {
	select {
	case <-b.done:
	default:
		close(b.done)
	}
}

// counts reports whether the task is work of the session: in the background,
// not over and within its limit.
func (t *cliTask) counts() bool {
	return t.backgrounded && t.wake == nil && !t.gone && !t.pastLimit && !t.persistent
}

// live reports whether the task still runs: it has not ended and the CLI still
// lists it.
func (t *cliTask) live() bool {
	return t.wake == nil && !t.gone
}

// monitorCall is what a Monitor call asked for: how long the monitor runs, or
// that it runs for the whole session.
type monitorCall struct {
	timeout    time.Duration
	persistent bool
}

// preparedState is the state of the item read for one queued message, which
// goes with it only if it leaves right after the reading.
type preparedState struct {
	entryID string
	text    string
}

// graces are how long stopProcess waits at each step before escalating.
type graces struct {
	inputClose time.Duration
	terminate  time.Duration
}

// defaultGraces stop a process politely; closeGraces stop it fast, for a task
// about to be deleted.
var (
	defaultGraces = graces{inputClose: graceInputClose, terminate: graceTerminate}
	closeGraces   = graces{inputClose: time.Second, terminate: time.Second}
)

// interruptReceiptCapability is the CLI capability the interrupt relies on.
const interruptReceiptCapability = "interrupt_receipt_v1"

func newRun(t TaskInfo, rec Record, nextSeq int) *run {
	return &run{
		task:      t,
		rec:       rec,
		byID:      map[string]*Entry{},
		nextSeq:   nextSeq,
		dirty:     map[string]struct{}{},
		tasks:     map[string]*cliTask{},
		monitors:  map[string]monitorCall{},
		subagents: map[string]*subagent{},
		actions:   map[string]*Entry{},
		requests:  map[string]*controlRequest{},
	}
}

// key is the session this run is held under.
func (r *run) key() Key { return Key{TaskID: r.task.ID, Stage: r.rec.Stage} }

func newTurn(id string, startedAt time.Time) *turn {
	return &turn{
		id:        id,
		startedAt: startedAt,
		blocks:    map[int]*Entry{},
		toolNames: map[int]string{},
		actions:   map[string]*Entry{},
		partial:   map[int][]byte{},
		finalized: map[int]bool{},
		thinking:  map[int]string{},
	}
}

// runningAction is the last action of the turn that is still running, nil when
// none is.
func (t *turn) runningAction() *Entry {
	var last *Entry
	for _, e := range t.actions {
		if e.Action.Status == ActionRunning && (last == nil || e.Seq > last.Seq) {
			last = e
		}
	}
	return last
}

// newEntry stamps the envelope of an entry about to join the conversation: a
// fresh id, the next position, the turn in progress and the time.
func (r *run) newEntry(s *Service, e Entry) *Entry {
	turnID := ""
	if r.turn != nil {
		turnID = r.turn.id
	}
	return r.newEntryIn(s, e, turnID)
}

// newEntryIn is newEntry for an entry that belongs to the given turn, whatever
// turn is open.
func (r *run) newEntryIn(s *Service, e Entry, turnID string) *Entry {
	e.ID = s.newID()
	e.Seq = r.nextSeq
	r.nextSeq++
	e.TurnID = turnID
	e.CreatedAt = s.now().UTC()
	return &e
}

// clearRetry forgets the api_retry of the turn.
func (r *run) clearRetry() {
	r.retryAttempt = 0
	r.retryMax = 0
	r.retryAt = time.Time{}
	r.retryReason = ""
}

// backgroundAlive reports whether an action is a call in the background whose
// task still runs, which makes it the process's and not its turn's: the action
// of a live task, or one whose task_started has not arrived.
func (r *run) backgroundAlive(e *Entry) bool {
	if !e.Action.Background {
		return false
	}
	if e.Action.TaskID == "" {
		return true
	}
	t := r.tasks[e.Action.TaskID]
	return t != nil && t.entry == e && t.live()
}

// backgroundWork reports whether the current process has work in the
// background that counts: a task that counts, or a return the CLI is about to
// answer.
func (r *run) backgroundWork() bool {
	if r.returnDue {
		return true
	}
	for _, t := range r.tasks {
		if t.counts() {
			return true
		}
	}
	return false
}

// answerReturn forgets a return the CLI answered, or gave up on.
func (r *run) answerReturn() {
	r.returnDue = false
	r.stopTimer(&r.returnTimer)
}

// forgetTasks drops every task of the process that ran them, with their
// timers: the work in the background is the process's, and goes with it. The
// stops still awaiting an answer end failed, so nobody waits for one.
func (r *run) forgetTasks() {
	for _, req := range r.requests {
		if req.batch != nil {
			req.batch.failed = append(req.batch.failed, "the session stopped")
			req.batch.finish()
		}
	}
	for _, t := range r.tasks {
		r.stopTimer(&t.limit)
	}
	clear(r.tasks)
	clear(r.monitors)
	clear(r.subagents)
	clear(r.actions)
	clear(r.requests)
	r.wakes = nil
	r.answerReturn()
}

// summary derives what the interface shows from the state of the run.
func (r *run) summary() Summary {
	sum := Summary{
		TaskID:         r.task.ID,
		Stage:          r.rec.Stage,
		Choice:         r.rec.Choice,
		TurnRunning:    r.turn != nil,
		ProcessRunning: r.proc != nil,
		RetryAttempt:   r.retryAttempt,
		RetryMax:       r.retryMax,
		RetryAt:        r.retryAt,
		RetryReason:    r.retryReason,
		ContextPercent: contextPercent(r.rec.ContextTokens, r.rec.ContextWindow),
		PendingCount:   len(r.pending),
		Corrections:    r.rec.Corrections,
		LastError:      r.rec.LastError,
		TurnFailed:     r.turnFailed,
	}
	switch {
	case r.rec.Paused:
		sum.Status = StatusPaused
		sum.PausedAt = r.rec.PausedAt
	case r.rec.LastError != "":
		sum.Status = StatusError
	case r.permission != nil && r.permission.Kind == KindQuestion:
		sum.Status = StatusNeedsAnswer
	case r.permission != nil:
		sum.Status = StatusNeedsPermission
	case r.turn != nil || r.preparing || r.startTimer != nil || r.backgroundWork():
		sum.Status = StatusWorking
	default:
		sum.Status = StatusWaiting
	}
	sum.Idle = sum.Status == StatusWaiting && len(r.pending) == 0
	if r.turn != nil {
		sum.TurnStartedAt = r.turn.startedAt
		if e := r.turn.runningAction(); e != nil {
			sum.ActionLabel, sum.ActionTarget = e.Action.Label, e.Action.Target
		}
	}
	if r.turn == nil && r.backgroundWork() {
		// The clock of the work goes on from the turn that left it running.
		sum.TurnStartedAt = r.lastTurnAt
	}
	sum.Tasks = r.runningTasks()
	return sum
}

// runningTasks lists what the process runs for the interface: every live task
// in the background and every subagent the open turn waits for, by start.
func (r *run) runningTasks() []RunningTask {
	out := []RunningTask{}
	for id, t := range r.tasks {
		if !t.live() || (!t.backgrounded && (t.kind != WakeAgent || r.turn == nil)) {
			continue
		}
		rt := RunningTask{
			TaskID:     id,
			Kind:       t.kind,
			Name:       t.name,
			ToolUseID:  t.toolUseID,
			StartedAt:  t.startedAt,
			Background: t.backgrounded,
			Counts:     t.counts(),
			Stopping:   t.stopReq != "",
			StopError:  t.stopError,
		}
		if t.entry != nil {
			rt.EntryID = t.entry.ID
			if rt.Name == "" {
				rt.Name = t.entry.Action.Target
			}
		}
		if sub := r.subagents[t.toolUseID]; sub != nil && t.kind == WakeAgent {
			rt.Actions = len(sub.actions)
			for _, e := range slices.Backward(bySeq(sub.actions)) {
				if e.Action.Status == ActionRunning {
					rt.ActionLabel, rt.ActionTarget = e.Action.Label, e.Action.Target
					break
				}
			}
		}
		out = append(out, rt)
	}
	slices.SortFunc(out, func(a, b RunningTask) int { return a.StartedAt.Compare(b.StartedAt) })
	return out
}

// stopTimer stops a timer and forgets it.
func (r *run) stopTimer(timer **time.Timer) {
	if *timer != nil {
		(*timer).Stop()
		*timer = nil
	}
}

// stopTimers stops every timer of the run.
func (r *run) stopTimers() {
	r.stopTimer(&r.startTimer)
	r.stopTimer(&r.interruptTmr)
	r.stopTimer(&r.idleTimer)
	r.stopTimer(&r.flushTimer)
	r.stopTimer(&r.returnTimer)
	for _, t := range r.tasks {
		r.stopTimer(&t.limit)
	}
}

// askContextLocked asks the CLI for the window of its model and its estimate
// of the context. The answer is applied by applyContextLocked.
func (s *Service) askContextLocked(r *run) {
	if r.proc == nil {
		return
	}
	id, err := r.proc.ContextUsage()
	if err != nil {
		s.log.Warn("ask context usage failed", "task", r.task.ID, "stage", r.rec.Stage, "error", err)
		return
	}
	r.requests[id] = &controlRequest{context: true, readings: r.readings}
}

// ensureProcessLocked starts the CLI when it is not running. A failure is
// recorded in the conversation and returned. The caller holds the mutex.
func (s *Service) ensureProcessLocked(ctx context.Context, r *run, n *notes) error {
	if r.proc != nil {
		return nil
	}

	binary, err := s.launcher.Locate()
	if err != nil {
		return s.failStart(ctx, r, n, ErrorNotFound,
			"Claude Code was not found. Install it or point MYSPEC_CLAUDE_PATH at the executable.", err)
	}

	if !s.preflightOK {
		preflightCtx, cancel := context.WithTimeout(context.Background(), preflightTimeout)
		preflightErr := s.launcher.Preflight(preflightCtx, binary)
		cancel()
		switch {
		case errors.Is(preflightErr, claude.ErrNotLoggedIn):
			return s.failStart(ctx, r, n, ErrorNotLoggedIn,
				"Claude Code is not logged in. Run `claude` in a terminal, log in, then retry.", preflightErr)
		case preflightErr != nil:
			return s.failStart(ctx, r, n, ErrorStartFailed,
				"Could not check Claude Code: "+preflightErr.Error(), preflightErr)
		}
		s.preflightOK = true
	}

	startCtx, cancel := context.WithTimeout(context.Background(), StartTimeout)
	defer cancel()
	s.writeContractLocked(r, contract.TurnNone)
	cfg := claude.Config{
		Binary:    binary,
		Dir:       r.task.Dir,
		SessionID: r.rec.ID,
		Resume:    r.rec.Started,
		Model:     string(r.rec.Choice.Model),
		Effort:    string(r.rec.Choice.Effort),
		ExtraDirs: r.task.ExtraDirs,
	}
	if s.hookCommand != "" {
		cfg.Settings = contract.Settings(s.hookCommand)
	}
	if s.identity != nil {
		cfg.AppendSystemPrompt = s.identity(r.task)
	}
	p, err := s.launcher.Start(startCtx, cfg)
	if err != nil {
		return s.failStart(ctx, r, n, ErrorStartFailed, "Could not start Claude Code: "+err.Error(), err)
	}

	r.proc = p
	if err := p.Initialize(); err != nil {
		s.log.Warn("initialize claude failed", "task", r.task.ID, "stage", r.rec.Stage, "error", err)
	}
	r.procChoice = r.rec.Choice
	r.procGen++
	r.stopping = false
	r.eventSeen = false
	r.stopTimer(&r.startTimer)
	r.stopTimer(&r.flushTimer)
	clear(r.dirty)
	r.forgetTasks()
	r.lastTurnAt = time.Time{}
	s.askContextLocked(r)
	if r.rec.LastError != "" {
		r.rec.LastError = ""
		_ = s.persistRecord(ctx, r)
	}
	go s.consume(r.key(), r.procGen, p)
	n.state(r.key())
	return nil
}

// armStartLocked gives a process that has not spoken yet a deadline to answer
// the message just sent. The CLI is silent until its first message, so the
// deadline starts with the message, not with the process.
func (s *Service) armStartLocked(r *run) {
	if r.eventSeen || r.startTimer != nil {
		return
	}
	key, gen := r.key(), r.procGen
	r.startTimer = time.AfterFunc(StartTimeout, func() { s.startExpired(key, gen) })
}

// startExpired gives up on a process that said nothing since it started.
func (s *Service) startExpired(k Key, gen int) {
	ctx, cancel := bgCtx()
	defer cancel()
	n := &notes{}
	defer s.flush(n)
	s.mu.Lock()
	defer s.mu.Unlock()

	r := s.runs[k]
	if r == nil || r.procGen != gen || r.startTimer == nil || r.proc == nil {
		return
	}
	r.startTimer = nil
	r.stopping = true
	if err := r.proc.Terminate(); err != nil {
		s.log.Warn("terminate claude failed", "task", k.TaskID, "stage", k.Stage, "error", err)
	}
	_ = s.failStart(ctx, r, n, ErrorStartFailed, "Claude Code did not respond in time.", nil)
}

// failStart records a failed start: the error on the session, an error entry
// in the conversation, and the wrapped cause for the caller.
func (s *Service) failStart(ctx context.Context, r *run, n *notes, kind ErrorKind, message string, cause error) error {
	r.rec.LastError = message
	_ = s.persistRecord(ctx, r)
	s.appendLocked(ctx, r, Entry{Kind: KindError, Error: &ErrorEntry{Kind: kind, Message: message, Retryable: true}}, n)
	n.state(r.key())
	if cause == nil {
		return errors.New(message)
	}
	return fmt.Errorf("%s: %w", message, cause)
}

// enqueueLocked puts a user message at the end of the queue.
func (s *Service) enqueueLocked(ctx context.Context, r *run, u *UserEntry, n *notes) error {
	u.Pending = true
	e := r.newEntry(s, Entry{Kind: KindUser, User: u})
	e.TurnID = e.ID
	r.pending = append(r.pending, e)
	r.byID[e.ID] = e
	if err := s.entries.Insert(ctx, r.rec.ID, *e); err != nil {
		return err
	}
	n.entry(r.key(), e)
	n.state(r.key())
	return nil
}

// flushPendingLocked delivers the first queued message when the session is
// free to take one, starting the process if needed. It reports whether a
// message went out. The caller holds the mutex.
func (s *Service) flushPendingLocked(ctx context.Context, r *run, n *notes) bool {
	if r.rec.Paused || r.stopping || r.preparing || r.turn != nil || r.permission != nil || len(r.pending) == 0 {
		return false
	}
	if r.proc != nil && r.procChoice != r.rec.Choice {
		if r.backgroundWork() {
			// Restarting would end the work in the background: the message waits
			// for it.
			return false
		}
		// The process runs with the model and effort the session had when it
		// started. The message waits for one that runs with the ones it has now;
		// stopping is set here so that no other flush starts a second restart and
		// the idle timer leaves the process alone.
		r.stopping = true
		s.log.Info("claude restarting",
			"task", r.task.ID, "stage", r.rec.Stage,
			"model", string(r.rec.Choice.Model), "effort", string(r.rec.Choice.Effort))
		go s.restartProcess(r.key(), r.procGen)
		return false
	}
	e := r.pending[0]
	// The state of the item is read off the mutex, right before the message
	// leaves; a reading for another message, or none, means reading again.
	if s.itemState != nil && (r.prepared == nil || r.prepared.entryID != e.ID) {
		s.prepareStateLocked(r, e.ID)
		return false
	}
	state := ""
	if r.prepared != nil {
		state, r.prepared = r.prepared.text, nil
	}
	if err := s.ensureProcessLocked(ctx, r, n); err != nil {
		return false
	}

	text := e.User.Text
	if e.User.Prompt {
		vars := prompts.Vars{
			TaskName:     r.task.Name,
			ArtifactsDir: r.task.ArtifactsDir,
			PRDPath:      r.task.PRDPath,
			TechSpecPath: r.task.TechSpecPath,
			StepsDir:     r.task.StepsDir,
			StepPath:     r.task.StepPath,
			OneShotPath:  r.task.OneShotPath,
			Repository:   r.task.Repository,
			Branch:       r.task.Branch,
			BaseBranch:   r.task.BaseBranch,
			DraftPath:    r.task.DraftPath,
			ReviewPath:   r.task.ReviewPath,
			PRNumber:     r.task.PRNumber,
			PRURL:        r.task.PRURL,

			Card:          r.task.Card,
			CardReference: r.task.CardReference,
			CardLocal:     r.task.CardLocal,

			ContextPath:  r.task.ContextPath,
			External:     r.task.External,
			Publish:      r.task.Publish,
			Instructions: r.task.Instructions,
			Checks:       r.task.Checks,
			MergeBase:    r.task.MergeBase,

			ReviewOnly:        r.task.ReviewOnly,
			DiscardedFindings: r.task.DiscardedFindings,

			DraftsPath: r.task.DraftsPath,
			Board:      r.task.Board,
			LocalBoard: r.task.LocalBoard,
		}
		// The text of a prompt entry is what the app appends to the prompt: the
		// initial context of the PRD, of the One-Shot planning and of a
		// discussion, the instructions of a review pass, or what the implementer
		// said last.
		switch r.task.Prompt {
		case prompts.StagePRD, prompts.StageOneShot, prompts.StageDiscussion, prompts.StageDiscussionRegister:
			vars.InitialContext = e.User.Text
		case prompts.StagePRReview:
			vars.PassInstructions = e.User.Text
		case prompts.StageStepReview:
			vars.ImplementerReply = e.User.Text
		case prompts.StagePRFix:
			vars.FixRequest = e.User.Text
		default:
			// The prompt of every other stage has nothing appended.
		}
		rendered, err := s.renderPrompt(r.task.Prompt, vars)
		if err != nil {
			_ = s.failStart(ctx, r, n, ErrorStartFailed, "Could not render the prompt: "+err.Error(), err)
			return false
		}
		text = rendered
		switch r.task.Prompt {
		case prompts.StageTechSpec, prompts.StagePlan, prompts.StagePR, prompts.StagePRReview, prompts.StagePRFix:
			e.User.Sent = rendered
		default:
			// The prompt of every other stage is not kept.
		}
	}

	sent := s.imagesOf(r, e.User)
	s.writeContractLocked(r, turnOf(e, r.task))
	if err := r.proc.Send(state, text, sent); err != nil {
		// The process is gone or going; its exit reports the failure.
		s.log.Warn("send to claude failed", "task", r.task.ID, "error", err)
		if err := r.proc.Terminate(); err != nil {
			s.log.Warn("terminate claude failed", "task", r.task.ID, "error", err)
		}
		return false
	}

	r.pending = r.pending[1:]
	e.User.Pending = false
	e.Seq = r.nextSeq
	r.nextSeq++
	e.TurnID = e.ID
	r.entries = append(r.entries, e)
	s.updateLocked(ctx, r, e, n)

	r.turn = newTurn(e.ID, s.now().UTC())
	r.lastTurnAt = r.turn.startedAt
	r.answerReturn()
	if len(r.wakes) > 0 {
		s.wakeMarkerLocked(ctx, r, n)
	}
	r.turnFailed = false
	r.turnDone = make(chan struct{})
	r.stopTimer(&r.idleTimer)
	s.armStartLocked(r)
	n.state(r.key())
	return true
}

// prepareStateLocked reads the state of the item for the first queued message
// on a goroutine of its own, because the reading takes the mutex back. The
// caller holds the mutex.
func (s *Service) prepareStateLocked(r *run, entryID string) {
	r.preparing = true
	go s.prepareState(r.key(), r, entryID)
}

// prepareState reads the state of the item and delivers the first queued
// message with it. A reading that fails is logged and the message goes
// without one; a message that can't leave right now drops the reading, and
// the next attempt reads again.
func (s *Service) prepareState(k Key, r *run, entryID string) {
	text, err := s.itemState(k)
	if err != nil {
		s.log.Warn("session state failed", "task", k.TaskID, "stage", k.Stage, "error", err)
		text = ""
	}

	ctx, cancel := bgCtx()
	defer cancel()
	n := &notes{}
	defer s.flush(n)
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.runs[k] != r {
		return
	}
	r.preparing = false
	r.prepared = &preparedState{entryID: entryID, text: text}
	if !s.flushPendingLocked(ctx, r, n) {
		r.prepared = nil
		if r.turn == nil {
			s.armIdleLocked(r)
		}
	}
	n.state(k)
}

// openAgentTurnLocked starts a turn the CLI opened on its own, with the woke
// marker that says what woke the agent as its first entry. The caller holds
// the mutex and r.turn is nil.
func (s *Service) openAgentTurnLocked(ctx context.Context, r *run, n *notes) {
	s.writeContractLocked(r, contract.TurnNone)
	r.turn = newTurn(s.newID(), s.now().UTC())
	r.lastTurnAt = r.turn.startedAt
	r.answerReturn()
	r.turnFailed = false
	r.turnDone = make(chan struct{})
	r.stopTimer(&r.idleTimer)
	r.turn.opener = s.wakeMarkerLocked(ctx, r, n)
	n.state(r.key())
}

// wakeMarkerLocked records the returns that arrived with no turn in one woke
// marker, none when no return waits, and forgets them. The caller holds the
// mutex and r.turn is set.
func (s *Service) wakeMarkerLocked(ctx context.Context, r *run, n *notes) *Entry {
	e := s.appendLocked(ctx, r, Entry{Kind: KindMarker, Marker: &MarkerEntry{Type: MarkerWoke, Wakes: r.wakes}}, n)
	r.wakes = nil
	return e
}

// armIdleLocked schedules the stop of a process that has nothing to do.
func (s *Service) armIdleLocked(r *run) {
	if r.proc == nil || r.stopping {
		return
	}
	key, gen := r.key(), r.procGen
	r.stopTimer(&r.idleTimer)
	r.idleTimer = time.AfterFunc(s.idleTimeout, func() { s.idleExpired(key, gen) })
}

// idleExpired stops a process that stayed idle for the whole timeout.
func (s *Service) idleExpired(k Key, gen int) {
	s.mu.Lock()
	defer s.mu.Unlock()

	r := s.runs[k]
	if r == nil || r.procGen != gen {
		return
	}
	r.idleTimer = nil
	if r.proc == nil || r.stopping || r.preparing || r.turn != nil || r.permission != nil || len(r.pending) > 0 || r.backgroundWork() {
		return
	}
	go s.stopProcess(k, gen, false, defaultGraces)
}

// settleWorkLocked brings the session up to a change of its work in the
// background. Once no turn is open and nothing counts, the session is where
// the end of a turn leaves it: the queue goes out, or the idle timer starts
// over.
func (s *Service) settleWorkLocked(ctx context.Context, r *run, n *notes) {
	n.state(r.key())
	if r.turn != nil || r.backgroundWork() {
		return
	}
	if !s.flushPendingLocked(ctx, r, n) {
		s.armIdleLocked(r)
	}
}

// restartProcess stops a process whose model or effort is not the session's
// any more and delivers the first queued message on a new one, which starts
// with the ones the session has now.
func (s *Service) restartProcess(k Key, gen int) {
	s.stopProcess(k, gen, false, defaultGraces)

	ctx, cancel := bgCtx()
	defer cancel()
	n := &notes{}
	defer s.flush(n)
	s.mu.Lock()
	defer s.mu.Unlock()

	if r := s.runs[k]; r != nil {
		s.flushPendingLocked(ctx, r, n)
	}
}

// stopProcess ends the process of a run and returns once it has exited. With
// graceful, a turn in progress is interrupted first and given the chance to
// end. The mutex is held only while state changes, never while waiting.
func (s *Service) stopProcess(k Key, gen int, graceful bool, g graces) {
	ctx, cancel := bgCtx()
	defer cancel()

	n := &notes{}
	s.mu.Lock()
	r := s.runs[k]
	if r == nil || r.procGen != gen || r.proc == nil {
		s.mu.Unlock()
		return
	}
	if r.stopped != nil {
		// Another stop is under way; its end is ours too.
		stopped := r.stopped
		s.mu.Unlock()
		<-stopped
		return
	}
	p := r.proc
	stopped := make(chan struct{})
	r.stopping = true
	r.stopped = stopped
	s.loseBackgroundLocked(ctx, r, n)
	var turnDone chan struct{}
	if graceful && r.turn != nil {
		if r.interruptReq == "" {
			if id, err := p.Interrupt(); err == nil {
				r.interruptReq = id
			} else {
				s.log.Warn("interrupt claude failed", "task", k.TaskID, "stage", k.Stage, "error", err)
			}
		}
		turnDone = r.turnDone
	}
	s.mu.Unlock()
	s.flush(n)

	if turnDone != nil {
		wait(turnDone, InterruptTimeout)
	}

	n = &notes{}
	s.mu.Lock()
	if r.procGen == gen && r.turn != nil {
		s.closeTurnLocked(ctx, r, true, interruptedByUser, n)
		s.resetTurnLocked(r, n)
	}
	s.mu.Unlock()
	s.flush(n)

	if err := p.CloseInput(); err != nil {
		s.log.Warn("close claude input failed", "task", k.TaskID, "stage", k.Stage, "error", err)
	}
	if !wait(p.Done(), g.inputClose) {
		if err := p.Terminate(); err != nil {
			s.log.Warn("terminate claude failed", "task", k.TaskID, "stage", k.Stage, "error", err)
		}
		if !wait(p.Done(), g.terminate) {
			if err := p.Kill(); err != nil {
				s.log.Warn("kill claude failed", "task", k.TaskID, "stage", k.Stage, "error", err)
			}
			<-p.Done()
		}
	}
	<-stopped
}

// wait blocks until ch closes or the timeout passes, reporting which.
func wait(ch <-chan struct{}, timeout time.Duration) bool {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-ch:
		return true
	case <-timer.C:
		return false
	}
}

// imagesOf reads the files of the images of a user message. One that is gone or
// unreadable is logged and left out, and the rest go. In a prompt entry each
// image carries the label that says where it came from, numbered among those
// that go; in a discussion every image does, with the reference a draft takes
// it by.
func (s *Service) imagesOf(r *run, u *UserEntry) []claude.Image {
	if u == nil || len(u.Images) == 0 {
		return nil
	}
	sent := make([]claude.Image, 0, len(u.Images))
	for _, img := range u.Images {
		data, err := images.Read(r.task.ArtifactsDir, img)
		if err != nil {
			s.log.Warn("image left out", "task", r.task.ID, "stage", r.rec.Stage, "image", img.ID, "error", err)
			continue
		}
		out := claude.Image{MediaType: img.MediaType, Data: data}
		switch {
		case r.rec.Stage == string(prompts.StageDiscussion):
			out.Label = images.ReferenceLabel(len(sent)+1, img)
		case u.Prompt:
			out.Label = images.Label(len(sent)+1, img)
		}
		sent = append(sent, out)
	}
	return sent
}
