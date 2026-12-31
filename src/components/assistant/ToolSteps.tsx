import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { stepFailed, summarizeSteps } from "@/lib/toolSteps";
import { cn } from "@/lib/utils";

/** Steps that worked, on one line that opens to show the commands behind them */
export function ToolSteps({ calls }: { calls: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-xs text-muted-foreground">
      <button
        type="button"
        className="flex max-w-full items-center gap-1 text-left hover:text-foreground"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronRight className={cn("size-3 shrink-0 transition-transform", open && "rotate-90")} />
        <span className={cn(!open && "truncate")}>{summarizeSteps(calls)}</span>
      </button>
      {open && (
        <ul className="mt-1 ml-1.5 border-l pl-2.5 font-mono text-[11.5px] text-faint">
          {calls.map((call, index) => (
            <li key={index}>{call}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A step that did not work. The first line of `text` is the call, and the rest is what went wrong. */
export function FailedStep({ text }: { text: string }) {
  const [call, ...detail] = text.split("\n");
  return (
    <div className="border-l-2 border-warning pl-2.5 text-xs text-muted-foreground" title={call}>
      {stepFailed(call)}
      {detail.length > 0 && (
        <div className="mt-0.5 max-h-[7.5em] overflow-y-auto font-mono text-[11.5px] whitespace-pre-wrap">
          {detail.join("\n").replace(/^(Exit code \d+\s*)?(error: )?/, "")}
        </div>
      )}
    </div>
  );
}
