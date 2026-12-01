import { useCallback, useEffect, useRef, useState } from "react";
import { observeSize } from "@/components/system/fits";
import { ScrollArea } from "@/components/system/ScrollArea";
import { useNow } from "@/features/attention/useNow";
import { StepGraph } from "@/features/task/StepGraph";
import { StepGraphRequest } from "@/features/task/StepGraphRequest";
import { StepGraphSummary } from "@/features/task/StepGraphSummary";
import type { FlowLayout } from "@/features/task/step-flow";
import { graphSummaryOf } from "@/features/task/step-graph-view";
import { listed } from "@/lib/situations";
import { cn } from "@/lib/utils";
import { asStepStatus, type TaskSummary } from "@/lib/wails";
import { useAppStore } from "@/store/app-store";

export interface StepGraphViewProps {
  task: TaskSummary;
}

/** SECOND is the clock of the nodes: the turn of an agent counts in seconds. */
const SECOND = 1000;

/** Hidden is which edges of the flow have content scrolled out of sight. */
interface Hidden {
  left: boolean;
  right: boolean;
}

// fadeOf is the class that fades the edges that hide content, or none.
function fadeOf({ left, right }: Hidden): string | undefined {
  if (left && right) return "flow-fade-both";
  return left ? "flow-fade-left" : right ? "flow-fade-right" : undefined;
}

// useHidden tells which edges of the viewport hide content, read on scroll and on resize.
function useHidden(viewport: HTMLElement | null): Hidden {
  const [hidden, setHidden] = useState<Hidden>({ left: false, right: false });
  useEffect(() => {
    if (viewport === null) return;
    const read = () => {
      const left = viewport.scrollLeft > 0;
      const right = viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth;
      setHidden((before) =>
        before.left === left && before.right === right ? before : { left, right },
      );
    };
    read();
    viewport.addEventListener("scroll", read, { passive: true });
    const stop = observeSize(viewport, read);
    const content = viewport.firstElementChild;
    const stopContent = content === null ? undefined : observeSize(content, read);
    return () => {
      viewport.removeEventListener("scroll", read);
      stop();
      stopContent?.();
    };
  }, [viewport]);
  return hidden;
}

/**
 * StepGraphView is the step graph in place of the conversation column of a task: the progress, the
 * graph that scrolls under it and the request bar. It has no composer and no tabs, because it is
 * not a conversation: it shows the state and leads to the step, where everything is resolved.
 */
export function StepGraphView({ task }: StepGraphViewProps) {
  const now = useNow(SECOND, true);
  const announce = useAppStore((state) => state.announce);
  const committed = (task.steps ?? [])
    .filter((step) => asStepStatus(step.status) === "done")
    .map((step) => step.number)
    .join(",");
  const known = useRef<Set<number> | null>(null);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const hidden = useHidden(viewport);
  const arrived = useRef(false);
  const started = useRef<ReadonlySet<number>>(new Set());
  started.current = new Set(
    (task.steps ?? [])
      .filter((step) => {
        const status = asStepStatus(step.status);
        return status !== "not_started" && status !== "done";
      })
      .map((step) => step.number),
  );

  // Arriving at a flow wider than the area scrolls to the column before the first with a step in
  // course, so the work in course is in view.
  const arrive = useCallback(
    (layout: FlowLayout) => {
      if (arrived.current || viewport === null) return;
      arrived.current = true;
      if (layout.width <= viewport.clientWidth) return;
      const first = layout.columns.findIndex((column) =>
        column.some((number) => started.current.has(number)),
      );
      const target = layout.nodes.find((node) => node.number === layout.columns[first - 1]?.[0]);
      viewport.scrollLeft = target === undefined ? 0 : Math.max(0, target.left - layout.pad);
    },
    [viewport],
  );

  // A step that becomes committed while the graph is on screen is said once; the first render only
  // learns which were committed already.
  useEffect(() => {
    const done = committed === "" ? [] : committed.split(",").map(Number);
    const before = known.current;
    known.current = new Set(done);
    if (before === null) return;
    const added = done.filter((number) => !before.has(number));
    if (added.length === 0) return;
    announce(
      added.length === 1
        ? `Step ${added[0]} is committed`
        : `Steps ${listed(added.map(String))} are committed`,
    );
  }, [committed, announce]);

  return (
    <section
      aria-label="Step graph"
      data-slot="step-graph"
      className="flex min-h-0 flex-1 flex-col"
    >
      <StepGraphSummary summary={graphSummaryOf(task)} />
      <ScrollArea
        label="Steps and their dependencies"
        className="min-h-0 flex-1"
        orientation="both"
        viewportRef={setViewport}
        viewportClassName={cn("[&>div]:min-h-full [&>div]:flex", fadeOf(hidden))}
      >
        <StepGraph task={task} now={now} viewport={viewport} onLayout={arrive} />
      </ScrollArea>
      <StepGraphRequest task={task} now={now} />
    </section>
  );
}
