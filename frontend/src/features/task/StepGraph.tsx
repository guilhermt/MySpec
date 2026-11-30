import {
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { observeSize } from "@/components/system/fits";
import { Icon } from "@/components/system/Icon";
import { ICONS } from "@/components/system/icons";
import { openEarlierStepConversation } from "@/features/task/earlier-conversation";
import { StepNode } from "@/features/task/StepNode";
import {
  DEFAULT_FLOW_METRICS,
  END,
  FALLBACK_WIDTH,
  type FlowEdge,
  type FlowKey,
  type FlowLayout,
  type FlowMetrics,
  flowNeighbor,
  layoutFlow,
  START,
} from "@/features/task/step-flow";
import { ancestorsOf, descendantsOf, planSignature } from "@/features/task/step-graph";
import { type NodeOpen, stepNodeOf } from "@/features/task/step-graph-view";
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

/** PROBES are the metrics of the layout, each read from the width of a probe that carries its token. */
const PROBES: readonly { key: keyof FlowMetrics; className: string }[] = [
  { key: "nodeMin", className: "w-(--graph-node-min)" },
  { key: "nodeMax", className: "w-(--graph-node-max)" },
  { key: "nodeHeight", className: "w-(--graph-node-h)" },
  { key: "colGap", className: "w-(--graph-col-gap)" },
  { key: "rowGap", className: "w-(--graph-row-gap)" },
  { key: "lane", className: "w-(--graph-lane)" },
  { key: "terminal", className: "w-(--graph-terminal)" },
  { key: "pad", className: "w-(--graph-pad)" },
];

// readMetrics measures the probes in whole pixels; a probe that measures nothing (jsdom) keeps the
// default of its metric.
function readMetrics(probe: HTMLElement): FlowMetrics {
  const metrics = { ...DEFAULT_FLOW_METRICS };
  PROBES.forEach(({ key }, index) => {
    const width = Math.round(probe.children[index]?.getBoundingClientRect().width ?? 0);
    if (width > 0) metrics[key] = width;
  });
  return metrics;
}

const sameMetrics = (a: FlowMetrics, b: FlowMetrics): boolean =>
  PROBES.every(({ key }) => a[key] === b[key]);

// useFlowMetrics is the width of the viewport and the metrics of the tokens, measured before the
// first paint and again when the viewport changes size; null until the first measure.
function useFlowMetrics(viewport: HTMLElement | null) {
  const container = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{ width: number; metrics: FlowMetrics } | null>(null);

  useLayoutEffect(() => {
    const element = viewport;
    const probeElement = probe.current;
    if (element === null || probeElement === null) return;
    const measure = () => {
      const width = element.clientWidth > 0 ? element.clientWidth : FALLBACK_WIDTH;
      const metrics = readMetrics(probeElement);
      setMeasured((previous) =>
        previous !== null && previous.width === width && sameMetrics(previous.metrics, metrics)
          ? previous
          : { width, metrics },
      );
    };
    measure();
    return observeSize(element, measure);
  }, [viewport]);

  return { container, probe, measured };
}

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
  const { container, probe, measured } = useFlowMetrics(viewport);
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

  const probes = <Probe probe={probe} />;
  if (layout === null) {
    return (
      <div ref={container} className="relative w-full">
        {probes}
      </div>
    );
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
          : doneAt(edge.to)
            ? "done"
            : "todo";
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
  const ports: { key: string; x: number; y: number; filled: boolean }[] = [];
  for (const node of layout.nodes) {
    if (node.number < 0) continue;
    const cy = node.top + Math.round(node.height / 2);
    const done = doneAt(node.number);
    const ready = (plan.find((s) => s.number === node.number)?.dependsOn ?? []).every(doneAt);
    ports.push({ key: `in-${node.number}`, x: node.left, y: cy, filled: ready });
    ports.push({ key: `out-${node.number}`, x: node.left + node.width, y: cy, filled: done });
  }

  return (
    <div ref={container} className="relative flex min-h-full w-full items-center">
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
          const lit = start || allDone;
          return (
            <div
              key={terminal}
              className="absolute flex flex-col items-center"
              style={{ left: node.left, top: node.top, width: node.width }}
            >
              <span
                className={cn(
                  "flex items-center justify-center rounded-full",
                  lit
                    ? "bg-state-close-veil text-state-close shadow-[inset_0_0_0_var(--border)_var(--state-close-line)]"
                    : "bg-surface-1 text-ink-4 shadow-[inset_0_0_0_var(--border)_var(--line-2)]",
                )}
                style={{ width: node.width, height: node.height }}
              >
                <Icon icon={start ? ICONS.done : ICONS.pullRequest} size="sm" />
              </span>
              <span className="mt-(--space-1-5) whitespace-nowrap text-(length:--text-micro) leading-(--leading-micro) text-ink-3">
                {start ? "Plan" : "Pull request"}
              </span>
            </div>
          );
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
        <svg
          aria-hidden="true"
          width={layout.width}
          height={layout.height}
          className="pointer-events-none absolute top-0 left-0 overflow-visible"
        >
          {ports.map((port) => (
            <circle
              key={port.key}
              cx={port.x}
              cy={port.y}
              r={3.5}
              strokeWidth={1.5}
              className={
                port.filled ? "fill-state-close stroke-surface-1" : "fill-surface-1 stroke-line-3"
              }
            />
          ))}
        </svg>
      </div>
    </div>
  );
}

// Probe is the invisible set of boxes whose widths are the metrics of the layout.
function Probe({ probe }: { probe: RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={probe} aria-hidden="true" className="pointer-events-none invisible absolute">
      {PROBES.map(({ key, className }) => (
        <div key={key} className={className} />
      ))}
    </div>
  );
}
