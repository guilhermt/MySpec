import { publishedOutcome } from "@/lib/drafts";
import type { ArchivedDiscussion } from "@/lib/wails";
import { asBoardKind } from "@/lib/wails";
import { atMoment, shortTime } from "@/lib/when";

/** DELETED_DISCUSSION_TEXT is the text of the page of a discussion that was deleted. */
export const DELETED_DISCUSSION_TEXT =
  "The conversation and the drafts are gone. What was published on GitHub stays.";

/** DELETED_LOCAL_DISCUSSION_TEXT is the text of the page of a discussion of a local board that was deleted. */
export const DELETED_LOCAL_DISCUSSION_TEXT =
  "The conversation and the drafts are gone. The cards added to the board stay.";

function isLocal(archived: Pick<ArchivedDiscussion, "boardKind">): boolean {
  return asBoardKind(archived.boardKind) === "local";
}

/** goneDiscussionText is the text of the page of a discussion that was archived. */
export function goneDiscussionText(archived: ArchivedDiscussion, now: number): string {
  const what = isLocal(archived) ? "what was added" : "what was published";
  return `The conversation ended${atMoment(archived.archivedAt, now)}. The drafts and ${what} are in History.`;
}

/**
 * goneRoundLines are the rounds of an archived discussion, one line each, "Round 1 · 4 created, 1
 * updated" or "Round 2 · nothing published" ("added" on a local board), with the time of the last publication of the round.
 */
export function goneRoundLines(
  archived: ArchivedDiscussion,
  now: number,
): { text: string; time: string }[] {
  const drafts = archived.drafts ?? [];
  const rounds = [...new Set(drafts.map((draft) => draft.round))].sort((a, b) => a - b);
  return rounds.map((round) => {
    const published = drafts.filter((draft) => draft.round === round && draft.published);
    const local = isLocal(archived);
    const outcome = publishedOutcome(published, local);
    const last = published
      .map((draft) => draft.publishedAt)
      .filter((at) => !Number.isNaN(Date.parse(at)))
      .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
    return {
      text: `Round ${round} · ${outcome === "" ? `nothing ${local ? "added" : "published"}` : outcome}`,
      time: last === undefined ? "" : shortTime(last, now),
    };
  });
}
