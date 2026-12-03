import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlanProposalCard, type PlanProposalCardProps } from "@/features/chat/PlanProposalCard";
import type { PlanProposal, TaskSummary } from "@/lib/wails";
import { useAppStore } from "@/store/app-store";
import { renderWithStore } from "@/test/render";
import { makePlanProposal, makeState, makeTask } from "@/test/wails-mock";

const SOURCE = "1 | M | Data model | none\n2 | L | API | 1";

function card(
  props: Partial<PlanProposalCardProps> = {},
  task: TaskSummary = makeTask({ id: "task-1", stage: "plan" }),
) {
  const proposals: PlanProposal[] = [makePlanProposal({ number: 2, source: SOURCE })];
  // The task has the proposal too, which gives it the step graph in the Plan stage.
  return renderWithStore(
    <PlanProposalCard
      taskId="task-1"
      source={SOURCE}
      closed
      proposals={proposals}
      complete
      occurrence={0}
      {...props}
    />,
    { state: makeState({ tasks: [{ ...task, planProposals: proposals }] }) },
  );
}

describe("PlanProposalCard", () => {
  it("shows the text of the block while it still streams", () => {
    card({ closed: false, proposals: [], complete: false });

    expect(screen.getByText("Drawing the plan…")).toBeInTheDocument();
    expect(screen.getByText(/1 \| M \| Data model \| none/)).toBeInTheDocument();
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });

  it("keeps drawing a closed block until its proposal comes", () => {
    card({ proposals: [], complete: false });

    expect(screen.getByText("Drawing the plan…")).toBeInTheDocument();
  });

  it("says why an illegible proposal is not drawn, over its text", () => {
    card({
      proposals: [
        makePlanProposal({
          source: SOURCE,
          number: 0,
          steps: [],
          problem: "step 3 depends on step 9, which is not in the proposal",
        }),
      ],
    });

    expect(
      screen.getByText(
        "Couldn't draw the plan: step 3 depends on step 9, which is not in the proposal",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Drawing the plan…")).not.toBeInTheDocument();
    expect(screen.getByText(/2 \| L \| API \| 1/)).toBeInTheDocument();
  });

  it("draws a legible proposal with its number, its summary and its flow", () => {
    card();

    expect(screen.getByText("Proposal 2")).toBeInTheDocument();
    expect(screen.getByText("· 2 steps · longest chain of 2")).toBeInTheDocument();
    expect(
      screen.getByRole("group", { name: "Proposed steps and their dependencies" }),
    ).toBeInTheDocument();
  });

  it("opens its proposal in the Steps view", async () => {
    const { user } = card();

    await user.click(screen.getByRole("button", { name: "Open Proposal 2 in the Steps view" }));

    expect(useAppStore.getState().location).toEqual({
      kind: "task",
      id: "task-1",
      graph: true,
      proposal: 2,
    });
  });

  it("has no way to the Steps view once the task left the Plan stage", () => {
    card({}, makeTask({ id: "task-1", stage: "implementation" }));

    expect(screen.getByText("Proposal 2")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open Proposal 2 in the Steps view" }),
    ).not.toBeInTheDocument();
  });

  it("finds its own proposal among blocks with the same text", () => {
    const proposals = [
      makePlanProposal({ number: 1, source: SOURCE }),
      makePlanProposal({ number: 2, source: "1 | S | Other | none" }),
      makePlanProposal({ number: 3, source: SOURCE }),
    ];

    card({ proposals, occurrence: 1 });

    expect(screen.getByText("Proposal 3")).toBeInTheDocument();
  });
});
