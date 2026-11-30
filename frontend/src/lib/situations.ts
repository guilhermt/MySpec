import { shortName } from "@/lib/repositories";
import type {
  DiscussionSummary,
  ReviewSummary,
  Situation,
  SituationGroup,
  SituationKind,
  State,
  TaskSummary,
} from "@/lib/wails";
import { asPlaceKind, asSituationForm, asSituationGroup, asSituationKind } from "@/lib/wails";

/** SituationTone is the colour of a situation: an error or block, or a wait. */
export type SituationTone = "error" | "attention";

/** DURATION_SLOW_MS mirrors --duration-slow of tokens.css. */
export const DURATION_SLOW_MS = 280;

/**
 * FLASH_MS is how long a new situation keeps blinking the row of its item, the collapsed node
 * holding it, or its tab: two blinks of --duration-slow.
 */
export const FLASH_MS = 2 * DURATION_SLOW_MS;

/** WaitingEntry is an item that waits on the user, with the situation that makes it wait. */
export interface WaitingEntry {
  /** itemId is the task, the review or the discussion the situation is in. */
  itemId: string;
  /** name is what the tree calls the item: the name of a task, the title of a review or of a discussion. */
  name: string;
  situation: Situation;
}

/** situationTone is the colour of a situation: its group says it. */
export function situationTone(situation: Situation): SituationTone {
  return asSituationGroup(situation.group) === "error" ? "error" : "attention";
}

/** lowerFirst is text with its first letter turned lowercase, the rest untouched; a leading acronym (PR) stays. */
export function lowerFirst(text: string): string {
  if (/^[A-Z]{2}/.test(text)) {
    return text;
  }
  return `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

/** counted is a count with its noun, in the plural unless it is one: "1 finding", "0 findings", "3 findings". */
export function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** listed joins parts by ", " with " and " before the last, without a comma before it: "a, b and c". */
export function listed(items: readonly string[]): string {
  const last = items.at(-1);
  if (items.length < 2 || last === undefined) {
    return items.join("");
  }
  return `${items.slice(0, -1).join(", ")} and ${last}`;
}

/**
 * situationLabel is what a situation asks of the user, in the few words the
 * lists and the section have room for. A situation with more than one form
 * reads as the form it is in now.
 */
export function situationLabel(situation: Situation): string {
  const n = situation.place.step;
  const p = situation.percent;
  const form = asSituationForm(situation.form);
  switch (asSituationKind(situation.kind)) {
    case "session_error":
      return "Session error";
    case "step_blocked":
      return `Step ${n} blocked`;
    case "worktree_unreadable":
      return "Can't read worktree";
    case "pr_blocked":
      return "PR blocked";
    case "plan_invalid":
      return "Plan still invalid";
    case "pr_closed":
      return "PR closed unmerged";
    case "permission":
      return "Permission";
    case "question":
      return "Question";
    // A review waits on its reviewer for the report of a pass.
    case "reply":
      return asPlaceKind(situation.place.kind) === "review"
        ? "Waiting for the report"
        : "Waiting for reply";
    case "ready_to_continue":
      return "Ready to continue";
    // The two reviews move through review, staged and approve; a form outside
    // those reads as the start of the review.
    case "step_review":
      if (form === "staged") {
        return `Step ${n} · ${p}% staged`;
      }
      return form === "approve" ? `Approve step ${n}` : `Review step ${n}`;
    case "step_empty":
      return `Step ${n} has no changes`;
    case "draft":
      return "Draft to approve";
    case "findings":
      return form === "apply" ? "Ready to apply" : "Decide findings";
    case "changes_review":
      if (form === "staged") {
        return `Changes · ${p}% staged`;
      }
      return form === "approve" ? "Approve changes" : "Review changes";
    case "merge":
      return form === "close" ? "Ready to close" : "Ready to merge";
    // A review report is decided on, then ready to publish, and in apply mode ready to apply.
    case "review_report":
      if (form === "publish") {
        return "Ready to publish";
      }
      return form === "apply" ? "Ready to apply" : "Decide findings";
    case "new_commits":
      return "New commits";
    case "drafts":
      return "Decide drafts";
    case "epic_cant_publish":
      return "Epic can't publish";
    case "epic_discarded":
      return "Epic discarded";
    case "ready_to_archive":
      return "Ready to archive";
    case "publish_failed":
      return "Publish failed";
    case "pass_blocked":
      return "Pass blocked";
    case "divergence":
      return "Not as expected";
    case "pr_trouble":
      if (form === "checks_conflict") {
        return "Checks failed · conflict";
      }
      return form === "conflict" ? "Conflict with base" : "Checks failed";
  }
}

/** stageName is how a sentence names a planning stage of a task: "PRD", "tech spec", "plan". */
export function stageName(stage: string): string {
  switch (stage) {
    case "prd":
      return "PRD";
    case "tech_spec":
      return "tech spec";
    case "plan":
      return "plan";
    case "one_shot":
      return "One-Shot planning";
    default:
      return stage;
  }
}

/**
 * summaryLabel is what a task waits for, as its row reads: the label of its
 * most urgent situation and how many others there are. null when it waits for
 * nothing.
 */
export function summaryLabel(situations: readonly Situation[]): string | null {
  const [first] = situations;
  if (first === undefined) {
    return null;
  }
  const label = situationLabel(first);
  return situations.length > 1 ? `${label} +${situations.length - 1}` : label;
}

// The groups, from the most urgent. Written out so the compiler asks for a new
// group's place.
const GROUP_RANK: Record<SituationGroup, number> = { error: 0, waiting: 1, closing: 2 };

/** compareSeverity orders two situations by their group alone, the most urgent first; 0 when they tie. */
export function compareSeverity(a: Situation, b: Situation): number {
  return GROUP_RANK[asSituationGroup(a.group)] - GROUP_RANK[asSituationGroup(b.group)];
}

/**
 * compareSituations orders situations from the most urgent: by group, then the
 * one that started first. It is the order the Go side gives the situations of a
 * task, applied across tasks.
 */
export function compareSituations(a: Situation, b: Situation): number {
  const byGroup = GROUP_RANK[asSituationGroup(a.group)] - GROUP_RANK[asSituationGroup(b.group)];
  if (byGroup !== 0) {
    return byGroup;
  }
  // A start that does not parse ties, instead of making the order undefined.
  return Date.parse(a.startedAt) - Date.parse(b.startedAt) || 0;
}

/** reviewName is what a line of the interface calls a review: name#number. */
export function reviewName(review: Pick<ReviewSummary, "repository" | "number">): string {
  return `${shortName(review.repository)}#${review.number}`;
}

/**
 * nextWaiting is the situation Ctrl+J opens: the most severe of all, then the one that has waited
 * the longest, leaving out only the situation on screen (by id). Another situation of the item
 * on screen counts. The repository filter plays no part. null when nothing waits.
 */
export function nextWaiting(
  app: State | null,
  onScreenSituationId: string | null,
): WaitingEntry | null {
  const items = [
    ...(app?.tasks ?? []).map((task) => ({ id: task.id, name: task.name, all: task.situations })),
    ...(app?.reviews ?? []).map((review) => ({
      id: review.id,
      name: review.title,
      all: review.situations,
    })),
    ...(app?.discussions ?? []).map((discussion) => ({
      id: discussion.id,
      name: discussion.title,
      all: discussion.situations,
    })),
  ];
  let next: WaitingEntry | null = null;
  for (const item of items) {
    for (const situation of item.all ?? []) {
      if (situation.id === onScreenSituationId) {
        continue;
      }
      const entry = { itemId: item.id, name: item.name, situation };
      if (
        next === null ||
        (compareSituations(situation, next.situation) ||
          item.name.localeCompare(next.name) ||
          item.id.localeCompare(next.itemId)) < 0
      ) {
        next = entry;
      }
    }
  }
  return next;
}

/** announcePlace is where a situation is, as the announcement of a new one says it, with the round of a discussion; null when the item says enough. */
export function announcePlace(situation: Situation, round = 0): string | null {
  const { place } = situation;
  switch (asPlaceKind(place.kind)) {
    case "stage":
      switch (place.stage) {
        case "prd":
          return "PRD";
        case "tech_spec":
          return "Tech spec";
        case "plan":
          return "Plan";
        default:
          return "Planning";
      }
    case "step":
      return `Step ${place.step}`;
    case "step_review":
      return "Reviewer";
    case "pr":
      return "PR";
    case "pr_fix":
      return "Implementer";
    case "review":
      return null;
    case "discussion":
      return round > 0 ? `round ${round}` : null;
  }
}

/** PLACE_IN_LABEL are the situations whose label names the place, so the fragment doesn't repeat it. */
const PLACE_IN_LABEL: readonly SituationKind[] = [
  "step_blocked",
  "worktree_unreadable",
  "pr_blocked",
  "plan_invalid",
];

/** situationFragment is what a situation asks and where, as a sentence goes on after a name or a tone: `question in Reviewer`, `decide drafts in round 2`. */
export function situationFragment(situation: Situation, round = 0): string {
  const kind = asSituationKind(situation.kind);
  if (kind === "findings") {
    return asSituationForm(situation.form) === "apply"
      ? "ready to apply in PR review"
      : "decide findings in PR review";
  }
  const asks = lowerFirst(situationLabel(situation));
  // These labels already name their place: "step 5 blocked", "PR blocked".
  if (PLACE_IN_LABEL.includes(kind)) {
    return asks;
  }
  const place = announcePlace(situation, round);
  return place === null ? asks : `${asks} in ${place}`;
}

/**
 * situationPillState is the state of a pill with a situation: the tone and what the most urgent
 * one asks, with how many more; a closing one says itself.
 */
export function situationPillState(situation: Situation, count: number): string {
  const more = count > 1 ? `, and ${count - 1} more` : "";
  switch (asSituationGroup(situation.group)) {
    case "error":
      return `error: ${situationFragment(situation)}${more}`;
    case "waiting":
      return `waiting for you: ${situationFragment(situation)}${more}`;
    case "closing":
      return `${lowerFirst(situationLabel(situation))}${more}`;
  }
}

/**
 * announcement is what the live region says of a new situation: `<name>: <what it asks> in <where>`.
 * round is the round of a discussion, which is where its situations are.
 */
export function announcement(name: string, situation: Situation, round = 0): string {
  return `${name}: ${situationFragment(situation, round)}`;
}

/** stageSituation is the situation of the planning stage of a task, null when it has none. */
export function stageSituation(task: TaskSummary): Situation | null {
  return (
    (task.situations ?? []).find((situation) => asPlaceKind(situation.place.kind) === "stage") ??
    null
  );
}

/** stepSituation is the situation of a step of a task, null when it has none. */
export function stepSituation(task: TaskSummary, number: number): Situation | null {
  return (
    (task.situations ?? []).find(
      (situation) =>
        asPlaceKind(situation.place.kind) === "step" && situation.place.step === number,
    ) ?? null
  );
}

/** reviewerSituation is the situation of the conversation that reviews a step of a task, null when it has none. */
export function reviewerSituation(task: TaskSummary, number: number): Situation | null {
  return (
    (task.situations ?? []).find(
      (situation) =>
        asPlaceKind(situation.place.kind) === "step_review" && situation.place.step === number,
    ) ?? null
  );
}

/** reviewSituation is the situation of a review of a pull request, null when it has none. */
export function reviewSituation(review: ReviewSummary): Situation | null {
  return (
    (review.situations ?? []).find((situation) => asPlaceKind(situation.place.kind) === "review") ??
    null
  );
}

/** discussionSituation is the situation of a discussion of a demand of a board, null when it has none. */
export function discussionSituation(discussion: DiscussionSummary): Situation | null {
  return (
    (discussion.situations ?? []).find(
      (situation) => asPlaceKind(situation.place.kind) === "discussion",
    ) ?? null
  );
}

/** prSituation is the situation of the pull request of a task, null when it has none. */
export function prSituation(task: TaskSummary): Situation | null {
  return (
    (task.situations ?? []).find((situation) => asPlaceKind(situation.place.kind) === "pr") ?? null
  );
}

/** prFixSituation is the situation of the conversation of the implementer of the review of the pull request of a task, null when it has none. */
export function prFixSituation(task: TaskSummary): Situation | null {
  return (
    (task.situations ?? []).find((situation) => asPlaceKind(situation.place.kind) === "pr_fix") ??
    null
  );
}

/** SESSION_KINDS are the situations a conversation holds: what its agent asks or how its session failed. */
const SESSION_KINDS: readonly SituationKind[] = [
  "question",
  "permission",
  "reply",
  "session_error",
];

/** isSessionKind says the situation belongs to a conversation, not to the pull request. */
export function isSessionKind(situation: Situation): boolean {
  return SESSION_KINDS.includes(asSituationKind(situation.kind));
}

/**
 * prTabSituation is the situation of the tab of the review of the pull request on screen: the
 * reviewer's is the one of the pull request; the implementer's is its own, else the one of the
 * pull request that is not the reviewer's conversation (findings, changes, merge, trouble, block).
 */
export function prTabSituation(
  task: TaskSummary,
  tab: "implementer" | "reviewer",
): Situation | null {
  const ofPR = prSituation(task);
  if (tab === "reviewer") {
    return ofPR;
  }
  return prFixSituation(task) ?? (ofPR !== null && !isSessionKind(ofPR) ? ofPR : null);
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// The units a wait is told in, the largest first.
const WAIT_UNITS = [
  { ms: DAY_MS, short: "d", name: "day" },
  { ms: HOUR_MS, short: "h", name: "hour" },
  { ms: MINUTE_MS, short: "m", name: "minute" },
] as const;

type WaitUnit = (typeof WAIT_UNITS)[number];

/**
 * waitOf is how long a situation has waited, in whole units of the largest
 * unit it reached, rounded down. null under a minute: a start that does not
 * parse, or one ahead of the clock, is no wait at all.
 */
function waitOf(startedAt: string, now: number): { count: number; unit: WaitUnit } | null {
  const span = now - Date.parse(startedAt);
  const elapsed = Number.isNaN(span) ? 0 : Math.max(span, 0);
  const unit = WAIT_UNITS.find((candidate) => elapsed >= candidate.ms);
  return unit === undefined ? null : { count: Math.floor(elapsed / unit.ms), unit };
}

/** compactWait is how long a situation has waited, as the section shows it: now, 5m, 2h, 3d. */
export function compactWait(startedAt: string, now: number): string {
  const wait = waitOf(startedAt, now);
  return wait === null ? "now" : `${wait.count}${wait.unit.short}`;
}

/** spokenWait is how long a situation has waited, in words: just now, 5 minutes, 1 hour. */
export function spokenWait(startedAt: string, now: number): string {
  const wait = waitOf(startedAt, now);
  if (wait === null) {
    return "just now";
  }
  return `${wait.count} ${wait.unit.name}${wait.count === 1 ? "" : "s"}`;
}

/** forWait is spokenWait for the sentences that say `for <time>`. */
export function forWait(startedAt: string, now: number): string {
  const wait = spokenWait(startedAt, now);
  return wait === "just now" ? "less than a minute" : wait;
}

/** GROUP_WORDS is what each group of situations is called in a sentence. */
export const GROUP_WORDS = {
  error: "error",
  waiting: "waiting for you",
  closing: "ready to close",
};
