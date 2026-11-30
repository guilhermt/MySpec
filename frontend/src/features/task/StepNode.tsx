import { memo } from "react";
import { CutText } from "@/components/system/CutText";
import { Icon } from "@/components/system/Icon";
import { ICONS } from "@/components/system/icons";
import { LINK } from "@/components/system/Link";
import { StateGlyph } from "@/components/system/StateGlyph";
import { TimeChip } from "@/components/system/TimeChip";
import { Tooltip } from "@/components/system/Tooltip";
import type { PlacedNode } from "@/features/task/step-graph";
import type { AgentLine, NodeOpen, StepNodeView } from "@/features/task/step-graph-view";
import { cn } from "@/lib/utils";
import type { StepTab } from "@/store/app-store";

export interface StepNodeProps {
  view: StepNodeView;
  placed: PlacedNode;
  /** current is the roving tab stop of the graph. */
  current: boolean;
  /** dimmed is the node being outside what the highlight keeps. */
  dimmed: boolean;
  /** flash blinks the node in the veil of its gravity, as a situation is born with the screen open. */
  flash?: "error" | "wait";
  /** onOpen opens where the node, or one of its links, leads; null is the tab of today's rule. */
  onOpen: (target: NodeOpen, tab: StepTab | null) => void;
  onOpenFile: () => void;
  /** onFocusNode hears the button of the node take the focus. */
  onFocusNode: () => void;
  onHover: (hovering: boolean) => void;
}

/** SURFACES are the ground of a node by tone: flat for what is yet to start or is done, raised for what lives. */
const SURFACES: Record<StepNodeView["tone"], string> = {
  todo: "bg-surface-1 shadow-[inset_0_0_0_var(--border)_var(--line-2)]",
  done: "bg-surface-1 shadow-[inset_0_0_0_var(--border)_var(--line-1)]",
  active: "bg-surface-2 shadow-xs",
  wait: "bg-surface-2 shadow-[0_0_0_var(--border)_var(--state-wait-ring),var(--shadow-xs)]",
  error:
    "bg-surface-2 pl-(--space-4) shadow-[inset_var(--error-rail)_0_0_var(--state-error),var(--shadow-xs)]",
};

const WORDS = {
  neutral: "text-ink-2",
  wait: "text-state-wait",
  error: "font-semibold text-state-error",
} as const;

const MICRO = "text-(length:--text-micro) leading-(--leading-micro)";

function AgentRow({ line }: { line: AgentLine }) {
  return (
    <div className={cn("flex gap-(--space-1-5)", MICRO)}>
      <span className="font-medium text-ink-3">{line.role}</span>
      <CutText
        text={line.text}
        tooltip={line.full}
        className={cn("flex-1 text-ink-2", line.mono && "font-mono")}
      />
      <Tooltip content={line.clockTooltip}>
        <span className="tabular-nums text-ink-3">{line.clock}</span>
      </Tooltip>
    </div>
  );
}

function sameAgents(a: readonly AgentLine[], b: readonly AgentLine[]): boolean {
  return a.length === b.length && a.every((line, index) => same(line, b[index]));
}

// same compares two plain values field by field, one level of nesting down.
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  const left = Object.entries(a);
  const right = Object.entries(b);
  return (
    left.length === right.length &&
    left.every(([key, value], index) => {
      const other = right[index];
      return other !== undefined && other[0] === key && same(value, other[1]);
    })
  );
}

function sameView(a: StepNodeView, b: StepNodeView): boolean {
  const { agents: leftAgents, ...left } = a;
  const { agents: rightAgents, ...right } = b;
  return sameAgents(leftAgents, rightAgents) && same(left, right);
}

function sameProps(a: StepNodeProps, b: StepNodeProps): boolean {
  return (
    a.current === b.current &&
    a.dimmed === b.dimmed &&
    a.flash === b.flash &&
    same(a.placed, b.placed) &&
    sameView(a.view, b.view)
  );
}

/**
 * StepNode is a step on the graph: its number and title, its state, the agents that work in it and
 * three links to where it leads. A button stretched over the whole node is its way for the
 * keyboard, and the click of the pointer lands on the node itself, so the tooltips of what it cuts
 * still open. A live update redraws only the nodes that changed.
 */
export const StepNode = memo(function StepNode({
  view,
  placed,
  current,
  dimmed,
  flash,
  onOpen,
  onOpenFile,
  onFocusNode,
  onHover,
}: StepNodeProps) {
  const openable = view.open.kind !== "none";
  const tab = current ? 0 : -1;
  const links: { name: string; target: NodeOpen | null; tab: StepTab }[] = [
    { name: "Implementer", target: view.implementer, tab: "implementer" },
    { name: "Reviewer", target: view.reviewer, tab: "reviewer" },
  ];

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the node's stretched button is its keyboard way and opens the same place
    // biome-ignore lint/a11y/useKeyWithClickEvents: the node's stretched button is its keyboard way and opens the same place
    <div
      data-slot="step-node"
      data-tone={view.tone}
      {...(flash !== undefined ? { "data-flash": flash } : {})}
      style={{ left: placed.left, top: placed.top, width: placed.width, height: placed.height }}
      className={cn(
        "group situation-flash absolute grid h-(--graph-node-h) grid-rows-[auto_auto_1fr_auto] gap-y-(--space-1) rounded-md px-(--space-3) py-(--space-2-5) transition-[opacity,background-color,box-shadow] duration-(--duration-fast) ease-(--ease-standard)",
        SURFACES[view.tone],
        openable &&
          (view.tone === "todo" || view.tone === "done"
            ? "cursor-pointer hover:bg-veil-hover"
            : "cursor-pointer hover:bg-surface-2-hover"),
        dimmed && "opacity-(--graph-dim)",
      )}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("[data-node-link]") !== null) {
          return;
        }
        onOpen(view.open, null);
      }}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
    >
      <button
        type="button"
        data-node={view.number}
        tabIndex={tab}
        aria-label={view.label}
        aria-disabled={!openable || undefined}
        className="pointer-events-none absolute inset-0 rounded-md outline-none focus-visible:focus-ring"
        onFocus={onFocusNode}
      />

      <div className="flex items-baseline gap-(--space-1-5) text-(length:--text-ui) leading-(--leading-ui)">
        <span className="font-medium text-ink-3 tabular-nums">{view.number}</span>
        <CutText
          text={view.title}
          className={cn(
            view.waiting ? "font-(--weight-name-waiting)" : "font-(--weight-name)",
            view.tone === "todo" || view.tone === "done" ? "text-ink-2" : "text-ink-1",
          )}
        />
      </div>

      <div className="flex items-center gap-(--space-1-5) text-(length:--text-meta) leading-(--leading-meta)">
        {view.glyph === "done" ? (
          <Icon icon={ICONS.done} size="xs" className="text-ink-3" />
        ) : (
          <StateGlyph state={view.glyph} />
        )}
        <span className={cn("shrink-0", WORDS[view.wordTone])}>{view.word}</span>
        {view.detail !== "" && (
          <>
            <span className="text-ink-3">·</span>
            <CutText
              text={view.detail}
              className={cn("text-ink-3", view.detailMono && "font-mono")}
            />
          </>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-(--space-1-5)">
          {view.chip !== null && (
            <TimeChip tone={view.chip.tone} time={view.chip.time} longTime={view.chip.longTime} />
          )}
          {view.more !== null && (
            <Tooltip content={view.more.tooltip}>
              <span className={cn(MICRO, "text-ink-3")}>{`+${view.more.count}`}</span>
            </Tooltip>
          )}
        </span>
      </div>

      <div className="min-h-0 overflow-hidden">
        {view.agents.map((line) => (
          <AgentRow key={line.role} line={line} />
        ))}
      </div>

      <div
        data-node-link=""
        className={cn(
          "relative flex gap-(--space-3) transition-[opacity,visibility] duration-(--duration-fast) ease-(--ease-standard)",
          MICRO,
          "invisible opacity-0 group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100",
        )}
      >
        {links.map(
          (link) =>
            link.target !== null && (
              <button
                key={link.name}
                type="button"
                tabIndex={tab}
                aria-label={`${link.name} of step ${view.number}`}
                className={LINK}
                onClick={() => link.target !== null && onOpen(link.target, link.tab)}
              >
                {link.name}
              </button>
            ),
        )}
        <button
          type="button"
          tabIndex={tab}
          aria-label={`Step file of step ${view.number}`}
          className={LINK}
          onClick={onOpenFile}
        >
          Step file
        </button>
      </div>
    </div>
  );
}, sameProps);
