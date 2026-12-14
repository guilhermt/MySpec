import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LocalBoardDialog } from "@/features/boards/LocalBoardDialog";
import { api } from "@/lib/wails";
import { renderWithStore } from "@/test/render";
import {
  makeBoard,
  makeBoardCard,
  makeLocalBoard,
  makeRepository,
  makeState,
} from "@/test/wails-mock";

const REPOSITORIES = [
  makeRepository({ id: "r-api", owner: "acme", name: "api", fullName: "acme/api" }),
  makeRepository({
    id: "r-docs",
    owner: "acme",
    name: "docs",
    fullName: "acme/docs",
    boardId: "gh",
  }),
];

function add() {
  const onOpenChange = vi.fn();
  const rendered = renderWithStore(
    <LocalBoardDialog mode="add" open onOpenChange={onOpenChange} />,
    {
      state: makeState({
        repositories: REPOSITORIES,
        boards: [makeBoard({ id: "gh", title: "Roadmap", repositoryIds: ["r-docs"] })],
      }),
    },
  );
  return { ...rendered, onOpenChange };
}

function edit(repositories = REPOSITORIES) {
  const onOpenChange = vi.fn();
  const board = makeLocalBoard({
    title: "Notes",
    repositoryIds: ["r-api", "r-docs"],
    cards: [
      makeBoardCard({ key: "#1", repositoryId: "r-api" }),
      makeBoardCard({ key: "#2", repositoryId: "r-api" }),
      makeBoardCard({ key: "#3", repositoryId: "r-docs" }),
    ],
  });
  const rendered = renderWithStore(
    <LocalBoardDialog mode="edit" boardId={board.id} open onOpenChange={onOpenChange} />,
    { state: makeState({ repositories, boards: [board] }) },
  );
  return { ...rendered, onOpenChange };
}

describe("LocalBoardDialog", () => {
  it("opens on the name, listing every repository, with where it already is", async () => {
    add();

    expect(screen.getByRole("dialog", { name: "Add local board" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus());
    expect(screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
    ]);
    expect(screen.getByText("On the board Roadmap")).toBeInTheDocument();
  });

  it("holds the primary back with the reason, until the board has a name and a repository", async () => {
    const { user } = add();
    const primary = screen.getByRole("button", { name: "Add local board" });

    expect(primary).toHaveAccessibleDescription("Name the board to add it.");
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Notes");
    expect(primary).toHaveAccessibleDescription("Check at least one repository.");
    await user.click(screen.getByRole("checkbox", { name: /acme\/api/ }));

    expect(primary).not.toHaveAccessibleDescription();
    expect(api.addLocalBoard).not.toHaveBeenCalled();
  });

  it("adds the board with its name and the checked repositories, and closes", async () => {
    const { user, onOpenChange } = add();

    await user.type(screen.getByRole("textbox", { name: "Name" }), "  Notes ");
    await user.click(screen.getByRole("checkbox", { name: /acme\/docs/ }));
    await user.click(screen.getByRole("button", { name: "Add local board" }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(api.addLocalBoard).toHaveBeenCalledWith({ title: "Notes", repositoryIds: ["r-docs"] });
  });

  it("adds with Ctrl Enter once it can", async () => {
    const { user, onOpenChange } = add();

    await user.type(screen.getByRole("textbox", { name: "Name" }), "Notes");
    await user.click(screen.getByRole("checkbox", { name: /acme\/api/ }));
    await user.keyboard("{Control>}{Enter}{/Control}");

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(api.addLocalBoard).toHaveBeenCalledOnce();
  });

  it("keeps the dialog open under the name when the name is refused", async () => {
    vi.mocked(api.addLocalBoard).mockResolvedValueOnce({
      id: "",
      nameError: "Another board is already named Notes.",
    });
    const { user, onOpenChange } = add();

    await user.type(screen.getByRole("textbox", { name: "Name" }), "Notes");
    await user.click(screen.getByRole("checkbox", { name: /acme\/api/ }));
    await user.click(screen.getByRole("button", { name: "Add local board" }));

    expect(await screen.findByText("Another board is already named Notes.")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  });

  it("says Adding… and stays open while it saves, and a failure goes to the footer", async () => {
    let fail: (reason: Error) => void = () => {};
    vi.mocked(api.addLocalBoard).mockImplementationOnce(
      () => new Promise((_, reject) => (fail = reject)),
    );
    const { user, onOpenChange } = add();

    await user.type(screen.getByRole("textbox", { name: "Name" }), "Notes");
    await user.click(screen.getByRole("checkbox", { name: /acme\/api/ }));
    await user.click(screen.getByRole("button", { name: "Add local board" }));
    expect(screen.getByRole("button", { name: "Adding…" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onOpenChange).not.toHaveBeenCalled();
    fail(new Error("the disk is full"));

    expect(await screen.findByText("the disk is full")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("edits with the board's name and repositories marked", () => {
    edit();

    expect(screen.getByRole("dialog", { name: "Edit Notes" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Notes");
    expect(screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-checked"))).toEqual([
      "true",
      "true",
    ]);
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("says the cards that stay when a repository is unchecked", async () => {
    const { user } = edit();

    await user.click(screen.getByRole("checkbox", { name: /acme\/api/ }));
    expect(screen.getByText("→ 2 cards stay on the board without it.")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /acme\/docs/ }));
    expect(screen.getByText("→ 1 card stays on the board without it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toHaveAccessibleDescription(
      "Check at least one repository.",
    );
    await user.click(screen.getByRole("checkbox", { name: /acme\/api/ }));
    expect(screen.queryByText(/stay on the board without it/)).not.toBeInTheDocument();
  });

  it("warns on the row and in the footer, only for the repositories the board alone configures", async () => {
    const { user } = edit([
      makeRepository({
        id: "r-api",
        owner: "acme",
        name: "api",
        fullName: "acme/api",
        localDeployBoardIds: ["local-board-1"],
      }),
      makeRepository({
        id: "r-docs",
        owner: "acme",
        name: "docs",
        fullName: "acme/docs",
        localDeployBoardIds: ["local-board-1", "local-board-2"],
      }),
    ]);

    await user.click(screen.getByRole("checkbox", { name: /acme\/docs/ }));
    expect(screen.getByText("→ 1 card stays on the board without it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).not.toHaveAccessibleDescription(/deploy/);

    await user.click(screen.getByRole("checkbox", { name: /acme\/api/ }));
    expect(
      screen.getByText(
        "→ 2 cards stay on the board without it. Its deploy configuration is removed.",
      ),
    ).toBeInTheDocument();
    // With no repository left, the reason of the primary comes before the note.
    expect(screen.getByRole("button", { name: "Save" })).toHaveAccessibleDescription(
      "Check at least one repository.",
    );

    await user.click(screen.getByRole("checkbox", { name: /acme\/docs/ }));
    expect(screen.getByRole("button", { name: "Save" })).toHaveAccessibleDescription(
      "Its deploy configuration is removed.",
    );
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("saves the changes of the board", async () => {
    const { user, onOpenChange } = edit();

    await user.clear(screen.getByRole("textbox", { name: "Name" }));
    await user.type(screen.getByRole("textbox", { name: "Name" }), "Ideas");
    await user.click(screen.getByRole("checkbox", { name: /acme\/docs/ }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(api.updateLocalBoard).toHaveBeenCalledWith("local-board-1", {
      title: "Ideas",
      repositoryIds: ["r-api"],
    });
  });

  it("lists the repositories in a bordered list of their own", () => {
    add();

    const list = screen.getByRole("group", { name: "Repositories" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
  });
});
