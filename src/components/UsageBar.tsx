import { Button } from "@/components/ui/button";
import { setShareUsage, usageAvailable, useShareUsage } from "@/lib/usage";

/** Asks once whether the app may send usage data. Stays out of the way of playing until it is answered. */
export function UsageBar() {
  const share = useShareUsage();
  if (!usageAvailable || share !== null) return null;

  return (
    <section
      className="flex shrink-0 items-center gap-2 border-t border-hairline bg-panel py-1.5 pr-1.5 pl-3 text-xs text-muted-foreground"
      aria-label="Usage data"
    >
      <p className="min-w-0 flex-1">
        Can Cinnamon Roll send anonymous counts of which features you use? It never sends your code, file names or
        chats. You can change this in Settings &gt; Privacy.
      </p>
      <Button onClick={() => setShareUsage(false)}>No Thanks</Button>
      <Button onClick={() => setShareUsage(true)}>Share Usage</Button>
    </section>
  );
}
