import { useState } from "react";
import { Button } from "@/components/system/Button";
import { CutText } from "@/components/system/CutText";
import {
  deploysLine,
  localBoardRowName,
  localCountsLine,
  localRepositoriesLine,
} from "@/features/boards/boards-page";
import { DeploysDialog } from "@/features/boards/DeploysDialog";
import { LocalBoardDialog } from "@/features/boards/LocalBoardDialog";
import { RemoveLocalBoardDialog } from "@/features/boards/RemoveLocalBoardDialog";
import { SettingsRow } from "@/features/settings/SettingsList";
import type { Board } from "@/lib/wails";
import { useRepositories } from "@/store/app-store";

const META = "text-(length:--text-meta) leading-(--leading-meta)";

export interface LocalBoardRowProps {
  board: Board;
  /** onRemoved is called when the board is gone, for the page to place the focus. */
  onRemoved?: () => void;
}

/** LocalBoardRow is one board kept only in MySpec: its repositories, how many cards it has, and what can be done to it. */
export function LocalBoardRow({ board, onRemoved }: LocalBoardRowProps) {
  const repositories = useRepositories();
  const [editing, setEditing] = useState(false);
  const [deploying, setDeploying] = useState(false);
  const [removing, setRemoving] = useState(false);
  const count = (board.repositoryIds ?? []).length;

  return (
    <>
      <SettingsRow
        icon="board"
        name={localBoardRowName(board, count)}
        lines={
          <>
            <div className="flex min-w-0 items-baseline gap-(--space-2)">
              <span className="min-w-0 truncate text-(length:--text-ui) leading-(--leading-ui) font-medium text-ink-1">
                {board.title}
              </span>
              <span className={`shrink-0 text-ink-3 ${META}`}>Local board</span>
            </div>
            <CutText
              text={localRepositoriesLine(board, repositories)}
              className={`${META} text-ink-3`}
            />
            <span className={`${META} text-ink-3`}>{localCountsLine(board)}</span>
            <span className={`${META} text-ink-3`}>{deploysLine(board)}</span>
          </>
        }
        trailing={
          <>
            <Button
              variant="secondary"
              size="sm"
              aria-label={`Edit ${board.title}`}
              onClick={() => setEditing(true)}
            >
              Edit…
            </Button>
            <Button
              variant="secondary"
              size="sm"
              aria-label={`Deploys of ${board.title}`}
              onClick={() => setDeploying(true)}
            >
              Deploys…
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Remove ${board.title}`}
              onClick={() => setRemoving(true)}
            >
              Remove…
            </Button>
          </>
        }
      />
      <LocalBoardDialog mode="edit" boardId={board.id} open={editing} onOpenChange={setEditing} />
      <DeploysDialog board={board} open={deploying} onOpenChange={setDeploying} />
      <RemoveLocalBoardDialog
        board={board}
        open={removing}
        onOpenChange={setRemoving}
        {...(onRemoved === undefined ? {} : { onRemoved })}
      />
    </>
  );
}
