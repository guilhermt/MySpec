import { vi } from "vitest";
import type {
  ActionEntry,
  ActionOutput,
  AgentSession,
  ArchivedDiscussion,
  ArchivedItem,
  ArchivedReview,
  ArchivedTask,
  Board,
  BoardCard,
  BoardPreview,
  BoardRemoval,
  BoardRepositoryChoice,
  BoardRepositoryOption,
  CardDeletion,
  CardImage,
  CardImageFailure,
  CardImages,
  CatalogModel,
  CloseResult,
  CreateTaskRequest,
  DeletePreview,
  DeleteResult,
  DeployBoard,
  DeployEnvironment,
  DeployFinished,
  DeployOpen,
  DeployRepository,
  DeployRepositoryOptions,
  DeploySettings,
  Deploys,
  DiscussionCard,
  DiscussionContextRequest,
  DiscussionSummary,
  Divergence,
  Draft,
  DraftDecision,
  DraftRef,
  Entry,
  EntryKind,
  FindingDecision,
  HistoryPage,
  HistoryRequest,
  HistorySummary,
  Image,
  Leftover,
  LocalBoardRemoval,
  Machine,
  MachineItem,
  MachineItemId,
  MarkerCommit,
  Migration,
  ModelCatalog,
  ModelStage,
  NewDiscussionDraft,
  PermissionDecision,
  PlanProposal,
  PRCheck,
  PRReport,
  Prompt,
  PromptListing,
  PromptStage,
  PullRequest,
  PullRequestRow,
  PullReview,
  PullsFailure,
  QuitRequest,
  Repository,
  RepositoryCandidate,
  Review,
  ReviewCenter,
  ReviewFilters,
  ReviewFinding,
  ReviewMode,
  ReviewPass,
  ReviewSummary,
  ReviewVerdict,
  RunningTask,
  SaveBoardRequest,
  SaveDeploySettingsRequest,
  SaveLocalBoardRequest,
  SaveLocalBoardResult,
  SaveNewDiscussionDraftRequest,
  Situation,
  SituationOpen,
  SituationStarted,
  StageModel,
  StartDiscussionRequest,
  StartReviewRequest,
  Startup,
  StartupFailure,
  StartupStep,
  State,
  Step,
  TaskCard,
  TaskConversation,
  TaskStage,
  TaskStageModel,
  TaskSummary,
  ThemePreference,
  Transcript,
  TranscriptEvent,
  Update,
  UpdateInstall,
  UpdateInstallFailure,
  UpdateRelease,
  WritingDiscussion,
} from "@/lib/wails";

export const api = {
  getStartup: vi.fn<() => Promise<Startup>>(() => Promise.resolve(makeStartup())),
  tryStartupAgain: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  getState: vi.fn<() => Promise<State>>(() => Promise.resolve(makeState())),
  quitAnyway: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  cancelQuit: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  scanRepositories: vi.fn<() => Promise<RepositoryCandidate[]>>(() => Promise.resolve([])),
  addRepository: vi.fn<(path: string) => Promise<void>>(() => Promise.resolve()),
  browseRepository: vi.fn<() => Promise<boolean>>(() => Promise.resolve(false)),
  changeRepositoryPath: vi.fn<(id: string) => Promise<boolean>>(() => Promise.resolve(true)),
  removeRepository: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  setRepositoryFilter: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  cloneRepository: vi.fn<(id: string) => Promise<boolean>>(() => Promise.resolve(true)),
  chooseCloneFolder: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  setReviewInstructions: vi.fn<(id: string, text: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),

  previewBoard: vi.fn<(url: string) => Promise<BoardPreview>>(() =>
    Promise.resolve(makeBoardPreview()),
  ),
  previewEditBoard: vi.fn<(id: string) => Promise<BoardPreview>>(() =>
    Promise.resolve(makeBoardPreview()),
  ),
  checkBoardRepository: vi.fn<
    (boardId: string, fullName: string) => Promise<BoardRepositoryOption>
  >(() => Promise.resolve(makeBoardRepositoryOption())),
  addBoard: vi.fn<(url: string, req: SaveBoardRequest) => Promise<void>>(() => Promise.resolve()),
  updateBoard: vi.fn<(id: string, req: SaveBoardRequest) => Promise<void>>(() => Promise.resolve()),
  previewRemoveBoard: vi.fn<(id: string) => Promise<BoardRemoval>>(() =>
    Promise.resolve(makeBoardRemoval()),
  ),
  removeBoard: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  addLocalBoard: vi.fn<(req: SaveLocalBoardRequest) => Promise<SaveLocalBoardResult>>(() =>
    Promise.resolve({ id: "local-board-1", nameError: "" }),
  ),
  updateLocalBoard: vi.fn<
    (id: string, req: SaveLocalBoardRequest) => Promise<SaveLocalBoardResult>
  >((id) => Promise.resolve({ id, nameError: "" })),
  previewRemoveLocalBoard: vi.fn<(id: string) => Promise<LocalBoardRemoval>>(() =>
    Promise.resolve(makeLocalBoardRemoval()),
  ),
  removeLocalBoard: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  previewDeleteCard: vi.fn<(boardId: string, number: number) => Promise<CardDeletion>>(() =>
    Promise.resolve(makeCardDeletion()),
  ),
  deleteCard: vi.fn<(boardId: string, number: number) => Promise<void>>(() => Promise.resolve()),
  refreshDeploys: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  refreshDeployRepository: vi.fn<(repositoryId: string) => Promise<void>>(() => Promise.resolve()),
  setDeployFilter: vi.fn<(boardId: string) => Promise<void>>(() => Promise.resolve()),
  deploy: vi.fn<(repositoryId: string, position: number) => Promise<void>>(() => Promise.resolve()),
  merge: vi.fn<(repositoryId: string, position: number) => Promise<void>>(() => Promise.resolve()),
  deploySettings: vi.fn<(boardId: string) => Promise<DeploySettings>>(() =>
    Promise.resolve(makeDeploySettings()),
  ),
  readDeployRepository: vi.fn<
    (repositoryId: string, branches: string[]) => Promise<DeployRepositoryOptions>
  >(() => Promise.resolve(makeDeployRepositoryOptions())),
  saveDeploySettings: vi.fn<(req: SaveDeploySettingsRequest) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  refreshBoard: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  refreshCard: vi.fn<(boardId: string, key: string) => Promise<void>>(() => Promise.resolve()),
  cardContext: vi.fn<(boardId: string, key: string) => Promise<string>>(() =>
    Promise.resolve("### Card: Add the login screen\n"),
  ),
  cardImages: vi.fn<(boardId: string, keys: string[]) => Promise<CardImages>>(() =>
    Promise.resolve({ images: [], failures: [] }),
  ),
  addRepositoryToBoard: vi.fn<(boardId: string, choice: BoardRepositoryChoice) => Promise<void>>(
    () => Promise.resolve(),
  ),
  setTheme: vi.fn<(preference: ThemePreference) => Promise<void>>(() => Promise.resolve()),
  setModelDefault: vi.fn<(stage: ModelStage, model: string, effort: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  setReviewModeDefault: vi.fn<(mode: ReviewMode) => Promise<void>>(() => Promise.resolve()),
  setPRReviewModeDefault: vi.fn<(mode: ReviewMode) => Promise<void>>(() => Promise.resolve()),
  getPrompt: vi.fn<(stage: PromptStage) => Promise<Prompt>>((stage) =>
    Promise.resolve(makePrompt({ stage })),
  ),
  savePrompt: vi.fn<(stage: PromptStage, text: string) => Promise<Prompt>>((stage, text) =>
    Promise.resolve(
      makePrompt({ stage, text, modified: true, editedAt: new Date().toISOString() }),
    ),
  ),
  restorePrompt: vi.fn<(stage: PromptStage) => Promise<Prompt>>((stage) =>
    Promise.resolve(makePrompt({ stage })),
  ),
  listPrompts: vi.fn<() => Promise<PromptListing[]>>(() => Promise.resolve(makePromptListings())),
  checkMachine: vi.fn<() => Promise<Machine>>(() => Promise.resolve(makeMachine())),
  checkForUpdates: vi.fn<() => Promise<Update>>(() => Promise.resolve(makeUpdate())),
  installUpdate: vi.fn<() => Promise<Update>>(() =>
    Promise.resolve(
      makeUpdate({ install: makeUpdateInstall({ phase: "installing", target: "0.5.0" }) }),
    ),
  ),
  restartForUpdate: vi.fn<() => Promise<void>>(() => Promise.resolve()),

  createTask: vi.fn<(req: CreateTaskRequest) => Promise<string>>(() => Promise.resolve("task-1")),
  deleteTask: vi.fn<(taskId: string) => Promise<DeleteResult>>(() =>
    Promise.resolve({ leftovers: [] }),
  ),
  previewDelete: vi.fn<(taskId: string) => Promise<DeletePreview>>(() =>
    Promise.resolve(makeDeletePreview()),
  ),
  getTranscript: vi.fn<(taskId: string, stage: string) => Promise<Transcript>>((taskId, stage) =>
    Promise.resolve(makeTranscript({ taskId, stage })),
  ),
  getActionOutput: vi.fn<(itemId: string, stage: string, entryId: string) => Promise<ActionOutput>>(
    () => Promise.resolve({ text: "", lines: 0, truncated: false }),
  ),
  stopTasks: vi.fn<(itemId: string, stage: string, taskIds: string[]) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  getTaskOutput: vi.fn<(itemId: string, stage: string, taskId: string) => Promise<ActionOutput>>(
    () => Promise.resolve({ text: "", lines: 0, truncated: false }),
  ),
  sendMessage: vi.fn<
    (taskId: string, stage: string, text: string, images: string[]) => Promise<void>
  >(() => Promise.resolve()),
  removePending: vi.fn<(taskId: string, stage: string, entryId: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  interrupt: vi.fn<(taskId: string, stage: string) => Promise<void>>(() => Promise.resolve()),
  pause: vi.fn<(taskId: string, stage: string) => Promise<void>>(() => Promise.resolve()),
  pauseTask: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  resumeTask: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  resume: vi.fn<(taskId: string, stage: string) => Promise<void>>(() => Promise.resolve()),
  retry: vi.fn<(taskId: string, stage: string) => Promise<void>>(() => Promise.resolve()),
  answerPermission: vi.fn<
    (
      taskId: string,
      stage: string,
      requestId: string,
      decision: PermissionDecision,
      message: string,
    ) => Promise<void>
  >(() => Promise.resolve()),
  answerQuestion: vi.fn<
    (
      taskId: string,
      stage: string,
      requestId: string,
      answers: Record<string, string>,
    ) => Promise<void>
  >(() => Promise.resolve()),
  readArtifact: vi.fn<(taskId: string, name: string) => Promise<string>>(() =>
    Promise.resolve("# PRD\n"),
  ),
  backToStage: vi.fn<(taskId: string, stage: TaskStage) => Promise<void>>(() => Promise.resolve()),
  discardStage: vi.fn<(taskId: string, stage: TaskStage) => Promise<void>>(() => Promise.resolve()),
  continueStage: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  retryStep: vi.fn<(taskId: string, step: number) => Promise<void>>(() => Promise.resolve()),
  cleanAndStartStep: vi.fn<(taskId: string, step: number) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  discardStep: vi.fn<(taskId: string, step: number, cleanWorktree: boolean) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  setStageModel: vi.fn<
    (taskId: string, stage: ModelStage, model: string, effort: string) => Promise<void>
  >(() => Promise.resolve()),
  setStepModel: vi.fn<
    (taskId: string, step: number, model: string, effort: string) => Promise<void>
  >(() => Promise.resolve()),
  setSessionModel: vi.fn<
    (taskId: string, stage: string, model: string, effort: string) => Promise<void>
  >(() => Promise.resolve()),
  setReviewMode: vi.fn<(taskId: string, mode: ReviewMode) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  setPRReviewMode: vi.fn<(taskId: string, mode: ReviewMode) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  setStepReviewMode: vi.fn<(taskId: string, step: number, mode: ReviewMode) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  clearStepReviewMode: vi.fn<(taskId: string, step: number) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  reviewStepMyself: vi.fn<(taskId: string, step: number) => Promise<void>>(() => Promise.resolve()),
  reviewPRMyself: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  approveStep: vi.fn<(taskId: string, step: number) => Promise<void>>(() => Promise.resolve()),
  openPR: vi.fn<(taskId: string, title: string, body: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  approvePR: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  decidePRFinding: vi.fn<
    (taskId: string, pass: number, number: number, decision: FindingDecision) => Promise<void>
  >(() => Promise.resolve()),
  setPRFindingText: vi.fn<
    (taskId: string, pass: number, number: number, text: string) => Promise<void>
  >(() => Promise.resolve()),
  approveRestOfPRFindings: vi.fn<(taskId: string, pass: number) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  applyPRFindings: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  openPRFindingInEditor: vi.fn<(taskId: string, pass: number, number: number) => Promise<void>>(
    () => Promise.resolve(),
  ),
  reviewAgain: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  discardDraft: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  checkAgainTask: vi.fn<(taskId: string, stage: string) => Promise<void>>(() => Promise.resolve()),
  askAgainTask: vi.fn<(taskId: string, stage: string) => Promise<void>>(() => Promise.resolve()),
  adoptTask: vi.fn<(taskId: string, stage: string, choice: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  retryPR: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  refreshPR: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  closeTask: vi.fn<(taskId: string) => Promise<void>>(() => Promise.resolve()),
  openInEditor: vi.fn<(taskId: string, step: number) => Promise<void>>(() => Promise.resolve()),
  openFileInEditor: vi.fn<(taskId: string, step: number, path: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  openExternal: vi.fn<(url: string) => Promise<void>>(() => Promise.resolve()),

  refreshPullRequests: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  setReviewFilters: vi.fn<(filters: ReviewFilters) => Promise<void>>(() => Promise.resolve()),
  startReview: vi.fn<(req: StartReviewRequest) => Promise<string>>(() =>
    Promise.resolve("review-1"),
  ),
  askReviewAgain: vi.fn<(id: string, instructions: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  decideFinding: vi.fn<
    (id: string, pass: number, number: number, decision: FindingDecision) => Promise<void>
  >(() => Promise.resolve()),
  setFindingText: vi.fn<(id: string, pass: number, number: number, text: string) => Promise<void>>(
    () => Promise.resolve(),
  ),
  setReviewSummary: vi.fn<(id: string, pass: number, text: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  publishReview: vi.fn<(id: string, verdict: ReviewVerdict, withSummary: boolean) => Promise<void>>(
    () => Promise.resolve(),
  ),
  checkAgainReview: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  askAgainReview: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  adoptReview: vi.fn<(id: string, choice: string) => Promise<void>>(() => Promise.resolve()),
  retryPushReview: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  refreshReviewPR: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  applyReview: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  approveReview: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  approveRestOfFindings: vi.fn<(id: string, pass: number) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  deleteReview: vi.fn<(id: string) => Promise<DeleteResult>>(() =>
    Promise.resolve({ leftovers: [] }),
  ),
  readReviewArtifact: vi.fn<(id: string, name: string) => Promise<string>>(() =>
    Promise.resolve("## Findings\n"),
  ),
  openReviewInEditor: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  openFindingInEditor: vi.fn<(id: string, pass: number, number: number) => Promise<void>>(() =>
    Promise.resolve(),
  ),

  startDiscussion: vi.fn<(req: StartDiscussionRequest) => Promise<string>>(() =>
    Promise.resolve("discussion-1"),
  ),
  saveNewDiscussionDraft: vi.fn<(req: SaveNewDiscussionDraftRequest) => Promise<string>>(() =>
    Promise.resolve("draft-1"),
  ),
  deleteNewDiscussionDraft: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  checkAgainDiscussion: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  askAgainDiscussion: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  discussionContext: vi.fn<(req: DiscussionContextRequest) => Promise<string>>(() =>
    Promise.resolve("## Board\n"),
  ),
  addDraftImage: vi.fn<(id: string, draftId: string, image: string) => Promise<string>>(() =>
    Promise.resolve("images/0b6c3c1e-2f8a-4c7e-9b1d-2a4f5e6d7c8b.png"),
  ),
  setDraftText: vi.fn<(id: string, draftId: string, title: string, body: string) => Promise<void>>(
    () => Promise.resolve(),
  ),
  setDraftRepository: vi.fn<(id: string, draftId: string, repositoryId: string) => Promise<void>>(
    () => Promise.resolve(),
  ),
  setDraftModule: vi.fn<(id: string, draftId: string, module: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  setDraftEpic: vi.fn<(id: string, draftId: string, ref: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  addDraftDependency: vi.fn<(id: string, draftId: string, ref: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  removeDraftDependency: vi.fn<(id: string, draftId: string, ref: string) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  decideDraft: vi.fn<(id: string, draftId: string, decision: DraftDecision) => Promise<void>>(() =>
    Promise.resolve(),
  ),
  groupIntoEpic: vi.fn<
    (id: string, draftIds: string[], title: string, repositoryId: string) => Promise<string>
  >(() => Promise.resolve("draft-epic")),
  retryPublish: vi.fn<(id: string, draftId: string) => Promise<void>>(() => Promise.resolve()),
  archiveDiscussion: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  deleteDiscussion: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),
  readDiscussionArtifact: vi.fn<(id: string, name: string) => Promise<string>>(() =>
    Promise.resolve("# Discussion\n"),
  ),

  viewSituation: vi.fn<(id: string) => Promise<void>>(() => Promise.resolve()),

  listArchived: vi.fn<(request: HistoryRequest) => Promise<HistoryPage>>(() =>
    Promise.resolve(makeHistoryPage()),
  ),
  getArchived: vi.fn<(id: string) => Promise<ArchivedItem>>(() =>
    Promise.resolve({ task: null, review: null, discussion: null }),
  ),
};

let startupHandlers: ((startup: Startup) => void)[] = [];
let stateHandlers: ((state: State) => void)[] = [];
let transcriptHandlers: ((event: TranscriptEvent) => void)[] = [];
let situationStartedHandlers: ((event: SituationStarted) => void)[] = [];
let deployFinishedHandlers: ((event: DeployFinished) => void)[] = [];
let deployOpenHandlers: ((event: DeployOpen) => void)[] = [];
let situationOpenHandlers: ((event: SituationOpen) => void)[] = [];

export const onStartupChanged = vi.fn((handler: (startup: Startup) => void): (() => void) => {
  startupHandlers.push(handler);
  return () => {
    startupHandlers = startupHandlers.filter((registered) => registered !== handler);
  };
});

export const onStateChanged = vi.fn((handler: (state: State) => void): (() => void) => {
  stateHandlers.push(handler);
  return () => {
    stateHandlers = stateHandlers.filter((registered) => registered !== handler);
  };
});

export const onTranscriptChanged = vi.fn(
  (handler: (event: TranscriptEvent) => void): (() => void) => {
    transcriptHandlers.push(handler);
    return () => {
      transcriptHandlers = transcriptHandlers.filter((registered) => registered !== handler);
    };
  },
);

export const onSituationStarted = vi.fn(
  (handler: (event: SituationStarted) => void): (() => void) => {
    situationStartedHandlers.push(handler);
    return () => {
      situationStartedHandlers = situationStartedHandlers.filter(
        (registered) => registered !== handler,
      );
    };
  },
);

export const onSituationOpen = vi.fn((handler: (event: SituationOpen) => void): (() => void) => {
  situationOpenHandlers.push(handler);
  return () => {
    situationOpenHandlers = situationOpenHandlers.filter((registered) => registered !== handler);
  };
});

/** emitStartup delivers a startup:changed event to everything currently subscribed. */
export function emitStartup(startup: Startup): void {
  for (const handler of [...startupHandlers]) {
    handler(startup);
  }
}

/** emitState delivers a state:changed event to everything currently subscribed. */
export function emitState(state: State): void {
  for (const handler of [...stateHandlers]) {
    handler(state);
  }
}

/** emitTranscript delivers a transcript:changed event to every subscriber. */
export function emitTranscript(event: TranscriptEvent): void {
  for (const handler of [...transcriptHandlers]) {
    handler(event);
  }
}

export const onDeployFinished = vi.fn((handler: (event: DeployFinished) => void): (() => void) => {
  deployFinishedHandlers.push(handler);
  return () => {
    deployFinishedHandlers = deployFinishedHandlers.filter((registered) => registered !== handler);
  };
});

export const onDeployOpen = vi.fn((handler: (event: DeployOpen) => void): (() => void) => {
  deployOpenHandlers.push(handler);
  return () => {
    deployOpenHandlers = deployOpenHandlers.filter((registered) => registered !== handler);
  };
});

/** emitSituationStarted delivers a situation:started event to every subscriber. */
export function emitSituationStarted(event: SituationStarted): void {
  for (const handler of [...situationStartedHandlers]) {
    handler(event);
  }
}

/** emitSituationOpen delivers a situation:open event to every subscriber. */
export function emitSituationOpen(event: SituationOpen): void {
  for (const handler of [...situationOpenHandlers]) {
    handler(event);
  }
}

/** emitDeployFinished delivers a deploy:finished event to every subscriber. */
export function emitDeployFinished(event: DeployFinished): void {
  for (const handler of [...deployFinishedHandlers]) {
    handler(event);
  }
}

/** emitDeployOpen delivers a deploy:open event to every subscriber. */
export function emitDeployOpen(event: DeployOpen): void {
  for (const handler of [...deployOpenHandlers]) {
    handler(event);
  }
}

export function subscriberCount(): number {
  return stateHandlers.length;
}

export function transcriptSubscriberCount(): number {
  return transcriptHandlers.length;
}

/** makeStartupStep is a step of the startup that is done. */
export function makeStartupStep(overrides: Partial<StartupStep> = {}): StartupStep {
  return { id: "data", state: "done", startedAt: "", count: 0, detail: "", ...overrides };
}

/** makeStartupFailure is a startup that failed for a reason that is none of the known ones. */
export function makeStartupFailure(overrides: Partial<StartupFailure> = {}): StartupFailure {
  return {
    case: "other",
    error: "open database: unable to open database file",
    dataDir: "/home/dev/.local/share/myspec",
    logPath: "/home/dev/.local/state/myspec/myspec.log",
    ...overrides,
  };
}

/** makeStartup is a startup that is ready, its only step done. */
export function makeStartup(overrides: Partial<Startup> = {}): Startup {
  return {
    phase: "ready",
    steps: [makeStartupStep()],
    failure: null,
    systemDark: false,
    ...overrides,
  };
}

export function makeState(overrides: Partial<State> = {}): State {
  return {
    migration: null,
    repositories: [makeRepository()],
    repositoryFilter: "",
    theme: "system",
    systemDark: false,
    modelDefaults: makeModelDefaults(),
    modelFactory: makeModelDefaults(),
    modelCatalog: makeModelCatalog(),
    machine: makeMachine(),
    update: makeUpdate(),
    reviewModeDefault: "manual",
    prReviewModeDefault: "manual",
    tasks: [],
    history: [],
    boards: [],
    reviewCenter: makeReviewCenter(),
    deploys: makeDeploys(),
    reviews: [],
    reviewHistory: [],
    discussions: [],
    discussionHistory: [],
    newDiscussionDrafts: [],
    historySummary: makeHistorySummary(),
    cloneFolder: "",
    quit: null,
    ...overrides,
  };
}

export function makeRunningTask(overrides: Partial<RunningTask> = {}): RunningTask {
  return {
    taskId: "task_a1",
    kind: "agent",
    name: "Survey the repository",
    toolUseId: "toolu_agent",
    entryId: "",
    startedAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
    background: true,
    stopping: false,
    stopError: "",
    actions: 3,
    actionLabel: "Reading",
    actionTarget: "internal/session/service.go",
    ...overrides,
  };
}

export function makeQuitRequest(overrides: Partial<QuitRequest> = {}): QuitRequest {
  return {
    sessions: [{ itemId: "task-1", stage: "prd", tasks: [makeRunningTask()] }],
    ...overrides,
  };
}

export function makeHistorySummary(overrides: Partial<HistorySummary> = {}): HistorySummary {
  return {
    tasks: 0,
    reviews: 0,
    discussions: 0,
    oldest: "",
    windowStart: "2026-06-24T12:00:00Z",
    ...overrides,
  };
}

export function makeHistoryPage(overrides: Partial<HistoryPage> = {}): HistoryPage {
  return {
    tasks: [],
    reviews: [],
    discussions: [],
    nextBefore: "",
    nextBeforeId: "",
    matched: 0,
    ...overrides,
  };
}

export function makeRepository(overrides: Partial<Repository> = {}): Repository {
  return {
    id: "repo-1",
    owner: "dev",
    name: "web",
    fullName: "dev/web",
    path: "/home/dev/projects/web",
    missing: false,
    activeTasks: 0,
    archivedTasks: 0,
    cloned: true,
    boardId: "",
    cloning: false,
    cloneError: "",
    reviewInstructions: "",
    activeReviews: 0,
    archivedReviews: 0,
    archivedDiscussions: 0,
    localBoardIds: [],
    localDeployBoardIds: [],
    ...overrides,
  };
}

export function makeRepositoryCandidate(
  overrides: Partial<RepositoryCandidate> = {},
): RepositoryCandidate {
  return {
    owner: "dev",
    name: "web",
    fullName: "dev/web",
    path: "/home/dev/projects/web",
    registered: false,
    ...overrides,
  };
}

export function makeNewDiscussionDraft(
  overrides: Partial<NewDiscussionDraft> = {},
): NewDiscussionDraft {
  return {
    id: "draft-1",
    boardId: "board-1",
    title: "Billing rules",
    text: "Invoices are issued on the last day.",
    savedAt: "2026-10-27T10:00:00Z",
    ...overrides,
  };
}

export function makeBoard(overrides: Partial<Board> = {}): Board {
  return {
    id: "board-1",
    kind: "github",
    owner: "dev",
    ownerType: "organization",
    number: 3,
    title: "Roadmap",
    url: "https://github.com/orgs/dev/projects/3",
    hasStatus: true,
    statuses: [
      { id: "todo", name: "Todo", final: false },
      { id: "in-progress", name: "In progress", final: false },
      { id: "done", name: "Done", final: true },
    ],
    repositoryIds: ["repo-1"],
    readAt: "2026-09-16T12:00:00Z",
    reading: false,
    failure: null,
    viewer: "dev",
    cards: [],
    newCardStatus: "",
    deploys: { configured: false, enabled: false, repositories: 0 },
    ...overrides,
  };
}

/** makeLocalBoard is a board kept only in MySpec, with its three statuses and no reading. */
export function makeLocalBoard(overrides: Partial<Board> = {}): Board {
  return makeBoard({
    id: "local-board-1",
    kind: "local",
    owner: "",
    ownerType: "",
    number: 0,
    title: "Notes",
    url: "",
    statuses: [
      { id: "todo", name: "Todo", final: false },
      { id: "in_progress", name: "In progress", final: false },
      { id: "done", name: "Done", final: true },
    ],
    readAt: "",
    viewer: "",
    newCardStatus: "todo",
    ...overrides,
  });
}

export function makeImage(overrides: Partial<Image> = {}): Image {
  return {
    id: "a",
    url: "/myspec/images/task-1/a.png",
    origin: "user",
    issue: "",
    number: 0,
    alt: "",
    ...overrides,
  };
}

export function makeCardImage(overrides: Partial<CardImage> = {}): CardImage {
  return {
    id: "a".repeat(64),
    url: `/myspec/card-images/${"a".repeat(64)}`,
    origin: "card",
    issue: "dev/web#12",
    number: 12,
    alt: "Logo",
    position: 1,
    count: 1,
    ...overrides,
  };
}

export function makeCardImageFailure(overrides: Partial<CardImageFailure> = {}): CardImageFailure {
  return {
    origin: "card",
    issue: "dev/web#12",
    number: 12,
    url: "https://github.com/user-attachments/assets/1",
    alt: "Logo",
    reason: "it's over 20 MB",
    ...overrides,
  };
}

export function makeBoardCard(overrides: Partial<BoardCard> = {}): BoardCard {
  return {
    key: "dev/web#12",
    repository: "dev/web",
    number: 12,
    title: "Add the login screen",
    url: "https://github.com/dev/web/issues/12",
    state: "open",
    body: "Email and password.",
    statusId: "todo",
    status: "Todo",
    final: false,
    assignees: [],
    fields: [],
    pullRequests: [],
    epic: null,
    epicBody: "",
    siblings: [],
    dependencies: [],
    readAt: "2026-09-16T12:00:00Z",
    unconfirmed: false,
    suggestedName: "12-add-the-login-screen",
    repositoryId: "repo-1",
    activeTaskId: "",
    archivedTaskId: "",
    archivedTaskName: "",
    action: "start",
    otherBoard: "",
    deleteBlocked: "",
    writtenBy: null,
    ...overrides,
  };
}

export function makeWritingDiscussion(
  overrides: Partial<WritingDiscussion> = {},
): WritingDiscussion {
  return { id: "discussion-1", title: "Usage-based pricing tiers", archived: false, ...overrides };
}

export function makeTaskCard(overrides: Partial<TaskCard> = {}): TaskCard {
  return {
    boardId: "board-1",
    key: "dev/web#12",
    repository: "dev/web",
    number: 12,
    title: "Add the login screen",
    url: "https://github.com/dev/web/issues/12",
    status: "In progress",
    state: "open",
    epic: null,
    local: false,
    ...overrides,
  };
}

export function makeBoardRepositoryOption(
  overrides: Partial<BoardRepositoryOption> = {},
): BoardRepositoryOption {
  return {
    owner: "dev",
    name: "web",
    fullName: "dev/web",
    cards: 4,
    checked: true,
    link: "registered",
    repositoryId: "repo-1",
    path: "/home/dev/projects/web",
    clones: [],
    otherBoard: "",
    release: "",
    deploys: false,
    localBoards: 0,
    localDeploys: false,
    ...overrides,
  };
}

export function makeBoardRemoval(overrides: Partial<BoardRemoval> = {}): BoardRemoval {
  return {
    toNoBoard: 0,
    removed: 0,
    toNoBoardNames: [],
    removedNames: [],
    deploys: 0,
    ...overrides,
  };
}

export function makeLocalBoardRemoval(
  overrides: Partial<LocalBoardRemoval> = {},
): LocalBoardRemoval {
  return { cards: 0, discussions: 0, deploys: 0, ...overrides };
}

export function makeCardDeletion(overrides: Partial<CardDeletion> = {}): CardDeletion {
  return { blocked: "", dependents: [], children: [], ...overrides };
}

export function makeDeploys(overrides: Partial<Deploys> = {}): Deploys {
  return {
    boards: [],
    readAt: "",
    reading: false,
    failure: null,
    filter: { boardId: "", title: "" },
    filterGone: "",
    waiting: 0,
    failed: false,
    ...overrides,
  };
}

export function makeDeployBoard(overrides: Partial<DeployBoard> = {}): DeployBoard {
  return { id: "board-1", title: "Roadmap", shown: true, repositories: [], ...overrides };
}

export function makeDeployRepository(overrides: Partial<DeployRepository> = {}): DeployRepository {
  return {
    id: "repo-1",
    owner: "dev",
    name: "web",
    fullName: "dev/web",
    url: "https://github.com/dev/web",
    reading: false,
    readAt: "",
    failure: null,
    environments: [],
    ...overrides,
  };
}

export function makeDeployEnvironment(
  overrides: Partial<DeployEnvironment> = {},
): DeployEnvironment {
  return {
    position: 0,
    name: "Development",
    branch: "dev",
    previousName: "",
    previousBranch: "",
    workflowName: "Deploy",
    workflowUrl: "",
    state: "up_to_date",
    problem: "",
    failed: false,
    pending: false,
    prReady: false,
    running: false,
    busy: false,
    available: "",
    previous: "",
    lastRun: null,
    failedRun: null,
    promotion: null,
    action: null,
    compareUrl: "",
    ...overrides,
  };
}

export function makeDeploySettings(overrides: Partial<DeploySettings> = {}): DeploySettings {
  return { boardId: "board-1", configured: false, enabled: false, repositories: [], ...overrides };
}

export function makeDeployRepositoryOptions(
  overrides: Partial<DeployRepositoryOptions> = {},
): DeployRepositoryOptions {
  return { workflows: [], branches: [], failure: "", ...overrides };
}

export function makeBoardPreview(overrides: Partial<BoardPreview> = {}): BoardPreview {
  return {
    url: "https://github.com/orgs/dev/projects/3",
    owner: "dev",
    ownerType: "organization",
    number: 3,
    title: "Roadmap",
    hasStatus: true,
    statuses: [
      { id: "todo", name: "Todo", final: false },
      { id: "done", name: "Done", final: true },
    ],
    repositories: [makeBoardRepositoryOption()],
    newCardStatus: "",
    goneStatuses: [],
    newStatusIds: [],
    newCardStatusGone: false,
    ...overrides,
  };
}

export function makeMigration(overrides: Partial<Migration> = {}): Migration {
  return {
    cases: [
      {
        kind: "root_task",
        repository: "",
        detail: "",
        tasks: [{ name: "add-login", workspace: "/home/dev/projects", path: "" }],
      },
    ],
    newer: null,
    ...overrides,
  };
}

// TALKING are the statuses of a step with a conversation open, the ones whose implementer exists.
const TALKING: readonly string[] = [
  "implementing",
  "agent_review",
  "addressing_review",
  "awaiting_review",
  "in_review",
  "ready_to_approve",
  "nothing_to_commit",
  "review_failed",
  "resolving_conflict",
  "diverged",
];

// withImplementer gives the step on screen of a task in implementation the implementer the Go side
// builds for it: a task of a test that sets the fields of a session on the task, with no implementer
// on its step, means the session of that step.
function withImplementer(task: TaskSummary, overrides: Partial<TaskSummary>): TaskSummary {
  const given = SESSION_FIELDS.some((key) => overrides[key] !== undefined);
  if (task.stage !== "implementation" || !given) {
    return task;
  }
  return {
    ...task,
    steps: (task.steps ?? []).map((step) =>
      step.number === task.currentStep && step.implementer === null && TALKING.includes(step.status)
        ? { ...step, implementer: implementerOf(step.number, overrides) }
        : step,
    ),
  };
}

export function makeTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return withImplementer(buildTask(overrides), overrides);
}

function buildTask(overrides: Partial<TaskSummary>): TaskSummary {
  return {
    running: [],
    id: "task-1",
    name: "add-login",
    repositoryId: "repo-1",
    repository: "dev/web",
    card: null,
    mode: "structured",
    stage: "prd",
    revisiting: false,
    reviewMode: "manual",
    reviewModeEditable: true,
    prReviewMode: "manual",
    prReviewModeEditable: true,
    prReviewFallback: "",
    sessionStatus: "waiting",
    sessionModel: "claude-fable-5-1",
    sessionEffort: "high",
    turnRunning: false,
    processRunning: false,
    retryAttempt: 0,
    retryMax: 0,
    retryAt: "",
    retryReason: "",
    turnFailed: false,
    turnStartedAt: "",
    pausedAt: "",
    actionLabel: "",
    actionTarget: "",
    contextPercent: null,
    pendingCount: 0,
    corrections: 0,
    hasPrd: false,
    hasTechSpec: false,
    hasOneShot: false,
    steps: [],
    currentStep: 0,
    activeSteps: [],
    pr: null,
    planProblems: [],
    planProposals: [],
    planValid: false,
    situations: [],
    divergence: null,
    models: makeTaskModels(),
    conversations: [],
    branch: "",
    baseBranch: "",
    worktreePath: "",
    canContinue: false,
    artifactVersion: 0,
    lastError: "",
    createdAt: "2026-09-05T10:00:00Z",
    updatedAt: "2026-09-05T10:00:00Z",
    ...overrides,
  };
}

export function makePlanProposal(overrides: Partial<PlanProposal> = {}): PlanProposal {
  return {
    source: "1 | M | Data model | none\n2 | L | API | 1",
    number: 1,
    problem: "",
    steps: [
      { number: 1, title: "Data model", size: "M", dependsOn: [] },
      { number: 2, title: "API", size: "L", dependsOn: [1] },
    ],
    ...overrides,
  };
}

export function makeDivergence(overrides: Partial<Divergence> = {}): Divergence {
  return {
    stage: "step:1",
    kind: "commit_missing",
    branch: "feature/login",
    base: "main",
    commit: "abc1234",
    files: 0,
    all: false,
    pass: 0,
    approved: 0,
    path: "",
    reason: "",
    candidates: [],
    prs: [],
    conflicts: [],
    startedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

export function makeTaskConversation(overrides: Partial<TaskConversation> = {}): TaskConversation {
  return { stage: "prd", startedAt: "2026-09-05T10:00:00Z", ...overrides };
}

export function makeSituation(overrides: Partial<Situation> = {}): Situation {
  return {
    id: "situation-1",
    taskId: "task-1",
    kind: "reply",
    group: "waiting",
    form: "",
    percent: 0,
    place: { kind: "stage", stage: "prd", step: 0 },
    startedAt: "2026-09-05T10:00:00Z",
    ...overrides,
  };
}

export function makeArchivedTask(overrides: Partial<ArchivedTask> = {}): ArchivedTask {
  return {
    id: "task-1",
    name: "add-login",
    repositoryId: "repo-1",
    repository: "dev/web",
    card: null,
    mode: "structured",
    hasPrd: true,
    hasTechSpec: true,
    hasOneShot: false,
    steps: [
      {
        number: 1,
        file: "1-add-the-login-form.md",
        title: "Add the login form",
        reports: [],
        commitSha: "",
      },
    ],
    pr: {
      number: 12,
      url: "https://github.com/dev/web/pull/12",
      state: "merged",
      base: "main",
      mergedBy: "",
      mergedAt: "",
    },
    artifactVersion: 3,
    createdAt: "2026-09-05T10:00:00Z",
    archivedAt: "2026-09-08T10:00:00Z",
    close: null,
    hasPrDraft: false,
    prReports: [],
    ...overrides,
  };
}

export function makeDeletePreview(overrides: Partial<DeletePreview> = {}): DeletePreview {
  return { worktree: null, branch: null, pr: null, steps: [], ...overrides };
}

export function makeLeftover(overrides: Partial<Leftover> = {}): Leftover {
  return {
    repoPath: "/home/dev/code/api",
    worktree: {
      path: "/home/dev/.local/share/myspec/worktrees/acme/api/add-login",
      kept: true,
      error: "permission denied",
      registered: true,
      locked: false,
    },
    branch: null,
    ...overrides,
  };
}

export function makeCloseResult(overrides: Partial<CloseResult> = {}): CloseResult {
  return {
    worktree: { outcome: "done", reason: "", detail: "" },
    branch: { outcome: "done", reason: "", detail: "" },
    base: { outcome: "done", reason: "", detail: "" },
    worktreePath: "/home/dev/.local/share/myspec/worktrees/dev/web/add-login",
    branchName: "add-login",
    baseBranch: "dev",
    baseCommits: 3,
    closedAt: "2026-09-08T10:00:00Z",
    ...overrides,
  };
}

export function makeStep(overrides: Partial<Step> = {}): Step {
  return {
    number: 1,
    file: "1-add-the-login-form.md",
    title: "Add the login form",
    dependsOn: [],
    status: "not_started",
    phase: "",
    block: null,
    worktreePath: "",
    branch: "",
    review: null,
    commitSha: "",
    commitSubject: "",
    committedAt: "",
    model: "claude-opus-5-5[1m]",
    effort: "high",
    adjusted: false,
    modelEditable: true,
    reviewMode: "manual",
    reviewModeAdjusted: false,
    reviewModeEditable: true,
    reviewFallback: "",
    reviewPass: 0,
    reviewRound: 0,
    reports: [],
    reviewer: null,
    implementer: null,
    divergence: null,
    conflicts: [],
    ...overrides,
  };
}

export function makeStepReviewer(overrides: Partial<AgentSession> = {}): AgentSession {
  return makeAgentSession({ sessionStage: "step_review:1", ...overrides });
}

/** makeStepImplementer is the implementer of a step: the conversation step:<n>. */
export function makeStepImplementer(overrides: Partial<AgentSession> = {}): AgentSession {
  return makeAgentSession({ sessionStage: "step:1", ...overrides });
}

// SESSION_FIELDS are the fields of a session that a task of a test may carry for the implementer of its step.
const SESSION_FIELDS = [
  "sessionStatus",
  "sessionModel",
  "sessionEffort",
  "turnRunning",
  "processRunning",
  "retryAttempt",
  "retryMax",
  "retryAt",
  "retryReason",
  "turnFailed",
  "turnStartedAt",
  "pausedAt",
  "actionLabel",
  "actionTarget",
  "contextPercent",
  "pendingCount",
  "lastError",
] as const;

/**
 * implementerOf is the implementer of step n carrying the session fields a test gives a task, the
 * way the task of the planning stages carries its own session: the fields it does not give stay at
 * the default of makeStepImplementer.
 */
export function implementerOf(number: number, fields: Partial<TaskSummary>): AgentSession {
  const given: Partial<AgentSession> = {};
  for (const key of SESSION_FIELDS) {
    if (fields[key] !== undefined) {
      Object.assign(given, { [key]: fields[key] });
    }
  }
  return makeStepImplementer({ sessionStage: `step:${number}`, ...given });
}

/** makePRImplementer is the implementer of the review of a pull request. */
export function makePRImplementer(overrides: Partial<AgentSession> = {}): AgentSession {
  return makeAgentSession({ sessionStage: "pr_fix", ...overrides });
}

function makeAgentSession(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    sessionStage: "",
    sessionStatus: "waiting",
    sessionModel: "claude-opus-5-5[1m]",
    sessionEffort: "high",
    turnRunning: false,
    processRunning: false,
    retryAttempt: 0,
    retryMax: 0,
    retryAt: "",
    retryReason: "",
    turnFailed: false,
    turnStartedAt: "",
    pausedAt: "",
    actionLabel: "",
    actionTarget: "",
    contextPercent: null,
    pendingCount: 0,
    lastError: "",
    ...overrides,
  };
}

export function makePRCheck(overrides: Partial<PRCheck> = {}): PRCheck {
  return {
    name: "test",
    state: "passed",
    conclusion: "success",
    startedAt: "2026-09-27T23:56:08Z",
    completedAt: "2026-09-27T23:58:00Z",
    url: "https://github.com/acme/web/actions/runs/1",
    ...overrides,
  };
}

/** makePRReport is a pass of the review of the pull request of a task: a structured one, recorded with one finding, by default. */
export function makePRReport(overrides: Partial<PRReport> = {}): PRReport {
  return {
    pass: 1,
    file: "review-1.md",
    clean: false,
    structured: true,
    recorded: true,
    findings: [makeReviewFinding()],
    revision: 1,
    edited: false,
    recordedAt: "2026-09-27T17:28:00Z",
    sentAt: "",
    ...overrides,
  };
}

/** makeTextPRReport is a pass of the review of the pull request of a task in text, with no findings. */
export function makeTextPRReport(pass: number, clean: boolean): PRReport {
  return makePRReport({
    pass,
    file: `review-${pass}.md`,
    clean,
    structured: false,
    recorded: false,
    findings: [],
    revision: 0,
    recordedAt: "",
  });
}

export function makePullRequest(overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    status: "preparing",
    block: null,
    worktreePath: "/home/dev/.local/share/myspec/worktrees/dev/web/add-login",
    branch: "add-login",
    baseBranch: "origin/dev",
    draft: null,
    reports: [],
    currentPass: 0,
    unreadableReport: "",
    review: null,
    reviewRound: 0,
    implementer: null,
    implementerStarted: false,
    independentReview: null,
    prNumber: 0,
    prUrl: "",
    prState: "",
    checkedAt: "",
    prBase: "",
    checkError: "",
    trouble: { failedChecks: [], conflict: false },
    checks: [],
    mergeable: "",
    mergedBy: "",
    mergedAt: "",
    canClose: false,
    cloneMissing: false,
    close: null,
    sessionStage: "pr",
    sessionStatus: "waiting",
    sessionModel: "claude-opus-5-5[1m]",
    sessionEffort: "medium",
    turnRunning: false,
    processRunning: false,
    retryAttempt: 0,
    retryMax: 0,
    retryAt: "",
    retryReason: "",
    turnFailed: false,
    turnStartedAt: "",
    pausedAt: "",
    actionLabel: "",
    actionTarget: "",
    contextPercent: null,
    pendingCount: 0,
    lastError: "",
    ...overrides,
  };
}

// factoryChoices is the model and the effort the app ships each stage with, in
// workflow order.
const factoryChoices: { stage: ModelStage; model: string; effort: string }[] = [
  { stage: "prd", model: "claude-fable-5-1", effort: "high" },
  { stage: "tech_spec", model: "claude-fable-5-1", effort: "high" },
  { stage: "plan", model: "claude-fable-5-1", effort: "high" },
  { stage: "one_shot", model: "claude-fable-5-1", effort: "high" },
  { stage: "implementation", model: "claude-opus-5-5[1m]", effort: "high" },
  { stage: "step_review", model: "claude-opus-5-5[1m]", effort: "high" },
  { stage: "pr", model: "claude-opus-5-5[1m]", effort: "medium" },
  { stage: "pr_review", model: "claude-opus-5-5[1m]", effort: "high" },
  { stage: "pr_fix", model: "claude-opus-5-5[1m]", effort: "high" },
  { stage: "discussion", model: "claude-fable-5-1", effort: "high" },
];

/** REFERENCE_EFFORTS are the five levels the reference CLI lists for the models that take one. */
const REFERENCE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

/** makeCatalogModel is one model of the catalog, with every effort unless told otherwise. */
export function makeCatalogModel(overrides: Partial<CatalogModel> = {}): CatalogModel {
  return { name: "claude-sonnet-5", efforts: [...REFERENCE_EFFORTS], ...overrides };
}

/** makeModelCatalog is the catalog of the reference machine: Opus 5.5 (1M), Fable 5.1, Sonnet 5 and Haiku 4.5, which takes no effort. */
export function makeModelCatalog(overrides: Partial<ModelCatalog> = {}): ModelCatalog {
  return {
    models: [
      makeCatalogModel({ name: "claude-opus-5-5[1m]" }),
      makeCatalogModel({ name: "claude-fable-5-1" }),
      makeCatalogModel({ name: "claude-sonnet-5" }),
      makeCatalogModel({ name: "claude-haiku-4-5-20251001", efforts: [] }),
    ],
    failure: "",
    ...overrides,
  };
}

/** makeModelDefaults are the factory choices of the ten stages of the app. */
export function makeModelDefaults(): StageModel[] {
  return factoryChoices.map((choice) => ({ ...choice }));
}

/**
 * makeTaskModels are the models of the eight stages of a Structured task in the
 * PRD, whose session runs while every other stage is still to start, with what
 * overrides says of each line.
 */
export function makeTaskModels(
  overrides: Partial<Record<ModelStage, Partial<TaskStageModel>>> = {},
): TaskStageModel[] {
  return (
    factoryChoices
      // A task has neither the One-Shot planning nor the discussion, which is no
      // stage of a task at all.
      .filter((choice) => choice.stage !== "one_shot" && choice.stage !== "discussion")
      .map((choice) => ({
        ...choice,
        editable: choice.stage !== "prd",
        live: choice.stage === "prd",
        ...overrides[choice.stage],
      }))
  );
}

export function makePrompt(overrides: Partial<Prompt> = {}): Prompt {
  return {
    stage: "prd",
    text: "# PRD Creator\n\nWrite the PRD of {{task_name}}.\n",
    modified: false,
    placeholders: ["{{task_name}}", "{{artifacts_dir}}", "{{prd_path}}", "{{initial_context}}"],
    editedAt: "",
    lines: 3,
    defaultLines: 3,
    ...overrides,
  };
}

/** makePromptListings are the eleven prompts of the list, in workflow order, none edited. */
export function makePromptListings(): PromptListing[] {
  return [
    "prd",
    "tech_spec",
    "plan",
    "one_shot",
    "step_review",
    "commit",
    "pr",
    "pr_review",
    "pr_fix",
    "discussion",
    "discussion_register",
  ].map((stage) => ({ stage, modified: false, editedAt: "" }));
}

/** MACHINE_ITEM_IDS are the six items of the check, in its order. */
const MACHINE_ITEM_IDS: readonly MachineItemId[] = [
  "claude_found",
  "claude_login",
  "claude_version",
  "gh_found",
  "gh_login",
  "gh_scopes",
  "gh_version",
];

/** makeMachineItem is an item of the check that ended ok. */
export function makeMachineItem(
  id: MachineItemId,
  overrides: Partial<MachineItem> = {},
): MachineItem {
  return { id, result: "ok", reason: "", detail: "", ...overrides };
}

/** makeMachine is a machine that was checked and has everything the app needs. */
export function makeMachine(overrides: Partial<Machine> = {}): Machine {
  return {
    checked: true,
    running: false,
    notice: false,
    items: MACHINE_ITEM_IDS.map((id) => makeMachineItem(id)),
    claudePath: "/home/user/.local/bin/claude",
    claudeOverride: "",
    claudeVersion: "2.1.291",
    minVersion: "2.1.291",
    ghAccount: "octocat",
    ghVersion: "2.102.0",
    ghMinVersion: "2.99.0",
    ghScopes: ["gist", "project", "read:org", "repo", "workflow"],
    missingScopes: [],
    ...overrides,
  };
}

/** makeUpdate is a release build checked a minute before the scenes' moment, on the latest version. */
export function makeUpdate(overrides: Partial<Update> = {}): Update {
  return {
    version: "0.4.0",
    checks: true,
    running: false,
    checkedAt: new Date(Date.parse("2026-09-24T14:09:00")).toISOString(),
    latest: "",
    releases: [],
    failure: null,
    installCommand:
      "curl -fsSL https://raw.githubusercontent.com/guilhermt/MySpec/main/install.sh | sh",
    install: makeUpdateInstall(),
    ...overrides,
  };
}

/** makeUpdateInstall is where no installation ran: idle, nothing working. */
export function makeUpdateInstall(overrides: Partial<UpdateInstall> = {}): UpdateInstall {
  return {
    phase: "idle",
    target: "",
    version: "",
    failure: null,
    restartError: "",
    working: [],
    ...overrides,
  };
}

/** makeUpdateInstallFailure is an installation that failed without a connection. */
export function makeUpdateInstallFailure(
  overrides: Partial<UpdateInstallFailure> = {},
): UpdateInstallFailure {
  return { kind: "offline", reason: "", commands: [], ...overrides };
}

/** makeUpdateRelease is a release with notes as GitHub generates them. */
export function makeUpdateRelease(overrides: Partial<UpdateRelease> = {}): UpdateRelease {
  return {
    version: "0.5.0",
    publishedAt: "2026-10-16T12:00:00Z",
    notes: "## What's Changed\n* Show the version in Settings by @guilhermt in #130",
    ...overrides,
  };
}

/** withMachineItems swaps the named items of a machine, keeping the order. */
export function withMachineItems(
  machine: Machine,
  changes: Partial<Record<MachineItemId, Partial<MachineItem>>>,
): Machine {
  return {
    ...machine,
    items: (machine.items ?? []).map((item) => ({ ...item, ...changes[item.id as MachineItemId] })),
  };
}

export function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    files: [
      { path: "src/LoginForm.tsx", kind: "modified", staged: true, partial: false },
      { path: "src/api/login.ts", kind: "added", staged: false, partial: false },
    ],
    staged: 1,
    total: 2,
    percent: 50,
    error: "",
    ...overrides,
  };
}

export function makeReviewCenter(overrides: Partial<ReviewCenter> = {}): ReviewCenter {
  return {
    pullRequests: [],
    failures: [],
    readAt: "",
    reading: false,
    filters: makeReviewFilters(),
    pendingCount: 0,
    authors: [],
    labels: [],
    ...overrides,
  };
}

export function makeReviewFilters(overrides: Partial<ReviewFilters> = {}): ReviewFilters {
  return {
    boardId: "",
    repositoryId: "",
    authorsInclude: [],
    authorsExclude: [],
    labelsInclude: [],
    labelsExclude: [],
    boardName: "",
    repositoryName: "",
    ...overrides,
  };
}

export function makePullRequestRow(overrides: Partial<PullRequestRow> = {}): PullRequestRow {
  return {
    key: "dev/web#31",
    repositoryId: "repo-1",
    repository: "dev/web",
    boardId: "",
    number: 31,
    title: "Add the login screen",
    url: "https://github.com/dev/web/pull/31",
    author: "alice",
    labels: [],
    draft: false,
    own: false,
    card: null,
    reviewed: false,
    newCommits: false,
    pending: true,
    filtered: false,
    taskId: "",
    reviewId: "",
    action: "review",
    updatedAt: "2026-09-16T12:00:00Z",
    headBranch: "login-screen",
    baseBranch: "dev",
    body: "",
    checks: [],
    mergeable: "",
    yourReview: null,
    newCommitCount: 0,
    ...overrides,
  };
}

export function makePullReview(overrides: Partial<PullReview> = {}): PullReview {
  return { state: "approved", at: "2026-09-24T10:02:00Z", ...overrides };
}

export function makeMarkerCommit(overrides: Partial<MarkerCommit> = {}): MarkerCommit {
  return { sha: "c19f02e", subject: "Fix the time zone rule", author: "rsouza", ...overrides };
}

export function makePullsFailure(overrides: Partial<PullsFailure> = {}): PullsFailure {
  return {
    repositoryId: "repo-1",
    repository: "dev/web",
    message: "Couldn't read from GitHub: exit status 1",
    failedAt: "",
    ...overrides,
  };
}

export function makeReviewSummary(overrides: Partial<ReviewSummary> = {}): ReviewSummary {
  return {
    running: [],
    id: "review-1",
    repositoryId: "repo-1",
    repository: "dev/web",
    number: 31,
    title: "Add the login screen",
    author: "alice",
    url: "https://github.com/dev/web/pull/31",
    headBranch: "add-login",
    baseBranch: "dev",
    own: false,
    taskId: "",
    taskName: "",
    taskWorking: false,
    mode: "publish",
    status: "reviewing",
    card: null,
    worktreePath: "/home/dev/.local/share/myspec/worktrees/dev/web/pr_31",
    passes: [],
    stalePass: false,
    checkError: "",
    checkErrorAt: "",
    checks: [],
    mergeable: "",
    checkedAt: "",
    newCommits: 0,
    staleCommits: 0,
    trouble: { failedChecks: [], conflict: false },
    publishError: "",
    passBlocked: "",
    pushBlocked: false,
    unreadableReport: "",
    review: null,
    verdicts: ["approve", "request_changes", "comment"],
    canPublish: false,
    canApply: false,
    canApprove: false,
    canReviewAgain: false,
    sessionStage: "review",
    sessionStatus: "working",
    sessionModel: "claude-opus-5-5[1m]",
    sessionEffort: "high",
    turnRunning: true,
    processRunning: true,
    retryAttempt: 0,
    retryMax: 0,
    retryAt: "",
    retryReason: "",
    turnFailed: false,
    turnStartedAt: "",
    pausedAt: "",
    actionLabel: "",
    actionTarget: "",
    contextPercent: null,
    pendingCount: 0,
    lastError: "",
    situations: [],
    divergence: null,
    createdAt: "2026-09-16T12:00:00Z",
    ...overrides,
  };
}

export function makeReviewPass(overrides: Partial<ReviewPass> = {}): ReviewPass {
  return {
    pass: 1,
    file: "review-1.md",
    recorded: true,
    clean: false,
    instructions: "",
    summary: "Two things to fix.",
    findings: [makeReviewFinding()],
    revision: 1,
    published: false,
    publishedAt: "",
    publishedUrl: "",
    verdict: "",
    edited: false,
    checks: [],
    mergeable: "",
    checksReadAt: "",
    recordedAt: "",
    sentAt: "",
    sent: false,
    summaryPublished: false,
    ...overrides,
  };
}

export function makeReviewFinding(overrides: Partial<ReviewFinding> = {}): ReviewFinding {
  return {
    number: 1,
    title: "The token is never cleared",
    path: "src/login.ts",
    line: 12,
    lineUrl: "https://github.com/dev/web/pull/31/files#diff-…R12",
    text: "The token is never cleared.",
    decision: "",
    placement: "",
    ...overrides,
  };
}

export function makeArchivedReview(overrides: Partial<ArchivedReview> = {}): ArchivedReview {
  return {
    id: "review-1",
    repositoryId: "repo-1",
    repository: "dev/web",
    number: 31,
    title: "Add the login screen",
    author: "alice",
    url: "https://github.com/dev/web/pull/31",
    mode: "publish",
    outcome: "merged",
    baseBranch: "dev",
    card: null,
    passes: [makeReviewPass()],
    mergedBy: "",
    mergedAt: "",
    closedAt: "",
    createdAt: "2026-09-16T12:00:00Z",
    archivedAt: "2026-09-17T12:00:00Z",
    ...overrides,
  };
}

export function makeDiscussion(overrides: Partial<DiscussionSummary> = {}): DiscussionSummary {
  return {
    running: [],
    id: "discussion-1",
    boardId: "board-1",
    board: "Roadmap",
    boardKind: "github",
    title: "Invoices",
    text: "Split the invoices screen.",
    status: "discussing",
    cards: [makeDiscussionCard()],
    drafts: [],
    round: 0,
    publishing: false,
    draftsRead: false,
    draftsRevision: 0,
    unreadableDrafts: "",
    moduleField: "Module",
    moduleOptions: ["Billing", "Invoices"],
    repositories: [{ id: "repo-1", fullName: "dev/web", cloned: true, missing: false }],
    canArchive: true,
    archiveHint: "",
    sessionStage: "discussion",
    sessionStatus: "working",
    sessionModel: "claude-opus-5-5[1m]",
    sessionEffort: "high",
    turnRunning: true,
    processRunning: true,
    retryAttempt: 0,
    retryMax: 0,
    retryAt: "",
    retryReason: "",
    turnFailed: false,
    turnStartedAt: "",
    pausedAt: "",
    actionLabel: "",
    actionTarget: "",
    contextPercent: null,
    pendingCount: 0,
    lastError: "",
    situations: [],
    divergence: null,
    createdAt: "2026-09-16T12:00:00Z",
    ...overrides,
  };
}

export function makeDiscussionCard(overrides: Partial<DiscussionCard> = {}): DiscussionCard {
  return {
    key: "dev/web#12",
    repository: "dev/web",
    number: 12,
    title: "Add the login screen",
    url: "https://github.com/dev/web/issues/12",
    ...overrides,
  };
}

export function makeDraft(overrides: Partial<Draft> = {}): Draft {
  return {
    id: "draft-1",
    position: 1,
    kind: "new",
    source: "agent",
    repository: "dev/web",
    repositoryId: "repo-1",
    card: null,
    title: "Export the invoices",
    body: "A button that exports the list.",
    module: "",
    epic: null,
    dependencies: [],
    current: null,
    decision: "",
    revision: 1,
    warnings: [],
    images: [],
    outcome: "",
    number: 0,
    url: "",
    published: false,
    publishedAt: "",
    publishError: "",
    hold: { reason: "", title: "", left: 0, approved: 0, cards: 0 },
    publishing: false,
    round: 1,
    revised: false,
    approvalCleared: false,
    approvePublishes: [],
    discardPublishes: [],
    approveHold: { reason: "", title: "", left: 0, approved: 0, cards: 0 },
    ...overrides,
  };
}

export function makeDraftRef(overrides: Partial<DraftRef> = {}): DraftRef {
  return {
    draft: "draft-2",
    key: "",
    reference: "",
    title: "Group the invoices",
    url: "",
    ...overrides,
  };
}

export function makeArchivedDiscussion(
  overrides: Partial<ArchivedDiscussion> = {},
): ArchivedDiscussion {
  return {
    id: "discussion-1",
    boardId: "board-1",
    board: "Roadmap",
    boardKind: "github",
    title: "Invoices",
    text: "Split the invoices screen.",
    cards: [makeDiscussionCard()],
    drafts: [makeDraft()],
    publishedCount: 1,
    repositoryIds: ["repo-1"],
    createdAt: "2026-09-16T12:00:00Z",
    archivedAt: "2026-09-17T12:00:00Z",
    ...overrides,
  };
}

let entrySeq = 0;

// Every entry carries exactly the payload of its kind, like the Go side.
function payloadOf(kind: EntryKind): Omit<Entry, "id" | "seq" | "turnId" | "kind" | "createdAt"> {
  const empty = {
    user: null,
    assistant: null,
    action: null,
    permission: null,
    question: null,
    marker: null,
    error: null,
  };
  switch (kind) {
    case "user":
      return {
        ...empty,
        user: {
          text: "Add a login screen",
          images: [],
          pending: false,
          prompt: false,
          app: false,
          sent: "",
          appKind: "",
          appPass: 0,
          appRound: 0,
          appRounds: 0,
          appCount: 0,
        },
      };
    case "assistant":
      return {
        ...empty,
        assistant: {
          messageId: "msg_1",
          blockIndex: 0,
          text: "On it.",
          complete: true,
          interrupted: false,
          parentToolUseId: "",
          interruptedBy: "",
          proposals: [],
        },
      };
    case "action":
      return {
        ...empty,
        action: makeAction(),
      };
    case "permission":
      return {
        ...empty,
        permission: {
          requestId: "req-1",
          toolUseId: "toolu_1",
          tool: "Bash",
          displayName: "Bash",
          description: "List the working directory",
          input: '{"command":"ls"}',
          suggestions: "",
          blockedPath: "",
          decisionReason: "",
          suppressAlwaysAllow: false,
          defaultToNo: false,
          status: "pending",
          denyMessage: "",
          answeredAt: "",
          parentToolUseId: "",
          deviation: false,
        },
      };
    case "question":
      return {
        ...empty,
        question: {
          requestId: "req-1",
          toolUseId: "toolu_1",
          questions: [
            {
              question: "Which database?",
              header: "Database",
              options: [
                { label: "SQLite", description: "One file, no server" },
                { label: "Postgres", description: "A server to run" },
              ],
              multiSelect: false,
            },
          ],
          answers: null,
          status: "pending",
          answeredAt: "",
        },
      };
    case "marker":
      return {
        ...empty,
        marker: {
          type: "prd_written",
          preTokens: 0,
          stage: "",
          step: 0,
          pass: 0,
          clean: false,
          findings: -1,
          restarted: false,
          percent: 0,
          attempts: 0,
          reason: "",
          interruptedBy: "",
          sha: "",
          subject: "",
          pushed: false,
          number: 0,
          base: "",
          passed: 0,
          total: 0,
          failed: [],
          conflict: false,
          title: "",
          files: 0,
          paths: [],
          problems: [],
          model: "",
          effort: "",
          mode: "",
          approved: 0,
          discarded: 0,
          verdict: "",
          inline: 0,
          body: 0,
          summary: false,
          minimal: false,
          url: "",
          commits: [],
          wakes: [],
          background: [],
          divergence: null,
          count: 0,
          board: "",
          epics: [],
          round: 0,
          changed: 0,
          added: 0,
          dropped: 0,
          before: [],
        },
      };
    case "error":
      return {
        ...empty,
        error: { kind: "turn_error", message: "the agent stopped", retryable: true },
      };
  }
}

export function makeAction(overrides: Partial<ActionEntry> = {}): ActionEntry {
  return {
    toolUseId: "toolu_1",
    tool: "Read",
    label: "Read",
    target: "src/main.tsx",
    status: "done",
    description: "",
    commandLines: 0,
    startedAt: "",
    finishedAt: "",
    exitCode: -1,
    parentToolUseId: "",
    interruptedBy: "",
    outputLines: 0,
    outputTail: "",
    outputTruncated: false,
    background: false,
    taskId: "",
    prompt: "",
    ...overrides,
  };
}

export function makeEntry(kind: EntryKind, overrides: Partial<Entry> = {}): Entry {
  entrySeq += 1;
  return {
    id: `entry-${entrySeq}`,
    seq: entrySeq,
    turnId: "entry-1",
    kind,
    createdAt: "2026-09-05T10:00:00Z",
    ...payloadOf(kind),
    ...overrides,
  };
}

export function makeTranscript(overrides: Partial<Transcript> = {}): Transcript {
  return {
    taskId: "task-1",
    sessionId: "session-1",
    stage: "prd",
    entries: [],
    pending: [],
    ...overrides,
  };
}

export function resetWailsMock(): void {
  startupHandlers = [];
  stateHandlers = [];
  transcriptHandlers = [];
  situationStartedHandlers = [];
  situationOpenHandlers = [];
  deployFinishedHandlers = [];
  deployOpenHandlers = [];
  entrySeq = 0;
  for (const fn of Object.values(api)) {
    fn.mockClear();
  }
  onStartupChanged.mockClear();
  onStateChanged.mockClear();
  onTranscriptChanged.mockClear();
  onSituationStarted.mockClear();
  onSituationOpen.mockClear();
  onDeployFinished.mockClear();
  onDeployOpen.mockClear();
  api.getStartup.mockImplementation(() => Promise.resolve(makeStartup()));
  api.getState.mockImplementation(() => Promise.resolve(makeState()));
  api.scanRepositories.mockImplementation(() => Promise.resolve([]));
  api.addRepository.mockImplementation(() => Promise.resolve());
  api.cloneRepository.mockImplementation(() => Promise.resolve(true));
  api.previewBoard.mockImplementation(() => Promise.resolve(makeBoardPreview()));
  api.previewEditBoard.mockImplementation(() => Promise.resolve(makeBoardPreview()));
  api.checkBoardRepository.mockImplementation(() => Promise.resolve(makeBoardRepositoryOption()));
  api.previewRemoveBoard.mockImplementation(() => Promise.resolve(makeBoardRemoval()));
  api.addLocalBoard.mockImplementation(() =>
    Promise.resolve({ id: "local-board-1", nameError: "" }),
  );
  api.updateLocalBoard.mockImplementation((id) => Promise.resolve({ id, nameError: "" }));
  api.previewRemoveLocalBoard.mockImplementation(() => Promise.resolve(makeLocalBoardRemoval()));
  api.previewDeleteCard.mockImplementation(() => Promise.resolve(makeCardDeletion()));
  api.deploySettings.mockImplementation(() => Promise.resolve(makeDeploySettings()));
  api.readDeployRepository.mockImplementation(() => Promise.resolve(makeDeployRepositoryOptions()));
  api.cardContext.mockImplementation(() => Promise.resolve("### Card: Add the login screen\n"));
  api.cardImages.mockImplementation(() => Promise.resolve({ images: [], failures: [] }));
  api.createTask.mockImplementation(() => Promise.resolve("task-1"));
  api.startReview.mockImplementation(() => Promise.resolve("review-1"));
  api.startDiscussion.mockImplementation(() => Promise.resolve("discussion-1"));
  api.saveNewDiscussionDraft.mockImplementation(() => Promise.resolve("draft-1"));
  api.deleteNewDiscussionDraft.mockImplementation(() => Promise.resolve());
  api.discussionContext.mockImplementation(() => Promise.resolve("## Board\n"));
  api.groupIntoEpic.mockImplementation(() => Promise.resolve("draft-epic"));
  api.readDiscussionArtifact.mockImplementation(() => Promise.resolve("# Discussion\n"));
  api.listArchived.mockImplementation(() => Promise.resolve(makeHistoryPage()));
  api.getArchived.mockImplementation(() =>
    Promise.resolve({ task: null, review: null, discussion: null }),
  );
  api.deleteTask.mockImplementation(() => Promise.resolve({ leftovers: [] }));
  api.deleteReview.mockImplementation(() => Promise.resolve({ leftovers: [] }));
  api.readReviewArtifact.mockImplementation(() => Promise.resolve("## Findings\n"));
  api.getTaskOutput.mockImplementation(() =>
    Promise.resolve({ text: "", lines: 0, truncated: false }),
  );
  api.getTranscript.mockImplementation((taskId, stage) =>
    Promise.resolve(makeTranscript({ taskId, stage })),
  );
  api.getActionOutput.mockImplementation(() =>
    Promise.resolve({ text: "", lines: 0, truncated: false }),
  );
  api.getPrompt.mockImplementation((stage) => Promise.resolve(makePrompt({ stage })));
  api.savePrompt.mockImplementation((stage, text) =>
    Promise.resolve(
      makePrompt({ stage, text, modified: true, editedAt: new Date().toISOString() }),
    ),
  );
  api.restorePrompt.mockImplementation((stage) => Promise.resolve(makePrompt({ stage })));
  api.listPrompts.mockImplementation(() => Promise.resolve(makePromptListings()));
  api.checkMachine.mockImplementation(() => Promise.resolve(makeMachine()));
  api.checkForUpdates.mockImplementation(() => Promise.resolve(makeUpdate()));
  api.installUpdate.mockImplementation(() =>
    Promise.resolve(
      makeUpdate({ install: makeUpdateInstall({ phase: "installing", target: "0.5.0" }) }),
    ),
  );
  api.restartForUpdate.mockImplementation(() => Promise.resolve());
}
