import { describe, expect, it } from "vitest";
import { type PlanFlowStep, planNodeLabel, planSummaryOf } from "./plan-flow";

function step(
  number: number,
  title: string,
  dependsOn: number[],
  size: PlanFlowStep["size"] = "M",
): PlanFlowStep {
  return { number, title, dependsOn, size, file: null };
}

const proposal: PlanFlowStep[] = [
  step(1, "Modelo", []),
  step(2, "Catálogo", []),
  step(3, "Busca", [1]),
  step(4, "Carrinho", [1]),
  step(5, "Reserva e pacote", [2, 4]),
  step(6, "Pagamento", [5]),
  step(7, "Docs", [3]),
];

describe("planSummaryOf", () => {
  it("counts the steps and the longest chain", () => {
    expect(planSummaryOf(proposal, "step")).toBe("7 steps · longest chain of 4");
  });

  it("says one step in the singular", () => {
    expect(planSummaryOf([step(1, "Only", [])], "step")).toBe("1 step · longest chain of 1");
  });

  it("names the step files", () => {
    expect(planSummaryOf(proposal, "step file")).toBe("7 step files · longest chain of 4");
  });
});

describe("planNodeLabel", () => {
  const chain = new Set([1, 4, 5, 6]);

  it("says the whole node", () => {
    const node = proposal[4];
    if (node === undefined) throw new Error("no step");
    expect(planNodeLabel(node, proposal, chain)).toBe(
      "Step 5, Reserva e pacote. Size M. Depends on steps 2 and 4. Step 6 depends on it. In the longest chain.",
    );
  });

  it("says a step with no dependency and many dependents, off the chain, without a size", () => {
    const steps = [
      { ...step(1, "Base", []), size: null, file: "steps/1.md" },
      step(2, "A", [1]),
      step(3, "B", [1]),
    ];
    const node = steps[0];
    if (node === undefined) throw new Error("no step");
    expect(planNodeLabel(node, steps, new Set())).toBe(
      "Step 1, Base. Depends on no step. Steps 2 and 3 depend on it.",
    );
  });

  it("says one dependency in the singular", () => {
    const node = proposal[2];
    if (node === undefined) throw new Error("no step");
    expect(planNodeLabel(node, proposal, chain)).toBe(
      "Step 3, Busca. Size M. Depends on step 1. Step 7 depends on it.",
    );
  });
});
