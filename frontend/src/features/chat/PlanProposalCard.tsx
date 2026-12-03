import { type ReactNode, useState } from "react";
import { IconButton } from "@/components/system/IconButton";
import { ICONS } from "@/components/system/icons";
import { ScrollArea } from "@/components/system/ScrollArea";
import { Spinner } from "@/components/system/Spinner";
import { CodeFrame } from "@/features/chat/CodeFrame";
import { PlanFlow } from "@/features/task/PlanFlow";
import { planSummaryOf, proposalSteps } from "@/features/task/plan-flow";
import { useFlowFade } from "@/features/task/useFlowFade";
import { hasStepGraph } from "@/lib/step-graph";
import { cn } from "@/lib/utils";
import { asTaskStage, type PlanProposal } from "@/lib/wails";
import { useAppStore, useTask } from "@/store/app-store";

export interface PlanProposalCardProps {
  taskId: string;
  /** source is the body of the block, without its fences. */
  source: string;
  /** closed is false while the block still streams. */
  closed: boolean;
  /** proposals are those the Go read of the text; complete says the text is final. */
  proposals: readonly PlanProposal[];
  complete: boolean;
  /** occurrence is how many blocks with the same source come before this one in the text. */
  occurrence: number;
}

// SourceText is the text of the block, what the card shows while it is drawn and when it is illegible.
function SourceText({ source }: { source: string }) {
  return (
    <pre className="m-0 overflow-x-auto px-(--space-3) pt-(--space-2) pb-(--space-3) font-mono text-(length:--text-code) leading-(--leading-code) text-ink-1">
      {source}
    </pre>
  );
}

// Frame is the sunken frame of a legible card: its header over a rule, and the body.
function Frame({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <div
      data-slot="plan-proposal"
      className="flex flex-col overflow-hidden rounded-lg bg-surface-0 shadow-[inset_0_0_0_var(--border)_var(--line-1)]"
    >
      <div className="flex h-(--size-control) items-center gap-(--space-2) px-(--space-3) shadow-[inset_0_calc(var(--border)*-1)_0_var(--line-1)]">
        {header}
      </div>
      {children}
    </div>
  );
}

/**
 * PlanProposalCard is a myspec-plan block of the plan conversation: the flow of the proposal the Go
 * read of it, with its number, its summary and the way to the wide view; its text while it is drawn
 * and, with the reason, when it is illegible.
 */
export function PlanProposalCard({
  taskId,
  source,
  closed,
  proposals,
  occurrence,
}: PlanProposalCardProps) {
  const match = proposals.filter((proposal) => proposal.source === source)[occurrence];

  if (closed && match !== undefined && match.problem === "") {
    return <LegibleCard taskId={taskId} proposal={match} />;
  }
  const drawing = !closed || match === undefined;
  // While it is drawn and when it is illegible, the card is the frame of a code block with its text,
  // as a diagram is.
  return (
    <div data-slot="plan-proposal">
      <CodeFrame
        language="myspec-plan"
        copyText={source}
        status={
          drawing && (
            <span className="flex items-center gap-(--space-1-5)">
              <Spinner />
              Drawing the plan…
            </span>
          )
        }
      >
        {!drawing && (
          <p className="m-0 px-(--space-3) pt-(--space-2) text-(length:--text-meta) leading-(--leading-meta) text-state-error">
            Couldn't draw the plan: {match.problem}
          </p>
        )}
        <SourceText source={source} />
      </CodeFrame>
    </div>
  );
}

// LegibleCard is the card of a proposal that reads: the header and the flow.
function LegibleCard({ taskId, proposal }: { taskId: string; proposal: PlanProposal }) {
  const task = useTask(taskId);
  const openStepGraph = useAppStore((state) => state.openStepGraph);
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  const fade = useFlowFade(viewport);
  const steps = proposalSteps(proposal);
  const n = proposal.number;
  const canOpen = task !== null && hasStepGraph(task) && asTaskStage(task.stage) === "plan";

  return (
    <Frame
      header={
        <>
          <span className="flex min-w-0 items-baseline gap-(--space-1)">
            <span className="text-(length:--text-ui) leading-(--leading-ui) font-medium text-ink-1">
              Proposal {n}
            </span>
            <span className="text-(length:--text-meta) leading-(--leading-meta) text-ink-3 tabular-nums">
              · {planSummaryOf(steps, "step")}
            </span>
          </span>
          {canOpen && (
            <IconButton
              className="ml-auto"
              label={`Open Proposal ${n} in the Steps view`}
              icon={ICONS.stepGraph}
              size="xs"
              onClick={() => openStepGraph(taskId, n)}
            />
          )}
        </>
      }
    >
      <ScrollArea
        orientation="both"
        viewportRef={setViewport}
        viewportClassName={cn("[&>div]:flex", fade)}
      >
        <PlanFlow
          steps={steps}
          viewport={viewport}
          label="Proposed steps and their dependencies"
          arrival={false}
        />
      </ScrollArea>
    </Frame>
  );
}
