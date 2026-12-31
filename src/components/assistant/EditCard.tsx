import { useMemo, useState } from "react";
import { Redo2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { diffLines, withoutDistantLines, type DiffGap, type DiffLine } from "@/lib/lineDiff";
import { cn } from "@/lib/utils";
import { useAssistantEditorContext, type PatternEdit } from "../../hooks/useAssistantEditor";
import { PlayCodeButton } from "./PlayCodeButton";

const ROW: Record<DiffLine["kind"], string> = {
  same: "text-muted-foreground",
  added: "bg-highlight-surface text-foreground",
  removed: "text-faint line-through decoration-faint/60",
};
const SIGN: Record<DiffLine["kind"], string> = { same: " ", added: "+", removed: "-" };

function Row({ row }: { row: DiffLine | DiffGap }) {
  if (row.kind === "gap") {
    return (
      <div className="px-2.5 text-faint">{`... ${row.count} unchanged ${row.count === 1 ? "line" : "lines"}`}</div>
    );
  }
  return (
    <div className={cn("flex gap-[1ch] px-2.5 whitespace-pre-wrap", ROW[row.kind])}>
      <span className="shrink-0 select-none">{SIGN[row.kind]}</span>
      <span className="min-w-0 flex-1 wrap-anywhere">{row.text}</span>
    </div>
  );
}

/** What the assistant changed in a pattern, with buttons to compare how it sounds and to undo it */
export function EditCard({ edit }: { edit: PatternEdit }) {
  const { documentOf, restore } = useAssistantEditorContext();
  const [error, setError] = useState<string | null>(null);
  const { rows, added, removed } = useMemo(() => {
    const lines = diffLines(edit.before, edit.after);
    const count = (kind: DiffLine["kind"]) => lines.filter((line) => line.kind === kind).length;
    const rows = withoutDistantLines(lines);
    // A file's last line break would show as an empty row
    const last = rows[rows.length - 1];
    if (last?.kind === "same" && !last.text.trim()) rows.pop();
    return { rows, added: count("added"), removed: count("removed") };
  }, [edit]);

  const target = documentOf(edit);
  const undone = target?.code === edit.before;
  const RestoreIcon = undone ? Redo2 : Undo2;
  return (
    <section className="rounded-md border bg-background text-xs" aria-label={`Changes to ${edit.file}`}>
      <header className="flex items-center gap-2 border-b border-hairline px-2.5 py-1.5">
        <span className="min-w-0 flex-1 truncate font-medium">
          {edit.file}
          {undone && <span className="font-normal text-faint"> (undone)</span>}
        </span>
        <span
          className="shrink-0 font-mono text-[11px] text-muted-foreground"
          aria-label={`${added} lines added, ${removed} removed`}
        >
          +{added} -{removed}
        </span>
      </header>
      <div
        className={cn("max-h-56 overflow-y-auto py-1 font-mono text-[11.5px] leading-[1.6]", undone && "opacity-60")}
      >
        {rows.map((row, index) => (
          <Row key={index} row={row} />
        ))}
      </div>
      <footer className="flex flex-wrap items-center gap-0.5 border-t border-hairline p-1">
        <PlayCodeButton code={edit.before} label="Before" hint="Hear the pattern as it was" onResult={setError} />
        <PlayCodeButton code={edit.after} label="After" hint="Hear the pattern with this change" onResult={setError} />
        <Hint
          label={
            !target ? `${edit.file} is not open` : undone ? "Put this change back" : "Put the pattern back as it was"
          }
          side="top"
        >
          {/* A disabled button gets no pointer events, so the tooltip needs something around it */}
          <span className="ml-auto">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="gap-1 px-1.5"
              disabled={!target}
              onClick={() => restore(edit, undone ? "after" : "before")}
            >
              <RestoreIcon className="size-3" />
              {undone ? "Redo" : "Undo"}
            </Button>
          </span>
        </Hint>
      </footer>
      {error && (
        <p className="border-t border-hairline px-2.5 py-1.5 text-destructive" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
