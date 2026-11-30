import { beforeEach, describe, expect, it, vi } from "vitest";
import { olderKey } from "@/lib/history";
import { api } from "@/lib/wails";
import {
  addBoard,
  addDraftDependency,
  addRepository,
  addRepositoryToBoard,
  adoptTask,
  answerPermissionInPlace,
  answerQuestionInPlace,
  applyReview,
  approvePR,
  approveReview,
  approveStep,
  archiveDiscussionInPlace,
  askAgainTask,
  askReviewAgain,
  backToStageInPlace,
  browseRepository,
  cancelQuit,
  cardContext,
  changeClonePath,
  changeRepositoryPath,
  checkAgainTask,
  checkBoardRepository,
  checkMachine,
  checkMachineAgain,
  chooseCloneFolder,
  cleanAndStartStep,
  cloneRepository,
  closeTask,
  continueStage,
  createTask,
  decideDraft,
  decideFindingInPlace,
  deleteArchivedInPlace,
  deleteDiscussionInPlace,
  deleteReviewInPlace,
  deleteTaskInPlace,
  discardDraft,
  discardStageInPlace,
  discardStepInPlace,
  discussionContext,
  findArchived,
  followTaskReviewMode,
  groupIntoEpicInPlace,
  installUpdate,
  interrupt,
  listPrompts,
  loadOlderHistory,
  loadTranscript,
  openExternal,
  openFileInEditor,
  openFindingInEditor,
  openInEditor,
  openPR,
  openReviewInEditor,
  pause,
  pauseTaskInPlace,
  previewBoard,
  previewEditBoard,
  previewRemoveBoard,
  publishReview,
  quitAnyway,
  readActionOutput,
  readDeletePreview,
  readEarlierConversation,
  refreshBoard,
  refreshCard,
  refreshDeployRepository,
  refreshDeploys,
  refreshPR,
  refreshPullRequests,
  refreshReviewPR,
  removeBoard,
  removeDraftDependency,
  removePending,
  removeRepository,
  restartForUpdate,
  resume,
  resumeInPlace,
  resumeTaskInPlace,
  retry,
  retryPR,
  retryPublish,
  retryStep,
  reviewAgain,
  reviewStepMyself,
  saveDraftText,
  saveFindingTextInPlace,
  saveReviewSummary,
  scanRepositories,
  sendMessageInPlace,
  setDeployFilter,
  setDraftEpic,
  setDraftEpicInPlace,
  setDraftModule,
  setDraftRepository,
  setModelDefaultInPlace,
  setRepositoryFilter,
  setReviewFilters,
  setReviewInstructions,
  setReviewMode,
  setReviewModeDefaultInPlace,
  setReviewModeInPlace,
  setStageModelInPlace,
  setStepReviewMode,
  setTheme,
  startDiscussion,
  startReview,
  stopTasksInPlace,
  stopTasksOf,
  tryStartupAgain,
  updateBoard,
} from "@/store/actions";
import { useAppStore } from "@/store/app-store";
import { resetAppStore } from "@/test/render";
import {
  makeArchivedDiscussion,
  makeArchivedReview,
  makeArchivedTask,
  makeBoard,
  makeBoardCard,
  makeBoardPreview,
  makeBoardRemoval,
  makeBoardRepositoryOption,
  makeDeletePreview,
  makeDiscussion,
  makeDraft,
  makeEntry,
  makeHistoryPage,
  makeHistorySummary,
  makeLeftover,
  makeMachine,
  makeRepository,
  makeReviewFilters,
  makeReviewSummary,
  makeRunningTask,
  makeState,
  makeTask,
  makeTranscript,
} from "@/test/wails-mock";

beforeEach(() => {
  resetAppStore();
});

describe("the app notice of a failed action", () => {
  function withState(missing = false) {
    resetAppStore({
      state: makeState({
        repositories: [makeRepository({ id: "repo-1", fullName: "dev/web", missing })],
        boards: [makeBoard({ id: "board-1", title: "Roadmap", cards: [makeBoardCard()] })],
        tasks: [makeTask({ id: "task-1", name: "add-login", repositoryId: "repo-1" })],
        history: [makeArchivedTask({ id: "task-9", name: "old-login" })],
        reviews: [makeReviewSummary({ id: "review-1", title: "Rate limit per API key" })],
        discussions: [makeDiscussion({ id: "discussion-1", title: "Pricing tiers" })],
      }),
    });
  }

  it("names the action with its item and says to try again", async () => {
    withState();
    vi.mocked(api.pause).mockRejectedValueOnce(new Error("no session"));

    await pause("task-1", "prd");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't pause add-login",
      detail: "no session. Try again.",
    });
  });

  it("names an item inside the label by the title the tree gives it", async () => {
    withState();
    vi.mocked(api.refreshReviewPR).mockRejectedValueOnce(new Error("gh is down"));

    await refreshReviewPR("review-1");

    expect(useAppStore.getState().error?.label).toBe(
      "Couldn't check the pull request of Rate limit per API key",
    );
  });

  it("names an archived task", async () => {
    withState();
    vi.mocked(api.openInEditor).mockRejectedValueOnce(new Error("no worktree"));

    await openInEditor("task-9", 0);

    expect(useAppStore.getState().error?.label).toBe("Couldn't open old-login in the editor");
  });

  it("says only the message when the action has no known way out", async () => {
    withState();
    vi.mocked(api.openExternal).mockRejectedValueOnce(new Error("no browser"));

    await openExternal("https://github.com/dev/web");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't open the link",
      detail: "no browser",
    });
  });

  it("asks to check gh for an action that talks to GitHub", async () => {
    withState();
    vi.mocked(api.refreshBoard).mockRejectedValueOnce(new Error("HTTP 401"));
    vi.mocked(api.cardContext).mockRejectedValueOnce(new Error("HTTP 401"));

    await refreshBoard("board-1");
    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't refresh the board Roadmap",
      detail: "HTTP 401. Check that gh is signed in.",
    });

    await cardContext("board-1", "dev/web#12");
    expect(useAppStore.getState().error?.label).toBe("Couldn't read the card #12");
  });

  it("names the repository by its full name", async () => {
    withState();
    vi.mocked(api.setRepositoryFilter).mockRejectedValueOnce(new Error("disk full"));

    await setRepositoryFilter("repo-1");

    expect(useAppStore.getState().error?.label).toBe("Couldn't show the tasks of dev/web");
  });

  it("says every repository when the filter is cleared", async () => {
    withState();
    vi.mocked(api.setRepositoryFilter).mockRejectedValueOnce(new Error("disk full"));

    await setRepositoryFilter("");

    expect(useAppStore.getState().error?.label).toBe("Couldn't show every repository");
  });

  it("answers the refusal of going back to a stage, without the app notice", async () => {
    withState();
    vi.mocked(api.backToStage).mockRejectedValueOnce(new Error("busy"));

    expect(await backToStageInPlace("task-1", "tech_spec")).toBe("busy");
    expect(useAppStore.getState().error).toBeNull();
    expect(await backToStageInPlace("task-1", "tech_spec")).toBeNull();
  });

  it("answers the refusal of discarding a stage and of a step", async () => {
    withState();
    vi.mocked(api.discardStage).mockRejectedValueOnce(new Error("disk full"));
    vi.mocked(api.discardStep).mockRejectedValueOnce(new Error("the clone is missing"));

    expect(await discardStageInPlace("task-1", "prd")).toBe("disk full");
    expect(await discardStepInPlace("task-1", 2, true)).toBe("the clone is missing");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("says to change the path of a missing clone", async () => {
    withState(true);
    vi.mocked(api.retryStep).mockRejectedValueOnce(new Error("the clone is missing"));

    await retryStep("task-1", 2);

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't retry the step of add-login",
      detail: "the clone is missing. Change the path of the clone in Settings.",
    });
  });

  it("says to try again when the clone of the task is there", async () => {
    withState();
    vi.mocked(api.closeTask).mockRejectedValueOnce(new Error("not merged"));

    await closeTask("task-1");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't close add-login",
      detail: "not merged. Try again.",
    });
  });

  it("says the item when it is gone", async () => {
    vi.mocked(api.interrupt).mockRejectedValueOnce(new Error("no such task"));

    await interrupt("task-7", "prd");

    expect(useAppStore.getState().error?.label).toBe("Couldn't stop the agent of the item");
  });
});

describe("answerQuestionInPlace", () => {
  const choices = { 0: { labels: ["Yes"], other: null } };

  it("marks the question sending while the answer is on its way", async () => {
    let resolve: () => void = () => {};
    vi.mocked(api.answerQuestion).mockReturnValueOnce(
      new Promise<void>((done) => {
        resolve = done;
      }),
    );

    const sent = answerQuestionInPlace("task-1", "prd", "req-1", { Q: "Yes" });

    expect(useAppStore.getState().questionSending).toEqual({ "req-1": true });
    resolve();
    await expect(sent).resolves.toBe("");
  });

  it("sends the answers and keeps the choices and the sending until the conversation answers", async () => {
    useAppStore.getState().setQuestionChoices("req-1", choices);

    await expect(answerQuestionInPlace("task-1", "prd", "req-1", { Q: "Yes" })).resolves.toBe("");

    expect(api.answerQuestion).toHaveBeenCalledWith("task-1", "prd", "req-1", { Q: "Yes" });
    expect(useAppStore.getState().questionChoices["req-1"]).toEqual(choices);
    expect(useAppStore.getState().questionSending).toEqual({ "req-1": true });
  });

  it("answers the reason of a failure without the app notice, no longer sending", async () => {
    useAppStore.getState().setQuestionChoices("req-1", choices);
    vi.mocked(api.answerQuestion).mockRejectedValueOnce(new Error("the session stopped"));

    await expect(answerQuestionInPlace("task-1", "prd", "req-1", {})).resolves.toBe(
      "the session stopped",
    );
    expect(useAppStore.getState().error).toBeNull();
    expect(useAppStore.getState().questionChoices["req-1"]).toEqual(choices);
    expect(useAppStore.getState().questionSending).toEqual({});
  });
});

describe("resumeInPlace", () => {
  it("resumes the session and answers nothing", async () => {
    await expect(resumeInPlace("task-1", "prd")).resolves.toBe("");

    expect(api.resume).toHaveBeenCalledWith("task-1", "prd");
  });

  it("answers the reason of a failure without the app notice", async () => {
    vi.mocked(api.resume).mockRejectedValueOnce(new Error("the worktree is gone"));

    await expect(resumeInPlace("task-1", "prd")).resolves.toBe("the worktree is gone");
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("answerPermissionInPlace", () => {
  it("sends the decision and answers nothing", async () => {
    await expect(answerPermissionInPlace("task-1", "prd", "req-1", "deny", "no")).resolves.toBe("");

    expect(api.answerPermission).toHaveBeenCalledWith("task-1", "prd", "req-1", "deny", "no");
  });

  it("answers the reason of a failure without the app notice", async () => {
    vi.mocked(api.answerPermission).mockRejectedValueOnce(new Error("the session stopped"));

    await expect(answerPermissionInPlace("task-1", "prd", "req-1", "allow", "")).resolves.toBe(
      "the session stopped",
    );
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("stopTasksInPlace", () => {
  it("stops the tasks and answers nothing", async () => {
    await expect(stopTasksInPlace("task-1", "step:1", ["task_a1", "task_a2"])).resolves.toBeNull();

    expect(api.stopTasks).toHaveBeenCalledWith("task-1", "step:1", ["task_a1", "task_a2"]);
  });

  it("answers the reason of a refusal without the app notice", async () => {
    vi.mocked(api.stopTasks).mockRejectedValueOnce(new Error("No task found with ID: x"));

    await expect(stopTasksInPlace("task-1", "step:1", ["x"])).resolves.toBe(
      "No task found with ID: x",
    );
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("stopTasksOf", () => {
  it("stops every conversation at once, with no notice", async () => {
    await stopTasksOf("task-1", [
      {
        stage: "step:1",
        tasks: [makeRunningTask({ taskId: "a" }), makeRunningTask({ taskId: "b" })],
      },
      { stage: "step_review:1", tasks: [makeRunningTask({ taskId: "c" })] },
    ]);

    expect(api.stopTasks).toHaveBeenCalledWith("task-1", "step:1", ["a", "b"]);
    expect(api.stopTasks).toHaveBeenCalledWith("task-1", "step_review:1", ["c"]);
  });

  it("goes on when a stop is refused: what does not stop is lost with the process", async () => {
    vi.mocked(api.stopTasks).mockRejectedValueOnce(new Error("No task found with ID: a"));

    await expect(
      stopTasksOf("task-1", [
        { stage: "step:1", tasks: [makeRunningTask({ taskId: "a" })] },
        { stage: "step_review:1", tasks: [makeRunningTask({ taskId: "c" })] },
      ]),
    ).resolves.toBeUndefined();

    expect(api.stopTasks).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("the answer to the quit warning", () => {
  it("quits on Quit anyway and keeps the app open on Cancel", async () => {
    await quitAnyway();
    await cancelQuit();

    expect(api.quitAnyway).toHaveBeenCalled();
    expect(api.cancelQuit).toHaveBeenCalled();
  });

  it.each([
    ["quitAnyway", quitAnyway, "Couldn't quit"],
    ["cancelQuit", cancelQuit, "Couldn't cancel"],
  ] as const)("%s: raises the app notice when the call fails", async (name, action, label) => {
    vi.mocked(api[name]).mockRejectedValueOnce(new Error("no window"));

    await action();

    expect(useAppStore.getState().error).toEqual({ label, detail: "no window. Try again." });
  });
});

describe("sendMessageInPlace", () => {
  it("sends the message and answers nothing", async () => {
    await expect(sendMessageInPlace("task-1", "prd", "go on")).resolves.toBe("");

    expect(api.sendMessage).toHaveBeenCalledWith("task-1", "prd", "go on", []);
  });

  it("answers the reason of a failure without the app notice", async () => {
    vi.mocked(api.sendMessage).mockRejectedValueOnce(new Error("the session is gone"));

    await expect(sendMessageInPlace("task-1", "prd", "go on")).resolves.toBe("the session is gone");
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("actions", () => {
  it("delegate to the matching binding", async () => {
    await removeRepository("repo-1");
    await setRepositoryFilter("repo-2");
    await setTheme("dark");
    await tryStartupAgain();

    expect(api.removeRepository).toHaveBeenCalledWith("repo-1");
    expect(api.setRepositoryFilter).toHaveBeenCalledWith("repo-2");
    expect(api.setTheme).toHaveBeenCalledWith("dark");
    expect(api.tryStartupAgain).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().error).toBeNull();
  });

  it("stores the message of a rejected binding", async () => {
    vi.mocked(api.setRepositoryFilter).mockRejectedValueOnce(new Error("filter failed"));

    await setRepositoryFilter("repo-2");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't show the tasks of the repository",
      detail: "filter failed. Try again.",
    });
  });

  it("stores a rejection that is not an Error", async () => {
    vi.mocked(api.setRepositoryFilter).mockRejectedValueOnce("boom");

    await setRepositoryFilter("repo-1");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't show the tasks of the repository",
      detail: "boom. Try again.",
    });
  });

  it("leaves the snapshot untouched", async () => {
    await setRepositoryFilter("repo-1");

    expect(useAppStore.getState().app).toBeNull();
  });
});

// The screen that asked shows the refusal where the user is, so these
// reject instead of filling the app notice.
describe("scanning, adding and moving a repository", () => {
  it("delegate to the matching binding", async () => {
    await scanRepositories();
    await addRepository("/home/dev/web");
    await browseRepository();
    await changeRepositoryPath("repo-1");

    expect(api.scanRepositories).toHaveBeenCalledOnce();
    expect(api.addRepository).toHaveBeenCalledWith("/home/dev/web");
    expect(api.browseRepository).toHaveBeenCalledOnce();
    expect(api.changeRepositoryPath).toHaveBeenCalledWith("repo-1");
  });

  it("reject instead of using the app notice", async () => {
    vi.mocked(api.addRepository).mockRejectedValueOnce(new Error("not a git repository"));

    await expect(addRepository("/home/dev/web")).rejects.toThrow("not a git repository");
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("clone actions", () => {
  it("change the path of a clone from a bar, the failure in the app notice", async () => {
    vi.mocked(api.changeRepositoryPath).mockRejectedValueOnce(new Error("not a clone"));

    await changeClonePath("repo-1");

    expect(api.changeRepositoryPath).toHaveBeenCalledWith("repo-1");
    expect(useAppStore.getState().error?.label).toBe("Couldn't change the path of the clone");
  });

  it("clone a repository and answer whether the clone started", async () => {
    vi.mocked(api.cloneRepository).mockResolvedValueOnce(false);

    expect(await cloneRepository("repo-1")).toBe(false);
    expect(api.cloneRepository).toHaveBeenCalledWith("repo-1");
  });

  it("reject a clone that could not start instead of using the app notice", async () => {
    vi.mocked(api.cloneRepository).mockRejectedValueOnce(new Error("Choose a clone folder first."));

    await expect(cloneRepository("repo-1")).rejects.toThrow("Choose a clone folder first.");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("reject a repository that could not be removed instead of using the app notice", async () => {
    vi.mocked(api.removeRepository).mockRejectedValueOnce(new Error("remove failed"));

    await expect(removeRepository("repo-1")).rejects.toThrow("remove failed");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("answer null when the clone folder was chosen", async () => {
    await expect(chooseCloneFolder()).resolves.toBeNull();

    expect(api.chooseCloneFolder).toHaveBeenCalledOnce();
  });

  it("answer the message of a clone folder that could not be chosen, without the app notice", async () => {
    vi.mocked(api.chooseCloneFolder).mockRejectedValueOnce(new Error("no chooser"));

    await expect(chooseCloneFolder()).resolves.toBe("no chooser");
    expect(useAppStore.getState().error).toBeNull();
  });
});

// The dialogs and panels of the boards show the refusal where the user is, so
// these reject instead of filling the app notice.
describe("board actions shown in place", () => {
  const req = { finalStatuses: ["done"], newCardStatus: "todo", repositories: [] };
  const choice = { owner: "dev", name: "api", path: "" };

  it("delegate to the matching binding and answer what it says", async () => {
    const preview = makeBoardPreview();
    const option = makeBoardRepositoryOption();
    vi.mocked(api.previewBoard).mockResolvedValueOnce(preview);
    vi.mocked(api.previewEditBoard).mockResolvedValueOnce(preview);
    vi.mocked(api.checkBoardRepository).mockResolvedValueOnce(option);

    expect(await previewBoard("https://github.com/orgs/dev/projects/3")).toBe(preview);
    expect(await previewEditBoard("board-1")).toBe(preview);
    expect(await checkBoardRepository("board-1", "dev/web")).toBe(option);
    await addBoard("https://github.com/orgs/dev/projects/3", req);
    await updateBoard("board-1", req);
    await removeBoard("board-1");
    await refreshCard("board-1", "dev/web#12");
    await addRepositoryToBoard("board-1", choice);

    expect(api.previewBoard).toHaveBeenCalledWith("https://github.com/orgs/dev/projects/3");
    expect(api.previewEditBoard).toHaveBeenCalledWith("board-1");
    expect(api.checkBoardRepository).toHaveBeenCalledWith("board-1", "dev/web");
    expect(api.addBoard).toHaveBeenCalledWith("https://github.com/orgs/dev/projects/3", req);
    expect(api.updateBoard).toHaveBeenCalledWith("board-1", req);
    expect(api.removeBoard).toHaveBeenCalledWith("board-1");
    expect(api.refreshCard).toHaveBeenCalledWith("board-1", "dev/web#12");
    expect(api.addRepositoryToBoard).toHaveBeenCalledWith("board-1", choice);
  });

  it("reject instead of using the app notice", async () => {
    vi.mocked(api.previewBoard).mockRejectedValueOnce(new Error("This board doesn't exist."));

    await expect(previewBoard("https://github.com/orgs/dev/projects/9")).rejects.toThrow(
      "This board doesn't exist.",
    );
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("board actions reported in the app notice", () => {
  it("start a reading of a board", async () => {
    await refreshBoard("board-1");

    expect(api.refreshBoard).toHaveBeenCalledWith("board-1");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("answer what removing a board takes with it", async () => {
    vi.mocked(api.previewRemoveBoard).mockResolvedValueOnce(
      makeBoardRemoval({ toNoBoard: 2, removed: 1 }),
    );

    expect(await previewRemoveBoard("board-1")).toEqual(
      makeBoardRemoval({ toNoBoard: 2, removed: 1 }),
    );
  });

  it("pass the failure of the preview of a removal to the dialog", async () => {
    vi.mocked(api.previewRemoveBoard).mockRejectedValueOnce(new Error("board gone"));

    await expect(previewRemoveBoard("board-1")).rejects.toThrow("board gone");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("answer the context of a card", async () => {
    vi.mocked(api.cardContext).mockResolvedValueOnce("### Card: Add the login screen");

    expect(await cardContext("board-1", "dev/web#12")).toBe("### Card: Add the login screen");
    expect(api.cardContext).toHaveBeenCalledWith("board-1", "dev/web#12");
  });

  it("answer an empty context when the card could not be read", async () => {
    vi.mocked(api.cardContext).mockRejectedValueOnce(new Error("card gone"));

    expect(await cardContext("board-1", "dev/web#12")).toBe("");
    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't read the card",
      detail: "card gone. Check that gh is signed in.",
    });
  });
});

describe("task actions", () => {
  it.each([
    ["deleteTaskInPlace", () => deleteTaskInPlace("item-1")],
    ["closeTask", () => closeTask("item-1")],
    ["deleteReviewInPlace", () => deleteReviewInPlace("item-1")],
    ["archiveDiscussionInPlace", () => archiveDiscussionInPlace("item-1")],
    ["deleteDiscussionInPlace", () => deleteDiscussionInPlace("item-1")],
  ])("%s marks the item whose page is not announced", async (_name, action) => {
    await action();

    expect(useAppStore.getState().expectGone).toBe("item-1");
  });

  it.each([
    [
      "closeTask",
      () => vi.mocked(api.closeTask).mockRejectedValueOnce(new Error("busy")),
      () => closeTask("item-1"),
    ],
  ])("%s forgets the mark when the removal fails", async (_name, refuse, action) => {
    refuse();

    await action();

    expect(useAppStore.getState().expectGone).toBeNull();
    expect(useAppStore.getState().error?.detail).toBe("busy. Try again.");
  });

  it.each([
    [
      "archiveDiscussionInPlace",
      () => vi.mocked(api.archiveDiscussion).mockRejectedValueOnce(new Error("busy")),
      () => archiveDiscussionInPlace("item-1"),
    ],
    [
      "deleteDiscussionInPlace",
      () => vi.mocked(api.deleteDiscussion).mockRejectedValueOnce(new Error("busy")),
      () => deleteDiscussionInPlace("item-1"),
    ],
    [
      "deleteTaskInPlace",
      () => vi.mocked(api.deleteTask).mockRejectedValueOnce(new Error("busy")),
      () => deleteTaskInPlace("item-1"),
    ],
    [
      "deleteReviewInPlace",
      () => vi.mocked(api.deleteReview).mockRejectedValueOnce(new Error("busy")),
      () => deleteReviewInPlace("item-1"),
    ],
  ])("%s answers the refusal and forgets the mark", async (_name, refuse, action) => {
    refuse();

    expect(await action()).toBe("busy");
    expect(useAppStore.getState().expectGone).toBeNull();
    expect(useAppStore.getState().error).toBeNull();
  });

  it("answers null when the removal of a discussion goes through", async () => {
    expect(await archiveDiscussionInPlace("item-1")).toBeNull();
    expect(await deleteDiscussionInPlace("item-1")).toBeNull();
  });

  it("keeps the mark of a later removal when an earlier one fails", async () => {
    vi.mocked(api.deleteTask).mockRejectedValueOnce(new Error("busy"));

    const first = deleteTaskInPlace("item-1");
    await deleteDiscussionInPlace("item-2");
    await first;

    expect(useAppStore.getState().expectGone).toBe("item-2");
  });

  it("delegate to the matching binding", async () => {
    await deleteTaskInPlace("task-1");
    await removePending("task-1", "prd", "entry-1");
    await interrupt("task-1", "prd");
    await pause("task-1", "prd");
    await resume("task-1", "prd");
    await retry("task-1", "prd");
    await openExternal("https://anthropic.com");
    await backToStageInPlace("task-1", "prd");
    await discardStageInPlace("task-1", "tech_spec");
    await continueStage("task-1");
    await retryStep("task-1", 2);
    await cleanAndStartStep("task-1", 2);
    await discardStepInPlace("task-1", 2, true);
    await openInEditor("task-1", 2);
    await approveStep("task-1", 2);
    await setReviewMode("task-1", "agent");
    await setStepReviewMode("task-1", 2, "manual");
    await reviewStepMyself("task-1", 2);
    await openFileInEditor("task-1", 2, "src/login.ts");
    await approvePR("task-1");
    await reviewAgain("task-1");
    await retryPR("task-1");
    await refreshPR("task-1");
    await closeTask("task-1");

    expect(api.deleteTask).toHaveBeenCalledWith("task-1");
    expect(api.closeTask).toHaveBeenCalledWith("task-1");
    expect(api.removePending).toHaveBeenCalledWith("task-1", "prd", "entry-1");
    expect(api.interrupt).toHaveBeenCalledWith("task-1", "prd");
    expect(api.pause).toHaveBeenCalledWith("task-1", "prd");
    expect(api.resume).toHaveBeenCalledWith("task-1", "prd");
    expect(api.retry).toHaveBeenCalledWith("task-1", "prd");
    expect(api.openExternal).toHaveBeenCalledWith("https://anthropic.com");
    expect(api.backToStage).toHaveBeenCalledWith("task-1", "prd");
    expect(api.discardStage).toHaveBeenCalledWith("task-1", "tech_spec");
    expect(api.continueStage).toHaveBeenCalledWith("task-1");
    expect(api.retryStep).toHaveBeenCalledWith("task-1", 2);
    expect(api.cleanAndStartStep).toHaveBeenCalledWith("task-1", 2);
    expect(api.discardStep).toHaveBeenCalledWith("task-1", 2, true);
    expect(api.openInEditor).toHaveBeenCalledWith("task-1", 2);
    expect(api.approveStep).toHaveBeenCalledWith("task-1", 2);
    expect(api.setReviewMode).toHaveBeenCalledWith("task-1", "agent");
    expect(api.setStepReviewMode).toHaveBeenCalledWith("task-1", 2, "manual");
    expect(api.reviewStepMyself).toHaveBeenCalledWith("task-1", 2);
    expect(api.openFileInEditor).toHaveBeenCalledWith("task-1", 2, "src/login.ts");
    expect(api.approvePR).toHaveBeenCalledWith("task-1");
    expect(api.reviewAgain).toHaveBeenCalledWith("task-1");
    expect(api.retryPR).toHaveBeenCalledWith("task-1");
    expect(api.refreshPR).toHaveBeenCalledWith("task-1");
    expect(useAppStore.getState().error).toBeNull();
  });

  // The draft is the text of the user; it goes away once it has been sent, or
  // when the user throws it away.
  it("clear the pull request draft once it is out of the hands of the user", async () => {
    useAppStore.getState().setPrDraft("task-1", { title: "Log in", body: "why" });
    useAppStore.getState().setPrDraft("task-2", { title: "Log in", body: "why" });

    await openPR("task-1", "Log in", "why");

    expect(api.openPR).toHaveBeenCalledWith("task-1", "Log in", "why");
    expect(useAppStore.getState().prDrafts["task-1"]).toBeUndefined();

    await discardDraft("task-2");

    expect(api.discardDraft).toHaveBeenCalledWith("task-2");
    expect(useAppStore.getState().prDrafts["task-2"]).toBeUndefined();
  });

  it("keeps the draft when opening the pull request fails", async () => {
    const draft = { title: "Log in", body: "why" };
    useAppStore.getState().setPrDraft("task-1", draft);
    vi.mocked(api.openPR).mockRejectedValueOnce(new Error("the draft is empty"));

    await openPR("task-1", "Log in", "why");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't open the pull request of the item",
      detail: "the draft is empty. Check that gh is signed in.",
    });
    expect(useAppStore.getState().prDrafts["task-1"]).toEqual(draft);
  });

  it("keeps what the deletion could not remove from disk", async () => {
    const leftover = makeLeftover({
      branch: { name: "add-login", kept: true, error: "branch is checked out" },
    });
    vi.mocked(api.deleteTask).mockResolvedValueOnce({ leftovers: [leftover] });

    expect(await deleteTaskInPlace("task-1")).toBeNull();

    expect(useAppStore.getState().leftovers).toEqual({ "task-1": [leftover] });
  });

  it("answers the refusal of the deletion of a task, as the dialog shows it", async () => {
    vi.mocked(api.deleteTask).mockRejectedValueOnce(new Error("busy"));

    expect(await deleteTaskInPlace("task-1")).toBe("busy");

    expect(useAppStore.getState().error).toBeNull();
  });

  it("reads what the deletion would destroy, and says when the reading failed", async () => {
    const preview = makeDeletePreview();
    vi.mocked(api.previewDelete).mockResolvedValueOnce(preview);
    expect(await readDeletePreview("task-1")).toEqual({ kind: "ready", preview });

    vi.mocked(api.previewDelete).mockRejectedValueOnce(new Error("git is busy"));
    expect(await readDeletePreview("task-1")).toEqual({ kind: "failed", error: "git is busy" });
    expect(useAppStore.getState().error).toBeNull();
  });

  it("says nothing when the deletion left nothing behind", async () => {
    vi.mocked(api.deleteTask).mockResolvedValueOnce({ leftovers: [] });

    await deleteTaskInPlace("task-1");

    expect(useAppStore.getState().leftovers).toEqual({});
  });

  it("makes a step follow the review mode of the task again", async () => {
    await followTaskReviewMode("task-1", 2);

    expect(api.clearStepReviewMode).toHaveBeenCalledWith("task-1", 2);
    expect(useAppStore.getState().error).toBeNull();

    vi.mocked(api.clearStepReviewMode).mockRejectedValueOnce(new Error("the step started"));
    await followTaskReviewMode("task-1", 2);

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't change the review mode of the item",
      detail: "the step started. Try again.",
    });
  });

  it("saves the review mode in place, answering null and leaving the app notice alone", async () => {
    expect(await setReviewModeInPlace("task-1", "agent")).toBeNull();

    expect(api.setReviewMode).toHaveBeenCalledWith("task-1", "agent");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("answers the failure of saving the review mode in place instead of the app notice", async () => {
    vi.mocked(api.setReviewMode).mockRejectedValueOnce(new Error("no step is left to start"));

    expect(await setReviewModeInPlace("task-1", "manual")).toBe("no step is left to start");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("pauses and resumes the steps of a task as a whole, answering what refused", async () => {
    expect(await pauseTaskInPlace("task-1")).toBeNull();
    expect(api.pauseTask).toHaveBeenCalledWith("task-1");

    vi.mocked(api.resumeTask).mockRejectedValueOnce(new Error("the task isn't paused"));
    expect(await resumeTaskInPlace("task-1")).toBe("the task isn't paused");
    expect(useAppStore.getState().error).toBeNull();

    expect(await resumeTaskInPlace("task-1")).toBe("");
  });

  it("names the conversation of a divergence when it checks, asks again or adopts", async () => {
    await checkAgainTask("task-1", "step:3");
    await askAgainTask("task-1", "step_review:3");
    await adoptTask("task-1", "pr", "12");

    expect(api.checkAgainTask).toHaveBeenCalledWith("task-1", "step:3");
    expect(api.askAgainTask).toHaveBeenCalledWith("task-1", "step_review:3");
    expect(api.adoptTask).toHaveBeenCalledWith("task-1", "pr", "12");
  });

  it("answers the failure of cleaning the worktree instead of the app notice", async () => {
    vi.mocked(api.cleanAndStartStep).mockRejectedValueOnce(new Error("git clean failed"));

    expect(await cleanAndStartStep("task-1", 2)).toBe("git clean failed");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("saves the model of a stage in place, answering null and leaving the app notice alone", async () => {
    const choice = { model: "claude-sonnet-5", effort: "high" };

    expect(await setStageModelInPlace("task-1", "plan", choice)).toBeNull();

    expect(api.setStageModel).toHaveBeenCalledWith("task-1", "plan", "claude-sonnet-5", "high");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("answers the failure of saving the model of a stage in place instead of the app notice", async () => {
    vi.mocked(api.setStageModel).mockRejectedValueOnce(new Error("the stage has started"));

    expect(
      await setStageModelInPlace("task-1", "plan", { model: "claude-sonnet-5", effort: "high" }),
    ).toBe("the stage has started");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("saves a default model in place, answering null and leaving the app notice alone", async () => {
    const choice = { model: "claude-opus-5-5[1m]", effort: "low" };

    expect(await setModelDefaultInPlace("pr", choice)).toBeNull();

    expect(api.setModelDefault).toHaveBeenCalledWith("pr", "claude-opus-5-5[1m]", "low");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("answers the failure of saving a default model in place instead of the app notice", async () => {
    vi.mocked(api.setModelDefault).mockRejectedValueOnce(new Error("the disk is full"));

    expect(
      await setModelDefaultInPlace("pr", { model: "claude-opus-5-5[1m]", effort: "low" }),
    ).toBe("the disk is full");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("saves the default review mode in place, answering null and leaving the app notice alone", async () => {
    expect(await setReviewModeDefaultInPlace("agent")).toBeNull();

    expect(api.setReviewModeDefault).toHaveBeenCalledWith("agent");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("answers the failure of saving the default review mode in place instead of the app notice", async () => {
    vi.mocked(api.setReviewModeDefault).mockRejectedValueOnce(new Error("the disk is full"));

    expect(await setReviewModeDefaultInPlace("manual")).toBe("the disk is full");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("checks the machine and gives null when the call fails", async () => {
    expect(await checkMachine()).toEqual(makeMachine());

    vi.mocked(api.checkMachine).mockRejectedValueOnce(new Error("no answer"));

    expect(await checkMachine()).toBeNull();
    expect(useAppStore.getState().error).toBeNull();
    expect(useAppStore.getState().announcement).toBeNull();
  });

  it("announces what Check again found, and its failure", async () => {
    expect(await checkMachineAgain()).toEqual(makeMachine());
    expect(useAppStore.getState().announcement?.text).toBe(
      "Checked this machine: nothing is missing.",
    );

    vi.mocked(api.checkMachine).mockRejectedValueOnce(new Error("no answer"));

    expect(await checkMachineAgain()).toBeNull();
    expect(useAppStore.getState().announcement?.text).toBe(
      "Couldn't check this machine. Try again.",
    );
  });

  it("starts the installation and announces a call that fails", async () => {
    expect(await installUpdate()).toBe(true);
    expect(api.installUpdate).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().announcement).toBeNull();

    vi.mocked(api.installUpdate).mockRejectedValueOnce(new Error("local build"));

    expect(await installUpdate()).toBe(false);
    expect(useAppStore.getState().announcement?.text).toBe("Couldn't update. local build");
  });

  it("restarts for the update and announces a call that fails", async () => {
    expect(await restartForUpdate()).toBe(true);
    expect(api.restartForUpdate).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().announcement).toBeNull();

    vi.mocked(api.restartForUpdate).mockRejectedValueOnce(new Error("no start"));

    expect(await restartForUpdate()).toBe(false);
    expect(useAppStore.getState().announcement?.text).toBe(
      "Couldn't restart. Close MySpec and open it again.",
    );
  });

  it("lists the prompts and lets the failure through", async () => {
    expect(await listPrompts()).toHaveLength(11);

    vi.mocked(api.listPrompts).mockRejectedValueOnce(new Error("no prompts"));

    await expect(listPrompts()).rejects.toThrow("no prompts");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("reports a failed task action in the app notice", async () => {
    vi.mocked(api.pause).mockRejectedValueOnce(new Error("no session"));

    await pause("task-1", "prd");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't pause",
      detail: "no session. Try again.",
    });
  });
});

describe("createTask", () => {
  it("answers with the id of the new task", async () => {
    vi.mocked(api.createTask).mockResolvedValueOnce("task-9");

    const id = await createTask({
      name: "add-login",
      repositoryId: "repo-1",
      initialContext: "a login",
      mode: "",
      models: [],
      reviewMode: "",
      prReviewMode: "",
      card: null,
      images: [],
      cardImages: [],
    });

    expect(id).toBe("task-9");
  });

  it("rejects instead of using the app notice, so the dialog can show the message", async () => {
    vi.mocked(api.createTask).mockRejectedValueOnce(new Error("claude is not logged in"));

    await expect(
      createTask({
        name: "add-login",
        repositoryId: "repo-1",
        initialContext: "a login",
        mode: "",
        models: [],
        reviewMode: "",
        prReviewMode: "",
        card: null,
        images: [],
        cardImages: [],
      }),
    ).rejects.toThrow("claude is not logged in");
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("loadTranscript", () => {
  it("marks the conversation loading and fills it with the answer", async () => {
    const entry = makeEntry("user", { id: "a", seq: 1 });
    vi.mocked(api.getTranscript).mockResolvedValueOnce(
      makeTranscript({ taskId: "task-1", entries: [entry] }),
    );

    const loading = loadTranscript("task-1", "prd");
    expect(useAppStore.getState().transcripts["task-1|prd"]?.status).toBe("loading");
    await loading;

    const transcript = useAppStore.getState().transcripts["task-1|prd"];
    expect(transcript?.status).toBe("ready");
    expect(transcript?.entries).toEqual([entry]);
  });

  it("reports a conversation it could not read", async () => {
    vi.mocked(api.getTranscript).mockRejectedValueOnce(new Error("no such task"));

    await loadTranscript("task-1", "prd");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't load the conversation of the item",
      detail: "no such task. Try again.",
    });
  });
});

describe("readActionOutput", () => {
  it("answers the whole output of a command", async () => {
    vi.mocked(api.getActionOutput).mockResolvedValueOnce({
      text: "ok",
      lines: 1,
      truncated: false,
    });

    await expect(readActionOutput("task-1", "step:3", "entry-9")).resolves.toEqual({
      text: "ok",
      lines: 1,
      truncated: false,
    });
    expect(api.getActionOutput).toHaveBeenCalledWith("task-1", "step:3", "entry-9");
  });

  it("leaves a failure to the output that asked, without the app notice", async () => {
    vi.mocked(api.getActionOutput).mockRejectedValueOnce(new Error("gone"));

    await expect(readActionOutput("task-1", "step:3", "entry-9")).rejects.toThrow("gone");
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("readEarlierConversation", () => {
  it("reads a conversation that is not the one of the place of the task", async () => {
    const entry = makeEntry("user", { id: "a", seq: 1 });
    vi.mocked(api.getTranscript).mockResolvedValueOnce(
      makeTranscript({ taskId: "task-1", stage: "step:2", entries: [entry] }),
    );

    const reading = readEarlierConversation("task-1", "step:2");
    expect(useAppStore.getState().transcripts["task-1|step:2"]?.status).toBe("loading");
    await reading;

    expect(api.getTranscript).toHaveBeenCalledWith("task-1", "step:2");
    expect(useAppStore.getState().transcripts["task-1|step:2"]).toMatchObject({
      status: "ready",
      entries: [entry],
    });
  });

  it("keeps a failure on the conversation, and leaves the app notice alone", async () => {
    vi.mocked(api.getTranscript).mockRejectedValueOnce(new Error("database is locked"));

    await readEarlierConversation("task-1", "step:2");

    expect(useAppStore.getState().transcripts["task-1|step:2"]).toMatchObject({
      status: "error",
      error: "database is locked",
    });
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("review actions reported in the app notice", () => {
  it("delegate to the matching binding", async () => {
    const filters = makeReviewFilters({ repositoryId: "repo-1" });

    await refreshPullRequests();
    await setReviewFilters(filters);
    await decideFindingInPlace("review-1", 1, 2, "approved");
    await saveFindingTextInPlace("review-1", 1, 2, "The token is never cleared.");
    await saveReviewSummary("review-1", 1, "Two things to fix.");
    await applyReview("review-1");
    await approveReview("review-1");
    await openReviewInEditor("review-1");
    await openFindingInEditor("review-1", 1, 2);

    expect(api.refreshPullRequests).toHaveBeenCalledOnce();
    expect(api.setReviewFilters).toHaveBeenCalledWith(filters);
    expect(api.decideFinding).toHaveBeenCalledWith("review-1", 1, 2, "approved");
    expect(api.setFindingText).toHaveBeenCalledWith(
      "review-1",
      1,
      2,
      "The token is never cleared.",
    );
    expect(api.setReviewSummary).toHaveBeenCalledWith("review-1", 1, "Two things to fix.");
    expect(api.applyReview).toHaveBeenCalledWith("review-1");
    expect(api.approveReview).toHaveBeenCalledWith("review-1");
    expect(api.openReviewInEditor).toHaveBeenCalledWith("review-1");
    expect(api.openFindingInEditor).toHaveBeenCalledWith("review-1", 1, 2);
    expect(useAppStore.getState().error).toBeNull();
  });

  it("report a failed review action in the app notice", async () => {
    vi.mocked(api.applyReview).mockRejectedValueOnce(new Error("the worktree is dirty"));

    await applyReview("review-1");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't apply the approved findings of the item",
      detail: "the worktree is dirty. Try again.",
    });
  });

  it("answer whether the filters were stored", async () => {
    const filters = makeReviewFilters({ repositoryId: "repo-1" });

    expect(await setReviewFilters(filters)).toBe(true);

    vi.mocked(api.setReviewFilters).mockRejectedValueOnce(new Error("disk full"));

    expect(await setReviewFilters(filters)).toBe(false);
    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't change the filters of Reviews",
      detail: "disk full. Try again.",
    });
  });

  it("read the deploys, and one repository of them, through their bindings", async () => {
    await refreshDeploys();
    await refreshDeployRepository("repo-1", "dev/api");

    expect(api.refreshDeploys).toHaveBeenCalledOnce();
    expect(api.refreshDeployRepository).toHaveBeenCalledWith("repo-1");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("report a deploy reading that failed in the app notice, naming the repository", async () => {
    vi.mocked(api.refreshDeploys).mockRejectedValueOnce(new Error("gh is not signed in"));
    await refreshDeploys();
    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't refresh the deploys",
      detail: "gh is not signed in. Check that gh is signed in.",
    });

    vi.mocked(api.refreshDeployRepository).mockRejectedValueOnce(new Error("rate limited"));
    await refreshDeployRepository("repo-1", "dev/api");
    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't read dev/api",
      detail: "rate limited. Check that gh is signed in.",
    });
  });

  it("answer whether the filter of Deploys was stored", async () => {
    expect(await setDeployFilter("board-1")).toBe(true);
    expect(api.setDeployFilter).toHaveBeenCalledWith("board-1");

    vi.mocked(api.setDeployFilter).mockRejectedValueOnce(new Error("disk full"));

    expect(await setDeployFilter("")).toBe(false);
    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't change the filter of Deploys",
      detail: "disk full. Try again.",
    });
  });

  it("say, by the id of the review, what its deletion left behind", async () => {
    const leftover = makeLeftover({
      worktree: {
        path: "/home/dev/worktrees/dev/web/pr_31",
        kept: true,
        error: "the worktree is busy",
        registered: true,
        locked: false,
      },
    });
    vi.mocked(api.deleteReview).mockResolvedValueOnce({ leftovers: [leftover] });

    expect(await deleteReviewInPlace("review-1")).toBeNull();

    expect(api.deleteReview).toHaveBeenCalledWith("review-1");
    expect(useAppStore.getState().leftovers).toEqual({ "review-1": [leftover] });
  });

  it("say nothing when the deletion of a review left nothing behind", async () => {
    await deleteReviewInPlace("review-1");

    expect(useAppStore.getState().leftovers).toEqual({});
    expect(useAppStore.getState().leftovers).toEqual({});
  });
});

// The dialog or the panel that asked shows the refusal where the user is, so
// these reject instead of filling the app notice.
describe("review actions shown in place", () => {
  const request = {
    repositoryId: "repo-1",
    number: 31,
    instructions: "",
    model: "claude-opus-5-5[1m]",
    effort: "high",
    mode: "publish",
  };

  it("delegate to the matching binding and answer what it says", async () => {
    vi.mocked(api.startReview).mockResolvedValueOnce("review-9");

    expect(await startReview(request)).toBe("review-9");
    await askReviewAgain("review-1", "look at the tests");
    await publishReview("review-1", "request_changes", false);
    await setReviewInstructions("repo-1", "Look at the migrations.");

    expect(api.startReview).toHaveBeenCalledWith(request);
    expect(api.askReviewAgain).toHaveBeenCalledWith("review-1", "look at the tests");
    expect(api.publishReview).toHaveBeenCalledWith("review-1", "request_changes", false);
    expect(api.setReviewInstructions).toHaveBeenCalledWith("repo-1", "Look at the migrations.");
  });

  it("reject instead of using the app notice", async () => {
    vi.mocked(api.publishReview).mockRejectedValueOnce(new Error("gh is not authenticated"));

    await expect(publishReview("review-1", "approve", true)).rejects.toThrow(
      "gh is not authenticated",
    );
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("refreshReviewPR", () => {
  it("reads the pull request of the review and answers once it is over", async () => {
    await refreshReviewPR("review-1");

    expect(api.refreshReviewPR).toHaveBeenCalledWith("review-1");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("says in the app notice when the reading fails", async () => {
    vi.mocked(api.refreshReviewPR).mockRejectedValueOnce(new Error("gh is not authenticated"));

    await refreshReviewPR("review-1");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't check the pull request of the item",
      detail: "gh is not authenticated. Check that gh is signed in.",
    });
  });
});

describe("discussion actions reported in the app notice", () => {
  it("delegate to the matching binding", async () => {
    await saveDraftText("discussion-1", "draft-1", "Export the invoices", "A button.");
    await setDraftRepository("discussion-1", "draft-1", "repo-2");
    await setDraftModule("discussion-1", "draft-1", "Billing");
    await setDraftEpic("discussion-1", "draft-1", "draft-2");
    await removeDraftDependency("discussion-1", "draft-1", "draft-3");
    await decideDraft("discussion-1", "draft-1", "approved");
    await retryPublish("discussion-1", "draft-1");
    await archiveDiscussionInPlace("discussion-1");
    await deleteDiscussionInPlace("discussion-1");

    expect(api.setDraftText).toHaveBeenCalledWith(
      "discussion-1",
      "draft-1",
      "Export the invoices",
      "A button.",
    );
    expect(api.setDraftRepository).toHaveBeenCalledWith("discussion-1", "draft-1", "repo-2");
    expect(api.setDraftModule).toHaveBeenCalledWith("discussion-1", "draft-1", "Billing");
    expect(api.setDraftEpic).toHaveBeenCalledWith("discussion-1", "draft-1", "draft-2");
    expect(api.removeDraftDependency).toHaveBeenCalledWith("discussion-1", "draft-1", "draft-3");
    expect(api.decideDraft).toHaveBeenCalledWith("discussion-1", "draft-1", "approved");
    expect(api.retryPublish).toHaveBeenCalledWith("discussion-1", "draft-1");
    expect(api.archiveDiscussion).toHaveBeenCalledWith("discussion-1");
    expect(api.deleteDiscussion).toHaveBeenCalledWith("discussion-1");
    expect(useAppStore.getState().error).toBeNull();
  });

  it("name the draft by its title when a decision fails", async () => {
    const discussion = makeDiscussion({
      drafts: [makeDraft({ id: "draft-1", title: "Overage on the invoice" })],
    });
    useAppStore.setState({ app: makeState({ discussions: [discussion] }) });
    vi.mocked(api.decideDraft).mockRejectedValueOnce(new Error("A publication is running."));

    expect(await decideDraft("discussion-1", "draft-1", "approved")).toBe(false);
    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't decide Overage on the invoice",
      detail: "A publication is running. Try again.",
    });
  });

  it("name the item when the draft of a failed decision is gone", async () => {
    vi.mocked(api.decideDraft).mockRejectedValueOnce(new Error("no such draft"));

    expect(await decideDraft("discussion-1", "draft-9", "approved")).toBe(false);
    expect(useAppStore.getState().error?.label).toBe("Couldn't decide a draft of the item");
  });

  it("answer whether the decision went through", async () => {
    expect(await decideDraft("discussion-1", "draft-1", "approved")).toBe(true);
    expect(useAppStore.getState().error).toBeNull();
  });
});

// The dialog and the cards of the drafts show the refusal where the user is, so
// these reject instead of filling the app notice.
describe("grouping and the epic of a draft shown in place", () => {
  it("answer the id of the epic the drafts were grouped into", async () => {
    vi.mocked(api.groupIntoEpic).mockResolvedValueOnce("draft-epic");

    expect(
      await groupIntoEpicInPlace("discussion-1", ["draft-1", "draft-2"], "Pricing", "repo-1"),
    ).toEqual({ epicId: "draft-epic" });
    expect(api.groupIntoEpic).toHaveBeenCalledWith(
      "discussion-1",
      ["draft-1", "draft-2"],
      "Pricing",
      "repo-1",
    );
  });

  it("answer the refusal of a grouping without raising the app notice", async () => {
    vi.mocked(api.groupIntoEpic).mockRejectedValueOnce(new Error("A publication is running."));

    expect(await groupIntoEpicInPlace("discussion-1", ["draft-1"], "Pricing", "repo-1")).toEqual({
      error: "A publication is running.",
    });
    expect(useAppStore.getState().error).toBeNull();
  });

  it("answer the refusal of the epic of a draft, or null", async () => {
    expect(await setDraftEpicInPlace("discussion-1", "draft-1", "dev/web#3")).toBeNull();
    expect(api.setDraftEpic).toHaveBeenCalledWith("discussion-1", "draft-1", "dev/web#3");

    vi.mocked(api.setDraftEpic).mockRejectedValueOnce(new Error("dev/web#3 isn't an epic."));

    expect(await setDraftEpicInPlace("discussion-1", "draft-1", "dev/web#3")).toBe(
      "dev/web#3 isn't an epic.",
    );
    expect(useAppStore.getState().error).toBeNull();
  });
});

// The dialog and the cards of the drafts show the refusal where the user is, so
// these reject instead of filling the app notice.
describe("discussion actions shown in place", () => {
  const request = {
    boardId: "board-1",
    title: "Invoices",
    text: "Split the invoices screen.",
    mode: "refine",
    cards: ["dev/web#12"],
    draftId: "",
    model: "claude-opus-5-5[1m]",
    effort: "high",
    images: [],
    cardImages: [],
  };

  it("delegate to the matching binding and answer what it says", async () => {
    vi.mocked(api.startDiscussion).mockResolvedValueOnce("discussion-9");
    vi.mocked(api.discussionContext).mockResolvedValueOnce("## Board\nRoadmap");
    const context = { boardId: "board-1", text: "Split it.", cards: ["dev/web#12"] };

    expect(await startDiscussion(request)).toBe("discussion-9");
    expect(await discussionContext(context)).toBe("## Board\nRoadmap");
    await addDraftDependency("discussion-1", "draft-1", "draft-2");

    expect(api.startDiscussion).toHaveBeenCalledWith(request);
    expect(api.discussionContext).toHaveBeenCalledWith(context);
    expect(api.addDraftDependency).toHaveBeenCalledWith("discussion-1", "draft-1", "draft-2");
  });

  it("reject instead of using the app notice", async () => {
    vi.mocked(api.startDiscussion).mockRejectedValueOnce(new Error("This board has no clone."));
    vi.mocked(api.addDraftDependency).mockRejectedValueOnce(new Error("This draft doesn't exist."));

    await expect(startDiscussion(request)).rejects.toThrow("This board has no clone.");
    await expect(addDraftDependency("discussion-1", "draft-1", "draft-9")).rejects.toThrow(
      "This draft doesn't exist.",
    );
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("the actions of a finding, which answer on the finding", () => {
  it("answer null when the decision or the text is recorded", async () => {
    await expect(decideFindingInPlace("review-1", 1, 2, "approved")).resolves.toBeNull();
    await expect(saveFindingTextInPlace("review-1", 1, 2, "Clear it.")).resolves.toBeNull();
  });

  it("answer the message of the failure and leave the app notice alone", async () => {
    vi.mocked(api.decideFinding).mockRejectedValueOnce(new Error("pass is over"));
    vi.mocked(api.setFindingText).mockRejectedValueOnce(new Error("pass is over"));

    await expect(decideFindingInPlace("review-1", 1, 3, "approved")).resolves.toBe("pass is over");
    await expect(saveFindingTextInPlace("review-1", 1, 3, "Clear it.")).resolves.toBe(
      "pass is over",
    );
    expect(useAppStore.getState().error).toBeNull();
  });
});

describe("loadOlderHistory", () => {
  const WINDOW_START = "2026-06-24T12:00:00Z";
  const KEY = olderKey("", "");

  function list() {
    return useAppStore.getState().olderLists[KEY];
  }

  beforeEach(() => {
    resetAppStore({
      state: makeState({
        historySummary: makeHistorySummary({ tasks: 3, windowStart: WINDOW_START }),
      }),
    });
  });

  it("asks for the first page from the start of the window and keeps what comes", async () => {
    const task = makeArchivedTask({ id: "task-old", archivedAt: "2026-06-20T10:00:00Z" });
    const review = makeArchivedReview({ id: "review-old", archivedAt: "2026-06-19T10:00:00Z" });
    vi.mocked(api.listArchived).mockResolvedValueOnce(
      makeHistoryPage({
        tasks: [task],
        reviews: [review],
        nextBefore: "2026-06-19T10:00:00Z",
        nextBeforeId: "review-old",
        matched: 5,
      }),
    );

    await loadOlderHistory("", "");

    expect(api.listArchived).toHaveBeenCalledWith({
      before: WINDOW_START,
      beforeId: "",
      query: "",
      repositoryId: "",
    });
    expect(list()).toEqual({
      ids: ["task-old", "review-old"],
      next: { before: "2026-06-19T10:00:00Z", beforeId: "review-old" },
      matched: 5,
      status: "idle",
      error: "",
    });
    expect(useAppStore.getState().olderArchived.tasks["task-old"]).toEqual(task);
    expect(useAppStore.getState().olderArchived.reviews["review-old"]).toEqual(review);
  });

  it("asks for the next page with the cursor and ends when there is none", async () => {
    vi.mocked(api.listArchived)
      .mockResolvedValueOnce(
        makeHistoryPage({
          tasks: [makeArchivedTask({ id: "task-1" })],
          nextBefore: "2026-06-01T10:00:00Z",
          nextBeforeId: "task-1",
          matched: 2,
        }),
      )
      .mockResolvedValueOnce(
        makeHistoryPage({
          discussions: [makeArchivedDiscussion({ id: "discussion-1" })],
          matched: 2,
        }),
      );

    await loadOlderHistory("", "");
    await loadOlderHistory("", "");
    await loadOlderHistory("", "");

    expect(api.listArchived).toHaveBeenCalledTimes(2);
    expect(api.listArchived).toHaveBeenLastCalledWith({
      before: "2026-06-01T10:00:00Z",
      beforeId: "task-1",
      query: "",
      repositoryId: "",
    });
    expect(list()).toMatchObject({ ids: ["task-1", "discussion-1"], next: null, matched: 2 });
  });

  it("keeps a failure on the list, not in the app notice", async () => {
    vi.mocked(api.listArchived).mockRejectedValueOnce(new Error("cursor refused"));

    await loadOlderHistory("", "");

    expect(list()).toMatchObject({ status: "error", error: "cursor refused", matched: null });
    expect(useAppStore.getState().error).toBeNull();
  });

  it("does not ask twice while a page is on its way", async () => {
    let answer: (page: ReturnType<typeof makeHistoryPage>) => void = () => {};
    vi.mocked(api.listArchived).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }) as ReturnType<typeof api.listArchived>,
    );

    const first = loadOlderHistory("", "");
    await loadOlderHistory("", "");
    answer(makeHistoryPage());
    await first;

    expect(api.listArchived).toHaveBeenCalledTimes(1);
  });

  it("drops the page that answers after the lists were started over", async () => {
    let answer: (page: ReturnType<typeof makeHistoryPage>) => void = () => {};
    vi.mocked(api.listArchived).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }) as ReturnType<typeof api.listArchived>,
    );

    const asking = loadOlderHistory("", "");
    useAppStore.setState({ olderLists: {} });
    answer(makeHistoryPage({ tasks: [makeArchivedTask({ id: "task-stale" })], matched: 9 }));
    await asking;

    expect(list()).toBeUndefined();
  });

  it("keeps a list for each query and repository", async () => {
    await loadOlderHistory("Cache", "repo-1");

    expect(api.listArchived).toHaveBeenCalledWith(
      expect.objectContaining({ query: "Cache", repositoryId: "repo-1" }),
    );
    expect(useAppStore.getState().olderLists[olderKey("cache", "repo-1")]).toBeDefined();
    expect(list()).toBeUndefined();
  });
});

describe("deleteArchivedInPlace", () => {
  it("takes the page of an item beyond the window back to the History, with the focus on its neighbor", async () => {
    const old = makeArchivedReview({ id: "review-old" });
    resetAppStore({
      state: makeState(),
      ui: {
        location: { kind: "archived-review", id: old.id },
        olderArchived: { tasks: {}, reviews: { [old.id]: old }, discussions: {} },
        olderLists: {
          [olderKey("", "")]: {
            ids: [old.id, "task-older"],
            next: null,
            matched: 2,
            status: "idle",
            error: "",
          },
        },
      },
    });

    expect(await deleteArchivedInPlace("review", old.id, "task-older")).toBeNull();

    expect(api.deleteReview).toHaveBeenCalledWith(old.id);
    expect(useAppStore.getState().location).toEqual({ kind: "history" });
    expect(useAppStore.getState().historyFocus).toBe("task-older");
    expect(useAppStore.getState().olderArchived.reviews).toEqual({});
    expect(useAppStore.getState().olderLists[olderKey("", "")]?.ids).toEqual(["task-older"]);
  });

  it("leaves the page of an item of the window to the state that no longer has it", async () => {
    const task = makeArchivedTask({ id: "task-window" });
    resetAppStore({
      state: makeState({ history: [task] }),
      ui: { location: { kind: "archived-task", id: task.id } },
    });

    expect(await deleteArchivedInPlace("task", task.id, null)).toBeNull();

    expect(useAppStore.getState().location).toEqual({ kind: "archived-task", id: task.id });
    expect(useAppStore.getState().historyFocus).toBe("search");
  });

  it("answers the refusal and leaves everything where it was", async () => {
    vi.mocked(api.deleteDiscussion).mockRejectedValueOnce(new Error("locked"));
    resetAppStore({
      state: makeState(),
      ui: { location: { kind: "archived-discussion", id: "discussion-old" } },
    });

    expect(await deleteArchivedInPlace("discussion", "discussion-old", null)).toBe("locked");

    expect(useAppStore.getState().location).toEqual({
      kind: "archived-discussion",
      id: "discussion-old",
    });
  });
});

describe("findArchived", () => {
  it("brings the item of any kind into the cache and clears the mark", async () => {
    const review = makeArchivedReview({ id: "review-old" });
    vi.mocked(api.getArchived).mockResolvedValueOnce({ task: null, review, discussion: null });

    await findArchived("review-old");

    expect(api.getArchived).toHaveBeenCalledWith("review-old");
    expect(useAppStore.getState().olderArchived.reviews["review-old"]).toEqual(review);
    expect(useAppStore.getState().archivedLookups).toEqual({});
  });

  it("marks an id no item has as missing and takes its page back to the History", async () => {
    resetAppStore({
      state: makeState(),
      ui: { location: { kind: "archived-task", id: "task-gone" } },
    });

    await findArchived("task-gone");

    expect(useAppStore.getState().archivedLookups).toEqual({ "task-gone": "missing" });
    expect(useAppStore.getState().location).toEqual({ kind: "history" });
  });

  it("says in the app notice why the Go couldn't find it, and takes its page back to the History", async () => {
    resetAppStore({
      state: makeState(),
      ui: { location: { kind: "archived-review", id: "review-old" } },
    });
    vi.mocked(api.getArchived).mockRejectedValueOnce(new Error("database is locked"));

    await findArchived("review-old");

    expect(useAppStore.getState().error).toEqual({
      label: "Couldn't open the archived item",
      detail: "database is locked. Try again.",
    });
    expect(useAppStore.getState().location).toEqual({ kind: "history" });
  });

  it("raises no notice for an id no item has", async () => {
    resetAppStore({ state: makeState(), ui: { location: { kind: "history" } } });

    await findArchived("task-gone");

    expect(useAppStore.getState().error).toBeNull();
  });

  it("leaves the place alone when it is another one", async () => {
    resetAppStore({
      state: makeState(),
      ui: { location: { kind: "settings", section: "boards" } },
    });

    await findArchived("task-gone");

    expect(useAppStore.getState().location).toEqual({ kind: "settings", section: "boards" });
  });
});
