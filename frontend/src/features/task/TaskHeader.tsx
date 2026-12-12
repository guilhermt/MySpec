import { ItemPause } from "@/components/ItemPause";
import { PanelGroup } from "@/components/system/AuxPanel";
import { Button } from "@/components/system/Button";
import { Icon } from "@/components/system/Icon";
import { ICONS } from "@/components/system/icons";
import type { PillView } from "@/components/system/Pill";
import { Stepper } from "@/components/system/Stepper";
import { Tooltip } from "@/components/system/Tooltip";
import { useNow } from "@/features/attention/useNow";
import { LocationHeader } from "@/features/navigation/LocationHeader";
import { independentReviewName } from "@/features/task/pr-status";
import { loadingSteps, stepperOf } from "@/features/task/stepper";
import { TaskMenu } from "@/features/task/TaskMenu";
import { pauseRefusal, pauseSessionOf } from "@/features/task/task-session";
import { hasStepGraph } from "@/lib/step-graph";
import { asTaskMode, asTaskStage, type TaskCard, type TaskSummary } from "@/lib/wails";
import { pauseTaskInPlace, resumeTaskInPlace } from "@/store/actions";
import { useAppStore, usePanel, useStepGraphOnScreen } from "@/store/app-store";

export interface TaskHeaderProps {
  /** task is null in the instant before the first snapshot that brings a new task. */
  task: TaskSummary | null;
}

/** LOADING_STEPS are the stages the loading stepper glows over: the Structured ones a new task starts with. */
const LOADING_STEPS = loadingSteps();

/** LOADING_PILL fills the pill of the loading stepper, which draws none. */
const LOADING_PILL: PillView = {
  name: "",
  position: "",
  qualifier: "",
  keepsQualifier: false,
  glyph: null,
  word: "",
  shimmer: false,
  paused: false,
  state: "",
};

/** STRUCTURED_PANELS are the panels of a Structured task, in their order, each with what it shows. */
const STRUCTURED_PANELS = [
  {
    id: "details",
    label: "Details",
    tooltip: "Steps, earlier conversations, reports and the facts of the task",
    icon: ICONS.details,
  },
  {
    id: "artifacts",
    label: "Artifacts",
    tooltip: "PRD, tech spec, step files and the pull request draft",
    icon: ICONS.file,
  },
] as const;

/** ONE_SHOT_PANELS are the panels of a One-Shot task, which has no steps nor PRD. */
const ONE_SHOT_PANELS = [
  {
    id: "details",
    label: "Details",
    tooltip: "Earlier conversations, reports and the facts of the task",
    icon: ICONS.details,
  },
  {
    id: "artifacts",
    label: "Artifacts",
    tooltip: "The One-Shot document and the pull request draft",
    icon: ICONS.file,
  },
] as const;

/** cardPanel is the panel of the card a task was created from, which only such a task has. */
function cardPanel(card: TaskCard) {
  return {
    id: "card",
    label: "Card",
    tooltip: `The card ${card.local ? `#${card.number}` : `${card.repository}#${card.number}`} on the board`,
    icon: ICONS.card,
  } as const;
}

/**
 * TaskHeader is the header of the place of a task: the title, the stepper, and on the right the
 * context meter, Pause or Resume, the panels and the ⋯. Before the first snapshot of a new task it
 * has the empty title and the loading stepper, and nothing on the right.
 */
export function TaskHeader({ task }: TaskHeaderProps) {
  const now = useNow(60_000, task !== null);
  const onGraph = useStepGraphOnScreen(task?.id ?? "");
  // With the step graph on screen no step is chosen, so the pill speaks of the whole stage.
  const chosen = useAppStore((state) =>
    task === null || onGraph ? undefined : state.openStep[task.id],
  );
  // The review of the review center over the pull request, which the pill names while the agent
  // review waits for it.
  const review = useAppStore((state) =>
    task?.pr == null || state.app === null ? "" : independentReviewName(state.app, task.pr),
  );
  if (task === null) {
    return (
      <LocationHeader
        hasStepper
        progress={
          <Stepper
            steps={LOADING_STEPS}
            pill={LOADING_PILL}
            label="Progress"
            tooltip={[LOADING_STEPS.map((step) => `○ ${step.name}`).join("  ")]}
            loading
          />
        }
      />
    );
  }
  const stepper = stepperOf(task, now, chosen, review);
  return (
    <LocationHeader
      hasStepper
      progress={
        <Stepper
          steps={stepper.steps}
          pill={stepper.pill}
          label={stepper.label}
          tooltip={stepper.tooltip}
        />
      }
    >
      <TaskTools task={task} now={now} />
    </LocationHeader>
  );
}

/** TaskTools is the right of the header of a task, in its order. */
function TaskTools({ task, now }: { task: TaskSummary; now: number }) {
  const panel = usePanel();
  const openPanel = useAppStore((state) => state.openPanel);
  const panels = asTaskMode(task.mode) === "one_shot" ? ONE_SHOT_PANELS : STRUCTURED_PANELS;
  const inImplementation = asTaskStage(task.stage) === "implementation";

  return (
    <>
      {hasStepGraph(task) && <StepGraphButton task={task} />}
      <ItemPause
        id={task.id}
        item="the task"
        session={pauseSessionOf(task)}
        refusal={(session) => pauseRefusal(task, session)}
        {...(inImplementation
          ? {
              onPause: () => pauseTaskInPlace(task.id),
              onResume: async () => (await resumeTaskInPlace(task.id)) || null,
            }
          : {})}
        running={task.running}
        now={now}
      />
      <PanelGroup
        panels={task.card === null ? panels : [...panels, cardPanel(task.card)]}
        open={panel}
        onOpenChange={openPanel}
      />
      <TaskMenu task={task} />
    </>
  );
}

/**
 * StepGraphButton goes between the step graph of the task and the conversation of its place: pressed
 * on the graph, where a click leads back. Narrow, it keeps only the icon, as the panels do.
 */
function StepGraphButton({ task }: { task: TaskSummary }) {
  const onGraph = useStepGraphOnScreen(task.id);
  const openStepGraph = useAppStore((state) => state.openStepGraph);
  const leaveStepGraph = useAppStore((state) => state.leaveStepGraph);
  return (
    <Tooltip
      content="Step graph"
      shortcut="Ctrl+G"
      sub={
        onGraph
          ? "Back to the conversation"
          : "The steps, their dependencies and what each one does"
      }
    >
      <Button
        variant="ghost"
        size="sm"
        pressed={onGraph}
        className="@max-[1440px]/main:w-(--size-control-sm) @max-[1440px]/main:px-0"
        onClick={() => (onGraph ? leaveStepGraph(task.id, null) : openStepGraph(task.id))}
      >
        <Icon icon={ICONS.stepGraph} />
        <span className="@max-[1440px]/main:sr-only">Steps</span>
      </Button>
    </Tooltip>
  );
}
