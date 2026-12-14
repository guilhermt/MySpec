import { useEffect, useState } from "react";
import { Button } from "@/components/system/Button";
import { Dialog, DialogBody, DialogCancel, DialogFooter } from "@/components/system/Dialog";
import { SunkenLine } from "@/components/system/SunkenLine";
import { deploysRemovedLine, localRemovalSentence } from "@/features/boards/boards-page";
import { messageOf } from "@/lib/errors";
import type { Board, LocalBoardRemoval } from "@/lib/wails";
import { previewRemoveLocalBoard, removeLocalBoard } from "@/store/actions";

/** Preview is the reading of what removing the board does, as the dialog holds it. */
type Preview =
  | { status: "reading" }
  | { status: "ready"; removal: LocalBoardRemoval }
  | { status: "failed"; message: string };

export interface RemoveLocalBoardDialogProps {
  board: Board;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** onRemoved is called once the board is gone, before the dialog closes. */
  onRemoved?: () => void;
}

/**
 * RemoveLocalBoardDialog is the last stop before a local board and its cards are deleted. It opens
 * on Cancel, stays open while the board is removed, and keeps a refusal in its footer. A preview
 * that can't be read doesn't stop the removal.
 */
export function RemoveLocalBoardDialog({
  board,
  open,
  onOpenChange,
  onRemoved,
}: RemoveLocalBoardDialogProps) {
  const [preview, setPreview] = useState<Preview>({ status: "reading" });
  const [removing, setRemoving] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setPreview({ status: "reading" });
    setRefusal(null);
    let stale = false;
    previewRemoveLocalBoard(board.id)
      .then((removal) => {
        if (!stale) setPreview({ status: "ready", removal });
      })
      .catch((reason: unknown) => {
        if (!stale) setPreview({ status: "failed", message: messageOf(reason) });
      });
    return () => {
      stale = true;
    };
  }, [open, board.id]);

  const remove = async () => {
    if (removing) {
      return;
    }
    setRemoving(true);
    setRefusal(null);
    try {
      await removeLocalBoard(board.id);
      onRemoved?.();
      onOpenChange(false);
    } catch (failure) {
      setRefusal(messageOf(failure));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // While the call runs, the dialog stays: a refusal that comes back has its footer.
        if (!next && removing) {
          return;
        }
        onOpenChange(next);
      }}
      closeDisabled={removing}
      title={`Remove ${board.title}?`}
      alert
    >
      <DialogBody>
        <p>
          {preview.status === "ready"
            ? localRemovalSentence(preview.removal)
            : "The board and its cards are deleted."}
        </p>
        {preview.status === "ready" && preview.removal.deploys > 0 && (
          <SunkenLine>{deploysRemovedLine(preview.removal.deploys)}</SunkenLine>
        )}
        {preview.status === "failed" && (
          <p className="text-ink-3">
            {`Couldn't tell what happens to its cards: ${preview.message}`}
          </p>
        )}
      </DialogBody>
      <DialogFooter {...(refusal === null ? {} : { refusal })}>
        <DialogCancel disabled={removing} />
        <Button
          variant="danger"
          loading={removing}
          loadingLabel="Removing…"
          onClick={() => void remove()}
        >
          Remove board
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
