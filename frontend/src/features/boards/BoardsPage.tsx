import { useRef, useState } from "react";
import { Button } from "@/components/system/Button";
import { EmptyState } from "@/components/system/EmptyState";
import { ICONS } from "@/components/system/icons";
import { BoardDialog } from "@/features/boards/BoardDialog";
import { BoardRow } from "@/features/boards/BoardRow";
import { LocalBoardDialog } from "@/features/boards/LocalBoardDialog";
import { LocalBoardRow } from "@/features/boards/LocalBoardRow";
import { SettingsList } from "@/features/settings/SettingsList";
import { SettingsPage } from "@/features/settings/SettingsPage";
import { isLocalBoard } from "@/lib/boards";
import { useBoards } from "@/store/app-store";

/** BoardsPage is the settings page of the boards the tasks can come from: GitHub projects and local boards. */
export function BoardsPage() {
  const boards = useBoards();
  const [adding, setAdding] = useState(false);
  const [addingLocal, setAddingLocal] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const add = (
    <div className="flex items-center gap-(--space-2)">
      <Button variant="secondary" size="sm" icon={ICONS.plus} onClick={() => setAdding(true)}>
        Add board
      </Button>
      <Button variant="secondary" size="sm" icon={ICONS.plus} onClick={() => setAddingLocal(true)}>
        Add local board
      </Button>
    </div>
  );

  return (
    <SettingsPage
      title="Boards"
      sentence="The boards your tasks start from: GitHub projects, and local boards kept in MySpec, each with the repositories it manages."
      titleRef={titleRef}
      action={add}
    >
      {boards.length === 0 ? (
        <EmptyState title="No boards yet" action={add}>
          Add a GitHub project, or a local board kept in MySpec, to start tasks from its cards.
        </EmptyState>
      ) : (
        <SettingsList label="Boards">
          {boards.map((board) =>
            isLocalBoard(board) ? (
              <LocalBoardRow
                key={board.id}
                board={board}
                onRemoved={() => titleRef.current?.focus()}
              />
            ) : (
              <BoardRow key={board.id} board={board} onRemoved={() => titleRef.current?.focus()} />
            ),
          )}
        </SettingsList>
      )}
      <BoardDialog mode="add" open={adding} onOpenChange={setAdding} />
      <LocalBoardDialog mode="add" open={addingLocal} onOpenChange={setAddingLocal} />
    </SettingsPage>
  );
}
