import { findRepository } from "@/lib/repositories";
import type {
  Board,
  BoardCard,
  IssueState,
  PullRequestState,
  Repository,
  State,
  TaskSummary,
} from "@/lib/wails";
import { asBoardKind } from "@/lib/wails";

/**
 * STALE_CARD_MS is how old the reading of a card can be before the creation
 * dialog refreshes it: five minutes.
 */
export const STALE_CARD_MS = 5 * 60_000;

/** NOT_CONFIRMED is what a dependency says while no reading has confirmed its state. */
export const NOT_CONFIRMED = "Not confirmed";

/**
 * needsRereading tells whether a creation dialog reads a card again: its reading is old, or its relations wait for
 * confirmation. A card of a local board is never read: the board is always as it is.
 */
export function needsRereading(
  card: Pick<BoardCard, "readAt" | "unconfirmed">,
  board?: Pick<Board, "kind"> | null,
): boolean {
  if (board !== undefined && board !== null && isLocalBoard(board)) {
    return false;
  }
  return card.unconfirmed || Date.now() - Date.parse(card.readAt) > STALE_CARD_MS;
}

/** isLocalBoard tells whether a board is kept only in MySpec. */
export function isLocalBoard(board: Pick<Board, "kind">): boolean {
  return asBoardKind(board.kind) === "local";
}

/**
 * isBoardRead tells whether a board has what to show: a local board always does, and a board of GitHub
 * once a reading was delivered.
 */
export function isBoardRead(board: Pick<Board, "kind" | "readAt">): boolean {
  return isLocalBoard(board) || board.readAt !== "";
}

const NO_BOARDS: readonly Board[] = [];

function boardsOf(app: State | null): readonly Board[] {
  return app?.boards ?? NO_BOARDS;
}

/** findBoard is the registered board of an id, null when none is. */
export function findBoard(app: State | null, id: string): Board | null {
  return boardsOf(app).find((board) => board.id === id) ?? null;
}

/** boardOfRepository is the board that manages a repository, null when none does. */
export function boardOfRepository(app: State | null, repositoryId: string): Board | null {
  const boardId = findRepository(app, repositoryId)?.boardId ?? "";
  return boardId === "" ? null : findBoard(app, boardId);
}

/**
 * boardOfTask is the board a task belongs to: the one of its card, null when that board is gone (No board), or the
 * board of its repository when it has no card.
 */
export function boardOfTask(
  app: State | null,
  task: Pick<TaskSummary, "card" | "repositoryId">,
): Board | null {
  if (task.card !== null) {
    return findBoard(app, task.card.boardId);
  }
  return boardOfRepository(app, task.repositoryId);
}

/**
 * repositoryByFullName is the registered repository of an owner/name, ignoring
 * case as GitHub does; null when none is.
 */
export function repositoryByFullName(app: State | null, fullName: string): Repository | null {
  const wanted = fullName.toLowerCase();
  return (
    (app?.repositories ?? []).find((repository) => repository.fullName.toLowerCase() === wanted) ??
    null
  );
}

/** issueLabel is how an issue is named next to its title: "#12". */
export function issueLabel(issue: { number: number }): string {
  return `#${issue.number}`;
}

/** prStateLabel names what became of a pull request. */
export function prStateLabel(state: PullRequestState): string {
  switch (state) {
    case "open":
      return "Open";
    case "merged":
      return "Merged";
    case "closed":
      return "Closed";
  }
}

/** stateLabel names whether an issue is open or closed. */
export function stateLabel(state: IssueState): string {
  switch (state) {
    case "open":
      return "Open";
    case "closed":
      return "Closed";
  }
}
