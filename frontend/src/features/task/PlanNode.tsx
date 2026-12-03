import { memo } from "react";
import { Icon } from "@/components/system/Icon";
import { ICONS } from "@/components/system/icons";
import type { PlanFlowStep } from "@/features/task/plan-flow";
import type { FlowNode } from "@/features/task/step-flow";
import { cn } from "@/lib/utils";

export interface PlanNodeProps {
  step: PlanFlowStep;
  placed: FlowNode;
  /** current is the roving tab stop of the flow. */
  current: boolean;
  /** dimmed is the node being outside what the highlight keeps. */
  dimmed: boolean;
  /** onChain is the node being part of the longest chain. */
  onChain: boolean;
  /** label is the accessible name of the node, the whole sentence. */
  label: string;
  /** onOpenFile opens the step file in Artifacts; only a step file has it. */
  onOpenFile?: () => void;
  /** onFocusNode hears the button of the node take the focus. */
  onFocusNode: () => void;
  onHover: (hovering: boolean) => void;
}

const samePlaced = (a: FlowNode, b: FlowNode): boolean =>
  a.left === b.left && a.top === b.top && a.width === b.width;

const sameStep = (a: PlanFlowStep, b: PlanFlowStep): boolean =>
  a.number === b.number &&
  a.title === b.title &&
  a.size === b.size &&
  a.file === b.file &&
  a.dependsOn.length === b.dependsOn.length &&
  a.dependsOn.every((number, index) => number === b.dependsOn[index]);

function sameProps(a: PlanNodeProps, b: PlanNodeProps): boolean {
  return (
    a.current === b.current &&
    a.dimmed === b.dimmed &&
    a.onChain === b.onChain &&
    a.label === b.label &&
    samePlaced(a.placed, b.placed) &&
    sameStep(a.step, b.step)
  );
}

/**
 * PlanNode is a step of a plan on the flow: its number and title and, at the right, its size in a
 * proposal or the button of its file in the written plan. It has no state and opens nothing; a
 * button stretched over the whole node is its way for the keyboard. The longest chain wears the
 * ring of the brand.
 */
export const PlanNode = memo(function PlanNode({
  step,
  placed,
  current,
  dimmed,
  onChain,
  label,
  onOpenFile,
  onFocusNode,
  onHover,
}: PlanNodeProps) {
  const tab = current ? 0 : -1;

  return (
    <div
      data-slot="plan-node"
      {...(onChain ? { "data-chain": "" } : {})}
      style={{ left: placed.left, top: placed.top, width: placed.width }}
      className={cn(
        "group absolute h-(--graph-plan-node-h) rounded-lg bg-surface-1 p-(--space-3) transition-[opacity,box-shadow] duration-(--duration-fast) ease-(--ease-standard)",
        onChain
          ? "shadow-[inset_0_0_0_var(--border-2)_var(--brand-ring)]"
          : "shadow-[inset_0_0_0_var(--border)_var(--line-2)]",
        dimmed && "opacity-(--graph-dim)",
      )}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
    >
      <button
        type="button"
        data-node={step.number}
        tabIndex={tab}
        aria-label={label}
        aria-disabled="true"
        className="pointer-events-none absolute inset-0 rounded-lg outline-none focus-visible:focus-ring"
        onFocus={onFocusNode}
      />
      <div className="flex items-start gap-(--space-2)">
        <p
          className="line-clamp-2 text-(length:--text-ui) leading-(--leading-ui) text-ink-1"
          title={step.title}
        >
          <span
            className={cn(
              "mr-(--space-1-5) tabular-nums",
              onChain ? "text-brand-ink" : "text-ink-4",
            )}
          >
            {step.number}
          </span>
          {step.title}
        </p>
        <span className="ml-auto shrink-0">
          {step.size !== null && (
            <span
              aria-hidden="true"
              className="inline-flex h-(--size-time-chip) items-center rounded-(--radius-pill) px-(--space-1-5) text-(length:--text-micro) leading-(--leading-micro) text-ink-3 shadow-[inset_0_0_0_var(--border)_var(--line-2)] tabular-nums"
            >
              {step.size}
            </span>
          )}
          {onOpenFile !== undefined && (
            <button
              type="button"
              data-node-link=""
              tabIndex={tab}
              aria-label={`Step file of step ${step.number}`}
              className="relative z-2 inline-flex size-(--size-control-xs) items-center justify-center rounded-sm text-ink-4 opacity-0 transition-opacity duration-(--duration-fast) group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-veil-hover hover:text-ink-2"
              onClick={onOpenFile}
            >
              <Icon icon={ICONS.file} size="sm" />
            </button>
          )}
        </span>
      </div>
    </div>
  );
}, sameProps);
