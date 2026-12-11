import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { screenStepOf } from "@/features/task/step-status";
import { readStoredPreference } from "@/features/theme/theme";
import { boardOfRepository, findBoard, isBoardRead } from "@/lib/boards";
import type { RequestFocus } from "@/lib/focus";
import { type Attachment, revokeAttachments } from "@/lib/images";
import {
  type DeployTarget,
  type FreshItem,
  type GoneLocation,
  goneOutcome,
  goneTitle,
  HOME,
  isActiveItem,
  isLocation,
  isLocationList,
  type Location,
  locationExists,
  NAV_LIMIT,
  openItemId,
  type SettingsSection,
  sameLocation,
  withoutFresh,
} from "@/lib/locations";
import { hasReviewConversation } from "@/lib/pull-requests";
import {
  discussionSituation,
  prTabSituation,
  reviewerSituation,
  reviewName,
  reviewSituation,
  stageSituation,
  stepSituation,
} from "@/lib/situations";
import { hasStepGraph, taskEntry } from "@/lib/step-graph";
import {
  LAST_ITEM_KEY,
  NAV_STACK_KEY,
  readStored,
  SIDEBAR_COLLAPSED_KEY,
  SIDEBAR_RAIL_KEY,
  writeStored,
} from "@/lib/ui-storage";
import { availableAnnouncement, installAnnouncement, newlyAvailable } from "@/lib/update";
import type {
  ArchivedDiscussion,
  ArchivedReview,
  ArchivedTask,
  Board,
  BoardCard,
  DeployFinished,
  Deploys,
  DiscussionSummary,
  Draft,
  Entry,
  HistorySummary,
  Leftover,
  Machine,
  MarkerType,
  Migration,
  ModelCatalog,
  NewDiscussionDraft,
  Place,
  PromptStage,
  QuitRequest,
  Repository,
  ReviewCenter,
  ReviewSummary,
  ReviewVerdict,
  RunningTask,
  Situation,
  Startup,
  State,
  Step,
  TaskSummary,
  ThemePreference,
  Transcript,
  TranscriptEvent,
  Update,
} from "@/lib/wails";
import { asPlaceKind, asPRState, asTaskStage, asThemePreference, sessionKey } from "@/lib/wails";
import { allowedInWelcome, welcomeMode } from "@/lib/welcome";
import { firstPRTab, firstTab } from "@/store/step-tab";
import {
  applyEvent,
  emptyTranscript,
  fromTranscript,
  settledQuestions,
  type TranscriptState,
} from "@/store/transcript";

export type { SettingsSection } from "@/lib/locations";

/** MAX_TOASTS is how many toasts show at once; a new one pushes out the oldest. */
const MAX_TOASTS = 3;

/** PanelId is an auxiliary panel of an item: its artifacts, its reports, its documents, its details or its card. */
export type PanelId = "artifacts" | "reports" | "documents" | "details" | "card";

/** Toast is the notice of an item that left without being open, with the item as it was archived. */
export type Toast =
  | { id: string; kind: "task"; task: ArchivedTask }
  | { id: string; kind: "review"; review: ArchivedReview }
  | { id: string; kind: "discussion"; discussion: ArchivedDiscussion }
  /** deploy is the end of a deploy whose merge the app made. */
  | { id: string; kind: "deploy"; deploy: DeployFinished };

/** StepTab is the conversation of a step on screen: the agent that implements it, or the one that reviews it. */
export type StepTab = "implementer" | "reviewer";

/** stepTabKey identifies the tabs of one step: a task and the number of the step. */
export function stepTabKey(taskId: string, step: number): string {
  return `${taskId}|${step}`;
}

/** PR_TAB_SLOT is the slot of the tabs of the review of the pull request: they share openStepTab with the steps, under a slot no step has. */
export const PR_TAB_SLOT = 0;

/** PromptEdit is a prompt open in the editor: the text it opened with and the text it has now. */
export interface PromptEdit {
  stage: PromptStage;
  original: string;
  text: string;
}

/** CardRef names a card of a board: the board and the key of its issue. */
export interface CardRef {
  boardId: string;
  key: string;
}

/** PendingStart is a card whose Start task waits for the clone of its repository. */
export interface PendingStart extends CardRef {
  repositoryId: string;
}

/**
 * TextDraft is a text of a review or of a draft of a discussion the user is
 * editing, and the revision it was typed against.
 */
export interface TextDraft {
  text: string;
  /** revision is the revision of the text the draft was typed on; another one makes the draft stale. */
  revision: number;
}

/** NewDiscussionRef is what the dialog that creates a discussion opens for: a board and the cards picked on it. */
export interface NewDiscussionRef {
  boardId: string;
  cardKeys: string[];
  /** askBoard is the dialog asking which board: opened from a place without a board, with more than one board. */
  askBoard: boolean;
}

/**
 * PublishAttempt is what the publish dialog held when a publication failed: the pass, the verdict and
 * the summary box, so the dialog opens again on the same choices.
 */
export interface PublishAttempt {
  pass: number;
  verdict: ReviewVerdict | null;
  withSummary: boolean;
}

/** ReviewDialog is the dialog of a review that is open: the publication or another pass. */
export interface ReviewDialog {
  reviewId: string;
  kind: "publish" | "again";
}

/** DiscussionDialog is the dialog of a discussion that is open: archiving, deleting or grouping drafts. */
export interface DiscussionDialog {
  discussionId: string;
  kind: "archive" | "delete" | "group";
}

/** PullRef names one pull request: the repository it belongs to and its number. */
export interface PullRef {
  repositoryId: string;
  number: number;
}

/**
 * EarlierConversation is a conversation of a task read from Details in place of the one of its
 * place: the stage of its session, and whether it was opened with the panel open.
 */
export interface EarlierConversation {
  taskId: string;
  stage: string;
  /** from is "panel" when the panel stayed open beside the conversation, where the focus returns. */
  from: "panel" | null;
}

/**
 * SubagentConversation is the conversation of a subagent read in place of the one it came from.
 */
export interface SubagentConversation {
  itemId: string;
  stage: string;
  /** toolUseId is the Agent/Task call that started the subagent. */
  toolUseId: string;
  /** offset is where the subagent row was from the top of the conversation, px; null when it opened from the list. */
  offset: number | null;
}

/** SubagentReturn is where the conversation of an item goes back to after a subagent was read. */
export type SubagentReturn = SubagentConversation;

/** AppError is what the app notice says of an action that failed: which action, and what happened. */
export interface AppError {
  /** label is the action that failed, with its item: "Couldn't pause Rate limit per API key". */
  label: string;
  /** detail is the message of the failure and, when the action has one, what to do. */
  detail: string;
}

export interface AppStore {
  /** startup is where the startup of the app stands; null before the first answer. */
  startup: Startup | null;
  /** startupTheme is the theme chosen before the first state, sent once it arrives. */
  startupTheme: ThemePreference | null;
  app: State | null;
  /** error is the failure the app notice shows, until it is dismissed or the next one replaces it. */
  error: AppError | null;
  /** location is the place on screen. */
  location: Location;
  /** back are the places behind the current one, the most recent last; forward the ones ahead, the nearest last. */
  back: Location[];
  forward: Location[];
  /** panel is the auxiliary panel open in the place on screen, null when none is; every navigation closes it. */
  panel: PanelId | null;
  /**
   * panelDocument is the document the panel opens at, in place of its list: the one Open in
   * Artifacts or Open in Details of a marker of the conversation asked for. The panel takes it and
   * clears it.
   */
  panelDocument: string | null;
  /**
   * earlierConversation is a conversation of the task that is not the one of its place, read from
   * Details; every navigation clears it, and it is never stacked nor stored.
   */
  earlierConversation: EarlierConversation | null;
  /**
   * subagentConversation is the conversation of a subagent, read in place of the one it came from;
   * every navigation clears it, and it is never stacked nor stored.
   */
  subagentConversation: SubagentConversation | null;
  /**
   * subagentReturn is where the conversation the subagent was read from goes back to: the call and
   * the distance of its row from the top. The conversation that finds it takes it, once.
   */
  subagentReturn: SubagentReturn | null;
  /**
   * pendingFocus is where the focus goes once the new place is on screen: its title, the back or
   * forward button, what the situation of a task or a review asks (request), which the screen of
   * the item settles, the open page of the navigation of Settings (nav), or the node the step
   * graph last held, which the graph settles (graph).
   */
  pendingFocus: "title" | "back" | "forward" | "request" | "nav" | "graph" | null;
  /** sidebarRail is the sidebar collapsed into its strip; kept across runs. */
  sidebarRail: boolean;
  /** toasts are the notices of items that left without being open, the oldest first, three at most. */
  toasts: Toast[];
  /** announcement is the text the live region says now; id changes with every announcement, so the same text is said again. */
  announcement: { id: number; text: string } | null;
  /** expectGone is the item the user just asked to remove, whose page is not announced. */
  expectGone: string | null;
  /** machineNoticeDismissed is the notice of the machine dismissed; it holds until the next opening and is never stored. */
  machineNoticeDismissed: boolean;
  /** updateLater is the user answered Later to the restart the installed version asks for; it lasts until the app closes, which the restart is. */
  updateLater: boolean;
  /** transcripts and drafts are keyed by sessionKey: a task has one per stage. */
  transcripts: Record<string, TranscriptState>;
  drafts: Record<string, string>;
  /** attachments are the images attached to the message being written, by the same key as drafts; they stay in memory. */
  attachments: Record<string, Attachment[]>;
  /** markerRequest is a marker of a task the conversation opens and focuses: the last one of its type. */
  markerRequest: { taskId: string; type: MarkerType } | null;
  /**
   * pendingRequestFocus is where the focus goes once the conversation of a task, left the graph
   * for, is ready: the target of the Show of its request bar. The request bar of the conversation
   * takes it and clears it; every other navigation clears it too.
   */
  pendingRequestFocus: RequestFocus | null;
  /**
   * draftRequest is a draft of a discussion the drafts card opens and focuses once it holds it: the
   * epic a grouping just made. The card takes it and clears it.
   */
  draftRequest: { discussionId: string; draftId: string } | null;
  /**
   * boardCardRequest is a card of a board the board view opens in its panel once it is on screen,
   * with its section expanded and the focus on its row; the view takes it and clears it. It is
   * never stacked nor stored.
   */
  boardCardRequest: CardRef | null;
  /** openStepTab is the conversation tab of a step, by stepTabKey. */
  openStepTab: Record<string, StepTab>;
  /** openStep is the step the user put on the screen of each task in implementation, by task id; never stored. */
  openStep: Record<string, number>;
  /** graphFocus is the step whose node the graph of each task last held the focus on, by task id; never stored. */
  graphFocus: Record<string, number>;
  /** prDrafts is the pull request the user is editing, by task id. */
  prDrafts: Record<string, PrDraft>;
  /**
   * questionChoices are the choices of a pending question card, by its requestId, shared by the card
   * and the composer that answers it: by the index of each question, the labels picked and the text
   * of Other… (QuestionChoices of features/chat/composer.ts). The choices of an answer on its way
   * stay, so the card keeps showing them; a question's entry goes away when the conversation marks
   * the question answered or cancelled.
   */
  questionChoices: Record<string, Record<number, { labels: string[]; other: string | null }>>;
  /**
   * questionSending are the pending questions whose answer is on its way, by requestId, sent from
   * the card or from the composer: the card shows it sending and neither sends it again. A question
   * leaves it when the send fails or when the conversation marks it answered or cancelled.
   */
  questionSending: Record<string, true>;
  /** newTaskOpen is the creation dialog being open. */
  newTaskOpen: boolean;
  /** newTaskCard is the card the creation dialog opens for; null for a task without one. */
  newTaskCard: CardRef | null;
  /** pendingStart is a card waiting for its clone to open the creation dialog. */
  pendingStart: PendingStart | null;
  /** startReview is the pull request the dialog that starts a review opens for. */
  startReview: PullRef | null;
  /** pendingReview is a pull request waiting for the clone of its repository to open the dialog. */
  pendingReview: PullRef | null;
  /**
   * publishAttempts are the failed publications by review id, until one succeeds. Kept for the run
   * of the app only.
   */
  publishAttempts: Record<string, PublishAttempt>;
  /**
   * reviewDialog is the publish or Review again dialog that is open, null when none is. The bar, the
   * ⋯ and Ctrl+Enter open them, so the state lives here; it is neither in the stack nor stored.
   */
  reviewDialog: ReviewDialog | null;
  /**
   * discussionDialog is the archive, delete or group dialog of a discussion that is open, null when
   * none is. The bar and the ⋯ open them, so the state lives here; it is neither in the stack nor
   * stored.
   */
  discussionDialog: DiscussionDialog | null;
  /** newDiscussion is what the dialog that creates a discussion is open for, null when it is closed. */
  newDiscussion: NewDiscussionRef | null;
  /**
   * textDrafts are the texts the user is editing, by
   * `${reviewId}|${pass}|${number}` and `${reviewId}|${pass}|summary` for a
   * review, and `${discussionId}|${draftId}|title` and `|body` for a draft of
   * a discussion.
   */
  textDrafts: Record<string, TextDraft>;
  /** sidebarCollapsed are the ids of the sidebar nodes the user collapsed; kept across runs. */
  sidebarCollapsed: ReadonlySet<string>;
  /**
   * lastRepositoryId is the repository of the last task created in this run of
   * the app, which preselects the dialog when nothing before it does.
   */
  lastRepositoryId: string | null;
  historyQuery: string;
  /** leftovers are what git couldn't remove when an item was deleted, by its id, while the app runs. */
  leftovers: Readonly<Record<string, readonly Leftover[]>>;
  /**
   * flashing are the situations that just started while the user was looking,
   * by id, for the brief highlight.
   */
  flashing: ReadonlySet<string>;
  /** promptEdit is the prompt open in the editor, null when the editor is closed. */
  promptEdit: PromptEdit | null;
  /** pendingLeave is the navigation that waits for the user to discard the unsaved edit of a prompt. */
  pendingLeave: (() => void) | null;
  /**
   * promptReturn is the prompt whose page the user just left for the list: the list puts the focus
   * on its row and clears it.
   */
  promptReturn: PromptStage | null;
  /** olderLists are the lists of the History beyond the window that History asked the Go for, by query and repository. */
  olderLists: Readonly<Record<OlderKey, OlderList>>;
  /** olderArchived are the archived items brought from beyond the window, by id, while the app runs. */
  olderArchived: OlderArchived;
  /** archivedLookups are the archived items asked for by id: loading while the Go answers, missing when no item has the id. */
  archivedLookups: Readonly<Record<string, "loading" | "missing">>;
  /** historyFocus is where History puts the focus when it opens next: an entry id, or "search". */
  historyFocus: string | null;

  applyStartup: (next: Startup) => void;
  chooseStartupTheme: (preference: ThemePreference) => void;
  clearStartupTheme: () => void;
  applyState: (next: State) => void;
  setError: (error: AppError | null) => void;

  /** go opens a place: the current one goes behind it and whatever was ahead is dropped. */
  go: (
    location: Location,
    options?: { focus?: "title" | "back" | "forward" | "nav" | "graph" },
  ) => void;
  /** goBack opens the nearest place behind the current one that still exists; with none, nothing happens. */
  goBack: (options?: { focus?: "title" | "back" }) => void;
  /** goForward opens the nearest place ahead of the current one that still exists; with none, nothing happens. */
  goForward: (options?: { focus?: "title" | "forward" }) => void;
  clearPendingFocus: () => void;
  /** requestMarkerOpen asks the conversation of a task to open and focus its last marker of a type. */
  requestMarkerOpen: (taskId: string, type: MarkerType) => void;
  clearMarkerRequest: () => void;
  /** requestDraft asks the drafts card of a discussion to open and focus one of its drafts. */
  requestDraft: (discussionId: string, draftId: string) => void;
  clearDraftRequest: () => void;
  /** openBoardCard opens a board with one of its cards in the panel. */
  openBoardCard: (boardId: string, key: string) => void;
  clearBoardCardRequest: () => void;
  /** openPanel opens an auxiliary panel of the place on screen, closing the one open; null closes it. */
  openPanel: (panel: PanelId | null) => void;
  /** openPanelAt opens an auxiliary panel of the place on screen already at one of its documents. */
  openPanelAt: (panel: PanelId, file: string) => void;
  clearPanelDocument: () => void;
  /** openEarlierConversation puts an earlier conversation of a task in place of the one of its place. */
  openEarlierConversation: (taskId: string, stage: string, fromPanel: boolean) => void;
  /** closeEarlierConversation brings back the conversation of the place. */
  closeEarlierConversation: () => void;
  /** openSubagentConversation puts the conversation of a subagent in place of the one it came from. */
  openSubagentConversation: (value: SubagentConversation) => void;
  /** closeSubagentConversation brings back the conversation the subagent came from, and keeps where to land in it. */
  closeSubagentConversation: () => void;
  /** clearSubagentReturn drops where the conversation was to land, once it did. */
  clearSubagentReturn: () => void;
  toggleSidebarRail: () => void;
  /** announce has the live region say a text, even the same one again. */
  announce: (text: string) => void;
  /** deferUpdateRestart answers Later to the restart the installed version asks for. */
  deferUpdateRestart: () => void;
  openTask: (id: string) => void;
  /** openNewTask opens the creation dialog, for a card when one is given. */
  openNewTask: (card?: CardRef) => void;
  closeNewTask: () => void;
  setPendingStart: (pending: PendingStart | null) => void;
  openBoard: (id: string) => void;
  openReviews: () => void;
  /** openDeploys opens Deploys, on the panel of an environment when a target is given. */
  openDeploys: (target?: DeployTarget) => void;
  openReview: (id: string) => void;
  openArchivedReview: (id: string) => void;
  /** openStartReview opens the dialog that starts a review of a pull request. */
  openStartReview: (pull: PullRef) => void;
  closeStartReview: () => void;
  /** setPublishAttempt keeps what a failed publication held, or forgets it with null. */
  setPublishAttempt: (reviewId: string, attempt: PublishAttempt | null) => void;
  openReviewDialog: (reviewId: string, kind: ReviewDialog["kind"]) => void;
  closeReviewDialog: () => void;
  openDiscussionDialog: (discussionId: string, kind: DiscussionDialog["kind"]) => void;
  closeDiscussionDialog: () => void;
  setPendingReview: (pending: PullRef | null) => void;
  openDiscussion: (id: string) => void;
  openArchivedDiscussion: (id: string) => void;
  /** openNewDiscussion opens the dialog that creates a discussion of a board. */
  openNewDiscussion: (ref: NewDiscussionRef) => void;
  closeNewDiscussion: () => void;
  setTextDraft: (key: string, draft: TextDraft) => void;
  clearTextDraft: (key: string) => void;
  toggleSidebarNode: (id: string) => void;
  /** expandSidebarNodes opens the given nodes of the sidebar, leaving the others as they are. */
  expandSidebarNodes: (ids: readonly string[]) => void;
  /** rememberRepository keeps the repository a task was just created in. */
  rememberRepository: (id: string) => void;
  beginTranscript: (taskId: string, stage: string) => void;
  setTranscript: (transcript: Transcript) => void;
  applyTranscriptEvent: (event: TranscriptEvent) => void;
  /** failTranscript records why the conversation of a stage could not be read. */
  failTranscript: (taskId: string, stage: string, message: string) => void;
  dropTranscript: (taskId: string, stage: string) => void;
  setDraft: (taskId: string, stage: string, text: string) => void;
  addAttachments: (taskId: string, stage: string, list: readonly Attachment[]) => void;
  /** removeAttachment takes one image off the message and frees its URL. */
  removeAttachment: (taskId: string, stage: string, id: string) => void;
  /** removeAttachments takes the images with the ids off the message and frees their URLs; the others stay. */
  removeAttachments: (taskId: string, stage: string, ids: readonly string[]) => void;
  selectStepTab: (taskId: string, step: number, tab: StepTab) => void;
  setPrDraft: (taskId: string, draft: PrDraft) => void;
  /** setQuestionChoices keeps what the card of a pending question has chosen. */
  setQuestionChoices: (
    requestId: string,
    choices: Record<number, { labels: string[]; other: string | null }>,
  ) => void;
  /** setQuestionSending marks a question's answer as on its way, or no longer. */
  setQuestionSending: (requestId: string, sending: boolean) => void;
  clearPrDraft: (taskId: string) => void;

  openHistory: () => void;
  openArchived: (id: string) => void;
  /** openInHistory opens the History on the row of an item that was just archived, with the search cleared. */
  openInHistory: (kind: FreshItem["kind"], id: string) => void;
  setHistoryQuery: (query: string) => void;
  /** clearHistoryFocus says History took the focus it was asked to put. */
  clearHistoryFocus: () => void;
  /** pushDeployToast puts the end of a deploy on screen as a toast. */
  pushDeployToast: (event: DeployFinished) => void;
  /** dismissToast takes a toast off the screen. */
  dismissToast: (id: string) => void;
  /** dismissMachineNotice hides the notice of the machine until the next opening. */
  dismissMachineNotice: () => void;

  flashSituation: (id: string) => void;
  unflashSituation: (id: string) => void;
  /** selectStep puts a step of a task in implementation on screen. */
  selectStep: (taskId: string, step: number) => void;
  /**
   * openStepGraph opens the step graph of a task, with the focus on the node it last held; in the
   * plan stage, on the proposal a card asked for, or on the default view without one.
   */
  openStepGraph: (taskId: string, proposal?: number) => void;
  /** leaveStepGraph opens the conversation of the place of a task in place of its graph. */
  leaveStepGraph: (taskId: string, focus: "title" | null) => void;
  /**
   * leaveGraphToRequest opens the conversation of a task in place of its graph and, once it is
   * ready, takes the focus where its request asks it.
   */
  leaveGraphToRequest: (taskId: string, target: RequestFocus) => void;
  /** clearPendingRequestFocus drops the focus the conversation of a task was to take. */
  clearPendingRequestFocus: () => void;
  /**
   * openStepConversation opens the conversation of a step of a task, on a tab, or on the tab the
   * step would open on when tab is null; the place on screen goes behind it.
   */
  openStepConversation: (
    taskId: string,
    step: number,
    tab: StepTab | null,
    focus: "title" | null,
  ) => void;
  /** setGraphFocus keeps the node the graph of a task holds the focus on. */
  setGraphFocus: (taskId: string, step: number) => void;
  /** openSituation opens an item where one of its situations is. */
  openSituation: (itemId: string, place: Place) => void;

  openSettings: (section?: SettingsSection, focus?: "nav" | null) => void;
  closeSettings: () => void;
  selectSettingsSection: (section: SettingsSection) => void;
  startPromptEdit: (stage: PromptStage, text: string) => void;
  setPromptEditText: (text: string) => void;
  /** cancelPromptEdit closes the editor, asking first when there are changes. */
  cancelPromptEdit: () => void;
  /** finishPromptEdit closes the editor after a save, with nothing left to lose. */
  finishPromptEdit: () => void;
  confirmLeave: () => void;
  cancelLeave: () => void;
  setPromptReturn: (stage: PromptStage | null) => void;
}

/** OlderKey names a list of the History beyond the window: the query and the repository it filters by. */
export type OlderKey = string;

/** OlderList is what History asked the Go for beyond the window, for one query and repository. */
export interface OlderList {
  /** ids are the items loaded, in the order the pages came. */
  ids: readonly string[];
  /** next is the cursor of the next page; null once everything came. */
  next: { before: string; beforeId: string } | null;
  /** matched is how many items of the whole History match; null before the first answer. */
  matched: number | null;
  status: "idle" | "loading" | "error";
  /** error is the message of the last page that failed; "" otherwise. */
  error: string;
}

/** OlderArchived are the archived items History brought from beyond the window, by id, while the app runs. */
export interface OlderArchived {
  tasks: Readonly<Record<string, ArchivedTask>>;
  reviews: Readonly<Record<string, ArchivedReview>>;
  discussions: Readonly<Record<string, ArchivedDiscussion>>;
}

/** PrDraft is the title and the description of a pull request being edited. */
export interface PrDraft {
  title: string;
  body: string;
}

function tasksOf(state: State | null): readonly TaskSummary[] {
  return state?.tasks ?? NO_TASKS;
}

function findTask(state: State | null, id: string | null): TaskSummary | null {
  return tasksOf(state).find((task) => task.id === id) ?? null;
}

function historyOf(state: State | null): readonly ArchivedTask[] {
  return state?.history ?? NO_HISTORY;
}

function reviewsOf(state: State | null): readonly ReviewSummary[] {
  return state?.reviews ?? NO_REVIEWS;
}

function findReview(state: State | null, id: string | null): ReviewSummary | null {
  return reviewsOf(state).find((review) => review.id === id) ?? null;
}

function reviewHistoryOf(state: State | null): readonly ArchivedReview[] {
  return state?.reviewHistory ?? NO_REVIEW_HISTORY;
}

const NO_HISTORY_SUMMARY: HistorySummary = {
  tasks: 0,
  reviews: 0,
  discussions: 0,
  oldest: "",
  windowStart: "",
};

const NO_OLDER: OlderArchived = { tasks: {}, reviews: {}, discussions: {} };

/** findArchivedTask is an archived task of the window or, after it, of what History brought from beyond it. */
export function findArchivedTask(
  state: State | null,
  older: OlderArchived,
  id: string | null,
): ArchivedTask | null {
  if (id === null) {
    return null;
  }
  return historyOf(state).find((entry) => entry.id === id) ?? older.tasks[id] ?? null;
}

/** findArchivedReview is an archived review of the window or, after it, of what History brought from beyond it. */
export function findArchivedReview(
  state: State | null,
  older: OlderArchived,
  id: string | null,
): ArchivedReview | null {
  if (id === null) {
    return null;
  }
  return reviewHistoryOf(state).find((review) => review.id === id) ?? older.reviews[id] ?? null;
}

function discussionsOf(state: State | null): readonly DiscussionSummary[] {
  return state?.discussions ?? NO_DISCUSSIONS;
}

function findDiscussion(state: State | null, id: string | null): DiscussionSummary | null {
  return discussionsOf(state).find((discussion) => discussion.id === id) ?? null;
}

function discussionHistoryOf(state: State | null): readonly ArchivedDiscussion[] {
  return state?.discussionHistory ?? NO_DISCUSSION_HISTORY;
}

/** findArchivedDiscussion is an archived discussion of the window or, after it, of what History brought from beyond it. */
export function findArchivedDiscussion(
  state: State | null,
  older: OlderArchived,
  id: string | null,
): ArchivedDiscussion | null {
  if (id === null) {
    return null;
  }
  return (
    discussionHistoryOf(state).find((discussion) => discussion.id === id) ??
    older.discussions[id] ??
    null
  );
}

// The items that show up in a history between two snapshots were archived while the user was
// watching, which is what a toast says.
function newlyArchived<T extends { id: string }>(previous: readonly T[], next: readonly T[]): T[] {
  const known = new Set(previous.map((entry) => entry.id));
  return next.filter((entry) => !known.has(entry.id));
}

const NO_ARCHIVED: Toast[] = [];

// newlyArchivedOf are the toasts of what the new state archived since the last: tasks, then
// reviews, then discussions.
function newlyArchivedOf(previous: State, next: State): Toast[] {
  return [
    ...newlyArchived(historyOf(previous), historyOf(next)).map(
      (task): Toast => ({ id: task.id, kind: "task", task }),
    ),
    ...newlyArchived(reviewHistoryOf(previous), reviewHistoryOf(next)).map(
      (review): Toast => ({ id: review.id, kind: "review", review }),
    ),
    ...newlyArchived(discussionHistoryOf(previous), discussionHistoryOf(next)).map(
      (discussion): Toast => ({ id: discussion.id, kind: "discussion", discussion }),
    ),
  ];
}

function withoutTranscript(
  transcripts: Record<string, TranscriptState>,
  key: string,
): Record<string, TranscriptState> {
  const { [key]: _dropped, ...rest } = transcripts;
  return rest;
}

// A task that is gone takes every conversation it had with it, whatever stage
// each belonged to.
function withoutTaskTranscripts(
  transcripts: Record<string, TranscriptState>,
  taskId: string,
): Record<string, TranscriptState> {
  const prefix = sessionKey(taskId, "");
  return Object.fromEntries(Object.entries(transcripts).filter(([key]) => !key.startsWith(prefix)));
}

// withoutKeys drops keys from a record; with none of them in it, the record stays the same object.
function withoutKeys<T>(record: Record<string, T>, keys: readonly string[]): Record<string, T> {
  if (!keys.some((key) => key in record)) {
    return record;
  }
  return Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));
}

// A question the conversation marks answered or cancelled takes its choices and its sending mark
// with it: the card has turned into its answer.
function forgetSettled(
  state: Pick<AppStore, "questionChoices" | "questionSending">,
  entries: readonly Entry[],
): Partial<Pick<AppStore, "questionChoices" | "questionSending">> {
  const settled = settledQuestions(entries);
  if (settled.length === 0) {
    return {};
  }
  return {
    questionChoices: withoutKeys(state.questionChoices, settled),
    questionSending: withoutKeys(state.questionSending, settled),
  };
}

// The tab a situation of a step asks for; any other place leaves the tabs alone.
function withStepTab(
  current: Record<string, StepTab>,
  taskId: string,
  place: Place,
): Record<string, StepTab> {
  switch (asPlaceKind(place.kind)) {
    case "step":
      return { ...current, [stepTabKey(taskId, place.step)]: "implementer" };
    case "step_review":
      return { ...current, [stepTabKey(taskId, place.step)]: "reviewer" };
    case "pr_fix":
      return { ...current, [stepTabKey(taskId, PR_TAB_SLOT)]: "implementer" };
    case "pr":
      return { ...current, [stepTabKey(taskId, PR_TAB_SLOT)]: "reviewer" };
    case "stage":
    case "review":
    case "discussion":
      return current;
  }
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

/** SavedNav is the history of places as it is kept between runs. */
interface SavedNav {
  back: Location[];
  current: Location;
}

function isSavedNav(value: unknown): value is SavedNav {
  return (
    typeof value === "object" &&
    value !== null &&
    "back" in value &&
    "current" in value &&
    isLocationList(value.back) &&
    isLocation(value.current)
  );
}

/** initialNav is the history of places the app opens with: Home, with the places of the last run behind it. */
export function initialNav(): Pick<AppStore, "location" | "back" | "forward"> {
  const saved = readStored<SavedNav>(NAV_STACK_KEY, { back: [], current: HOME }, isSavedNav);
  const back = saved.current.kind === "home" ? saved.back : [...saved.back, saved.current];
  return { location: HOME, back: back.slice(-NAV_LIMIT), forward: [] };
}

function isActiveItemLocation(value: unknown): value is Location {
  return isLocation(value) && isActiveItem(value);
}

/** readLastItem is the last active item opened, kept between runs; null when there is none. */
export function readLastItem(): Location | null {
  return readStored<Location | null>(LAST_ITEM_KEY, null, isActiveItemLocation);
}

// persistNav keeps the history of places for the next run, without the pages
// of items that left, which are never revisited, and the last active item
// opened.
function persistNav(state: Pick<AppStore, "location" | "back">): void {
  const current = state.location.kind === "gone" ? HOME : withoutFresh(state.location);
  const saved: SavedNav = {
    back: state.back.filter((place) => place.kind !== "gone"),
    current,
  };
  writeStored(NAV_STACK_KEY, saved);
  if (isActiveItem(state.location)) {
    writeStored(LAST_ITEM_KEY, state.location);
  }
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

// A new set every time the collapsed nodes change, kept for the next run.
function storeCollapsed(collapsed: Set<string>): Set<string> {
  writeStored(SIDEBAR_COLLAPSED_KEY, [...collapsed]);
  return collapsed;
}

// What the app shows of the tasks, as it stands with none of them on screen.
// A situation of a step, or of its reviewer, puts that step on screen.
function withStepOf(place: Place): number | null {
  switch (asPlaceKind(place.kind)) {
    case "step":
    case "step_review":
      return place.step;
    default:
      return null;
  }
}

function initialTaskUi(): Pick<
  AppStore,
  | "transcripts"
  | "drafts"
  | "attachments"
  | "markerRequest"
  | "pendingRequestFocus"
  | "draftRequest"
  | "boardCardRequest"
  | "openStepTab"
  | "openStep"
  | "graphFocus"
  | "prDrafts"
  | "questionChoices"
  | "questionSending"
  | "newTaskOpen"
  | "newTaskCard"
  | "pendingStart"
  | "startReview"
  | "pendingReview"
  | "publishAttempts"
  | "reviewDialog"
  | "discussionDialog"
  | "newDiscussion"
  | "textDrafts"
  | "lastRepositoryId"
  | "historyQuery"
  | "historyFocus"
  | "leftovers"
  | "flashing"
> {
  return {
    transcripts: {},
    drafts: {},
    attachments: {},
    markerRequest: null,
    pendingRequestFocus: null,
    draftRequest: null,
    boardCardRequest: null,
    openStepTab: {},
    openStep: {},
    graphFocus: {},
    prDrafts: {},
    questionChoices: {},
    questionSending: {},
    newTaskOpen: false,
    newTaskCard: null,
    pendingStart: null,
    startReview: null,
    pendingReview: null,
    publishAttempts: {},
    reviewDialog: null,
    discussionDialog: null,
    newDiscussion: null,
    textDrafts: {},
    lastRepositoryId: null,
    historyQuery: "",
    historyFocus: null,
    leftovers: {},
    flashing: new Set<string>(),
  };
}

/** Navigation is the part of the store a navigation changes. */
type Navigation = Pick<
  AppStore,
  | "location"
  | "back"
  | "forward"
  | "panel"
  | "earlierConversation"
  | "subagentConversation"
  | "subagentReturn"
  | "pendingFocus"
  | "pendingRequestFocus"
  | "promptEdit"
  | "boardCardRequest"
>;

// beside drops the places at the end of a history that are the place on
// screen, which Back or Forward would only open again: leaving the page of an
// item that left stacks nothing, so the place it opens may already be the
// last one behind it. The same list comes back when nothing is dropped.
function beside(places: Location[], location: Location): Location[] {
  const end = places.reduce(
    (kept, place, at) => (sameLocation(place, location) ? kept : at + 1),
    0,
  );
  return end === places.length ? places : places.slice(0, end);
}

// navigate opens a place. The same place only takes the new one (a page of
// Settings changes without stacking); another pushes the current one behind it,
// unless it is the page of an item that left, which is never revisited, and
// drops whatever was ahead. A card a board was asked to open, and never got to, is dropped with it.
function navigate(
  state: AppStore,
  location: Location,
  focus: AppStore["pendingFocus"],
): Navigation {
  const common = {
    location,
    panel: null,
    earlierConversation: null,
    subagentConversation: null,
    subagentReturn: null,
    pendingFocus: focus,
    pendingRequestFocus: null,
    promptEdit: null,
    boardCardRequest: null,
  };
  if (sameLocation(state.location, location)) {
    return {
      ...common,
      back: beside(state.back, location),
      forward: beside(state.forward, location),
    };
  }
  const back =
    state.location.kind === "gone"
      ? state.back
      : [...state.back, withoutFresh(state.location)].slice(-NAV_LIMIT);
  return { ...common, back: beside(back, location), forward: [] };
}

// keptOut is whether the welcome mode does not keep a place: it opens the Home instead.
function keptOut(app: State | null, place: Location): boolean {
  return app !== null && welcomeMode(app) && !allowedInWelcome(app, place);
}

// reachable is whether Back or Forward can go to a place: it still exists and
// is not the place on screen, which a place that left between them can hide
// from beside.
function reachable(
  app: State | null,
  older: OlderArchived,
  place: Location,
  current: Location,
): boolean {
  return locationExists(app, place, older) && !sameLocation(place, current) && !keptOut(app, place);
}

// travel opens the nearest place behind (or ahead of) the current one it can
// reach, dropping the ones it cannot; the current one goes to the other side,
// unless it is the page of an item that left. Null when there is nowhere to go.
function travel(
  state: AppStore,
  direction: "back" | "forward",
  focus: AppStore["pendingFocus"],
): Navigation | null {
  const from = direction === "back" ? state.back : state.forward;
  const to = direction === "back" ? state.forward : state.back;
  const index = from.reduce(
    (found, place, at) =>
      reachable(state.app, state.olderArchived, place, state.location) ? at : found,
    -1,
  );
  const place = from[index];
  if (place === undefined) {
    return null;
  }
  const rest = from.slice(0, index);
  const behind =
    state.location.kind === "gone" ? to : [...to, withoutFresh(state.location)].slice(-NAV_LIMIT);
  const location = place;
  return {
    location,
    back: beside(direction === "back" ? rest : behind, location),
    forward: beside(direction === "back" ? behind : rest, location),
    panel: null,
    earlierConversation: null,
    subagentConversation: null,
    subagentReturn: null,
    pendingFocus: focus,
    pendingRequestFocus: null,
    promptEdit: null,
    boardCardRequest: null,
  };
}

// keptEarlier is the earlier conversation once a new state arrives: it closes when its task or its
// session is gone, as a discarded session is.
function keptEarlier(next: State, earlier: EarlierConversation | null): EarlierConversation | null {
  if (earlier === null) {
    return null;
  }
  const task = findTask(next, earlier.taskId);
  const kept = (task?.conversations ?? []).some(
    (conversation) => conversation.stage === earlier.stage,
  );
  return kept ? earlier : null;
}

// itemExists tells whether the state has the task, the review or the discussion.
function itemExists(state: State, id: string): boolean {
  return (
    findTask(state, id) !== null ||
    findReview(state, id) !== null ||
    findDiscussion(state, id) !== null
  );
}

// keptConversations is the conversation of a subagent, and where one that was read lands, once a
// new state arrives: they go with their item, which may have left the window.
function keptConversations(
  next: State,
  conversation: SubagentConversation | null,
  landing: SubagentReturn | null,
): { subagentConversation: SubagentConversation | null; subagentReturn: SubagentReturn | null } {
  const there = (value: SubagentConversation | null) =>
    value !== null && itemExists(next, value.itemId) ? value : null;
  return { subagentConversation: there(conversation), subagentReturn: there(landing) };
}

// gone is the page of an item that left, with what the state no longer has of
// it: the name its page says and the board it lived under.
function gone(
  item: GoneLocation["item"],
  id: string,
  name: string,
  boardId: string,
  pr?: GoneLocation["pr"],
): GoneLocation {
  return pr === undefined
    ? { kind: "gone", item, id, name, boardId }
    : { kind: "gone", item, id, name, boardId, pr };
}

// The place on screen once a new state arrives. An archived item that left
// goes back to the History; an active item or a board that was there and is
// no longer becomes the page of what left. An item that was not in the
// previous state is not treated as gone: it was just created.
function placeIn(
  prev: State | null,
  next: State,
  location: Location,
  cache: Pick<AppStore, "olderArchived" | "archivedLookups">,
): Location {
  // An archived item stays while the window or the cache has it, while the Go is looking for it,
  // and in the first state, when the item may simply be beyond the window: its page asks by id.
  const stays = (id: string, found: unknown): boolean =>
    found !== null || cache.archivedLookups[id] === "loading" || prev === null;
  switch (location.kind) {
    case "archived-task":
      return stays(location.id, findArchivedTask(next, cache.olderArchived, location.id))
        ? location
        : { kind: "history" };
    case "archived-review":
      return stays(location.id, findArchivedReview(next, cache.olderArchived, location.id))
        ? location
        : { kind: "history" };
    case "archived-discussion":
      return stays(location.id, findArchivedDiscussion(next, cache.olderArchived, location.id))
        ? location
        : { kind: "history" };
    case "task": {
      const task = findTask(prev, location.id);
      if (task === null || findTask(next, location.id) !== null) {
        return location;
      }
      const boardId = boardOfRepository(prev, task.repositoryId)?.id ?? "";
      const state = task.pr === null ? "" : asPRState(task.pr.prState);
      const pr =
        task.pr !== null && task.pr.prNumber > 0 && state !== ""
          ? { number: task.pr.prNumber, state }
          : null;
      return gone("task", task.id, task.name, boardId, pr);
    }
    case "review": {
      const review = findReview(prev, location.id);
      if (review === null || findReview(next, location.id) !== null) {
        return location;
      }
      return gone("review", review.id, reviewName(review), "");
    }
    case "discussion": {
      const discussion = findDiscussion(prev, location.id);
      if (discussion === null || findDiscussion(next, location.id) !== null) {
        return location;
      }
      return gone("discussion", discussion.id, discussion.title, discussion.boardId);
    }
    case "board": {
      const board = findBoard(prev, location.id);
      if (board === null || findBoard(next, location.id) !== null) {
        return location;
      }
      return gone("board", board.id, board.title, "");
    }
    case "home":
    case "reviews":
    case "deploys":
    case "history":
    case "settings":
    case "gone":
      return location;
  }
}

// withoutVanishedGraph is the conversation of a task in place of its step graph once the task no
// longer has one; any other place stays as it is.
function withoutVanishedGraph(app: State, location: Location): Location {
  if (location.kind !== "task" || location.graph !== true) {
    return location;
  }
  const task = findTask(app, location.id);
  return task === null || hasStepGraph(task) ? location : { kind: "task", id: location.id };
}

export const useAppStore = create<AppStore>()((set, get) => {
  // leave runs a navigation that takes the prompt editor off the screen. With an
  // unsaved edit, the navigation waits for the user to agree to lose it.
  const leave = (navigate: () => void) => {
    const edit = get().promptEdit;
    if (edit !== null && edit.text !== edit.original) {
      set({ pendingLeave: navigate });
      return;
    }
    set({ promptEdit: null });
    navigate();
  };

  const go: AppStore["go"] = (location, options) =>
    leave(() =>
      set((state) =>
        navigate(state, keptOut(state.app, location) ? HOME : location, options?.focus ?? null),
      ),
    );

  // A step through the history with nowhere to go does nothing, so it never
  // asks the user about an unsaved edit either.
  const step = (direction: "back" | "forward", focus: AppStore["pendingFocus"]): boolean => {
    if (travel(get(), direction, focus) === null) {
      return false;
    }
    leave(() => set((state) => travel(state, direction, focus) ?? {}));
    return true;
  };

  return {
    startup: null,
    startupTheme: null,
    app: null,
    error: null,
    ...initialNav(),
    panel: null,
    panelDocument: null,
    earlierConversation: null,
    subagentConversation: null,
    subagentReturn: null,
    pendingFocus: null,
    sidebarRail: readStored(SIDEBAR_RAIL_KEY, false, isBoolean),
    toasts: [],
    announcement: null,
    expectGone: null,
    machineNoticeDismissed: false,
    updateLater: false,
    promptEdit: null,
    pendingLeave: null,
    promptReturn: null,
    olderLists: {},
    olderArchived: NO_OLDER,
    archivedLookups: {},
    sidebarCollapsed: new Set(readStored(SIDEBAR_COLLAPSED_KEY, [], isStringList)),
    ...initialTaskUi(),

    applyStartup: (next) => set({ startup: next }),
    chooseStartupTheme: (preference) => set({ startupTheme: preference }),
    clearStartupTheme: () => set({ startupTheme: null }),

    applyState: (next) => {
      set((state) => {
        // A newer version is announced once, when it becomes known, and so is each phase of its
        // installation; the page of an item that left speaks first.
        const updated = updateAnnouncement(state.app?.update, next.update);
        // With nothing registered and nothing active the Home welcomes: only the places the welcome
        // mode keeps stay, and an open prompt edit stays with Settings.
        if (welcomeMode(next)) {
          const location = allowedInWelcome(next, state.location) ? state.location : HOME;
          const keep = (place: Location) => allowedInWelcome(next, place);
          return {
            app: next,
            ...initialTaskUi(),
            location,
            back: state.back.filter(keep),
            forward: state.forward.filter(keep),
            panel: null,
            earlierConversation: null,
            subagentConversation: null,
            subagentReturn: null,
            announcement:
              updated === null
                ? state.announcement
                : { id: (state.announcement?.id ?? 0) + 1, text: updated },
            ...(location.kind === "settings" ? {} : { promptEdit: null, pendingLeave: null }),
          };
        }
        // The first snapshot brings the whole history at once; nothing in it was
        // archived under the eyes of the user.
        const archived = state.app === null ? NO_ARCHIVED : newlyArchivedOf(state.app, next);
        // A repository that is gone stops preselecting the creation dialog.
        const lastRepositoryId =
          state.lastRepositoryId !== null &&
          !(next.repositories ?? []).some((repository) => repository.id === state.lastRepositoryId)
            ? null
            : state.lastRepositoryId;
        const placed = placeIn(state.app, next, state.location, state);
        const moved = placed !== state.location;
        // A graph that no longer exists (the plan went back to planning) gives way to the
        // conversation of the place, without stacking, clearing the history or closing the panel.
        const location = withoutVanishedGraph(next, placed);
        // The first registration takes the Home of the welcome to the Home of the app: the row that
        // opened the dialog is gone, so the title takes the focus.
        const registered = welcomeMode(state.app) && location.kind === "home";
        // An item that left takes every conversation it had with it.
        const left = moved ? openItemId(state.location) : null;
        // The item archived while open has its page; every other one, a toast.
        const open = openItemId(state.location);
        const toasted = archived.filter((toast) => toast.id !== open);
        const toasts =
          toasted.length === 0 ? state.toasts : [...state.toasts, ...toasted].slice(-MAX_TOASTS);
        // The page of an item that left on its own is announced; the one the
        // user just asked to remove is not.
        const arrived = moved && location.kind === "gone" ? location : null;
        let announcement = state.announcement;
        if (arrived !== null && arrived.id !== state.expectGone) {
          announcement = {
            id: (state.announcement?.id ?? 0) + 1,
            text: goneTitle(arrived, goneOutcome(next, arrived)),
          };
        } else if (updated !== null) {
          announcement = { id: (state.announcement?.id ?? 0) + 1, text: updated };
        }
        // A review that is gone takes its failed publication and its open dialog with it.
        const reviewIds = new Set((next.reviews ?? []).map((review) => review.id));
        const attempts = Object.entries(state.publishAttempts);
        const publishAttempts = attempts.every(([id]) => reviewIds.has(id))
          ? state.publishAttempts
          : Object.fromEntries(attempts.filter(([id]) => reviewIds.has(id)));
        return {
          app: next,
          lastRepositoryId,
          publishAttempts,
          reviewDialog:
            state.reviewDialog !== null && !reviewIds.has(state.reviewDialog.reviewId)
              ? null
              : state.reviewDialog,
          location,
          // An item may have left the window since the pages were read: they start over.
          olderLists:
            state.app?.historySummary?.windowStart === next.historySummary?.windowStart
              ? state.olderLists
              : {},
          ...(registered ? { pendingFocus: "title" as const } : {}),
          back: moved ? beside(state.back, location) : state.back,
          forward: moved ? beside(state.forward, location) : state.forward,
          panel: moved ? null : state.panel,
          earlierConversation: keptEarlier(next, state.earlierConversation),
          ...keptConversations(next, state.subagentConversation, state.subagentReturn),
          toasts,
          announcement,
          expectGone: arrived === null ? state.expectGone : null,
          transcripts:
            left === null ? state.transcripts : withoutTaskTranscripts(state.transcripts, left),
        };
      });
      if (get().startupTheme === next.theme) {
        set({ startupTheme: null });
      }
    },

    setError: (error) => set({ error }),

    go,

    goBack: (options) => {
      step("back", options?.focus ?? null);
    },

    goForward: (options) => {
      step("forward", options?.focus ?? null);
    },

    clearPendingFocus: () => set({ pendingFocus: null }),

    requestMarkerOpen: (taskId, type) => set({ markerRequest: { taskId, type } }),

    clearMarkerRequest: () => set({ markerRequest: null }),

    requestDraft: (discussionId, draftId) => set({ draftRequest: { discussionId, draftId } }),

    clearDraftRequest: () => set({ draftRequest: null }),

    openBoardCard: (boardId, key) =>
      leave(() =>
        set((state) => {
          const board: Location = { kind: "board", id: boardId };
          return keptOut(state.app, board)
            ? navigate(state, HOME, null)
            : { ...navigate(state, board, null), boardCardRequest: { boardId, key } };
        }),
      ),

    clearBoardCardRequest: () => set({ boardCardRequest: null }),

    openPanel: (panel) => set({ panel, panelDocument: null }),

    openPanelAt: (panel, file) => set({ panel, panelDocument: file }),

    clearPanelDocument: () => set({ panelDocument: null }),

    openEarlierConversation: (taskId, stage, fromPanel) =>
      set({ earlierConversation: { taskId, stage, from: fromPanel ? "panel" : null } }),

    closeEarlierConversation: () => set({ earlierConversation: null }),

    openSubagentConversation: (value) => set({ subagentConversation: value, subagentReturn: null }),

    closeSubagentConversation: () =>
      set((state) => ({ subagentConversation: null, subagentReturn: state.subagentConversation })),

    clearSubagentReturn: () => set({ subagentReturn: null }),

    toggleSidebarRail: () =>
      set((state) => {
        writeStored(SIDEBAR_RAIL_KEY, !state.sidebarRail);
        return { sidebarRail: !state.sidebarRail };
      }),

    announce: (text) =>
      set((state) => ({ announcement: { id: (state.announcement?.id ?? 0) + 1, text } })),

    openTask: (id) => go(taskEntry(get().app, id)),

    openNewTask: (card) => set({ newTaskOpen: true, newTaskCard: card ?? null }),

    closeNewTask: () => set({ newTaskOpen: false, newTaskCard: null }),

    setPendingStart: (pending) => set({ pendingStart: pending }),

    openBoard: (id) => go({ kind: "board", id }),

    openReviews: () => go({ kind: "reviews" }),

    openDeploys: (target) =>
      go({ kind: "deploys", ...(target ? { target } : {}) }, { focus: "title" }),

    openReview: (id) => go({ kind: "review", id }),

    openArchivedReview: (id) => go({ kind: "archived-review", id }),

    openStartReview: (pull) => set({ startReview: pull }),

    closeStartReview: () => set({ startReview: null }),

    setPublishAttempt: (reviewId, attempt) =>
      set((state) => {
        const { [reviewId]: _dropped, ...rest } = state.publishAttempts;
        return { publishAttempts: attempt === null ? rest : { ...rest, [reviewId]: attempt } };
      }),

    openReviewDialog: (reviewId, kind) => set({ reviewDialog: { reviewId, kind } }),

    closeReviewDialog: () => set({ reviewDialog: null }),

    openDiscussionDialog: (discussionId, kind) => set({ discussionDialog: { discussionId, kind } }),

    closeDiscussionDialog: () => set({ discussionDialog: null }),

    setPendingReview: (pending) => set({ pendingReview: pending }),

    openDiscussion: (id) => go({ kind: "discussion", id }),

    openArchivedDiscussion: (id) => go({ kind: "archived-discussion", id }),

    openNewDiscussion: (ref) => set({ newDiscussion: ref }),

    closeNewDiscussion: () => set({ newDiscussion: null }),

    setTextDraft: (key, draft) =>
      set((state) => ({ textDrafts: { ...state.textDrafts, [key]: draft } })),

    clearTextDraft: (key) =>
      set((state) => {
        const { [key]: _dropped, ...rest } = state.textDrafts;
        return { textDrafts: rest };
      }),

    toggleSidebarNode: (id) =>
      set((state) => {
        const collapsed = new Set(state.sidebarCollapsed);
        if (!collapsed.delete(id)) {
          collapsed.add(id);
        }
        return { sidebarCollapsed: storeCollapsed(collapsed) };
      }),

    expandSidebarNodes: (ids) =>
      set((state) => {
        if (!ids.some((id) => state.sidebarCollapsed.has(id))) {
          return {};
        }
        const collapsed = new Set(state.sidebarCollapsed);
        for (const id of ids) {
          collapsed.delete(id);
        }
        return { sidebarCollapsed: storeCollapsed(collapsed) };
      }),

    rememberRepository: (id) => set({ lastRepositoryId: id }),

    beginTranscript: (taskId, stage) =>
      set((state) => {
        const key = sessionKey(taskId, stage);
        return {
          transcripts: {
            ...state.transcripts,
            [key]: {
              ...(state.transcripts[key] ?? emptyTranscript()),
              status: "loading",
              error: "",
              buffered: [],
            },
          },
        };
      }),

    // What arrived while loading is folded in afterwards, so the events that
    // raced with GetTranscript are neither lost nor applied out of order.
    setTranscript: (transcript) =>
      set((state) => {
        const key = sessionKey(transcript.taskId, transcript.stage);
        const buffered = state.transcripts[key]?.buffered ?? [];
        const loaded = buffered.reduce(applyEvent, fromTranscript(transcript));
        return {
          transcripts: { ...state.transcripts, [key]: loaded },
          ...forgetSettled(state, loaded.entries),
        };
      }),

    applyTranscriptEvent: (event) =>
      set((state) => {
        const key = sessionKey(event.taskId, event.stage);
        const current = state.transcripts[key];
        if (current === undefined) {
          return {};
        }
        const next =
          current.status === "loading"
            ? { ...current, buffered: [...current.buffered, event] }
            : applyEvent(current, event);
        if (next === current) {
          return {};
        }
        // A buffered event settles its question when the loaded conversation folds it in.
        const settles =
          current.status !== "loading" && event.kind === "entry" && event.entry !== null
            ? [event.entry]
            : [];
        return {
          transcripts: { ...state.transcripts, [key]: next },
          ...forgetSettled(state, settles),
        };
      }),

    failTranscript: (taskId, stage, message) =>
      set((state) => {
        const key = sessionKey(taskId, stage);
        return {
          transcripts: {
            ...state.transcripts,
            [key]: {
              ...(state.transcripts[key] ?? emptyTranscript()),
              status: "error",
              error: message,
              buffered: [],
            },
          },
        };
      }),

    dropTranscript: (taskId, stage) =>
      set((state) => ({
        transcripts: withoutTranscript(state.transcripts, sessionKey(taskId, stage)),
      })),

    setDraft: (taskId, stage, text) =>
      set((state) => ({ drafts: { ...state.drafts, [sessionKey(taskId, stage)]: text } })),
    addAttachments: (taskId, stage, list) =>
      set((state) => {
        const key = sessionKey(taskId, stage);
        return {
          attachments: {
            ...state.attachments,
            [key]: [...(state.attachments[key] ?? []), ...list],
          },
        };
      }),
    removeAttachment: (taskId, stage, id) =>
      set((state) => {
        const key = sessionKey(taskId, stage);
        const all = state.attachments[key] ?? [];
        revokeAttachments(all.filter((one) => one.id === id));
        return { attachments: { ...state.attachments, [key]: all.filter((one) => one.id !== id) } };
      }),
    removeAttachments: (taskId, stage, ids) =>
      set((state) => {
        const key = sessionKey(taskId, stage);
        const all = state.attachments[key] ?? [];
        revokeAttachments(all.filter((one) => ids.includes(one.id)));
        return {
          attachments: { ...state.attachments, [key]: all.filter((one) => !ids.includes(one.id)) },
        };
      }),

    selectStepTab: (taskId, step, tab) =>
      set((state) => ({ openStepTab: { ...state.openStepTab, [stepTabKey(taskId, step)]: tab } })),

    selectStep: (taskId, step) =>
      set((state) => ({ openStep: { ...state.openStep, [taskId]: step } })),

    openStepGraph: (taskId, proposal) =>
      go(
        { kind: "task", id: taskId, graph: true, ...(proposal === undefined ? {} : { proposal }) },
        { focus: "graph" },
      ),

    leaveStepGraph: (taskId, focus) =>
      go({ kind: "task", id: taskId }, focus === null ? {} : { focus }),

    leaveGraphToRequest: (taskId, target) => {
      const location: Location = { kind: "task", id: taskId };
      leave(() =>
        set((state) => ({
          ...navigate(state, keptOut(state.app, location) ? HOME : location, null),
          pendingRequestFocus: target,
        })),
      );
    },

    clearPendingRequestFocus: () => set({ pendingRequestFocus: null }),

    openStepConversation: (taskId, step, tab, focus) => {
      const location: Location = { kind: "task", id: taskId };
      leave(() =>
        set((state) => ({
          ...navigate(state, keptOut(state.app, location) ? HOME : location, focus),
          openStep: { ...state.openStep, [taskId]: step },
          openStepTab:
            tab === null
              ? state.openStepTab
              : { ...state.openStepTab, [stepTabKey(taskId, step)]: tab },
        })),
      );
    },

    setGraphFocus: (taskId, step) =>
      set((state) =>
        state.graphFocus[taskId] === step
          ? state
          : { graphFocus: { ...state.graphFocus, [taskId]: step } },
      ),

    // The draft the user is editing outlives what the agent says next; only
    // opening the pull request, or throwing the draft away, clears it.
    setPrDraft: (taskId, draft) =>
      set((state) => ({ prDrafts: { ...state.prDrafts, [taskId]: draft } })),

    setQuestionChoices: (requestId, choices) =>
      set((state) => ({ questionChoices: { ...state.questionChoices, [requestId]: choices } })),

    setQuestionSending: (requestId, sending) =>
      set((state) => ({
        questionSending: sending
          ? { ...state.questionSending, [requestId]: true }
          : withoutKeys(state.questionSending, [requestId]),
      })),

    clearPrDraft: (taskId) =>
      set((state) => {
        const { [taskId]: _dropped, ...rest } = state.prDrafts;
        return { prDrafts: rest };
      }),

    openHistory: () => go({ kind: "history" }),

    openArchived: (id) => go({ kind: "archived-task", id }),

    openInHistory: (kind, id) => {
      set({ historyQuery: "" });
      go({ kind: "history", fresh: { kind, id } });
    },

    setHistoryQuery: (query) => set({ historyQuery: query }),

    clearHistoryFocus: () => set({ historyFocus: null }),

    dismissMachineNotice: () => set({ machineNoticeDismissed: true }),
    deferUpdateRestart: () => set({ updateLater: true }),

    pushDeployToast: (event) =>
      set((state) => ({
        toasts: [
          ...state.toasts,
          {
            id: `deploy:${event.repositoryId}:${event.position}:${Date.now()}`,
            kind: "deploy" as const,
            deploy: event,
          },
        ].slice(-MAX_TOASTS),
      })),

    dismissToast: (id) =>
      set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),

    // A new set every time: the selectors hand the set itself to the components,
    // which only see a change through a new reference.
    flashSituation: (id) => set((state) => ({ flashing: new Set(state.flashing).add(id) })),

    unflashSituation: (id) =>
      set((state) => {
        const flashing = new Set(state.flashing);
        flashing.delete(id);
        return { flashing };
      }),

    // A situation opens where it is: its review, its discussion, or its task and
    // the tab of the conversation of a step when it is in a step: the situation
    // of a reviewer opens on its tab. A situation of an item that is gone
    // navigates nowhere, so it never asks the user about an unsaved edit either.
    openSituation: (itemId, place) => {
      const { app } = get();
      const location: Location | null =
        findTask(app, itemId) !== null
          ? { kind: "task", id: itemId }
          : findReview(app, itemId) !== null
            ? { kind: "review", id: itemId }
            : findDiscussion(app, itemId) !== null
              ? { kind: "discussion", id: itemId }
              : null;
      if (location === null) {
        return;
      }
      // A task, a review and a discussion take the focus to what their situation asks.
      leave(() =>
        set((state) => ({
          ...navigate(state, keptOut(state.app, location) ? HOME : location, "request"),
          openStepTab:
            location.kind === "task"
              ? withStepTab(state.openStepTab, itemId, place)
              : state.openStepTab,
          openStep:
            location.kind === "task" && withStepOf(place) !== null
              ? { ...state.openStep, [itemId]: place.step }
              : state.openStep,
        })),
      );
    },

    openSettings: (section, focus = "nav") =>
      go({ kind: "settings", section: section ?? "defaults" }, focus === null ? {} : { focus }),

    // Settings close back to the place before them, skipping the ones that no
    // longer exist; with none, to Home.
    closeSettings: () => {
      if (!step("back", "title")) {
        go(HOME, { focus: "title" });
      }
    },

    selectSettingsSection: (section) => go({ kind: "settings", section }),

    startPromptEdit: (stage, text) => set({ promptEdit: { stage, original: text, text } }),

    setPromptEditText: (text) =>
      set((state) =>
        state.promptEdit === null ? {} : { promptEdit: { ...state.promptEdit, text } },
      ),

    cancelPromptEdit: () => leave(() => {}),

    finishPromptEdit: () => set({ promptEdit: null }),

    confirmLeave: () => {
      const navigate = get().pendingLeave;
      set({ pendingLeave: null, promptEdit: null });
      navigate?.();
    },

    cancelLeave: () => set({ pendingLeave: null }),

    setPromptReturn: (stage) => set({ promptReturn: stage }),
  };
});

const NO_TASKS: readonly TaskSummary[] = [];
const NO_HISTORY: readonly ArchivedTask[] = [];
const NO_REVIEWS: readonly ReviewSummary[] = [];
// The Reviews view before the first snapshot: a reading that found nothing and
// filters that hide nothing.
const NO_REVIEW_CENTER: ReviewCenter = {
  pullRequests: [],
  failures: [],
  readAt: "",
  reading: false,
  filters: {
    boardId: "",
    repositoryId: "",
    authorsInclude: [],
    authorsExclude: [],
    labelsInclude: [],
    labelsExclude: [],
    boardName: "",
    repositoryName: "",
  },
  pendingCount: 0,
  authors: [],
  labels: [],
};
// Deploys before the first snapshot: nothing configured, nothing read.
const NO_DEPLOYS: Deploys = {
  boards: [],
  readAt: "",
  reading: false,
  failure: null,
  filter: { boardId: "", title: "" },
  filterGone: "",
  waiting: 0,
  failed: false,
};
const NO_REVIEW_HISTORY: readonly ArchivedReview[] = [];
const NO_DISCUSSIONS: readonly DiscussionSummary[] = [];
const NO_DISCUSSION_HISTORY: readonly ArchivedDiscussion[] = [];
const NO_REPOSITORIES: readonly Repository[] = [];
const NO_BOARDS: readonly Board[] = [];
const NO_DRAFTS: readonly NewDiscussionDraft[] = [];

/** NO_CATALOG is what the pickers offer before the state arrives: nothing, for no known reason. */
const NO_CATALOG: ModelCatalog = { models: [], failure: "" };

/** NO_MACHINE is the check of the machine before the state arrives: nothing checked, nothing known. */
const NO_MACHINE: Machine = {
  checked: false,
  running: false,
  notice: false,
  items: [],
  claudePath: "",
  claudeOverride: "",
  claudeVersion: "",
  minVersion: "",
  ghAccount: "",
  ghVersion: "",
  ghMinVersion: "",
  ghScopes: [],
  missingScopes: [],
};

/** updateAnnouncement is what the live region says of the update between two states: the installation changing phase first, else a newer version that became known; null otherwise. */
function updateAnnouncement(previous: Update | undefined, next: Update | undefined): string | null {
  const installed = installAnnouncement(previous, next);
  if (installed !== null) {
    return installed;
  }
  const available = newlyAvailable(previous, next);
  return available === null ? null : availableAnnouncement(available);
}

/** NO_UPDATE is the check for updates before the state arrives: nothing checked, nothing known. */
const NO_UPDATE: Update = {
  version: "",
  checks: false,
  running: false,
  checkedAt: "",
  latest: "",
  releases: [],
  failure: null,
  installCommand: "",
  install: { phase: "idle", target: "", version: "", failure: null, restartError: "", working: [] },
};

/** useBoards is every registered board, by title. */
export function useBoards(): readonly Board[] {
  return useAppStore((state) => state.app?.boards ?? NO_BOARDS);
}

/** useNewDiscussionDrafts are the drafts saved from the New discussion dialog, of every board. */
export function useNewDiscussionDrafts(): readonly NewDiscussionDraft[] {
  return useAppStore((state) => state.app?.newDiscussionDrafts ?? NO_DRAFTS);
}

/** useBoard is a registered board by id, null when none is. */
export function useBoard(id: string): Board | null {
  return useAppStore((state) => findBoard(state.app, id));
}

/**
 * BoardCardReading is a card as the last reading of its board has it: the board missing when it was
 * removed, unread before its first reading, and read with the card, or with null when the reading
 * doesn't have it.
 */
export type BoardCardReading =
  | { board: "missing" | "unread"; card: null }
  | { board: "read"; card: BoardCard | null };

/** useBoardCard is the card of a key in the last reading of a board. */
export function useBoardCard(boardId: string, key: string): BoardCardReading {
  return useAppStore(
    useShallow((state): BoardCardReading => {
      const board = findBoard(state.app, boardId);
      if (board === null) {
        return { board: "missing", card: null };
      }
      if (!isBoardRead(board)) {
        return { board: "unread", card: null };
      }
      return { board: "read", card: (board.cards ?? []).find((card) => card.key === key) ?? null };
    }),
  );
}

/** useLocation is the place on screen. */
export function useLocation(): Location {
  return useAppStore((state) => state.location);
}

// The id of the place on screen when it is of a kind, null otherwise.
function openIdOf(
  state: AppStore,
  kind: "task" | "review" | "discussion" | "board",
): string | null {
  const { location } = state;
  return location.kind === kind ? location.id : null;
}

/** useOpenTaskId is the task whose screen is open, null when none is. */
export function useOpenTaskId(): string | null {
  return useAppStore((state) => openIdOf(state, "task"));
}

/** useOpenItemId is the active item whose screen is open: a task, a review or a discussion; null when none is. */
export function useOpenItemId(): string | null {
  return useAppStore((state) => openItemId(state.location));
}

/** useOpenBoardId is the board whose view is on screen, null when none is. */
export function useOpenBoardId(): string | null {
  return useAppStore((state) => openIdOf(state, "board"));
}

// The last of the places Back or Forward can reach, null when there is none.
function lastReachable(state: AppStore, places: readonly Location[]): Location | null {
  return (
    [...places]
      .reverse()
      .find((place) => reachable(state.app, state.olderArchived, place, state.location)) ?? null
  );
}

/** useBackTarget is the place Back goes to, null when there is none. */
export function useBackTarget(): Location | null {
  return useAppStore((state) => lastReachable(state, state.back));
}

/** useForwardTarget is the place Forward goes to, null when there is none. */
export function useForwardTarget(): Location | null {
  return useAppStore((state) => lastReachable(state, state.forward));
}

/** useEarlierConversation is the earlier conversation on screen of a task, null when none is. */
export function useEarlierConversation(taskId: string): EarlierConversation | null {
  return useAppStore((state) =>
    state.earlierConversation?.taskId === taskId ? state.earlierConversation : null,
  );
}

/** useSubagentConversation is the conversation of a subagent on screen of an item, null when none is. */
export function useSubagentConversation(itemId: string): SubagentConversation | null {
  return useAppStore((state) =>
    state.subagentConversation?.itemId === itemId ? state.subagentConversation : null,
  );
}

/** useSubagentReturn is where the conversations of an item land after a subagent was read, null when none waits. */
export function useSubagentReturn(itemId: string): SubagentReturn | null {
  return useAppStore((state) =>
    state.subagentReturn?.itemId === itemId ? state.subagentReturn : null,
  );
}

/** useRunningTask is the task a subagent's call left running in a conversation of an item, null when it ended. */
export function useRunningTask(
  itemId: string,
  stage: string,
  toolUseId: string,
): RunningTask | null {
  return useAppStore((state) => {
    const item =
      findTask(state.app, itemId) ??
      findReview(state.app, itemId) ??
      findDiscussion(state.app, itemId);
    const session = (item?.running ?? []).find((one) => one.stage === stage);
    return (session?.tasks ?? []).find((task) => task.toolUseId === toolUseId) ?? null;
  });
}

/** useQuitRequest is the confirmation of closing the app while subagents run, null when none is asked. */
export function useQuitRequest(): QuitRequest | null {
  return useAppStore((state) => state.app?.quit ?? null);
}

/** usePanel is the auxiliary panel open in the place on screen, null when none is. */
export function usePanel(): PanelId | null {
  return useAppStore((state) => state.panel);
}

/** useSidebarRail is the sidebar being collapsed into its strip. */
export function useSidebarRail(): boolean {
  return useAppStore((state) => state.sidebarRail);
}

/** useSidebarCollapsed is the ids of the sidebar nodes the user collapsed. */
export function useSidebarCollapsed(): ReadonlySet<string> {
  return useAppStore((state) => state.sidebarCollapsed);
}

/** useRepositories is every registered repository, by owner/name. */
export function useRepositories(): readonly Repository[] {
  return useAppStore((state) => state.app?.repositories ?? NO_REPOSITORIES);
}

/** useRepositoryFilter is the repository the task list and the history show; "" is all of them. */
export function useRepositoryFilter(): string {
  return useAppStore((state) => state.app?.repositoryFilter ?? "");
}

/** useRepository is a registered repository by id, null when none is. */
export function useRepository(id: string): Repository | null {
  return useAppStore(
    (state) => (state.app?.repositories ?? []).find((repository) => repository.id === id) ?? null,
  );
}

/** useMigration is the refused migration of the data, null when there is none. */
export function useMigration(): Migration | null {
  return useAppStore((state) => state.app?.migration ?? null);
}

/** useModelCatalog is what the installed Claude Code offers, as the state carries it. */
export function useModelCatalog(): ModelCatalog {
  return useAppStore((state) => state.app?.modelCatalog ?? NO_CATALOG);
}

/** useUpdate is what the last check for a newer version found, as the state carries it. */
export function useUpdate(): Update {
  return useAppStore((state) => state.app?.update ?? NO_UPDATE);
}

/** useUpdateLater is whether the user answered Later to the restart the installed version asks for. */
export function useUpdateLater(): boolean {
  return useAppStore((state) => state.updateLater);
}

/** useMachine is what the last check of the machine found, as the state carries it. */
export function useMachine(): Machine {
  return useAppStore((state) => state.app?.machine ?? NO_MACHINE);
}

/** useError is the failure the app notice shows, if any. */
export function useError(): AppError | null {
  return useAppStore((state) => state.error);
}

export function useTasks(): readonly TaskSummary[] {
  return useAppStore((state) => state.app?.tasks ?? NO_TASKS);
}

export function useTask(id: string | null): TaskSummary | null {
  return useAppStore((state) => findTask(state.app, id));
}

export function useTranscript(taskId: string, stage: string): TranscriptState | null {
  return useAppStore((state) => state.transcripts[sessionKey(taskId, stage)] ?? null);
}

const NO_ATTACHMENTS: Attachment[] = [];

export function useAttachments(taskId: string, stage: string): Attachment[] {
  return useAppStore((state) => state.attachments[sessionKey(taskId, stage)] ?? NO_ATTACHMENTS);
}

export function useDraft(taskId: string, stage: string): string {
  return useAppStore((state) => state.drafts[sessionKey(taskId, stage)] ?? "");
}

// A tab that no longer has a conversation behind it falls back to the implementer, and a step
// with nothing stored opens the tab of firstTab; the pull request, the one of firstPRTab.
function openStepTabOf(state: AppStore, taskId: string): StepTab {
  const task = findTask(state.app, taskId);
  if (task?.pr != null && asTaskStage(task.stage) === "pr") {
    // Before the reviewer has its conversation the pull request has the one conversation of its session.
    return hasReviewConversation(task)
      ? (state.openStepTab[stepTabKey(taskId, PR_TAB_SLOT)] ?? firstPRTab(task, task.pr))
      : "reviewer";
  }
  const step = screenStepIn(state, taskId);
  if (task === null || step === null || step.reviewer === null) {
    return "implementer";
  }
  return state.openStepTab[stepTabKey(taskId, step.number)] ?? firstTab(task, step);
}

/** useScreenStep is the step on screen of a task in implementation, null outside it or without steps. */
export function useScreenStep(taskId: string): Step | null {
  return useAppStore((state) => screenStepIn(state, taskId));
}

// graphOnScreen is the step graph of a task being what the place on screen shows.
function graphOnScreen(state: AppStore, taskId: string): boolean {
  const { location } = state;
  if (location.kind !== "task" || location.id !== taskId || location.graph !== true) {
    return false;
  }
  const task = findTask(state.app, taskId);
  return task !== null && hasStepGraph(task);
}

/** screenStepIn is the step on screen of a task: none while its graph is on screen. */
export function screenStepIn(state: AppStore, taskId: string): Step | null {
  const task = findTask(state.app, taskId);
  if (task === null || graphOnScreen(state, taskId)) {
    return null;
  }
  return screenStepOf(task, state.openStep[taskId]);
}

/** useStepGraphOnScreen is the step graph of a task being on screen. */
export function useStepGraphOnScreen(taskId: string): boolean {
  return useAppStore((state) => graphOnScreen(state, taskId));
}

/** useGraphProposal is the proposal the graph of a task on screen was opened on, undefined for none. */
export function useGraphProposal(taskId: string): number | undefined {
  return useAppStore((state) => {
    const { location } = state;
    return location.kind === "task" && location.id === taskId && location.graph === true
      ? location.proposal
      : undefined;
  });
}

/** useGraphFocus is the step whose node the graph of a task last held the focus on, undefined before any. */
export function useGraphFocus(taskId: string): number | undefined {
  return useAppStore((state) => state.graphFocus[taskId]);
}

/** useOpenStepTab is the conversation tab of the step on screen of a task. */
export function useOpenStepTab(taskId: string): StepTab {
  return useAppStore((state) => openStepTabOf(state, taskId));
}

// The situation of the place on screen: the one of the open discussion or of
// the open review, or, of the open task, the stage it is in, the conversation
// of the step that runs whose tab is selected, or the pull request. An earlier
// conversation or the one of a subagent on screen hides the one of the place, and its situation with it.
function onScreenSituation(state: AppStore): Situation | null {
  if (state.earlierConversation !== null || state.subagentConversation !== null) {
    return null;
  }
  const discussion = findDiscussion(state.app, openIdOf(state, "discussion"));
  if (discussion !== null) {
    return discussionSituation(discussion);
  }
  const review = findReview(state.app, openIdOf(state, "review"));
  if (review !== null) {
    return reviewSituation(review);
  }
  const task = findTask(state.app, openIdOf(state, "task"));
  if (task === null || graphOnScreen(state, task.id)) {
    return null;
  }
  switch (asTaskStage(task.stage)) {
    case "implementation": {
      const step = screenStepIn(state, task.id);
      if (step === null) {
        return null;
      }
      return openStepTabOf(state, task.id) === "reviewer"
        ? reviewerSituation(task, step.number)
        : stepSituation(task, step.number);
    }
    case "pr":
      return prTabSituation(task, openStepTabOf(state, task.id));
    case "prd":
    case "tech_spec":
    case "plan":
    case "one_shot":
      return stageSituation(task);
  }
}

/** onScreenSituationIdOf is the id of the situation on screen of a store, null when there is none. */
export function onScreenSituationIdOf(state: AppStore): string | null {
  return onScreenSituation(state)?.id ?? null;
}

/** useOnScreenSituationId is the id of the situation on screen, null when there is none. */
export function useOnScreenSituationId(): string | null {
  return useAppStore((state) => onScreenSituation(state)?.id ?? null);
}

/** useFlashing is the situations whose brief highlight is showing, by id. */
export function useFlashing(): ReadonlySet<string> {
  return useAppStore((state) => state.flashing);
}

/**
 * storedDraft is a draft as the Go side has it now, null when the discussion
 * no longer has it. It is read outside a render, by whoever needs what stands
 * at the moment of a call rather than what the last render saw.
 */
export function storedDraft(discussionId: string, draftId: string): Draft | null {
  const discussion = useAppStore
    .getState()
    .app?.discussions?.find((each) => each.id === discussionId);
  return discussion?.drafts?.find((each) => each.id === draftId) ?? null;
}

export function usePrDraft(taskId: string): PrDraft | null {
  return useAppStore((state) => state.prDrafts[taskId] ?? null);
}

export interface ThemeState {
  preference: ThemePreference;
  systemDark: boolean;
}

/** useWelcomeMode is whether the app is the welcome: nothing registered and nothing active. */
export function useWelcomeMode(): boolean {
  return useAppStore((state) => welcomeMode(state.app));
}

/**
 * useThemeState is the theme the state asks for. Before the first state it is the choice made at
 * the start or the preference of the last state; a refused migration has no theme of its own.
 */
export function useThemeState(): ThemeState {
  return useAppStore(
    useShallow((state): ThemeState => {
      const { app, startup, startupTheme } = state;
      if (app === null) {
        return {
          preference: startupTheme ?? readStoredPreference() ?? "system",
          systemDark: startup?.systemDark ?? false,
        };
      }
      if (app.migration !== null) {
        return { preference: readStoredPreference() ?? "system", systemDark: app.systemDark };
      }
      return {
        preference: startupTheme ?? asThemePreference(app.theme),
        systemDark: app.systemDark,
      };
    }),
  );
}

/** useStartup is where the startup of the app stands, null before the first answer. */
export function useStartup(): Startup | null {
  return useAppStore((state) => state.startup);
}

export function useHistory(): readonly ArchivedTask[] {
  return useAppStore((state) => historyOf(state.app));
}

/** useHistorySummary is the whole History in numbers, beyond the window the state carries. */
export function useHistorySummary(): HistorySummary {
  return useAppStore((state) => state.app?.historySummary ?? NO_HISTORY_SUMMARY);
}

export function useArchivedTask(id: string | null): ArchivedTask | null {
  return useAppStore((state) => findArchivedTask(state.app, state.olderArchived, id));
}

/** useReviewCenter is the Reviews view: the pull requests of the last reading and the filters. */
export function useReviewCenter(): ReviewCenter {
  return useAppStore((state) => state.app?.reviewCenter ?? NO_REVIEW_CENTER);
}

/** useDeploys is the Deploys view: the boards with deploys, as the last reading left them. */
export function useDeploys(): Deploys {
  return useAppStore((state) => state.app?.deploys ?? NO_DEPLOYS);
}

/** useReview is an active review by id, null when none is. */
export function useReview(id: string | null): ReviewSummary | null {
  return useAppStore((state) => findReview(state.app, id));
}

/** useDeploysOpen is the Deploys view being the main area. */
export function useDeploysOpen(): boolean {
  return useAppStore((state) => state.location.kind === "deploys");
}

/** useReviewsOpen is the Reviews view being the main area. */
export function useReviewsOpen(): boolean {
  return useAppStore((state) => state.location.kind === "reviews");
}

/** useReviewHistory is every archived review, the most recent first. */
export function useReviewHistory(): readonly ArchivedReview[] {
  return useAppStore((state) => reviewHistoryOf(state.app));
}

/** useArchivedReview is an archived review by id, null when none is. */
export function useArchivedReview(id: string | null): ArchivedReview | null {
  return useAppStore((state) => findArchivedReview(state.app, state.olderArchived, id));
}

/** useStartReview is the pull request the dialog that starts a review is open for. */
export function useStartReview(): PullRef | null {
  return useAppStore((state) => state.startReview);
}

/** usePublishAttempt is what the publish dialog of a review held when its publication failed, null when none did. */
export function usePublishAttempt(reviewId: string): PublishAttempt | null {
  return useAppStore((state) => state.publishAttempts[reviewId] ?? null);
}

/**
 * useTextDraft is the text the user is editing and the revision it was typed
 * against, null when they are editing none.
 */
export function useTextDraft(key: string): TextDraft | null {
  return useAppStore((state) => state.textDrafts[key] ?? null);
}

/** useDiscussions is every active discussion, in the order they were created. */
export function useDiscussions(): readonly DiscussionSummary[] {
  return useAppStore((state) => discussionsOf(state.app));
}

/** useDiscussion is an active discussion by id, null when none is. */
export function useDiscussion(id: string | null): DiscussionSummary | null {
  return useAppStore((state) => findDiscussion(state.app, id));
}

/** useDiscussionHistory is every archived discussion, the most recent first. */
export function useDiscussionHistory(): readonly ArchivedDiscussion[] {
  return useAppStore((state) => discussionHistoryOf(state.app));
}

/** useArchivedDiscussion is an archived discussion by id, null when none is. */
export function useArchivedDiscussion(id: string | null): ArchivedDiscussion | null {
  return useAppStore((state) => findArchivedDiscussion(state.app, state.olderArchived, id));
}

/** useNewDiscussion is what the dialog that creates a discussion is open for, null when it is closed. */
export function useNewDiscussion(): NewDiscussionRef | null {
  return useAppStore((state) => state.newDiscussion);
}

export interface HistoryUi {
  historyOpen: boolean;
  openArchivedId: string | null;
  historyQuery: string;
}

export function useHistoryUi(): HistoryUi {
  return useAppStore(
    useShallow((state) => ({
      historyOpen:
        state.location.kind === "history" ||
        state.location.kind === "archived-task" ||
        state.location.kind === "archived-review" ||
        state.location.kind === "archived-discussion",
      openArchivedId: state.location.kind === "archived-task" ? state.location.id : null,
      historyQuery: state.historyQuery,
    })),
  );
}

export interface SettingsUi {
  settingsOpen: boolean;
  settingsSection: SettingsSection;
  promptEdit: PromptEdit | null;
  pendingLeave: (() => void) | null;
}

export function useSettingsUi(): SettingsUi {
  return useAppStore(
    useShallow((state) => ({
      settingsOpen: state.location.kind === "settings",
      settingsSection: state.location.kind === "settings" ? state.location.section : "defaults",
      promptEdit: state.promptEdit,
      pendingLeave: state.pendingLeave,
    })),
  );
}

/** useToasts are the toasts on screen, the oldest first. */
export function useToasts(): readonly Toast[] {
  return useAppStore((state) => state.toasts);
}

/** useAnnouncement is what the live region says now. */
export function useAnnouncement(): { id: number; text: string } | null {
  return useAppStore((state) => state.announcement);
}

const NO_LEFTOVERS: readonly Leftover[] = [];

/** useLeftoversOf is what git couldn't remove when an item was deleted, empty when it removed everything. */
export function useLeftoversOf(id: string): readonly Leftover[] {
  return useAppStore((state) => state.leftovers[id] ?? NO_LEFTOVERS);
}

// The history of places is kept whenever it changes, whatever changed it.
useAppStore.subscribe((state, previous) => {
  if (
    state.location !== previous.location ||
    state.back !== previous.back ||
    state.forward !== previous.forward
  ) {
    persistNav(state);
  }
});
