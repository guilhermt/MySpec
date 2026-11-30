import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ItemPause, type PausableSession } from "@/components/ItemPause";
import { api, type SessionTasks } from "@/lib/wails";
import { useAppStore } from "@/store/app-store";
import { renderWithStore } from "@/test/render";
import { makeRunningTask, makeState, makeTask } from "@/test/wails-mock";

/** NOW is the clock the item is drawn at. */
const NOW = Date.now();

function pauseOf(
  session: Partial<PausableSession> | null,
  refusal: (session: PausableSession) => string | null = () => null,
  running: SessionTasks[] = [],
) {
  return renderWithStore(
    <ItemPause
      id="review-1"
      item="the review"
      session={
        session === null
          ? null
          : { stage: "review", sessionStatus: "working", pausedAt: "", ...session }
      }
      refusal={refusal}
      running={running}
      now={NOW}
    />,
    { state: makeState({ tasks: [makeTask({ id: "review-1" })] }) },
  );
}

// clock writes a time the way the button does for today: 14:52.
function clock(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

describe("ItemPause", () => {
  it("pauses the session of the item with no dialog, naming the item in its tooltip", async () => {
    const { user } = pauseOf({});
    const button = screen.getByRole("button", { name: "Pause" });

    expect(button).toHaveAccessibleDescription("Pause the review · the session that works stops");
    await user.click(button);

    expect(api.pause).toHaveBeenCalledWith("review-1", "review");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("says Pausing… with the spinner until the call comes back", async () => {
    let answer: () => void = () => {};
    vi.mocked(api.pause).mockReturnValueOnce(
      new Promise<void>((settle) => {
        answer = settle;
      }),
    );
    const { user } = pauseOf({});

    await user.click(screen.getByRole("button", { name: "Pause" }));

    expect(screen.getByRole("button", { name: "Pausing…" })).toHaveAttribute("aria-busy", "true");
    answer();
    expect(await screen.findByRole("button", { name: "Pause" })).not.toHaveAttribute("aria-busy");
  });

  it("resumes a paused session, saying since when", async () => {
    const at = new Date(NOW);
    const { user } = pauseOf({ sessionStatus: "paused", pausedAt: at.toISOString() });
    const button = screen.getByRole("button", { name: "Resume" });

    expect(button).toHaveAccessibleDescription(`Resume the review · paused since ${clock(at)}`);
    await user.click(button);

    expect(api.resume).toHaveBeenCalledWith("review-1", "review");
  });

  it("says only what it does when the time of the pause is unknown", () => {
    pauseOf({ sessionStatus: "paused" });

    expect(screen.getByRole("button", { name: "Resume" })).toHaveAccessibleDescription(
      "Resume the review",
    );
  });

  it("is disabled with the refusal as its tooltip when the session can't be paused", () => {
    const refusal = vi.fn(() => "Nothing is running to pause.");
    pauseOf({ sessionStatus: "error" }, refusal);

    const button = screen.getByRole("button", { name: "Pause" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription("Nothing is running to pause.");
    expect(refusal).toHaveBeenCalledWith(expect.objectContaining({ stage: "review" }));
  });

  it("doesn't ask for a refusal while paused: Resume always acts", () => {
    const refusal = vi.fn(() => "Nothing is running to pause.");
    pauseOf({ sessionStatus: "paused" }, refusal);

    expect(screen.getByRole("button", { name: "Resume" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(refusal).not.toHaveBeenCalled();
  });

  it("draws nothing without a session", () => {
    pauseOf(null);

    expect(screen.queryByRole("button", { name: /Pause|Resume/ })).not.toBeInTheDocument();
  });

  it("asks first when a subagent runs in the conversation, and pauses after stopping it", async () => {
    const { user } = pauseOf({}, () => null, [
      { stage: "review", tasks: [makeRunningTask({ taskId: "a" })] },
    ]);

    await user.click(screen.getByRole("button", { name: "Pause" }));

    expect(api.pause).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog", { name: "Stop the work in the background?" });
    expect(dialog).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Stop and pause" }));

    expect(api.stopTasks).toHaveBeenCalledWith("review-1", "review", ["a"]);
    expect(api.pause).toHaveBeenCalledWith("review-1", "review");
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("pauses at once when only a command runs in the conversation", async () => {
    const { user } = pauseOf({}, () => null, [
      { stage: "review", tasks: [makeRunningTask({ taskId: "c", kind: "command" })] },
    ]);

    await user.click(screen.getByRole("button", { name: "Pause" }));

    expect(api.pause).toHaveBeenCalledWith("review-1", "review");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("pauses at once when the subagent runs in another conversation", async () => {
    const { user } = pauseOf({}, () => null, [
      { stage: "pr", tasks: [makeRunningTask({ taskId: "a" })] },
    ]);

    await user.click(screen.getByRole("button", { name: "Pause" }));

    expect(api.pause).toHaveBeenCalledWith("review-1", "review");
  });

  describe("with the pause of its own", () => {
    function taskPause(
      session: Partial<PausableSession>,
      running: SessionTasks[] = [],
      onPause = vi.fn<() => Promise<string | null>>(() => Promise.resolve(null)),
      onResume = vi.fn<() => Promise<string | null>>(() => Promise.resolve(null)),
    ) {
      return {
        onPause,
        onResume,
        ...renderWithStore(
          <ItemPause
            id="task-1"
            item="the task"
            session={{ stage: "steps", sessionStatus: "working", pausedAt: "", ...session }}
            refusal={() => null}
            running={running}
            now={NOW}
            onPause={onPause}
            onResume={onResume}
          />,
          { state: makeState({ tasks: [makeTask({ id: "task-1" })] }) },
        ),
      };
    }

    it("calls it in place of pausing a session of the stage", async () => {
      const { user, onPause } = taskPause({});

      await user.click(screen.getByRole("button", { name: "Pause" }));

      expect(onPause).toHaveBeenCalledTimes(1);
      expect(api.pause).not.toHaveBeenCalled();
    });

    it("calls the resume of its own, saying since when", async () => {
      const at = new Date(NOW);
      const { user, onResume } = taskPause({
        sessionStatus: "paused",
        pausedAt: at.toISOString(),
      });

      expect(screen.getByRole("button", { name: "Resume" })).toHaveAccessibleDescription(
        `Resume the task · paused since ${clock(at)}`,
      );
      await user.click(screen.getByRole("button", { name: "Resume" }));

      expect(onResume).toHaveBeenCalledTimes(1);
      expect(api.resume).not.toHaveBeenCalled();
    });

    it("raises the notice with the reason it refused", async () => {
      const { user } = taskPause(
        {},
        [],
        vi.fn(() => Promise.resolve("a step is committing")),
      );

      await user.click(screen.getByRole("button", { name: "Pause" }));

      await vi.waitFor(() =>
        expect(useAppStore.getState().error).toMatchObject({
          label: "Couldn't pause the task",
          detail: "a step is committing",
        }),
      );
    });

    it("asks first when a subagent runs in a conversation of any step, then pauses in place", async () => {
      const { user, onPause } = taskPause({}, [
        { stage: "step:1", tasks: [] },
        { stage: "step_review:2", tasks: [makeRunningTask({ taskId: "a" })] },
      ]);

      await user.click(screen.getByRole("button", { name: "Pause" }));

      expect(onPause).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Stop and pause" }));

      expect(api.stopTasks).toHaveBeenCalledWith("task-1", "step_review:2", ["a"]);
      expect(onPause).toHaveBeenCalledTimes(1);
    });

    it("pauses at once when the subagent runs in the pull request", async () => {
      const { user, onPause } = taskPause({}, [
        { stage: "pr", tasks: [makeRunningTask({ taskId: "a" })] },
      ]);

      await user.click(screen.getByRole("button", { name: "Pause" }));

      expect(onPause).toHaveBeenCalledTimes(1);
    });
  });
});
