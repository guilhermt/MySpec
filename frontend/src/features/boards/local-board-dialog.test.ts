import { describe, expect, it } from "vitest";
import {
  cardsOf,
  footerReason,
  onBoardLine,
  sortedRepositories,
  staysLine,
} from "@/features/boards/local-board-dialog";
import { makeBoard, makeBoardCard, makeLocalBoard, makeRepository } from "@/test/wails-mock";

describe("footerReason", () => {
  it("asks for the name first, by what the dialog does", () => {
    expect(footerReason("add", "  ", 0)).toBe("Name the board to add it.");
    expect(footerReason("edit", "", 2)).toBe("Name the board to save it.");
  });

  it("asks for a repository once it has a name", () => {
    expect(footerReason("add", "Notes", 0)).toBe("Check at least one repository.");
  });

  it("has no reason when it can be saved", () => {
    expect(footerReason("add", "Notes", 1)).toBe("");
  });
});

describe("onBoardLine", () => {
  const boards = [makeBoard({ id: "gh", title: "Roadmap" }), makeLocalBoard({ id: "lo" })];

  it("names the board of GitHub the repository is on", () => {
    expect(onBoardLine(makeRepository({ boardId: "gh" }), boards)).toBe("On the board Roadmap");
  });

  it("says nothing for a repository on no board or on a board that is gone", () => {
    expect(onBoardLine(makeRepository({ boardId: "" }), boards)).toBe("");
    expect(onBoardLine(makeRepository({ boardId: "gone" }), boards)).toBe("");
  });
});

describe("cardsOf and staysLine", () => {
  const board = makeLocalBoard({
    cards: [
      makeBoardCard({ key: "#1", repositoryId: "a" }),
      makeBoardCard({ key: "#2", repositoryId: "a" }),
      makeBoardCard({ key: "#3", repositoryId: "a" }),
      makeBoardCard({ key: "#4", repositoryId: "b" }),
    ],
  });

  it("counts the cards of a repository", () => {
    expect(cardsOf(board, "a")).toBe(3);
    expect(cardsOf(board, "b")).toBe(1);
    expect(cardsOf(board, "c")).toBe(0);
  });

  it("says the cards stay, in the plural and the singular, and nothing for none", () => {
    expect(staysLine(3)).toBe("3 cards stay on the board without it.");
    expect(staysLine(1)).toBe("1 card stays on the board without it.");
    expect(staysLine(0)).toBe("");
  });
});

describe("sortedRepositories", () => {
  it("orders by owner/name without mutating the list", () => {
    const list = [
      makeRepository({ id: "2", fullName: "dev/web" }),
      makeRepository({ id: "1", fullName: "Acme/api" }),
    ];

    expect(sortedRepositories(list).map((r) => r.fullName)).toEqual(["Acme/api", "dev/web"]);
    expect(list[0]?.fullName).toBe("dev/web");
  });
});
