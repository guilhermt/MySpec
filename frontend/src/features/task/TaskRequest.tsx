import { useEffect, useState } from "react";
import { endedBy, hasSubagent } from "@/components/background-work";
import { StopBackgroundDialog } from "@/components/StopBackgroundDialog";
import { OtherConversationBar, RequestBar } from "@/components/system/RequestBar";
import { CleanAndStartDialog } from "@/features/task/CleanAndStartDialog";
import { DeleteTaskDialog } from "@/features/task/DeleteTaskDialog";
import { DiscardStepDialog } from "@/features/task/DiscardStepDialog";
import { cardFindings } from "@/features/task/pr-findings";
import type { TaskRequestAction, TaskRequestButton } from "@/features/task/request";
import { RequestButtons } from "@/features/task/request-buttons";
import { divergenceOf, editorStepOf } from "@/features/task/step-status";
import { useBornStatus } from "@/features/task/useBornStatus";
import { useFocusAfterApproveRest } from "@/features/task/useFocusAfterApproveRest";
import { useTaskRequest } from "@/features/task/useTaskRequest";
import { focusFindingToDecide, focusRequest } from "@/lib/focus";
import type { Step, TaskSummary } from "@/lib/wails";
import {
  adoptTask,
  applyPRFindings,
  approvePR,
  approveRestOfPRFindings,
  approveStep,
  askAgainTask,
  changeClonePath,
  checkAgainTask,
  closeTask,
  closeTaskInPlace,
  continueStage,
  discardDraft,
  openExternal,
  openInEditor,
  openPR,
  retry,
  retryPR,
  retryStep,
  reviewAgain,
} from "@/store/actions";
import {
  type PrDraft,
  type StepTab,
  useAppStore,
  useFlashing,
  usePrDraft,
  useScreenStep,
  useTranscript,
} from "@/store/app-store";

// run starts what a button of the bar does; the ones that ask first open their dialog instead.
function run(
  button: TaskRequestButton,
  task: TaskSummary,
  step: Step | null,
  edited: PrDraft | null,
): Promise<void> {
  const taskId = task.id;
  const pr = task.pr;
  // The step on screen is the one a step button acts on, and the conversation of the divergence the
  // one its buttons name.
  const stepNumber = step?.number ?? 0;
  const stage = divergenceOf(task, step)?.stage ?? "";
  switch (button.action) {
    case "openInEditor":
      return openInEditor(taskId, editorStepOf(task, step));
    case "approveStep":
      return approveStep(taskId, stepNumber);
    case "continue":
      return continueStage(taskId);
    case "approveDraft":
      // The draft sent is the one the user edited, or the agent's as it is on disk.
      return openPR(
        taskId,
        edited?.title ?? pr?.draft?.title ?? "",
        edited?.body ?? pr?.draft?.body ?? "",
      );
    case "discardDraft":
      return discardDraft(taskId);
    case "applyFindings":
      return applyPRFindings(taskId);
    case "approvePR":
      return approvePR(taskId);
    case "openPR":
      return pr === null ? Promise.resolve() : openExternal(pr.prUrl);
    case "closeTask":
      return closeTask(taskId);
    case "reviewAgain":
      return reviewAgain(taskId);
    case "retrySession":
      return retry(taskId, button.stage ?? "");
    case "retryStep":
      return retryStep(taskId, stepNumber);
    case "retryPR":
      return retryPR(taskId);
    case "changePath":
      return changeClonePath(task.repositoryId);
    case "checkAgain":
      return checkAgainTask(taskId, stage);
    case "askAgain":
      return askAgainTask(taskId, stage);
    case "adopt":
      return adoptTask(taskId, stage, button.choice ?? "");
    default:
      return Promise.resolve();
  }
}

export interface TaskRequestProps {
  task: TaskSummary;
  tab: StepTab;
  /**
   * fromGraph is the bar under the wide view of the Plan stage: its Show and Show problems leave the
   * view for the conversation, where what they lead to is.
   */
  fromGraph?: boolean;
}

// PENDING_FRAMES is how many frames the focus left pending waits for its target: the window of the
// conversation mounts its rows a commit after the first.
const PENDING_FRAMES = 30;

/**
 * usePendingRequestFocus takes the focus where the request asks it once the conversation of the
 * task, left the graph for, is ready, waiting a few frames for the pending card to mount.
 */
function usePendingRequestFocus(task: TaskSummary, active: boolean) {
  const pending = useAppStore((state) => state.pendingRequestFocus);
  const clearPendingRequestFocus = useAppStore((state) => state.clearPendingRequestFocus);
  const ready = useTranscript(task.id, task.stage)?.status === "ready";

  useEffect(() => {
    if (!active || pending === null || !ready) {
      return undefined;
    }
    let tries = 0;
    let frame = 0;
    const land = () => {
      tries += 1;
      if (!focusRequest(pending) && tries < PENDING_FRAMES) {
        frame = requestAnimationFrame(land);
        return;
      }
      clearPendingRequestFocus();
    };
    land();
    return () => cancelAnimationFrame(frame);
  }, [active, pending, ready, clearPendingRequestFocus]);
}

/** TaskRequest is the request bar of the task screen: what the step or the stage asks of the user. */
export function TaskRequest({ task, tab, fromGraph = false }: TaskRequestProps) {
  const [running, setRunning] = useState<TaskRequestAction | null>(null);
  const [runningChoice, setRunningChoice] = useState("");
  const [discarding, setDiscarding] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [closing, setClosing] = useState(false);
  const edited = usePrDraft(task.id);
  const flashing = useFlashing();
  const selectStepTab = useAppStore((state) => state.selectStepTab);
  const requestMarkerOpen = useAppStore((state) => state.requestMarkerOpen);
  const openSituation = useAppStore((state) => state.openSituation);
  const leaveGraphToRequest = useAppStore((state) => state.leaveGraphToRequest);
  const leaveStepGraph = useAppStore((state) => state.leaveStepGraph);
  usePendingRequestFocus(task, !fromGraph);
  const { request, other, otherStep } = useTaskRequest(task, tab);
  const step = useScreenStep(task.id);
  const situationId = request?.situationId ?? other?.situationId ?? otherStep?.situationId ?? null;
  const status = useBornStatus(
    situationId,
    request?.status ?? other?.status ?? otherStep?.status ?? "",
  );
  const goToStep =
    otherStep === null
      ? undefined
      : {
          note: otherStep.label,
          goLabel: otherStep.goLabel,
          goTooltip: `Show step ${otherStep.place.step}`,
          onGo: () => openSituation(task.id, otherStep.place),
        };

  const approveRest = useFocusAfterApproveRest(request);
  const ended = endedBy({ kind: "closeTask" }, task);

  if (request === null) {
    if (other === null) {
      // Only another step asks: its note leads the bar and Go to step N is the one way out.
      if (otherStep === null || goToStep === undefined) {
        return null;
      }
      return (
        <div className="shrink-0 px-(--space-6) pt-(--space-2)">
          <OtherConversationBar
            failed={otherStep.failed}
            label={otherStep.label}
            status={status}
            time={otherStep.time}
            goLabel={goToStep.goLabel}
            goTooltip={goToStep.goTooltip}
            onGo={goToStep.onGo}
            {...(flashing.has(otherStep.situationId)
              ? { flash: otherStep.failed ? "error" : "wait" }
              : {})}
          />
        </div>
      );
    }
    return (
      <div className="shrink-0 px-(--space-6) pt-(--space-2)">
        <OtherConversationBar
          failed={other.failed}
          label={other.label}
          status={status}
          {...(other.time !== undefined ? { time: other.time } : {})}
          goLabel={other.goLabel}
          goTooltip={`Show the ${other.goTab}'s conversation`}
          onGo={() => selectStepTab(task.id, other.slot, other.goTab)}
          {...(flashing.has(other.situationId) ? { flash: other.failed ? "error" : "wait" } : {})}
          {...(goToStep !== undefined ? { otherStep: goToStep } : {})}
        />
      </div>
    );
  }

  const press = async (button: TaskRequestButton) => {
    switch (button.action) {
      case "discardStep":
        setDiscarding(true);
        return;
      case "deleteTask":
        setDeleting(true);
        return;
      case "cleanAndStart":
        setCleaning(true);
        return;
      case "closeTask":
        // A subagent that runs in the pull request does not resume: closing asks first.
        if (hasSubagent(ended)) {
          setClosing(true);
          return;
        }
        break;
      case "show":
        if (fromGraph) {
          leaveGraphToRequest(task.id, request.focus);
        } else {
          focusRequest(request.focus);
        }
        return;
      case "showProblems":
        if (fromGraph) {
          leaveStepGraph(task.id, null);
        }
        requestMarkerOpen(task.id, "plan_invalid");
        return;
      case "nextToDecide":
        focusFindingToDecide(cardFindings(task), 1);
        return;
    }
    setRunning(button.action);
    setRunningChoice(button.choice ?? "");
    try {
      const pass = task.pr?.currentPass;
      if (button.action === "approveRest" && pass !== undefined) {
        await approveRest(() => approveRestOfPRFindings(task.id, pass));
      } else {
        await run(button, task, step, edited);
      }
    } finally {
      setRunning(null);
    }
  };

  const flash =
    request.situationId !== null && flashing.has(request.situationId)
      ? request.glyph === "error"
        ? "error"
        : "wait"
      : undefined;

  return (
    <div className="shrink-0 px-(--space-6) pt-(--space-2)">
      <RequestBar
        form={request.form}
        glyph={request.glyph}
        label={request.label}
        status={status}
        {...(request.place !== undefined ? { place: request.place } : {})}
        {...(request.time !== undefined ? { time: request.time } : {})}
        {...(request.progress !== undefined ? { progress: request.progress } : {})}
        {...(request.progressTooltip !== undefined
          ? { progressTooltip: request.progressTooltip }
          : {})}
        {...(flash !== undefined ? { flash } : {})}
        {...(goToStep !== undefined ? { otherStep: goToStep } : {})}
        actions={RequestButtons({
          buttons: request.actions,
          running,
          runningChoice,
          onPress: (button) => void press(button),
        })}
      />
      {step !== null && (
        <>
          <DiscardStepDialog
            task={task}
            step={step}
            open={discarding}
            onOpenChange={setDiscarding}
          />
          <CleanAndStartDialog task={task} step={step} open={cleaning} onOpenChange={setCleaning} />
        </>
      )}
      <DeleteTaskDialog task={task} open={deleting} onOpenChange={setDeleting} />
      <StopBackgroundDialog
        open={closing}
        onOpenChange={setClosing}
        verb="close"
        itemId={task.id}
        sessions={ended}
        onConfirm={() => closeTaskInPlace(task.id)}
      />
    </div>
  );
}
