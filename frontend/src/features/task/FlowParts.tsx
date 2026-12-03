import { Icon } from "@/components/system/Icon";
import { ICONS } from "@/components/system/icons";
import type { FlowLayout, FlowNode } from "@/features/task/step-flow";
import { cn } from "@/lib/utils";

/** FlowPort is a port of a node: the dot where an edge leaves or arrives. */
export interface FlowPort {
  key: string;
  x: number;
  y: number;
  filled: boolean;
}

export interface FlowTerminalProps {
  node: FlowNode;
  /** start is the plan terminal; otherwise, the pull request. */
  start: boolean;
  /** lit draws the terminal as reached, in the green of what is done. */
  lit: boolean;
}

/** FlowTerminal is an end of the flow: the plan at the start, the pull request at the end. */
export function FlowTerminal({ node, start, lit }: FlowTerminalProps) {
  return (
    <div
      aria-hidden="true"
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
}

/** FlowPorts are the ports of the nodes, drawn over the nodes. */
export function FlowPorts({
  width,
  height,
  ports,
}: {
  width: number;
  height: number;
  ports: readonly FlowPort[];
}) {
  return (
    <svg
      aria-hidden="true"
      width={width}
      height={height}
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
  );
}

/** portsOf are the in and out ports of each step of the layout, filled as filled says. */
export function portsOf(
  layout: FlowLayout,
  filled: (number: number, side: "in" | "out") => boolean,
): FlowPort[] {
  const ports: FlowPort[] = [];
  for (const node of layout.nodes) {
    if (node.number < 0) continue;
    const cy = node.top + Math.round(node.height / 2);
    ports.push({
      key: `in-${node.number}`,
      x: node.left,
      y: cy,
      filled: filled(node.number, "in"),
    });
    ports.push({
      key: `out-${node.number}`,
      x: node.left + node.width,
      y: cy,
      filled: filled(node.number, "out"),
    });
  }
  return ports;
}
