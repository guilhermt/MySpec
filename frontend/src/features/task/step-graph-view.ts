// The presentation of the step graph: pure functions from the DTOs and the clock to the models the
// components draw, with no React. The node says the state of a step the way the tree row does, with
// the words of the stepper and of the request bar, so the app has one way to tell each thing.

import type { GlyphState } from "@/components/system/StateGlyph";
import { shortAction } from "@/features/chat/actions";
import { activityOf } from "@/features/chat/session";
import { committedTexts } from "@/features/task/place";
import { otherStepWaitingOf, pausedRequestOf } from "@/features/task/request";
import type { GraphStep } from "@/features/task/step-graph";
import {
  activeStepsOf,
  hasStepSession,
  STEP_BLOCK_WORDS,
  stepPhaseLabel,
  stepStage,
  stepStatusLabel,
} from "@/features/task/step-status";
import { isPaused } from "@/features/task/task-session";
import {
  compactWait,
  compareSituations,
  counted,
  forWait,
  GROUP_WORDS,
  listed,
  situationLabel,
  spokenWait,
} from "@/lib/situations";
import type { AgentSession, Place, Situation, Step, TaskSummary } from "@/lib/wails";
import {
  asPlaceKind,
  asSessionStatus,
  asSituationForm,
  asSituationGroup,
  asSituationKind,
  asStepStatus,
  asTaskStage,
} from "@/lib/wails";

/** NodeGlyph is the glyph of a node: a state glyph, or the check of a committed step. */
export type NodeGlyph = GlyphState | "done";

/** AgentLine is a line of a node for an agent that works: the action or the activity, and its clock. */
export interface AgentLine {
  role: "Implementer" | "Reviewer";
  /** text is the action, verb first, in its short form, or the word of the activity. */
  text: string;
  /** full is the action in its long form, for the tooltip and the accessible name. */
  full: string;
  /** mono is true for an action, which is monospaced; the word of the activity is not. */
  mono: boolean;
  /** clock is compactWait of the turn. */
  clock: string;
  /** clockTooltip is "Agent working on this turn for 2 minutes". */
  clockTooltip: string;
  /** spoken is "Implementer working for 2 minutes: Edit internal/flow/graph.go". */
  spoken: string;
}

/** NodeOpen is where a node, or one of its links, leads. */
export type NodeOpen =
  /** conversation is the conversation of the step or its place, on the tab of today's rule. */
  | { kind: "conversation" }
  /** earlier is the conversation of a committed step, read-only. */
  | { kind: "earlier"; stage: string }
  /** none is a step that has not started. */
  | { kind: "none" };

/** StepNodeView is everything a node draws. */
export interface StepNodeView {
  number: number;
  title: string;
  /** tone is the surface of the node. */
  tone: "todo" | "active" | "wait" | "error" | "done";
  glyph: NodeGlyph;
  word: string;
  wordTone: "neutral" | "wait" | "error";
  /** detail goes after " · " in --ink-3: the SHA, the reason, the files. */
  detail: string;
  /** detailMono is true for the SHA. */
  detailMono: boolean;
  /** waiting is a situation waiting for the user: the title goes in the heavier weight. */
  waiting: boolean;
  /** running is true while an agent of the step works: the glyph is the spinner. */
  running: boolean;
  /** needs are the dependencies the plan declares, ascending, each with whether it is committed. */
  needs: { number: number; done: boolean }[];
  /** subject is the subject of the commit of a committed step; "" for the others. */
  subject: string;
  chip: { tone: "wait" | "error"; time: string; longTime: string } | null;
  /** more is the count of the other situations of the step, with the list for the tooltip. */
  more: { count: number; tooltip: string } | null;
  /** agents are the agents working in the step, the implementer first. */
  agents: AgentLine[];
  open: NodeOpen;
  /** file is the artifact of the step: "steps/<file>". */
  file: string;
  situationIds: string[];
  /** label is the accessible name, the whole sentence. */
  label: string;
}

// stepSituationsOf are the situations of the conversations of a step, the most severe first.
function stepSituationsOf(task: TaskSummary, number: number): Situation[] {
  return (task.situations ?? [])
    .filter((situation) => {
      const kind = asPlaceKind(situation.place.kind);
      return (kind === "step" || kind === "step_review") && situation.place.step === number;
    })
    .sort(compareSituations);
}

const CONVERSATION_WORDS = {
  session_error: "Session error",
  permission: "Permission",
  question: "Question",
  reply: "Reply",
} as const;

// roleOf is who talks in the conversation a situation is in.
const roleOf = (place: Place): "Implementer" | "Reviewer" =>
  asPlaceKind(place.kind) === "step_review" ? "Reviewer" : "Implementer";

// nodeTextOf is what a situation says on the node of its step: short, without `Step N/M`.
function nodeTextOf(step: Step, situation: Situation): string {
  const kind = asSituationKind(situation.kind);
  switch (kind) {
    case "session_error":
    case "permission":
    case "question":
    case "reply":
      return `${CONVERSATION_WORDS[kind]} · ${roleOf(situation.place)}`;
    case "step_blocked": {
      const reason = step.block?.reason;
      return reason === undefined ? "Blocked" : `Blocked · ${STEP_BLOCK_WORDS[reason] ?? reason}`;
    }
    case "worktree_unreadable":
      return "Can't read worktree";
    case "step_review": {
      const form = asSituationForm(situation.form);
      if (form === "approve") {
        return "Approve";
      }
      return form === "staged" ? `Review · ${situation.percent}% staged` : "Review";
    }
    case "step_empty":
      return "No changes";
    case "divergence":
      return `Not as expected · ${roleOf(situation.place)}`;
    default:
      return situationLabel(situation);
  }
}

/** Standing is the state of a step without a situation. */
interface Standing {
  tone: StepNodeView["tone"];
  glyph: NodeGlyph;
  word: string;
  detail: string;
  detailMono: boolean;
}

// sessionWorking tells whether a session, the implementer's or the reviewer's, is in a turn.
const sessionWorking = (session: AgentSession | null): boolean =>
  session !== null && asSessionStatus(session.sessionStatus) === "working";

// activeStanding is what a step that started and is not committed says, the way the rules 7 to 14 give it.
function activeStanding(step: Step): Pick<Standing, "glyph" | "word" | "detail"> {
  const status = asStepStatus(step.status);
  const work = (word: string, detail = "") => ({ glyph: "work" as const, word, detail });
  switch (status) {
    case "preparing":
      return work(stepPhaseLabel(step.phase));
    case "blocked":
      return {
        glyph: "blocked",
        word: "Blocked",
        detail: STEP_BLOCK_WORDS[step.block?.reason ?? ""] ?? "",
      };
    case "resolving_conflict": {
      const files = (step.conflicts ?? []).length;
      return work("Resolving conflict", files === 0 ? "" : counted(files, "file"));
    }
    case "committing":
      return work("Committing");
    case "agent_review":
      return work(`Agent review · pass ${step.reviewPass}`);
    case "addressing_review":
      return work(`Addressing review · round ${step.reviewRound}`);
    case "implementing": {
      const session = step.implementer;
      if (session !== null && asSessionStatus(session.sessionStatus) === "error") {
        return { glyph: "idle", word: "Session stopped", detail: "" };
      }
      return {
        glyph: sessionWorking(session) ? "work" : "idle",
        word: "Implementing",
        detail: "",
      };
    }
    default:
      return { glyph: "idle", word: stepStatusLabel(step), detail: "" };
  }
}

// standingOf is the first rule of the table that holds for a step without a situation.
function standingOf(task: TaskSummary, step: Step, waitsFor: readonly number[]): Standing {
  const plain = { detail: "", detailMono: false };
  const status = asStepStatus(step.status);
  if (status === "done") {
    return {
      tone: "done",
      glyph: "done",
      word: "Committed",
      detail: step.commitSha.slice(0, 7),
      detailMono: true,
    };
  }
  const paused = isPaused(task);
  if (status === "not_started") {
    if (waitsFor.length > 0) {
      return { tone: "todo", glyph: "todo", word: "Not started", ...plain };
    }
    return paused
      ? {
          tone: "todo",
          glyph: "paused",
          word: "Paused",
          detail: "Ready to start",
          detailMono: false,
        }
      : { tone: "active", glyph: "work", word: "Starting…", ...plain };
  }
  const active = activeStanding(step);
  if (paused) {
    return {
      tone: "active",
      glyph: "paused",
      word: "Paused",
      detail: active.word,
      detailMono: false,
    };
  }
  return { tone: "active", ...active, detailMono: false };
}

// agentLine is the line of an agent that works, null when it does not.
function agentLine(
  role: AgentLine["role"],
  session: AgentSession | null,
  now: number,
): AgentLine | null {
  if (session === null || !sessionWorking(session)) {
    return null;
  }
  const acting = session.actionLabel !== "";
  const full = acting ? `${session.actionLabel} ${session.actionTarget}` : activityOf(session).row;
  return {
    role,
    text: acting
      ? `${session.actionLabel} ${shortAction(session.actionLabel, session.actionTarget)}`
      : full,
    full,
    mono: acting,
    clock: compactWait(session.turnStartedAt, now),
    clockTooltip: `Agent working on this turn for ${forWait(session.turnStartedAt, now)}`,
    spoken: `${role} working for ${forWait(session.turnStartedAt, now)}: ${full}`,
  };
}

/** stepsNamed is numbers as the name says them: "step 2", "steps 2 and 3". */
export const stepsNamed = (numbers: readonly number[]): string =>
  `${numbers.length === 1 ? "step" : "steps"} ${listed(numbers.map(String))}`;

/**
 * stepNodeOf is what the node of a step draws: its state, the agents that work, where it leads and
 * its accessible name. steps is the plan, for the steps that wait for this one.
 */
export function stepNodeOf(
  task: TaskSummary,
  step: Step,
  steps: readonly GraphStep[],
  now: number,
): StepNodeView {
  const number = step.number;
  const all = task.steps ?? [];
  const dependsOn = step.dependsOn ?? [];
  const isDone = (n: number) => all.find((other) => other.number === n)?.status === "done";
  const waitsFor = dependsOn.filter((n) => !isDone(n));
  const situations = stepSituationsOf(task, number);
  const [main, ...others] = situations;
  const status = asStepStatus(step.status);

  let view: Pick<
    StepNodeView,
    "tone" | "glyph" | "word" | "wordTone" | "detail" | "detailMono" | "chip" | "more"
  >;
  if (main === undefined) {
    view = {
      ...standingOf(task, step, waitsFor),
      wordTone: "neutral",
      chip: null,
      more: null,
    };
  } else {
    const error = asSituationGroup(main.group) === "error";
    const tone = error ? "error" : "wait";
    view = {
      tone,
      glyph: tone,
      word: nodeTextOf(step, main),
      wordTone: tone,
      detail: "",
      detailMono: false,
      chip: {
        tone,
        time: compactWait(main.startedAt, now),
        longTime: spokenWait(main.startedAt, now),
      },
      more:
        others.length === 0
          ? null
          : {
              count: others.length,
              tooltip: others
                .map((one) => `${nodeTextOf(step, one)} · ${compactWait(one.startedAt, now)}`)
                .join(", "),
            },
    };
  }

  const started = status !== "not_started" && status !== "done";
  const agents = [
    started && hasStepSession(step) && step.implementer !== null
      ? agentLine("Implementer", step.implementer, now)
      : null,
    started && step.reviewer !== null ? agentLine("Reviewer", step.reviewer, now) : null,
  ].filter((line): line is AgentLine => line !== null);

  const conversations = (task.conversations ?? []).map((conversation) => conversation.stage);
  const earlier = (stage: string): NodeOpen | null =>
    status === "done" && conversations.includes(stage) ? { kind: "earlier", stage } : null;
  const open: NodeOpen = started
    ? { kind: "conversation" }
    : (earlier(stepStage(number)) ?? { kind: "none" });

  const dependents = steps.filter((other) => other.dependsOn.includes(number)).map((o) => o.number);
  const sentences = [`Step ${number}, ${step.title}.`];
  if (main === undefined) {
    sentences.push(`${view.word}${view.detail === "" ? "" : `, ${view.detail}`}.`);
  } else {
    const told = situations.map(
      (situation) =>
        `${GROUP_WORDS[asSituationGroup(situation.group)]}: ${nodeTextOf(step, situation)}, for ${forWait(situation.startedAt, now)}`,
    );
    sentences.push(`${told.join("; ")}.`);
  }
  if (dependsOn.length === 0) {
    sentences.push("Depends on no step.");
  } else if (waitsFor.length === 0) {
    sentences.push(`Depends on ${stepsNamed(dependsOn)}, committed.`);
  } else {
    sentences.push(`Depends on ${stepsNamed(dependsOn)}; waits for ${stepsNamed(waitsFor)}.`);
  }
  if (dependents.length > 0) {
    sentences.push(
      dependents.length === 1
        ? `Step ${dependents[0]} depends on it.`
        : `Steps ${listed(dependents.map(String))} depend on it.`,
    );
  }
  for (const line of agents) {
    sentences.push(`${line.spoken}.`);
  }

  return {
    number,
    title: step.title,
    ...view,
    waiting: main !== undefined,
    running: view.glyph === "work",
    needs: [...dependsOn].sort((a, b) => a - b).map((n) => ({ number: n, done: isDone(n) })),
    subject: status === "done" ? step.commitSubject : "",
    agents,
    open,
    file: `steps/${step.file}`,
    situationIds: situations.map((situation) => situation.id),
    label: sentences.join(" "),
  };
}

/** GraphSummary is the line above the flow: the progress of the plan. */
export interface GraphSummary {
  /** title is "3 of 7 committed", or the title of a plan done or empty. */
  title: string;
  /** body is the line under a plan done or empty; "" otherwise. */
  body: string;
  /** counts are the steps of each kind the legend tells; null for a plan done or empty. */
  counts: {
    /** running are the active steps that ask nothing. */
    running: number;
    /** forYou are the steps whose most severe situation waits for the user. */
    forYou: number;
    /** errors are the steps whose most severe situation is an error. */
    errors: number;
    notStarted: number;
    paused: boolean;
  } | null;
  /** segments is the bar, null for a plan done or empty. */
  segments: { committed: number; active: number; notStarted: number } | null;
}

/** graphSummaryOf is the progress of the plan of a task: what is committed, active and not started. */
export function graphSummaryOf(task: TaskSummary): GraphSummary {
  const steps = task.steps ?? [];
  const total = steps.length;
  const committed = steps.filter((step) => asStepStatus(step.status) === "done").length;
  if (total === 0) {
    const { title, body } = committedTexts(task);
    return { title, body, counts: null, segments: null };
  }
  if (committed === total) {
    const inPullRequest = asTaskStage(task.stage) === "pr";
    return {
      title: "Every step is committed",
      body: inPullRequest
        ? `${counted(total, "step")} in ${task.repository}.`
        : committedTexts(task).body,
      counts: null,
      segments: null,
    };
  }
  const active = activeStepsOf(task);
  const groups = steps.map((step) => stepSituationsOf(task, step.number)[0]?.group);
  const countOf = (wanted: "waiting" | "error") =>
    groups.filter((group) => group !== undefined && asSituationGroup(group) === wanted).length;
  const notStarted = steps.filter((step) => asStepStatus(step.status) === "not_started").length;
  return {
    title: `${committed} of ${total} committed`,
    body: "",
    counts: {
      running: active.filter((step) => stepSituationsOf(task, step.number).length === 0).length,
      forYou: countOf("waiting"),
      errors: countOf("error"),
      notStarted,
      paused: isPaused(task),
    },
    segments: { committed, active: active.length, notStarted },
  };
}

/** GraphRequest is what the request bar of the graph says: the most severe situation of any step, or the pause. */
export type GraphRequest =
  | {
      kind: "situation";
      failed: boolean;
      label: string;
      time: { short: string; long: string };
      step: number;
      place: Place;
      situationId: string;
    }
  | { kind: "paused"; label: string; step: number };

/** graphRequestOf is the bar of the graph, null when no step asks anything. */
export function graphRequestOf(task: TaskSummary, now: number): GraphRequest | null {
  if (isPaused(task)) {
    for (const step of activeStepsOf(task)) {
      const model = pausedRequestOf(task, step);
      if (model !== null) {
        return { kind: "paused", label: `Step ${step.number} · ${model.label}`, step: step.number };
      }
    }
    return null;
  }
  const other = otherStepWaitingOf(task, null, null, now);
  return other === null
    ? null
    : {
        kind: "situation",
        failed: other.failed,
        label: other.label,
        time: other.time,
        step: other.place.step,
        place: other.place,
        situationId: other.situationId,
      };
}
