import type { Location } from "@/lib/locations";
import { isOneShot } from "@/lib/task-modes";
import { asTaskStage, type State, type TaskSummary } from "@/lib/wails";

/**
 * hasStepGraph tells whether a task has the step graph: a Structured task in implementation or in
 * the PR stage, until it closes, or in the plan stage once its conversation has a legible
 * proposal, where the graph is the wide view of the plan.
 */
export function hasStepGraph(task: TaskSummary): boolean {
  const stage = asTaskStage(task.stage);
  return (
    !isOneShot(task) &&
    (stage === "implementation" ||
      stage === "pr" ||
      (stage === "plan" && (task.planProposals ?? []).length > 0))
  );
}

/**
 * taskEntry is where opening a task leads when nothing points at a situation: the step graph of a
 * Structured task in implementation, the conversation of its place otherwise (PRD 2.1, 2.4).
 */
export function taskEntry(app: State | null, id: string): Location {
  const task = (app?.tasks ?? []).find((candidate) => candidate.id === id) ?? null;
  return task !== null && hasStepGraph(task) && asTaskStage(task.stage) === "implementation"
    ? { kind: "task", id, graph: true }
    : { kind: "task", id };
}
