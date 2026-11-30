import { memo } from "react";
import { CutText } from "@/components/system/CutText";
import { Icon } from "@/components/system/Icon";
import { ICONS } from "@/components/system/icons";
import { StateGlyph } from "@/components/system/StateGlyph";
import { TimeChip } from "@/components/system/TimeChip";
import { Tooltip } from "@/components/system/Tooltip";
import type { FlowNode } from "@/features/task/step-flow";
import type { AgentLine, NodeOpen, StepNodeView } from "@/features/task/step-graph-view";
import { cn } from "@/lib/utils";
import type { StepTab } from "@/store/app-store";

export interface StepNodeProps {
  view: StepNodeView;
  placed: FlowNode;
  /** current is the roving tab stop of the flow. */
  current: boolean;
  /** dimmed is the node being outside what the highlight keeps. */
  dimmed: boolean;
  /** flash blinks the node in the veil of its gravity, as a situation is born with the screen open. */
  flash?: "error" | "wait";
  /** onOpen opens where the node leads; null is the tab of today's rule. */
  onOpen: (target: NodeOpen, tab: StepTab | null) => void;
  /** onOpenFile opens the file of the step in Artifacts. */
  onOpenFile: () => void;
  /** onFocusNode hears the button of the node take the focus. */
  onFocusNode: () => void;
  onHover: (hovering: boolean) => void;
}

/** CARDS are the card of a node by tone: quiet for what is done or yet to start, raised for what lives. */
const CARDS: Record<StepNodeView["tone"], string> = {
  todo: "bg-surface-1 shadow-[inset_0_0_0_var(--border)_var(--line-2)]",
  done: "bg-surface-1 shadow-[inset_0_0_0_var(--border)_var(--line-1)]",
  active: "bg-surface-2 shadow-card",
  wait: "bg-surface-2 shadow-[0_0_0_var(--border-2)_var(--state-wait-line),var(--shadow-card)]",
  error: "bg-surface-2 shadow-[0_0_0_var(--border)_var(--state-error),var(--shadow-card)]",
};

/** DISCS are the disc that carries the glyph of the state at the head of a node, by glyph. */
const DISCS: Partial<Record<StepNodeView["glyph"], string>> = {
  done: "bg-state-close-veil",
  work: "bg-state-run-veil shadow-[inset_0_0_0_var(--border)_var(--state-run-line)] [--state-work:var(--state-run)] [--state-work-track:var(--state-run-line)]",
  wait: "bg-state-wait-veil shadow-[inset_0_0_0_var(--border)_var(--state-wait-line)]",
  error: "bg-state-error-veil",
  todo: "bg-surface-1 shadow-[inset_0_0_0_var(--border)_var(--line-2)]",
};

/** OTHER_DISC is the disc of the glyphs that have none of their own: paused, idle and blocked. */
const OTHER_DISC = "bg-surface-0 shadow-[inset_0_0_0_var(--border)_var(--line-1)]";

const WORDS = {
  neutral: "text-ink-3",
  wait: "font-medium text-state-wait",
  error: "font-semibold text-state-error",
} as const;

const MICRO = "text-(length:--text-micro) leading-(--leading-micro)";

// AgentFoot is the foot of a node whose agent works: the role, the action and the clock of the turn.
function AgentFoot({ line }: { line: AgentLine }) {
  return (
    <>
      <span className="shrink-0 font-medium text-ink-2">{line.role}</span>
      <CutText
        text={line.text}
        tooltip={line.full}
        className={cn("flex-1 text-ink-3", line.mono && "font-mono")}
      />
      <Tooltip content={line.clockTooltip}>
        <span className="shrink-0 tabular-nums text-ink-3">{line.clock}</span>
      </Tooltip>
    </>
  );
}

// NeedsFoot is the foot of a node that waits: a chip for each step it comes after.
function NeedsFoot({ needs }: { needs: StepNodeView["needs"] }) {
  if (needs.length === 0) {
    return <span className="text-ink-4">Starts from the plan</span>;
  }
  return (
    <>
      <span className="shrink-0 text-ink-4">Waits for</span>
      <span className="flex min-w-0 gap-(--space-1)">
        {needs.map((need) => (
          <span
            key={need.number}
            className={cn(
              "inline-flex h-(--size-time-chip) items-center gap-(--space-0-5) rounded-(--radius-pill) px-(--space-1-5) tabular-nums",
              need.done
                ? "bg-state-close-veil text-state-close"
                : "text-ink-3 shadow-[inset_0_0_0_var(--border)_var(--line-2)]",
            )}
          >
            {need.done && <Icon icon={ICONS.done} size="xs" />}
            {need.number}
          </span>
        ))}
      </span>
    </>
  );
}

function sameAgents(a: readonly AgentLine[], b: readonly AgentLine[]): boolean {
  return a.length === b.length && a.every((line, index) => same(line, b[index]));
}

// same compares two plain values field by field, nested objects and arrays included.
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
 * StepNode is a step on the flow: a disc with its state, its number and title, the state in words
 * and, at its foot, what moves it: the agent at work, the commit, or the steps it comes after. A
 * button stretched over the whole node is its way for the keyboard, and the click of the pointer
 * lands on the node itself. A live update redraws only the nodes that changed.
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
  const agent = view.agents[0];
  const quiet = view.tone === "todo" || view.tone === "done";

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the node's stretched button is its keyboard way
    // biome-ignore lint/a11y/useKeyWithClickEvents: the node's stretched button is its keyboard way
    <div
      data-slot="step-node"
      data-tone={view.tone}
      {...(flash !== undefined ? { "data-flash": flash } : {})}
      style={{ left: placed.left, top: placed.top, width: placed.width, height: placed.height }}
      className={cn(
        "group situation-flash absolute flex flex-col overflow-hidden rounded-lg transition-[opacity,background-color,box-shadow] duration-(--duration-fast) ease-(--ease-standard)",
        CARDS[view.tone],
        openable && "cursor-pointer",
        openable && (quiet ? "hover:bg-surface-2" : "hover:bg-surface-2-hover"),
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
        className="pointer-events-none absolute inset-0 z-1 rounded-lg outline-none focus-visible:focus-ring"
        onFocus={onFocusNode}
      />

      <div className="flex min-h-0 flex-1 gap-(--space-2-5) px-(--space-3) pt-(--space-3)">
        <span
          className={cn(
            "flex size-(--size-control-sm) shrink-0 items-center justify-center rounded-full",
            DISCS[view.glyph] ?? OTHER_DISC,
          )}
        >
          {view.glyph === "done" ? (
            <Icon icon={ICONS.done} size="sm" className="text-state-close" />
          ) : (
            <StateGlyph state={view.glyph} />
          )}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-(--space-0-5)">
          <p
            className={cn(
              "line-clamp-2 text-(length:--text-ui) leading-(--leading-ui)",
              view.waiting ? "font-(--weight-name-waiting)" : "font-(--weight-name)",
              quiet ? "text-ink-2" : "text-ink-1",
            )}
            title={view.title}
          >
            <span className="mr-(--space-1-5) font-normal text-ink-4 tabular-nums">
              {view.number}
            </span>
            {view.title}
          </p>
          <div className="flex items-center gap-(--space-1-5) text-(length:--text-meta) leading-(--leading-meta)">
            <CutText
              text={view.word}
              className={cn(
                view.chip === null ? "shrink-0" : "min-w-0",
                view.tone === "done" ? "text-state-close" : WORDS[view.wordTone],
              )}
            />
            {view.detail !== "" && view.tone !== "done" && (
              <CutText text={`· ${view.detail}`} className="text-ink-4" />
            )}
            <span className="ml-auto flex shrink-0 items-center gap-(--space-1-5)">
              {view.chip !== null && (
                <TimeChip
                  tone={view.chip.tone}
                  time={view.chip.time}
                  longTime={view.chip.longTime}
                />
              )}
              {view.more !== null && (
                <Tooltip content={view.more.tooltip}>
                  <span className={cn(MICRO, "text-ink-3")}>{`+${view.more.count}`}</span>
                </Tooltip>
              )}
            </span>
          </div>
        </div>
      </div>

      <div
        className={cn(
          "flex h-(--size-control) shrink-0 items-center gap-(--space-1-5) px-(--space-3)",
          MICRO,
          quiet
            ? "shadow-[inset_0_var(--border)_0_var(--line-1)]"
            : "bg-surface-0 shadow-[inset_0_var(--border)_0_var(--line-1)]",
        )}
      >
        {view.tone === "done" ? (
          <>
            <Icon icon={ICONS.commit} size="xs" className="text-state-close" />
            <span className="shrink-0 font-mono text-ink-3">{view.detail}</span>
            <CutText text={view.subject} className="flex-1 text-ink-4" />
          </>
        ) : agent !== undefined ? (
          <AgentFoot line={agent} />
        ) : (
          <NeedsFoot needs={view.needs} />
        )}
        <button
          type="button"
          data-node-link=""
          tabIndex={tab}
          aria-label={`Step file of step ${view.number}`}
          className="relative z-2 ml-auto inline-flex size-(--size-control-xs) shrink-0 items-center justify-center rounded-sm text-ink-4 opacity-0 transition-opacity duration-(--duration-fast) group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-veil-hover hover:text-ink-2"
          onClick={onOpenFile}
        >
          <Icon icon={ICONS.file} size="sm" />
        </button>
      </div>
    </div>
  );
}, sameProps);
