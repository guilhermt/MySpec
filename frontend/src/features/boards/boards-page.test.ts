import { describe, expect, it } from "vitest";
import {
  boardRowName,
  deploysLine,
  deploysRemovedLine,
  finalsLine,
  localBoardRowName,
  localCountsLine,
  localRemovalSentence,
  localRepositoriesLine,
  namesOf,
  projectRef,
  removalLines,
  removalSentence,
  repositoriesLine,
} from "@/features/boards/boards-page";
import {
  makeBoard,
  makeBoardCard,
  makeBoardRemoval,
  makeLocalBoard,
  makeLocalBoardRemoval,
  makeRepository,
} from "@/test/wails-mock";

const NOW = Date.parse("2026-09-16T12:05:00Z");
const TRAILER = "Tasks keep their cards, and nothing changes on GitHub or on disk.";

function repository(name: string, owner = "dev") {
  return makeRepository({ id: `${owner}-${name}`, owner, name, fullName: `${owner}/${name}` });
}

describe("projectRef", () => {
  it("is the owner, projects and the number", () => {
    expect(projectRef(makeBoard({ owner: "acme", number: 7 }))).toBe("acme/projects/7");
  });
});

describe("namesOf", () => {
  it.each([
    ["short names, alphabetical, when all are of the owner", ["dev/web", "dev/api"], "api, web"],
    ["owner/name in all when one is of another owner", ["dev/api", "ana/api"], "ana/api, dev/api"],
    ["nothing for no names", [], ""],
  ])("is %s", (_name, names, want) => {
    expect(namesOf("dev", names)).toBe(want);
  });
});

describe("repositoriesLine", () => {
  const ids = (...repositories: ReturnType<typeof repository>[]) =>
    repositories.map((entry) => entry.id);

  it("gives the type, the count and the short names in order", () => {
    const [web, api, docs] = [repository("web"), repository("api"), repository("docs")];
    const board = makeBoard({ repositoryIds: ids(web, api) });

    expect(repositoriesLine(board, [web, api, docs])).toBe(
      "Organization · 2 repositories: api, web",
    );
  });

  it("says one repository in the singular and a user as User", () => {
    const api = repository("api", "ana");
    const board = makeBoard({ owner: "ana", ownerType: "user", repositoryIds: ids(api) });

    expect(repositoriesLine(board, [api])).toBe("User · 1 repository: api");
  });

  it("adds the deploy configurations that go with the board", () => {
    expect(removalLines(makeBoard(), makeBoardRemoval({ deploys: 3 }))).toEqual([
      { label: "", names: "The deploy configuration of 3 repositories is removed." },
    ]);
    expect(removalLines(makeBoard(), makeBoardRemoval({ deploys: 1 }))).toEqual([
      { label: "", names: "The deploy configuration of 1 repository is removed." },
    ]);
  });

  it("writes owner/name in all when one repository is of another owner", () => {
    const [mine, theirs] = [repository("api"), repository("api", "ana")];
    const board = makeBoard({ repositoryIds: ids(mine, theirs) });

    expect(repositoriesLine(board, [mine, theirs])).toBe(
      "Organization · 2 repositories: ana/api, dev/api",
    );
  });

  it("says there are none", () => {
    expect(repositoriesLine(makeBoard({ repositoryIds: [] }), [repository("web")])).toBe(
      "Organization · No repositories",
    );
  });
});

describe("finalsLine", () => {
  it.each([
    [
      "the finals in the order of the board and the new card status",
      { newCardStatus: "todo" },
      "Final: Done · New cards: Todo",
    ],
    [
      "None for no final status and for no new card status",
      { statuses: [{ id: "todo", name: "Todo", final: false }] },
      "Final: None · New cards: None",
    ],
    [
      "the line of a board without a Status field",
      { hasStatus: false, statuses: [] },
      "No Status field: its cards end when their issues close",
    ],
  ])("is %s", (_name, overrides, want) => {
    expect(finalsLine(makeBoard(overrides))).toBe(want);
  });

  it("lists several finals", () => {
    const board = makeBoard({
      statuses: [
        { id: "a", name: "Done", final: true },
        { id: "b", name: "Won't do", final: true },
        { id: "c", name: "Todo", final: false },
      ],
    });

    expect(finalsLine(board)).toBe("Final: Done, Won't do · New cards: None");
  });
});

describe("boardRowName", () => {
  const failure = { reason: "failed", message: "boom", failedAt: "2026-09-16T12:04:00Z" };

  it.each([
    ["read", {}, "Roadmap, dev, 1 repository, read 5m ago, Deploys not set up"],
    ["never read", { readAt: "" }, "Roadmap, dev, 1 repository, not read yet, Deploys not set up"],
    [
      "failed",
      { failure },
      "Roadmap, dev, 1 repository, read 5m ago, the last reading failed, Deploys not set up",
    ],
    [
      "with the deploys on",
      { deploys: { configured: true, enabled: true, repositories: 2 } },
      "Roadmap, dev, 1 repository, read 5m ago, Deploys · 2 repositories",
    ],
  ])("names a board %s", (_name, overrides, want) => {
    expect(boardRowName(makeBoard(overrides), 1, NOW)).toBe(want);
  });
});

describe("deploysLine", () => {
  it.each([
    ["not set up", { configured: false, enabled: false, repositories: 0 }, "Deploys not set up"],
    ["off", { configured: true, enabled: false, repositories: 3 }, "Deploys off"],
    [
      "on without a repository",
      { configured: true, enabled: true, repositories: 0 },
      "Deploys on · no repository",
    ],
    ["on with one", { configured: true, enabled: true, repositories: 1 }, "Deploys · 1 repository"],
    [
      "on with several",
      { configured: true, enabled: true, repositories: 4 },
      "Deploys · 4 repositories",
    ],
  ])("says deploys %s", (_name, deploys, want) => {
    expect(deploysLine(makeBoard({ deploys }))).toBe(want);
  });
});

describe("removalSentence", () => {
  it.each([
    [
      { toNoBoard: 5, removed: 1 },
      `5 repositories move to No board and 1 leaves MySpec. ${TRAILER}`,
    ],
    [{ toNoBoard: 1, removed: 2 }, `1 repository moves to No board and 2 leave MySpec. ${TRAILER}`],
    [{ toNoBoard: 1, removed: 0 }, `1 repository moves to No board. ${TRAILER}`],
    [{ toNoBoard: 3, removed: 0 }, `3 repositories move to No board. ${TRAILER}`],
    [{ toNoBoard: 0, removed: 2 }, `2 repositories leave MySpec. ${TRAILER}`],
    [{ toNoBoard: 0, removed: 1 }, `1 repository leaves MySpec. ${TRAILER}`],
    [{ toNoBoard: 0, removed: 0 }, `The board has no repositories. ${TRAILER}`],
  ])("says %j", (counts, want) => {
    expect(removalSentence(makeBoardRemoval(counts))).toBe(want);
  });
});

describe("removalLines", () => {
  it("has a line for each destination with names", () => {
    const removal = makeBoardRemoval({
      toNoBoard: 2,
      removed: 1,
      toNoBoardNames: ["dev/web", "dev/api"],
      removedNames: ["dev/billing"],
    });

    expect(removalLines(makeBoard(), removal)).toEqual([
      { label: "To No board:", names: "api, web" },
      { label: "Leaves MySpec:", names: "billing, with no clone, tasks or reviews" },
    ]);
  });

  it("leaves out a destination without names", () => {
    const removal = makeBoardRemoval({ toNoBoard: 1, toNoBoardNames: ["dev/api"] });

    expect(removalLines(makeBoard(), removal)).toEqual([{ label: "To No board:", names: "api" }]);
    expect(removalLines(makeBoard(), makeBoardRemoval())).toEqual([]);
  });

  it("writes owner/name in all when a name is not of the owner of the board", () => {
    const removal = makeBoardRemoval({ removed: 2, removedNames: ["dev/api", "ana/api"] });

    expect(removalLines(makeBoard(), removal)).toEqual([
      { label: "Leaves MySpec:", names: "ana/api, dev/api, with no clone, tasks or reviews" },
    ]);
  });
});

describe("localRepositoriesLine", () => {
  const repositories = [
    repository("docs", "acme"),
    repository("api", "acme"),
    repository("billing", "acme"),
    repository("api", "ana"),
  ];
  const on = (...names: string[]) =>
    makeLocalBoard({
      repositoryIds: repositories.filter((r) => names.includes(r.fullName)).map((r) => r.id),
    });

  it("counts the repositories with their short names, alphabetical", () => {
    expect(localRepositoriesLine(on("acme/docs", "acme/api", "acme/billing"), repositories)).toBe(
      "3 repositories: api, billing, docs",
    );
    expect(localRepositoriesLine(on("acme/api"), repositories)).toBe("1 repository: api");
  });

  it("uses owner/name in all when the owners differ", () => {
    expect(localRepositoriesLine(on("acme/api", "ana/api"), repositories)).toBe(
      "2 repositories: acme/api, ana/api",
    );
  });

  it("says no repositories for none", () => {
    expect(localRepositoriesLine(on(), repositories)).toBe("No repositories");
  });
});

describe("localCountsLine", () => {
  const cards = (statusId: string, count: number) =>
    Array.from({ length: count }, (_, at) => makeBoardCard({ key: `#${statusId}${at}`, statusId }));

  it("counts the cards by status, in the order of the statuses, without the empty ones", () => {
    const board = makeLocalBoard({
      cards: [...cards("done", 12), ...cards("todo", 3), ...cards("in_progress", 1)],
    });

    expect(localCountsLine(board)).toBe("3 Todo · 1 In progress · 12 Done");
    expect(localCountsLine(makeLocalBoard({ cards: cards("done", 2) }))).toBe("2 Done");
  });

  it("says no cards for an empty board", () => {
    expect(localCountsLine(makeLocalBoard({ cards: [] }))).toBe("No cards");
  });
});

describe("deploysRemovedLine", () => {
  it("counts the repositories whose deploy configuration goes", () => {
    expect(deploysRemovedLine(1)).toBe("The deploy configuration of 1 repository is removed.");
    expect(deploysRemovedLine(3)).toBe("The deploy configuration of 3 repositories is removed.");
  });
});

describe("localRemovalSentence", () => {
  const TAIL = "Nothing changes on GitHub or on disk.";

  it("says the cards are deleted, the tasks keep theirs and the discussions move", () => {
    expect(localRemovalSentence(makeLocalBoardRemoval({ cards: 15, discussions: 2 }))).toBe(
      `Its 15 cards are deleted. Tasks created from them keep their cards as they were, and its 2 active discussions move to No board. ${TAIL}`,
    );
  });

  it("uses the singular and leaves out the discussions when there are none", () => {
    expect(localRemovalSentence(makeLocalBoardRemoval({ cards: 1, discussions: 1 }))).toBe(
      `1 card is deleted. Tasks created from them keep their cards as they were, and its active discussion moves to No board. ${TAIL}`,
    );
    expect(localRemovalSentence(makeLocalBoardRemoval({ cards: 4, discussions: 0 }))).toBe(
      `Its 4 cards are deleted. Tasks created from them keep their cards as they were. ${TAIL}`,
    );
  });

  it("says the board has no cards", () => {
    expect(localRemovalSentence(makeLocalBoardRemoval())).toBe(`The board has no cards. ${TAIL}`);
    expect(localRemovalSentence(makeLocalBoardRemoval({ discussions: 2 }))).toBe(
      `The board has no cards. Its 2 active discussions move to No board. ${TAIL}`,
    );
  });
});

describe("removalLines with local boards", () => {
  it("counts the local boards that keep a repository leaving the board", () => {
    const repositories = [
      makeRepository({ fullName: "dev/api", localBoardIds: ["Notes", "Ideas"] }),
      makeRepository({ id: "repo-2", fullName: "dev/web", localBoardIds: ["Notes"] }),
      makeRepository({ id: "repo-3", fullName: "dev/docs" }),
    ];
    const removal = makeBoardRemoval({
      toNoBoard: 3,
      toNoBoardNames: ["dev/api", "dev/web", "dev/docs"],
    });

    expect(removalLines(makeBoard(), removal, repositories)).toEqual([
      { label: "To No board:", names: "api (2 local boards), docs, web (1 local board)" },
    ]);
  });
});

describe("localBoardRowName", () => {
  it("ends with the deploys of the board", () => {
    const board = makeLocalBoard({ title: "Notes", cards: [makeBoardCard()] });

    expect(localBoardRowName(board, 2)).toBe(
      "Notes, local board, 2 repositories, 1 card, Deploys not set up",
    );
    expect(
      localBoardRowName(
        makeLocalBoard({ deploys: { configured: true, enabled: true, repositories: 4 } }),
        1,
      ),
    ).toBe("Notes, local board, 1 repository, 0 cards, Deploys · 4 repositories");
  });
});

describe("deploysRemovedLine", () => {
  it("counts the repositories", () => {
    expect(deploysRemovedLine(1)).toBe("The deploy configuration of 1 repository is removed.");
    expect(deploysRemovedLine(3)).toBe("The deploy configuration of 3 repositories is removed.");
  });
});
