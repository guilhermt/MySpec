import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TaskHeader } from "@/features/task/TaskHeader";
import { api, type Step, type TaskSummary } from "@/lib/wails";
import { type StepTab, stepTabKey, useAppStore } from "@/store/app-store";
import { renderWithStore } from "@/test/render";
import {
  makePullRequest,
  makeRunningTask,
  makeSituation,
  makeState,
  makeStep,
  makeStepImplementer,
  makeStepReviewer,
  makeTask,
  makeTaskCard,
} from "@/test/wails-mock";

function header(overrides: Partial<TaskSummary> = {}, tab?: StepTab) {
  const task = makeTask(overrides);
  return renderWithStore(<TaskHeader task={task} />, {
    state: makeState({ tasks: [task] }),
    ui: {
      location: { kind: "task", id: task.id },
      ...(tab !== undefined
        ? { openStepTab: { [stepTabKey(task.id, task.currentStep)]: tab } }
        : {}),
    },
  });
}

/** inPass is a task whose step 1 is under a pass of its reviewer. */
function inPass(reviewer: Parameters<typeof makeStepReviewer>[0], task: Partial<TaskSummary> = {}) {
  return {
    stage: "implementation",
    currentStep: 1,
    activeSteps: [1],
    steps: [
      makeStep({
        status: "agent_review",
        reviewMode: "agent",
        reviewPass: 1,
        implementer: makeStepImplementer({ sessionStatus: "waiting" }),
        reviewer: makeStepReviewer(reviewer),
      }),
    ],
    ...task,
  };
}

/** running is a step with its implementer in a state, in a task with that step the only active one. */
function running(sessionStatus: string, step: Partial<Step> = {}): Partial<TaskSummary> {
  return {
    stage: "implementation",
    currentStep: 1,
    activeSteps: [1],
    steps: [
      makeStep({
        status: "implementing",
        implementer: makeStepImplementer({ sessionStatus }),
        ...step,
      }),
    ],
  };
}

/** twoRunning is a task with the steps 1 and 2 active, each with its implementer in a state. */
function twoRunning(first: string, second: string): Partial<TaskSummary> {
  const step = (number: number, sessionStatus: string) =>
    makeStep({
      number,
      status: "implementing",
      implementer: makeStepImplementer({ sessionStage: `step:${number}`, sessionStatus }),
    });
  return {
    stage: "implementation",
    currentStep: 1,
    activeSteps: [1, 2],
    steps: [step(1, first), step(2, second)],
  };
}

const stepper = () => screen.getByRole("list", { name: /^Progress/ });

// clock writes a time the way the header does for today: 14:52.
function clock(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

describe("TaskHeader", () => {
  it("names the place after the task", () => {
    header();

    expect(screen.getByRole("heading", { level: 1, name: "add-login" })).toBeInTheDocument();
  });

  it("leaves the repository, the card number and the One-Shot label to the tree", () => {
    header({ mode: "one_shot", stage: "one_shot", card: makeTaskCard() });

    expect(screen.queryByText("dev/web")).not.toBeInTheDocument();
    expect(screen.queryByText("#12")).not.toBeInTheDocument();
    expect(screen.queryByText("One-Shot")).not.toBeInTheDocument();
  });

  it("holds the stepper after the title and its controls on the right in their order", () => {
    header({ sessionStatus: "working", card: makeTaskCard() });

    expect(stepper()).toBeInTheDocument();
    const names = screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(names).toEqual([
      "Back",
      "Show the hidden levels: No board",
      "Pause",
      "Details",
      "Artifacts",
      "Card",
      "More actions",
    ]);
  });

  it("says the state of the task once, in the stepper, with no badge, no review mode and no models", () => {
    header({ sessionStatus: "working" });

    expect(stepper()).toHaveAccessibleName("Progress · PRD · PRD agent working");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Review:/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Models" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete task" })).not.toBeInTheDocument();
  });

  it("names in the stepper what the most urgent situation asks, and how many others there are", () => {
    header({
      situations: [makeSituation(), makeSituation({ id: "s-2", kind: "question" })],
    });

    expect(stepper()).toHaveAccessibleName(
      "Progress · PRD · waiting for you: waiting for reply in PRD, and 1 more",
    );
  });

  describe("before the first snapshot", () => {
    function loading() {
      return renderWithStore(<TaskHeader task={null} />, {
        state: makeState(),
        ui: { location: { kind: "task", id: "task-1" } },
      });
    }

    it("has an empty title and the stages of a Structured task glowing, with no pill", () => {
      loading();

      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("");
      const list = screen.getByRole("list", { name: "Progress" });
      expect(list).toHaveAttribute("aria-busy", "true");
      expect(within(list).getAllByRole("listitem")).toHaveLength(7);
      expect(within(list).queryByRole("listitem", { current: "step" })).not.toBeInTheDocument();
      expect(within(list).getByText("PRD")).toHaveClass("shimmer-text");
    });

    it("has nothing on the right", () => {
      loading();

      expect(screen.queryByRole("meter")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "More actions" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Artifacts" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    });
  });

  it("has no context meter, which lives in the box of the conversation", () => {
    header({ contextPercent: 44 });

    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  describe("Pause", () => {
    it("pauses a running session with no dialog, saying what it does in its tooltip", async () => {
      const { user } = header({ sessionStatus: "working" });
      const button = screen.getByRole("button", { name: "Pause" });

      expect(button).toHaveAccessibleDescription("Pause the task · the session that works stops");
      await user.click(button);

      expect(api.pause).toHaveBeenCalledWith("task-1", "prd");
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("says Pausing… with the spinner until the call comes back", async () => {
      let answer: () => void = () => {};
      vi.mocked(api.pause).mockReturnValueOnce(
        new Promise<void>((settle) => {
          answer = settle;
        }),
      );
      const { user } = header({ sessionStatus: "working" });

      await user.click(screen.getByRole("button", { name: "Pause" }));

      const button = screen.getByRole("button", { name: "Pausing…" });
      expect(button).toHaveAttribute("aria-busy", "true");
      answer();
      expect(await screen.findByRole("button", { name: "Pause" })).not.toHaveAttribute("aria-busy");
    });

    it("resumes a paused session, saying since when", async () => {
      const at = new Date();
      const { user } = header({ sessionStatus: "paused", pausedAt: at.toISOString() });
      const button = screen.getByRole("button", { name: "Resume" });

      expect(button).toHaveAccessibleDescription(`Resume the task · paused since ${clock(at)}`);
      await user.click(button);

      expect(api.resume).toHaveBeenCalledWith("task-1", "prd");
    });

    it("says only what it does when the time of the pause is unknown", () => {
      header({ sessionStatus: "paused", pausedAt: "" });

      expect(screen.getByRole("button", { name: "Resume" })).toHaveAccessibleDescription(
        "Resume the task",
      );
    });

    it.each([
      [
        "a planning stage",
        { sessionStatus: "error" },
        "Nothing is running to pause: the PRD agent's session stopped with an error. Retry it, or discard and restart the PRD.",
      ],
      [
        "One-Shot planning",
        { mode: "one_shot", stage: "one_shot", sessionStatus: "error" },
        "Nothing is running to pause: the planning agent's session stopped with an error. Retry it, or discard and restart planning.",
      ],
      [
        "the only active step",
        running("error"),
        "Nothing is running to pause: every active step is blocked or stopped with an error.",
      ],
      [
        "every active step",
        twoRunning("error", "error"),
        "Nothing is running to pause: every active step is blocked or stopped with an error.",
      ],
    ])("has nothing to pause on a session that stopped on an error in %s", (_, task, reason) => {
      header(task);

      const button = screen.getByRole("button", { name: "Pause" });
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).toHaveAccessibleDescription(reason);
    });

    it("has nothing to pause while the step has no session yet", () => {
      header({
        stage: "implementation",
        steps: [makeStep({ status: "preparing" })],
        currentStep: 1,
      });

      expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
    });

    it("pauses the session of the pull request", async () => {
      const { user } = header({
        stage: "pr",
        pr: makePullRequest({ status: "drafting", sessionStage: "pr", sessionStatus: "working" }),
      });

      await user.click(screen.getByRole("button", { name: "Pause" }));

      expect(api.pause).toHaveBeenCalledWith("task-1", "pr");
    });

    it("pauses the whole task in the implementation, whichever step is on screen", async () => {
      const { user } = header(running("working"));

      await user.click(screen.getByRole("button", { name: "Pause" }));

      expect(api.pauseTask).toHaveBeenCalledWith("task-1");
      expect(api.pause).not.toHaveBeenCalled();
    });

    it("pauses once for two active steps, holding both", async () => {
      const { user } = header(twoRunning("working", "working"));

      await user.click(screen.getByRole("button", { name: "Pause" }));

      expect(api.pauseTask).toHaveBeenCalledTimes(1);
      expect(api.pause).not.toHaveBeenCalled();
    });

    it("can pause while one active step stopped with an error and the other works", () => {
      header(twoRunning("error", "working"));

      expect(screen.getByRole("button", { name: "Pause" })).toHaveAttribute(
        "aria-disabled",
        "false",
      );
    });

    it("pauses the task during a pass of the reviewer, whichever tab is chosen", async () => {
      const { user } = header(inPass({ sessionStatus: "working" }), "implementer");

      await user.click(screen.getByRole("button", { name: "Pause" }));

      expect(api.pauseTask).toHaveBeenCalledWith("task-1");
    });

    it("resumes the task paused in the implementation, saying since when", async () => {
      const at = new Date();
      const { user } = header({ ...twoRunning("paused", "paused"), pausedAt: at.toISOString() });
      const button = screen.getByRole("button", { name: "Resume" });

      expect(button).toHaveAccessibleDescription(`Resume the task · paused since ${clock(at)}`);
      await user.click(button);

      expect(api.resumeTask).toHaveBeenCalledWith("task-1");
      expect(api.resume).not.toHaveBeenCalled();
    });

    it("keeps Resume on a paused task with no active step", () => {
      header({
        stage: "implementation",
        currentStep: 1,
        activeSteps: [],
        steps: [makeStep({ status: "blocked" })],
        pausedAt: new Date().toISOString(),
      });

      expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    });

    it("asks before pausing when a subagent runs in the conversation of any active step", async () => {
      const { user } = header({
        ...twoRunning("working", "working"),
        running: [
          { stage: "step:1", tasks: [] },
          { stage: "step_review:2", tasks: [makeRunningTask({ kind: "agent" })] },
        ],
      });

      await user.click(screen.getByRole("button", { name: "Pause" }));

      expect(api.pauseTask).not.toHaveBeenCalled();
      await user.click(await screen.findByRole("button", { name: "Stop and pause" }));
      expect(api.pauseTask).toHaveBeenCalledWith("task-1");
    });

    it("raises the notice when the pause of the task fails", async () => {
      vi.mocked(api.pauseTask).mockRejectedValueOnce(new Error("pausing failed"));
      const { user } = header(running("working"));

      await user.click(screen.getByRole("button", { name: "Pause" }));

      await vi.waitFor(() =>
        expect(useAppStore.getState().error).toMatchObject({
          label: "Couldn't pause the task",
          detail: "pausing failed",
        }),
      );
    });
  });

  it("toggles the card panel, named in its tooltip, for a task created from a card", async () => {
    const { user } = header({ card: makeTaskCard() });
    const card = () => screen.getByRole("button", { name: "Card" });

    await user.hover(card());
    expect(await screen.findByText("The card dev/web#12 on the board")).toBeInTheDocument();

    await user.click(card());
    expect(useAppStore.getState().panel).toBe("card");
    expect(card()).toHaveAttribute("aria-pressed", "true");
  });

  it("has no card button and no card link for a task without a card", () => {
    header();

    expect(screen.queryByRole("button", { name: "Card" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Open card/ })).not.toBeInTheDocument();
  });

  it("toggles the artifacts panel, named in its tooltip", async () => {
    const { user } = header();
    const artifacts = () => screen.getByRole("button", { name: "Artifacts" });

    await user.hover(artifacts());
    expect(
      await screen.findByText("PRD, tech spec, step files and the pull request draft"),
    ).toBeInTheDocument();

    await user.click(artifacts());
    expect(useAppStore.getState().panel).toBe("artifacts");
    expect(artifacts()).toHaveAttribute("aria-pressed", "true");

    await user.click(artifacts());
    expect(useAppStore.getState().panel).toBeNull();
    expect(artifacts()).toHaveAttribute("aria-pressed", "false");
  });

  it("toggles the details panel, named in its tooltip, one panel at a time", async () => {
    const { user } = header();
    const details = () => screen.getByRole("button", { name: "Details" });

    await user.hover(details());
    expect(
      await screen.findByText("Steps, earlier conversations, reports and the facts of the task"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Artifacts" }));
    await user.click(details());
    expect(useAppStore.getState().panel).toBe("details");
    expect(details()).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Artifacts" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it.each([
    ["Details", "Earlier conversations, reports and the facts of the task"],
    ["Artifacts", "The One-Shot document and the pull request draft"],
  ])("says what %s shows in a One-Shot task", async (name, tooltip) => {
    const { user } = header({ mode: "one_shot", stage: "one_shot" });

    await user.hover(screen.getByRole("button", { name }));

    expect(await screen.findByText(tooltip)).toBeInTheDocument();
  });

  describe("the step graph control", () => {
    const steps = [makeStep({ number: 1, status: "implementing" })];
    const structured = { stage: "implementation", steps, currentStep: 1, activeSteps: [1] };
    const control = () => screen.getByRole("button", { name: "Steps" });

    it("is there only when the task has the step graph, before Pause", () => {
      header(structured);

      const names = screen
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label") ?? button.textContent);
      expect(names.indexOf("Steps")).toBe(names.indexOf("Pause") - 1);
    });

    it.each([
      ["a task in planning", { stage: "plan" }],
      ["a One-Shot task", { mode: "one_shot", stage: "one_shot" }],
    ])("is not there for %s", (_, overrides) => {
      header(overrides);

      expect(screen.queryByRole("button", { name: "Steps" })).not.toBeInTheDocument();
    });

    it("opens the graph, names the shortcut in its tooltip and is pressed on the graph", async () => {
      const { user } = header(structured);
      expect(control()).toHaveAttribute("aria-pressed", "false");

      await user.hover(control());
      expect(await screen.findByText("Ctrl+G")).toBeInTheDocument();
      await user.click(control());

      expect(useAppStore.getState().location).toEqual({ kind: "task", id: "task-1", graph: true });
      expect(control()).toHaveAttribute("aria-pressed", "true");
    });

    it("leads back to the conversation of the place, keeping the focus on itself", async () => {
      const { user } = header(structured);
      await user.click(control());

      await user.click(control());

      expect(useAppStore.getState().location).toEqual({ kind: "task", id: "task-1" });
      expect(control()).toHaveAttribute("aria-pressed", "false");
      expect(control()).toHaveFocus();
    });
  });
});
