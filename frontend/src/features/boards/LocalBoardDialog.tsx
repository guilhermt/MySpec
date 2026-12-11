import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/system/Button";
import { Checkbox } from "@/components/system/Checkbox";
import { Dialog, DialogBody, DialogCancel, DialogFooter } from "@/components/system/Dialog";
import { Field } from "@/components/system/Field";
import { Input } from "@/components/system/Input";
import {
  cardsOf,
  footerReason,
  onBoardLine,
  sortedRepositories,
  staysLine,
} from "@/features/boards/local-board-dialog";
import { messageOf } from "@/lib/errors";
import { addLocalBoard, updateLocalBoard } from "@/store/actions";
import { useBoard, useBoards, useRepositories } from "@/store/app-store";

export type LocalBoardDialogProps =
  | { mode: "add"; open: boolean; onOpenChange: (open: boolean) => void }
  | { mode: "edit"; boardId: string; open: boolean; onOpenChange: (open: boolean) => void };

/** LocalBoardDialog adds a board kept only in MySpec, or edits one: its name and the repositories it manages. */
export function LocalBoardDialog(props: LocalBoardDialogProps) {
  // The form lives only while the dialog is open, so every opening starts from the board as it is.
  if (!props.open) {
    return null;
  }
  return (
    <LocalBoardForm
      boardId={props.mode === "edit" ? props.boardId : null}
      onOpenChange={props.onOpenChange}
    />
  );
}

interface LocalBoardFormProps {
  /** boardId is the board being edited; null while adding one. */
  boardId: string | null;
  onOpenChange: (open: boolean) => void;
}

function LocalBoardForm({ boardId, onOpenChange }: LocalBoardFormProps) {
  const mode = boardId === null ? "add" : "edit";
  const board = useBoard(boardId ?? "");
  const boards = useBoards();
  const repositories = useRepositories();
  const listed = useMemo(() => sortedRepositories(repositories), [repositories]);
  const [name, setName] = useState(board?.title ?? "");
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set(board?.repositoryIds ?? []));
  const [nameError, setNameError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const reasonId = useId();
  const nameRef = useRef<HTMLInputElement>(null);

  // The board being edited can go while the dialog is open: there is nothing left to save.
  useEffect(() => {
    if (boardId !== null && board === null && !saving) {
      onOpenChange(false);
    }
  }, [boardId, board, saving, onOpenChange]);

  const reason = footerReason(mode, name, checked.size);

  const toggle = (id: string, on: boolean) =>
    setChecked((current) => {
      const next = new Set(current);
      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }
      return next;
    });

  const save = async () => {
    if (saving || reason !== "") {
      return;
    }
    setSaving(true);
    setSaveError(null);
    setNameError(null);
    const req = {
      title: name.trim(),
      repositoryIds: listed.filter((each) => checked.has(each.id)).map((each) => each.id),
    };
    try {
      const result =
        boardId === null ? await addLocalBoard(req) : await updateLocalBoard(boardId, req);
      if (result.nameError !== "") {
        setNameError(result.nameError);
        setSaving(false);
        nameRef.current?.focus();
        return;
      }
      onOpenChange(false);
    } catch (failure) {
      setSaveError(messageOf(failure));
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        // While the board is saved, the dialog stays: a refusal that comes back has its footer.
        if (!next && saving) {
          return;
        }
        onOpenChange(next);
      }}
      size="wide"
      title={mode === "add" ? "Add local board" : `Edit ${board?.title ?? "board"}`}
      closeDisabled={saving}
      onConfirm={() => void save()}
    >
      <DialogBody>
        <Field label="Name" {...(nameError !== null ? { error: nameError } : {})}>
          <Input
            ref={nameRef}
            value={name}
            disabled={saving}
            onChange={(event) => {
              setName(event.target.value);
              setNameError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.ctrlKey) {
                event.preventDefault();
                void save();
              }
            }}
          />
        </Field>
        <fieldset className="flex min-w-0 flex-col gap-(--space-1)">
          <legend className="mb-(--space-1) text-(length:--text-meta) leading-(--leading-meta) font-medium text-ink-2">
            Repositories
          </legend>
          {listed.length === 0 ? (
            <p className="text-ink-3">No repositories are registered yet.</p>
          ) : (
            <ul className="divide-y divide-line-1 rounded-md border border-line-1">
              {listed.map((repository) => {
                const on = checked.has(repository.id);
                const stays =
                  mode === "edit" &&
                  board !== null &&
                  !on &&
                  board.repositoryIds?.includes(repository.id)
                    ? staysLine(cardsOf(board, repository.id))
                    : "";
                const where = onBoardLine(repository, boards);
                return (
                  <LocalRepositoryRow
                    key={repository.id}
                    fullName={repository.fullName}
                    description={where}
                    stays={stays}
                    checked={on}
                    disabled={saving}
                    onCheckedChange={(next) => toggle(repository.id, next)}
                  />
                );
              })}
            </ul>
          )}
        </fieldset>
      </DialogBody>
      <DialogFooter
        {...(saveError !== null ? { refusal: saveError } : {})}
        {...(reason !== "" ? { reason: { id: reasonId, text: reason } } : {})}
      >
        <DialogCancel disabled={saving} />
        <Button
          variant="primary"
          shortcut="Ctrl ↵"
          disabled={reason !== ""}
          {...(reason !== "" ? { reasonId } : {})}
          loading={saving}
          loadingLabel={mode === "add" ? "Adding…" : "Saving…"}
          onClick={() => void save()}
        >
          {mode === "add" ? "Add local board" : "Save"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

interface LocalRepositoryRowProps {
  fullName: string;
  /** description is where the repository is already, "On the board Roadmap"; "" with none. */
  description: string;
  /** stays is what unchecking leaves behind; "" with nothing. */
  stays: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}

function LocalRepositoryRow({
  fullName,
  description,
  stays,
  checked,
  disabled,
  onCheckedChange,
}: LocalRepositoryRowProps) {
  const staysId = useId();
  return (
    <li className="flex flex-col px-(--space-3) py-(--space-1-5)">
      <div className="flex items-center gap-(--space-3)">
        <Checkbox
          checked={checked}
          onCheckedChange={onCheckedChange}
          disabled={disabled}
          {...(stays !== "" ? { describedBy: staysId } : {})}
          className="shrink-0"
        >
          <span className="font-medium">{fullName}</span>
        </Checkbox>
        {description !== "" && (
          <span className="ml-auto text-(length:--text-meta) leading-(--leading-meta) text-ink-3">
            {description}
          </span>
        )}
      </div>
      {stays !== "" && (
        <p
          id={staysId}
          className="pb-(--space-1) pl-[calc(var(--space-2)+var(--icon)+var(--space-2))] text-(length:--text-meta) leading-(--leading-meta) text-ink-2"
        >
          {`→ ${stays}`}
        </p>
      )}
    </li>
  );
}
