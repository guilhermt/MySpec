import { Button } from "@/components/system/Button";
import { RequestBar } from "@/components/system/RequestBar";
import { Tooltip } from "@/components/system/Tooltip";
import { graphRequestOf } from "@/features/task/step-graph-view";
import { useBornStatus } from "@/features/task/useBornStatus";
import type { TaskSummary } from "@/lib/wails";
import { useAppStore, useFlashing } from "@/store/app-store";

export interface StepGraphRequestProps {
  task: TaskSummary;
  now: number;
}

/**
 * StepGraphRequest is the request bar of the step graph: the most severe situation of any step, or
 * the pause. It resolves nothing; Go to step N is its one action, and the conversation of the step
 * is where the situation is answered.
 */
export function StepGraphRequest({ task, now }: StepGraphRequestProps) {
  const request = graphRequestOf(task, now);
  const flashing = useFlashing();
  const openSituation = useAppStore((state) => state.openSituation);
  const openStepConversation = useAppStore((state) => state.openStepConversation);
  const setGraphFocus = useAppStore((state) => state.setGraphFocus);
  const born = useBornStatus(
    request?.kind === "situation" ? request.situationId : null,
    request?.label ?? "",
  );
  if (request === null) {
    return null;
  }
  // A pause is said as it is; a situation only when it is born with the screen open.
  const status = request.kind === "paused" ? request.label : born;

  const go = (
    <Tooltip content={`Show step ${request.step}`}>
      <Button
        variant="primary"
        size="sm"
        onClick={() => {
          setGraphFocus(task.id, request.step);
          if (request.kind === "situation") {
            openSituation(task.id, request.place);
          } else {
            openStepConversation(task.id, request.step, null, "title");
          }
        }}
      >
        {`Go to step ${request.step}`}
      </Button>
    </Tooltip>
  );

  return (
    <div className="shrink-0 px-(--space-6) pt-(--space-2) pb-(--space-3)">
      {request.kind === "situation" ? (
        <RequestBar
          form={request.failed ? "error" : "tinted"}
          glyph={request.failed ? "error" : "wait"}
          label={request.label}
          time={{ ...request.time, tone: request.failed ? "error" : "wait" }}
          status={status}
          actions={go}
          {...(flashing.has(request.situationId)
            ? { flash: request.failed ? ("error" as const) : ("wait" as const) }
            : {})}
        />
      ) : (
        <RequestBar
          form="quiet"
          glyph="paused"
          label={request.label}
          status={status}
          actions={go}
        />
      )}
    </div>
  );
}
