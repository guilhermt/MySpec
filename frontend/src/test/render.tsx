import { type RenderResult, render } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ReactElement } from "react";
import { HOME } from "@/lib/locations";
import type { Startup, State } from "@/lib/wails";
import { type AppStore, useAppStore } from "@/store/app-store";

export interface StoreOptions {
  state?: State | null;
  startup?: Startup | null;
  ui?: Partial<
    Pick<
      AppStore,
      | "error"
      | "updateLater"
      | "location"
      | "back"
      | "forward"
      | "panel"
      | "panelDocument"
      | "earlierConversation"
      | "subagentConversation"
      | "subagentReturn"
      | "pendingFocus"
      | "sidebarRail"
      | "toasts"
      | "announcement"
      | "expectGone"
      | "machineNoticeDismissed"
      | "transcripts"
      | "drafts"
      | "attachments"
      | "markerRequest"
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
      | "sidebarCollapsed"
      | "lastRepositoryId"
      | "historyQuery"
      | "leftovers"
      | "flashing"
      | "promptEdit"
      | "pendingLeave"
      | "promptReturn"
      | "olderLists"
      | "olderArchived"
      | "archivedLookups"
      | "historyFocus"
    >
  >;
}

export interface RenderWithStoreResult extends RenderResult {
  user: UserEvent;
}

export function resetAppStore(options: StoreOptions = {}): void {
  useAppStore.setState({
    startup: options.startup ?? null,
    startupTheme: null,
    app: options.state ?? null,
    error: options.ui?.error ?? null,
    location: options.ui?.location ?? HOME,
    back: options.ui?.back ?? [],
    forward: options.ui?.forward ?? [],
    panel: options.ui?.panel ?? null,
    panelDocument: options.ui?.panelDocument ?? null,
    earlierConversation: options.ui?.earlierConversation ?? null,
    subagentConversation: options.ui?.subagentConversation ?? null,
    subagentReturn: options.ui?.subagentReturn ?? null,
    pendingFocus: options.ui?.pendingFocus ?? null,
    sidebarRail: options.ui?.sidebarRail ?? false,
    toasts: options.ui?.toasts ?? [],
    announcement: options.ui?.announcement ?? null,
    expectGone: options.ui?.expectGone ?? null,
    machineNoticeDismissed: options.ui?.machineNoticeDismissed ?? false,
    updateLater: options.ui?.updateLater ?? false,
    transcripts: options.ui?.transcripts ?? {},
    drafts: options.ui?.drafts ?? {},
    attachments: options.ui?.attachments ?? {},
    markerRequest: options.ui?.markerRequest ?? null,
    draftRequest: options.ui?.draftRequest ?? null,
    boardCardRequest: options.ui?.boardCardRequest ?? null,
    openStepTab: options.ui?.openStepTab ?? {},
    openStep: options.ui?.openStep ?? {},
    graphFocus: options.ui?.graphFocus ?? {},
    prDrafts: options.ui?.prDrafts ?? {},
    questionChoices: options.ui?.questionChoices ?? {},
    questionSending: options.ui?.questionSending ?? {},
    newTaskOpen: options.ui?.newTaskOpen ?? false,
    newTaskCard: options.ui?.newTaskCard ?? null,
    pendingStart: options.ui?.pendingStart ?? null,
    startReview: options.ui?.startReview ?? null,
    pendingReview: options.ui?.pendingReview ?? null,
    publishAttempts: options.ui?.publishAttempts ?? {},
    reviewDialog: options.ui?.reviewDialog ?? null,
    discussionDialog: options.ui?.discussionDialog ?? null,
    newDiscussion: options.ui?.newDiscussion ?? null,
    textDrafts: options.ui?.textDrafts ?? {},
    sidebarCollapsed: options.ui?.sidebarCollapsed ?? new Set<string>(),
    lastRepositoryId: options.ui?.lastRepositoryId ?? null,
    historyQuery: options.ui?.historyQuery ?? "",
    leftovers: options.ui?.leftovers ?? {},
    flashing: options.ui?.flashing ?? new Set<string>(),
    promptEdit: options.ui?.promptEdit ?? null,
    pendingLeave: options.ui?.pendingLeave ?? null,
    promptReturn: options.ui?.promptReturn ?? null,
    olderLists: options.ui?.olderLists ?? {},
    olderArchived: options.ui?.olderArchived ?? { tasks: {}, reviews: {}, discussions: {} },
    archivedLookups: options.ui?.archivedLookups ?? {},
    historyFocus: options.ui?.historyFocus ?? null,
  });
}

export function renderWithStore(
  ui: ReactElement,
  options: StoreOptions = {},
): RenderWithStoreResult {
  resetAppStore(options);
  return { user: userEvent.setup(), ...render(ui) };
}
