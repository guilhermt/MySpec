import { act, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DeleteCardDialog } from "@/features/board/DeleteCardDialog";
import { api } from "@/lib/wails";
import { renderWithStore } from "@/test/render";
import { makeCardDeletion, makeLocalBoard, makeState } from "@/test/wails-mock";

function dialog() {
  const onOpenChange = vi.fn();
  const onDeleted = vi.fn();
  const rendered = renderWithStore(
    <DeleteCardDialog
      boardId="local-board-1"
      number={4}
      open
      onOpenChange={onOpenChange}
      onDeleted={onDeleted}
    />,
    { state: makeState({ boards: [makeLocalBoard()] }) },
  );
  return { ...rendered, onOpenChange, onDeleted };
}

describe("DeleteCardDialog", () => {
  it("says the card leaves the board and what changes around it", async () => {
    vi.mocked(api.previewDeleteCard).mockResolvedValue(
      makeCardDeletion({ dependents: ["#9", "#12"], children: ["#3", "#5"] }),
    );
    dialog();

    expect(screen.getByRole("alertdialog", { name: "Delete #4?" })).toBeInTheDocument();
    expect(
      screen.getByText("#4 leaves the board. Archived tasks of the card keep it as it was."),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Dependencies on #4 are removed from #9 and #12."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Its cards stay on the board without an epic: #3 and #5."),
    ).toBeInTheDocument();
    expect(api.previewDeleteCard).toHaveBeenCalledWith("local-board-1", 4);
  });

  it("has no line for a card nothing depends on", async () => {
    const preview = makeCardDeletion({ dependents: [], children: [] });
    vi.mocked(api.previewDeleteCard).mockResolvedValue(preview);
    dialog();

    await waitFor(() => expect(api.previewDeleteCard).toHaveBeenCalled());
    // The lines are drawn from the answer of the preview: wait for it before looking for their absence.
    await act(async () => {
      await vi.mocked(api.previewDeleteCard).mock.results[0]?.value;
    });
    expect(screen.queryByText(/Dependencies on/)).not.toBeInTheDocument();
    expect(screen.queryByText(/without an epic/)).not.toBeInTheDocument();
  });

  it("deletes the card, tells the panel and closes", async () => {
    const { user, onOpenChange, onDeleted } = dialog();

    await user.click(screen.getByRole("button", { name: "Delete card" }));

    expect(api.deleteCard).toHaveBeenCalledWith("local-board-1", 4);
    await waitFor(() => expect(onOpenChange.mock.calls.at(-1)?.[0]).toBe(false));
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it("stays open with the refusal in the footer when deleting fails", async () => {
    vi.mocked(api.deleteCard).mockRejectedValue(new Error("#4 has a task"));
    const { user, onOpenChange, onDeleted } = dialog();

    await user.click(screen.getByRole("button", { name: "Delete card" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't delete the card: #4 has a task",
    );
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("says Deleting… and holds the ways out while it deletes", async () => {
    vi.mocked(api.deleteCard).mockReturnValue(new Promise(() => {}));
    const { user } = dialog();

    await user.click(screen.getByRole("button", { name: "Delete card" }));

    expect(await screen.findByRole("button", { name: "Deleting…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveAttribute("aria-disabled", "true");
  });

  it("opens on Cancel and leaves the card alone on it", async () => {
    const { user, onOpenChange } = dialog();

    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(api.deleteCard).not.toHaveBeenCalled();
    expect(onOpenChange.mock.calls.at(-1)?.[0]).toBe(false);
  });

  it("does not confirm on Ctrl+Enter", async () => {
    const { user } = dialog();

    await user.keyboard("{Control>}{Enter}{/Control}");

    expect(api.deleteCard).not.toHaveBeenCalled();
  });
});
