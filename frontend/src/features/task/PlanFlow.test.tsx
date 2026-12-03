import { screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { PlanFlow } from "@/features/task/PlanFlow";
import type { PlanFlowStep } from "@/features/task/plan-flow";
import { renderWithStore } from "@/test/render";

function step(number: number, title: string, dependsOn: number[]): PlanFlowStep {
  return { number, title, dependsOn, size: "M", file: null };
}

// A plan with two branches after step 2 that meet again at step 5; the chain takes step 3.
const proposal: PlanFlowStep[] = [
  step(1, "Model", []),
  step(2, "API", [1]),
  step(3, "Screen", [2]),
  step(4, "Docs", [2]),
  step(5, "Release", [3, 4]),
];

function Harness({
  steps,
  onOpenFile,
}: {
  steps: readonly PlanFlowStep[];
  onOpenFile?: (file: string) => void;
}) {
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setViewport}>
      <PlanFlow
        steps={steps}
        viewport={viewport}
        label="Proposed steps and their dependencies"
        arrival={false}
        {...(onOpenFile === undefined ? {} : { onOpenFile })}
      />
    </div>
  );
}

const node = (n: number) =>
  document.querySelector<HTMLElement>(`[data-node="${n}"]`) as HTMLElement;

describe("PlanFlow", () => {
  it("is a group named by its label, with a button for each step named by the whole sentence", () => {
    renderWithStore(<Harness steps={proposal} />);

    expect(
      screen.getByRole("group", { name: "Proposed steps and their dependencies" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Step 2, API. Size M. Depends on step 1. Steps 3 and 4 depend on it. In the longest chain.",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Step 4, Docs. Size M. Depends on step 2. Step 5 depends on it.",
      }),
    ).toBeInTheDocument();
    expect(document.querySelectorAll('[data-slot="plan-node"]')).toHaveLength(5);
  });

  it("marks the nodes of the longest chain", () => {
    renderWithStore(<Harness steps={proposal} />);

    const chained = [
      ...document.querySelectorAll<HTMLElement>('[data-slot="plan-node"][data-chain]'),
    ];
    expect(
      chained.map((element) => element.querySelector("[data-node]")?.getAttribute("data-node")),
    ).toEqual(["1", "2", "3", "5"]);
  });

  it("moves the focus along the flow with the arrows, Home and End", async () => {
    const { user } = renderWithStore(<Harness steps={proposal} />);

    expect(node(1)).toHaveAttribute("tabindex", "0");
    node(1).focus();
    await user.keyboard("{ArrowRight}");
    expect(node(2)).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(node(3)).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(node(4)).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(node(3)).toHaveFocus();
    await user.keyboard("{End}");
    expect(node(5)).toHaveFocus();
    await user.keyboard("{Home}");
    expect(node(1)).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(node(2)).toHaveAttribute("tabindex", "0");
    expect(node(1)).toHaveAttribute("tabindex", "-1");
  });

  it("has the button of the step file only with onOpenFile, which opens the artifact", async () => {
    const written = proposal.map((s) => ({ ...s, size: null, file: `steps/${s.number}.md` }));
    const { unmount } = renderWithStore(<Harness steps={written} />);
    expect(screen.queryByRole("button", { name: "Step file of step 2" })).toBeNull();
    unmount();

    const onOpenFile = vi.fn();
    const { user } = renderWithStore(<Harness steps={written} onOpenFile={onOpenFile} />);
    await user.click(screen.getByRole("button", { name: "Step file of step 2" }));

    expect(onOpenFile).toHaveBeenCalledWith("steps/2.md");
  });
});
