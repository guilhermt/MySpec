import { describe, expect, it } from "vitest";
import {
  boardOfRepository,
  boardOfTask,
  findBoard,
  isBoardRead,
  isLocalBoard,
  issueLabel,
  needsRereading,
  prStateLabel,
  repositoryByFullName,
  stateLabel,
} from "@/lib/boards";
import {
  makeBoard,
  makeLocalBoard,
  makeRepository,
  makeState,
  makeTask,
  makeTaskCard,
} from "@/test/wails-mock";

const ROADMAP = makeBoard();
const OPS = makeBoard({ id: "board-2", title: "Ops", repositoryIds: ["repo-2"] });
const WEB = makeRepository({ boardId: "board-1" });
const API = makeRepository({ id: "repo-2", name: "api", fullName: "dev/api", boardId: "board-2" });
const LOOSE = makeRepository({ id: "repo-3", name: "cli", fullName: "dev/cli" });

const app = makeState({ boards: [ROADMAP, OPS], repositories: [WEB, API, LOOSE] });

describe("findBoard", () => {
  it("is the board of an id", () => {
    expect(findBoard(app, "board-2")).toBe(OPS);
  });

  it("is null for an id no board has, or before the first snapshot", () => {
    expect(findBoard(app, "board-9")).toBeNull();
    expect(findBoard(null, "board-1")).toBeNull();
  });
});

describe("boardOfRepository", () => {
  it("is the board that manages the repository", () => {
    expect(boardOfRepository(app, "repo-2")).toBe(OPS);
  });

  it("is null for a repository without a board, or not registered", () => {
    expect(boardOfRepository(app, "repo-3")).toBeNull();
    expect(boardOfRepository(app, "repo-9")).toBeNull();
  });
});

describe("repositoryByFullName", () => {
  it("is the registered repository of an owner/name", () => {
    expect(repositoryByFullName(app, "dev/api")).toBe(API);
  });

  it("matches an owner/name written in another case", () => {
    expect(repositoryByFullName(app, "Dev/API")).toBe(API);
  });

  it("is null for a repository not registered", () => {
    expect(repositoryByFullName(app, "dev/other")).toBeNull();
    expect(repositoryByFullName(null, "dev/api")).toBeNull();
  });
});

describe("labels", () => {
  it("names an issue by its number", () => {
    expect(issueLabel({ number: 12 })).toBe("#12");
  });

  it("names the states of a pull request and of an issue", () => {
    expect(prStateLabel("open")).toBe("Open");
    expect(prStateLabel("merged")).toBe("Merged");
    expect(prStateLabel("closed")).toBe("Closed");
    expect(stateLabel("open")).toBe("Open");
    expect(stateLabel("closed")).toBe("Closed");
  });
});

describe("isLocalBoard and isBoardRead", () => {
  it("tell a board kept in MySpec from a board of GitHub", () => {
    expect(isLocalBoard(makeLocalBoard())).toBe(true);
    expect(isLocalBoard(makeBoard())).toBe(false);
  });

  it("takes a local board as read, and a board of GitHub once a reading was delivered", () => {
    expect(isBoardRead(makeLocalBoard({ readAt: "" }))).toBe(true);
    expect(isBoardRead(makeBoard({ readAt: "2026-09-16T12:00:00Z" }))).toBe(true);
    expect(isBoardRead(makeBoard({ readAt: "" }))).toBe(false);
  });
});

describe("boardOfTask", () => {
  const LOCAL = makeLocalBoard({ id: "lb-1", repositoryIds: ["repo-1"] });
  const withLocal = makeState({ boards: [ROADMAP, OPS, LOCAL], repositories: [WEB, API, LOOSE] });

  it("is the board of the card of the task, even when the repository is on another board", () => {
    const task = makeTask({
      repositoryId: "repo-1",
      card: makeTaskCard({ boardId: "lb-1", key: "lb-1#3", local: true }),
    });

    expect(boardOfTask(withLocal, task)).toBe(LOCAL);
  });

  it("is null when the board of the card is gone: No board", () => {
    const task = makeTask({ repositoryId: "repo-1", card: makeTaskCard({ boardId: "gone" }) });

    expect(boardOfTask(withLocal, task)).toBeNull();
  });

  it("is the board of the repository for a task without a card, null for a repository without one", () => {
    expect(boardOfTask(withLocal, makeTask({ repositoryId: "repo-2", card: null }))).toBe(OPS);
    expect(boardOfTask(withLocal, makeTask({ repositoryId: "repo-3", card: null }))).toBeNull();
  });
});

describe("needsRereading", () => {
  const recent = new Date().toISOString();
  const old = new Date(Date.now() - 10 * 60_000).toISOString();

  it("is false for a card of a local board, whatever its reading", () => {
    expect(needsRereading({ readAt: "", unconfirmed: true }, makeLocalBoard())).toBe(false);
    expect(needsRereading({ readAt: old, unconfirmed: false }, makeBoard())).toBe(true);
  });

  it("is false for a recent reading that is confirmed", () => {
    expect(needsRereading({ readAt: recent, unconfirmed: false })).toBe(false);
  });

  it("is true for an old reading, or for relations that wait for confirmation", () => {
    expect(needsRereading({ readAt: old, unconfirmed: false })).toBe(true);
    expect(needsRereading({ readAt: recent, unconfirmed: true })).toBe(true);
  });
});
