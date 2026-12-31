import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { ASSISTANT_MODELS, DEFAULT_MODEL, setAssistantModel, useAssistantModel } from "@/lib/assistantModel";

/** Picks the model for the next message, next to where it is written */
export function ModelPicker({ disabled }: { disabled?: boolean }) {
  const model = useAssistantModel();
  const name = model === DEFAULT_MODEL ? "Default" : ASSISTANT_MODELS.find(({ id }) => id === model)?.name;
  return (
    <Select value={model} onValueChange={setAssistantModel} disabled={disabled}>
      <SelectTrigger
        size="sm"
        className="gap-1 rounded-sm border-0 bg-transparent px-1.5 py-0 text-xs text-muted-foreground shadow-none hover:bg-accent hover:text-foreground focus-visible:ring-2 data-[size=sm]:h-7 dark:bg-transparent dark:hover:bg-accent [&_svg]:size-3!"
        aria-label={`Model: ${name}`}
      >
        {name}
      </SelectTrigger>
      <SelectContent position="popper" side="top" align="end">
        {ASSISTANT_MODELS.map(({ id, name }) => (
          <SelectItem key={id} className="text-xs" value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
