// The model of the flow of a plan: the steps of a proposal or of the step files, as the flow draws
// them, its summary and the accessible name of each node.

import { longestChain } from "@/features/task/step-graph";
import { stepsNamed } from "@/features/task/step-graph-view";
import { listed } from "@/lib/situations";

/** PlanFlowStep is a node of the flow of a plan: a proposed step or a step file. */
export interface PlanFlowStep {
  number: number;
  title: string;
  dependsOn: readonly number[];
  /** size is S, M or L in a proposal; null for a step file. */
  size: "S" | "M" | "L" | null;
  /** file is the artifact of the step file ("steps/<file>"); null in a proposal. */
  file: string | null;
}

/** planSummaryOf is the summary of a plan: "7 steps · longest chain of 4". */
export function planSummaryOf(steps: readonly PlanFlowStep[], unit: "step" | "step file"): string {
  const count = steps.length;
  return `${count} ${unit}${count === 1 ? "" : "s"} · longest chain of ${longestChain(steps).length}`;
}

/** planNodeLabel is the accessible name of a node, the whole sentence (PRD 4.2). */
export function planNodeLabel(
  step: PlanFlowStep,
  steps: readonly PlanFlowStep[],
  chain: ReadonlySet<number>,
): string {
  const sentences = [`Step ${step.number}, ${step.title}.`];
  if (step.size !== null) sentences.push(`Size ${step.size}.`);
  sentences.push(
    step.dependsOn.length === 0
      ? "Depends on no step."
      : `Depends on ${stepsNamed([...step.dependsOn].sort((a, b) => a - b))}.`,
  );
  const dependents = steps
    .filter((other) => other.dependsOn.includes(step.number))
    .map((other) => other.number);
  if (dependents.length > 0) {
    sentences.push(
      dependents.length === 1
        ? `Step ${dependents[0]} depends on it.`
        : `Steps ${listed(dependents.map(String))} depend on it.`,
    );
  }
  if (chain.has(step.number)) sentences.push("In the longest chain.");
  return sentences.join(" ");
}
