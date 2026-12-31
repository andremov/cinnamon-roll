import { MessageSquareText, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";

interface ErrorBarProps {
  message: string;
  /** Left out where there is no assistant */
  onFix?: () => void;
  onDismiss: () => void;
}

/** Says under the code why it did not run, and offers to have the assistant fix it */
export function ErrorBar({ message, onFix, onDismiss }: ErrorBarProps) {
  return (
    <div
      className="flex shrink-0 items-center gap-2 border-t border-hairline bg-panel py-1 pr-1.5 pl-3 text-xs text-destructive"
      role="alert"
    >
      <span className="line-clamp-2 min-w-0 flex-1 font-mono wrap-anywhere select-text" title={message}>
        {message}
      </span>
      {onFix && (
        <Button onClick={onFix}>
          <MessageSquareText className="size-3.5" />
          Fix this
        </Button>
      )}
      <Hint label="Hide" side="top">
        <Button variant="ghost" size="icon" aria-label="Hide the error" onClick={onDismiss}>
          <X />
        </Button>
      </Hint>
    </div>
  );
}
