import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";

interface Question {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
}

let ask: ((question: Question) => Promise<boolean>) | null = null;

/** Asks a yes or no question in the app's own dialog. Resolves to false if the user backs out. */
export const confirm = (question: Question) => ask?.(question) ?? Promise.resolve(false);

/** Shows the questions asked with `confirm`. Rendered once, by the app. */
export function ConfirmDialog() {
  // Kept after an answer, so the text stays while the dialog fades out
  const [question, setQuestion] = useState<Question | null>(null);
  const [open, setOpen] = useState(false);
  const resolveRef = useRef<((confirmed: boolean) => void) | null>(null);
  const focusedRef = useRef<Element | null>(null);

  const answer = (confirmed: boolean) => {
    resolveRef.current?.(confirmed);
    resolveRef.current = null;
    setOpen(false);
  };

  useEffect(() => {
    ask = (next) => {
      // A shortcut can ask again while a question is showing. The first one stands.
      if (resolveRef.current) return Promise.resolve(false);
      focusedRef.current = document.activeElement;
      setQuestion(next);
      setOpen(true);
      return new Promise((resolve) => {
        resolveRef.current = resolve;
      });
    };
    return () => {
      ask = null;
      resolveRef.current?.(false);
      resolveRef.current = null;
    };
  }, []);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && answer(false)}>
      <DialogContent
        showCloseButton={false}
        className="bg-card sm:max-w-[420px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          // Unless the answer has already moved focus somewhere, such as another tab's code
          if (document.activeElement === document.body && focusedRef.current instanceof HTMLElement) {
            focusedRef.current.focus();
          }
        }}
      >
        <DialogTitle className="text-[15px]">{question?.title}</DialogTitle>
        <DialogDescription className="text-[12.5px] whitespace-pre-line wrap-anywhere">
          {question?.message}
        </DialogDescription>
        <DialogFooter>
          <Button onClick={() => answer(false)}>{question?.cancelLabel ?? "Cancel"}</Button>
          <Button variant="default" autoFocus onClick={() => answer(true)}>
            {question?.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
