import { fireEvent, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderWithStore } from "@/test/render";
import { ScrollArea } from "./ScrollArea";

describe("ScrollArea", () => {
  it("renders its content", () => {
    renderWithStore(<ScrollArea>The transcript</ScrollArea>);
    expect(screen.getByText("The transcript")).toBeInTheDocument();
  });

  it("names its viewport with the label", () => {
    renderWithStore(<ScrollArea label="Conversation">The transcript</ScrollArea>);
    expect(screen.getByLabelText("Conversation")).toHaveClass(
      "focus-visible:-outline-offset-(length:--focus-width)",
    );
  });

  it("hands its viewport to the viewport ref", () => {
    const ref = createRef<HTMLDivElement>();
    renderWithStore(
      <ScrollArea label="Conversation" viewportRef={ref}>
        The transcript
      </ScrollArea>,
    );
    expect(ref.current).toBe(screen.getByLabelText("Conversation"));
  });

  it("draws the thumb of the system", async () => {
    // jsdom lays nothing out: the content is made taller than the viewport.
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    const { container } = renderWithStore(<ScrollArea>The transcript</ScrollArea>);
    fireEvent.scroll(screen.getByText("The transcript"));
    const thumb = await vi.waitFor(() => {
      const found = container.querySelector('[data-orientation="vertical"] > div');
      if (found === null) throw new Error("no thumb");
      return found;
    });
    vi.restoreAllMocks();
    expect(thumb).toHaveClass("bg-line-2", "hover:bg-line-3");
  });

  it("draws the horizontal bar only when it scrolls both ways", async () => {
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    const both = renderWithStore(<ScrollArea orientation="both">The flow</ScrollArea>);
    fireEvent.scroll(screen.getByText("The flow"));
    await vi.waitFor(() => {
      if (both.container.querySelector('[data-orientation="horizontal"]') === null)
        throw new Error("no bar");
    });
    both.unmount();
    const vertical = renderWithStore(<ScrollArea>The flow</ScrollArea>);
    fireEvent.scroll(screen.getByText("The flow"));
    expect(vertical.container.querySelector('[data-orientation="horizontal"]')).toBeNull();
    vi.restoreAllMocks();
  });
});
