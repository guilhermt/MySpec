import type { DeletionLine, DeletionPreviewProps } from "@/components/system/DeletionPreview";
import { ICONS } from "@/components/system/icons";
import { taskSessions } from "@/features/sidebar/sessions";
import { displayPath, displayPaths } from "@/lib/paths";
import { counted, listed, lowerFirst } from "@/lib/situations";
import {
  asTaskMode,
  asTaskStage,
  type DeletePreview,
  type Step,
  type TaskSummary,
} from "@/lib/wails";

/** stepTurns is the roles of a step whose turn runs, with the step named when more than one is active. */
function stepTurns(task: TaskSummary): string[] {
  const steps = task.steps ?? [];
  const active = task.activeSteps ?? [];
  const several = active.length > 1;
  return steps.flatMap((step) => {
    const suffix = several ? ` of step ${step.number}` : "";
    return [
      step.implementer?.turnRunning ? `implementer${suffix}` : "",
      step.reviewer?.turnRunning ? `reviewer${suffix}` : "",
    ].filter((role) => role !== "");
  });
}

/**
 * uncommittedFiles is how many uncommitted files the deletion of a task would lose: the worktree of
 * the task and the places of its steps together.
 */
export function uncommittedFiles(preview: DeletePreview): number {
  const own = preview.worktree?.dirty ? preview.worktree.files : 0;
  return (preview.steps ?? []).reduce((sum, place) => sum + place.files, own);
}

/** unreadPlaces reports whether git could not read the place of some step. */
export function unreadPlaces(preview: DeletePreview): boolean {
  return (preview.steps ?? []).some((place) => place.error !== "");
}

/** PreviewReading is the reading of what a deletion destroys: under way, done or failed. */
export type PreviewReading =
  | { kind: "reading" }
  | { kind: "ready"; preview: DeletePreview }
  | { kind: "failed"; error: string };

/** interruptedSessions are the conversations of the task with a turn running, by the role that speaks in them. */
export function interruptedSessions(task: TaskSummary): string[] {
  if (asTaskStage(task.stage) === "implementation") {
    return stepTurns(task);
  }
  return taskSessions(task)
    .filter((session) => session.working)
    .map((session) => lowerFirst(session.role));
}

/** interruptedSentence says that the answer a role is writing is lost. */
export function interruptedSentence(role: string): string {
  return `The ${role}'s answer in progress is interrupted.`;
}

// worktreeLines is the line of the worktree: removed, with the uncommitted files git counted in
// every place it could read, or unreadable, with what git said, in place of the count it couldn't
// make. The places of the steps git read keep their line when the worktree of the task is unread.
function worktreeLines(preview: DeletePreview): DeletionLine[] {
  const worktree = preview.worktree;
  const places = preview.steps ?? [];
  const unread: DeletionLine[] = places
    .filter((place) => place.error !== "")
    .map((place) => ({
      icon: "blocked",
      text: `Couldn't read the worktree of step ${place.step}`,
      detail: `${displayPaths(place.error)}. Deleting still removes it.`,
    }));
  const readable = places.filter((place) => place.error === "");
  const files = uncommittedFiles(preview);
  const tag = files > 0 ? { tag: counted(files, "uncommitted file") } : {};
  const steps = `step${readable.length === 1 ? "" : "s"} ${listed(readable.map((place) => String(place.step)))}`;
  const ownRead = worktree !== null && worktree.error === "";
  const lines: DeletionLine[] = [];
  if (ownRead) {
    lines.push({
      icon: ICONS.folder,
      text:
        readable.length === 0
          ? "The worktree is removed"
          : `The worktree and the worktree${readable.length === 1 ? "" : "s"} of ${steps} are removed`,
      ...tag,
      detail: displayPath(worktree.path),
      detailMono: true,
    });
  } else {
    if (worktree !== null) {
      lines.push({
        icon: "blocked",
        text: "Couldn't read the worktree",
        detail: `${displayPaths(worktree.error)}. Deleting still removes it.`,
      });
    }
    if (readable.length > 0) {
      lines.push({
        icon: ICONS.folder,
        text: `The worktree${readable.length === 1 ? "" : "s"} of ${steps} ${readable.length === 1 ? "is" : "are"} removed`,
        ...tag,
      });
    }
  }
  return [...lines, ...unread];
}

function branchLine(preview: DeletePreview): DeletionLine[] {
  const branch = preview.branch;
  if (branch === null) {
    return [];
  }
  const line: DeletionLine = {
    icon: ICONS.branch,
    text: "The branch",
    mono: branch.name,
    after: " is deleted",
  };
  if (branch.error !== "") {
    line.detail = `Couldn't tell if it's merged: ${displayPaths(branch.error)}`;
  } else if (!branch.merged) {
    line.tag = branch.ahead > 0 ? `not merged · ${counted(branch.ahead, "commit")}` : "not merged";
  }
  return [line];
}

function pullRequestLine(preview: DeletePreview): DeletionLine[] {
  const pr = preview.pr;
  if (pr === null) {
    return [];
  }
  if (pr.state === "open") {
    return [
      {
        icon: ICONS.pullRequest,
        text: `PR #${pr.number} stays open on GitHub`,
        detail: "Close it there if you don't need it.",
        link: { label: `Open #${pr.number}`, href: pr.url },
      },
    ];
  }
  if (pr.state === "merged") {
    return [
      {
        icon: ICONS.merge,
        text: `PR #${pr.number} is merged`,
        detail: "Nothing changes on GitHub.",
      },
    ];
  }
  return [];
}

/** deletionLines are the lines of the preview of a task's deletion, in the order the dialog lists them. */
export function deletionLines(
  task: TaskSummary,
  reading: PreviewReading,
): DeletionPreviewProps["state"] {
  if (reading.kind === "reading") {
    return { kind: "reading" };
  }
  if (reading.kind === "failed") {
    return {
      kind: "lines",
      lines: [
        {
          icon: "blocked",
          text: "Couldn't read the worktree and the branch",
          detail: `${displayPaths(reading.error)}. Deleting still removes them.`,
        },
      ],
    };
  }
  const running: DeletionLine[] = interruptedSessions(task).map((role) => ({
    icon: "run",
    text: interruptedSentence(role).replace(/\.$/, ""),
  }));
  return {
    kind: "lines",
    lines: [
      ...running,
      ...worktreeLines(reading.preview),
      ...branchLine(reading.preview),
      ...pullRequestLine(reading.preview),
    ],
  };
}

/** DiscardStepTexts are the words of the Discard step dialog, from what the step has and what the worktree holds. */
export interface DiscardStepTexts {
  title: string;
  body: string;
  confirm: string;
  /** checkboxDescription says what the Also clean the worktree box does, checked or not. */
  checkboxDescription: string;
  /** readError is why the uncommitted files could not be counted, null when they could or are being read. */
  readError: string | null;
}

// stepFiles is how many uncommitted files the place of a step holds, null when it can't be told: the
// place has no reading, or git couldn't read it. A step with no place of its own, from before
// the places, holds what the worktree of the task holds.
function stepFiles(preview: DeletePreview, step: Step): number | null {
  const place = (preview.steps ?? []).find((each) => each.step === step.number);
  if (place !== undefined) {
    return place.error === "" ? place.files : null;
  }
  const worktree = preview.worktree;
  if (worktree?.error !== undefined && worktree.error !== "") {
    return null;
  }
  return worktree?.dirty ? worktree.files : 0;
}

/** checkboxDescription says what the Also clean the worktree box does, checked or not, from what the worktree of the step holds. */
export function checkboxDescription(reading: PreviewReading, clean: boolean, step: Step): string {
  const files = reading.kind === "ready" ? stepFiles(reading.preview, step) : null;
  if (files !== null) {
    if (files === 0) {
      return "The worktree has no uncommitted changes.";
    }
    const which = files === 1 ? "uncommitted file" : `${files} uncommitted files`;
    return clean
      ? `Discards the ${which} in the worktree.`
      : `The ${which} ${files === 1 ? "stays" : "stay"}, and the step starts blocked until the worktree is clean.`;
  }
  return clean
    ? "Discards every uncommitted change in the worktree."
    : "Uncommitted changes stay, and the step starts blocked until the worktree is clean.";
}

/** discardStepTexts are the title, the body, the confirmation and the worktree line of the Discard step dialog. */
export function discardStepTexts(
  task: TaskSummary,
  step: Step,
  reading: PreviewReading,
  clean: boolean,
): DiscardStepTexts {
  const oneShot = asTaskMode(task.mode) === "one_shot";
  const subject = oneShot ? "the implementation" : `step ${step.number}`;
  const reports = (step.reports ?? []).length;
  const reviewed = step.reviewer !== null || reports > 0;
  const restart = `${oneShot ? "The implementation" : "The step"} starts again from scratch right away.`;
  let body = `This ends the session and deletes the conversation of ${subject}. ${restart}`;
  if (reviewed) {
    const agentReview =
      reports === 0
        ? ""
        : `, with the ${reports === 1 ? "report" : `${reports} reports`} of the agent review`;
    body = `This ends the sessions and deletes the conversations of ${subject} and of its reviewer${agentReview}. ${restart}`;
  }
  return {
    title: `Discard ${subject} and start over?`,
    body,
    confirm: oneShot ? "Discard the implementation" : "Discard step",
    checkboxDescription: checkboxDescription(reading, clean, step),
    readError:
      reading.kind === "failed"
        ? `Couldn't count the uncommitted files: ${displayPaths(reading.error)}`
        : null,
  };
}
