import { useEffect, useState } from "react";
import { Button } from "@/components/system/Button";
import { Dialog, DialogBody, DialogCancel, DialogFooter } from "@/components/system/Dialog";
import { SunkenLine } from "@/components/system/SunkenLine";
import { deleteCardLines, deleteCardSentence } from "@/features/board/card-panel";
import { messageOf } from "@/lib/errors";
import type { CardDeletion } from "@/lib/wails";
import { deleteCard, previewDeleteCard } from "@/store/actions";

export interface DeleteCardDialogProps {
  boardId: string;
  /** number is the number of the card in its board. */
  number: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** onDeleted is called once the card is gone, before the dialog closes. */
  onDeleted?: () => void;
}

/**
 * DeleteCardDialog is the last stop before a card leaves a local board, saying what changes around
 * it. It opens on Cancel, stays open while the card is deleted, and keeps a refusal in its footer.
 * A preview that can't be read doesn't stop the deletion: the Go side refuses it again.
 */
export function DeleteCardDialog({
  boardId,
  number,
  open,
  onOpenChange,
  onDeleted,
}: DeleteCardDialogProps) {
  const [deletion, setDeletion] = useState<CardDeletion | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setDeletion(null);
    setRefusal(null);
    let stale = false;
    previewDeleteCard(boardId, number)
      .then((read) => {
        if (!stale) setDeletion(read);
      })
      .catch(() => {
        // Without the preview the sentence still says what happens; Delete card asks the Go side.
      });
    return () => {
      stale = true;
    };
  }, [open, boardId, number]);

  const remove = async () => {
    if (deleting) {
      return;
    }
    setDeleting(true);
    setRefusal(null);
    try {
      await deleteCard(boardId, number);
      onDeleted?.();
      onOpenChange(false);
    } catch (failure) {
      setRefusal(`Couldn't delete the card: ${messageOf(failure)}`);
    } finally {
      setDeleting(false);
    }
  };

  const lines = deletion === null ? [] : deleteCardLines(number, deletion);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // While the call runs, the dialog stays: a refusal that comes back has its footer.
        if (!next && deleting) {
          return;
        }
        onOpenChange(next);
      }}
      closeDisabled={deleting}
      title={`Delete #${number}?`}
      alert
    >
      <DialogBody>
        <p>{deleteCardSentence(number)}</p>
        {lines.length > 0 && (
          <SunkenLine>
            {lines.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </SunkenLine>
        )}
      </DialogBody>
      <DialogFooter {...(refusal === null ? {} : { refusal })}>
        <DialogCancel disabled={deleting} />
        <Button
          variant="danger"
          loading={deleting}
          loadingLabel="Deleting…"
          onClick={() => void remove()}
        >
          Delete card
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
