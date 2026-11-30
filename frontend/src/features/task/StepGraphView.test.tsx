import { act, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StepGraphView } from "@/features/task/StepGraphView";
import { api, type TaskSummary } from "@/lib/wails";
import { useAppStore } from "@/store/app-store";
import { renderWithStore } from "@/test/render";
import {
  makeSituation,
  makeState,
  makeStep,
  makeStepImplementer,
  makeStepReviewer,
  makeTask,
  makeTaskConversation,
  makeTranscript,
} from "@/test/wails-mock";

const GRAPH = { kind: "task", id: "task-1", graph: true } as const;

// A plan of five steps: 1 is committed, 2 runs (with both agents), 3 and 4 wait for 2 and 5 for both.
function steps() {
  return [
    makeStep({ number: 1, title: "Add the form", status: "done", commitSha: "a1b2c3d4e5f" }),
    makeStep({
      number: 2,
      title: "Validate the fields",
      status: "implementing",
      dependsOn: [1],
      implementer: makeStepImplementer({ sessionStage: "step:2", sessionStatus: "waiting" }),
      reviewer: makeStepReviewer({ sessionStage: "step_review:2", sessionStatus: "waiting" }),
    }),
    makeStep({ number: 3, title: "Show the errors", dependsOn: [2] }),
    makeStep({ number: 4, title: "Save the draft", dependsOn: [2] }),
    makeStep({ number: 5, title: "Send the form", dependsOn: [3, 4] }),
  ];
}

function taskOf(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makeTask({
    stage: "implementation",
    steps: steps(),
    activeSteps: [2],
    currentStep: 2,
    conversations: [
      makeTaskConversation({ stage: "step:1" }),
      makeTaskConversation({ stage: "step:2" }),
    ],
    ...overrides,
  });
}

function view(task: TaskSummary = taskOf()) {
  return renderWithStore(<StepGraphView task={task} />, {
    state: makeState({ tasks: [task] }),
    ui: { location: GRAPH },
  });
}

const node = (n: number) =>
  document.querySelector<HTMLElement>(`[data-node="${n}"]`) as HTMLElement;

beforeEach(() => {
  vi.mocked(api.getTranscript).mockResolvedValue(makeTranscript({ stage: "step:1" }));
});

describe("StepGraphView", () => {
  it("shows the progress and a button for each step, named by the whole sentence", () => {
    view();

    expect(screen.getByRole("region", { name: "Step graph" })).toBeInTheDocument();
    expect(screen.getByText("1 of 5 committed")).toBeInTheDocument();
    expect(screen.getByText("1 running")).toBeInTheDocument();
    expect(screen.getByText("3 not started")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Steps and their dependencies" })).toHaveAttribute(
      "aria-roledescription",
      "graph",
    );
    expect(screen.getAllByRole("button", { name: /^Step \d, / })).toHaveLength(5);
    expect(
      screen.getByRole("button", { name: /^Step 1, Add the form\. Committed, a1b2c3d\./ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Step 5, Send the form\..*waits for steps 3 and 4/ }),
    ).toBeInTheDocument();
  });

  it("tells in the legend the steps that wait for you and the ones with an error", () => {
    view(
      taskOf({
        steps: steps().map((step) =>
          step.number === 3 ? { ...step, status: "implementing" } : step,
        ),
        activeSteps: [2, 3],
        situations: [
          makeSituation({
            id: "q-2",
            kind: "question",
            group: "waiting",
            place: { kind: "step", stage: "", step: 2 },
          }),
          makeSituation({
            id: "e-3",
            kind: "session_error",
            group: "error",
            place: { kind: "step", stage: "", step: 3 },
          }),
        ],
      }),
    );

    expect(screen.getByText("1 waits for you")).toBeInTheDocument();
    expect(screen.getByText("1 error")).toBeInTheDocument();
    expect(screen.getByText("1 of 5 committed")).toBeInTheDocument();
    expect(screen.queryByText(/running/)).not.toBeInTheDocument();
  });

  it("has no composer, no tabs and no work in the background", () => {
    view();

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("opens the conversation of an active step by the click, and comes back to the graph with the focus kept", async () => {
    const { user } = view();

    await user.click(screen.getByText("Validate the fields"));

    let state = useAppStore.getState();
    expect(state.location).toEqual({ kind: "task", id: "task-1" });
    expect(state.openStep["task-1"]).toBe(2);
    expect(state.graphFocus["task-1"]).toBe(2);

    act(() => useAppStore.getState().goBack());
    state = useAppStore.getState();
    expect(state.location).toEqual(GRAPH);
    expect(node(2)).toHaveAttribute("tabindex", "0");

    await user.click(screen.getByText("Validate the fields"));
    act(() => useAppStore.getState().openStepGraph("task-1"));
    expect(useAppStore.getState().location).toEqual(GRAPH);
    expect(node(2)).toHaveFocus();
  });

  it("opens the file of a step in Artifacts by the button of the node", async () => {
    const { user } = view();

    await user.click(screen.getByRole("button", { name: "Step file of step 2" }));
    expect(useAppStore.getState().panel).toBe("artifacts");
    expect(useAppStore.getState().panelDocument).toBe("steps/1-add-the-login-form.md");
    expect(useAppStore.getState().location).toEqual(GRAPH);
  });

  it("has no link to the implementer or the reviewer on a node", () => {
    view();

    expect(screen.queryByRole("button", { name: /^(Implementer|Reviewer) of step/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Step file of step 3" })).toBeInTheDocument();
  });

  it("opens the earlier conversation of a committed step, in place of the graph", async () => {
    const { user } = view();

    await user.click(screen.getByText("Add the form"));

    expect(api.getTranscript).toHaveBeenCalledWith("task-1", "step:1");
    expect(useAppStore.getState().earlierConversation).toEqual({
      taskId: "task-1",
      stage: "step:1",
      from: null,
    });
    expect(useAppStore.getState().location).toEqual(GRAPH);
  });

  it("opens nothing from a step that has not started", async () => {
    const { user } = view();

    await user.click(screen.getByText("Send the form"));
    node(5).click();

    expect(node(5)).toHaveAttribute("aria-disabled", "true");
    expect(useAppStore.getState().location).toEqual(GRAPH);
    expect(useAppStore.getState().earlierConversation).toBeNull();
  });

  it("moves the focus along the flow with the arrows, Home and End, and opens with Enter", async () => {
    const { user } = view();

    node(1).focus();
    await user.keyboard("{ArrowRight}");
    expect(node(2)).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(node(3)).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(node(4)).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(node(4)).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(node(3)).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(node(2)).toHaveFocus();
    await user.keyboard("{End}");
    expect(node(5)).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(node(5)).toHaveFocus();
    await user.keyboard("{Home}");
    expect(node(1)).toHaveFocus();
    expect(useAppStore.getState().graphFocus["task-1"]).toBe(1);

    await user.keyboard("{ArrowRight}{Enter}");
    expect(useAppStore.getState().location).toEqual({ kind: "task", id: "task-1" });
    expect(useAppStore.getState().openStep["task-1"]).toBe(2);
  });

  it("is one stop of Tab: the node, then the button of its file, then out of the flow", async () => {
    const { user } = view();

    await user.tab();
    expect(node(1)).toHaveFocus();
    expect(node(2)).toHaveAttribute("tabindex", "-1");
    await user.tab();
    expect(screen.getByRole("button", { name: "Step file of step 1" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("group").contains(document.activeElement)).toBe(false);
  });

  it("puts the focus on the node the graph holds when it arrives", () => {
    const task = taskOf();
    renderWithStore(<StepGraphView task={task} />, {
      state: makeState({ tasks: [task] }),
      ui: { location: GRAPH, pendingFocus: "graph" },
    });
    expect(node(1)).toHaveFocus();
    expect(useAppStore.getState().pendingFocus).toBeNull();
  });

  it("asks for the step that waits, with Go to step N as its one action", async () => {
    const task = taskOf({
      situations: [
        makeSituation({
          id: "q-5",
          kind: "question",
          group: "waiting",
          place: { kind: "step", stage: "", step: 5 },
        }),
      ],
    });
    const { user } = view(task);

    const bar = screen.getByRole("region", { name: "Request" });
    expect(within(bar).getByText("Step 5 waits · Question")).toBeInTheDocument();
    expect(within(bar).getAllByRole("button")).toHaveLength(1);

    await user.click(within(bar).getByRole("button", { name: "Go to step 5" }));
    expect(useAppStore.getState().location).toEqual({ kind: "task", id: "task-1" });
    expect(useAppStore.getState().openStep["task-1"]).toBe(5);
  });

  it("asks nothing when no step waits", () => {
    view();

    expect(screen.queryByRole("region", { name: "Request" })).not.toBeInTheDocument();
  });

  it("goes to the step to approve when the task is paused", async () => {
    const task = taskOf({
      pausedAt: "2026-09-27T14:00:00Z",
      steps: steps().map((step) =>
        step.number === 2 ? { ...step, status: "awaiting_review" } : step,
      ),
    });
    const { user } = view(task);

    const bar = screen.getByRole("region", { name: "Request" });
    expect(bar).toHaveAttribute("data-form", "quiet");
    await user.click(within(bar).getByRole("button", { name: "Go to step 2" }));
    expect(useAppStore.getState().openStep["task-1"]).toBe(2);
  });

  it("blinks the node of a situation that is born with the graph open", () => {
    const task = taskOf({
      situations: [
        makeSituation({
          id: "q-2",
          kind: "question",
          group: "waiting",
          place: { kind: "step", stage: "", step: 2 },
        }),
      ],
    });
    renderWithStore(<StepGraphView task={task} />, {
      state: makeState({ tasks: [task] }),
      ui: { location: GRAPH, flashing: new Set(["q-2"]) },
    });

    const nodes = document.querySelectorAll("[data-slot=step-node][data-flash]");
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toHaveAttribute("data-flash", "wait");
  });

  it("announces a step that becomes committed, and not the ones committed at the start", () => {
    const { rerender } = view();
    expect(useAppStore.getState().announcement).toBeNull();

    const next = taskOf({
      steps: steps().map((step) => (step.number === 2 ? { ...step, status: "done" } : step)),
    });
    rerender(<StepGraphView task={next} />);

    expect(useAppStore.getState().announcement?.text).toBe("Step 2 is committed");
  });

  it("dims the steps outside the relations of the one the pointer is on, never the one in focus", async () => {
    const { user } = view();
    act(() => node(5).focus());
    const slot = (n: number) => node(n).closest<HTMLElement>('[data-slot="step-node"]');

    await user.hover(slot(1) as HTMLElement);

    // Step 1 reaches 2 and, through it, 3, 4 and 5; nothing is outside its relations.
    expect(
      [1, 2, 3, 4, 5].filter((n) => slot(n)?.className.includes("opacity-(--graph-dim)")),
    ).toEqual([]);

    await user.hover(slot(3) as HTMLElement);

    // Step 3 relates to 1, 2 and 5. Step 4 is outside; step 5 keeps its focus undimmed anyway.
    expect(slot(4)?.className).toContain("opacity-(--graph-dim)");
    expect(slot(5)?.className).not.toContain("opacity-(--graph-dim)");
    expect(slot(2)?.className).not.toContain("opacity-(--graph-dim)");
  });
});
