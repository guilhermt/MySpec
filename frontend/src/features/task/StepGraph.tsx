import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { openEarlierStepConversation } from "@/features/task/earlier-conversation";
import { FlowPorts, FlowTerminal, portsOf } from "@/features/task/FlowParts";
import { StepNode } from "@/features/task/StepNode";
import {
  END,
  type FlowEdge,
  type FlowKey,
  type FlowLayout,
  flowNeighbor,
  layoutFlow,
  START,
} from "@/features/task/step-flow";
import { ancestorsOf, descendantsOf, planSignature } from "@/features/task/step-graph";
import { type NodeOpen, stepNodeOf } from "@/features/task/step-graph-view";
import { FlowProbe, useFlowMetrics } from "@/features/task/useFlowMetrics";
import { cn } from "@/lib/utils";
import { asStepStatus, type TaskSummary } from "@/lib/wails";
import { type StepTab, useAppStore, useFlashing, useGraphFocus } from "@/store/app-store";

export interface StepGraphProps {
  task: TaskSummary;
  now: number;
  /** viewport is the viewport of the scroll area, whose width the flow fills; null until it mounts. */
  viewport: HTMLElement | null;
  /** onLayout hears the layout each time it changes, for the view to scroll to the work in course. */
  onLayout?: (layout: FlowLayout) => void;
}

const KEYS: readonly string[] = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"];

const isFlowKey = (key: string): key is FlowKey => KEYS.includes(key);

// flowEdgeClass is the stroke of an edge: green from a committed step, violet when it reaches a
// step in course, neutral for what is still to come, and darker when the highlight holds it.
function flowEdgeClass(
  kind: "done" | "live" | "todo",
  highlighted: boolean,
  dimmed: boolean,
): string {
  return cn(
    "transition-[opacity,stroke] duration-(--duration-fast) ease-(--ease-standard)",
    highlighted
      ? "stroke-ink-2"
      : kind === "todo"
        ? "stroke-line-2"
        : kind === "live"
          ? "stroke-state-run-line"
          : "stroke-state-close-line",
    dimmed && "opacity-(--graph-dim)",
  );
}

/**
 * StepGraph is the flow itself: the steps laid out by the plan alone between the plan and the pull
 * request, the curves between them, the highlight of the relations of the step the pointer or the
 * focus is on, and the keyboard that moves along the dependencies. It is one stop of Tab; the node
 * that holds the focus is the stop.
 */
export function StepGraph({ task, now, viewport, onLayout }: StepGraphProps) {
  const steps = task.steps ?? [];
  const graphSteps = steps.map(({ number, dependsOn }) => ({ number, dependsOn: dependsOn ?? [] }));
  const signature = planSignature(graphSteps);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature is the plan
  const plan = useMemo(() => graphSteps, [signature]);
  const { probe, measured } = useFlowMetrics(viewport, "w-(--graph-node-h)");
  const layout = useMemo(
    () => (measured === null ? null : layoutFlow(plan, measured.width, measured.metrics)),
    [plan, measured],
  );

  const canvas = useRef<HTMLDivElement>(null);
  const describedBy = useId();
  const remembered = useGraphFocus(task.id);
  const current =
    remembered !== undefined && steps.some((step) => step.number === remembered)
      ? remembered
      : Math.min(...steps.map((step) => step.number));
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const flashing = useFlashing();
  const pendingFocus = useAppStore((state) => state.pendingFocus);
  const clearPendingFocus = useAppStore((state) => state.clearPendingFocus);
  const setGraphFocus = useAppStore((state) => state.setGraphFocus);
  const openStepConversation = useAppStore((state) => state.openStepConversation);
  const openPanelAt = useAppStore((state) => state.openPanelAt);

  useEffect(() => {
    if (layout !== null) onLayout?.(layout);
  }, [layout, onLayout]);

  // Arriving at the flow puts the focus on the node it holds, in view.
  useEffect(() => {
    if (pendingFocus !== "graph" || layout === null) return;
    const node = canvas.current?.querySelector<HTMLElement>(`[data-node="${current}"]`);
    node?.focus();
    node?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    clearPendingFocus();
  }, [pendingFocus, layout, current, clearPendingFocus]);

  const open = useCallback(
    (number: number, target: NodeOpen, tab: StepTab | null) => {
      setGraphFocus(task.id, number);
      if (target.kind === "conversation") {
        openStepConversation(task.id, number, tab, "title");
      } else if (target.kind === "earlier") {
        void openEarlierStepConversation(task.id, target.stage);
      }
    },
    [task.id, setGraphFocus, openStepConversation],
  );

  const probes = <FlowProbe probe={probe} nodeHeight="w-(--graph-node-h)" />;
  if (layout === null) {
    return <div className="relative w-full">{probes}</div>;
  }

  const active = hovered ?? focused;
  const above = active === null ? null : new Set([active, ...ancestorsOf(plan, active)]);
  const below = active === null ? null : new Set([active, ...descendantsOf(plan, active)]);
  const kept = above === null || below === null ? null : new Set([...above, ...below]);
  const holds = (edge: FlowEdge) =>
    above !== null &&
    below !== null &&
    edge.from > 0 &&
    edge.to > 0 &&
    ((above.has(edge.from) && above.has(edge.to)) || (below.has(edge.from) && below.has(edge.to)));
  const statusOf = new Map(steps.map((step) => [step.number, asStepStatus(step.status)]));
  const allDone = steps.length > 0 && steps.every((step) => asStepStatus(step.status) === "done");
  const doneAt = (n: number) => n === START || statusOf.get(n) === "done";
  const liveAt = (n: number) => views.get(n)?.running === true;
  const kindOf = (edge: FlowEdge): "done" | "live" | "todo" =>
    !doneAt(edge.from)
      ? "todo"
      : edge.to === END
        ? allDone
          ? "done"
          : "todo"
        : liveAt(edge.to)
          ? "live"
          : "done";
  const views = new Map(
    steps.map((step) => [step.number, stepNodeOf(task, step, plan, now)] as const),
  );
  const edges = [...layout.edges].sort((a, b) => Number(holds(a)) - Number(holds(b)));
  const nodeAt = new Map(layout.nodes.map((node) => [node.number, node]));
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const origin = event.target instanceof HTMLElement ? event.target.dataset.node : undefined;
    if (origin === undefined || !isFlowKey(event.key)) return;
    event.preventDefault();
    const target = flowNeighbor(layout, plan, Number(origin), event.key);
    if (target === null) return;
    setGraphFocus(task.id, target);
    canvas.current?.querySelector<HTMLElement>(`[data-node="${target}"]`)?.focus();
  };
  const ports = portsOf(layout, (number, side) =>
    side === "out"
      ? doneAt(number)
      : (plan.find((s) => s.number === number)?.dependsOn ?? []).every(doneAt),
  );

  return (
    <div className="relative flex min-h-full w-full items-center">
      {probes}
      {/* biome-ignore lint/a11y/useSemanticElements: a group named and described as a graph, whose nodes are the buttons */}
      <div
        ref={canvas}
        role="group"
        aria-label="Steps and their dependencies"
        aria-roledescription="graph"
        aria-describedby={describedBy}
        className="relative mx-auto"
        style={{ width: layout.width, height: layout.height }}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocused(null);
        }}
      >
        <span id={describedBy} className="sr-only">
          Arrow keys move along the dependencies. Enter opens the step.
        </span>
        <svg
          aria-hidden="true"
          width={layout.width}
          height={layout.height}
          className="pointer-events-none absolute top-0 left-0 overflow-visible"
        >
          {edges.map((edge) => (
            <path
              key={`${edge.from}-${edge.to}`}
              d={edge.path}
              fill="none"
              strokeWidth={holds(edge) ? 2 : 1.5}
              strokeLinecap="round"
              className={flowEdgeClass(kindOf(edge), holds(edge), kept !== null && !holds(edge))}
            />
          ))}
        </svg>
        {[START, END].map((terminal) => {
          const node = nodeAt.get(terminal);
          if (node === undefined) return null;
          const start = terminal === START;
          return <FlowTerminal key={terminal} node={node} start={start} lit={start || allDone} />;
        })}
        {layout.nodes.map((placed) => {
          if (placed.number < 0) return null;
          const step = steps.find((candidate) => candidate.number === placed.number);
          if (step === undefined) return null;
          const view = views.get(placed.number);
          if (view === undefined) return null;
          const flash = view.situationIds.some((id) => flashing.has(id));
          return (
            <StepNode
              key={placed.number}
              view={view}
              placed={placed}
              current={placed.number === current}
              dimmed={kept !== null && !kept.has(placed.number) && placed.number !== focused}
              {...(flash
                ? { flash: view.tone === "error" ? ("error" as const) : ("wait" as const) }
                : {})}
              onOpen={(target, tab) => open(placed.number, target, tab)}
              onOpenFile={() => {
                setGraphFocus(task.id, placed.number);
                openPanelAt("artifacts", view.file);
              }}
              onFocusNode={() => setFocused(placed.number)}
              onHover={(hovering) => setHovered(hovering ? placed.number : null)}
            />
          );
        })}
        <FlowPorts width={layout.width} height={layout.height} ports={ports} />
      </div>
    </div>
  );
}
