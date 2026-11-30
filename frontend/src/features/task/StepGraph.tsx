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
import { openEarlierStepConversation } from "@/features/task/earlier-conversation";
import { StepNode } from "@/features/task/StepNode";
import {
  ancestorsOf,
  DEFAULT_GRAPH_METRICS,
  descendantsOf,
  FALLBACK_WIDTH,
  type GraphKey,
  type GraphMetrics,
  graphNeighbor,
  layoutGraph,
  type PlacedEdge,
  planSignature,
} from "@/features/task/step-graph";
import { type NodeOpen, stepNodeOf } from "@/features/task/step-graph-view";
import { cn } from "@/lib/utils";
import { asStepStatus, type TaskSummary } from "@/lib/wails";
import { type StepTab, useAppStore, useFlashing, useGraphFocus } from "@/store/app-store";

export interface StepGraphProps {
  task: TaskSummary;
  now: number;
}

const KEYS: readonly string[] = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"];

const isGraphKey = (key: string): key is GraphKey => KEYS.includes(key);

/** PROBES are the metrics of the layout, each read from the width of a probe that carries its token. */
const PROBES: readonly { key: keyof GraphMetrics; className: string }[] = [
  { key: "nodeMin", className: "w-(--graph-node-min)" },
  { key: "nodeMax", className: "w-(--graph-node-max)" },
  { key: "nodeHeight", className: "w-(--graph-node-h)" },
  { key: "colGap", className: "w-(--graph-col-gap)" },
  { key: "rowGap", className: "w-(--graph-row-gap)" },
  { key: "track", className: "w-(--graph-track)" },
  { key: "corner", className: "w-(--graph-corner)" },
  { key: "pad", className: "w-(--graph-pad)" },
];

// readMetrics measures the probes in whole pixels; a probe that measures nothing (jsdom) keeps the
// default of its metric.
function readMetrics(probe: HTMLElement): GraphMetrics {
  const metrics = { ...DEFAULT_GRAPH_METRICS };
  PROBES.forEach(({ key }, index) => {
    const width = Math.round(probe.children[index]?.getBoundingClientRect().width ?? 0);
    if (width > 0) metrics[key] = width;
  });
  return metrics;
}

const sameMetrics = (a: GraphMetrics, b: GraphMetrics): boolean =>
  PROBES.every(({ key }) => a[key] === b[key]);

// useGraphMetrics is the width of the container and the metrics of the tokens, measured before the
// first paint and again when the container changes size; null until the first measure.
function useGraphMetrics() {
  const container = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{ width: number; metrics: GraphMetrics } | null>(null);

  useLayoutEffect(() => {
    const element = container.current;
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
  }, []);

  return { container, probe, measured };
}

// edgeClass is the stroke of an edge: solid and faint once the step it comes from is committed,
// dashed and firmer while it is not, darker when the highlight holds it, and dimmed when it leaves it.
function edgeClass(satisfied: boolean, highlighted: boolean, dimmed: boolean): string {
  return cn(
    "transition-[opacity,stroke] duration-(--duration-fast) ease-(--ease-standard)",
    highlighted ? "stroke-ink-3" : satisfied ? "stroke-line-2" : "stroke-line-3",
    !satisfied && "[stroke-dasharray:var(--graph-track)_var(--graph-track)]",
    dimmed && "opacity-(--graph-dim)",
  );
}

/**
 * StepGraph is the graph itself: the steps laid out by the plan alone, the edges between them, the
 * highlight of the relations of the step the pointer or the focus is on, and the keyboard that
 * moves along the dependencies. It is one stop of Tab; the node that holds the focus is the stop.
 */
export function StepGraph({ task, now }: StepGraphProps) {
  const steps = task.steps ?? [];
  const graphSteps = steps.map(({ number, dependsOn }) => ({ number, dependsOn: dependsOn ?? [] }));
  const signature = planSignature(graphSteps);
  // The layout follows the plan, never the state: a new array of the same plan is not a new plan.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature is the plan
  const plan = useMemo(() => graphSteps, [signature]);
  const { container, probe, measured } = useGraphMetrics();
  const layout = useMemo(
    () => (measured === null ? null : layoutGraph(plan, measured.width, measured.metrics)),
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

  // Arriving at the graph puts the focus on the node it holds, in view.
  useEffect(() => {
    if (pendingFocus !== "graph" || layout === null) return;
    const node = canvas.current?.querySelector<HTMLElement>(`[data-node="${current}"]`);
    node?.focus();
    node?.scrollIntoView?.({ block: "nearest" });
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
  const holds = (edge: PlacedEdge) =>
    above !== null &&
    below !== null &&
    ((above.has(edge.from) && above.has(edge.to)) || (below.has(edge.from) && below.has(edge.to)));
  const statusOf = new Map(steps.map((step) => [step.number, asStepStatus(step.status)]));
  const edges = [...layout.edges].sort((a, b) => Number(holds(a)) - Number(holds(b)));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const origin = event.target instanceof HTMLElement ? event.target.dataset.node : undefined;
    if (origin === undefined || !isGraphKey(event.key)) return;
    event.preventDefault();
    const target = graphNeighbor(layout, plan, Number(origin), event.key);
    if (target === null) return;
    setGraphFocus(task.id, target);
    canvas.current?.querySelector<HTMLElement>(`[data-node="${target}"]`)?.focus();
  };

  return (
    <div ref={container} className="relative w-full">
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
          <g transform="translate(0.5 0.5)">
            {edges.map((edge) => (
              <path
                key={`${edge.from}-${edge.to}`}
                d={edge.path}
                fill="none"
                strokeWidth="1"
                className={edgeClass(
                  statusOf.get(edge.from) === "done",
                  holds(edge),
                  kept !== null && !holds(edge),
                )}
              />
            ))}
          </g>
        </svg>
        {layout.nodes.map((placed) => {
          const step = steps.find((candidate) => candidate.number === placed.number);
          if (step === undefined) return null;
          const view = stepNodeOf(task, step, plan, now);
          const flash = view.situationIds.some((id) => flashing.has(id));
          return (
            <StepNode
              key={placed.number}
              view={view}
              placed={placed}
              current={placed.number === current}
              dimmed={kept !== null && !kept.has(placed.number)}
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
