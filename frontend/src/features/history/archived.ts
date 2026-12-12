import type { MarkerView } from "@/features/chat/markers";
import {
  epicGroups,
  kindLabel,
  looseDrafts,
  outcomeLabel,
} from "@/features/discussion/discussion-status";
import { verdictLabel } from "@/features/reviews/review-status";
import { draftTitle, publishedOutcome } from "@/lib/drafts";
import { findingViewsOf } from "@/lib/findings";
import { shortRef } from "@/lib/repositories";
import { counted, listed } from "@/lib/situations";
import { isOneShot } from "@/lib/task-modes";
import type {
  ArchivedDiscussion,
  ArchivedPRReport,
  ArchivedReview,
  ArchivedStep,
  ArchivedTask,
  Draft,
  ReviewFinding,
  ReviewPass,
  StepReport,
} from "@/lib/wails";
import { asBoardKind, asDraftKind } from "@/lib/wails";
import { clockOrDateAt } from "@/lib/when";

/** stepsOf are the steps of an archived task; the Go sends none as null. */
export function stepsOf(task: ArchivedTask): readonly ArchivedStep[] {
  return task.steps ?? [];
}

/** stepReportsOf are the reports of the agent review of a step; the Go sends none as null. */
export function stepReportsOf(step: ArchivedStep): readonly StepReport[] {
  return step.reports ?? [];
}

/** prReportsOf are the reports of the review of the pull request of an archived task; the Go sends none as null. */
export function prReportsOf(task: ArchivedTask): readonly ArchivedPRReport[] {
  return task.prReports ?? [];
}

/** SHORT_SHA is how many characters of a commit the History writes. */
const SHORT_SHA = 7;

/**
 * archivedDate is a moment of an archived item as the History writes it: the clock of a time
 * today, "14:51", and the date of another day, "Sep 24 at 14:51", with the year of another one,
 * "Sep 24, 2025 at 14:51". "" for a moment the item doesn't have.
 */
export function archivedDate(iso: string, now: number): string {
  return clockOrDateAt(iso, now);
}

/** FactLink is a part of the value of a fact that is a link: its text, where it goes and what the tooltip says. */
export interface FactLink {
  text: string;
  href: string;
  tooltip: string;
}

/** ArchivedFact is one term of the facts of an archived item, with the references inside its value that open on GitHub, in their order. */
export interface ArchivedFact {
  label: string;
  value: string;
  links?: FactLink[];
}

// githubLink is the link of a reference that opens on GitHub: "Open api#398 on GitHub".
function githubLink(text: string, href: string): FactLink {
  return { text, href, tooltip: `Open ${text} on GitHub` };
}

// pullRequestValue is what the Pull request fact says of the pull request of a task.
function pullRequestValue(pr: NonNullable<ArchivedTask["pr"]>, now: number): string {
  const into = pr.base === "" ? "" : ` into ${pr.base}`;
  if (pr.state !== "merged") {
    return `#${pr.number}${into} · the merge wasn't confirmed`;
  }
  const by = pr.mergedBy === "" ? "" : ` by ${pr.mergedBy}`;
  const at = archivedDate(pr.mergedAt, now);
  return `#${pr.number} merged${into}${by}${at === "" ? "" : ` · ${at}`}`;
}

/**
 * archivedTaskFacts are the facts of an archived task: its repository and card, its pull request,
 * when it started and, when the closing left no record to carry the hour, when it was archived.
 */
export function archivedTaskFacts(task: ArchivedTask, now: number): ArchivedFact[] {
  const facts: ArchivedFact[] = [];
  const { card, pr } = task;
  if (card === null) {
    facts.push({ label: "Repository", value: task.repository });
  } else {
    // A card of a local board has no page on GitHub: it is named by its number, not linked.
    const ref = card.local ? `#${card.number}` : shortRef(`${card.repository}#${card.number}`);
    const status = card.status === "" ? "" : ` · ${card.status}`;
    facts.push({
      label: "Repository",
      value: `${task.repository} · card ${ref}${status}`,
      ...(card.local ? {} : { links: [githubLink(ref, card.url)] }),
    });
  }
  if (pr !== null) {
    facts.push({
      label: "Pull request",
      value: pullRequestValue(pr, now),
      links: [githubLink(`#${pr.number}`, pr.url)],
    });
  }
  facts.push({ label: "Started", value: archivedDate(task.createdAt, now) });
  if (task.close === null) {
    facts.push({ label: "Archived", value: archivedDate(task.archivedAt, now) });
  }
  return facts;
}

/** ArchivedTaskTab is a tab of the documents of an archived task. */
export type ArchivedTaskTab = "prd" | "tech_spec" | "steps" | "one_shot" | "pr";

/** archivedTaskTabs are the tabs of an archived task: the documents of its kind, then the pull request. */
export function archivedTaskTabs(task: ArchivedTask): { id: ArchivedTaskTab; label: string }[] {
  const pr = { id: "pr", label: "Pull request" } as const;
  if (isOneShot(task)) {
    return [{ id: "one_shot", label: "One-Shot document" }, pr];
  }
  const steps = stepsOf(task).length;
  return [
    { id: "prd", label: "PRD" },
    { id: "tech_spec", label: "Tech spec" },
    { id: "steps", label: steps === 0 ? "Steps" : `Steps · ${steps}` },
    pr,
  ];
}

/** stepMarker is the line of a step of an archived task: its number, its title and its commit, opening the step file. */
function stepMarker(step: ArchivedStep, numbered: boolean): MarkerView {
  return {
    icon: "file",
    text: step.title,
    complement: "",
    body: { kind: "artifact", name: `steps/${step.file}`, openIn: "artifacts" },
    ...(numbered ? { lead: String(step.number) } : {}),
    ...(step.commitSha === "" ? {} : { aside: step.commitSha.slice(0, SHORT_SHA) }),
    timeHidden: true,
  };
}

/** stepMarkers are the lines of the steps of an archived task, in the order of task.steps. */
export function stepMarkers(task: ArchivedTask): MarkerView[] {
  const numbered = !isOneShot(task);
  return stepsOf(task).map((step) => stepMarker(step, numbered));
}

// reportComplement is what a report says after its name: changes with their count, or clean.
function reportComplement(report: StepReport | ArchivedPRReport): string {
  if (report.clean) {
    return "clean";
  }
  return report.findings > 0
    ? `changes · ${report.findings} ${report.findings === 1 ? "finding" : "findings"}`
    : "changes";
}

/**
 * reportMarker is the line of a report of the agent review, opening the document `name`, which is
 * "step-reviews/<file>" for a step and "pr/<file>" for the pull request.
 */
export function reportMarker(report: StepReport | ArchivedPRReport, name: string): MarkerView {
  return {
    icon: "file",
    text: `Review ${report.pass}`,
    complement: reportComplement(report),
    body: { kind: "artifact", name, openIn: "artifacts" },
    timeHidden: true,
  };
}

/**
 * deleteTaskStays is what the deletion of an archived task leaves: the pull request on GitHub and the
 * card, whichever the task has.
 */
export function deleteTaskStays(task: ArchivedTask): string {
  const pr = task.pr === null ? null : `PR #${task.pr.number}`;
  if (task.card?.local === true) {
    // A card of a local board stays on its board, which is not GitHub.
    const card = `The card #${task.card.number} stays on its board.`;
    return pr === null ? card : `Nothing changes on GitHub: ${pr} stays. ${card}`;
  }
  const card = task.card === null ? null : shortRef(`${task.card.repository}#${task.card.number}`);
  if (pr !== null && card !== null) {
    return `Nothing changes on GitHub: ${pr} and the card ${card} stay.`;
  }
  if (pr !== null) {
    return `Nothing changes on GitHub: ${pr} stays.`;
  }
  if (card !== null) {
    return `Nothing changes on GitHub: the card ${card} stays.`;
  }
  return "Nothing changes on GitHub.";
}

/** recordedPasses are the passes of an archived review that have a report; the Go sends none as null. */
export function recordedPasses(review: ArchivedReview): ReviewPass[] {
  return (review.passes ?? []).filter((pass) => pass.file !== "");
}

// ofAll is how a count of the passes reads: "published" for the only one, "both published" for two,
// "all published" for more, "2 published" for a part.
function ofAll(count: number, total: number, said: string): string {
  if (count < total) {
    return `${count} ${said}`;
  }
  return total === 1 ? said : `${total === 2 ? "both" : "all"} ${said}`;
}

/**
 * reviewedSentence is what became of the passes of a review that wrote a report: "2 passes, both
 * published", "3 passes, 2 published", "2 passes, none published", and, for the passes sent to the agent in
 * Apply mode, "1 pass, sent to the agent". "" when no pass wrote a report.
 */
export function reviewedSentence(passes: readonly ReviewPass[]): string {
  const written = passes.filter((pass) => pass.file !== "");
  if (written.length === 0) {
    return "";
  }
  const published = written.filter((pass) => pass.published).length;
  const sent = written.filter((pass) => pass.sent).length;
  const total = written.length === 1 ? "1 pass" : `${written.length} passes`;
  if (published === 0 && sent === 0) {
    return `${total}, none published`;
  }
  const parts = [
    ...(published === 0 ? [] : [ofAll(published, written.length, "published")]),
    ...(sent === 0 ? [] : [ofAll(sent, written.length, "sent to the agent")]),
  ];
  return `${total}, ${parts.join(" and ")}`;
}

// reviewPullRequestValue is what the Pull request fact says of the pull request of a review.
function reviewPullRequestValue(review: ArchivedReview, ref: string, now: number): string {
  const author = review.author === "" ? "" : ` by ${review.author}`;
  if (review.outcome === "merged") {
    const into = review.baseBranch === "" ? "" : ` into ${review.baseBranch}`;
    const by = review.mergedBy === "" ? "" : ` by ${review.mergedBy}`;
    const at = archivedDate(review.mergedAt, now);
    return `${ref}${author} · merged${into}${by}${at === "" ? "" : ` · ${at}`}`;
  }
  const at = archivedDate(review.closedAt, now);
  return `${ref}${author} · closed${at === "" ? "" : ` · ${at}`}`;
}

/**
 * archivedReviewFacts are the facts of an archived review: its pull request with what became of it, its
 * card, when it started, what became of its passes and, when the pull request has no hour to carry it,
 * when it was archived.
 */
export function archivedReviewFacts(review: ArchivedReview, now: number): ArchivedFact[] {
  const ref = shortRef(`${review.repository}#${review.number}`);
  const facts: ArchivedFact[] = [
    {
      label: "Pull request",
      value: reviewPullRequestValue(review, ref, now),
      links: [githubLink(ref, review.url)],
    },
  ];
  const { card } = review;
  if (card !== null) {
    const cardRef = shortRef(`${review.repository}#${card.number}`);
    facts.push({
      label: "Card",
      value: `${cardRef} · ${card.title}`,
      ...(card.url === "" ? {} : { links: [githubLink(cardRef, card.url)] }),
    });
  }
  facts.push({ label: "Started", value: archivedDate(review.createdAt, now) });
  const reviewed = reviewedSentence(review.passes ?? []);
  if (reviewed !== "") {
    facts.push({ label: "Reviewed", value: reviewed });
  }
  const hour = review.outcome === "merged" ? review.mergedAt : review.closedAt;
  if (hour === "") {
    facts.push({ label: "Archived", value: archivedDate(review.archivedAt, now) });
  }
  return facts;
}

/** PassHeading is the line of a pass of an archived review: its title, what became of it and when. */
export interface PassHeading {
  title: string;
  outcome: string;
  time: string;
}

/**
 * passHeading is the line of a pass: "Pass 1" with its verdict (or, in Apply mode, the findings sent to
 * the agent; "not published" when nothing left) and the moment it left, "" when that wasn't kept.
 */
export function passHeading(pass: ReviewPass, now: number): PassHeading {
  const title = `Pass ${pass.pass}`;
  if (pass.published) {
    const at = archivedDate(pass.publishedAt, now);
    return { title, outcome: verdictLabel(pass.verdict), time: at === "" ? "" : `published ${at}` };
  }
  if (pass.sent) {
    const approved = (pass.findings ?? []).filter((finding) => finding.decision === "approved");
    const at = archivedDate(pass.sentAt, now);
    return {
      title,
      outcome: `${counted(approved.length, "finding")} sent to the agent`,
      time: at === "" ? "" : `sent ${at}`,
    };
  }
  return { title, outcome: "not published", time: "" };
}

/** OutFinding is a finding that left a pass, as an archived review lists it: one closed line that opens its text. */
export interface OutFinding {
  id: string;
  /** title is what the finding says is wrong; for one without a title, where it points. */
  title: string;
  /** location is where it points, "src/api.ts:31", or "" when the title already says it. */
  location: string;
  /** anchored is a location on a line of the diff, written in mono, rather than the general one. */
  anchored: boolean;
  /** went is where it went, without the hour the pass already says: "Inline comment", "In the review body", "Sent to the agent". */
  went: string;
  /** text is what went, Markdown. */
  text: string;
}

// wentOf is where a finding that left a pass went.
function wentOf(mode: string, finding: ReviewFinding): string {
  if (mode === "apply") {
    return "Sent to the agent";
  }
  switch (finding.placement) {
    case "inline":
      return "Inline comment";
    case "body":
      return "In the review body";
    default:
      return "Not published";
  }
}

/** outFindings are the findings of a pass that left it, published or sent, in the order of the report. */
export function outFindings(pass: ReviewPass, mode: string): OutFinding[] {
  const out = (pass.findings ?? []).filter((finding) => finding.decision === "approved");
  return findingViewsOf(out, (finding) => wentOf(mode, finding)).map((view) => ({
    id: view.id,
    title: view.title,
    location: view.locationAsTitle ? "" : view.location.text,
    anchored: view.location.kind === "anchored",
    went: view.disabled ?? "",
    text: view.text,
  }));
}

/**
 * publishedSentence is what became of the drafts of a discussion: "4 of 5 drafts: 3 created, 1
 * updated" (only the parts that exist), "None of 5 drafts"; "" when it had no draft.
 */
export function publishedSentence(drafts: readonly Draft[], local = false): string {
  if (drafts.length === 0) {
    return "";
  }
  const total = drafts.length === 1 ? "1 draft" : `${drafts.length} drafts`;
  const published = drafts.filter((draft) => draft.published).length;
  if (published === 0) {
    return `None of ${total}`;
  }
  const outcome = publishedOutcome(drafts, local);
  return `${published} of ${total}${outcome === "" ? "" : `: ${outcome}`}`;
}

// roundsSentence is how many rounds of drafts the discussion took, published or not, "1 round", as
// the page it leaves lists them; "" when it wrote no draft.
function roundsSentence(drafts: readonly Draft[]): string {
  const rounds = new Set(drafts.map((draft) => draft.round));
  return rounds.size === 0 ? "" : counted(rounds.size, "round");
}

/**
 * archivedDiscussionFacts are the facts of an archived discussion: its board with the cards it started
 * from as links, when it started, when it was archived with the rounds it took, and what it published.
 */
export function archivedDiscussionFacts(
  discussion: ArchivedDiscussion,
  now: number,
): ArchivedFact[] {
  const drafts = discussion.drafts ?? [];
  const local = asBoardKind(discussion.boardKind) === "local";
  const cards = (discussion.cards ?? []).map((card) =>
    githubLink(local ? `#${card.number}` : shortRef(`${card.repository}#${card.number}`), card.url),
  );
  // The cards of a local board have no page to open: they are named, not linked.
  const board: ArchivedFact =
    cards.length === 0
      ? { label: "Board", value: discussion.board }
      : local
        ? {
            label: "Board",
            value: `${discussion.board} · from ${listed(cards.map((card) => card.text))}`,
          }
        : {
            label: "Board",
            value: `${discussion.board} · from ${listed(cards.map((card) => card.text))}`,
            links: cards,
          };
  const facts: ArchivedFact[] = [
    board,
    { label: "Started", value: archivedDate(discussion.createdAt, now) },
  ];
  const archived = archivedDate(discussion.archivedAt, now);
  const rounds = roundsSentence(drafts);
  facts.push({ label: "Archived", value: rounds === "" ? archived : `${archived} · ${rounds}` });
  const published = publishedSentence(drafts, local);
  if (published !== "") {
    facts.push({ label: local ? "Added" : "Published", value: published });
  }
  return facts;
}

/** PublishedRow is a draft of an archived discussion as What it published lists it. */
export interface PublishedRow {
  /** id is the id of the draft. */
  id: string;
  kind: "epic" | "card" | "update";
  /** label is the tag of the kind: Epic, New card or Update. */
  label: string;
  title: string;
  indented: boolean;
  outcome:
    | { kind: "link"; text: string; href: string; tooltip: string }
    | { kind: "card"; text: string; boardId: string; key: string; tooltip: string }
    | { kind: "text"; text: string };
}

// outcomeOf is what became of a draft: the issue it made or changed, or why nothing went. A draft
// approved that never reached GitHub, with or without the error of the write, failed to publish.
function outcomeOf(draft: Draft, board: { id: string; local: boolean }): PublishedRow["outcome"] {
  if (board.local) {
    return localOutcomeOf(draft, board.id);
  }
  if (draft.published) {
    const ref = shortRef(`${draft.repository}#${draft.number}`);
    const done = outcomeLabel(draft);
    return {
      kind: "link",
      text: `${done} ${ref}`,
      href: draft.url,
      tooltip: `Open ${ref} on GitHub`,
    };
  }
  if (draft.decision === "discarded") {
    return { kind: "text", text: "Not published · discarded" };
  }
  return {
    kind: "text",
    text:
      draft.decision === "" && draft.publishError === ""
        ? "Not published · not decided"
        : "Not published · failed",
  };
}

// localOutcomeOf is what became of a draft of a discussion on a local board: the card it added or updated, which
// opens on its board, or why nothing was added.
function localOutcomeOf(draft: Draft, boardId: string): PublishedRow["outcome"] {
  if (draft.published) {
    const ref = `#${draft.number}`;
    const done = outcomeLabel(draft, true);
    return {
      kind: "card",
      text: `${done} ${ref}`,
      boardId,
      key: `${boardId}#${draft.number}`,
      tooltip: `Open ${ref} on the board`,
    };
  }
  if (draft.decision === "discarded") {
    return { kind: "text", text: "Not added · discarded" };
  }
  return {
    kind: "text",
    text:
      draft.decision === "" && draft.publishError === ""
        ? "Not added · not decided"
        : "Not added · failed",
  };
}

/**
 * publishedRows are the drafts of an archived discussion in the order of their position, the cards of
 * an epic right after it, indented.
 */
export function publishedRows(discussion: ArchivedDiscussion): PublishedRow[] {
  const drafts = discussion.drafts ?? [];
  const board = { id: discussion.boardId, local: asBoardKind(discussion.boardKind) === "local" };
  const row = (draft: Draft, indented: boolean): PublishedRow => {
    const kind = asDraftKind(draft.kind);
    return {
      id: draft.id,
      kind: kind === "new" ? "card" : kind,
      label: kindLabel(draft),
      title: draftTitle(draft),
      indented,
      outcome: outcomeOf(draft, board),
    };
  };
  const groups = epicGroups(drafts).map((group) => ({
    position: group.epic.position,
    rows: [row(group.epic, false), ...group.members.map((member) => row(member, true))],
  }));
  const loose = looseDrafts(drafts).map((draft) => ({
    position: draft.position,
    rows: [row(draft, false)],
  }));
  return [...groups, ...loose].sort((a, b) => a.position - b.position).flatMap((part) => part.rows);
}
