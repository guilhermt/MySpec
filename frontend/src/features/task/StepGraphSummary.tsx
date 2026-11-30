import type { GraphSummary } from "@/features/task/step-graph-view";
import { cn } from "@/lib/utils";

export interface StepGraphSummaryProps {
  summary: GraphSummary;
}

/**
 * COLUMN is the conversation column, centered on a whole pixel, which the summary shares with the
 * request bar so the two line up.
 */
const COLUMN =
  "w-full max-w-(--measure-conversation) ml-[max(0px,round(down,calc((100%_-_var(--measure-conversation))/2),1px))]";

/** PARTS are the three steps of ink of the bar, in order: committed, running and waiting. */
const PARTS = [
  { key: "committed", color: "bg-line-3" },
  { key: "running", color: "bg-state-work" },
  { key: "waiting", color: "bg-line-2" },
] as const;

// SegmentBar draws the plan as three neutral parts. The bar is as wide as a whole number of
// pixels, at the right of the column, so its left edge is whole; each part but the last is a whole
// number of pixels of the width left after the gaps, and the last takes the rest.
function SegmentBar({ segments }: { segments: NonNullable<GraphSummary["segments"]> }) {
  const total = segments.committed + segments.running + segments.waiting;
  const parts = PARTS.filter((part) => segments[part.key] > 0);
  return (
    <div
      aria-hidden="true"
      className="ml-auto flex h-(--meter-h) w-[round(down,50%,1px)] shrink-0 gap-(--seg-gap)"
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

/**
 * StepGraphSummary is the strip above the graph: how far the plan is, in a line of text and a bar
 * of three neutral parts, or the title and the line of a plan that is done or has no steps.
 */
export function StepGraphSummary({ summary }: StepGraphSummaryProps) {
  return (
    <div className="shrink-0 px-(--space-6) py-(--space-3) shadow-[inset_0_calc(var(--border)*-1)_0_var(--line-1)]">
      <div className={COLUMN}>
        {summary.segments === null ? (
          <>
            <p className="text-(length:--text-ui) leading-(--leading-ui) font-semibold text-ink-1">
              {summary.text}
            </p>
            <p className="text-(length:--text-meta) leading-(--leading-meta) text-ink-3">
              {summary.body}
            </p>
          </>
        ) : (
          <div className="flex items-center gap-(--space-3)">
            <p className="min-w-0 text-(length:--text-meta) leading-(--leading-meta) text-ink-2 tabular-nums">
              {summary.text}
            </p>
            <SegmentBar segments={summary.segments} />
          </div>
        )}
      </div>
    </div>
  );
}
