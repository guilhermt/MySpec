import { describe, expect, it } from "vitest";
import { publishedLineOf, roundLineOf } from "@/features/chat/discussion-markers";
import { makeDraft } from "@/test/wails-mock";

const NOW = new Date(2026, 8, 24, 16, 0).getTime();
const BOARD = "7d1c2f10-aaaa-4bbb-8ccc-0123456789ab";
const LOCAL = { boardId: BOARD };
const AT = new Date(2026, 8, 24, 15, 10).toISOString();

const added = (id: string, number: number, outcome: "created" | "updated" = "created") =>
  makeDraft({
    id,
    position: number === 12 ? 1 : 2,
    title: `Card ${number}`,
    round: 1,
    published: true,
    outcome,
    number,
    publishedAt: AT,
    repository: "acme/api",
    url: "",
  });

function rowsOf(view: ReturnType<typeof publishedLineOf>) {
  return view.body.kind === "drafts" ? view.body.rows : [];
}

describe("the publication of a round on a local board", () => {
  it("says Added, with what each draft became and a link to its card on the board", () => {
    const drafts = [
      added("d1", 12),
      added("d2", 4, "updated"),
      makeDraft({ id: "d3", position: 30, round: 1, decision: "discarded", title: "Skipped" }),
    ];

    const view = publishedLineOf(1, drafts, NOW, LOCAL);

    expect(view.text).toBe("Added");
    expect(view.complement).toBe("round 1 · 1 added, 1 updated");
    expect(rowsOf(view).map((row) => [row.status, row.link])).toEqual([
      ["Added #12", { label: "#12", url: "", key: `${BOARD}#12` }],
      ["Updated #4", { label: "#4", url: "", key: `${BOARD}#4` }],
      ["Discarded · not added", null],
    ]);
  });

  it("says Recording stopped when a draft failed", () => {
    const drafts = [
      added("d1", 12),
      makeDraft({
        id: "d2",
        position: 2,
        round: 1,
        title: "Broken",
        decision: "approved",
        publishError: "The board is gone.",
      }),
    ];

    const view = publishedLineOf(1, drafts, NOW, LOCAL);

    expect(view.text).toBe("Recording stopped");
    expect(view.complement).toBe("round 1 · 1 added · Broken failed");
  });

  it("says nothing added, and names an update by its number", () => {
    const update = makeDraft({
      id: "d1",
      round: 1,
      kind: "update",
      decision: "discarded",
      title: "Rewrite",
      card: {
        key: `${BOARD}#4`,
        repository: "acme/api",
        number: 4,
        title: "Old",
        url: "",
      },
    });

    const view = publishedLineOf(1, [update], NOW, LOCAL);

    expect(view.complement).toBe("round 1 · nothing added");
    expect(rowsOf(view)[0]?.prefix).toBe("Update #4 · ");
  });

  it("keeps the words of GitHub for a discussion of GitHub", () => {
    const view = publishedLineOf(1, [added("d1", 12)], NOW);

    expect(view.text).toBe("Published");
    expect(view.complement).toBe("round 1 · 1 created");
    expect(rowsOf(view)[0]?.status).toBe("Created web#12".replace("web", "api"));
  });

  it("folds an earlier round as nothing added", () => {
    const view = roundLineOf(1, [makeDraft({ id: "d1", round: 1 })], 0, LOCAL);

    expect(view.complement).toBe("1 draft · nothing added");
  });
});
