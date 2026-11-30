import { useEffect } from "react";
import { panelTriggerId } from "@/components/system/AuxPanel";
import { leaveSubagentConversation } from "@/features/chat/subagent-conversation";
import { leaveEarlierConversation } from "@/features/task/earlier-conversation";
import { editorPathOf, editorStepOf } from "@/features/task/step-status";
import { focusRequest } from "@/lib/focus";
import { layerOpen, modalOpen } from "@/lib/layers";
import { nextWaiting } from "@/lib/situations";
import { hasStepGraph } from "@/lib/step-graph";
import { welcomeMode } from "@/lib/welcome";
import { openInEditor, openReviewInEditor } from "@/store/actions";
import { type AppStore, onScreenSituationIdOf, screenStepIn, useAppStore } from "@/store/app-store";

// shortcutAllowed says whether the product answers to a shortcut: the refused migration answers to
// none, and the welcome mode only to Settings and to the history of places, since it has no task,
// review or editor to act on.
function shortcutAllowed(store: AppStore, event: KeyboardEvent): boolean {
  if (store.app === null || store.app.migration !== null) {
    return false;
  }
  if (!welcomeMode(store.app)) {
    return true;
  }
  return event.key === "," || event.key.startsWith("Arrow");
}

// runShortcut runs what a Ctrl or Cmd shortcut does.
function runShortcut(key: string, store: AppStore): void {
  switch (key) {
    case "n":
      store.openNewTask();
      break;
    case "j": {
      const next = nextWaiting(store.app, onScreenSituationIdOf(store));
      if (next === null) {
        store.announce("Nothing else needs you now.");
      } else {
        store.openSituation(next.itemId, next.situation.place);
      }
      break;
    }
    case ",":
      if (store.location.kind === "settings") {
        store.closeSettings();
      } else {
        store.openSettings();
      }
      break;
    case "e":
      openItemInEditor(store);
      break;
    case "g":
      toggleStepGraph(store);
      break;
    default:
      break;
  }
}

// toggleStepGraph goes between the step graph of the task on screen and the conversation of its
// place; a place that is not a task with a graph is left alone.
function toggleStepGraph(store: AppStore): void {
  const location = store.location;
  if (location.kind !== "task") {
    return;
  }
  const task = (store.app?.tasks ?? []).find((candidate) => candidate.id === location.id);
  if (task === undefined || !hasStepGraph(task)) {
    return;
  }
  if (location.graph === true) {
    store.leaveStepGraph(task.id, "title");
  } else {
    store.openStepGraph(task.id);
  }
}

// openItemInEditor opens the worktree of the task or the review on screen; without a worktree there is
// nothing to open.
function openItemInEditor(store: AppStore): void {
  const location = store.location;
  if (location.kind === "task") {
    const task = (store.app?.tasks ?? []).find((candidate) => candidate.id === location.id);
    const step = task === undefined ? null : screenStepIn(store, task.id);
    if (task !== undefined && editorPathOf(task, step) !== "") {
      void openInEditor(task.id, editorStepOf(task, step));
    }
  } else if (location.kind === "review") {
    const review = (store.app?.reviews ?? []).find((candidate) => candidate.id === location.id);
    if (review !== undefined && review.worktreePath !== "") {
      void openReviewInEditor(review.id);
    }
  }
}

function isShortcut(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey) {
    return ["n", "j", ",", "e", "g"].includes(event.key.toLowerCase());
  }
  // Alt+← and Alt+→ step through the history of places.
  return event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight");
}

export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const store = useAppStore.getState();
      // What the place on screen took for itself is not the global one's: Ctrl+E on a finding opens its
      // line, and the worktree stays closed.
      if (
        event.defaultPrevented ||
        event.repeat ||
        !isShortcut(event) ||
        !shortcutAllowed(store, event)
      ) {
        return;
      }
      event.preventDefault();
      // A modal dialog holds what the user is doing there: a shortcut neither
      // leaves it behind nor stacks another over it.
      if (modalOpen()) {
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        runShortcut(event.key.toLowerCase(), store);
      } else if (event.key === "ArrowLeft") {
        store.goBack({ focus: "title" });
      } else {
        store.goForward({ focus: "title" });
      }
    };

    // Esc closes what the place on screen has open, the panel first, then the conversation of a
    // subagent and then an earlier conversation, once nothing closer to the user took it: the
    // owners of Esc inside the screen (the message box, the search of a board, a draft) prevent
    // its default, and a layer over the screen (a listbox, a popover, the ⋯ menu) closes first, on
    // its own. With nothing to close, Esc in the conversation takes the focus to the composer,
    // when there is one.
    const onEscape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        layerOpen()
      ) {
        return;
      }
      const store = useAppStore.getState();
      if (store.panel !== null) {
        const trigger = panelTriggerId(store.panel);
        store.openPanel(null);
        document.getElementById(trigger)?.focus();
      } else if (store.subagentConversation !== null) {
        leaveSubagentConversation();
      } else if (store.earlierConversation !== null) {
        leaveEarlierConversation();
      } else if (store.promptEdit !== null) {
        store.cancelPromptEdit();
      } else if (store.location.kind === "settings") {
        store.closeSettings();
      } else if (!(document.activeElement?.closest('[role="feed"]') && focusRequest("composer"))) {
        return;
      }
      event.preventDefault();
    };

    // On the window, a shortcut works wherever the focus is, the message box of
    // a conversation included; Esc listens in the bubble phase, after the
    // owners inside the screen.
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keydown", onEscape);
    };
  }, []);
}
