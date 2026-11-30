import type { ReactNode } from "react";
import { Icon } from "@/components/system/Icon";
import { ICONS } from "@/components/system/icons";
import { StateGlyph } from "@/components/system/StateGlyph";
import type { GraphSummary } from "@/features/task/step-graph-view";
import { cn } from "@/lib/utils";

export interface StepGraphSummaryProps {
  summary: GraphSummary;
}

// partsOf are the three parts of the bar, in order: committed, active and not started. The active
// part is neutral while the task is paused.
const partsOf = (paused: boolean) =>
  [
    { key: "committed", color: "bg-state-close" },
    { key: "active", color: paused ? "bg-line-3" : "bg-state-run" },
    { key: "notStarted", color: "bg-line-2" },
  ] as const;

// SegmentBar draws the plan as three parts. The bar is as wide as a whole number of
// pixels, at the right of the column, so its left edge is whole; each part but the last is a whole
// number of pixels of the width left after the gaps, and the last takes the rest.
function SegmentBar({
  segments,
  paused,
}: {
  segments: NonNullable<GraphSummary["segments"]>;
  paused: boolean;
}) {
  const total = segments.committed + segments.active + segments.notStarted;
  const parts = partsOf(paused).filter((part) => segments[part.key] > 0);
  return (
    <div
      aria-hidden="true"
      className="ml-auto flex h-(--meter-h) max-w-80 min-w-0 flex-1 gap-(--seg-gap)"
    >
      {parts.map((part, index) => {
        const last = index === parts.length - 1;
        return (
          <span
            key={part.key}
            data-part={part.key}
            className={cn(
              "h-full",
              part.color,
              index === 0 && "rounded-l-(--radius-pill)",
              last && "rounded-r-(--radius-pill)",
              last && "flex-1",
            )}
            {...(last
              ? {}
              : {
                  style: {
                    width: `round(down, calc((100% - var(--seg-gap) * ${parts.length - 1}) * ${segments[part.key]} / ${total}), 1px)`,
                  },
                })}
          />
        );
      })}
    </div>
  );
}

// Item is one entry of the legend: the glyph of the state and what it counts.
function Item({ children, className }: { children: ReactNode; className?: string }) {
  return <li className={cn("flex items-center gap-(--space-1-5)", className)}>{children}</li>;
}

/**
 * StepGraphSummary is the strip above the flow: how far the plan is, a legend of what the steps are
 * doing in the glyphs of the nodes, and the bar of the plan; or the title and the line of a plan
 * that is done or has no steps.
 */
export function StepGraphSummary({ summary }: StepGraphSummaryProps) {
  const { counts, segments } = summary;
  return (
    <div className="shrink-0 px-(--space-8) py-(--space-3) shadow-[inset_0_calc(var(--border)*-1)_0_var(--line-1)]">
      {counts === null || segments === null ? (
        <>
          <p className="text-(length:--text-ui) leading-(--leading-ui) font-semibold text-ink-1">
            {summary.title}
          </p>
          <p className="text-(length:--text-meta) leading-(--leading-meta) text-ink-3">
            {summary.body}
          </p>
        </>
      ) : (
        <div className="flex items-center gap-(--space-6)">
          <p className="flex shrink-0 items-center gap-(--space-1-5) text-(length:--text-ui) leading-(--leading-ui) font-semibold text-ink-1 tabular-nums">
            <Icon icon={ICONS.done} size="sm" className="text-state-close" />
            {summary.title}
          </p>
          <ul className="flex shrink-0 items-center gap-(--space-4) text-(length:--text-meta) leading-(--leading-meta) text-ink-3 tabular-nums">
            {counts.running > 0 && (
              <Item>
                {counts.paused ? (
                  <StateGlyph state="paused" />
                ) : (
                  <span className="size-(--glyph) rounded-full bg-state-run" />
                )}
                {counts.running} {counts.paused ? "paused" : "running"}
              </Item>
            )}
            {counts.forYou > 0 && (
              <Item className="font-medium text-state-wait">
                <StateGlyph state="wait" />
                {counts.forYou} {counts.forYou === 1 ? "waits" : "wait"} for you
              </Item>
            )}
            {counts.errors > 0 && (
              <Item className="font-medium text-state-error">
                <StateGlyph state="error" />
                {counts.errors} {counts.errors === 1 ? "error" : "errors"}
              </Item>
            )}
            {counts.notStarted > 0 && (
              <Item>
                <StateGlyph state="todo" />
                {counts.notStarted} not started
              </Item>
            )}
          </ul>
          <SegmentBar segments={segments} paused={counts.paused} />
        </div>
      )}
    </div>
  );
}
