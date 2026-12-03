import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { observeSize } from "@/components/system/fits";
import { DEFAULT_FLOW_METRICS, FALLBACK_WIDTH, type FlowMetrics } from "@/features/task/step-flow";

/**
 * NodeHeight is the class of the probe of the height of a node: the steps graph's or the plan
 * flow's. Both are written literally, for Tailwind to generate them.
 */
export type NodeHeight = "w-(--graph-node-h)" | "w-(--graph-plan-node-h)";

/** PROBES are the metrics of the layout, each read from the width of a probe that carries its token. */
const PROBES: readonly { key: keyof FlowMetrics; className: string | null }[] = [
  { key: "nodeMin", className: "w-(--graph-node-min)" },
  { key: "nodeMax", className: "w-(--graph-node-max)" },
  { key: "nodeHeight", className: null },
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

/**
 * useFlowMetrics is the width of the viewport and the metrics of the tokens, measured before the
 * first paint and again when the viewport changes size; null until the first measure. The probe it
 * returns goes to a FlowProbe with the same nodeHeight.
 */
export function useFlowMetrics(viewport: HTMLElement | null, nodeHeight: NodeHeight) {
  const probe = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState<{ width: number; metrics: FlowMetrics } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new node height is a new probe to measure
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
  }, [viewport, nodeHeight]);

  return { probe, measured };
}

/** FlowProbe is the invisible set of boxes whose widths are the metrics of the layout. */
export function FlowProbe({
  probe,
  nodeHeight,
}: {
  probe: RefObject<HTMLDivElement | null>;
  nodeHeight: NodeHeight;
}) {
  return (
    <div ref={probe} aria-hidden="true" className="pointer-events-none invisible absolute">
      {PROBES.map(({ key, className }) => (
        <div key={key} className={className ?? nodeHeight} />
      ))}
    </div>
  );
}
