import { pluralize } from "@/features/boards/board-dialog";
import type { Board, Repository } from "@/lib/wails";

/**
 * footerReason is what holds the primary back: the name, or the repositories; "" when the board can be
 * saved.
 */
export function footerReason(mode: "add" | "edit", name: string, checked: number): string {
  if (name.trim() === "") {
    return `Name the board to ${mode === "add" ? "add" : "save"} it.`;
  }
  return checked === 0 ? "Check at least one repository." : "";
}

/** onBoardLine is the title of the board of GitHub a repository is on, as "On the board Roadmap"; "" with none. */
export function onBoardLine(repository: Repository, boards: readonly Board[]): string {
  if (repository.boardId === "") {
    return "";
  }
  const board = boards.find((each) => each.id === repository.boardId);
  return board === undefined || board.kind === "local" ? "" : `On the board ${board.title}`;
}

/** cardsOf is how many cards of the board are of a repository. */
export function cardsOf(board: Board, repositoryId: string): number {
  return (board.cards ?? []).filter((card) => card.repositoryId === repositoryId).length;
}

/** staysLine is "3 cards stay on the board without it."; "" when the repository has no cards there. */
export function staysLine(count: number): string {
  if (count === 0) {
    return "";
  }
  return `${pluralize(count, "card")} ${count === 1 ? "stays" : "stay"} on the board without it.`;
}

/** losesDeploys is whether leaving the board takes the deploy configuration of the repository with it: the board is the only one that has it. */
export function losesDeploys(repository: Repository, boardId: string): boolean {
  const ids = repository.localDeployBoardIds ?? [];
  return ids.length === 1 && ids[0] === boardId;
}

/** uncheckedLine is what unchecking a repository does: what stays, then the loss of its deploy configuration; "" with neither. */
export function uncheckedLine(stays: string, loses: boolean): string {
  if (!loses) {
    return stays;
  }
  const removed = "Its deploy configuration is removed.";
  return stays === "" ? removed : `${stays} ${removed}`;
}

/** deploysNote is the footer note of the repositories that lose their deploy configuration; "" with none. */
export function deploysNote(count: number): string {
  if (count === 0) {
    return "";
  }
  return count === 1
    ? "Its deploy configuration is removed."
    : "Their deploy configurations are removed.";
}

/** sortedRepositories are the registered repositories by owner/name, as the dialog lists them. */
export function sortedRepositories(repositories: readonly Repository[]): Repository[] {
  return [...repositories].sort((a, b) =>
    a.fullName.toLowerCase().localeCompare(b.fullName.toLowerCase()),
  );
}
