import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { FlowPorts, FlowTerminal, portsOf } from "@/features/task/FlowParts";
import { PlanNode } from "@/features/task/PlanNode";
import { type PlanFlowStep, planNodeLabel } from "@/features/task/plan-flow";
import {
  END,
  type FlowEdge,
  type FlowKey,
  flowNeighbor,
  layoutFlow,
  START,
} from "@/features/task/step-flow";
import {
  ancestorsOf,
  descendantsOf,
  longestChain,
  planSignature,
} from "@/features/task/step-graph";
import { FlowProbe, useFlowMetrics } from "@/features/task/useFlowMetrics";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/app-store";

export interface PlanFlowProps {
  steps: readonly PlanFlowStep[];
  /** viewport is the viewport of the scroll area, whose width the flow fills; null until it mounts. */
  viewport: HTMLElement | null;
  /** label names the flow: "Proposed steps and their dependencies" or "Steps and their dependencies". */
  label: string;
  /** arrival takes the focus to the current node when the place asks for the graph (pendingFocus "graph"). */
  arrival: boolean;
  /** onOpenFile opens a step file in Artifacts; only the written plan has it. */
  onOpenFile?: (file: string) => void;
}

const KEYS: readonly string[] = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"];

const isFlowKey = (key: string): key is FlowKey => KEYS.includes(key);

// planEdgeClass is the stroke of an edge: darker when the highlight holds it, the brand on the
// longest chain, neutral otherwise.
function planEdgeClass(highlighted: boolean, chained: boolean, dimmed: boolean): string {
  return cn(
    "transition-[opacity,stroke] duration-(--duration-fast) ease-(--ease-standard)",
    highlighted ? "stroke-ink-2" : chained ? "stroke-brand" : "stroke-line-2",
    dimmed && "opacity-(--graph-dim)",
  );
}

/**
 * PlanFlow is the flow of a plan with no state: a proposal or the step files, laid out like the
 * step graph between the plan and the pull request, with the longest chain in the brand, the
 * highlight of the relations of the node the pointer or the focus is on, and the keyboard that
 * moves along the dependencies. It is one stop of Tab; the node that holds the focus is the stop.
 */
export function PlanFlow({ steps, viewport, label, arrival, onOpenFile }: PlanFlowProps) {
  const graphSteps = steps.map(({ number, dependsOn }) => ({ number, dependsOn }));
  const signature = planSignature(graphSteps);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature is the plan
  const plan = useMemo(() => graphSteps, [signature]);
  const { probe, measured } = useFlowMetrics(viewport, "w-(--graph-plan-node-h)");
  const layout = useMemo(
    () => (measured === null ? null : layoutFlow(plan, measured.width, measured.metrics)),
    [plan, measured],
  );
  const chain = useMemo(() => longestChain(plan), [plan]);

  const canvas = useRef<HTMLDivElement>(null);
  const describedBy = useId();
  const [remembered, setRemembered] = useState<number | null>(null);
  const current =
    remembered !== null && steps.some((step) => step.number === remembered)
      ? remembered
      : Math.min(...steps.map((step) => step.number));
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const pendingFocus = useAppStore((state) => state.pendingFocus);
  const clearPendingFocus = useAppStore((state) => state.clearPendingFocus);

  // Arriving at the flow puts the focus on the node it holds, in view.
  useEffect(() => {
    if (!arrival || pendingFocus !== "graph" || layout === null) return;
    const node = canvas.current?.querySelector<HTMLElement>(`[data-node="${current}"]`);
    node?.focus();
    node?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    clearPendingFocus();
  }, [arrival, pendingFocus, layout, current, clearPendingFocus]);

  const probes = <FlowProbe probe={probe} nodeHeight="w-(--graph-plan-node-h)" />;
  if (layout === null) {
    return <div className="relative w-full">{probes}</div>;
  }

  const onChain = new Set(chain);
  const chainEdges = new Set(chain.slice(1).map((to, index) => `${chain[index]}-${to}`));
  const chained = (edge: FlowEdge) => chainEdges.has(`${edge.from}-${edge.to}`);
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
  const rank = (edge: FlowEdge) => (holds(edge) ? 2 : chained(edge) ? 1 : 0);
  const edges = [...layout.edges].sort((a, b) => rank(a) - rank(b));
  const nodeAt = new Map(layout.nodes.map((node) => [node.number, node]));
  const stepAt = new Map(steps.map((step) => [step.number, step]));
  const ports = portsOf(layout, () => false);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const origin = event.target instanceof HTMLElement ? event.target.dataset.node : undefined;
    if (origin === undefined || !isFlowKey(event.key)) return;
    event.preventDefault();
    const target = flowNeighbor(layout, plan, Number(origin), event.key);
    if (target === null) return;
    setRemembered(target);
    canvas.current?.querySelector<HTMLElement>(`[data-node="${target}"]`)?.focus();
  };

  return (
    <div className="relative flex min-h-full w-full items-center">
      {probes}
      {/* biome-ignore lint/a11y/useSemanticElements: a group named and described as a graph, whose nodes are the buttons */}
      <div
        ref={canvas}
        role="group"
        aria-label={label}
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
          Arrow keys move along the dependencies.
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
              strokeWidth={holds(edge) || chained(edge) ? 2 : 1.5}
              strokeLinecap="round"
              className={planEdgeClass(holds(edge), chained(edge), kept !== null && !holds(edge))}
            />
          ))}
        </svg>
        {[START, END].map((terminal) => {
          const node = nodeAt.get(terminal);
          if (node === undefined) return null;
          return <FlowTerminal key={terminal} node={node} start={terminal === START} lit={false} />;
        })}
        {layout.nodes.map((placed) => {
          const step = stepAt.get(placed.number);
          if (step === undefined) return null;
          const file = step.file;
          return (
            <PlanNode
              key={placed.number}
              step={step}
              placed={placed}
              current={placed.number === current}
              dimmed={kept !== null && !kept.has(placed.number) && placed.number !== focused}
              onChain={onChain.has(placed.number)}
              label={planNodeLabel(step, steps, onChain)}
              {...(onOpenFile !== undefined && file !== null
                ? {
                    onOpenFile: () => {
                      setRemembered(placed.number);
                      onOpenFile(file);
                    },
                  }
                : {})}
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
