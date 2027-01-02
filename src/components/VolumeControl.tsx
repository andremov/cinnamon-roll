import { Volume1, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { setVolume, toggleMuted, useVolume } from "../strudel/volume";

/** A mute button and a slider for how loud the app is */
export function VolumeControl() {
  const { level, muted } = useVolume();
  const shown = muted ? 0 : level;
  const percent = Math.round(shown * 100);
  const Icon = shown === 0 ? VolumeX : shown < 0.5 ? Volume1 : Volume2;
  const action = shown === 0 ? "Unmute" : "Mute";

  return (
    <div className="flex min-w-0 items-center gap-1">
      <Hint label={action}>
        <Button variant="ghost" size="icon-lg" aria-label={action} onClick={toggleMuted}>
          <Icon />
        </Button>
      </Hint>
      <Hint label={`Volume ${percent}%. Recordings are not affected.`}>
        <input
          type="range"
          aria-label="Volume"
          aria-valuetext={`${percent}%`}
          min={0}
          max={100}
          value={percent}
          onChange={(event) => setVolume(Number(event.target.value) / 100)}
          // The part of the track up to the handle is filled in
          style={{
            background: `linear-gradient(to right, var(--color-primary) ${percent}%, var(--color-lamp-off) ${percent}%) center / 100% 4px no-repeat`,
          }}
          className="h-4 w-20 min-w-10 cursor-pointer appearance-none rounded-sm [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-lamp [&::-webkit-slider-thumb]:bg-foreground"
        />
      </Hint>
    </div>
  );
}
