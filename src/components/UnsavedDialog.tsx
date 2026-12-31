import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { closePromptShown, discardAndClose, isTauri, setUnsaved } from "../native";

interface UnsavedDialogProps {
  /** The patterns with unsaved edits */
  names: string[];
  /** Returns false if a pattern was not saved after all */
  onSaveAll: () => Promise<boolean>;
  /** Called before the window closes without saving */
  onDiscard: () => void;
}

/** Asks what to do with unsaved edits when the window is being closed */
export function UnsavedDialog({ names, onSaveAll, onDiscard }: UnsavedDialogProps) {
  const [open, setOpen] = useState(false);
  const unsaved = names.length > 0;

  useEffect(() => {
    if (isTauri) setUnsaved(unsaved);
  }, [unsaved]);

  useEffect(() => {
    if (!isTauri) return;
    const unlisten = listen("confirm-close", () => {
      closePromptShown();
      setOpen(true);
    });
    return () => {
      unlisten.then((stop) => stop());
    };
  }, []);

  const saveAndClose = async () => {
    setOpen(false);
    if (await onSaveAll()) await discardAndClose();
  };

  const closeWithoutSaving = () => {
    onDiscard();
    return discardAndClose();
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent showCloseButton={false} className="bg-card sm:max-w-[420px]">
        <DialogTitle className="text-[15px]">Save your changes before closing?</DialogTitle>
        <DialogDescription className="text-[12.5px] wrap-anywhere">Not saved yet: {names.join(", ")}</DialogDescription>
        <DialogFooter>
          <Button variant="ghost" className="sm:mr-auto" onClick={closeWithoutSaving}>
            Close Without Saving
          </Button>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="default" autoFocus onClick={saveAndClose}>
            {names.length > 1 ? "Save All" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
