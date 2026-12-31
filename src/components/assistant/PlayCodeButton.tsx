import { Play, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useAssistantEditorContext } from "../../hooks/useAssistantEditor";

interface PlayCodeButtonProps {
  code: string;
  label: string;
  hint: string;
  /** Called with what is wrong with the code, or null once it plays */
  onResult: (error: string | null) => void;
}

/** Plays a piece of code without touching the editor, and stops it while it can be heard */
export function PlayCodeButton({ code, label, hint, onResult }: PlayCodeButtonProps) {
  const { audition, stopPlaying, soundingCode } = useAssistantEditorContext();
  const sounding = soundingCode === code;
  const Icon = sounding ? Square : Play;
  return (
    <Hint label={sounding ? "Stop" : hint} side="top">
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className={cn("gap-1 px-1.5 font-normal", sounding && "bg-highlight-surface text-highlight")}
        aria-pressed={sounding}
        onClick={async () => {
          if (sounding) return stopPlaying();
          onResult(null);
          onResult(await audition(code));
        }}
      >
        <Icon className="size-2.5 fill-current" />
        {label}
      </Button>
    </Hint>
  );
}
