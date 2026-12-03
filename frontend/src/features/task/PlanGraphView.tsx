import { useState } from "react";
import { Button } from "@/components/system/Button";
import { ScrollArea } from "@/components/system/ScrollArea";
import { PlanFlow } from "@/features/task/PlanFlow";
import { type PlanGraph, planGraphOf, planSummaryOf } from "@/features/task/plan-flow";
import { TaskRequest } from "@/features/task/TaskRequest";
import { useFlowFade } from "@/features/task/useFlowFade";
import { cn } from "@/lib/utils";
import type { TaskSummary } from "@/lib/wails";
import { useAppStore, useOpenStepTab } from "@/store/app-store";

export interface PlanGraphViewProps {
  task: TaskSummary;
  /** proposal is the proposal the place asks for, from a card; undefined for the default view. */
  proposal: number | undefined;
}

/**
 * PlanGraphSummary is the strip above the flow: which plan it is and how it is made, with the way
 * back to the latest proposal when an earlier one is on screen.
 */
function PlanGraphSummary({ taskId, graph }: { taskId: string; graph: PlanGraph }) {
  const openStepGraph = useAppStore((state) => state.openStepGraph);
  const proposal = graph.kind === "proposal";
  const older = proposal && graph.number !== graph.latest;
  return (
    <div className="shrink-0 px-(--space-8) py-(--space-3) shadow-[inset_0_calc(var(--border)*-1)_0_var(--line-1)]">
      <p className="text-(length:--text-ui) leading-(--leading-ui) font-semibold text-ink-1">
        {proposal ? `Proposal ${graph.number}` : "Written plan"}
      </p>
      <div className="flex items-center gap-(--space-2) text-(length:--text-meta) leading-(--leading-meta) text-ink-3 tabular-nums">
        <span
          aria-hidden="true"
          className="h-(--border-2) w-(--space-4) shrink-0 rounded-(--radius-pill) bg-brand"
        />
        <p>
          {planSummaryOf(graph.steps, proposal ? "step" : "step file")}
          {older && ` · Latest is Proposal ${graph.latest}`}
        </p>
        {older && (
          <Button variant="ghost" size="xs" onClick={() => openStepGraph(taskId)}>
            Show the latest
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * PlanGraphView is the wide view of the Plan stage in place of its conversation: the proposal a
 * card asked for, else the step files when they form a valid plan, else the latest proposal; the
 * flow that scrolls under the summary, and the request bar, whose Show leads back to the
 * conversation.
 */
export function PlanGraphView({ task, proposal }: PlanGraphViewProps) {
  const stepTab = useOpenStepTab(task.id);
  const openPanelAt = useAppStore((state) => state.openPanelAt);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const fade = useFlowFade(viewport);
  const graph = planGraphOf(task, proposal);
  if (graph === null) {
    return null;
  }
  const label =
    graph.kind === "proposal"
      ? "Proposed steps and their dependencies"
      : "Steps and their dependencies";

  return (
    <section
      aria-label="Plan graph"
      data-slot="plan-graph"
      className="flex min-h-0 flex-1 flex-col"
    >
      <PlanGraphSummary taskId={task.id} graph={graph} />
      <ScrollArea
        label={label}
        className="min-h-0 flex-1"
        orientation="both"
        viewportRef={setViewport}
        viewportClassName={cn("[&>div]:min-h-full [&>div]:flex", fade)}
      >
        <PlanFlow
          key={graph.kind === "proposal" ? `proposal:${graph.number}` : "written"}
          steps={graph.steps}
          viewport={viewport}
          label={label}
          arrival
          {...(graph.kind === "written"
            ? { onOpenFile: (file: string) => openPanelAt("artifacts", file) }
            : {})}
        />
      </ScrollArea>
      <TaskRequest task={task} tab={stepTab} fromGraph />
    </section>
  );
}
