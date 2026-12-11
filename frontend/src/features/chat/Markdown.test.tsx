import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ExternalLink } from "@/features/chat/ExternalLink";
import { Markdown } from "@/features/chat/Markdown";
import { cardBodyImageUrl } from "@/lib/images";
import { api } from "@/lib/wails";
import { renderWithStore } from "@/test/render";
import { makePlanProposal } from "@/test/wails-mock";

describe("Markdown", () => {
  it("renders what the agent wrote", () => {
    renderWithStore(<Markdown>## A heading</Markdown>);

    expect(screen.getByTestId("markdown")).toHaveTextContent("## A heading");
  });

  it("keeps rendering while the text still grows", () => {
    renderWithStore(<Markdown streaming>Half a sen</Markdown>);

    expect(screen.getByTestId("markdown")).toHaveTextContent("Half a sen");
  });

  it("reads in the reading register, on the measure of the conversation", () => {
    renderWithStore(<Markdown>Some text</Markdown>);

    expect(screen.getByTestId("markdown")).toHaveClass(
      "text-(length:--text-body)",
      "leading-(--leading-body)",
      "text-ink-1",
      "max-w-(--measure-conversation)",
    );
  });

  it("highlights code with the system's pair of code themes", () => {
    renderWithStore(<Markdown>Some text</Markdown>);

    expect(screen.getByTestId("markdown")).toHaveAttribute(
      "data-shiki-theme",
      "myspec-light myspec-dark",
    );
  });
});

describe("Markdown renderInlineCode", () => {
  const draw = (code: string) =>
    code.startsWith("{{") ? <span data-testid="drawn">{code}</span> : null;

  it("draws the inline code it answers for and leaves the rest as code", () => {
    renderWithStore(
      <Markdown renderInlineCode={draw}>{"Fill `{{task_name}}` and run `ls`."}</Markdown>,
    );

    expect(screen.getByTestId("drawn")).toHaveTextContent("{{task_name}}");
    expect(screen.getByText("ls").tagName).toBe("CODE");
    expect(screen.getByText("ls")).toHaveAttribute("data-streamdown", "inline-code");
  });

  it("leaves every inline code as it is without the prop", () => {
    renderWithStore(<Markdown>{"Fill `{{task_name}}`."}</Markdown>);

    expect(screen.queryByTestId("drawn")).not.toBeInTheDocument();
    expect(screen.getByTestId("markdown")).toHaveTextContent("Fill `{{task_name}}`.");
  });
});

describe("ExternalLink", () => {
  it("opens the link in the browser instead of the webview", async () => {
    const { user } = renderWithStore(
      <ExternalLink href="https://example.com">Example</ExternalLink>,
    );

    await user.click(screen.getByRole("link", { name: "Example" }));

    expect(api.openExternal).toHaveBeenCalledWith("https://example.com");
  });

  it("swallows a click on a link that goes nowhere", async () => {
    const { user } = renderWithStore(<ExternalLink>Example</ExternalLink>);

    await user.click(screen.getByRole("link", { name: "Example" }));

    expect(api.openExternal).not.toHaveBeenCalled();
  });

  it("writes code without line numbers", () => {
    renderWithStore(<Markdown>Some text</Markdown>);

    expect(screen.getByTestId("markdown")).toHaveAttribute("data-line-numbers", "false");
  });

  it("cuts a long code block of the conversation to its first 20 lines, with the rest a click away", async () => {
    const code = Array.from({ length: 46 }, (_, at) => `line ${at + 1}`).join("\n");
    const { user } = renderWithStore(
      <Markdown cutCode>{`Intro\n\n\`\`\`\n${code}\n\`\`\``}</Markdown>,
    );

    const show = screen.getByRole("button", { name: "Show all 46 lines" });
    expect(show).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("26 more")).toBeInTheDocument();
    expect(await screen.findByText(/line 20/)).toBeInTheDocument();
    expect(screen.queryByText(/line 21/)).not.toBeInTheDocument();

    await user.click(show);

    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(await screen.findByText(/line 46/)).toBeInTheDocument();
    expect(screen.queryByText("26 more")).not.toBeInTheDocument();
  });

  it("copies a block whole with the one Copy of its header, whatever it shows", async () => {
    const code = Array.from({ length: 46 }, (_, at) => `line ${at + 1}`).join("\n");
    const { user } = renderWithStore(
      <Markdown cutCode>{`Intro\n\n\`\`\`go\n${code}\n\`\`\``}</Markdown>,
    );
    const [intro, block] = screen.getAllByTestId("markdown");
    expect(intro).toHaveAttribute("data-code-copy", "false");
    expect(block).toHaveAttribute("data-code-copy", "false");

    await user.click(screen.getByRole("button", { name: "Copy the code" }));

    expect(await navigator.clipboard.readText()).toBe(code);
    expect(screen.getAllByRole("button", { name: /Copy/ })).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Copied");
  });

  it("gives a short block the same header and Copy, with no foot", () => {
    renderWithStore(<Markdown>{"```go\nx := 1\n```"}</Markdown>);

    const frame = screen.getByTestId("markdown").parentElement;
    expect(frame).toHaveAttribute("data-code-block");
    expect(frame).toContainElement(screen.getByRole("button", { name: "Copy the code" }));
    expect(screen.queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();
  });

  it("says the language, the file and its lines in the header", () => {
    renderWithStore(<Markdown>{"```go internal/session/service.go:12-30\nx := 1\n```"}</Markdown>);

    const frame = screen.getByTestId("markdown").parentElement as HTMLElement;
    expect(frame).toHaveTextContent("go");
    expect(frame).toHaveTextContent("internal/session/service.go");
    expect(frame).toHaveTextContent("12–30");
  });

  it("puts Copy of a cut block in its header and Show all at its foot inside the block", () => {
    const code = Array.from({ length: 30 }, (_, at) => `line ${at + 1}`).join("\n");
    renderWithStore(<Markdown cutCode>{`\`\`\`\n${code}\n\`\`\``}</Markdown>);

    const block = screen.getByTestId("markdown").parentElement;
    expect(block).toHaveAttribute("data-code-block");
    expect(block).toContainElement(screen.getByRole("button", { name: "Copy the code" }));
    expect(block?.lastElementChild).toContainElement(
      screen.getByRole("button", { name: "Show all 30 lines" }),
    );
  });

  it("says in place when the copy failed", async () => {
    const code = Array.from({ length: 30 }, (_, at) => `line ${at + 1}`).join("\n");
    const { user } = renderWithStore(<Markdown cutCode>{`\`\`\`\n${code}\n\`\`\``}</Markdown>);
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"));

    await user.click(screen.getByRole("button", { name: "Copy the code" }));

    expect(await screen.findByText(/Can't copy/)).toBeInTheDocument();
  });

  it("keeps a fence of a list item inside the list, with no frame of its own", async () => {
    const { container } = renderWithStore(
      <Markdown cutCode>{"1. Run:\n   ```bash\n   ls -la\n   ```\n2. Then"}</Markdown>,
    );

    // The list is one piece of text for Streamdown, not text around a CodeBlock.
    expect(container.querySelectorAll('[data-testid="markdown"]')).toHaveLength(1);
    expect(container.querySelector("[data-code-block]")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy the code" })).not.toBeInTheDocument();
  });

  it("leaves code whole out of the conversation", () => {
    const code = Array.from({ length: 46 }, (_, at) => `line ${at + 1}`).join("\n");
    renderWithStore(<Markdown>{`\`\`\`\n${code}\n\`\`\``}</Markdown>);

    expect(screen.queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();
  });

  it("draws the rail of a question in text beside the last block", () => {
    renderWithStore(<Markdown railLast>{"Which one?\n\na) This\nb) That"}</Markdown>);

    expect(screen.getByTestId("markdown")).toHaveClass("markdown-rail-last");
  });

  it("draws the images of the text as markers with omit, with the link of each", () => {
    renderWithStore(
      <Markdown images={{ kind: "omit" }}>
        {"See ![Logo](https://x/logo.png) and ![](https://x/two.png)"}
      </Markdown>,
    );

    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByText("Logo")).toBeInTheDocument();
    expect(screen.getByText("Image")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "link" })).toHaveLength(2);
  });
});

describe("Markdown, the images of a card body", () => {
  const BODY = "![chart](https://github.com/user-attachments/assets/abc)";

  it("loads an image through the product and opens it large on a click", async () => {
    const { user } = renderWithStore(
      <Markdown images={{ kind: "card", issue: "dev/web#12" }}>{BODY}</Markdown>,
    );

    const image = screen.getByRole("img", { name: "chart" });
    expect(image).toHaveAttribute(
      "src",
      cardBodyImageUrl("dev/web#12", "https://github.com/user-attachments/assets/abc"),
    );
    expect(image).toHaveAttribute("loading", "lazy");

    await user.click(screen.getByRole("button", { name: "Open the image chart" }));

    expect(await screen.findByRole("dialog", { name: "chart" })).toBeInTheDocument();
  });

  it("falls back to the marker with its link when the image doesn't load", () => {
    renderWithStore(<Markdown images={{ kind: "card", issue: "dev/web#12" }}>{BODY}</Markdown>);

    fireEvent.error(screen.getByRole("img", { name: "chart" }));

    expect(screen.queryByRole("img", { name: "chart" })).not.toBeInTheDocument();
    expect(screen.getByText("chart")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "link" })).toBeInTheDocument();
  });
});

describe("Markdown, the images of the body of a card of a local board", () => {
  const FILE = "0b6c3c1e-2f8a-4c7e-9b1d-2a4f5e6d7c8b.png";

  it("loads a file of the board through the product", () => {
    renderWithStore(
      <Markdown
        images={{ kind: "local-card", boardId: "lb-1" }}
      >{`![shot](images/${FILE})`}</Markdown>,
    );

    expect(screen.getByRole("img", { name: "shot" })).toHaveAttribute(
      "src",
      `/myspec/local-card-images/lb-1/${FILE}`,
    );
  });

  it("draws a link as it is", () => {
    renderWithStore(
      <Markdown images={{ kind: "local-card", boardId: "lb-1" }}>
        {"![chart](https://x/a.png)"}
      </Markdown>,
    );

    expect(screen.getByRole("img", { name: "chart" })).toHaveAttribute("src", "https://x/a.png");
  });
});

describe("Markdown, the images of a draft body", () => {
  const FILE = "0b6c3c1e-2f8a-4c7e-9b1d-2a4f5e6d7c8b.png";

  it("loads a file of the discussion through the product", () => {
    renderWithStore(
      <Markdown images={{ kind: "draft", discussionId: "d-1", issue: null }}>
        {`![shot](images/${FILE})`}
      </Markdown>,
    );

    expect(screen.getByRole("img", { name: "shot" })).toHaveAttribute(
      "src",
      `/myspec/images/d-1/${FILE}`,
    );
  });

  it("loads a link through the card of an update, and as it is for a new card", () => {
    const body = "![chart](https://github.com/user-attachments/assets/abc)";
    const { unmount } = renderWithStore(
      <Markdown images={{ kind: "draft", discussionId: "d-1", issue: "dev/web#12" }}>
        {body}
      </Markdown>,
    );

    expect(screen.getByRole("img", { name: "chart" })).toHaveAttribute(
      "src",
      cardBodyImageUrl("dev/web#12", "https://github.com/user-attachments/assets/abc"),
    );
    unmount();

    renderWithStore(
      <Markdown images={{ kind: "draft", discussionId: "d-1", issue: null }}>{body}</Markdown>,
    );

    expect(screen.getByRole("img", { name: "chart" })).toHaveAttribute(
      "src",
      "https://github.com/user-attachments/assets/abc",
    );
  });

  it("draws a path the discussion can't load as a marker without a link", () => {
    renderWithStore(
      <Markdown images={{ kind: "draft", discussionId: "d-1", issue: null }}>
        {"![bad](foo.png)"}
      </Markdown>,
    );

    expect(screen.queryByRole("img", { name: "bad" })).not.toBeInTheDocument();
    expect(screen.getByText("bad")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "link" })).not.toBeInTheDocument();
  });
});

describe("Markdown plan", () => {
  const text = "The plan:\n\n```myspec-plan\n1 | M | Data model | none\n2 | L | API | 1\n```\n";

  it("leaves a myspec-plan block a code block without plan", () => {
    renderWithStore(<Markdown>{text}</Markdown>);

    expect(document.querySelector('[data-slot="plan-proposal"]')).not.toBeInTheDocument();
    expect(document.querySelector("[data-code-block]")).toBeInTheDocument();
  });

  it("makes a myspec-plan block the card of its proposal with plan", () => {
    renderWithStore(
      <Markdown
        plan={{
          taskId: "task-1",
          proposals: [makePlanProposal({ number: 1 })],
        }}
      >
        {text}
      </Markdown>,
    );

    expect(document.querySelector('[data-slot="plan-proposal"]')).toBeInTheDocument();
    expect(screen.getByText("Proposal 1")).toBeInTheDocument();
  });
});
