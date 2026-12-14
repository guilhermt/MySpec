import { pluralize } from "@/features/boards/board-dialog";
import type { Board, BoardRemoval, LocalBoardRemoval, Repository } from "@/lib/wails";
import { age } from "@/lib/when";

/** TRAILER is what a removal never touches: the cards of the tasks, GitHub and the disk. */
const TRAILER = "Tasks keep their cards, and nothing changes on GitHub or on disk.";

/** projectRef is "acme/projects/7". */
export function projectRef(board: Board): string {
  return `${board.owner}/projects/${board.number}`;
}

/** namesOf are the short names, or owner/name in all when one is not of the board's owner. */
export function namesOf(owner: string, fullNames: readonly string[]): string {
  const prefix = `${owner}/`;
  const ofOwner = fullNames.every((name) => name.startsWith(prefix));
  const names = fullNames.map((name) => (ofOwner ? name.slice(prefix.length) : name));
  return names.sort((a, b) => a.localeCompare(b)).join(", ");
}

/**
 * withLocalBoards is namesOf, with "(1 local board)" after a repository that is also on local boards,
 * which keep it when the board goes.
 */
function withLocalBoards(
  owner: string,
  fullNames: readonly string[],
  repositories: readonly Repository[],
): string {
  const labels = namesOf(owner, fullNames).split(", ");
  const prefix = `${owner}/`;
  const ofOwner = fullNames.every((name) => name.startsWith(prefix));
  const shown = (fullName: string) => (ofOwner ? fullName.slice(prefix.length) : fullName);
  return labels
    .map((label) => {
      const fullName = fullNames.find((name) => shown(name) === label);
      const own = repositories.find((repository) => repository.fullName === fullName);
      const count = (own?.localBoardIds ?? []).length;
      return count > 0 ? `${label} (${pluralize(count, "local board")})` : label;
    })
    .join(", ");
}

/** repositoriesLine is "Organization · 6 repositories: api, billing, …", "1 repository: api", "No repositories". */
export function repositoriesLine(board: Board, repositories: readonly Repository[]): string {
  const type = board.ownerType === "user" ? "User" : "Organization";
  const ids = new Set(board.repositoryIds ?? []);
  const names = repositories.filter((repository) => ids.has(repository.id));
  if (names.length === 0) {
    return `${type} · No repositories`;
  }
  const list = namesOf(
    board.owner,
    names.map((repository) => repository.fullName),
  );
  return `${type} · ${pluralize(names.length, "repository", "repositories")}: ${list}`;
}

/** finalsLine is "Final: Done, Won't do, Duplicate · New cards: None", or the line of a board without Status. */
export function finalsLine(board: Board): string {
  const statuses = board.statuses ?? [];
  if (!board.hasStatus || statuses.length === 0) {
    return "No Status field: its cards end when their issues close";
  }
  const finals = statuses.filter((status) => status.final).map((status) => status.name);
  const newCard = statuses.find((status) => status.id === board.newCardStatus);
  return `Final: ${finals.length === 0 ? "None" : finals.join(", ")} · New cards: ${newCard?.name ?? "None"}`;
}

/** deploysLine is "Deploys not set up", "Deploys off", "Deploys on · no repository" or "Deploys · 4 repositories". */
export function deploysLine(board: Board): string {
  const { configured, enabled, repositories } = board.deploys;
  if (!configured) {
    return "Deploys not set up";
  }
  if (!enabled) {
    return "Deploys off";
  }
  return repositories === 0
    ? "Deploys on · no repository"
    : `Deploys · ${pluralize(repositories, "repository", "repositories")}`;
}

/** boardRowName is "Platform Roadmap, acme, 6 repositories, read 2m ago[, the last reading failed], Deploys off". */
export function boardRowName(board: Board, count: number, now: number): string {
  const read = board.readAt === "" ? "not read yet" : `read ${age(board.readAt, now)}`;
  const failed = board.failure === null ? "" : ", the last reading failed";
  return `${board.title}, ${board.owner}, ${pluralize(count, "repository", "repositories")}, ${read}${failed}, ${deploysLine(board)}`;
}

/** removalSentence is "5 repositories move to No board and 1 leaves MySpec. Tasks keep their cards, …". */
export function removalSentence(removal: BoardRemoval): string {
  const { toNoBoard, removed } = removal;
  const moving = toNoBoard === 1 ? "1 repository moves" : `${toNoBoard} repositories move`;
  const leaving = removed === 1 ? "1 leaves" : `${removed} leave`;
  if (toNoBoard > 0 && removed > 0) {
    return `${moving} to No board and ${leaving} MySpec. ${TRAILER}`;
  }
  if (toNoBoard > 0) {
    return `${moving} to No board. ${TRAILER}`;
  }
  if (removed > 0) {
    return `${removed === 1 ? "1 repository leaves" : `${removed} repositories leave`} MySpec. ${TRAILER}`;
  }
  return `The board has no repositories. ${TRAILER}`;
}

/** localRepositoriesLine is "3 repositories: api, billing, docs", "1 repository: api", "No repositories". */
export function localRepositoriesLine(board: Board, repositories: readonly Repository[]): string {
  const ids = new Set(board.repositoryIds ?? []);
  const own = repositories.filter((repository) => ids.has(repository.id));
  const first = own[0];
  if (first === undefined) {
    return "No repositories";
  }
  const list = namesOf(
    first.owner,
    own.map((repository) => repository.fullName),
  );
  return `${pluralize(own.length, "repository", "repositories")}: ${list}`;
}

/** localCountsLine is "3 Todo · 1 In progress · 12 Done", in the order of the statuses and only those with cards, or "No cards". */
export function localCountsLine(board: Board): string {
  const cards = board.cards ?? [];
  const parts = (board.statuses ?? [])
    .map((status) => ({
      name: status.name,
      count: cards.filter((card) => card.statusId === status.id).length,
    }))
    .filter(({ count }) => count > 0)
    .map(({ name, count }) => `${count} ${name}`);
  return parts.length === 0 ? "No cards" : parts.join(" · ");
}

/** localBoardRowName is "Notes, local board, 2 repositories, 15 cards, Deploys off". */
export function localBoardRowName(board: Board, count: number): string {
  return `${board.title}, local board, ${pluralize(count, "repository", "repositories")}, ${pluralize((board.cards ?? []).length, "card")}, ${deploysLine(board)}`;
}

/** deploysRemovedLine is "The deploy configuration of 3 repositories is removed." */
export function deploysRemovedLine(count: number): string {
  return `The deploy configuration of ${pluralize(count, "repository", "repositories")} is removed.`;
}

/** localRemovalSentence is "Its 15 cards are deleted. Tasks created from them keep their cards as they were, and its 2 active discussions move to No board. Nothing changes on GitHub or on disk." */
export function localRemovalSentence(removal: LocalBoardRemoval): string {
  const { cards, discussions } = removal;
  const deleted =
    cards === 0
      ? "The board has no cards."
      : `${cards === 1 ? "1 card is" : `Its ${cards} cards are`} deleted.`;
  if (cards === 0) {
    const moved =
      discussions === 0
        ? ""
        : ` Its ${discussions === 1 ? "active discussion moves" : `${discussions} active discussions move`} to No board.`;
    return `${deleted}${moved} Nothing changes on GitHub or on disk.`;
  }
  const kept = "Tasks created from them keep their cards as they were";
  const moved =
    discussions === 0
      ? ""
      : `, and its ${discussions === 1 ? "active discussion moves" : `${discussions} active discussions move`} to No board`;
  return `${deleted} ${kept}${moved}. Nothing changes on GitHub or on disk.`;
}

/** deploysRemovedLine is "The deploy configuration of 3 repositories is removed." */
export function deploysRemovedLine(count: number): string {
  return `The deploy configuration of ${pluralize(count, "repository", "repositories")} is removed.`;
}

/**
 * removalLines are "To No board: …" and "Leaves MySpec: …, with no clone, tasks or reviews", each
 * only when it has names, and, with a label of "", the sentence of the deploy configurations that
 * go with the board.
 */
export function removalLines(
  board: Board,
  removal: BoardRemoval,
  repositories: readonly Repository[] = [],
): { label: string; names: string }[] {
  const lines: { label: string; names: string }[] = [];
  const moving = removal.toNoBoardNames ?? [];
  const leaving = removal.removedNames ?? [];
  if (moving.length > 0) {
    lines.push({
      label: "To No board:",
      names: withLocalBoards(board.owner, moving, repositories),
    });
  }
  if (leaving.length > 0) {
    lines.push({
      label: "Leaves MySpec:",
      names: `${namesOf(board.owner, leaving)}, with no clone, tasks or reviews`,
    });
  }
  if (removal.deploys > 0) {
    lines.push({
      label: "",
      names: deploysRemovedLine(removal.deploys),
    });
  }
  return lines;
}
