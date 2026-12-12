package app

import (
	"context"

	"github.com/guilhermt/myspec/internal/localboard"
	"github.com/guilhermt/myspec/internal/task"
)

// kickLocalCards asks for the cards of the local boards to be reconciled with
// the tasks. It never blocks: a request made while another waits is the same
// request.
func (a *App) kickLocalCards() {
	if a.localCardsDue == nil {
		return
	}
	select {
	case a.localCardsDue <- struct{}{}:
	default:
	}
}

// runLocalCards reconciles the cards of the local boards when it starts and at
// every request, until ctx ends. It runs apart from the change of a task, which
// may come with the lock of the service of tasks held, because reconciling
// reads the tasks.
func (a *App) runLocalCards(ctx context.Context) {
	a.reconcileLocalCards(ctx)
	for {
		select {
		case <-ctx.Done():
			return
		case <-a.localCardsDue:
			a.reconcileLocalCards(ctx)
		}
	}
}

// reconcileLocalCards brings the stored status of every card of the local
// boards to what the tasks did with it.
func (a *App) reconcileLocalCards(ctx context.Context) {
	callCtx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()

	if err := a.localBoards.Reconcile(callCtx, a.tasks.CardWork()); err != nil {
		a.log.Error("local cards not reconciled", "err", err)
	}
}

// localCardUpdates is what the local board holds of each card, as the active
// tasks take it.
func localCardUpdates(entries []localboard.Entry) map[string]task.CardUpdate {
	byNumber := make(map[int]localboard.Entry, len(entries))
	for _, e := range entries {
		byNumber[e.Number] = e
	}
	updates := make(map[string]task.CardUpdate, len(entries))
	for _, e := range entries {
		var epic *task.CardEpic
		if parent, ok := byNumber[e.Epic]; ok && e.Epic != 0 {
			epic = &task.CardEpic{
				BoardID: parent.BoardID, Owner: parent.Owner, Name: parent.Name, Number: parent.Number, Title: parent.Title,
			}
		}
		updates[e.Key()] = task.CardUpdate{
			Title:  e.Title,
			Body:   e.Body,
			Status: e.Status.Name(),
			State:  task.IssueOpen,
			Epic:   epic,
		}
	}
	return updates
}

// onLocalCards records on the active tasks of a local board the cards as the
// board has them now.
func (a *App) onLocalCards(boardID string, entries []localboard.Entry) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()

	if err := a.tasks.UpdateCards(ctx, boardID, localCardUpdates(entries)); err != nil {
		a.log.Error("task cards not updated", "board", boardID, "error", err)
	}
}

// onLocalBoardRemoved drops the drafts of a removed local board from what the
// New discussion dialog lists: the database already lost them with the board.
func (a *App) onLocalBoardRemoved(boardID string) {
	a.newDiscussionDrafts.ForgetBoard(boardID)
}
