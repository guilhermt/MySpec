import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RemoveLocalBoardDialog } from "@/features/boards/RemoveLocalBoardDialog";
import { api } from "@/lib/wails";
import { renderWithStore } from "@/test/render";
import { makeLocalBoard, makeLocalBoardRemoval, makeState } from "@/test/wails-mock";

function dialog() {
  const onOpenChange = vi.fn();
  const onRemoved = vi.fn();
  const board = makeLocalBoard();
  const rendered = renderWithStore(
    <RemoveLocalBoardDialog board={board} open onOpenChange={onOpenChange} onRemoved={onRemoved} />,
    { state: makeState({ boards: [board] }) },
  );
  return { ...rendered, onOpenChange, onRemoved };
}

describe("RemoveLocalBoardDialog", () => {
  it("says what removing does, and opens on Cancel", async () => {
    vi.mocked(api.previewRemoveLocalBoard).mockResolvedValue(
      makeLocalBoardRemoval({ cards: 15, discussions: 2 }),
    );
    dialog();

    expect(screen.getByRole("alertdialog", { name: "Remove Notes?" })).toBeInTheDocument();
    expect(
      await screen.findByText(
        "Its 15 cards are deleted. Tasks created from them keep their cards as they were, and its 2 active discussions move to No board. Nothing changes on GitHub or on disk.",
      ),
    ).toBeInTheDocument();
    expect(api.previewRemoveLocalBoard).toHaveBeenCalledWith("local-board-1");
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
  });

  it("says the deploy configurations that go with the board", async () => {
    vi.mocked(api.previewRemoveLocalBoard).mockResolvedValue(
      makeLocalBoardRemoval({ cards: 1, deploys: 2 }),
    );
    dialog();

    expect(
      await screen.findByText("The deploy configuration of 2 repositories is removed."),
    ).toBeInTheDocument();
  });

  it("says nothing of deploys when the board has none", async () => {
    vi.mocked(api.previewRemoveLocalBoard).mockResolvedValue(makeLocalBoardRemoval({ cards: 1 }));
    dialog();

    await screen.findByText(/1 card is deleted/);
    expect(screen.queryByText(/deploy configuration/)).not.toBeInTheDocument();
  });

  it("removes the board, says it was removed and closes", async () => {
    const { user, onOpenChange, onRemoved } = dialog();

    await user.click(screen.getByRole("button", { name: "Remove board" }));

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(api.removeLocalBoard).toHaveBeenCalledWith("local-board-1");
    expect(onRemoved).toHaveBeenCalledOnce();
  });

  it("stays open while it removes, and keeps a refusal in the footer", async () => {
    let refuse: (reason: Error) => void = () => {};
    vi.mocked(api.removeLocalBoard).mockImplementationOnce(
      () => new Promise<void>((_, reject) => (refuse = reject)),
    );
    const { user, onOpenChange, onRemoved } = dialog();

    await user.click(screen.getByRole("button", { name: "Remove board" }));
    expect(screen.getByRole("button", { name: "Removing…" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onOpenChange).not.toHaveBeenCalled();
    refuse(new Error("the store is busy"));

    expect(await screen.findByText("the store is busy")).toBeInTheDocument();
    expect(onRemoved).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("doesn't stop the removal when the preview can't be read", async () => {
    vi.mocked(api.previewRemoveLocalBoard).mockRejectedValue(new Error("no reading"));
    const { user, onRemoved } = dialog();

    expect(
      await screen.findByText("Couldn't tell what happens to its cards: no reading"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove board" }));

    await waitFor(() => expect(onRemoved).toHaveBeenCalledOnce());
  });

  it("doesn't remove with Ctrl Enter", async () => {
    const { user } = dialog();

    await user.keyboard("{Control>}{Enter}{/Control}");

    expect(api.removeLocalBoard).not.toHaveBeenCalled();
  });
});
