import { useEffect, useState } from "react";
import { Check, Copy, CornerDownLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { useAssistantEditorContext } from "../../hooks/useAssistantEditor";
import { PlayCodeButton } from "./PlayCodeButton";

const COPIED_MS = 1500;
/** Languages a reply may show that Strudel cannot run */
const NOT_PATTERNS = /language-(sh|bash|shell|powershell|json|html|css|text|txt|diff)\b/;

/** Code in a reply, with buttons to copy it, hear it and put it in the editor */
export function CodeBlock({ code, className }: { code: string; className?: string }) {
  const { insert } = useAssistantEditorContext();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const CopyIcon = copied ? Check : Copy;
  return (
    <div className="my-1.5 rounded-sm border border-hairline bg-background">
      <pre className="overflow-x-auto px-2.5 py-2 font-mono text-xs whitespace-pre">{code}</pre>
      <div className="flex flex-wrap items-center gap-0.5 border-t border-hairline p-1 font-sans">
        {!NOT_PATTERNS.test(className ?? "") && (
          <>
            <PlayCodeButton code={code} label="Play" hint="Hear this without changing the editor" onResult={setError} />
            <Hint label="Put this in the editor, over the selection or below the cursor" side="top">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="gap-1 px-1.5 font-normal"
                onClick={() => insert(code)}
              >
                <CornerDownLeft className="size-3" />
                Insert
              </Button>
            </Hint>
          </>
        )}
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="gap-1 px-1.5 font-normal"
          onClick={() =>
            navigator.clipboard.writeText(code).then(
              () => setCopied(true),
              (err) => console.error("Could not copy:", err)
            )
          }
        >
          <CopyIcon className="size-3" />
          <span aria-live="polite">{copied ? "Copied" : "Copy"}</span>
        </Button>
      </div>
      {error && (
        <p className="border-t border-hairline px-2.5 py-1.5 font-sans text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
