import { useEffect, useState, useSyncExternalStore } from "react";
import { Volume1, Volume2, VolumeX } from "lucide-react";
import { Popover } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { setVolume, toggleMuted, useVolume } from "../strudel/volume";

/** Below this the top bar has no room for the slider beside the menus and the window's buttons */
const NARROW = "(width < 1024px)";

function subscribeToWidth(listener: () => void) {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
const useNarrow = () => useSyncExternalStore(subscribeToWidth, () => window.matchMedia(NARROW).matches);

function useShownVolume() {
  const { level, muted } = useVolume();
  const shown = muted ? 0 : level;
  return {
    percent: Math.round(shown * 100),
    Icon: shown === 0 ? VolumeX : shown < 0.5 ? Volume1 : Volume2,
  };
}

function MuteButton() {
  const { percent, Icon } = useShownVolume();
  const action = percent === 0 ? "Unmute" : "Mute";
  return (
    <Hint label={action}>
      <Button variant="ghost" size="icon-lg" aria-label={action} onClick={toggleMuted}>
        <Icon />
      </Button>
    </Hint>
  );
}

// Takes the rest of its props for the tooltip that wraps it
function VolumeSlider({ vertical = false, ...props }: { vertical?: boolean } & React.ComponentProps<"input">) {
  const { percent } = useShownVolume();
  const filled = `var(--color-primary) ${percent}%, var(--color-lamp-off) ${percent}%`;
  return (
    <input
      {...props}
      type="range"
      aria-label="Volume"
      aria-valuetext={`${percent}%`}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      min={0}
      max={100}
      value={percent}
      onChange={(event) => setVolume(Number(event.target.value) / 100)}
      // The part of the track up to the handle is filled in
      style={{
        background: vertical
          ? `linear-gradient(to top, ${filled}) center / 4px 100% no-repeat`
          : `linear-gradient(to right, ${filled}) center / 100% 4px no-repeat`,
      }}
      className={cn(
        "cursor-pointer appearance-none rounded-sm [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-lamp [&::-webkit-slider-thumb]:bg-foreground",
        // Right to left puts the loud end of a vertical slider at the top
        vertical ? "h-28 w-4 [direction:rtl] [writing-mode:vertical-lr]" : "h-4 w-20 min-w-10"
      )}
    />
  );
}

/** A button that opens the slider below it, with the mute button */
function VolumePopover() {
  const { percent, Icon } = useShownVolume();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    // Stops the top bar dragging the window, so a click there closes this
    document.documentElement.toggleAttribute("data-menu-open", true);
    const close = () => setOpen(false);
    window.addEventListener("blur", close);
    return () => {
      document.documentElement.toggleAttribute("data-menu-open", false);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Hint label="Volume">
        <Popover.Trigger asChild>
          <Button variant="ghost" size="icon-lg" aria-label="Volume">
            <Icon />
          </Button>
        </Popover.Trigger>
      </Hint>
      <Popover.Portal>
        <Popover.Content
          aria-label="Volume"
          sideOffset={6}
          collisionPadding={6}
          className="z-50 flex w-12 animate-in flex-col items-center gap-2 rounded-md border bg-popover py-2 text-popover-foreground shadow-[0_8px_24px_var(--color-shade)] outline-hidden duration-100 fade-in-0"
        >
          <span className="font-mono text-[11px] text-muted-foreground">{percent}%</span>
          <VolumeSlider vertical />
          <MuteButton />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** How loud the app is: a mute button and a slider, or one button that opens them where space is short */
export function VolumeControl() {
  const { percent } = useShownVolume();
  if (useNarrow()) return <VolumePopover />;
  return (
    <div className="flex min-w-0 items-center gap-1">
      <MuteButton />
      <Hint label={`Volume ${percent}%. Recordings are not affected.`}>
        <VolumeSlider />
      </Hint>
    </div>
  );
}
