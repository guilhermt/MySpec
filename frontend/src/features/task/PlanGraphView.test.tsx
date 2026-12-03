import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlanGraphView } from "@/features/task/PlanGraphView";
import { TaskView } from "@/features/task/TaskView";
import type { TaskSummary } from "@/lib/wails";
import { useAppStore } from "@/store/app-store";
import { renderWithStore } from "@/test/render";
import {
  makeEntry,
  makePlanProposal,
  makeSituation,
  makeState,
  makeStep,
  makeTask,
} from "@/test/wails-mock";

const GRAPH = { kind: "task", id: "task-1", graph: true } as const;

// A task in the Plan stage with three proposals, the last one of three steps.
function planning(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return makeTask({
    stage: "plan",
    planProposals: [
      makePlanProposal({ number: 1 }),
      makePlanProposal({ number: 2 }),
      makePlanProposal({
        number: 3,
        source: "1 | M | Data model | none\n2 | L | API | 1\n3 | S | Docs | 1",
        steps: [
          { number: 1, title: "Data model", size: "M", dependsOn: [] },
          { number: 2, title: "API", size: "L", dependsOn: [1] },
          { number: 3, title: "Docs", size: "S", dependsOn: [1] },
        ],
      }),
    ],
    ...overrides,
  });
}

function view(task: TaskSummary, proposal?: number) {
  return renderWithStore(<TaskView taskId="task-1" />, {
    state: makeState({ tasks: [task] }),
    ui: { location: proposal === undefined ? GRAPH : { ...GRAPH, proposal } },
  });
}

describe("PlanGraphView", () => {
  it("shows the latest proposal by default", () => {
    view(planning());

    expect(screen.getByRole("region", { name: "Plan graph" })).toBeInTheDocument();
    expect(screen.getByText("Proposal 3")).toBeInTheDocument();
    expect(screen.getByText("3 steps · longest chain of 2")).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Proposed steps and their dependencies" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show the latest" })).not.toBeInTheDocument();
  });

  it("shows the proposal a card asked for, with the way back to the latest", async () => {
    const { user } = view(planning(), 1);

    expect(screen.getByText("Proposal 1")).toBeInTheDocument();
    expect(
      screen.getByText("2 steps · longest chain of 2 · Latest is Proposal 3"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show the latest" }));

    expect(useAppStore.getState().location).toEqual(GRAPH);
    expect(screen.getByText("Proposal 3")).toBeInTheDocument();
  });

  it("shows the written plan when the step files form a valid plan", async () => {
    const task = planning({
      planValid: true,
      steps: [
        makeStep({ number: 1, title: "Add the form", file: "01-form.md" }),
        makeStep({ number: 2, title: "Send the form", file: "02-send.md", dependsOn: [1] }),
      ],
    });
    // The view alone: the panel of the screen would take the document it opens on.
    const { user } = renderWithStore(<PlanGraphView task={task} proposal={undefined} />, {
      state: makeState({ tasks: [task] }),
      ui: { location: GRAPH },
    });

    expect(screen.getByText("Written plan")).toBeInTheDocument();
    expect(screen.getByText("2 step files · longest chain of 2")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Steps and their dependencies" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Step file of step 2" }));

    expect(useAppStore.getState().panel).toBe("artifacts");
    expect(useAppStore.getState().panelDocument).toBe("steps/02-send.md");
  });

  it("leaves the view with Show and takes the focus to the pending question", async () => {
    const task = planning({
      situations: [
        makeSituation({ kind: "question", place: { kind: "stage", stage: "plan", step: 0 } }),
      ],
    });
    const { user } = renderWithStore(<TaskView taskId="task-1" />, {
      state: makeState({ tasks: [task] }),
      ui: {
        location: GRAPH,
        transcripts: {
          "task-1|plan": {
            status: "ready",
            error: "",
            entries: [makeEntry("question")],
            pending: [],
            buffered: [],
          },
        },
      },
    });

    await user.click(screen.getByRole("button", { name: "Show" }));

    expect(screen.queryByRole("region", { name: "Plan graph" })).not.toBeInTheDocument();
    expect(useAppStore.getState().location).toEqual({ kind: "task", id: "task-1" });
    await waitFor(() =>
      expect(document.activeElement?.closest("[data-pending-card=question]")).not.toBeNull(),
    );
    expect(useAppStore.getState().pendingRequestFocus).toBeNull();
  });
});
